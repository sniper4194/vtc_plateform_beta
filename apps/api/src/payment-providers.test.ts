import { createHmac } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { MangopayProvider } from "./mangopay";
import { formEncode, StripeProvider, verifyStripeSignature } from "./stripe";

/** Faux réseau : enregistre chaque requête et répond dans l'ordre. */
function fakeFetch(replies: { status?: number; body: unknown }[]) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: string }[] = [];
  const fn = (async (url: any, init: any) => {
    calls.push({ url: String(url), method: init?.method ?? "GET", headers: init?.headers ?? {}, body: init?.body ?? "" });
    const r = replies.shift() ?? { body: {} };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fn, calls };
}

describe("Stripe Connect (requêtes conformes à la documentation)", () => {
  it("encodage formulaire à crochets", () => {
    expect(formEncode({ controller: { fees: { payer: "application" } }, line_items: { 0: { quantity: 1 } } })).toBe("controller%5Bfees%5D%5Bpayer%5D=application&line_items%5B0%5D%5Bquantity%5D=1");
  });
  it("inscription du chauffeur : compte (contrôleur express, virements) puis lien d'inscription ; statut lu sur capabilities.transfers", async () => {
    const f = fakeFetch([{ body: { id: "acct_9" } }, { body: { url: "https://connect.stripe.com/setup/x" } }, { body: { capabilities: { transfers: "pending" }, payouts_enabled: false } }]);
    const s = new StripeProvider("sk_test_x", f.fn);
    const r = await s.onboardDriver({ id: "d1", firstName: "Ana", lastName: "Lopes", email: "ana@test.fr", phone: "+33600000000" }, null, "https://suivi-test.hopcab.fr/versements");
    expect(r).toEqual({ account: { accountId: "acct_9" }, url: "https://connect.stripe.com/setup/x", status: "PENDING" });
    expect(f.calls[0].url).toBe("https://api.stripe.com/v1/accounts");
    expect(f.calls[0].headers.authorization).toBe("Bearer sk_test_x");
    const body = decodeURIComponent(f.calls[0].body);
    for (const part of ["country=FR", "business_type=individual", "controller[fees][payer]=application", "controller[losses][payments]=application", "controller[stripe_dashboard][type]=express", "capabilities[transfers][requested]=true"]) expect(body).toContain(part);
    expect(decodeURIComponent(f.calls[1].body)).toContain("type=account_onboarding");
    expect(f.calls[2].url).toBe("https://api.stripe.com/v1/accounts/acct_9");
  });
  it("inscription d'une société : business_type=company", async () => {
    const f = fakeFetch([{ body: { id: "acct_c" } }, { body: { url: "https://connect.stripe.com/setup/c" } }, { body: { capabilities: { transfers: "active" }, payouts_enabled: true } }]);
    const r = await new StripeProvider("sk_test_x", f.fn).onboardCompany({ id: "c1", name: "Azur", email: "compta@azur.test", siret: null }, null, "https://x/societe");
    expect(decodeURIComponent(f.calls[0].body)).toContain("business_type=company");
    expect(decodeURIComponent(f.calls[0].body)).toContain("metadata[hopcab_company]=c1");
    expect(r.status).toBe("ACTIVE");
  });
  it("versement : POST /v1/transfers en euros avec clé d'idempotence ; erreur Stripe remontée", async () => {
    const f = fakeFetch([{ body: { id: "tr_1" } }, { status: 400, body: { error: { message: "Insufficient funds" } } }]);
    const s = new StripeProvider("sk_test_x", f.fn);
    expect(await s.payDriver({ account: { accountId: "acct_9" }, amountCents: 4400, reference: "semaine", idempotencyKey: "p1" })).toEqual({ externalRef: "tr_1", status: "PAID" });
    expect(f.calls[0].url).toBe("https://api.stripe.com/v1/transfers");
    expect(f.calls[0].headers["idempotency-key"]).toBe("payout-p1");
    expect(f.calls[0].body).toContain("amount=4400"); expect(f.calls[0].body).toContain("currency=eur"); expect(f.calls[0].body).toContain("destination=acct_9");
    await expect(s.payDriver({ account: { accountId: "acct_9" }, amountCents: 1, reference: "x", idempotencyKey: "p2" })).rejects.toThrow("Insufficient funds");
  });
  it("signature des notifications : t + « . » + corps brut, HMAC SHA-256, tolérance 5 min, comparaison sûre", () => {
    const body = '{"id":"evt_1"}', secret = "whsec_test", t = 1_800_000_000;
    const sig = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
    expect(verifyStripeSignature(body, `t=${t},v1=${sig}`, secret, t * 1000)).toBe(true);
    expect(verifyStripeSignature(body + " ", `t=${t},v1=${sig}`, secret, t * 1000)).toBe(false); // corps modifié
    expect(verifyStripeSignature(body, `t=${t},v1=${sig}`, secret, (t + 301) * 1000)).toBe(false); // trop ancien
    expect(verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_autre", t * 1000)).toBe(false);
    expect(verifyStripeSignature(body, undefined, secret)).toBe(false);
  });
});

describe("Mangopay (requêtes conformes à la documentation)", () => {
  beforeEach(() => { Object.assign(process.env, { MANGOPAY_CLIENT_ID: "hopcab", MANGOPAY_API_KEY: "k", MANGOPAY_PLATFORM_USER_ID: "user_platform", MANGOPAY_PLATFORM_WALLET_ID: "wlt_platform", MANGOPAY_HQ_LINE1: "1 rue Test", MANGOPAY_HQ_CITY: "Paris", MANGOPAY_HQ_POSTAL_CODE: "75001" }); });
  afterEach(() => { for (const k of ["MANGOPAY_CLIENT_ID", "MANGOPAY_API_KEY", "MANGOPAY_PLATFORM_USER_ID", "MANGOPAY_PLATFORM_WALLET_ID", "MANGOPAY_HQ_LINE1", "MANGOPAY_HQ_CITY", "MANGOPAY_HQ_POSTAL_CODE"]) delete process.env[k]; });

  it("jeton OAuth (Basic ClientId:ApiKey, client_credentials) gardé toute sa durée ; inscription chauffeur OWNER + porte-monnaie + IBAN ; lien SCA avec returnUrl", async () => {
    const f = fakeFetch([
      { body: { access_token: "tok", expires_in: 3600 } },
      { body: { Id: "user_d1", PendingUserAction: { RedirectUrl: "https://sca.sandbox.mangopay.com/?token=a" } } },
      { body: { Id: "wlt_d1" } },
      { body: { Id: "bank_d1" } },
      { body: { UserStatus: "PENDING_USER_ACTION", KYCLevel: "LIGHT" } },
    ]);
    const m = new MangopayProvider(f.fn, () => 0);
    const r = await m.onboardDriver({ id: "d1", firstName: "Ana", lastName: "Lopes", email: "ana@test.fr", phone: "", mangopay: { birthday: "1990-05-01", nationality: "PT", countryOfResidence: "FR", iban: "FR76 3000 6000 0112 3456 7890 189", termsAccepted: true } } as any, null, "https://suivi-test.hopcab.fr/versements");
    expect(f.calls[0].url).toBe("https://api.sandbox.mangopay.com/v2.01/oauth/token");
    expect(f.calls[0].headers.authorization).toBe(`Basic ${Buffer.from("hopcab:k").toString("base64")}`);
    expect(f.calls[0].body).toBe("grant_type=client_credentials");
    expect(f.calls[1].url).toBe("https://api.sandbox.mangopay.com/v2.01/hopcab/sca/users/natural");
    expect(JSON.parse(f.calls[1].body)).toMatchObject({ UserCategory: "OWNER", TermsAndConditionsAccepted: true, Birthday: 641520000, Nationality: "PT", CountryOfResidence: "FR", ScaContext: "USER_PRESENT" });
    expect(JSON.parse(f.calls[2].body)).toMatchObject({ Owners: ["user_d1"], Currency: "EUR" });
    expect(f.calls[3].url).toBe("https://api.sandbox.mangopay.com/v2.01/hopcab/users/user_d1/bankaccounts/iban");
    expect(JSON.parse(f.calls[3].body)).toMatchObject({ OwnerName: "Ana Lopes", IBAN: "FR7630006000011234567890189", OwnerAddress: { AddressLine1: "1 rue Test", City: "Paris", PostalCode: "75001", Country: "FR" } });
    expect(r).toMatchObject({ account: { accountId: "user_d1", extra: { walletId: "wlt_d1", bankAccountId: "bank_d1" } }, status: "PENDING" });
    expect(r.url).toBe(`https://sca.sandbox.mangopay.com/?token=a&returnUrl=${encodeURIComponent("https://suivi-test.hopcab.fr/versements")}`);
    // Un seul jeton pour tous ces appels.
    expect(f.calls.filter((c) => c.url.endsWith("/oauth/token"))).toHaveLength(1);
    expect(f.calls[1].headers["idempotency-key"]).toBe("mp-user-d1");
  });

  it("société : utilisateur légal BUSINESS (SIREN, siège, représentant légal) + porte-monnaie + IBAN au nom de la société", async () => {
    const f = fakeFetch([
      { body: { access_token: "tok", expires_in: 3600 } },
      { body: { Id: "user_c1", PendingUserAction: { RedirectUrl: "https://sca.sandbox.mangopay.com/?token=c" } } },
      { body: { Id: "wlt_c1" } },
      { body: { Id: "bank_c1" } },
      { body: { UserStatus: "PENDING_USER_ACTION", KYCLevel: "LIGHT" } },
    ]);
    const m = new MangopayProvider(f.fn, () => 0);
    const r = await m.onboardCompany({ id: "c1", name: "Transports Azur", email: "compta@azur.test", siret: "12345678900011", mangopay: {
      headquarters: { line1: "3 rue du Port", postalCode: "13002", city: "Marseille", country: "FR" },
      representative: { firstName: "Iris", lastName: "Nakamura", email: "iris@azur.test", birthday: "1985-03-10", nationality: "FR", countryOfResidence: "FR" },
      iban: "FR76 3000 6000 0112 3456 7890 189", termsAccepted: true,
    } }, null, "https://admin-test.hopcab.fr/societe");
    expect(f.calls[1].url).toBe("https://api.sandbox.mangopay.com/v2.01/hopcab/sca/users/legal");
    expect(JSON.parse(f.calls[1].body)).toMatchObject({
      LegalPersonType: "BUSINESS", Name: "Transports Azur", CompanyNumber: "123456789", UserCategory: "OWNER", ScaContext: "USER_PRESENT",
      HeadquartersAddress: { AddressLine1: "3 rue du Port", City: "Marseille", PostalCode: "13002", Country: "FR" },
      LegalRepresentative: { FirstName: "Iris", LastName: "Nakamura", Nationality: "FR", Birthday: Date.UTC(1985, 2, 10) / 1000 },
    });
    expect(JSON.parse(f.calls[3].body)).toMatchObject({ OwnerName: "Transports Azur", IBAN: "FR7630006000011234567890189" });
    expect(r).toMatchObject({ account: { accountId: "user_c1", extra: { walletId: "wlt_c1", bankAccountId: "bank_c1" } }, status: "PENDING" });
    expect(r.url).toContain("returnUrl=");
  });

  it("versement : transfert HopCab → chauffeur puis virement vers son IBAN ; statut KYC REGULAR = compte prêt", async () => {
    const f = fakeFetch([
      { body: { access_token: "tok", expires_in: 3600 } },
      { body: { Id: "tr_1", Status: "SUCCEEDED" } },
      { body: { Id: "po_1", Status: "CREATED" } },
      { body: { UserStatus: "ACTIVE", KYCLevel: "REGULAR" } },
    ]);
    const m = new MangopayProvider(f.fn, () => 0);
    const acc = { accountId: "user_d1", extra: { walletId: "wlt_d1", bankAccountId: "bank_d1" } };
    expect(await m.payDriver({ account: acc, amountCents: 4400, reference: "semaine", idempotencyKey: "p1" })).toEqual({ externalRef: "po_1", status: "SENT" });
    expect(JSON.parse(f.calls[1].body)).toMatchObject({ AuthorId: "user_platform", DebitedWalletId: "wlt_platform", CreditedWalletId: "wlt_d1", DebitedFunds: { Currency: "EUR", Amount: 4400 }, Fees: { Currency: "EUR", Amount: 0 }, ScaContext: "USER_NOT_PRESENT" });
    expect(f.calls[2].url).toBe("https://api.sandbox.mangopay.com/v2.01/hopcab/payouts/bankwire");
    expect(JSON.parse(f.calls[2].body)).toMatchObject({ AuthorId: "user_d1", DebitedWalletId: "wlt_d1", BankAccountId: "bank_d1", DebitedFunds: { Amount: 4400 } });
    expect(await m.accountStatus(acc)).toBe("ACTIVE");
  });

  it("paiement par carte : page hébergée (RedirectURL) créditée sur le porte-monnaie HopCab", async () => {
    const f = fakeFetch([{ body: { access_token: "tok", expires_in: 3600 } }, { body: { Id: "payer_1" } }, { body: { Id: "pi_1", RedirectURL: "https://pay.mangopay.com/x" } }]);
    const m = new MangopayProvider(f.fn, () => 0);
    expect(await m.paymentLink({ amountCents: 11000, description: "Facture", reference: "CLI-2027-00001", returnUrl: "https://admin-test.hopcab.fr/", email: "compta@hotel.fr", idempotencyKey: "invoice-1" })).toEqual({ externalRef: "pi_1", url: "https://pay.mangopay.com/x" });
    expect(f.calls[2].url).toBe("https://api.sandbox.mangopay.com/v2.01/hopcab/payins/card/web");
    expect(JSON.parse(f.calls[2].body)).toMatchObject({ AuthorId: "payer_1", CreditedWalletId: "wlt_platform", CardType: "CB_VISA_MASTERCARD", Culture: "FR", DebitedFunds: { Amount: 11000, Currency: "EUR" } });
  });
});

const prisma = new PrismaClient();
let app: INestApplication;
let base: string;
beforeAll(async () => {
  app = await NestFactory.create(AppModule, { logger: false, rawBody: true });
  await app.listen(0);
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});
afterAll(async () => { await app.close(); await prisma.$disconnect(); });

describe("notifications des prestataires", () => {
  it("Stripe : signature exigée ; facture marquée payée à la fin du paiement", async () => {
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
    try {
      await prisma.$executeRawUnsafe('TRUNCATE "PartnerInvoice","Partner" CASCADE');
      const p = await prisma.partner.create({ data: { name: "Hôtel Signé" } });
      const inv = await prisma.partnerInvoice.create({ data: { partnerId: p.id, month: "2026-10", status: "VALIDATED", number: "CLI-2026-09999", totalCents: 100, lines: [], createdBy: "t", provider: "stripe", paymentRef: "cs_test_1" } });
      const body = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_test_1", payment_status: "paid" } } });
      const bad = await fetch(base + "/webhooks/stripe", { method: "POST", headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=00" }, body });
      expect(bad.status).toBe(400);
      expect((await prisma.partnerInvoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("VALIDATED");
      const t = Math.floor(Date.now() / 1000);
      const sig = createHmac("sha256", "whsec_test").update(`${t}.${body}`).digest("hex");
      const ok = await fetch(base + "/webhooks/stripe", { method: "POST", headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${sig}` }, body });
      expect(ok.status).toBe(200);
      expect((await prisma.partnerInvoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("PAID");
    } finally { delete process.env.STRIPE_WEBHOOK_SECRET; }
  });

  it("chauffeur : sans prestataire actif, versements automatiques fermés (message clair)", async () => {
    await prisma.$executeRawUnsafe('TRUNCATE "Document","Vehicle","Driver" CASCADE');
    const r = await fetch(base + "/admin/drivers", { method: "POST", headers: { "content-type": "application/json", "x-admin-token": "test-admin-token-test-admin-token" }, body: JSON.stringify({ firstName: "Iris", lastName: "Novak", phone: "+33600220001", email: "iris@test.fr" }) });
    const d = await r.json();
    const token = (await (await fetch(base + "/driver/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone: d.phone, code: "000000" }) })).json()).token;
    const st = await (await fetch(base + "/driver/payments", { headers: { authorization: `Bearer ${token}` } })).json();
    expect(st).toMatchObject({ provider: "none", status: null, payouts: [] });
    const on = await fetch(base + "/driver/payments/account", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: "{}" });
    expect(on.status).toBe(409);
  });
});
