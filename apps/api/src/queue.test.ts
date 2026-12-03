import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { DispatchService } from "./dispatch.service";
import { QueueService, queueZoneOf } from "./queue";

const CDG = { lat: 49.0097, lng: 2.5479 }, PARIS = { lat: 48.8566, lng: 2.3522 };

describe("règle : quelles courses passent par la file", () => {
  const now = new Date("2026-12-03T08:00:00Z");
  it("départ d'un aéroport dans moins de 30 min seulement", () => {
    expect(queueZoneOf({ pickupLat: CDG.lat, pickupLng: CDG.lng, pickupAt: new Date(now.getTime() + 20 * 60_000) }, now)).toBe("CDG");
    expect(queueZoneOf({ pickupLat: CDG.lat, pickupLng: CDG.lng, pickupAt: new Date(now.getTime() + 3 * 3600_000) }, now)).toBeNull(); // réservée à l'avance
    expect(queueZoneOf({ pickupLat: PARIS.lat, pickupLng: PARIS.lng, pickupAt: new Date(now.getTime() + 20 * 60_000) }, now)).toBeNull(); // pas un aéroport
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
  await prisma.$executeRawUnsafe('TRUNCATE "QueueEntry","Notification","OtpCode","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog" CASCADE');
});
let n = 0;
async function mkDriver(at = CDG) {
  n++;
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `Q${n}`, lastName: "Test", phone: `+3360015${String(n).padStart(4, "0")}`, email: `q${n}@test.fr`, vehicle: { plate: `QU-${String(n).padStart(3, "0")}-ZZ`, make: "Toyota", model: "Camry", category: "BERLINE" } } });
  const id: string = r.json.id;
  await prisma.document.createMany({ data: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"].map((type) => ({ driverId: id, type: type as any, storageKey: `k/${type}`, status: "APPROVED" as const })) });
  await call(`/admin/drivers/${id}/approve`, { admin: true, body: {} });
  const token: string = (await call("/driver/login", { body: { phone: r.json.phone, code: "000000" } })).json.token;
  await call("/driver/availability", { token, body: { availability: "AVAILABLE" } });
  await call("/driver/location", { token, body: at });
  return { id, token };
}
async function bookFromCdg(key: string, inMinutes: number) {
  const q = await call("/v1/quotes", { token: key, body: { pickup: { address: "Aéroport CDG T2", ...CDG }, dropoff: { address: "Paris", ...PARIS }, pickupAt: new Date(Date.now() + inMinutes * 60_000).toISOString(), category: "BERLINE", passengers: 1, luggage: 0 } });
  const b = await call("/v1/bookings", { token: key, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q.json.quoteId, externalReference: "QU", passenger: { firstName: "Zoe", lastName: "Martin", phone: "+33677777777", language: "fr" } } });
  return prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } });
}

describe("file d'attente : entrer, sortir, place", () => {
  it("entrée vérifiée (zone, en ligne, badge) ; place selon l'ordre d'arrivée ; on garde sa place en revenant", async () => {
    const far = await mkDriver(PARIS);
    expect((await call("/driver/queue/join", { token: far.token, body: { zone: "CDG" } })).json.message).toMatch(/pas dans la zone/);
    expect((await call("/driver/queue/join", { token: far.token, body: { zone: "GARE_NORD" } })).status).toBe(404);
    const a = await mkDriver(), b = await mkDriver();
    expect((await call("/driver/queue", { token: a.token })).json).toMatchObject({ enabled: true, here: { zone: "CDG" }, entry: null });
    expect((await call("/driver/queue/join", { token: a.token, body: { zone: "cdg" } })).json).toMatchObject({ zone: "CDG", position: 1, total: 1 });
    expect((await call("/driver/queue/join", { token: b.token, body: { zone: "CDG" } })).json).toMatchObject({ position: 2, total: 2 });
    expect((await call("/driver/queue/join", { token: a.token, body: { zone: "CDG" } })).json.position).toBe(1);
    const board = (await call("/admin/queues", { admin: true })).json;
    expect(board.find((z: any) => z.zone === "CDG").drivers.map((d: any) => d.driverId)).toEqual([a.id, b.id]);

    // Sortie : hors ligne, ou hors de la zone.
    await call("/driver/availability", { token: a.token, body: { availability: "SUSPENDED" } });
    expect((await call("/driver/queue", { token: b.token })).json.entry).toMatchObject({ position: 1, total: 1 });
    await call("/driver/location", { token: b.token, body: PARIS });
    expect(await prisma.queueEntry.count()).toBe(0);
  });

  it("badge aéroport exigé quand la règle du badge est active", async () => {
    const prev = process.env.AIRPORT_BADGE_ENABLED;
    process.env.AIRPORT_BADGE_ENABLED = "1";
    try {
      const d = await mkDriver();
      expect((await call("/driver/queue/join", { token: d.token, body: { zone: "CDG" } })).status).toBe(403);
      await prisma.document.create({ data: { driverId: d.id, type: "AIRPORT_BADGE" as any, storageKey: "k/badge", status: "APPROVED" } });
      expect((await call("/driver/queue/join", { token: d.token, body: { zone: "CDG" } })).json.position).toBe(1);
    } finally { if (prev === undefined) delete process.env.AIRPORT_BADGE_ENABLED; else process.env.AIRPORT_BADGE_ENABLED = prev; }
  });
});

