import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { nextParisTime } from "./loop.controller";
import { buildChain, chainTotals, type LoopRide } from "./loop";

const P = { lat: 48.8566, lng: 2.3522 }, CDG = { lat: 49.0097, lng: 2.5479 }, ORLY = { lat: 48.7262, lng: 2.3652 };
const T0 = Date.parse("2026-12-03T07:00:00Z");
const ride = (id: string, from: { lat: number; lng: number }, to: { lat: number; lng: number }, startMin: number, durationMin = 45, netCents = 4000): LoopRide =>
  ({ id, startAt: T0 + startMin * 60_000, durationMin, pickupLat: from.lat, pickupLng: from.lng, dropoffLat: to.lat, dropoffLng: to.lng, distanceKm: 30, netCents });

describe("règles de CliCab Loop", () => {
  it("enchaîne des courses faisables (approche + marge), la moins coûteuse en km à vide d'abord", () => {
    const rides = [
      ride("a", P, CDG, 60), // départ près du chauffeur
      ride("b", CDG, P, 60 + 45 + 35), // à CDG 35 min après l'arrivée : faisable (approche ~0, écart minimal 30)
      ride("trop-tot", CDG, P, 60 + 45 + 20), // 20 min après : sous l'écart minimal entre deux missions
      ride("c", ORLY, P, 60 + 45 + 35), // même heure mais à Orly : approche trop longue / impossible à temps
      ride("d", P, ORLY, 60 + 45 + 35 + 45 + 35),
    ];
    const legs = buildChain({ ...P, at: T0 }, rides);
    expect(legs.map((l) => l.rideId)).toEqual(["a", "b", "d"]);
    expect(legs[0].approachKm).toBe(0);
    expect(chainTotals(legs)).toMatchObject({ legs: 3, netCents: 12000, loadedKm: 90, emptyKm: 0, emptyRatePercent: 0 });
  });
  it("refuse une attente trop longue, une approche trop lointaine, et respecte la fin de journée", () => {
    expect(buildChain({ ...P, at: T0 }, [ride("tard", P, CDG, 60 * 5)])).toEqual([]); // 5 h d'attente après une mission
    expect(buildChain({ ...P, at: T0 }, [ride("tard", P, CDG, 60 * 5)], { fromPosition: true }).map((l) => l.rideId)).toEqual(["tard"]); // depuis sa position : libre d'attendre
    expect(buildChain({ ...P, at: T0 }, [ride("tard", P, CDG, 60 * 5), ride("ensuite", CDG, P, 60 * 5 + 45 + 300)], { fromPosition: true }).map((l) => l.rideId)).toEqual(["tard"]); // mais pas 5 h entre deux courses
    expect(buildChain({ ...P, at: T0 }, [ride("loin", CDG, P, 90)])).toEqual([]); // ~30 km d'approche
    expect(buildChain({ ...P, at: T0 }, [ride("a", P, CDG, 60)], { until: T0 + 90 * 60_000 })).toEqual([]); // finit après 8 h 30
  });
  it("fin de journée « HH:MM » de Paris, été comme hiver", () => {
    expect(new Date(nextParisTime("18:00", Date.parse("2026-12-03T08:00:00Z"))!).toISOString()).toBe("2026-12-03T17:00:00.000Z");
    expect(new Date(nextParisTime("18:00", Date.parse("2026-07-03T08:00:00Z"))!).toISOString()).toBe("2026-07-03T16:00:00.000Z");
    expect(new Date(nextParisTime("02:00", Date.parse("2026-12-03T08:00:00Z"))!).toISOString()).toBe("2026-12-04T01:00:00.000Z");
  });
});

