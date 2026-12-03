import { createHmac, timingSafeEqual } from "node:crypto";
import { ProviderError, type AccountRef, type AccountStatus, type CompanyIdentity, type DriverIdentity, type PaymentProvider } from "./payment-providers";

/**
 * Stripe Connect (vérifié dans la documentation officielle docs.stripe.com, 29/11/2026) :
 *  - compte du chauffeur : POST /v1/accounts (country, email, business_type=individual, controller[fees][payer]=application,
 *    controller[losses][payments]=application, controller[stripe_dashboard][type]=express, capabilities[transfers][requested]) ;
 *    le chauffeur remplit lui-même identité et IBAN sur la page Stripe : POST /v1/account_links (type=account_onboarding) ;
 *  - compte prêt : capabilities.transfers = "active" et payouts_enabled ;
 *  - versement : POST /v1/transfers (amount, currency, destination, transfer_group), en-tête Idempotency-Key ;
 *  - paiement par carte : POST /v1/checkout/sessions (mode=payment, line_items[0][price_data]…, success_url) ;
 *  - notifications : en-tête Stripe-Signature « t=…,v1=… », HMAC SHA-256 de « t.corps brut » avec le secret whsec_, tolérance 5 min.
 * Clés : STRIPE_SECRET_KEY (sk_test_… sur le serveur de test), STRIPE_WEBHOOK_SECRET. Jamais dans le dépôt.
 */
const API = "https://api.stripe.com/v1";

/** Encodage « formulaire » de Stripe : objets et tableaux en crochets (controller[fees][payer]=application). */
export function formEncode(obj: Record<string, unknown>, prefix = ""): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") parts.push(formEncode(v as Record<string, unknown>, key));
    else parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return parts.filter(Boolean).join("&");
}

export class StripeProvider implements PaymentProvider {
  readonly name = "stripe" as const;
  constructor(private key = process.env.STRIPE_SECRET_KEY ?? "", private fetchFn: typeof fetch = fetch) {}

  private async call<T>(method: "GET" | "POST", path: string, body?: Record<string, unknown>, idempotencyKey?: string): Promise<T> {
    if (!this.key) throw new ProviderError("Clé Stripe absente (STRIPE_SECRET_KEY)");
    const res = await this.fetchFn(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.key}`,
        ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      body: body ? formEncode(body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new ProviderError(`Stripe : ${json?.error?.message ?? res.status}`, res.status, json?.error?.code);
    return json as T;
  }

  async onboardDriver(d: DriverIdentity, existing: AccountRef | null, returnUrl: string) {
    const accountId = existing?.accountId ?? (await this.call<{ id: string }>("POST", "/accounts", {
      country: "FR", email: d.email, business_type: "individual",
      controller: { fees: { payer: "application" }, losses: { payments: "application" }, stripe_dashboard: { type: "express" } },
      capabilities: { transfers: { requested: true } },
      metadata: { hopcab_driver: d.id },
    }, `onboard-${d.id}`)).id;
    const link = await this.call<{ url: string }>("POST", "/account_links", { account: accountId, refresh_url: returnUrl, return_url: returnUrl, type: "account_onboarding" });
    return { account: { accountId }, url: link.url, status: await this.accountStatus({ accountId }) };
  }

  /** Société : même parcours, business_type=company (Stripe recueille lui-même SIRET, dirigeant et IBAN). */
  async onboardCompany(c: CompanyIdentity, existing: AccountRef | null, returnUrl: string) {
    const accountId = existing?.accountId ?? (await this.call<{ id: string }>("POST", "/accounts", {
      country: "FR", email: c.email, business_type: "company",
      controller: { fees: { payer: "application" }, losses: { payments: "application" }, stripe_dashboard: { type: "express" } },
      capabilities: { transfers: { requested: true } },
      metadata: { hopcab_company: c.id },
    }, `onboard-company-${c.id}`)).id;
    const link = await this.call<{ url: string }>("POST", "/account_links", { account: accountId, refresh_url: returnUrl, return_url: returnUrl, type: "account_onboarding" });
    return { account: { accountId }, url: link.url, status: await this.accountStatus({ accountId }) };
  }

  async accountStatus(a: AccountRef): Promise<AccountStatus> {
    const acc = await this.call<{ payouts_enabled?: boolean; capabilities?: { transfers?: string }; requirements?: { disabled_reason?: string | null } }>("GET", `/accounts/${encodeURIComponent(a.accountId)}`);
    if (acc.capabilities?.transfers === "active" && acc.payouts_enabled) return "ACTIVE";
    return acc.requirements?.disabled_reason ? "RESTRICTED" : "PENDING";
  }

  async payDriver(i: { account: AccountRef; amountCents: number; reference: string; idempotencyKey: string }) {
    const t = await this.call<{ id: string }>("POST", "/transfers", {
      amount: i.amountCents, currency: "eur", destination: i.account.accountId, transfer_group: i.idempotencyKey, description: i.reference,
    }, `payout-${i.idempotencyKey}`);
    // Le virement vers le compte Stripe du chauffeur est immédiat ; Stripe le reverse ensuite sur son IBAN selon son calendrier.
    return { externalRef: t.id, status: "PAID" as const };
  }

  async paymentLink(i: { amountCents: number; description: string; reference: string; returnUrl: string; email?: string | null; idempotencyKey: string }) {
    const s = await this.call<{ id: string; url: string }>("POST", "/checkout/sessions", {
      mode: "payment", success_url: i.returnUrl, cancel_url: i.returnUrl, client_reference_id: i.reference,
      ...(i.email ? { customer_email: i.email } : {}),
      line_items: { 0: { quantity: 1, price_data: { currency: "eur", unit_amount: i.amountCents, product_data: { name: i.description } } } },
      metadata: { hopcab_ref: i.reference },
    }, `link-${i.idempotencyKey}`);
    return { externalRef: s.id, url: s.url };
  }
}

/** Vérifie l'en-tête Stripe-Signature (doc « webhooks » : signed_payload = t + "." + corps brut, HMAC SHA-256, tolérance 5 min). */
export function verifyStripeSignature(rawBody: string, header: string | undefined, secret: string, now = Date.now(), toleranceSec = 300) {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("=") as [string, string]);
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!Number.isFinite(t) || !sigs.length) return false;
  if (Math.abs(now / 1000 - t) > toleranceSec) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex"));
  return sigs.some((s) => { const b = Buffer.from(s); return b.length === expected.length && timingSafeEqual(b, expected); });
}
