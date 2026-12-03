import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { FROZEN_CODE, SERVICES, serviceEnabled, type ServiceKey } from "./services";

describe("réglage des services : refus par défaut", () => {
  it("seuls « true » et « 1 » ouvrent ; absent, vide ou autre valeur = figé", () => {
    const k = SERVICES.B2C.env;
    expect(serviceEnabled("B2C", {})).toBe(false);
    for (const v of ["", "0", "false", "oui", "yes", "TRUE ", "2"]) expect(serviceEnabled("B2C", { [k]: v })).toBe(v === "TRUE ");
    expect(serviceEnabled("B2C", { [k]: "1" })).toBe(true);
    expect(serviceEnabled("B2C", { [k]: "true" })).toBe(true);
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
const saved: Record<string, string | undefined> = {};
const freeze = (...keys: ServiceKey[]) => { for (const k of keys) process.env[SERVICES[k].env] = "false"; };
beforeAll(async () => {
  for (const k of Object.keys(SERVICES) as ServiceKey[]) saved[SERVICES[k].env] = process.env[SERVICES[k].env];
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0);
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});
afterAll(async () => { await app.close(); await prisma.$disconnect(); });
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "Notification","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog" CASCADE');
});
afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });

const CDG = { address: "Aéroport CDG T2", lat: 49.0097, lng: 2.5479 }, PARIS = { address: "10 rue de Rivoli, Paris", lat: 48.8566, lng: 2.3522 };
const quote = (key: string) => call("/v1/quotes", { token: key, body: { pickup: CDG, dropoff: PARIS, pickupAt: new Date(Date.now() + 2 * 86400_000).toISOString(), category: "BERLINE", passengers: 1, luggage: 0 } });
const isFrozen = (r: { status: number; json: any }) => r.status === 503 && r.json?.code === FROZEN_CODE && !JSON.stringify(r.json).match(/stack|prisma|Error/i);

describe("gel des services hors HopCab Trip (contrôlé par le serveur)", () => {
  it("partenaires : Trip seul accepté ; un partenaire hors Trip est figé ; une course déjà réservée reste annulable", async () => {
    const trip = (await call("/admin/partners", { admin: true, body: { name: "Plateforme Trip", trip: true } })).json;
    const other = (await call("/admin/partners", { admin: true, body: { name: "Hôtel hors Trip" } })).json;
    const q = await quote(other.apiKey);
    const b = await call("/v1/bookings", { token: other.apiKey, headers: { "idempotency-key": "k1" }, body: { quoteId: q.json.quoteId, passenger: { firstName: "Nora", lastName: "Lindqvist", phone: "+33655555555", language: "fr" } } });
    expect(b.status).toBe(201);
    freeze("B2C");
    expect(isFrozen(await quote(other.apiKey))).toBe(true);
    expect(isFrozen(await call("/v1/bookings", { token: other.apiKey, headers: { "idempotency-key": "k2" }, body: { quoteId: q.json.quoteId } }))).toBe(true);
    expect((await quote(trip.apiKey)).status).toBe(201);
    // Opération en cours : la course existante se consulte et s'annule encore.
    expect((await call(`/v1/bookings/${b.json.id}`, { token: other.apiKey })).status).toBe(200);
    expect((await call(`/v1/bookings/${b.json.id}`, { token: other.apiKey, method: "DELETE" })).status).toBe(200);
    // HopCab Trip lui-même suit la même règle : fermé si son réglage est absent.
    delete process.env.SERVICE_HOPCAB_TRIP_ENABLED;
    expect(isFrozen(await quote(trip.apiKey))).toBe(true);
  });

  it("pages de réservation, espace hôtel, mise en commun, candidature, parrainage, CRM, bilan carbone : écritures fermées, consultation gardée", async () => {
    freeze("B2C", "MARKETPLACE", "DRIVER_OPEN_SIGNUP", "LOYALTY", "CRM", "CARBON");
    const p = (await call("/admin/partners", { admin: true, body: { name: "Hôtel Figé" } })).json;
    expect(isFrozen(await call("/public/book/un-hotel"))).toBe(true);
    expect(isFrozen(await call("/public/book/un-hotel/booking", { body: {} }))).toBe(true);
    expect(isFrozen(await call(`/admin/partners/${p.partnerId ?? p.id}/hosted`, { admin: true, body: {} }))).toBe(true);
    expect(isFrozen(await call("/v1/hotel/bookings", { token: p.apiKey, body: {} }))).toBe(true);
    expect((await call("/v1/hotel/session", { token: p.apiKey })).status).toBe(200); // historique consultable
    expect(isFrozen(await call("/apply", { body: {} }))).toBe(true);
    expect(isFrozen(await call("/admin/applications/codes", { admin: true, body: {} }))).toBe(true);
    expect((await call("/admin/applications", { admin: true })).status).toBe(200); // candidatures reçues : toujours traitables
    expect(isFrozen(await call("/admin/crm/x/follow-up/complete", { admin: true, body: {} }))).toBe(true);
    expect((await call("/admin/crm", { admin: true })).status).toBe(200);
    expect(isFrozen(await call("/v1/carbon", { token: p.apiKey }))).toBe(true);
    const co = (await call("/admin/companies", { admin: true, body: { name: "Société Figée" } })).json;
    expect(isFrozen(await call("/company/pool", { token: co.accessKey, body: {} }))).toBe(true);
    expect((await call("/company/pool", { token: co.accessKey })).status).toBe(200);
    // Toujours ouvert : la tour, l'espace société, l'API Trip.
    expect((await call("/company/me", { token: co.accessKey })).status).toBe(200);
  });

  it("import de courses : un donneur d'ordre hors Trip est figé", async () => {
    freeze("B2C");
    const p = (await call("/admin/partners", { admin: true, body: { name: "Agrégateur hors Trip" } })).json;
    const r = await call("/admin/imports/preview", { admin: true, body: { partnerId: p.partnerId ?? p.id, csv: "a;b\n1;2" } });
    expect(isFrozen(r)).toBe(true);
  });

  it("écran « Modules gelés » : lecture seule, pour l'équipe ; état public sans détail", async () => {
    freeze("B2C");
    const list = (await call("/admin/services", { admin: true })).json;
    expect(list.find((s: any) => s.key === "B2C")).toMatchObject({ enabled: false, env: "SERVICE_B2C_ENABLED" });
    expect(list.find((s: any) => s.key === "HOPCAB_TRIP")).toMatchObject({ enabled: true });
    expect((await call("/admin/services", { admin: true, body: { B2C: true } })).status).toBe(404); // aucune écriture
    expect((await call("/admin/services")).status).toBe(401);
    expect((await call("/public/services")).json).toMatchObject({ B2C: false, HOPCAB_TRIP: true });
  });
});
