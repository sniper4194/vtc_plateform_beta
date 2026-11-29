import { All, Body, Controller, Get, HttpCode, HttpException, Inject, Injectable, Logger, Post, Query, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { parse } from "./http";
import { MangopayProvider } from "./mangopay";
import { paymentsConfig } from "./payments";
import { activeProvider, PROVIDERS } from "./payments.service";
import { PrismaService } from "./prisma";
import { CompanyGuard, DriverGuard } from "./security";
import { verifyStripeSignature } from "./stripe";

/**
 * Compte du chauffeur chez le prestataire et notifications des prestataires.
 * Données personnelles : la date de naissance, la nationalité et l'IBAN demandés par Mangopay sont TRANSMIS au prestataire,
 * jamais enregistrés chez CliCab (seuls les identifiants Mangopay le sont). Avec Stripe, le chauffeur les saisit chez Stripe.
 */
const MangopayDetails = z.object({
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nationality: z.string().length(2).toUpperCase(),
  countryOfResidence: z.string().length(2).toUpperCase(),
  iban: z.string().trim().min(15).max(34).regex(/^[A-Za-z]{2}\d{2}[A-Za-z0-9 ]+$/, "IBAN invalide"),
  termsAccepted: z.literal(true),
}).strict();

@Injectable()
export class DriverPaymentAccounts {
  constructor(@Inject(PrismaService) private prisma: PrismaService) {}

  async state(driverId: string) {
    const provider = paymentsConfig().provider;
    // Chauffeur d'une société : la société reçoit le versement et le paie (choix de l'utilisateur).
    const me = await this.prisma.driver.findUnique({ where: { id: driverId }, select: { company: { select: { name: true } } } });
    if (me?.company) return { provider, status: null, needsDetails: false, company: me.company.name, payouts: [] };
    const acc = provider === "none" ? null : await this.prisma.driverPaymentAccount.findUnique({ where: { driverId_provider: { driverId, provider } } });
    const payouts = await this.prisma.payout.findMany({ where: { driverId, batchId: { not: null } }, orderBy: { periodStart: "desc" }, take: 8 });
    return {
      provider, status: acc?.status ?? (provider === "none" ? null : "NONE"),
      needsDetails: provider === "mangopay" && !acc,
      payouts: payouts.map((p) => ({ from: p.periodStart, to: p.periodEnd, amountCents: p.amountCents, status: p.status, statement: p.statement })),
    };
  }

  /** Crée ou reprend le compte et renvoie le lien où le chauffeur complète lui-même identité et IBAN chez le prestataire. */
  async onboard(driverId: string, body: unknown, returnUrl: string) {
    const provider = activeProvider();
    if (provider.name === "none") throw new HttpException("Les versements automatiques ne sont pas encore ouverts", 409);
    const d = await this.prisma.driver.findUniqueOrThrow({ where: { id: driverId } });
    if (d.companyId) throw new HttpException("Vos versements sont faits à votre société", 409);
    const existing = await this.prisma.driverPaymentAccount.findUnique({ where: { driverId_provider: { driverId, provider: provider.name } } });
    const mangopay = provider.name === "mangopay" && !existing ? parse(MangopayDetails, body) : undefined;
    const r = await provider.onboardDriver({ id: d.id, firstName: d.firstName, lastName: d.lastName, email: d.email, phone: d.phone, ...(mangopay ? { mangopay } : {}) } as any,
      existing ? { accountId: existing.accountId, extra: existing.extra as any } : null, returnUrl);
    await this.prisma.driverPaymentAccount.upsert({
      where: { driverId_provider: { driverId, provider: provider.name } },
      create: { driverId, provider: provider.name, accountId: r.account.accountId, extra: (r.account.extra ?? undefined) as any, status: r.status },
      update: { status: r.status },
    });
    return { url: r.url, status: r.status };
  }

  /** Le chauffeur revient de la page du prestataire : on relit l'état de son compte. */
  async refreshMine(driverId: string) {
    const provider = paymentsConfig().provider;
    const acc = provider === "none" ? null : await this.prisma.driverPaymentAccount.findUnique({ where: { driverId_provider: { driverId, provider } } });
    if (acc) await this.refresh(provider, acc.accountId);
    return this.state(driverId);
  }

  async refresh(provider: string, accountId: string) {
    const p = PROVIDERS[provider]?.();
    if (!p || p.name === "none") return;
    const acc = await this.prisma.driverPaymentAccount.findFirst({ where: { provider, accountId } });
    if (!acc) return;
    await this.prisma.driverPaymentAccount.update({ where: { id: acc.id }, data: { status: await p.accountStatus({ accountId, extra: acc.extra as any }) } });
  }
}

const Address = z.object({ line1: z.string().trim().min(3).max(200), postalCode: z.string().trim().min(3).max(12), city: z.string().trim().min(1).max(100), country: z.string().length(2).toUpperCase().default("FR") }).strict();
/** Société chez Mangopay : siège, représentant légal et IBAN, transmis au prestataire, jamais enregistrés chez CliCab. */
const MangopayCompanyDetails = z.object({
  headquarters: Address,
  representative: z.object({
    firstName: z.string().trim().min(1).max(80), lastName: z.string().trim().min(1).max(80), email: z.string().email(),
    birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), nationality: z.string().length(2).toUpperCase(), countryOfResidence: z.string().length(2).toUpperCase(),
  }).strict(),
  iban: z.string().trim().min(15).max(34).regex(/^[A-Za-z]{2}\d{2}[A-Za-z0-9 ]+$/, "IBAN invalide"),
  termsAccepted: z.literal(true),
}).strict();

