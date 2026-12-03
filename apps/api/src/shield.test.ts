import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { manualAssignment } from "../test/manual-assignment";
import { AppModule } from "./app.module";
import { DispatchService } from "./dispatch.service";
import { ShieldService } from "./shield";
import { SmsService } from "./sms";

const prisma = new PrismaClient();
let app: INestApplication;
let base: string;
let sms: { send: ReturnType<typeof vi.fn> };
let realProvider: any;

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
  realProvider = app.get(SmsService).provider;
});
afterAll(async () => { (app.get(SmsService) as any).provider = realProvider; await app.close(); await prisma.$disconnect(); });
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "Notification","OtpCode","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","PartnerContract","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog" CASCADE');
  sms = { send: vi.fn().mockResolvedValue(undefined) };
  (app.get(SmsService) as any).provider = sms;
});

const PARIS = { address: "10 rue de Rivoli, Paris", lat: 48.8566, lng: 2.3522 };
const BOULOGNE = { address: "5 avenue Victor Hugo, Boulogne-Billancourt", lat: 48.8397, lng: 2.2399 };
let n = 0;
async function mkDriver(lat = 48.86, online = true) {
  n++;
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `S${n}`, lastName: "Test", phone: `+3360011${String(n).padStart(4, "0")}`, email: `s${n}@test.fr`, vehicle: { plate: `SH-${String(n).padStart(3, "0")}-ZZ`, make: "Toyota", model: "Camry", category: "BERLINE" } } });
  const id: string = r.json.id;
  await prisma.document.createMany({ data: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"].map((type) => ({ driverId: id, type: type as any, storageKey: `k/${type}`, status: "APPROVED" as const })) });
  await call(`/admin/drivers/${id}/approve`, { admin: true, body: {} });
  const token: string = (await call("/driver/login", { body: { phone: r.json.phone, code: "000000" } })).json.token;
  if (online) await call("/driver/availability", { token, body: { availability: "AVAILABLE" } });
  await call("/driver/location", { token, body: { lat, lng: 2.35 } });
  return { id, token, phone: r.json.phone as string };
}
async function book(apiKey: string, inMinutes: number) {
  const q = await call("/v1/quotes", { token: apiKey, body: { pickup: PARIS, dropoff: BOULOGNE, pickupAt: new Date(Date.now() + inMinutes * 60_000).toISOString(), category: "BERLINE", passengers: 1, luggage: 0 } });
  const b = await call("/v1/bookings", { token: apiKey, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q.json.quoteId, externalReference: "SH", passenger: { firstName: "Yara", lastName: "Mendes", phone: "+33633333333", language: "fr" } } });
  return (await prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } })).id;
}
const partner = async () => (await call("/admin/partners", { admin: true, body: { name: `Shield ${Math.random()}` } })).json.apiKey as string;

describe("HopCab Shield : accusés de réception", () => {
  it("l'offre est « vue » quand elle s'affiche dans le Radar ; la tour le voit", async () => {
    const key = await partner();
    const a = await mkDriver(), b = await mkDriver();
    const rideId = await book(key, 3 * 24 * 60);
    await call("/driver/open-rides", { token: a.token });
    const offers = await prisma.dispatchOffer.findMany({ where: { rideId } });
    expect(offers.find((o) => o.driverId === a.id)?.seenAt).toBeTruthy();
    expect(offers.find((o) => o.driverId === b.id)?.seenAt).toBeNull();
    const listed = (await call("/admin/rides", { admin: true })).json.find((r: any) => r.id === rideId);
    expect(listed.offers.filter((o: any) => o.seenAt)).toHaveLength(1);
  });

  it("mission prise par le chauffeur : vue ; attribuée par la tour : à voir, puis vue dans l'Agenda", async () => {
    const key = await partner();
    const d = await mkDriver();
    const taken = await book(key, 2 * 24 * 60);
    await call(`/driver/open-rides/${taken}/take`, { token: d.token, body: {} });
    expect((await prisma.ride.findUniqueOrThrow({ where: { id: taken } })).driverAckAt).toBeTruthy();
    const assigned = await book(key, 3 * 24 * 60);
    const m = await manualAssignment(prisma, assigned, d.id);
    expect((await call(`/admin/rides/${assigned}/assign`, m)).status).toBe(201);
    expect((await prisma.ride.findUniqueOrThrow({ where: { id: assigned } })).driverAckAt).toBeNull();
    await call("/driver/rides", { token: d.token });
    expect((await prisma.ride.findUniqueOrThrow({ where: { id: assigned } })).driverAckAt).toBeTruthy();
  });
});

