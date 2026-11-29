import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import type { PaymentProvider } from "./payment-providers";
import { invoiceNumber, lastFullWeek, statement, weekOf } from "./payments";
import { PaymentsService } from "./payments.service";

describe("règles d'argent", () => {
  it("semaine lundi → lundi à Paris, heure d'été comprise", () => {
    // Mercredi 4 mars 2026, 10 h à Paris (UTC+1).
    const w = weekOf(new Date("2026-03-04T09:00:00Z"));
    expect(w).toEqual({ from: new Date("2026-03-01T23:00:00Z"), to: new Date("2026-03-08T23:00:00Z") });
    // Semaine du passage à l'heure d'été (dimanche 29 mars 2026) : le lundi suivant est à UTC+2.
    expect(weekOf(new Date("2026-03-25T12:00:00Z"))).toEqual({ from: new Date("2026-03-22T23:00:00Z"), to: new Date("2026-03-29T22:00:00Z") });
    // Lundi 0 h 30 à Paris = déjà la nouvelle semaine.
    expect(weekOf(new Date("2026-03-08T23:30:00Z")).from).toEqual(new Date("2026-03-08T23:00:00Z"));
    expect(lastFullWeek(new Date("2026-03-04T09:00:00Z"))).toEqual({ from: new Date("2026-02-22T23:00:00Z"), to: new Date("2026-03-01T23:00:00Z") });
  });
  it("relevé : gains − prix encaissés à bord + report négatif", () => {
    expect(statement({ earningsNetCents: 20000, paidOnBoard: [{ ref: 1, priceCents: 5500, netCents: 4400 }], carriedCents: -500 }))
      .toEqual({ earningsNetCents: 20000, onBoardCents: 5500, commissionOnBoardCents: 1100, carriedCents: -500, amountCents: 14000 });
    // Que des courses payées à bord : le chauffeur doit la commission → négatif, reporté.
    expect(statement({ earningsNetCents: 4400, paidOnBoard: [{ ref: 1, priceCents: 5500, netCents: 4400 }], carriedCents: 0 }).amountCents).toBe(-1100);
  });
  it("numéro de facture continu par année", () => {
    expect(invoiceNumber("CLI", 2027, 42)).toBe("CLI-2027-00042");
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
  await prisma.$executeRawUnsafe('TRUNCATE "PartnerInvoice","PayoutBatch","DriverPaymentAccount","DriverPenalty","Notification","OtpCode","WebhookDelivery","Quote","RideEvent","DispatchOffer","Rating","Ride","Booking","ApiKey","PartnerContract","Partner","Document","Vehicle","Payout","Driver","Company","AuditLog" CASCADE');
});
afterEach(() => { delete process.env.INVOICES_ENABLED; delete process.env.PAYMENT_PROVIDER; });

const CDG = { address: "Aéroport CDG T2", lat: 49.0097, lng: 2.5479 }, PARIS = { address: "10 rue de Rivoli, Paris", lat: 48.8566, lng: 2.3522 };
let n = 0;
async function mkDriver() {
  n++;
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `Aiko${n}`, lastName: "Moreau", phone: `+3360021${String(n).padStart(4, "0")}`, email: `pay${n}@test.fr`, vehicle: { plate: `PA-${String(n).padStart(3, "0")}-ZZ`, make: "Skoda", model: "Superb", category: "BERLINE" } } });
  return r.json.id as string;
}
/** Course terminée la semaine dernière (forfait CDG 55 €, 44 € pour le chauffeur). */
async function doneRide(driverId: string, partner: { partnerId: string; apiKey: string }, opts: { payOnBoard?: boolean; at?: Date } = {}) {
  const q = await call("/v1/quotes", { token: partner.apiKey, body: { pickup: CDG, dropoff: PARIS, pickupAt: new Date(Date.now() + 86400_000).toISOString(), category: "BERLINE", passengers: 1, luggage: 0 } });
  const b = await call("/v1/bookings", { token: partner.apiKey, headers: { "idempotency-key": `k-${Math.random()}` }, body: { quoteId: q.json.quoteId, externalReference: "PAY", passenger: { firstName: "Lina", lastName: "Berg", phone: "+33655555555", language: "fr" }, ...(opts.payOnBoard ? { payOnBoard: true } : {}) } });
  const at = opts.at ?? new Date(lastFullWeek().from.getTime() + 2 * 86400_000);
  return prisma.ride.update({ where: { bookingId: b.json.id } as any, data: { driverId, status: "COMPLETED", pickupAt: at, ...(opts.payOnBoard ? { onBoardPayment: "PAID" } : {}) } }).catch(async () => {
    const r = await prisma.ride.findFirstOrThrow({ where: { bookingId: b.json.id } });
    return prisma.ride.update({ where: { id: r.id }, data: { driverId, status: "COMPLETED", pickupAt: at, ...(opts.payOnBoard ? { onBoardPayment: "PAID" } : {}) } });
  });
}

