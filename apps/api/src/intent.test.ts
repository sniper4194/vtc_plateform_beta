import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { DispatchService } from "./dispatch.service";
import { intentMatch, rideKind, withinHours } from "./intent";

const CDG = { lat: 49.0097, lng: 2.5479 }, PARIS = { lat: 48.8566, lng: 2.3522 }, NORD = { lat: 48.8809, lng: 2.3553 }, BOULOGNE = { lat: 48.8397, lng: 2.2399 };
const trip = (a: { lat: number; lng: number }, b: { lat: number; lng: number }, at = "2026-12-03T08:30:00Z") => ({ pickupAt: new Date(at), pickupLat: a.lat, pickupLng: a.lng, dropoffLat: b.lat, dropoffLng: b.lng });

describe("règles d'Intent", () => {
  it("type de course : aéroport, gare, ville", () => {
    expect(rideKind(trip(PARIS, CDG))).toBe("AIRPORT");
    expect(rideKind(trip(NORD, BOULOGNE))).toBe("STATION");
    expect(rideKind(trip(BOULOGNE, PARIS))).toBe("CITY");
  });
  it("horaires à l'heure de Paris, y compris de nuit", () => {
    expect(withinHours(new Date("2026-12-03T08:30:00Z"), "08:00", "18:00")).toBe(true); // 9 h 30 à Paris
    expect(withinHours(new Date("2026-12-03T06:30:00Z"), "08:00", "18:00")).toBe(false); // 7 h 30
    expect(withinHours(new Date("2026-12-03T23:30:00Z"), "22:00", "06:00")).toBe(true); // 0 h 30
    expect(withinHours(new Date("2026-12-03T12:00:00Z"), "22:00", "06:00")).toBe(false);
  });
  it("« Pour vous » si rien n'est contredit et au moins une préférence est satisfaite", () => {
    const intent = { startTime: "08:00", endTime: "18:00", endZone: "PARIS", kinds: ["AIRPORT"], dailyTargetCents: null };
    expect(intentMatch(intent, trip(CDG, PARIS))).toEqual({ forYou: true, reasons: ["dans vos horaires", "course aéroport", "finit vers Paris"] });
    expect(intentMatch(intent, trip(BOULOGNE, PARIS)).forYou).toBe(false); // ville : type non préféré
    expect(intentMatch(intent, trip(CDG, PARIS, "2026-12-03T20:00:00Z")).forYou).toBe(false); // hors horaires
    expect(intentMatch(null, trip(CDG, PARIS))).toEqual({ forYou: false, reasons: [] });
    expect(intentMatch({ startTime: null, endTime: null, endZone: null, kinds: [], dailyTargetCents: 20000 }, trip(CDG, PARIS)).forYou).toBe(false);
  });
});

const prisma = new PrismaClient();
let app: INestApplication;
let base: string;
async function call(path: string, opts: { token?: string; admin?: boolean; body?: unknown; method?: string; headers?: Record<string, string> } = {}) {
  const res = await fetch(base + path, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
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
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `I${n}`, lastName: "Test", phone: `+3360012${String(n).padStart(4, "0")}`, email: `i${n}@test.fr`, vehicle: { plate: `IN-${String(n).padStart(3, "0")}-ZZ`, make: "Toyota", model: "Camry", category: "BERLINE" } } });
  const id: string = r.json.id;
  await prisma.document.createMany({ data: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"].map((type) => ({ driverId: id, type: type as any, storageKey: `k/${type}`, status: "APPROVED" as const })) });
  await call(`/admin/drivers/${id}/approve`, { admin: true, body: {} });
  const token: string = (await call("/driver/login", { body: { phone: r.json.phone, code: "000000" } })).json.token;
  await call("/driver/availability", { token, body: { availability: "AVAILABLE" } });
  return { id, token };
}

describe("HopCab Intent dans l'application", () => {
  it("le chauffeur déclare, voit « Pour vous » dans le Radar, puis efface ; rien n'est caché ni retiré du dispatch", async () => {
    const d = await mkDriver(1), other = await mkDriver(2);
    const key = (await call("/admin/partners", { admin: true, body: { name: "Intent" } })).json.apiKey;
    const at = new Date(Date.now() + 2 * 86400_000);
    for (const [from, to] of [[{ address: "Aéroport CDG T2", ...CDG }, { address: "Paris", ...PARIS }], [{ address: "Boulogne", ...BOULOGNE }, { address: "Paris", ...PARIS }]]) {
      const q = await call("/v1/quotes", { token: key, body: { pickup: from, dropoff: to, pickupAt: at.toISOString(), category: "BERLINE", passengers: 1, luggage: 0 } });
      await call("/v1/bookings", { token: key, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q.json.quoteId, externalReference: "IN", passenger: { firstName: "Ana", lastName: "Petrova", phone: "+33644444444", language: "fr" } } });
    }
    expect((await call("/driver/intent", { token: d.token })).json).toMatchObject({ startTime: null, kinds: [], today: { plannedCents: 0, targetCents: null } });
    expect((await call("/driver/intent", { token: d.token, body: { startTime: "25:00" } })).status).toBe(422);
    expect((await call("/driver/intent", { token: d.token, body: { kinds: ["AIRPORT"], endZone: "PARIS", dailyTargetEuros: 250 } })).json).toMatchObject({ kinds: ["AIRPORT"], endZone: "PARIS", dailyTargetEuros: 250 });
    const rides = (await call("/driver/open-rides", { token: d.token })).json.rides;
    expect(rides).toHaveLength(2); // rien n'est caché
    const airport = rides.find((r: any) => r.pickup.includes("CDG"));
    expect(airport.intent).toEqual({ forYou: true, reasons: ["course aéroport", "finit vers Paris"] });
    expect(rides.find((r: any) => r.pickup === "Boulogne").intent.forYou).toBe(false);
    // L'autre chauffeur (sans préférence) reçoit les mêmes offres : le dispatch n'en tient pas compte.
    expect((await call("/driver/open-rides", { token: other.token })).json.rides).toHaveLength(2);
    const ride = await prisma.ride.findFirstOrThrow({ where: { pickupAddress: "Boulogne" } });
    const { rested } = await app.get(DispatchService).eligibleDrivers(ride, { requireAvailable: true });
    expect(rested.map((x) => x.id).sort()).toEqual([d.id, other.id].sort());
    expect((await call("/driver/intent", { token: d.token, method: "DELETE" })).json).toMatchObject({ kinds: [], endZone: null });
    expect(await prisma.driverIntent.count()).toBe(0);
    expect((await call("/driver/intent", { token: "x" })).status).toBe(401);
  });
});