describe("HopCab Shield : secours et alertes", () => {
  it("mission attribuée jamais vue : SMS de secours une seule fois, puis alerte à la tour ; disparaît une fois vue", async () => {
    const key = await partner();
    const d = await mkDriver();
    const rideId = await book(key, 40);
    const m = await manualAssignment(prisma, rideId, d.id);
    await call(`/admin/rides/${rideId}/assign`, m);
    const shield = app.get(ShieldService);
    expect(await shield.sweep()).toBe(1);
    expect(sms.send).toHaveBeenCalledWith(d.phone, expect.stringMatching(/Ouvrez l'application pour la confirmer/));
    expect(await shield.sweep()).toBe(0);
    const alerts = (await call("/admin/alerts", { admin: true })).json;
    expect(alerts.find((a: any) => a.reason === "NO_ACK")).toMatchObject({ rideId, phone: d.phone });
    await call("/driver/rides", { token: d.token });
    const after = (await call("/admin/alerts", { admin: true })).json;
    expect(after.some((a: any) => a.reason === "NO_ACK")).toBe(false);
    expect(after.some((a: any) => a.reason === "NOT_EN_ROUTE")).toBe(false); // 40 min : pas encore
  });

  it("chauffeur pas en route à l'approche du rendez-vous : alerte ; en route : plus d'alerte", async () => {
    const key = await partner();
    const d = await mkDriver();
    const rideId = await book(key, 10);
    await call(`/driver/open-rides/${rideId}/take`, { token: d.token, body: {} });
    expect((await call("/admin/alerts", { admin: true })).json.find((a: any) => a.reason === "NOT_EN_ROUTE")).toMatchObject({ rideId });
    await call(`/driver/rides/${rideId}/en-route`, { token: d.token, body: {} });
    expect((await call("/admin/alerts", { admin: true })).json.some((a: any) => a.reason === "NOT_EN_ROUTE")).toBe(false);
  });

  it("course immédiate toujours sans chauffeur après l'alerte : SMS aux chauffeurs en ligne les plus proches, nombre limité, une fois", async () => {
    const prev = process.env.SHIELD_SMS_MAX;
    process.env.SHIELD_SMS_MAX = "2";
    try {
      const key = await partner();
      const near = await mkDriver(48.857), mid = await mkDriver(48.87), far = await mkDriver(48.95), offline = await mkDriver(48.856, false);
      const rideId = await book(key, 20);
      await app.get(DispatchService).broadcastImmediate();
      const shield = app.get(ShieldService);
      expect(await shield.sweep()).toBe(0); // trop tôt après l'alerte
      await prisma.rideEvent.updateMany({ where: { rideId, type: "dispatch.immediate" }, data: { createdAt: new Date(Date.now() - 5 * 60_000) } });
      expect(await shield.sweep()).toBe(2);
      expect(sms.send.mock.calls.map((c) => c[0]).sort()).toEqual([near.phone, mid.phone].sort());
      expect(sms.send.mock.calls.map((c) => c[0])).not.toContain(far.phone);
      expect(sms.send.mock.calls.map((c) => c[0])).not.toContain(offline.phone);
      expect(await shield.sweep()).toBe(0);
    } finally { if (prev === undefined) delete process.env.SHIELD_SMS_MAX; else process.env.SHIELD_SMS_MAX = prev; }
  });

  it("désactivable (0) : ni SMS ni alertes", async () => {
    const keys = ["SHIELD_ACK_SMS_MIN", "SHIELD_ACK_ALERT_MIN", "SHIELD_ENROUTE_ALERT_MIN", "SHIELD_IMMEDIATE_SMS_AFTER_MIN"];
    const prev = keys.map((k) => process.env[k]);
    keys.forEach((k) => { process.env[k] = "0"; });
    try {
      const key = await partner();
      const d = await mkDriver();
      const rideId = await book(key, 10);
      await call(`/admin/rides/${rideId}/assign`, await manualAssignment(prisma, rideId, d.id));
      expect(await app.get(ShieldService).sweep()).toBe(0);
      expect((await call("/admin/alerts", { admin: true })).json.some((a: any) => ["NO_ACK", "NOT_EN_ROUTE"].includes(a.reason))).toBe(false);
    } finally { keys.forEach((k, i) => { if (prev[i] === undefined) delete process.env[k]; else process.env[k] = prev[i]; }); }
  });
});
