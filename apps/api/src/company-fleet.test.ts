import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { DispatchService } from "./dispatch.service";

// Gérant de flotte (demande de l'utilisateur du 05/12/2026) : la société prend une course, puis choisit le chauffeur.
// Course HopCab Trip CDG Berline 55 € TTC → prix de départ 30,00 €, plafond des propositions 37,50 €.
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
  await prisma.$executeRawUnsafe('TRUNCATE "Notification","OtpCode","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","PartnerContract","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog","RideBid" CASCADE');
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
async function book(key: string, category: string, inHours = 72) {
  const q = await call("/v1/quotes", { token: key, body: { pickup: CDG, dropoff: PARIS, pickupAt: new Date(Date.now() + inHours * 3600_000).toISOString(), category, passengers: 1, luggage: 0 } });
  expect(q.status).toBe(201);
  const b = await call("/v1/bookings", { token: key, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q.json.quoteId, externalReference: "TR", passenger: { firstName: "Lea", lastName: "Novak", phone: "+33688888888", language: "fr" } } });
  return { quote: q.json, ride: await prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } }) };
}

async function company(name: string) {
  return (await call("/admin/companies", { admin: true, body: { name } })).json as { companyId: string; accessKey: string };
}
async function fleetDriver(companyId: string, category = "BERLINE") {
  const d = await mkDriver(category);
  await prisma.driver.update({ where: { id: d.id }, data: { companyId } });
  return d;
}
const ADMIN = { id: "a-1", email: "tour@test.fr", role: "ADMIN" as const, actor: "admin:tour@test.fr" };

