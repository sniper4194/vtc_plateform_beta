import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { activeContract, contributionCents, gridPrice, type GridRow } from "./channels";

describe("règles des canaux", () => {
  const grid: GridRow[] = [
    { fromZone: "CDG", toZone: "PARIS", category: "BERLINE", clientCents: 7500, driverCents: 5200, bidirectional: true },
    { fromZone: "ORLY", toZone: "GARE_LYON", category: "VAN", clientCents: 9000, driverCents: 7000, bidirectional: false },
  ];
  it("trouve le trajet de la grille, dans les deux sens si permis, zone précise d'abord", () => {
    expect(gridPrice(grid, ["PARIS"], ["CDG"], "BERLINE")?.clientCents).toBe(7500);
    expect(gridPrice(grid, ["GARE_LYON", "PARIS"], ["ORLY"], "VAN")).toBeNull(); // sens unique
    expect(gridPrice(grid, ["ORLY"], ["GARE_LYON", "PARIS"], "VAN")?.driverCents).toBe(7000);
    expect(gridPrice(grid, ["CDG"], ["PARIS"], "VAN")).toBeNull();
  });
  it("contrat en vigueur : la version la plus récente déjà entrée en vigueur", () => {
    const d = (s: string) => new Date(s);
    const list = [{ version: 1, validFrom: d("2026-01-01") }, { version: 2, validFrom: d("2026-06-01") }, { version: 3, validFrom: d("2027-01-01") }];
    expect(activeContract(list, d("2026-07-01"))?.version).toBe(2);
    expect(activeContract(list, d("2025-07-01"))).toBeNull();
  });
  it("contribution = prix − chauffeur − coûts variables (0 € par défaut)", () => {
    const prev = process.env.VARIABLE_COST_B2B_CENTS;
    expect(contributionCents({ channel: "B2B", priceCents: 7500, driverNetCents: 5200 })).toBe(2300);
    process.env.VARIABLE_COST_B2B_CENTS = "300";
    try { expect(contributionCents({ channel: "B2B", priceCents: 7500, driverNetCents: 5200 })).toBe(2000); }
    finally { if (prev === undefined) delete process.env.VARIABLE_COST_B2B_CENTS; else process.env.VARIABLE_COST_B2B_CENTS = prev; }
    expect(contributionCents({ channel: "B2C", priceCents: 2500, driverNetCents: 2000 })).toBe(500);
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

const CDG = { address: "Aéroport CDG T2", lat: 49.0097, lng: 2.5479 };
const PARIS = { address: "10 rue de Rivoli, Paris", lat: 48.8566, lng: 2.3522 };
const BOULOGNE = { address: "5 avenue Victor Hugo, Boulogne-Billancourt", lat: 48.8397, lng: 2.2399 };
async function partner(channel: "B2C" | "B2B") {
  const r = (await call("/admin/partners", { admin: true, body: { name: `P-${channel}-${Math.random()}` } })).json;
  const p = { id: r.partnerId as string, apiKey: r.apiKey as string };
  expect((await call(`/admin/channels/partners/${p.id}`, { admin: true, body: { channel } })).json).toEqual({ channel });
  return p;
}
async function quote(apiKey: string, from: object, to: object, category = "BERLINE") {
  const q = await call("/v1/quotes", { token: apiKey, body: { pickup: from, dropoff: to, pickupAt: new Date(Date.now() + 3 * 86400_000).toISOString(), category, passengers: 1, luggage: 0 } });
  expect(q.status).toBe(201);
  return prisma.quote.findUniqueOrThrow({ where: { id: q.json.quoteId } });
}

describe("moteur de prix B2C / B2B", () => {
  it("B2C : 20 % pour toutes les catégories, Van compris", async () => {
    const p = await partner("B2C");
    for (const cat of ["BERLINE", "VAN"]) {
      const q = await quote(p.apiKey, PARIS, BOULOGNE, cat);
      expect(q.channel).toBe("B2C");
      expect(q.commissionBps).toBe(2000);
      // Le revenu minimal du chauffeur peut réduire la commission, jamais l'augmenter.
      expect(q.commissionCents).toBeLessThanOrEqual(Math.round(q.priceCents * 0.2) + 1);
    }
    const b2b = await partner("B2B");
    expect((await quote(b2b.apiKey, PARIS, BOULOGNE, "VAN")).commissionBps).toBe(1500); // réduction Van conservée en B2B
  });

  it("B2C : pas d'échelle de prix, le chauffeur voit et touche le plafond", async () => {
    const p = await partner("B2C");
    const r = await call("/admin/drivers", { admin: true, body: { firstName: "Iris", lastName: "Novak", phone: "+33600080001", email: "iris@test.fr", vehicle: { plate: "CH-001-ZZ", make: "Toyota", model: "Camry", category: "BERLINE" } } });
    const id = r.json.id;
    await prisma.document.createMany({ data: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"].map((type) => ({ driverId: id, type: type as any, storageKey: `k/${type}`, status: "APPROVED" as const })) });
    await call(`/admin/drivers/${id}/approve`, { admin: true, body: {} });
    const token = (await call("/driver/login", { body: { phone: r.json.phone, code: "000000" } })).json.token;
    await call("/driver/availability", { token, body: { availability: "AVAILABLE" } });
    const q = await quote(p.apiKey, PARIS, BOULOGNE);
    const b = await call("/v1/bookings", { token: p.apiKey, headers: { "idempotency-key": "k-b2c" }, body: { quoteId: q.id, externalReference: "B2C", passenger: { firstName: "Tomás", lastName: "Ruiz", phone: "+33611111111", language: "fr" } } });
    const ride = await prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } });
    expect(ride).toMatchObject({ channel: "B2C", commissionBps: 2000 });
    const open = (await call("/driver/open-rides", { token })).json.rides;
    expect(open[0].netCents).toBe(ride.driverCapCents); // 3 jours avant : l'échelle B2B proposerait moins
    expect(open[0].priceRising).toBe(false);
    await call(`/driver/open-rides/${ride.id}/take`, { token, body: {} });
    const after = await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } });
    expect(after.driverNetCents).toBe(ride.driverCapCents);
    expect(after.commissionCents).toBe(ride.commissionCents);
  });

  it("B2B : contrat daté, grille prix client / prix chauffeur, hors grille commission du contrat ; versions conservées", async () => {
    const p = await partner("B2B");
    const past = new Date(Date.now() - 86400_000).toISOString();
    const v1 = await call(`/admin/channels/partners/${p.id}/contracts`, { admin: true, body: { validFrom: past, commissionPercent: 25, grid: [{ fromZone: "cdg", toZone: "paris", category: "BERLINE", clientCents: 7500, driverCents: 5200 }] } });
    expect(v1.json.version).toBe(1);
    const q1 = await quote(p.apiKey, CDG, PARIS);
    expect(q1).toMatchObject({ priceCents: 7500, driverNetCents: 5200, commissionCents: 2300, channel: "B2B", contractId: v1.json.id });
    const q2 = await quote(p.apiKey, PARIS, CDG); // sens inverse
    expect(q2.priceCents).toBe(7500);
    const q3 = await quote(p.apiKey, PARIS, BOULOGNE); // hors grille : 25 % du contrat
    expect(q3.commissionBps).toBe(2500);
    // Nouvelle version datée dans le futur : la v1 reste en vigueur d'ici là.
    const future = new Date(Date.now() + 30 * 86400_000).toISOString();
    expect((await call(`/admin/channels/partners/${p.id}/contracts`, { admin: true, body: { validFrom: future, grid: [] } })).json.version).toBe(2);
    expect((await quote(p.apiKey, CDG, PARIS)).priceCents).toBe(7500);
    const list = (await call(`/admin/channels/partners/${p.id}/contracts`, { admin: true })).json;
    expect(list.map((c: any) => [c.version, c.active])).toEqual([[2, false], [1, true]]);
    expect(list[1]).toMatchObject({ commissionPercent: 25, createdBy: "service" });
  });

  it("refuse un contrat pour un donneur d'ordre B2C, une grille où le chauffeur coûte plus que le client, un canal inconnu", async () => {
    const c = await partner("B2C");
    expect((await call(`/admin/channels/partners/${c.id}/contracts`, { admin: true, body: { validFrom: new Date().toISOString(), grid: [] } })).status).toBe(409);
    const p = await partner("B2B");
    const bad = await call(`/admin/channels/partners/${p.id}/contracts`, { admin: true, body: { validFrom: new Date().toISOString(), grid: [{ fromZone: "CDG", toZone: "PARIS", category: "BERLINE", clientCents: 5000, driverCents: 6000 }] } });
    expect(bad.status).toBe(422);
    expect((await call(`/admin/channels/partners/${p.id}`, { admin: true, body: { channel: "B2X" } })).status).toBe(422);
  });

  it("course déficitaire : alerte à la tour jusqu'à ce qu'elle soit vue (motif obligatoire) ; tableau par canal", async () => {
    const p = await partner("B2B");
    await call(`/admin/channels/partners/${p.id}/contracts`, { admin: true, body: { validFrom: new Date(Date.now() - 60_000).toISOString(), grid: [{ fromZone: "CDG", toZone: "PARIS", category: "BERLINE", clientCents: 3000, driverCents: 3000 }] } });
    const q = await quote(p.apiKey, CDG, PARIS);
    const b = await call("/v1/bookings", { token: p.apiKey, headers: { "idempotency-key": "k-def" }, body: { quoteId: q.id, externalReference: "DEF", passenger: { firstName: "Noor", lastName: "Haddad", phone: "+33622222222", language: "fr" } } });
    const ride = await prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } });
    // Revenu minimal du chauffeur ou prime : on force un prix chauffeur au-dessus du prix client.
    await prisma.ride.update({ where: { id: ride.id }, data: { driverNetCents: 3200, commissionCents: -200 } });
    const alerts = (await call("/admin/alerts", { admin: true })).json;
    expect(alerts.find((a: any) => a.reason === "DEFICIT")).toMatchObject({ rideId: ride.id, contributionCents: -200, channel: "B2B" });
    expect((await call(`/admin/channels/deficit/${ride.id}/ack`, { admin: true, body: { reason: "" } })).status).toBe(422);
    await call(`/admin/channels/deficit/${ride.id}/ack`, { admin: true, body: { reason: "Geste commercial accepté" } });
    expect((await call("/admin/alerts", { admin: true })).json.some((a: any) => a.reason === "DEFICIT")).toBe(false);

    await prisma.ride.update({ where: { id: ride.id }, data: { status: "COMPLETED" } });
    const month = ride.pickupAt.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 7);
    expect((await call(`/admin/channels/report?month=${month}`, { admin: true })).json.total.rides).toBe(0); // clé d'essai
    const rep = (await call(`/admin/channels/report?month=${month}&test=1`, { admin: true })).json;
    expect(rep.channels.B2B).toMatchObject({ rides: 1, salesCents: 3000, driverCents: 3200, marginCents: -200, contributionCents: -200, deficitRides: 1 });
    expect(rep.channels.B2C.rides).toBe(0);
    expect(rep.variableCostsConfigured).toBe(false);
    expect((await call("/admin/channels/settings", { admin: true })).json).toMatchObject({ b2cCommissionPercent: 20, variableCostCents: { B2C: 0, B2B: 0 } });
  });
});
