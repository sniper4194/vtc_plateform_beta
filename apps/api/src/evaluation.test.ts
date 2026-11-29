import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { addPing, evaluateRide, evaluationMessage, phaseShared } from "./evaluation";
import { EvaluationService } from "./evaluation.service";
import { rescueOrder } from "./rescue";

const T = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 1, h, m));
const base = { status: "COMPLETED", pickupAt: T(12), flightDelayMin: 0, assignedAt: T(8), ackAt: T(8, 5), enRouteAt: T(11, 20), arrivedAt: T(11, 55), disputed: false, corrected: false, ratingScore: null };

describe("évaluation d'une course (règles)", () => {
  it("tout est fait : 100/100, Excellente, félicitations", () => {
    const r = evaluateRide(base);
    expect(r).toMatchObject({ score: 100, grade: "EXCELLENT" });
    expect(r.items.map((i) => i.key)).toEqual(["SEEN", "EN_ROUTE", "ON_TIME", "CLEAN"]); // pas d'avis du voyageur : non compté
    expect(evaluationMessage(42, r).title).toBe("★★★ R-42");
  });
  it("mission vue trop tard et retard : à revoir, conseils fermes", () => {
    const r = evaluateRide({ ...base, ackAt: T(11, 40), enRouteAt: T(11, 50), arrivedAt: T(12, 30) });
    expect(r.items.filter((i) => !i.ok).map((i) => i.key)).toEqual(["SEEN", "EN_ROUTE", "ON_TIME"]);
    expect(r).toMatchObject({ score: 25, grade: "TO_REVIEW" });
    const m = evaluationMessage(42, r);
    expect(m.title).toBe("★☆☆ R-42 : à reprendre");
    expect(m.body).toContain("Ouvrez l'Agenda");
  });
  it("mission attribuée au dernier moment : délai de grâce pour la voir et partir", () => {
    const r = evaluateRide({ ...base, assignedAt: T(11, 50), ackAt: T(11, 52), enRouteAt: T(11, 53), arrivedAt: T(12, 2) });
    expect(r.items.find((i) => i.key === "SEEN")!.ok).toBe(true);
    expect(r.items.find((i) => i.key === "EN_ROUTE")!.ok).toBe(true);
  });
  it("avis du voyageur compté s'il existe ; étape corrigée par la tour = pas « sans problème »", () => {
    expect(evaluateRide({ ...base, ratingScore: 2 })).toMatchObject({ score: 80, grade: "OK" });
    expect(evaluateRide({ ...base, corrected: true }).items.find((i) => i.key === "CLEAN")!.ok).toBe(false);
  });
});

describe("ordre d'appel des sauveteurs", () => {
  it("proches par note décroissante, puis éloignés par distance ; sans note après les notés ; personne n'est retiré", () => {
    const list = [
      { driverId: "loin", distanceKm: 30 }, { driverId: "proche-70", distanceKm: 2 }, { driverId: "proche-95", distanceKm: 12 },
      { driverId: "proche-sans-note", distanceKm: 1 }, { driverId: "inconnu", distanceKm: null },
    ];
    const notes: Record<string, number> = { "proche-70": 70, "proche-95": 95, loin: 100 };
    expect(rescueOrder(list, (id) => notes[id] ?? null, 20).map((x) => x.driverId)).toEqual(["proche-95", "proche-70", "proche-sans-note", "loin", "inconnu"]);
  });
});

describe("position partagée pendant l'approche et le trajet", () => {
  it("compteurs : premier, dernier, nombre, plus long silence", () => {
    let t = addPing(null, "approach", 0);
    t = addPing(t, "approach", 15_000); t = addPing(t, "approach", 200_000);
    expect(t.approach).toEqual({ first: 0, last: 200_000, count: 3, maxGapSec: 185 });
    expect(addPing(t, "trip", 300_000).trip).toEqual({ first: 300_000, last: 300_000, count: 1, maxGapSec: 0 });
  });
  it("aucun silence de plus de 3 min du début à la fin ; phase courte réussie d'office", () => {
    const s = T(11, 20), e = T(11, 50);
    const steady = { first: s.getTime() + 20_000, last: e.getTime() - 30_000, count: 120, maxGapSec: 40 };
    expect(phaseShared(s, e, steady, 3).ok).toBe(true);
    expect(phaseShared(s, e, { ...steady, maxGapSec: 600 }, 3)).toMatchObject({ ok: false, detail: expect.stringContaining("10 min sans signal") });
    expect(phaseShared(s, e, { ...steady, last: e.getTime() - 15 * 60_000 }, 3).ok).toBe(false); // application fermée avant la fin
    expect(phaseShared(s, e, undefined, 3).ok).toBe(false);
    expect(phaseShared(T(11, 20), T(11, 22), undefined, 3).ok).toBe(true);
  });
  it("comptées dans la note : approche et trajet (pas de trajet si client absent)", () => {
    const track = { approach: { first: T(11, 20).getTime(), last: T(11, 55).getTime(), count: 140, maxGapSec: 30 } };
    const r = evaluateRide({ ...base, startedAt: T(12, 0), finishedAt: T(12, 50), track });
    expect(r.items.map((i) => [i.key, i.ok])).toContainEqual(["POS_APPROACH", true]);
    expect(r.items.map((i) => [i.key, i.ok])).toContainEqual(["POS_TRIP", false]);
    expect(evaluateRide({ ...base, status: "NO_SHOW", track }).items.some((i) => i.key === "POS_TRIP")).toBe(false);
  });
});