describe("gérant de flotte : prendre des courses puis les distribuer", () => {
  it("prend une course, elle disparaît du Radar des autres, puis il l'attribue et change de chauffeur", async () => {
    const booking = await partner("Booking.com", true);
    const co = await company("Navettes Lumière");
    const a = await fleetDriver(co.companyId), b = await fleetDriver(co.companyId);
    const solo = await mkDriver("BERLINE");
    const { ride } = await book(booking.apiKey, "BERLINE");

    const open = (await call("/company/fleet/open", { token: co.accessKey })).json;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ rideId: ride.id, priceCents: 3000, drivers: 2, trip: true, bid: { max: 3, remaining: 3 } });
    expect(JSON.stringify(open)).not.toMatch(/3750|5000|5500/); // ni plafond, ni HT, ni prix client

    expect((await call(`/company/fleet/${ride.id}/take`, { token: co.accessKey, body: {} })).json).toEqual({ status: "HELD", priceCents: 3000 });
    // Plus proposée aux autres : ni Radar, ni prise directe, ni deuxième société.
    expect((await call("/driver/open-rides", { token: solo.token })).json.rides).toHaveLength(0);
    expect((await call(`/driver/open-rides/${ride.id}/take`, { token: solo.token, body: {} })).status).toBe(409);
    const other = await company("Autre flotte");
    await fleetDriver(other.companyId);
    expect((await call(`/company/fleet/${ride.id}/take`, { token: other.accessKey, body: {} })).status).toBe(409);
    expect((await call(`/company/fleet/${ride.id}/assign`, { token: other.accessKey, body: { driverId: a.id } })).status).toBe(404);
    expect(await prisma.dispatchOffer.count({ where: { rideId: ride.id, status: "PENDING" } })).toBe(0);

    const held = (await call("/company/fleet/held", { token: co.accessKey })).json;
    expect(held[0]).toMatchObject({ rideId: ride.id, status: "DISPATCHING", driver: null, priceCents: 3000 });
    expect(held[0].candidates.map((c: any) => c.id).sort()).toEqual([a.id, b.id].sort());
    // Un chauffeur d'une autre société ne peut pas être choisi.
    expect((await call(`/company/fleet/${ride.id}/assign`, { token: co.accessKey, body: { driverId: solo.id } })).status).toBe(404);

    expect((await call(`/company/fleet/${ride.id}/assign`, { token: co.accessKey, body: { driverId: a.id } })).json).toEqual({ status: "ASSIGNED" });
    let r = await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } });
    expect(r).toMatchObject({ status: "ASSIGNED", driverId: a.id, driverNetCents: 3000, heldByCompanyId: co.companyId });
    expect((await call("/driver/rides", { token: a.token })).json.map((x: any) => x.rideId)).toContain(ride.id);

    // Changement de chauffeur avant le départ : A est prévenu, B a la mission au même prix.
    expect((await call(`/company/fleet/${ride.id}/assign`, { token: co.accessKey, body: { driverId: b.id } })).json).toEqual({ status: "ASSIGNED" });
    r = await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } });
    expect(r).toMatchObject({ status: "ASSIGNED", driverId: b.id, driverNetCents: 3000 });
    expect(await prisma.notification.count({ where: { driverId: a.id, type: "RIDE_CANCELLED" } })).toBe(1);
    expect((await call("/driver/rides", { token: a.token })).json.map((x: any) => x.rideId)).not.toContain(ride.id);

    // Mission commencée : plus de changement.
    expect((await call(`/driver/rides/${ride.id}/en-route`, { token: b.token, body: {} })).status).toBeLessThan(300);
    expect((await call(`/company/fleet/${ride.id}/assign`, { token: co.accessKey, body: { driverId: a.id } })).status).toBe(409);
  });

  it("propose un prix HopCab Trip avec la même règle, et le prix accepté va au chauffeur choisi", async () => {
    const booking = await partner("Booking.com", true);
    const co = await company("Flotte Iris");
    const a = await fleetDriver(co.companyId);
    const { ride } = await book(booking.apiKey, "BERLINE");
    expect((await call(`/company/fleet/${ride.id}/bid`, { token: co.accessKey, body: { amountCents: 3000 } })).status).toBe(422);
    expect((await call(`/company/fleet/${ride.id}/bid`, { token: co.accessKey, body: { amountCents: 4000 } })).json).toMatchObject({ accepted: false, remaining: 2 });
    expect((await call("/company/fleet/open", { token: co.accessKey })).json[0].bid).toEqual({ max: 3, remaining: 2 });
    expect((await call(`/company/fleet/${ride.id}/bid`, { token: co.accessKey, body: { amountCents: 3700 } })).json).toMatchObject({ accepted: true });
    expect(await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).toMatchObject({ heldByCompanyId: co.companyId, heldPriceCents: 3700, status: "DISPATCHING" });
    await call(`/company/fleet/${ride.id}/assign`, { token: co.accessKey, body: { driverId: a.id } });
    expect(await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).toMatchObject({ driverId: a.id, driverNetCents: 3700, commissionCents: 5500 - 3700 });
    expect(await prisma.rideBid.count({ where: { rideId: ride.id, companyId: co.companyId } })).toBe(2);
  });

  it("sans chauffeur capable, la course n'est ni listée ni prenable ; rendue, elle revient au Radar", async () => {
    const booking = await partner("Booking.com", true);
    const co = await company("Flotte Van");
    await fleetDriver(co.companyId, "VAN");
    const solo = await mkDriver("BERLINE");
    const { ride } = await book(booking.apiKey, "BERLINE");
    expect((await call("/company/fleet/open", { token: co.accessKey })).json).toHaveLength(0);
    expect((await call(`/company/fleet/${ride.id}/take`, { token: co.accessKey, body: {} })).status).toBe(409);

    const co2 = await company("Flotte Berline");
    await fleetDriver(co2.companyId);
    await call(`/company/fleet/${ride.id}/take`, { token: co2.accessKey, body: {} });
    expect((await call("/driver/open-rides", { token: solo.token })).json.rides).toHaveLength(0);
    expect((await call(`/company/fleet/${ride.id}/release`, { token: co2.accessKey, body: {} })).json).toEqual({ status: "RELEASED" });
    expect((await call("/driver/open-rides", { token: solo.token })).json.rides.map((x: any) => x.rideId)).toEqual([ride.id]);
  });

  it("chauffeur de la société qui rend la mission : elle revient à la société ; à risque, la tour voit la société et peut lever la réservation", async () => {
    const booking = await partner("Booking.com", true);
    const co = await company("Navettes Delta");
    const a = await fleetDriver(co.companyId);
    const solo = await mkDriver("BERLINE");
    const { ride } = await book(booking.apiKey, "BERLINE", 2); // dans 2 h : déjà « à risque » au prochain balayage
    await call(`/company/fleet/${ride.id}/take`, { token: co.accessKey, body: {} });
    await call(`/company/fleet/${ride.id}/assign`, { token: co.accessKey, body: { driverId: a.id } });
    expect((await call(`/driver/rides/${ride.id}/cancel`, { token: a.token, body: {} })).status).toBeLessThan(300);
    expect(await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).toMatchObject({ status: "DISPATCHING", driverId: null, heldByCompanyId: co.companyId });
    expect((await call("/driver/open-rides", { token: solo.token })).json.rides).toHaveLength(0);
    // Le chauffeur qui l'a rendue n'est plus proposé.
    expect((await call("/company/fleet/held", { token: co.accessKey })).json[0].candidates).toEqual([]);

    const dispatch = app.get(DispatchService);
    await dispatch.sweep();
    expect(await prisma.dispatchOffer.count({ where: { rideId: ride.id, status: "PENDING" } })).toBe(0); // pas d'offres aux autres
    const alert = (await call("/admin/alerts", { admin: true })).json.find((x: any) => x.reason === "AT_RISK" && x.rideId === ride.id);
    expect(alert).toMatchObject({ heldBy: "Navettes Delta" });
    expect((await call("/company/fleet/held", { token: co.accessKey })).json[0].atRisk).toBe(true);

    // Levée par la tour : compte nominatif et motif obligatoires.
    expect((await call(`/admin/rides/${ride.id}/release-hold`, { admin: true, body: { reason: "société injoignable" } })).status).toBe(403);
    await dispatch.adminReleaseHold(ride.id, ADMIN, "société injoignable");
    expect(await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).toMatchObject({ heldByCompanyId: null, status: "DISPATCHING" });
    expect((await call("/driver/open-rides", { token: solo.token })).json.rides.map((x: any) => x.rideId)).toEqual([ride.id]);
    expect(await prisma.rideEvent.count({ where: { rideId: ride.id, type: "company.hold_lifted" } })).toBe(1);
  });

  it("la tour peut attribuer une course tenue à un autre chauffeur : la réservation de la société est levée", async () => {
    const booking = await partner("Booking.com", true);
    const co = await company("Flotte Kappa");
    await fleetDriver(co.companyId);
    const solo = await mkDriver("BERLINE");
    const { ride } = await book(booking.apiKey, "BERLINE");
    await call(`/company/fleet/${ride.id}/take`, { token: co.accessKey, body: {} });
    await app.get(DispatchService).adminAssign(ride.id, ADMIN, { driverId: solo.id, priceCents: 3000, verbalConsentConfirmed: true });
    expect(await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).toMatchObject({ driverId: solo.id, heldByCompanyId: null });
    expect((await call("/company/fleet/held", { token: co.accessKey })).json).toHaveLength(0);
  });

  it("refuse sans clé société", async () => {
    expect((await call("/company/fleet/open")).status).toBe(401);
  });
});