describe("file d'attente : les courses au départ de l'aéroport", () => {
  it("proposée au n° 1, puis au n° 2 s'il laisse passer (il garde sa place) ; les autres ne peuvent pas la prendre", async () => {
    const key = (await call("/admin/partners", { admin: true, body: { name: "Q" } })).json.apiKey;
    const first = await mkDriver(), second = await mkDriver(), outside = await mkDriver(CDG);
    await call("/driver/queue/join", { token: first.token, body: { zone: "CDG" } });
    await call("/driver/queue/join", { token: second.token, body: { zone: "CDG" } });
    const ride = await bookFromCdg(key, 20);
    expect(await prisma.dispatchOffer.count({ where: { rideId: ride.id } })).toBe(0); // pas de tour d'offres classique
    const queue = app.get(QueueService);
    expect(await queue.sweep()).toBe(1);
    const offers = await prisma.dispatchOffer.findMany({ where: { rideId: ride.id, status: "PENDING" } });
    expect(offers.map((o) => o.driverId)).toEqual([first.id]);
    // Pas son tour : ni visible, ni prenable ; et pas d'alerte « course immédiate » à tous.
    expect((await call("/driver/open-rides", { token: outside.token })).json.rides).toEqual([]);
    expect((await call(`/driver/open-rides/${ride.id}/take`, { token: second.token, body: {} })).json.message).toMatch(/file d'attente/);
    expect(await app.get(DispatchService).broadcastImmediate()).toBe(0);
    expect((await call("/driver/open-rides", { token: first.token })).json.rides.map((r: any) => r.rideId)).toEqual([ride.id]);

    // Le n° 1 laisse passer : au bout de 60 s, la course passe au n° 2 ; le n° 1 reste n° 1.
    expect(await queue.sweep(new Date(Date.now() + 61_000))).toBe(1);
    expect((await prisma.dispatchOffer.findFirstOrThrow({ where: { rideId: ride.id, driverId: second.id } })).status).toBe("PENDING");
    expect((await call("/driver/queue", { token: first.token })).json.entry.position).toBe(1);
    const offer = await prisma.dispatchOffer.findFirstOrThrow({ where: { rideId: ride.id, driverId: second.id } });
    expect((await call(`/driver/offers/${offer.id}/accept`, { token: second.token, body: {} })).status).toBe(201);
    expect((await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).driverId).toBe(second.id);
    expect(await prisma.queueEntry.findUnique({ where: { driverId: second.id } })).toBeNull(); // course prise : sort de la file
  });

  it("file vide ou épuisée : la course redevient une course immédiate pour tous", async () => {
    const key = (await call("/admin/partners", { admin: true, body: { name: "Q2" } })).json.apiKey;
    const d = await mkDriver(PARIS);
    const ride = await bookFromCdg(key, 20);
    await app.get(QueueService).sweep();
    expect(await prisma.rideEvent.count({ where: { rideId: ride.id, type: "queue.done" } })).toBe(1);
    expect(await app.get(DispatchService).broadcastImmediate()).toBe(1);
    expect((await call("/driver/open-rides", { token: d.token })).json.rides.map((r: any) => r.rideId)).toEqual([ride.id]);
  });

  it("une course réservée plusieurs heures à l'avance ne passe pas par la file", async () => {
    const key = (await call("/admin/partners", { admin: true, body: { name: "Q3" } })).json.apiKey;
    const a = await mkDriver(), b = await mkDriver();
    await call("/driver/queue/join", { token: a.token, body: { zone: "CDG" } });
    const ride = await bookFromCdg(key, 6 * 60);
    expect((await prisma.dispatchOffer.findMany({ where: { rideId: ride.id } })).map((o) => o.driverId).sort()).toEqual([a.id, b.id].sort());
    expect(await app.get(QueueService).sweep()).toBe(0);
  });
});