/**
 * Espace société : la société reçoit chaque semaine UN versement pour tous ses chauffeurs, et l'autofacture que CliCab
 * émet en son nom (choix de l'utilisateur). Elle ouvre ici son compte chez le prestataire et voit versements et factures.
 */
@Injectable()
export class CompanyPayments {
  constructor(@Inject(PrismaService) private prisma: PrismaService) {}

  async state(companyId: string) {
    const provider = paymentsConfig().provider;
    const c = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    const acc = provider === "none" ? null : await this.prisma.driverPaymentAccount.findUnique({ where: { companyId_provider: { companyId, provider } } });
    const payouts = await this.prisma.payout.findMany({ where: { companyId, batchId: { not: null } }, orderBy: { periodStart: "desc" }, take: 12 });
    // Seules les factures ENVOYÉES sont montrées : un brouillon peut encore changer.
    const invoices = await this.prisma.selfBillingInvoice.findMany({ where: { companyId, status: "SENT" }, orderBy: { sentAt: "desc" }, take: 24 });
    return {
      provider, status: acc?.status ?? (provider === "none" ? null : "NONE"),
      needsDetails: provider === "mangopay" && !acc,
      billing: { email: c.email, address: c.billingAddress, mandateAt: c.selfBillingMandateAt, siret: c.siret },
      payouts: payouts.map((p) => ({ id: p.id, from: p.periodStart, to: p.periodEnd, amountCents: p.amountCents, status: p.status, statement: p.statement })),
      invoices: invoices.map((i) => ({ id: i.id, number: i.number, sentAt: i.sentAt, totalCents: i.totalCents, supplier: i.supplier, lines: i.lines, deductions: i.deductions })),
    };
  }

  /** La société tient elle-même son e-mail et son adresse de facturation (la tour peut aussi les corriger). */
  async updateBilling(companyId: string, body: unknown) {
    const b = parse(z.object({ email: z.string().email().optional(), address: Address.optional() }).strict(), body);
    await this.prisma.company.update({ where: { id: companyId }, data: { ...(b.email ? { email: b.email } : {}), ...(b.address ? { billingAddress: b.address } : {}) } });
    return this.state(companyId);
  }

  async onboard(companyId: string, body: unknown, returnUrl: string) {
    const provider = activeProvider();
    if (provider.name === "none") throw new HttpException("Les versements automatiques ne sont pas encore ouverts", 409);
    const c = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    if (!c.email) throw new HttpException("Renseignez d'abord l'e-mail de facturation de la société", 422);
    const existing = await this.prisma.driverPaymentAccount.findUnique({ where: { companyId_provider: { companyId, provider: provider.name } } });
    const mangopay = provider.name === "mangopay" && !existing ? parse(MangopayCompanyDetails, body) : undefined;
    const r = await provider.onboardCompany({ id: c.id, name: c.name, email: c.email, siret: c.siret, ...(mangopay ? { mangopay } : {}) } as any,
      existing ? { accountId: existing.accountId, extra: existing.extra as any } : null, returnUrl);
    await this.prisma.driverPaymentAccount.upsert({
      where: { companyId_provider: { companyId, provider: provider.name } },
      create: { companyId, provider: provider.name, accountId: r.account.accountId, extra: (r.account.extra ?? undefined) as any, status: r.status },
      update: { status: r.status },
    });
    return { url: r.url, status: r.status };
  }

  async refresh(companyId: string) {
    const provider = paymentsConfig().provider;
    const acc = provider === "none" ? null : await this.prisma.driverPaymentAccount.findUnique({ where: { companyId_provider: { companyId, provider } } });
    const p = PROVIDERS[provider]?.();
    if (acc && p && p.name !== "none") await this.prisma.driverPaymentAccount.update({ where: { id: acc.id }, data: { status: await p.accountStatus({ accountId: acc.accountId, extra: acc.extra as any }) } });
    return this.state(companyId);
  }
}