const prisma = new PrismaClient();
let app: INestApplication;
let base: string;
async function call(path: string, opts: { token?: string; admin?: boolean; body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await fetch(base + path, {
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
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});
afterAll(async () => { await app.close(); await prisma.$disconnect(); });
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "DriverIntent","Notification","OtpCode","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","PartnerContract","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog" CASCADE');
});
async function mkDriver(n: number) {
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `L${n}`, lastName: "Test", phone: `+3360014${String(n).padStart(4, "0")}`, email: `l${n}@test.fr`, vehicle: { plate: `LO-${String(n).padStart(3, "0")}-ZZ`, make: "Toyota", model: "Camry", category: "BERLINE" } } });
  const id: string = r.json.id;
  await prisma.document.createMany({ data: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"].map((type) => ({ driverId: id, type: type as any, storageKey: `k/${type}`, status: "APPROVED" as const })) });
  await call(`/admin/drivers/${id}/approve`, { admin: true, body: {} });
  const token: string = (await call("/driver/login", { body: { phone: r.json.phone, code: "000000" } })).json.token;
  await call("/driver/availability", { token, body: { availability: "AVAILABLE" } });
  await call("/driver/location", { token, body: P });
  return { id, token };
}
async function book(key: string, from: object, to: object, at: Date) {
  const q = await call("/v1/quotes", { token: key, body: { pickup: from, dropoff: to, pickupAt: at.toISOString(), category: "BERLINE", passengers: 1, luggage: 0 } });
  const b = await call("/v1/bookings", { token: key, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q.json.quoteId, externalReference: "LO", passenger: { firstName: "Kofi", lastName: "Mensah", phone: "+33666666666", language: "fr" } } });
  return prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } });
}

describe("CliCab Loop dans l'application", () => {
  it("propose Paris → CDG puis CDG → Paris ; « Prendre l'enchaînement » prend tout ; tout ou rien si une course a été prise entre-temps", async () => {
    const d = await mkDriver(1), other = await mkDriver(2);
    const key = (await call("/admin/partners", { admin: true, body: { name: "Loop" } })).json.apiKey;
    const start = new Date(Date.now() + 2 * 3600_000);
    const a = await book(key, { address: "10 rue de Rivoli, Paris", ...P }, { address: "Aéroport CDG T2", ...CDG }, start);
    const b = await book(key, { address: "Aéroport CDG T2", ...CDG }, { address: "Paris", ...P }, new Date(start.getTime() + (a.durationMin + 33) * 60_000));
    const prop = (await call("/driver/loop", { token: d.token })).json;
    expect(prop.legs.map((l: any) => l.rideId)).toEqual([a.id, b.id]);
    expect(prop.totals).toMatchObject({ legs: 2 });
    expect(prop.legs[0]).not.toHaveProperty("passenger");

    // Quelqu'un prend la 2e course entre-temps : l'enchaînement n'est pas pris, la 1re reste libre.
    await call(`/driver/open-rides/${b.id}/take`, { token: other.token, body: {} });
    const fail = await call("/driver/loop/take", { token: d.token, body: { rideIds: [a.id, b.id] } });
    expect(fail.status).toBe(409);
    expect(fail.json.message).toMatch(/rien n'a changé/);
    expect((await prisma.ride.findUniqueOrThrow({ where: { id: a.id } })).driverId).toBeNull();

    const c = await book(key, { address: "Aéroport CDG T2", ...CDG }, { address: "Paris", ...P }, new Date(start.getTime() + (a.durationMin + 32) * 60_000));
    expect((await call("/driver/loop", { token: d.token })).json.legs.map((l: any) => l.rideId)).toEqual([a.id, c.id]);
    const ok = await call("/driver/loop/take", { token: d.token, body: { rideIds: [a.id, c.id] } });
    expect(ok.json).toEqual({ status: "ASSIGNED", count: 2 });
    const taken = await prisma.ride.findMany({ where: { id: { in: [a.id, c.id] } } });
    expect(taken.every((r) => r.driverId === d.id && r.driverAckAt)).toBe(true);
    expect(await prisma.notification.count({ where: { driverId: d.id, type: "RIDE_ACCEPTED" } })).toBe(2);
  });

  it("refuse deux courses qui se chevauchent dans le même enchaînement", async () => {
    const d = await mkDriver(3);
    const key = (await call("/admin/partners", { admin: true, body: { name: "Loop2" } })).json.apiKey;
    const at = new Date(Date.now() + 3 * 3600_000);
    const a = await book(key, { address: "Paris", ...P }, { address: "CDG", ...CDG }, at);
    const b = await book(key, { address: "Paris", ...P }, { address: "Orly", ...ORLY }, new Date(at.getTime() + 10 * 60_000));
    const r = await call("/driver/loop/take", { token: d.token, body: { rideIds: [a.id, b.id] } });
    expect(r.status).toBe(409);
    expect(await prisma.ride.count({ where: { driverId: d.id } })).toBe(0);
  });
});