describe("versements chauffeurs (lot de la semaine)", () => {
  it("préparé, validé par un administrateur, envoyé sans prestataire = à virer à la main ; puis marqué payé", async () => {
    const d = await mkDriver();
    const p = (await call("/admin/partners", { admin: true, body: { name: "Hôtel Lune" } })).json;
    await doneRide(d, p); await doneRide(d, p);
    const lot = await call("/admin/payments/batches", { admin: true, body: {} });
    expect(lot.status).toBe(201);
    expect(lot.json.payouts).toHaveLength(1);
    expect(lot.json.payouts[0]).toMatchObject({ driverId: d, amountCents: 8800, status: "PENDING" });
    // Envoi refusé avant validation.
    expect((await call(`/admin/payments/batches/${lot.json.id}/send`, { admin: true, body: {} })).status).toBe(409);
    expect((await call(`/admin/payments/batches/${lot.json.id}/approve`, { admin: true, body: {} })).json.status).toBe("APPROVED");
    // Validé : le lot ne peut plus être refait.
    expect((await call("/admin/payments/batches", { admin: true, body: {} })).status).toBe(409);
    const sent = (await call(`/admin/payments/batches/${lot.json.id}/send`, { admin: true, body: {} })).json;
    expect(sent.payouts[0].status).toBe("MANUAL");
    expect((await call(`/admin/payments/payouts/${sent.payouts[0].id}/paid`, { admin: true, body: { reason: "Virement fait depuis la banque" } })).status).toBe(201);
    expect(await prisma.payout.findUniqueOrThrow({ where: { id: sent.payouts[0].id } })).toMatchObject({ status: "PAID" });
    expect(await prisma.auditLog.count({ where: { action: { in: ["payouts.prepared", "payouts.approved", "payouts.sent", "payout.marked_paid"] } } })).toBe(4);
  });

  it("course payée à bord : la commission est reprise ; solde négatif reporté sur la semaine suivante, jamais prélevé", async () => {
    const d = await mkDriver();
    const p = (await call("/admin/partners", { admin: true, body: { name: "Hôtel Soleil" } })).json;
    const prev = lastFullWeek(new Date(lastFullWeek().from.getTime() - 3600_000));
    await doneRide(d, p, { payOnBoard: true, at: new Date(prev.from.getTime() + 86400_000) });
    const svc = app.get(PaymentsService);
    const b1 = await svc.prepareBatch(prev, "test");
    const p1 = await prisma.payout.findFirstOrThrow({ where: { batchId: b1.id } });
    expect(p1).toMatchObject({ amountCents: -1100, status: "CARRIED" });
    await doneRide(d, p); // 44 € la semaine dernière
    const b2 = await svc.prepareBatch(lastFullWeek(), "test");
    const p2 = await prisma.payout.findFirstOrThrow({ where: { batchId: b2.id } });
    expect(p2).toMatchObject({ amountCents: 3300, status: "PENDING", carriedFromId: p1.id });
  });

  it("avec un prestataire : compte non vérifié = échec expliqué ; compte actif = un appel, clé d'idempotence = le versement", async () => {
    const d = await mkDriver();
    const p = (await call("/admin/partners", { admin: true, body: { name: "Hôtel Mer" } })).json;
    await doneRide(d, p);
    const calls: any[] = [];
    const fake: PaymentProvider = {
      name: "stripe",
      onboardDriver: async () => { throw new Error("non utilisé"); },
      accountStatus: async () => "ACTIVE",
      payDriver: async (i) => { calls.push(i); return { externalRef: "tr_123", status: "SENT" }; },
      paymentLink: async () => { throw new Error("non utilisé"); },
    };
    const svc = app.get(PaymentsService);
    const b = await svc.prepareBatch(lastFullWeek(), "test");
    await svc.approve(b.id, { actor: "test" } as any);
    let v = await svc.send(b.id, { actor: "test" } as any, fake);
    expect(v.payouts[0]).toMatchObject({ status: "FAILED", failure: expect.stringContaining("pas encore vérifié") });
    await prisma.driverPaymentAccount.create({ data: { driverId: d, provider: "stripe", accountId: "acct_1", status: "ACTIVE" } });
    v = await svc.send(b.id, { actor: "test" } as any, fake);
    expect(v.payouts[0]).toMatchObject({ status: "SENT", externalRef: "tr_123" });
    expect(calls).toEqual([expect.objectContaining({ amountCents: 4400, idempotencyKey: v.payouts[0].id, account: expect.objectContaining({ accountId: "acct_1" }) })]);
  });
});

describe("factures sociétés", () => {
  it("brouillon du mois ; validation refusée tant que la facturation n'est pas ouverte ; numéro continu ensuite", async () => {
    const d = await mkDriver();
    const p = (await call("/admin/partners", { admin: true, body: { name: "Agence Nord" } })).json;
    const lastMonth = (() => { const [y, m] = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; })();
    const at = new Date(`${lastMonth}-15T10:00:00Z`);
    await doneRide(d, p, { at }); await doneRide(d, p, { at }); await doneRide(d, p, { at, payOnBoard: true });
    const inv = (await call("/admin/payments/invoices", { admin: true, body: { month: lastMonth } })).json;
    expect(inv.enabled).toBe(false);
    expect(inv.invoices).toEqual([expect.objectContaining({ partner: "Agence Nord", status: "DRAFT", number: null, totalCents: 11000, rides: 2 })]); // payée à bord exclue
    const id = inv.invoices[0].id;
    const refused = await call(`/admin/payments/invoices/${id}/validate`, { admin: true, body: {} });
    expect(refused.status).toBe(409);
    expect(refused.json.message).toContain("expert-comptable");
    expect((await call(`/admin/payments/invoices/${id}/link`, { admin: true, body: {} })).status).toBe(409); // brouillon : pas de lien
    process.env.INVOICES_ENABLED = "1";
    const ok = await call(`/admin/payments/invoices/${id}/validate`, { admin: true, body: {} });
    expect(ok.json.number).toBe(`CLI-${lastMonth.slice(0, 4)}-00001`);
    // Une facture validée n'est jamais refaite.
    await call("/admin/payments/invoices", { admin: true, body: { month: lastMonth } });
    expect(await prisma.partnerInvoice.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "VALIDATED", totalCents: 11000 });
  });

  it("réservé aux administrateurs", async () => {
    expect((await call("/admin/payments/batches")).status).toBe(401);
    expect((await call("/admin/payments/invoices")).status).toBe(401);
  });
});
