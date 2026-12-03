import { Body, Controller, Get, HttpException, Inject, Injectable, Logger, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { EarningsService } from "./earnings.service";
import { EmailService } from "./email";
import { monthBounds } from "./hotel-portal";
import { parse } from "./http";
import { MangopayProvider } from "./mangopay";
import { ManualProvider, type PaymentProvider } from "./payment-providers";
import { StripeProvider } from "./stripe";
import { invoiceNumber, lastFullWeek, paymentsConfig, statement, weekOf } from "./payments";
import { PrismaService } from "./prisma";
import { AdminGuard, FinanceAccess, type AdminIdentity } from "./security";

const BILLED = ["COMPLETED", "NO_SHOW"] as const;
/** Bénéficiaire d'une recette : une société, ou un chauffeur indépendant (companyId nul). */
type Payee = { companyId: string | null; driverId: string | null };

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
    @Inject(EmailService) private email: EmailService,
  ) {}

  // ---------- recette hebdomadaire : un versement et une facture par bénéficiaire ----------
  // Bénéficiaire (choix de l'utilisateur) : la SOCIÉTÉ pour tous ses chauffeurs (un seul virement), ou le chauffeur
  // INDÉPENDANT, qui est sa propre société.

  /** Report ouvert (solde négatif ou trop petit) d'un bénéficiaire, pas encore repris dans un versement. */
  private async carried(payee: Payee, before: Date) {
    const rows = await this.prisma.payout.findMany({ where: { status: "CARRIED", periodEnd: { lte: before }, ...(payee.companyId ? { companyId: payee.companyId } : { driverId: payee.driverId, companyId: null }) } });
    const used = new Set((await this.prisma.payout.findMany({ where: { carriedFromId: { in: rows.map((r) => r.id) } }, select: { carriedFromId: true } })).map((r) => r.carriedFromId));
    return rows.filter((r) => !used.has(r.id)).sort((a, b) => b.periodEnd.getTime() - a.periodEnd.getTime())[0] ?? null;
  }

  /**
   * Semaine d'un chauffeur : relevé (gains − prix encaissés à bord) et, pour la facture, les prestations de transport payées
   * par HopCab (courses hors paiement à bord, indemnités d'annulation) séparées des ajustements (pénalités, part HopCab des
   * courses encaissées à bord, primes). Total facture + ajustements = montant du relevé.
   */
  private async driverWeek(driverId: string, week: { from: Date; to: Date }) {
    const e = await this.earnings.compute(driverId, week.from, week.to);
    const onBoard = await this.prisma.ride.findMany({
      where: { driverId, status: "COMPLETED", payOnBoard: true, onBoardPayment: "PAID", pickupAt: { gte: week.from, lt: week.to } },
      select: { ref: true, priceCents: true, driverNetCents: true },
    });
    const st = statement({ earningsNetCents: e.totals.netCents, paidOnBoard: onBoard.map((r) => ({ ref: r.ref, priceCents: r.priceCents, netCents: r.driverNetCents })), carriedCents: 0 });
    const onBoardRefs = new Set(onBoard.map((r) => r.ref));
    const lines = [
      ...e.rides.filter((r) => !onBoardRefs.has(r.ref)).map((r) => ({ kind: "RIDE", ref: r.ref, at: r.at, label: r.route, cents: r.netCents })),
      ...e.compensations.map((c) => ({ kind: "CANCELLATION", ref: c.ref, at: c.at, label: "Indemnité d'annulation", cents: c.cents })),
    ];
    const adjustments = [
      ...e.penalties.map((p) => ({ kind: "PENALTY", ref: p.ref, at: p.at, label: "Pénalité", cents: -p.cents })),
      ...onBoard.map((r) => ({ kind: "ONBOARD_COMMISSION", ref: r.ref, at: null, label: "Part HopCab d'une course encaissée à bord", cents: -(r.priceCents - r.driverNetCents) })),
      ...e.referrals.map((r) => ({ kind: "REFERRAL", ref: null, at: r.at, label: `Prime de parrainage (${r.filleul})`, cents: r.cents })),
    ];
    return { st, lines, adjustments, totals: e.totals };
  }

  /**
   * Prépare (ou refait, tant qu'il n'est pas validé) le lot d'une semaine : un versement et un brouillon de facture par
   * bénéficiaire ayant une activité, une pénalité ou un report. Rien ne part : un humain vérifie, valide, puis envoie.
   */
  async prepareBatch(week: { from: Date; to: Date }, actor: string) {
    const existing = await this.prisma.payoutBatch.findUnique({ where: { periodStart_periodEnd: { periodStart: week.from, periodEnd: week.to } } });
    if (existing && existing.status !== "DRAFT") throw new HttpException("Ce lot est déjà validé : il ne peut plus être refait", 409);
    if (week.to.getTime() > Date.now()) throw new HttpException("La semaine n'est pas terminée", 409);
    const active = await this.prisma.ride.findMany({ where: { driverId: { not: null }, status: { in: [...BILLED] }, pickupAt: { gte: week.from, lt: week.to } }, select: { driverId: true } });
    const pens = await this.prisma.driverPenalty.findMany({ where: { waivedAt: null, createdAt: { gte: week.from, lt: week.to } }, select: { driverId: true } });
    const carriedRows = await this.prisma.payout.findMany({ where: { status: "CARRIED", periodEnd: { lte: week.from } }, select: { driverId: true, companyId: true } });
    const driverIds = [...new Set([...active.map((r) => r.driverId!), ...pens.map((p) => p.driverId)])];
    const drivers = await this.prisma.driver.findMany({ where: { id: { in: driverIds } }, select: { id: true, firstName: true, lastName: true, companyId: true } });
    const groups = new Map<string, { payee: Payee; drivers: typeof drivers }>();
    const add = (payee: Payee, d?: (typeof drivers)[number]) => {
      const k = payee.companyId ? `c:${payee.companyId}` : `d:${payee.driverId}`;
      const g = groups.get(k) ?? { payee, drivers: [] };
      if (d) g.drivers.push(d);
      groups.set(k, g);
    };
    for (const d of drivers) add(d.companyId ? { companyId: d.companyId, driverId: null } : { companyId: null, driverId: d.id }, d);
    for (const c of carriedRows) add(c.companyId ? { companyId: c.companyId, driverId: null } : { companyId: null, driverId: c.driverId });
    const cfg = paymentsConfig();
    const made: { payout: Prisma.PayoutCreateManyInput; invoice: { supplier: any; lines: any[]; deductions: any[]; totalCents: number } | null }[] = [];
    for (const { payee, drivers: ds } of groups.values()) {
      const weeks: ({ d: (typeof ds)[number] } & Awaited<ReturnType<PaymentsService["driverWeek"]>>)[] = [];
      for (const d of ds) weeks.push({ d, ...(await this.driverWeek(d.id, week)) });
      const carry = await this.carried(payee, week.from);
      const amountCents = weeks.reduce((s, w) => s + w.st.amountCents, 0) + (carry?.amountCents ?? 0);
      if (amountCents === 0 && !carry && !weeks.some((w) => w.lines.length || w.adjustments.length)) continue;
      const name = (w: (typeof weeks)[number]) => `${w.d.firstName} ${w.d.lastName}`;
      const lines = weeks.flatMap((w) => w.lines.map((l) => ({ ...l, driver: name(w) })));
      const deductions = weeks.flatMap((w) => w.adjustments.map((a) => ({ ...a, driver: name(w) })));
      const totalCents = lines.reduce((s, l) => s + l.cents, 0);
      made.push({
        payout: {
          driverId: payee.driverId, companyId: payee.companyId, amountCents, periodStart: week.from, periodEnd: week.to,
          // Négatif ou sous le minimum : reporté sur la semaine suivante, jamais prélevé.
          status: amountCents < cfg.minPayoutCents ? "CARRIED" : "PENDING", carriedFromId: carry?.id ?? null,
          statement: {
            amountCents, carriedCents: carry?.amountCents ?? 0, invoiceCents: totalCents, adjustmentsCents: deductions.reduce((s, a) => s + a.cents, 0),
            drivers: weeks.map((w) => ({ driverId: w.d.id, name: name(w), amountCents: w.st.amountCents, rides: w.totals.rides, ridesCents: w.totals.ridesCents, penaltyCents: w.totals.penaltyCents, compensationCents: w.totals.compensationCents, referralCents: w.totals.referralCents, onBoardCents: w.st.onBoardCents, commissionOnBoardCents: w.st.commissionOnBoardCents })),
          },
        },
        invoice: totalCents > 0 ? { supplier: await this.supplier(payee), lines, deductions, totalCents } : null,
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const batch = existing
        ? await tx.payoutBatch.update({ where: { id: existing.id }, data: { createdBy: actor } })
        : await tx.payoutBatch.create({ data: { periodStart: week.from, periodEnd: week.to, createdBy: actor } });
      await tx.payout.deleteMany({ where: { batchId: batch.id } }); // brouillons de facture supprimés avec (cascade)
      for (const m of made) {
        const p = await tx.payout.create({ data: { ...m.payout, batchId: batch.id } as any });
        if (m.invoice) await tx.selfBillingInvoice.create({ data: { payoutId: p.id, companyId: p.companyId, driverId: p.driverId, supplier: m.invoice.supplier, lines: m.invoice.lines as any, deductions: m.invoice.deductions as any, totalCents: m.invoice.totalCents } });
      }
      await tx.auditLog.create({ data: { actor, action: "payouts.prepared", entity: "PayoutBatch", entityId: batch.id, data: { from: week.from, to: week.to, count: made.length } } });
      return batch;
    });
  }

  /** Coordonnées du fournisseur figées sur la facture (société, ou chauffeur indépendant). */
  private async supplier(p: Payee) {
    if (p.companyId) {
      const c = await this.prisma.company.findUniqueOrThrow({ where: { id: p.companyId } });
      return { type: "COMPANY", name: c.name, siret: c.siret, vtcRegistry: c.vtcRegistry, email: c.email, address: c.billingAddress, mandateAt: c.selfBillingMandateAt };
    }
    const d = await this.prisma.driver.findUniqueOrThrow({ where: { id: p.driverId! } });
    return { type: "DRIVER", name: d.businessName ?? `${d.firstName} ${d.lastName}`, siret: d.siret, vtcRegistry: d.revtcNumber, email: d.email, address: d.billingAddress, mandateAt: d.selfBillingMandateAt };
  }

  async batchView(id: string) {
    const b = await this.prisma.payoutBatch.findUnique({
      where: { id },
      include: { payouts: { include: { driver: { select: { firstName: true, lastName: true, businessName: true, email: true, billingAddress: true, selfBillingMandateAt: true, paymentAccounts: true } }, company: { select: { name: true, email: true, billingAddress: true, selfBillingMandateAt: true, paymentAccounts: true } }, selfBillingInvoice: true }, orderBy: { amountCents: "desc" } } },
    });
    if (!b) throw new HttpException("Lot introuvable", 404);
    const provider = paymentsConfig().provider;
    return {
      id: b.id, from: b.periodStart, to: b.periodEnd, status: b.status, createdBy: b.createdBy, approvedBy: b.approvedBy, approvedAt: b.approvedAt, sentAt: b.sentAt, provider,
      selfBillingEnabled: paymentsConfig().selfBillingEnabled,
      totalCents: b.payouts.filter((p) => p.status !== "CARRIED").reduce((s, p) => s + p.amountCents, 0),
      payouts: b.payouts.map((p) => {
        const owner = p.company ?? p.driver;
        const inv = p.selfBillingInvoice;
        return {
          id: p.id, payeeType: p.companyId ? "COMPANY" : "DRIVER", companyId: p.companyId, driverId: p.driverId,
          payee: p.company ? p.company.name : p.driver ? `${p.driver.businessName ?? `${p.driver.firstName} ${p.driver.lastName}`} (indépendant)` : "?",
          // Compatibilité : nom affiché du chauffeur indépendant.
          driver: p.driver ? `${p.driver.firstName} ${p.driver.lastName}` : null,
          amountCents: p.amountCents, status: p.status, statement: p.statement, failure: p.failure, externalRef: p.externalRef,
          account: owner?.paymentAccounts.find((a) => a.provider === provider)?.status ?? null,
          mandate: !!owner?.selfBillingMandateAt, hasEmail: !!owner?.email, hasAddress: !!owner?.billingAddress,
          invoice: inv ? { id: inv.id, status: inv.status, number: inv.number, totalCents: inv.totalCents, lines: inv.lines, deductions: inv.deductions, sentAt: inv.sentAt } : null,
        };
      }),
    };
  }

  async batches() {
    const list = await this.prisma.payoutBatch.findMany({ orderBy: { periodStart: "desc" }, take: 12, include: { _count: { select: { payouts: true } } } });
    return list.map((b) => ({ id: b.id, from: b.periodStart, to: b.periodEnd, status: b.status, payouts: b._count.payouts }));
  }

  /** Validation humaine : les montants du lot sont figés. */
  async approve(id: string, admin: AdminIdentity) {
    const r = await this.prisma.payoutBatch.updateMany({ where: { id, status: "DRAFT" }, data: { status: "APPROVED", approvedBy: admin.actor, approvedAt: new Date() } });
    if (r.count !== 1) throw new HttpException("Lot introuvable ou déjà validé", 409);
    await this.prisma.payout.updateMany({ where: { batchId: id, status: "PENDING" }, data: { status: "APPROVED" } });
    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "payouts.approved", entity: "PayoutBatch", entityId: id } });
    return this.batchView(id);
  }

  /** Bouton « Versement » d'un bénéficiaire (lot validé) : un appel, clé d'idempotence = l'identifiant du versement. */
  async sendOne(payoutId: string, admin: AdminIdentity, provider: PaymentProvider = activeProvider()) {
    const p = await this.prisma.payout.findUnique({ where: { id: payoutId }, include: { batch: true, driver: { include: { paymentAccounts: true } }, company: { include: { paymentAccounts: true } } } });
    if (!p || !p.batch || !["APPROVED", "SENT"].includes(p.batch.status)) throw new HttpException("Validez d'abord le lot", 409);
    if (!["APPROVED", "FAILED"].includes(p.status)) throw new HttpException("Ce versement n'est pas à envoyer", 409);
    if (provider.name === "none") {
      await this.prisma.payout.update({ where: { id: p.id }, data: { status: "MANUAL", provider: "none" } });
    } else {
      const acc = (p.company ?? p.driver)?.paymentAccounts.find((a) => a.provider === provider.name);
      if (!acc || acc.status !== "ACTIVE") {
        await this.prisma.payout.update({ where: { id: p.id }, data: { status: "FAILED", provider: provider.name, failure: "Compte de versement absent ou pas encore vérifié" } });
      } else {
        try {
          const r = await provider.payDriver({ account: { accountId: acc.accountId, extra: acc.extra as any }, amountCents: p.amountCents, reference: `HopCab ${p.batch.periodStart.toISOString().slice(0, 10)}`, idempotencyKey: p.id });
          await this.prisma.payout.update({ where: { id: p.id }, data: { status: r.status, provider: provider.name, externalRef: r.externalRef, sentAt: new Date(), failure: r.pendingUserActionUrl ? "Validation du bénéficiaire demandée par le prestataire" : null, ...(r.status === "PAID" ? { paidAt: new Date() } : {}) } });
        } catch (e: any) {
          this.log.warn(`Versement ${p.id} : ${e?.message}`);
          await this.prisma.payout.update({ where: { id: p.id }, data: { status: "FAILED", provider: provider.name, failure: String(e?.message ?? e).slice(0, 300) } });
        }
      }
    }
    if (p.batch.status === "APPROVED") await this.prisma.payoutBatch.update({ where: { id: p.batch.id }, data: { status: "SENT", sentAt: new Date() } });
    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "payout.sent", entity: "Payout", entityId: p.id, data: { provider: provider.name } } });
  }

  /** Tous les versements d'un lot validé (les échecs peuvent être relancés). */
  async send(id: string, admin: AdminIdentity, provider: PaymentProvider = activeProvider()) {
    const b = await this.prisma.payoutBatch.findUnique({ where: { id } });
    if (!b || !["APPROVED", "SENT"].includes(b.status)) throw new HttpException("Validez d'abord le lot", 409);
    const todo = await this.prisma.payout.findMany({ where: { batchId: id, status: { in: ["APPROVED", "FAILED"] } }, select: { id: true } });
    for (const p of todo) await this.sendOne(p.id, admin, provider);
    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "payouts.sent", entity: "PayoutBatch", entityId: id, data: { count: todo.length } } });
    return this.batchView(id);
  }

  /**
   * Bouton « Envoyer facture » : HopCab établit la facture AU NOM du bénéficiaire (autofacturation, choix de l'utilisateur).
   * Exige : ouverture de l'autofacturation (SELF_BILLING_ENABLED, après accord de l'expert-comptable), mandat signé du
   * bénéficiaire enregistré, e-mail, adresse et SIRET. Numéro dans une série propre au bénéficiaire, attribué à l'envoi.
   */
  async sendInvoice(payoutId: string, admin: AdminIdentity) {
    if (!paymentsConfig().selfBillingEnabled) throw new HttpException("Autofacturation pas encore ouverte : en attente de l'accord de l'expert-comptable (mandats, TVA, mentions légales)", 409);
    const p = await this.prisma.payout.findUnique({ where: { id: payoutId }, include: { selfBillingInvoice: true, batch: true } });
    const inv = p?.selfBillingInvoice;
    if (!p || !inv) throw new HttpException("Aucune facture pour ce bénéficiaire cette semaine", 404);
    if (inv.status !== "DRAFT") throw new HttpException("Facture déjà envoyée", 409);
    if (!p.batch || p.batch.status === "DRAFT") throw new HttpException("Validez d'abord le lot", 409);
    const payee: Payee = { companyId: p.companyId, driverId: p.companyId ? null : p.driverId };
    const sup = await this.supplier(payee); // coordonnées à jour au moment de l'envoi
    const missing = [!sup.mandateAt && "mandat d'autofacturation signé", !sup.email && "e-mail", !sup.address && "adresse", !sup.siret && "SIRET"].filter(Boolean);
    if (missing.length) throw new HttpException(`Facture impossible, il manque : ${missing.join(", ")}`, 409);
    const year = p.periodEnd.getUTCFullYear();
    const series = `AF-${(sup.siret ?? "").slice(0, 9)}-${year}-`;
    const number = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${series}))`;
      const n = await tx.selfBillingInvoice.count({ where: { number: { startsWith: series } } });
      const number = `${series}${String(n + 1).padStart(4, "0")}`;
      const r = await tx.selfBillingInvoice.updateMany({ where: { id: inv.id, status: "DRAFT" }, data: { status: "SENT", number, supplier: sup as any, sentAt: new Date(), sentBy: admin.actor } });
      if (r.count !== 1) throw new HttpException("Facture déjà envoyée", 409);
      await tx.auditLog.create({ data: { actor: admin.actor, action: "self_billing.sent", entity: "SelfBillingInvoice", entityId: inv.id, data: { number } } });
      return number;
    });
    const eur = (c: number) => `${(c / 100).toFixed(2).replace(".", ",")} €`;
    const lines = (inv.lines as any[]).map((l) => `- ${l.ref ? `R-${l.ref} · ` : ""}${l.label}${l.driver ? ` · ${l.driver}` : ""} : ${eur(l.cents)}`);
    await this.email.provider?.send({
      to: sup.email!, subject: `Facture ${number} établie par HopCab pour votre compte (autofacturation)`,
      text: [
        `Bonjour,`, ``,
        `Conformément au mandat d'autofacturation que vous avez signé, HopCab a établi en votre nom la facture ${number} pour vos prestations de transport du ${p.periodStart.toISOString().slice(0, 10)} au ${new Date(p.periodEnd.getTime() - 1).toISOString().slice(0, 10)}.`, ``,
        `Fournisseur : ${sup.name} · SIRET ${sup.siret}`, `Client : ${process.env.HOPCAB_LEGAL_NAME ?? process.env.CLICAB_LEGAL_NAME ?? "HopCab"}`, ``,
        ...lines, ``, `Total des prestations : ${eur(inv.totalCents)} (montants sans traitement de TVA : à valider avec l'expert-comptable).`,
        `Versement de la semaine (après ajustements) : ${eur(p.amountCents)}.`, ``,
        `Vous disposez d'un délai pour contester cette facture auprès de HopCab, conformément au mandat.`,
      ].join("\n"),
    }).catch((e: any) => this.log.warn(`E-mail facture ${number} : ${e?.message}`));
    return { number };
  }

  async batchOf(payoutId: string) {
    const p = await this.prisma.payout.findUnique({ where: { id: payoutId }, select: { batchId: true } });
    if (!p?.batchId) throw new HttpException("Versement introuvable", 404);
    return p.batchId;
  }

  /** Mandat d'autofacturation reçu signé (copie gardée hors de HopCab) : date et personne qui l'enregistre. */
  async recordMandate(input: { companyId?: string; driverId?: string; signedAt: string }, admin: AdminIdentity) {
    const at = new Date(input.signedAt);
    if (input.companyId) await this.prisma.company.update({ where: { id: input.companyId }, data: { selfBillingMandateAt: at, selfBillingMandateBy: admin.actor } });
    else if (input.driverId) await this.prisma.driver.update({ where: { id: input.driverId }, data: { selfBillingMandateAt: at, selfBillingMandateBy: admin.actor } });
    else throw new HttpException("Société ou chauffeur requis", 422);
    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "self_billing.mandate", entity: input.companyId ? "Company" : "Driver", entityId: (input.companyId ?? input.driverId)!, data: { signedAt: input.signedAt } } });
    return { ok: true };
  }

  /** Coordonnées de facturation (e-mail, adresse) du bénéficiaire. */
  async updatePayee(input: { companyId?: string; driverId?: string; email?: string; address?: { line1: string; postalCode: string; city: string; country: string } }, admin: AdminIdentity) {
    const data = { ...(input.email ? { email: input.email } : {}), ...(input.address ? { billingAddress: input.address } : {}) };
    if (input.companyId) await this.prisma.company.update({ where: { id: input.companyId }, data });
    else if (input.driverId) await this.prisma.driver.update({ where: { id: input.driverId }, data: input.address ? { billingAddress: input.address } : {} });
    else throw new HttpException("Société ou chauffeur requis", 422);
    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "payee.billing_updated", entity: input.companyId ? "Company" : "Driver", entityId: (input.companyId ?? input.driverId)! } });
    return { ok: true };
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
  /** Boutons de la recette d'un bénéficiaire : « Versement » et « Envoyer facture ». */
  @Post("payouts/:id/send") @FinanceAccess()
  async sendOne(@Req() req: { admin: AdminIdentity }, @Param("id") id: string) {
    await this.svc.sendOne(id, req.admin);
    const p = await this.svc.batchOf(id);
    return this.svc.batchView(p);
  }
  @Post("payouts/:id/invoice") @FinanceAccess()
  sendInvoice(@Req() req: { admin: AdminIdentity }, @Param("id") id: string) { return this.svc.sendInvoice(id, req.admin); }
  @Post("mandates") @FinanceAccess()
  mandate(@Req() req: { admin: AdminIdentity }, @Body() body: unknown) {
    return this.svc.recordMandate(parse(z.object({ companyId: z.string().uuid().optional(), driverId: z.string().uuid().optional(), signedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(), body), req.admin);
  }
  @Post("payees") @FinanceAccess()
  payee(@Req() req: { admin: AdminIdentity }, @Body() body: unknown) {
    return this.svc.updatePayee(parse(z.object({
      companyId: z.string().uuid().optional(), driverId: z.string().uuid().optional(), email: z.string().email().optional(),
      address: z.object({ line1: z.string().trim().min(3).max(200), postalCode: z.string().trim().min(3).max(12), city: z.string().trim().min(1).max(100), country: z.string().length(2).toUpperCase().default("FR") }).strict().optional(),
    }).strict(), body), req.admin);
  }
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
  link(@Req() req: { admin: AdminIdentity }, @Param("id") id: string) { return this.svc.invoiceLink(id, req.admin, `${process.env.PUBLIC_ADMIN_URL || process.env.TRACKING_BASE_URL || "http://localhost:3001"}/`); }
}

function validMonth(m?: string) {
  if (m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return m;
  if (m) throw new HttpException("Mois au format AAAA-MM", 422);
  // Par défaut : le mois précédent (Paris).
  const now = new Date(), [y, mo] = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
}
