import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { manualAssignment } from "../test/manual-assignment";
import { AppModule } from "./app.module";
import { AeroApiProvider, FlightAwareService, identOf, pickFlight, toFlightInfo } from "./flightaware";
import { FlightsService, pollEveryMs } from "./flights.service";
import { PushService } from "./push";

describe("lecture des réponses FlightAware AeroAPI", () => {
  const at = new Date("2026-12-03T09:00:00Z");
  it("numéro de vol, choix du bon vol, atterrissage", () => {
    expect(identOf(" af 1234 ")).toBe("AF1234");
    const flights = [
      { scheduled_on: "2026-12-02T09:05:00Z", estimated_on: "2026-12-02T09:10:00Z" }, // la veille
      { scheduled_on: "2026-12-03T09:05:00Z", estimated_on: "2026-12-03T09:40:00Z" },
    ];
    expect(pickFlight(flights, at)).toBe(flights[1]);
    expect(pickFlight([{ scheduled_on: "2026-12-03T20:00:00Z" }], at)).toBeNull(); // trop loin : autre vol
    expect(toFlightInfo(flights[1])).toEqual({ estimatedArrivalAt: new Date("2026-12-03T09:40:00Z") });
    expect(toFlightInfo({ scheduled_on: "2026-12-03T09:05:00Z", actual_on: "2026-12-03T09:21:00Z" })).toEqual({ estimatedArrivalAt: new Date("2026-12-03T09:21:00Z"), status: "LANDED" });
    // « cancelled » = plus suivi par FlightAware, pas forcément annulé : pas de « vol annulé ».
    expect(toFlightInfo({ scheduled_on: "2026-12-03T09:05:00Z", cancelled: true }).status).toBeUndefined();
  });
  it("requête : adresse, clé dans x-apikey, période sur l'heure de départ ; sans clé, aucune requête", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ flights: [{ scheduled_on: "2026-12-03T09:00:00Z", actual_on: "2026-12-03T08:55:00Z" }] }), { status: 200 }));
    const info = await new AeroApiProvider(async () => "cle-essai-0123456789", fetcher as any).lookup("af 1234", at);
    expect(info).toEqual({ estimatedArrivalAt: new Date("2026-12-03T08:55:00Z"), status: "LANDED" });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://aeroapi.flightaware.com/aeroapi/flights/AF1234?ident_type=designator&start=2026-12-02T13%3A00%3A00Z&end=2026-12-03T10%3A00%3A00Z");
    expect(init.headers).toMatchObject({ "x-apikey": "cle-essai-0123456789" });
    const none = vi.fn();
    expect(await new AeroApiProvider(async () => null, none as any).lookup("AF1234", at)).toBeNull();
    expect(none).not.toHaveBeenCalled();
  });
  it("fréquence : espacée loin de l'atterrissage, rapprochée dans l'heure qui l'entoure", () => {
    expect(pollEveryMs(new Date(at.getTime() + 5 * 3600_000), at)).toBe(15 * 60_000);
    expect(pollEveryMs(new Date(at.getTime() + 30 * 60_000), at)).toBe(3 * 60_000);
    expect(pollEveryMs(new Date(at.getTime() - 10 * 60_000), at)).toBe(3 * 60_000);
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
  await prisma.$executeRawUnsafe('TRUNCATE "AppSecret","AdminUser","Notification","OtpCode","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog" CASCADE');
  app.get(FlightAwareService).reset();
});