const prisma = new PrismaClient();
let app: INestApplication;
let base_: string;
async function call(path: string, opts: { token?: string; admin?: boolean; body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await fetch(base_ + path, {
    method: opts.body !== undefined ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.admin ? { "x-admin-token": "test-admin-token-test-admin-token" } : {}), ...opts.headers },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
beforeAll(async () => {
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0);
  base_ = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});
afterAll(async () => { await app.close(); await prisma.$disconnect(); });
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "RideEvaluation","Notification","OtpCode","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog" CASCADE');
});
const CDG = { address: "Aéroport CDG T2", lat: 49.0097, lng: 2.5479 }, PARIS = { address: "10 rue de Rivoli, Paris", lat: 48.8566, lng: 2.3522 };
let n = 0;
async function mkDriver() {
  n++;
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `Jonas${n}`, lastName: "Lindqvist", phone: `+3360019${String(n).padStart(4, "0")}`, email: `ev${n}@test.fr`, vehicle: { plate: `EV-${String(n).padStart(3, "0")}-ZZ`, make: "Skoda", model: "Superb", category: "BERLINE" } } });
  const id: string = r.json.id;
  await prisma.document.createMany({ data: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"].map((type) => ({ driverId: id, type: type as any, storageKey: `k/${type}`, status: "APPROVED" as const })) });
  await call(`/admin/drivers/${id}/approve`, { admin: true, body: {} });
  return { id, token: (await call("/driver/login", { body: { phone: r.json.phone, code: "000000" } })).json.token as string };
}
async function finishedRide(d: { token: string }) {
  const p = (await call("/admin/partners", { admin: true, body: { name: `Hôtel ${n}` } })).json;
  const q = await call("/v1/quotes", { token: p.apiKey, body: { pickup: CDG, dropoff: PARIS, pickupAt: new Date(Date.now() + 3 * 3600_000).toISOString(), category: "BERLINE", passengers: 1, luggage: 0 } });
  const b = await call("/v1/bookings", { token: p.apiKey, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q.json.quoteId, externalReference: "EV", passenger: { firstName: "Mia", lastName: "Rossi", phone: "+33666666666", language: "fr" } } });
  const rideId: string = b.json.rideId;
  expect((await call(`/driver/open-rides/${rideId}/take`, { token: d.token, body: {} })).status).toBe(201);
  for (const a of ["en-route", "arrived", "start", "complete"]) {
    expect((await call(`/driver/rides/${rideId}/${a}`, { token: d.token, body: {} })).status).toBe(201);
    // Position envoyée pendant l'approche et le trajet (comme le téléphone toutes les 15 s).
    if (a === "en-route" || a === "start") expect((await call("/driver/location", { token: d.token, body: { lat: 48.9, lng: 2.4 } })).status).toBe(201);
  }
  return { rideId, partner: p, bookingId: b.json.id as string };
}

describe("évaluation en fin de course", () => {
  it("évaluée au balayage, félicitations une seule fois ; le chauffeur voit ses courses, la tour le classement ; l'avis du voyageur la met à jour", async () => {
    const d = await mkDriver();
    const { rideId, partner, bookingId } = await finishedRide(d);
    const q2 = await call("/v1/quotes", { token: partner.apiKey, body: { pickup: CDG, dropoff: PARIS, pickupAt: new Date(Date.now() + 9 * 3600_000).toISOString(), category: "BERLINE", passengers: 1, luggage: 0 } });
    await call("/v1/bookings", { token: partner.apiKey, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q2.json.quoteId, externalReference: "EV2", passenger: { firstName: "Mia", lastName: "Rossi", phone: "+33666666666", language: "fr" } } });
    const svc = app.get(EvaluationService);
    // Course close sans passer par les étapes de l'application (données d'essai, import) : pas évaluée.
    const other = await prisma.ride.findFirstOrThrow({ where: { id: { not: rideId } }, select: { id: true } });
    await prisma.ride.update({ where: { id: other.id }, data: { status: "COMPLETED", driverId: d.id } });
    expect(await svc.sweep()).toBe(1);
    expect(await svc.sweep()).toBe(0);
    expect(await prisma.rideEvaluation.findUniqueOrThrow({ where: { rideId } })).toMatchObject({ score: 100, grade: "EXCELLENT" });
    const track = (await prisma.ride.findUniqueOrThrow({ where: { id: rideId } })).positionTrack as any;
    expect([track.approach.count, track.trip.count]).toEqual([1, 1]); // compteurs seulement : aucune coordonnée gardée
    expect(JSON.stringify(track)).not.toContain("48.9");
    expect(await prisma.notification.count({ where: { driverId: d.id, type: "RIDE_EVALUATION" } })).toBe(1);

    const mine = (await call("/driver/evaluations", { token: d.token })).json;
    expect(mine).toMatchObject({ note: 100, rides: 1 });
    expect(mine.last[0]).toMatchObject({ rideId, gradeLabel: "★★★", stars: 3 });
    expect(mine.last[0].stamps.map((x: any) => x.key)).toEqual(["HORAIRE", "SUIVI", "CLIENT"]);
    expect(JSON.stringify(mine)).not.toContain("rank"); // pas de classement côté chauffeur

    expect((await call(`/v1/bookings/${bookingId}/rating`, { token: partner.apiKey, body: { score: 2 } })).status).toBeLessThan(300);
    expect(await prisma.rideEvaluation.findUniqueOrThrow({ where: { rideId } })).toMatchObject({ score: 86, grade: "OK" });
    expect(await prisma.notification.count({ where: { driverId: d.id, type: "RIDE_EVALUATION" } })).toBe(1);

    const rank = (await call("/admin/evaluations/ranking", { admin: true })).json;
    expect(rank.drivers[0]).toMatchObject({ rank: 1, driverId: d.id, note: 86, rides: 1 });
    expect((await call("/admin/evaluations/ranking", { token: d.token })).status).toBe(401);
  });
});
