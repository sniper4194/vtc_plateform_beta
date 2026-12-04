import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";

// Règle de prix chauffeur HopCab Trip (décision écrite de l'utilisateur du 04/12/2026) : prix de départ fixe = 60 % du HT,
// 3 propositions au plus, acceptées automatiquement si HopCab garde au moins 25 % du HT. Forfait CDG Berline 55 € TTC
// → 50,00 € HT → départ 30,00 €, plafond 37,50 €.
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
  await prisma.$executeRawUnsafe('TRUNCATE "Notification","OtpCode","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","PartnerContract","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog" CASCADE');
});
const CDG = { address: "Aéroport CDG T2", lat: 49.0097, lng: 2.5479 }, PARIS = { address: "10 rue de Rivoli, Paris", lat: 48.8566, lng: 2.3522 };
let n = 0;
async function mkDriver(category: string) {
  n++;
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `T${n}`, lastName: "Test", phone: `+3360016${String(n).padStart(4, "0")}`, email: `t${n}@test.fr`, vehicle: { plate: `TR-${String(n).padStart(3, "0")}-ZZ`, make: "Mercedes", model: "Classe S", category } } });
  expect(r.status).toBe(201);
  const id: string = r.json.id;
  await prisma.document.createMany({ data: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"].map((type) => ({ driverId: id, type: type as any, storageKey: `k/${type}`, status: "APPROVED" as const })) });
  await call(`/admin/drivers/${id}/approve`, { admin: true, body: {} });
  const token: string = (await call("/driver/login", { body: { phone: r.json.phone, code: "000000" } })).json.token;
  await call("/driver/availability", { token, body: { availability: "AVAILABLE" } });
  return { id, token };
}
async function partner(name: string, trip: boolean) {
  const p = (await call("/admin/partners", { admin: true, body: { name } })).json;
  if (trip) expect((await call(`/admin/channels/partners/${p.partnerId}/trip`, { admin: true, body: { trip: true } })).json).toEqual({ trip: true });
  return p as { partnerId: string; apiKey: string };
}
async function book(key: string, category: string) {
  const q = await call("/v1/quotes", { token: key, body: { pickup: CDG, dropoff: PARIS, pickupAt: new Date(Date.now() + 3 * 86400_000).toISOString(), category, passengers: 1, luggage: 0 } });
  expect(q.status).toBe(201);
  const b = await call("/v1/bookings", { token: key, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q.json.quoteId, externalReference: "TR", passenger: { firstName: "Lea", lastName: "Novak", phone: "+33688888888", language: "fr" } } });
  return { quote: q.json, ride: await prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } }) };
}

describe("propositions de prix sur les courses HopCab Trip", () => {
  it("prix de départ fixe, 3 propositions, la bonne est acceptée et attribue la course", async () => {
    const booking = await partner("Booking.com", true);
    const d = await mkDriver("BERLINE");
    const { ride } = await book(booking.apiKey, "BERLINE");
    expect(ride.priceCents).toBe(5500);
    const seen = (await call("/driver/open-rides", { token: d.token })).json.rides[0];
    expect(seen).toMatchObject({ netCents: 3000, priceRising: false, bid: { max: 3, remaining: 3 } });
    expect(JSON.stringify(seen)).not.toMatch(/3750|5000|5500/); // ni plafond, ni prix HT, ni prix client

    const low = await call(`/driver/open-rides/${ride.id}/bid`, { token: d.token, body: { amountCents: 3000 } });
    expect(low.status).toBe(422); // pas au-dessus du prix affiché : l'essai ne compte pas
    expect((await call(`/driver/open-rides/${ride.id}/bid`, { token: d.token, body: { amountCents: 4000 } })).json).toMatchObject({ accepted: false, remaining: 2 });
    expect((await call("/driver/open-rides", { token: d.token })).json.rides[0].bid).toEqual({ max: 3, remaining: 2 });
    expect((await call(`/driver/open-rides/${ride.id}/bid`, { token: d.token, body: { amountCents: 3751 } })).json).toMatchObject({ accepted: false, remaining: 1 });
    const ok = await call(`/driver/open-rides/${ride.id}/bid`, { token: d.token, body: { amountCents: 3750 } });
    expect(ok.json).toMatchObject({ status: "ASSIGNED", accepted: true, remaining: 0 });
    const after = await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } });
    expect(after).toMatchObject({ status: "ASSIGNED", driverId: d.id, driverNetCents: 3750, commissionCents: 1750 });
    expect(await prisma.rideBid.count({ where: { rideId: ride.id } })).toBe(3);
    const types = (await prisma.rideEvent.findMany({ where: { rideId: ride.id }, orderBy: { createdAt: "asc" } })).map((e) => e.type);
    expect(types.filter((t) => t.startsWith("ride.bid"))).toEqual(["ride.bid_refused", "ride.bid_refused", "ride.bid_accepted"]);
  });

  it("après 3 refus : plus de proposition, mais le prix affiché reste acceptable", async () => {
    const booking = await partner("Booking.com", true);
    const d = await mkDriver("BERLINE");
    const { ride } = await book(booking.apiKey, "BERLINE");
    for (let i = 0; i < 3; i++) expect((await call(`/driver/open-rides/${ride.id}/bid`, { token: d.token, body: { amountCents: 9000 } })).json.accepted).toBe(false);
    const fourth = await call(`/driver/open-rides/${ride.id}/bid`, { token: d.token, body: { amountCents: 3100 } });
    expect(fourth.status).toBe(409);
    expect(fourth.json.message).toContain("prix affiché");
    expect((await call(`/driver/open-rides/${ride.id}/take`, { token: d.token, body: {} })).status).toBe(201);
    expect(await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).toMatchObject({ driverId: d.id, driverNetCents: 3000, commissionCents: 2500 });
  });

  it("le premier qui obtient la course la garde ; les autres ne peuvent plus proposer", async () => {
    const booking = await partner("Booking.com", true);
    const a = await mkDriver("BERLINE"), b = await mkDriver("BERLINE");
    const { ride } = await book(booking.apiKey, "BERLINE");
    expect((await call(`/driver/open-rides/${ride.id}/bid`, { token: a.token, body: { amountCents: 3500 } })).json.accepted).toBe(true);
    const late = await call(`/driver/open-rides/${ride.id}/bid`, { token: b.token, body: { amountCents: 3200 } });
    expect(late.status).toBe(409);
    expect(await prisma.rideBid.count({ where: { driverId: b.id } })).toBe(0);
  });

  it("courses hors HopCab Trip : pas de proposition, échelle de prix habituelle", async () => {
    const hotel = await partner("Hôtel du Parc", false);
    const d = await mkDriver("BERLINE");
    const { ride } = await book(hotel.apiKey, "BERLINE");
    expect((await call("/driver/open-rides", { token: d.token })).json.rides[0].bid).toBeNull();
    expect((await call(`/driver/open-rides/${ride.id}/bid`, { token: d.token, body: { amountCents: 3500 } })).status).toBe(409);
  });

  it("montant invalide refusé", async () => {
    const booking = await partner("Booking.com", true);
    const d = await mkDriver("BERLINE");
    const { ride } = await book(booking.apiKey, "BERLINE");
    for (const amountCents of [-5, 12.5, "35"]) expect((await call(`/driver/open-rides/${ride.id}/bid`, { token: d.token, body: { amountCents } })).status).toBe(422);
    expect(await prisma.rideBid.count()).toBe(0);
  });
});
