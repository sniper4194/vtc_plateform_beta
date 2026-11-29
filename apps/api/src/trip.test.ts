import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { parseCategory } from "./csv-import";
import { tripCategory } from "./trip";

describe("règles CliCab Trip et Prestige", () => {
  it("catégories haut de gamme gardées, Green surclassée en Berline", () => {
    expect(["BERLINE", "BUSINESS", "VAN", "PRESTIGE"].map((c) => tripCategory(c))).toEqual(["BERLINE", "BUSINESS", "VAN", "PRESTIGE"]);
    expect(tripCategory("GREEN")).toBe("BERLINE");
  });
  it("import de fichier : Classe S / luxe → Prestige, Business reste Business", () => {
    expect(parseCategory("Mercedes S-Class")).toBe("PRESTIGE");
    expect(parseCategory("Luxury sedan")).toBe("PRESTIGE");
    expect(parseCategory("Business class")).toBe("BUSINESS");
    expect(parseCategory("Executive")).toBe("BUSINESS");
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

describe("CliCab Trip (Booking.com et autres plateformes de voyage)", () => {
  it("Green demandée → Berline au prix Berline ; le chauffeur voit « CliCab Trip », jamais « Booking.com »", async () => {
    const booking = await partner("Booking.com", true);
    const berline = await mkDriver("BERLINE"), green = await mkDriver("GREEN");
    const { quote, ride } = await book(booking.apiKey, "GREEN");
    expect(quote).toMatchObject({ category: "BERLINE", total: 55 }); // forfait CDG Berline
    expect(ride).toMatchObject({ category: "BERLINE", trip: true });
    const seen = (await call("/driver/open-rides", { token: berline.token })).json.rides;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ partner: "CliCab Trip", trip: true });
    expect(JSON.stringify(seen)).not.toContain("Booking");
    expect((await call("/driver/open-rides", { token: green.token })).json.rides).toEqual([]); // voiture non haut de gamme
    await call(`/driver/open-rides/${ride.id}/take`, { token: berline.token, body: {} });
    const agenda = (await call("/driver/rides", { token: berline.token })).json;
    expect(agenda[0].partner).toBe("CliCab Trip");
  });

  it("toute autre plateforme de voyage, cochée dès sa création (ex. Transferz)", async () => {
    const created = (await call("/admin/partners", { admin: true, body: { name: "Transferz", trip: true } })).json;
    const berline = await mkDriver("BERLINE");
    const { ride } = await book(created.apiKey, "GREEN");
    expect(ride).toMatchObject({ category: "BERLINE", trip: true });
    const seen = (await call("/driver/open-rides", { token: berline.token })).json.rides[0];
    expect(seen.partner).toBe("CliCab Trip");
    expect(JSON.stringify(seen)).not.toContain("Transferz");
  });

  it("les autres donneurs d'ordre restent ouverts à toutes les voitures, Green comprise", async () => {
    const hotel = await partner("Hôtel du Parc", false);
    const green = await mkDriver("GREEN");
    const { ride } = await book(hotel.apiKey, "GREEN");
    expect(ride).toMatchObject({ category: "GREEN", trip: false });
    expect((await call("/driver/open-rides", { token: green.token })).json.rides[0]).toMatchObject({ partner: "Hôtel du Parc", trip: false });
  });

  it("Prestige : forfait CDG 110 €, proposée seulement aux voitures Prestige", async () => {
    const booking = await partner("Booking.com", true);
    const prestige = await mkDriver("PRESTIGE"), business = await mkDriver("BUSINESS");
    const { quote, ride } = await book(booking.apiKey, "PRESTIGE");
    expect(quote).toMatchObject({ category: "PRESTIGE", total: 110 });
    expect((await call("/driver/open-rides", { token: prestige.token })).json.rides.map((r: any) => r.rideId)).toEqual([ride.id]);
    expect((await call("/driver/open-rides", { token: business.token })).json.rides).toEqual([]);
  });
});