@Controller("company/payouts")
@UseGuards(CompanyGuard)
export class CompanyPaymentsController {
  constructor(@Inject(CompanyPayments) private svc: CompanyPayments) {}
  @Get() state(@Req() req: any) { return this.svc.state(req.company.id); }
  @Post("billing") billing(@Req() req: any, @Body() body: unknown) { return this.svc.updateBilling(req.company.id, body ?? {}); }
  @Post("account")
  onboard(@Req() req: any, @Body() body: unknown) { return this.svc.onboard(req.company.id, body ?? {}, process.env.COMPANY_PAYMENTS_RETURN_URL || `${process.env.PUBLIC_ADMIN_URL || "http://localhost:3001"}/societe`); }
  @Post("account/refresh") refresh(@Req() req: any) { return this.svc.refresh(req.company.id); }
}

@Controller("driver/payments")
@UseGuards(DriverGuard)
export class DriverPaymentsController {
  constructor(@Inject(DriverPaymentAccounts) private svc: DriverPaymentAccounts) {}
  @Get() state(@Req() req: any) { return this.svc.state(req.driverId); }
  @Post("account")
  onboard(@Req() req: any, @Body() body: unknown) { return this.svc.onboard(req.driverId, body ?? {}, process.env.DRIVER_PAYMENTS_RETURN_URL ?? `${process.env.TRACKING_BASE_URL ?? "http://localhost:3002"}/versements`); }
  @Post("account/refresh")
  refresh(@Req() req: any) { return this.svc.refreshMine(req.driverId); }
}

/** Notifications des prestataires (sans session : la preuve est la signature Stripe, ou la relecture de l'objet chez Mangopay). */
@Controller("webhooks")
export class PaymentWebhooksController {
  private log = new Logger("payments-webhooks");
  constructor(@Inject(PrismaService) private prisma: PrismaService, @Inject(DriverPaymentAccounts) private accounts: DriverPaymentAccounts) {}

  @Post("stripe")
  @HttpCode(200)
  async stripe(@Req() req: any) {
    const raw: string = req.rawBody ? req.rawBody.toString("utf8") : "";
    if (!verifyStripeSignature(raw, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET ?? "")) throw new HttpException("Signature invalide", 400);
    const ev = JSON.parse(raw);
    const o = ev?.data?.object ?? {};
    if (ev.type === "checkout.session.completed" && o.payment_status === "paid") await this.paid("stripe", o.id);
    if (ev.type === "account.updated" && o.id) await this.accounts.refresh("stripe", o.id);
    return { received: true };
  }

  /** Mangopay appelle l'adresse avec EventType, RessourceId (sic) et Date ; aucune signature : on relit l'objet par l'API. */
  @All("mangopay")
  @HttpCode(200)
  async mangopay(@Query("EventType") type?: string, @Query("RessourceId") id?: string) {
    if (!type || !id || !/^[\w-]{1,80}$/.test(id)) return { ok: true };
    const mp = PROVIDERS.mangopay() as MangopayProvider;
    try {
      if (type.startsWith("PAYIN_NORMAL_")) { if ((await mp.payinStatus(id)) === "SUCCEEDED") await this.paid("mangopay", id); }
      else if (type.startsWith("PAYOUT_NORMAL_")) {
        const st = await mp.payoutStatus(id);
        if (st === "SUCCEEDED") await this.prisma.payout.updateMany({ where: { provider: "mangopay", externalRef: id }, data: { status: "PAID", paidAt: new Date() } });
        if (st === "FAILED") await this.prisma.payout.updateMany({ where: { provider: "mangopay", externalRef: id }, data: { status: "FAILED", failure: "Virement refusé par la banque ou Mangopay" } });
      } else if (type.startsWith("USER_KYC_") || type.startsWith("USER_ACCOUNT_") || type.startsWith("IDENTITY_VERIFICATION_")) await this.accounts.refresh("mangopay", id);
    } catch (e: any) { this.log.warn(`Notification Mangopay ${type} ${id} : ${e?.message}`); }
    return { ok: true };
  }

  /** Paiement confirmé chez le prestataire : facture ou réservation payée. */
  private async paid(provider: string, ref: string) {
    await this.prisma.partnerInvoice.updateMany({ where: { provider, paymentRef: ref, status: "VALIDATED" }, data: { status: "PAID", paidAt: new Date() } });
    await this.prisma.cardPayment.updateMany({ where: { provider, externalRef: ref }, data: { status: "PAID" } });
  }
}
