import { Body, Controller, Get, HttpException, Inject, Injectable, Logger, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { EarningsService } from "./earnings.service";
import { monthBounds } from "./hotel-portal";
import { parse } from "./http";
import { MangopayProvider } from "./mangopay";
import { ManualProvider, type PaymentProvider } from "./payment-providers";
import { StripeProvider } from "./stripe";
import { invoiceNumber, lastFullWeek, paymentsConfig, statement, weekOf } from "./payments";
import { PrismaService } from "./prisma";
import { AdminGuard, FinanceAccess, type AdminIdentity } from "./security";

const BILLED = ["COMPLETED", "NO_SHOW"] as const;

/** Prestataire actif (PAYMENT_PROVIDER), une seule instance par prestataire (Mangopay garde son jeton toute sa durée de vie). */
const instances: Partial<Record<string, PaymentProvider>> = {};
export const PROVIDERS: Record<string, () => PaymentProvider> = {
  none: () => new ManualProvider(),
  stripe: () => (instances.stripe ??= new StripeProvider()),
  mangopay: () => (instances.mangopay ??= new MangopayProvider()),
};
export const activeProvider = (): PaymentProvider => (PROVIDERS[paymentsConfig().provider] ?? PROVIDERS.none)();

@Injectable()
export class PaymentsService {
  private log = new Logger("payments");
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(EarningsService) private earnings: EarningsService,
  ) {}

  // ---------- versements chauffeurs ----------

  /** Solde négatif (ou trop petit) d'une semaine précédente, pas encore repris dans un versement. */
  private async carried(driverId: string, before: Date) {
    const rows = await this.prisma.payout.findMany({ where: { driverId, status: "CARRIED", periodEnd: { lte: before } } });
    const used = new Set((await this.prisma.payout.findMany({ where: { carriedFromId: { in: rows.map((r) => r.id) } }, select: { carriedFromId: true } })).map((r) => r.carriedFromId));
    const open = rows.filter((r) => !used.has(r.id)).sort((a, b) => b.periodEnd.getTime() - a.periodEnd.getTime())[0];
    return open ?? null;
  }

  /**
   * Prépare (ou refait, tant qu'il n'est pas validé) le lot d'une semaine : un versement par chauffeur ayant une activité,
   * une pénalité ou un report. Rien ne part : un administrateur vérifie puis valide.
   */
  async prepareBatch(week: { from: Date; to: Date }, actor: string) {
    const existing = await this.prisma.payoutBatch.findUnique({ where: { periodStart_periodEnd: { periodStart: week.from, periodEnd: week.to } } });
    if (existing && existing.status !== "DRAFT") throw new HttpException("Ce lot est déjà validé : il ne peut plus être refait", 409);
    if (week.to.getTime() > Date.now()) throw new HttpException("La semaine n'est pas terminée", 409);
    const active = await this.prisma.ride.findMany({ where: { driverId: { not: null }, status: { in: [...BILLED] }, pickupAt: { gte: week.from, lt: week.to } }, select: { driverId: true } });
    const pens = await this.prisma.driverPenalty.findMany({ where: { waivedAt: null, createdAt: { gte: week.from, lt: week.to } }, select: { driverId: true } });
    const carriedRows = await this.prisma.payout.findMany({ where: { status: "CARRIED", periodEnd: { lte: week.from } }, select: { driverId: true } });
    const ids = [...new Set([...active.map((r) => r.driverId!), ...pens.map((p) => p.driverId), ...carriedRows.map((c) => c.driverId)])];
    const cfg = paymentsConfig();
    const rows: Prisma.PayoutCreateManyInput[] = [];
    for (const driverId of ids) {
      const e = await this.earnings.compute(driverId, week.from, week.to);
      const onBoard = await this.prisma.ride.findMany({
        where: { driverId, status: "COMPLETED", payOnBoard: true, onBoardPayment: "PAID", pickupAt: { gte: week.from, lt: week.to } },
        select: { ref: true, priceCents: true, driverNetCents: true },
      });
      const carry = await this.carried(driverId, week.from);
      const st = statement({ earningsNetCents: e.totals.netCents, paidOnBoard: onBoard.map((r) => ({ ref: r.ref, priceCents: r.priceCents, netCents: r.driverNetCents })), carriedCents: carry?.amountCents ?? 0 });
      if (st.amountCents === 0 && !carry) continue;
      rows.push({
        driverId, amountCents: st.amountCents, periodStart: week.from, periodEnd: week.to,
        // Négatif ou sous le minimum : reporté sur la semaine suivante, jamais prélevé.
        status: st.amountCents < cfg.minPayoutCents ? "CARRIED" : "PENDING",
        carriedFromId: carry?.id ?? null,
        statement: { ...st, rides: e.totals.rides, ridesCents: e.totals.ridesCents, penaltyCents: e.totals.penaltyCents, compensationCents: e.totals.compensationCents, referralCents: e.totals.referralCents, onBoardRides: onBoard.map((r) => r.ref) },
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const batch = existing
        ? await tx.payoutBatch.update({ where: { id: existing.id }, data: { createdBy: actor } })
        : await tx.payoutBatch.create({ data: { periodStart: week.from, periodEnd: week.to, createdBy: actor } });
      await tx.payout.deleteMany({ where: { batchId: batch.id } });
      if (rows.length) await tx.payout.createMany({ data: rows.map((r) => ({ ...r, batchId: batch.id })) });
      await tx.auditLog.create({ data: { actor, action: "payouts.prepared", entity: "PayoutBatch", entityId: batch.id, data: { from: week.from, to: week.to, count: rows.length } } });
      return batch;
    });
  }

  async batchView(id: string) {
    const b = await this.prisma.payoutBatch.findUnique({ where: { id }, include: { payouts: { include: { driver: { select: { firstName: true, lastName: true, paymentAccounts: true } } }, orderBy: { amountCents: "desc" } } } });
    if (!b) throw new HttpException("Lot introuvable", 404);
    const provider = paymentsConfig().provider;
    return {
      id: b.id, from: b.periodStart, to: b.periodEnd, status: b.status, createdBy: b.createdBy, approvedBy: b.approvedBy, approvedAt: b.approvedAt, sentAt: b.sentAt, provider,
      totalCents: b.payouts.filter((p) => p.status !== "CARRIED").reduce((s, p) => s + p.amountCents, 0),
      payouts: b.payouts.map((p) => ({
        id: p.id, driverId: p.driverId, driver: `${p.driver.firstName} ${p.driver.lastName}`, amountCents: p.amountCents, status: p.status,
        statement: p.statement, failure: p.failure, externalRef: p.externalRef,
        account: p.driver.paymentAccounts.find((a) => a.provider === provider)?.status ?? null,
      })),
    };
  }

  async batches() {
    const list = await this.prisma.payoutBatch.findMany({ orderBy: { periodStart: "desc" }, take: 12, include: { _count: { select: { payouts: true } } } });
    return list.map((b) => ({ id: b.id, from: b.periodStart, to: b.periodEnd, status: b.status, payouts: b._count.payouts }));
  }

  /** Validation humaine (administrateur) : le lot est figé. */
  async approve(id: string, admin: AdminIdentity) {
    const r = await this.prisma.payoutBatch.updateMany({ where: { id, status: "DRAFT" }, data: { status: "APPROVED", approvedBy: admin.actor, approvedAt: new Date() } });
    if (r.count !== 1) throw new HttpException("Lot introuvable ou déjà validé", 409);
    await this.prisma.payout.updateMany({ where: { batchId: id, status: "PENDING" }, data: { status: "APPROVED" } });
    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "payouts.approved", entity: "PayoutBatch", entityId: id } });
    return this.batchView(id);
  }

  /**
   * Envoi d'un lot validé. Sans prestataire : chaque versement passe « à virer à la main ». Avec un prestataire : un appel
   * par versement, la clé d'idempotence étant l'identifiant du versement (jamais deux paiements pour un même versement).
   */
  async send(id: string, admin: AdminIdentity, provider: PaymentProvider = activeProvider()) {
    const b = await this.prisma.payoutBatch.findUnique({ where: { id } });
    if (!b || !["APPROVED", "SENT"].includes(b.status)) throw new HttpException("Validez d'abord le lot", 409);
    const todo = await this.prisma.payout.findMany({ where: { batchId: id, status: { in: ["APPROVED", "FAILED"] } }, include: { driver: { include: { paymentAccounts: true } } } });
    for (const p of todo) {
      if (provider.name === "none") { await this.prisma.payout.update({ where: { id: p.id }, data: { status: "MANUAL", provider: "none" } }); continue; }
      const acc = p.driver.paymentAccounts.find((a) => a.provider === provider.name);
      if (!acc || acc.status !== "ACTIVE") { await this.prisma.payout.update({ where: { id: p.id }, data: { status: "FAILED", provider: provider.name, failure: "Compte de paiement du chauffeur absent ou pas encore vérifié" } }); continue; }
      try {
        const r = await provider.payDriver({ account: { accountId: acc.accountId, extra: acc.extra as any }, amountCents: p.amountCents, reference: `CliCab ${b.periodStart.toISOString().slice(0, 10)}`, idempotencyKey: p.id });
        await this.prisma.payout.update({ where: { id: p.id }, data: { status: r.status, provider: provider.name, externalRef: r.externalRef, sentAt: new Date(), failure: r.pendingUserActionUrl ? "Validation du chauffeur demandée par le prestataire" : null, ...(r.status === "PAID" ? { paidAt: new Date() } : {}) } });
      } catch (e: any) {
        this.log.warn(`Versement ${p.id} : ${e?.message}`);
        await this.prisma.payout.update({ where: { id: p.id }, data: { status: "FAILED", provider: provider.name, failure: String(e?.message ?? e).slice(0, 300) } });
      }
    }
    await this.prisma.payoutBatch.update({ where: { id }, data: { status: "SENT", sentAt: new Date() } });
    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "payouts.sent", entity: "PayoutBatch", entityId: id, data: { provider: provider.name, count: todo.length } } });
    return this.batchView(id);
  }

  /** Virement fait à la main (sans prestataire), ou confirmation : motif obligatoire, tracé. */
  async markPaid(payoutId: string, admin: AdminIdentity, reason: string) {
    const r = await this.prisma.payout.updateMany({ where: { id: payoutId, status: { in: ["MANUAL", "SENT"] } }, data: { status: "PAID", paidAt: new Date() } });
    if (r.count !== 1) throw new HttpException("Versement introuvable ou pas en attente de virement", 409);
    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "payout.marked_paid", entity: "Payout", entityId: payoutId, data: { reason } } });
    return { ok: true };
  }

  // ---------- factures sociétés ----------

  /** Brouillons du mois : une facture par société B2B payée sur facture, ses courses terminées (hors paiement à bord). */
  async prepareInvoices(month: string, actor: string) {
    const { from, to } = monthBounds(month);
    if (to.getTime() > Date.now()) throw new HttpException("Le mois n'est pas terminé", 409);
    const rides = await this.prisma.ride.findMany({
      where: { status: { in: [...BILLED] }, payOnBoard: false, pickupAt: { gte: from, lt: to }, booking: { partner: { paymentMode: "INVOICE", channel: "B2B" } } },
      include: { booking: { select: { partnerId: true, externalReference: true } } }, orderBy: { pickupAt: "asc" },
    });
    const byPartner = new Map<string, typeof rides>();
    for (const r of rides) { const k = r.booking.partnerId!; byPartner.set(k, [...(byPartner.get(k) ?? []), r]); }
    let made = 0;
    for (const [partnerId, list] of byPartner) {
      const cur = await this.prisma.partnerInvoice.findUnique({ where: { partnerId_month: { partnerId, month } } });
      if (cur && cur.status !== "DRAFT") continue; // facture validée : jamais refaite
      const lines = list.map((r) => ({ rideId: r.id, ref: r.ref, at: r.pickupAt, route: `${r.pickupAddress} → ${r.dropoffAddress}`, category: r.category, status: r.status, externalReference: r.booking.externalReference, priceCents: r.priceCents }));
      const totalCents = lines.reduce((s, l) => s + l.priceCents, 0);
      await this.prisma.partnerInvoice.upsert({
        where: { partnerId_month: { partnerId, month } },
        create: { partnerId, month, totalCents, lines: lines as any, createdBy: actor },
        update: { totalCents, lines: lines as any, createdBy: actor },
      });
      made++;
    }
    await this.prisma.auditLog.create({ data: { actor, action: "invoices.prepared", entity: "PartnerInvoice", entityId: month, data: { count: made } } });
    return this.invoices(month);
  }

  async invoices(month: string) {
    const list = await this.prisma.partnerInvoice.findMany({ where: { month }, include: { partner: { select: { name: true } } }, orderBy: { totalCents: "desc" } });
    return {
      month, enabled: paymentsConfig().invoicesEnabled, provider: paymentsConfig().provider,
      invoices: list.map((i) => ({ id: i.id, partner: i.partner.name, status: i.status, number: i.number, totalCents: i.totalCents, rides: (i.lines as any[]).length, lines: i.lines, paymentUrl: i.paymentUrl, paidAt: i.paidAt })),
    };
  }

  /**
   * Validation d'une facture : numéro continu par année attribué à ce moment seulement. Refusée tant que la facturation
   * n'est pas ouverte (INVOICES_ENABLED=1, après accord de l'expert-comptable sur la TVA et les mentions légales).
   */
  async validateInvoice(id: string, admin: AdminIdentity) {
    if (!paymentsConfig().invoicesEnabled) throw new HttpException("Facturation pas encore ouverte : brouillon seulement, en attente de l'accord de l'expert-comptable (TVA, mentions légales)", 409);
    return this.prisma.$transaction(async (tx) => {
      const inv = await tx.partnerInvoice.findUnique({ where: { id } });
      if (!inv || inv.status !== "DRAFT") throw new HttpException("Facture introuvable ou déjà validée", 409);
      const year = Number(inv.month.slice(0, 4));
      // Verrou de l'année : deux validations simultanées ne peuvent pas prendre le même numéro.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${7_000_000 + year})`;
      const prefix = `${paymentsConfig().invoicePrefix}-${year}-`;
      const count = await tx.partnerInvoice.count({ where: { number: { startsWith: prefix } } });
      const number = invoiceNumber(paymentsConfig().invoicePrefix, year, count + 1);
      await tx.partnerInvoice.update({ where: { id }, data: { status: "VALIDATED", number, validatedBy: admin.actor, validatedAt: new Date() } });
      await tx.auditLog.create({ data: { actor: admin.actor, action: "invoice.validated", entity: "PartnerInvoice", entityId: id, data: { number } } });
      return { number };
    });
  }

  /** Lien de paiement en ligne d'une facture validée, chez le prestataire actif. */
  async invoiceLink(id: string, admin: AdminIdentity, returnUrl: string, provider: PaymentProvider = activeProvider()) {
    const inv = await this.prisma.partnerInvoice.findUnique({ where: { id }, include: { partner: { select: { name: true } } } });
    if (!inv) throw new HttpException("Facture introuvable", 404);
    if (inv.status !== "VALIDATED") throw new HttpException("Seule une facture validée peut être payée en ligne", 409);
    if (inv.paymentUrl) return { url: inv.paymentUrl };
    const r = await provider.paymentLink({ amountCents: inv.totalCents, description: `Facture ${inv.number} · ${inv.partner.name}`, reference: inv.number!, returnUrl, idempotencyKey: `invoice-${inv.id}` });
    await this.prisma.partnerInvoice.update({ where: { id }, data: { provider: provider.name, paymentRef: r.externalRef, paymentUrl: r.url } });
    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "invoice.payment_link", entity: "PartnerInvoice", entityId: id, data: { provider: provider.name } } });
    return { url: r.url };
  }
}

