import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { coverSplit } from "./external-cover";

describe("partage du surcoût d'un secours", () => {
  it("surcoût réel plafonné par le barème ; sans coupable, tout reste à CliCab", () => {
    expect(coverSplit(8000, 4400, 6600)).toEqual({ surchargeCents: 3600, driverShareCents: 3600, platformCents: 0 });
    expect(coverSplit(15000, 4400, 6600)).toEqual({ surchargeCents: 10600, driverShareCents: 6600, platformCents: 4000 });
    expect(coverSplit(3000, 4400, 6600)).toEqual({ surchargeCents: 0, driverShareCents: 0, platformCents: 0 }); // secours moins cher
    expect(coverSplit(8000, 4400, null)).toEqual({ surchargeCents: 3600, driverShareCents: 0, platformCents: 3600 });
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
  await prisma.$executeRawUnsafe('TRUNCATE "ExternalCover","DriverPenalty","Notification","OtpCode","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog" CASCADE');
});
const CDG = { address: "Aéroport CDG T2", lat: 49.0097, lng: 2.5479 }, PARIS = { address: "10 rue de Rivoli, Paris", lat: 48.8566, lng: 2.3522 };
let n = 0;
async function mkDriver() {
  n++;
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `Nina${n}`, lastName: "Kowalski", phone: `+3360018${String(n).padStart(4, "0")}`, email: `ec${n}@test.fr`, vehicle: { plate: `EC-${String(n).padStart(3, "0")}-ZZ`, make: "Skoda", model: "Superb", category: "BERLINE" } } });
  expect(r.status).toBe(201);
  const id: string = r.json.id;
  await prisma.document.createMany({ data: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"].map((type) => ({ driverId: id, type: type as any, storageKey: `k/${type}`, status: "APPROVED" as const })) });
  await call(`/admin/drivers/${id}/approve`, { admin: true, body: {} });
  const token: string = (await call("/driver/login", { body: { phone: r.json.phone, code: "000000" } })).json.token;
  return { id, token };
}
/** Course CDG → Paris en Berline dans 3 h : forfait 55 €, 44 € pour le chauffeur (commission 20 %). */
async function ride() {
  const p = (await call("/admin/partners", { admin: true, body: { name: "Hôtel Lumière" } })).json;
  const q = await call("/v1/quotes", { token: p.apiKey, body: { pickup: CDG, dropoff: PARIS, pickupAt: new Date(Date.now() + 3 * 3600_000).toISOString(), category: "BERLINE", passengers: 1, luggage: 0 } });
  const b = await call("/v1/bookings", { token: p.apiKey, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q.json.quoteId, externalReference: "EC", passenger: { firstName: "Paul", lastName: "Martin", phone: "+33677777777", language: "fr" } } });
  const r = await prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } });
  expect(r).toMatchObject({ priceCents: 5500, driverNetCents: 4400 });
  return r;
}

describe("secours externe (Uber, Bolt, taxi…)", () => {
  it("chauffeur qui a rendu la mission : sa pénalité est ramenée au surcoût réel ; course close, bilan du mois", async () => {
    const d = await mkDriver();
    const r = await ride();
    expect((await call(`/driver/open-rides/${r.id}/take`, { token: d.token, body: {} })).status).toBe(201);
    expect((await call(`/driver/rides/${r.id}/cancel`, { token: d.token, body: {} })).status).toBe(201);
    const pen = await prisma.driverPenalty.findFirstOrThrow({ where: { rideId: r.id } });
    expect(pen.amountCents).toBe(6600); // barème : moins de 6 h avant = 150 % de 44 €

    const s = (await call(`/admin/rides/${r.id}/cover`, { admin: true })).json;
    expect(s.suspects).toEqual([expect.objectContaining({ driverId: d.id, why: "a rendu la mission", scaleCents: 6600 })]);

    const res = await call(`/admin/rides/${r.id}/cover`, { admin: true, body: { provider: "UBER", costCents: 8000, faultDriverId: d.id, note: "Uber X" } });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ surchargeCents: 3600, driverShareCents: 3600, platformCents: 0, scaleCents: 6600 });
    expect((await prisma.driverPenalty.findUniqueOrThrow({ where: { id: pen.id } })).amountCents).toBe(3600);
    expect(await prisma.ride.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "COMPLETED", driverId: null, driverNetCents: 8000 });
    expect(await prisma.notification.count({ where: { type: "PENALTY_ADJUSTED" } })).toBe(1);

    // Deuxième secours sur la même course : refusé.
    expect((await call(`/admin/rides/${r.id}/cover`, { admin: true, body: { provider: "TAXI", costCents: 1000 } })).status).toBe(409);

    const rep = (await call("/admin/covers", { admin: true })).json;
    expect(rep.totals).toEqual({ count: 1, costCents: 8000, surchargeCents: 3600, recoveredCents: 3600, platformCents: 0 });
    expect(rep.rows[0]).toMatchObject({ provider: "UBER", faultDriver: `Nina${n} Kowalski` });
  });

  it("chauffeur absent qui a gardé la mission : pénalité « abandonnée » plafonnée par le barème", async () => {
    const d = await mkDriver();
    const r = await ride();
    await call(`/driver/open-rides/${r.id}/take`, { token: d.token, body: {} });
    const res = await call(`/admin/rides/${r.id}/cover`, { admin: true, body: { provider: "TAXI", costCents: 15000, faultDriverId: d.id } });
    expect(res.json).toMatchObject({ surchargeCents: 10600, driverShareCents: 6600, platformCents: 4000 });
    expect(await prisma.driverPenalty.findFirstOrThrow({ where: { rideId: r.id } })).toMatchObject({ kind: "ABANDONED", amountCents: 6600, driverId: d.id });
  });

  it("course sans coupable : rien n'est imputé ; un chauffeur étranger à la course ne peut pas être désigné", async () => {
    const outsider = await mkDriver();
    const r = await ride();
    expect((await call(`/admin/rides/${r.id}/cover`, { admin: true, body: { provider: "BOLT", costCents: 7000, faultDriverId: outsider.id } })).status).toBe(422);
    const res = await call(`/admin/rides/${r.id}/cover`, { admin: true, body: { provider: "BOLT", costCents: 7000 } });
    expect(res.json).toMatchObject({ surchargeCents: 2600, driverShareCents: 0, platformCents: 2600 });
    expect(await prisma.driverPenalty.count()).toBe(0);
  });

  it("contrôle d'accès : un chauffeur ou une personne sans compte ne peut rien saisir", async () => {
    const d = await mkDriver();
    const r = await ride();
    expect((await call(`/admin/rides/${r.id}/cover`, { token: d.token, body: { provider: "UBER", costCents: 1 } })).status).toBe(401);
    expect((await call(`/admin/rides/${r.id}/cover`, { body: { provider: "UBER", costCents: 1 } })).status).toBe(401);
    expect((await call("/admin/covers")).status).toBe(401);
  });
});
