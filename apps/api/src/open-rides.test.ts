import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppModule } from "./app.module";
import { DispatchService } from "./dispatch.service";
import { NotificationsService } from "./notifications";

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
  await prisma.$executeRawUnsafe('TRUNCATE "Notification","OtpCode","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog" CASCADE');
});

const PARIS = { address: "10 rue de Rivoli, Paris", lat: 48.8566, lng: 2.3522 };
const BOULOGNE = { address: "5 avenue Victor Hugo, Boulogne-Billancourt", lat: 48.8397, lng: 2.2399 };
let n = 0;
async function mkDriver(category = "BERLINE", online = true) {
  n++;
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `O${n}`, lastName: "Test", phone: `+3360009${String(n).padStart(4, "0")}`, email: `o${n}@test.fr`, vehicle: { plate: `OR-${String(n).padStart(3, "0")}-ZZ`, make: "Toyota", model: "Camry", category } } });
  expect(r.status).toBe(201);
  const id: string = r.json.id;
  await prisma.document.createMany({ data: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"].map((type) => ({ driverId: id, type: type as any, storageKey: `k/${type}`, status: "APPROVED" as const })) });
  await call(`/admin/drivers/${id}/approve`, { admin: true, body: {} });
  const token: string = (await call("/driver/login", { body: { phone: r.json.phone, code: "000000" } })).json.token;
  if (online) await call("/driver/availability", { token, body: { availability: "AVAILABLE" } });
  await call("/driver/location", { token, body: { lat: 48.86, lng: 2.35 } });
  return { id, token };
}
async function book(apiKey: string, inMinutes: number, category = "BERLINE") {
  const q = await call("/v1/quotes", { token: apiKey, body: { pickup: PARIS, dropoff: BOULOGNE, pickupAt: new Date(Date.now() + inMinutes * 60_000).toISOString(), category, passengers: 1, luggage: 0 } });
  expect(q.status).toBe(201);
  const b = await call("/v1/bookings", { token: apiKey, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q.json.quoteId, externalReference: "OR", passenger: { firstName: "Aiko", lastName: "Sato", phone: "+33612345678", language: "fr" } } });
  expect(b.status).toBe(201);
  return (await prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } })).id;
}

describe("Radar : À attribuer et Immédiat", () => {
  it("chaque chauffeur voit seulement les courses qu'il peut faire, même hors ligne", async () => {
    const p = (await call("/admin/partners", { admin: true, body: { name: "P" } })).json;
    const berline = await mkDriver("BERLINE", false), van = await mkDriver("VAN");
    const r1 = await book(p.apiKey, 3 * 24 * 60);
    const r2 = await book(p.apiKey, 2 * 24 * 60, "VAN");
    const a = (await call("/driver/open-rides", { token: berline.token })).json;
    expect(a.windowMin).toBe(30);
    expect(a.rides.map((r: any) => r.rideId)).toEqual([r1]);
    expect(a.rides[0]).toMatchObject({ immediate: false, pickup: PARIS.address, category: "BERLINE" });
    expect(a.rides[0]).not.toHaveProperty("passenger");
    expect((await call("/driver/open-rides", { token: van.token })).json.rides.map((r: any) => r.rideId)).toEqual([r2]);
  });

  it("« Je prends » : le premier l'a, le second est refusé, la course quitte les listes", async () => {
    const p = (await call("/admin/partners", { admin: true, body: { name: "P" } })).json;
    const a = await mkDriver(), b = await mkDriver();
    const rideId = await book(p.apiKey, 2 * 24 * 60);
    expect((await call(`/driver/open-rides/${rideId}/take`, { token: a.token, body: {} })).json).toEqual({ status: "ASSIGNED" });
    const second = await call(`/driver/open-rides/${rideId}/take`, { token: b.token, body: {} });
    expect(second.status).toBe(409);
    expect(second.json.message).toMatch(/déjà attribuée/);
    expect((await prisma.ride.findUniqueOrThrow({ where: { id: rideId } })).driverId).toBe(a.id);
    expect((await call("/driver/open-rides", { token: b.token })).json.rides).toEqual([]);
    expect(await prisma.notification.count({ where: { driverId: a.id, type: "RIDE_ACCEPTED" } })).toBe(1);
  });

  it("une course refusée n'est plus proposée et ne peut pas être prise", async () => {
    const p = (await call("/admin/partners", { admin: true, body: { name: "P" } })).json;
    const d = await mkDriver();
    const rideId = await book(p.apiKey, 2 * 24 * 60);
    const offer = await prisma.dispatchOffer.findFirstOrThrow({ where: { rideId, driverId: d.id } });
    expect((await call("/driver/open-rides", { token: d.token })).json.rides[0].offerId).toBe(offer.id);
    await call(`/driver/offers/${offer.id}/decline`, { token: d.token, body: {} });
    expect((await call("/driver/open-rides", { token: d.token })).json.rides).toEqual([]);
    expect((await call(`/driver/open-rides/${rideId}/take`, { token: d.token, body: {} })).status).toBe(409);
  });

  it("course sans chauffeur à moins de 30 min : rubrique Immédiat, et alerte une seule fois chez tous les chauffeurs en ligne compatibles", async () => {
    const p = (await call("/admin/partners", { admin: true, body: { name: "P" } })).json;
    const d1 = await mkDriver(), d2 = await mkDriver(), offline = await mkDriver("BERLINE", false), van = await mkDriver("VAN");
    const rideId = await book(p.apiKey, 20);
    await book(p.apiKey, 3 * 24 * 60);
    const list = (await call("/driver/open-rides", { token: d1.token })).json.rides;
    expect(list.find((r: any) => r.rideId === rideId)).toMatchObject({ immediate: true });
    expect(list.filter((r: any) => r.immediate)).toHaveLength(1);

    const notif = app.get(NotificationsService);
    const spy = vi.spyOn(notif, "notifyDriver");
    try {
      const dispatch = app.get(DispatchService);
      expect(await dispatch.broadcastImmediate()).toBe(2);
      const rung = spy.mock.calls.filter((c) => c[2]?.kind === "immediate");
      expect(rung.map((c) => c[0]).sort()).toEqual([d1.id, d2.id].sort());
      expect(rung[0][3]).toBe("Course immédiate");
      expect(rung[0][1]).toMatch(/Prise en charge dans (19|20) min/);
      expect(rung.map((c) => c[0])).not.toContain(offline.id);
      expect(rung.map((c) => c[0])).not.toContain(van.id);
      expect(await dispatch.broadcastImmediate()).toBe(0); // une seule fois par course
    } finally { spy.mockRestore(); }
  });

  it("IMMEDIATE_WINDOW_MIN=0 : ni rubrique ni alerte", async () => {
    const prev = process.env.IMMEDIATE_WINDOW_MIN;
    process.env.IMMEDIATE_WINDOW_MIN = "0";
    try {
      const p = (await call("/admin/partners", { admin: true, body: { name: "P" } })).json;
      const d = await mkDriver();
      await book(p.apiKey, 20);
      expect((await call("/driver/open-rides", { token: d.token })).json.rides[0].immediate).toBe(false);
      expect(await app.get(DispatchService).broadcastImmediate()).toBe(0);
    } finally { if (prev === undefined) delete process.env.IMMEDIATE_WINDOW_MIN; else process.env.IMMEDIATE_WINDOW_MIN = prev; }
  });
});