const weekParam = z.object({ from: z.string().datetime().optional() }).strict();

@Controller("admin/payments")
@UseGuards(AdminGuard)
export class AdminPaymentsController {
  constructor(@Inject(PaymentsService) private svc: PaymentsService) {}

  @Get("settings") @FinanceAccess()
  settings() { const c = paymentsConfig(); return { provider: c.provider, invoicesEnabled: c.invoicesEnabled, minPayoutCents: c.minPayoutCents, lastWeek: lastFullWeek() }; }

  @Get("batches") @FinanceAccess() batches() { return this.svc.batches(); }
  @Get("batches/:id") @FinanceAccess() batch(@Param("id") id: string) { return this.svc.batchView(id); }

  /** Prépare le lot de la semaine indiquée (par défaut : la dernière semaine complète). */
  @Post("batches") @FinanceAccess()
  async prepare(@Req() req: { admin: AdminIdentity }, @Body() body: unknown) {
    const { from } = parse(weekParam, body ?? {});
    const week = from ? weekOf(new Date(from)) : lastFullWeek();
    const b = await this.svc.prepareBatch(week, req.admin.actor);
    return this.svc.batchView(b.id);
  }
  @Post("batches/:id/approve") @FinanceAccess() approve(@Req() req: { admin: AdminIdentity }, @Param("id") id: string) { return this.svc.approve(id, req.admin); }
  @Post("batches/:id/send") @FinanceAccess() send(@Req() req: { admin: AdminIdentity }, @Param("id") id: string) { return this.svc.send(id, req.admin); }
  @Post("payouts/:id/paid") @FinanceAccess()
  paid(@Req() req: { admin: AdminIdentity }, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.markPaid(id, req.admin, parse(z.object({ reason: z.string().trim().min(3).max(300) }).strict(), body).reason);
  }

  @Get("invoices") @FinanceAccess()
  invoices(@Query("month") month?: string) { return this.svc.invoices(validMonth(month)); }
  @Post("invoices") @FinanceAccess()
  prepareInvoices(@Req() req: { admin: AdminIdentity }, @Body() body: unknown) { return this.svc.prepareInvoices(validMonth(parse(z.object({ month: z.string() }).strict(), body).month), req.admin.actor); }
  @Post("invoices/:id/validate") @FinanceAccess() validate(@Req() req: { admin: AdminIdentity }, @Param("id") id: string) { return this.svc.validateInvoice(id, req.admin); }
  @Post("invoices/:id/link") @FinanceAccess()
  link(@Req() req: { admin: AdminIdentity }, @Param("id") id: string) { return this.svc.invoiceLink(id, req.admin, `${process.env.PUBLIC_ADMIN_URL ?? process.env.TRACKING_BASE_URL ?? "http://localhost:3001"}/`); }
}

function validMonth(m?: string) {
  if (m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return m;
  if (m) throw new HttpException("Mois au format AAAA-MM", 422);
  // Par défaut : le mois précédent (Paris).
  const now = new Date(), [y, mo] = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
}