describe("atterrissage annoncé au chauffeur", () => {
  it("vol posé selon FlightAware : message et notification sur le canal « Atterrissages » ; plus d'interrogation ensuite", async () => {
    const fa = app.get(FlightAwareService), flights = app.get(FlightsService), push = app.get(PushService);
    const r = await call("/admin/drivers", { admin: true, body: { firstName: "Lena", lastName: "Fischer", phone: "+33600130001", email: "lena@test.fr", vehicle: { plate: "FA-001-ZZ", make: "Toyota", model: "Camry", category: "BERLINE" } } });
    const key = (await call("/admin/partners", { admin: true, body: { name: "FA" } })).json.apiKey;
    const pickupAt = new Date(Date.now() + 40 * 60_000);
    const q = await call("/v1/quotes", { token: key, body: { pickup: { address: "Aéroport CDG T2", lat: 49.0097, lng: 2.5479 }, dropoff: { address: "Paris", lat: 48.8566, lng: 2.3522 }, pickupAt: pickupAt.toISOString(), category: "BERLINE", passengers: 1, luggage: 0, flightNumber: "AF1234" } });
    const b = await call("/v1/bookings", { token: key, headers: { "idempotency-key": "fa1" }, body: { quoteId: q.json.quoteId, externalReference: "FA", passenger: { firstName: "Omar", lastName: "Sy", phone: "+33655555555", language: "fr" } } });
    const ride = await prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } });
    await prisma.document.createMany({ data: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"].map((type) => ({ driverId: r.json.id, type: type as any, storageKey: `k/${type}`, status: "APPROVED" as const })) });
    await call(`/admin/drivers/${r.json.id}/approve`, { admin: true, body: {} });
    await call(`/admin/rides/${ride.id}/assign`, await manualAssignment(prisma, ride.id, r.json.id));

    process.env.FLIGHTAWARE_API_KEY = "cle-essai-0123456789";
    fa.reset();
    const landedAt = new Date(Date.now() - 2 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ flights: [{ scheduled_on: pickupAt.toISOString(), actual_on: landedAt }] }), { status: 200 }));
    fa.fetcher = fetcher as any;
    const spy = vi.spyOn(push, "toDriver").mockResolvedValue(1);
    try {
      expect(await flights.poll(new Date(Date.now() + 61_000))).toBe(1);
      const after = await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } });
      expect(after.flightStatus).toBe("LANDED");
      await new Promise((res) => setTimeout(res, 50));
      expect(spy.mock.calls.find((c) => c[0] === r.json.id)?.[1]).toMatchObject({ channel: "driver-landings-2" });
      // Vol posé : on ne paie plus de requêtes pour lui.
      expect(await flights.poll(new Date(Date.now() + 10 * 60_000))).toBe(0);
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore(); delete process.env.FLIGHTAWARE_API_KEY; fa.reset(); fa.fetcher = (...a) => fetch(...a);
    }
  });
});

describe("clé FlightAware dans la tour", () => {
  const PW = "une-phrase-de-passe-solide";
  it("essayée avant d'être enregistrée, rangée chiffrée, jamais réaffichée, retirable ; administrateurs nominatifs seulement", async () => {
    const fa = app.get(FlightAwareService);
    expect((await call("/admin/users", { admin: true, body: { email: "sam.oyelaran@exemple.fr", name: "Sam", role: "ADMIN", password: PW } })).status).toBe(201);
    const token = (await call("/auth/login", { body: { email: "sam.oyelaran@exemple.fr", password: PW } })).json.token;
    expect((await call("/admin/flightaware", { token })).json).toMatchObject({ enabled: false });
    fa.fetcher = vi.fn().mockResolvedValue(new Response("{}", { status: 401 })) as any;
    expect((await call("/admin/flightaware", { token, body: { apiKey: "mauvaise-cle-123456" } })).status).toBe(422);
    fa.fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ flights: [] }), { status: 200 })) as any;
    const ok = await call("/admin/flightaware", { token, body: { apiKey: "bonne-cle-0123456789" } });
    expect(ok.json).toMatchObject({ enabled: true, source: "tower" });
    expect(JSON.stringify(ok.json)).not.toContain("bonne-cle");
    expect((await prisma.appSecret.findUniqueOrThrow({ where: { name: "FLIGHTAWARE_API_KEY" } })).ciphertext).not.toContain("bonne-cle");
    fa.reset();
    expect(await fa.key()).toBe("bonne-cle-0123456789");
    expect((await call("/admin/flightaware", { admin: true, body: { apiKey: "bonne-cle-0123456789" } })).status).toBe(403);
    expect((await call("/admin/flightaware", { token, method: "DELETE" })).json).toMatchObject({ enabled: false });
    fa.fetcher = (...a) => fetch(...a);
  });
});
