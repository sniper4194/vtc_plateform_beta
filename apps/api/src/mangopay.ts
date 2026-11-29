import { ProviderError, type AccountRef, type AccountStatus, type CompanyIdentity, type DriverIdentity, type PaymentProvider } from "./payment-providers";

/**
 * Mangopay API v2.01 (vérifié dans la documentation officielle docs.mangopay.com, 29/11/2026) :
 *  - jeton : POST /v2.01/oauth/token, en-tête Basic base64(ClientId:ApiKey), grant_type=client_credentials, garder le jeton
 *    jusqu'à son expiration (expires_in) ; puis « Authorization: Bearer » ; ressources sous /v2.01/{ClientId}/… ;
 *  - l'ADRESSE IP du serveur doit être déclarée dans la liste d'IP autorisées du ClientId (Sandbox ET Production) ;
 *  - chauffeur : POST /sca/users/natural (UserCategory OWNER, Birthday en secondes Unix, Nationality, CountryOfResidence,
 *    TermsAndConditionsAccepted, ScaContext USER_PRESENT → PendingUserAction.RedirectUrl : il s'inscrit lui-même à la double
 *    authentification) ; POST /wallets (Owners, Currency, Description) ; POST /users/{id}/bankaccounts/iban (OwnerName,
 *    OwnerAddress = adresse du siège de la plateforme, IBAN) ; vérification d'identité hébergée :
 *    POST /users/{id}/identity-verifications (ReturnUrl, SessionLanguage) → HostedUrl ; compte prêt : KYCLevel REGULAR ;
 *  - versement : POST /transfers (portefeuille CliCab → portefeuille du chauffeur ; ScaContext exigé quand le débité est OWNER :
 *    USER_NOT_PRESENT seulement avec l'accord de Mangopay) puis POST /payouts/bankwire (AuthorId, DebitedWalletId,
 *    BankAccountId, DebitedFunds, Fees, BankWireRef) ; en-tête Idempotency-Key ;
 *  - paiement par carte : POST /payins/card/web (AuthorId, DebitedFunds, Fees, CreditedWalletId, ReturnURL, CardType, Culture)
 *    → RedirectURL, page valable 15 minutes ;
 *  - notifications : aucune signature ; paramètres EventType, RessourceId, Date : on relit l'objet par l'API avant d'y croire.
 * Montants en centimes. Réglages : MANGOPAY_CLIENT_ID, MANGOPAY_API_KEY (secret), MANGOPAY_BASE_URL, MANGOPAY_PLATFORM_USER_ID,
 * MANGOPAY_PLATFORM_WALLET_ID, MANGOPAY_HQ_* (adresse du siège), MANGOPAY_TRANSFER_SCA_CONTEXT.
 */
export interface MangopayDriverDetails {
  birthday: string; // AAAA-MM-JJ
  nationality: string; countryOfResidence: string;
  iban: string;
  termsAccepted: boolean;
}

/** Société (utilisateur « légal » OWNER, doc « Create a Legal User (SCA) ») : siège, représentant légal, IBAN. */
export interface MangopayCompanyDetails {
  headquarters: { line1: string; postalCode: string; city: string; country: string };
  representative: { firstName: string; lastName: string; email: string; birthday: string; nationality: string; countryOfResidence: string };
  iban: string;
  termsAccepted: boolean;
}

const env = (k: string, d = "") => process.env[k] ?? d;

export class MangopayProvider implements PaymentProvider {
  readonly name = "mangopay" as const;
  private token: { value: string; until: number } | null = null;
  constructor(private fetchFn: typeof fetch = fetch, private now: () => number = Date.now) {}

  private get base() { return env("MANGOPAY_BASE_URL", "https://api.sandbox.mangopay.com").replace(/\/$/, ""); }
  private get clientId() { return env("MANGOPAY_CLIENT_ID"); }

  private async bearer() {
    if (this.token && this.token.until > this.now()) return this.token.value;
    const id = this.clientId, key = env("MANGOPAY_API_KEY");
    if (!id || !key) throw new ProviderError("Identifiants Mangopay absents (MANGOPAY_CLIENT_ID, MANGOPAY_API_KEY)");
    const res = await this.fetchFn(`${this.base}/v2.01/oauth/token`, {
      method: "POST",
      headers: { authorization: `Basic ${Buffer.from(`${id}:${key}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials",
    });
    const j = (await res.json().catch(() => ({}))) as any;
    if (!res.ok || !j.access_token) throw new ProviderError(`Mangopay : jeton refusé (${res.status})`, res.status);
    // Garder le jeton toute sa durée de vie (exigence Mangopay), avec une marge d'une minute.
    this.token = { value: j.access_token, until: this.now() + (Number(j.expires_in ?? 3600) - 60) * 1000 };
    return this.token.value;
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    const res = await this.fetchFn(`${this.base}/v2.01/${encodeURIComponent(this.clientId)}${path}`, {
      method,
      headers: { authorization: `Bearer ${await this.bearer()}`, "content-type": "application/json", ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new ProviderError(`Mangopay : ${j?.Message ?? res.status}`, res.status, j?.errors ?? j?.Type);
    return j as T;
  }

  private hq() {
    return { AddressLine1: env("MANGOPAY_HQ_LINE1"), City: env("MANGOPAY_HQ_CITY"), PostalCode: env("MANGOPAY_HQ_POSTAL_CODE"), Country: env("MANGOPAY_HQ_COUNTRY", "FR") };
  }

  async onboardDriver(d: DriverIdentity & { mangopay?: MangopayDriverDetails }, existing: AccountRef | null, returnUrl: string) {
    let account = existing;
    let scaUrl: string | null = null;
    if (!account) {
      const m = d.mangopay;
      if (!m) throw new ProviderError("Informations du chauffeur nécessaires : date de naissance, nationalité, pays de résidence, IBAN");
      if (!m.termsAccepted) throw new ProviderError("Le chauffeur doit accepter les conditions de Mangopay");
      const user = await this.call<{ Id: string; PendingUserAction?: { RedirectUrl?: string } | null }>("POST", "/sca/users/natural", {
        FirstName: d.firstName, LastName: d.lastName, Email: d.email, UserCategory: "OWNER", TermsAndConditionsAccepted: true,
        Birthday: Math.floor(Date.parse(`${m.birthday}T00:00:00Z`) / 1000), Nationality: m.nationality, CountryOfResidence: m.countryOfResidence,
        ScaContext: "USER_PRESENT", Tag: `clicab-driver-${d.id}`,
      }, `mp-user-${d.id}`);
      const wallet = await this.call<{ Id: string }>("POST", "/wallets", { Owners: [user.Id], Currency: "EUR", Description: "Versements CliCab", Tag: `clicab-driver-${d.id}` }, `mp-wallet-${d.id}`);
      const bank = await this.call<{ Id: string }>("POST", `/users/${encodeURIComponent(user.Id)}/bankaccounts/iban`, {
        OwnerName: `${d.firstName} ${d.lastName}`, OwnerAddress: this.hq(), IBAN: m.iban.replace(/\s+/g, "").toUpperCase(),
      }, `mp-bank-${d.id}`);
      account = { accountId: user.Id, extra: { walletId: wallet.Id, bankAccountId: bank.Id } };
      // Inscription à la double authentification sur la page Mangopay (lien + returnUrl encodé, doc « SCA session »).
      const r = user.PendingUserAction?.RedirectUrl;
      if (r) scaUrl = `${r}${r.includes("?") ? "&" : "?"}returnUrl=${encodeURIComponent(returnUrl)}`;
    }
    const status = await this.accountStatus(account);
    if (scaUrl) return { account, url: scaUrl, status };
    if (status === "ACTIVE") return { account, url: null, status };
    // Vérification d'identité hébergée par Mangopay (pièce d'identité, selfie…).
    const idv = await this.call<{ HostedUrl: string }>("POST", `/users/${encodeURIComponent(account.accountId)}/identity-verifications`, { ReturnUrl: returnUrl, SessionLanguage: "fr-FR" });
    return { account, url: idv.HostedUrl, status };
  }

  /**
   * Société : POST /sca/users/legal (LegalPersonType BUSINESS, Name, Email, CompanyNumber = SIREN, HeadquartersAddress,
   * LegalRepresentative avec date de naissance, UserCategory OWNER, ScaContext USER_PRESENT), puis porte-monnaie, IBAN et
   * vérification hébergée (KYB) comme pour un chauffeur.
   */
  async onboardCompany(c: CompanyIdentity & { mangopay?: MangopayCompanyDetails }, existing: AccountRef | null, returnUrl: string) {
    let account = existing;
    let scaUrl: string | null = null;
    if (!account) {
      const m = c.mangopay;
      if (!m) throw new ProviderError("Informations nécessaires : siège, représentant légal (date de naissance, nationalité), IBAN");
      if (!m.termsAccepted) throw new ProviderError("La société doit accepter les conditions de Mangopay");
      if (!c.siret) throw new ProviderError("SIRET de la société manquant");
      const a = { AddressLine1: m.headquarters.line1, City: m.headquarters.city, PostalCode: m.headquarters.postalCode, Country: m.headquarters.country };
      const user = await this.call<{ Id: string; PendingUserAction?: { RedirectUrl?: string } | null }>("POST", "/sca/users/legal", {
        LegalPersonType: "BUSINESS", Name: c.name, Email: c.email, CompanyNumber: c.siret.replace(/\s+/g, "").slice(0, 9), HeadquartersAddress: a,
        LegalRepresentative: {
          FirstName: m.representative.firstName, LastName: m.representative.lastName, Email: m.representative.email,
          Birthday: Math.floor(Date.parse(`${m.representative.birthday}T00:00:00Z`) / 1000), Nationality: m.representative.nationality, CountryOfResidence: m.representative.countryOfResidence,
        },
        UserCategory: "OWNER", TermsAndConditionsAccepted: true, ScaContext: "USER_PRESENT", Tag: `clicab-company-${c.id}`,
      }, `mp-company-${c.id}`);
      const wallet = await this.call<{ Id: string }>("POST", "/wallets", { Owners: [user.Id], Currency: "EUR", Description: "Versements CliCab", Tag: `clicab-company-${c.id}` }, `mp-cwallet-${c.id}`);
      const bank = await this.call<{ Id: string }>("POST", `/users/${encodeURIComponent(user.Id)}/bankaccounts/iban`, { OwnerName: c.name, OwnerAddress: this.hq(), IBAN: m.iban.replace(/\s+/g, "").toUpperCase() }, `mp-cbank-${c.id}`);
      account = { accountId: user.Id, extra: { walletId: wallet.Id, bankAccountId: bank.Id } };
      const r = user.PendingUserAction?.RedirectUrl;
      if (r) scaUrl = `${r}${r.includes("?") ? "&" : "?"}returnUrl=${encodeURIComponent(returnUrl)}`;
    }
    const status = await this.accountStatus(account);
    if (scaUrl) return { account, url: scaUrl, status };
    if (status === "ACTIVE") return { account, url: null, status };
    const idv = await this.call<{ HostedUrl: string }>("POST", `/users/${encodeURIComponent(account.accountId)}/identity-verifications`, { ReturnUrl: returnUrl, SessionLanguage: "fr-FR" });
    return { account, url: idv.HostedUrl, status };
  }

  async accountStatus(a: AccountRef): Promise<AccountStatus> {
    const u = await this.call<{ KYCLevel?: string; UserStatus?: string }>("GET", `/sca/users/${encodeURIComponent(a.accountId)}`);
    if (u.UserStatus === "ACTIVE" && u.KYCLevel === "REGULAR") return "ACTIVE";
    return u.UserStatus && !["ACTIVE", "PENDING_USER_ACTION"].includes(u.UserStatus) ? "RESTRICTED" : "PENDING";
  }

  async payDriver(i: { account: AccountRef; amountCents: number; reference: string; idempotencyKey: string }) {
    const walletId = i.account.extra?.walletId, bankAccountId = i.account.extra?.bankAccountId;
    if (!walletId || !bankAccountId) throw new ProviderError("Compte Mangopay du chauffeur incomplet (porte-monnaie ou IBAN manquant)");
    const funds = { Currency: "EUR", Amount: i.amountCents }, fees = { Currency: "EUR", Amount: 0 };
    const t = await this.call<{ Id: string; Status: string; ResultMessage?: string; PendingUserAction?: { RedirectUrl?: string } | null }>("POST", "/transfers", {
      AuthorId: env("MANGOPAY_PLATFORM_USER_ID"), DebitedWalletId: env("MANGOPAY_PLATFORM_WALLET_ID"), CreditedWalletId: walletId,
      DebitedFunds: funds, Fees: fees, ScaContext: env("MANGOPAY_TRANSFER_SCA_CONTEXT", "USER_NOT_PRESENT"), Tag: `clicab-payout-${i.idempotencyKey}`,
    }, `mp-transfer-${i.idempotencyKey}`);
    if (t.Status === "FAILED") throw new ProviderError(`Mangopay : transfert refusé (${t.ResultMessage ?? "sans motif"})`);
    if (t.PendingUserAction?.RedirectUrl) return { externalRef: t.Id, status: "SENT" as const, pendingUserActionUrl: t.PendingUserAction.RedirectUrl };
    const p = await this.call<{ Id: string; Status: string; ResultMessage?: string }>("POST", "/payouts/bankwire", {
      AuthorId: i.account.accountId, DebitedWalletId: walletId, BankAccountId: bankAccountId, DebitedFunds: funds, Fees: fees,
      BankWireRef: "CLICAB", Tag: `clicab-payout-${i.idempotencyKey}`,
    }, `mp-payout-${i.idempotencyKey}`);
    if (p.Status === "FAILED") throw new ProviderError(`Mangopay : virement refusé (${p.ResultMessage ?? "sans motif"})`);
    return { externalRef: p.Id, status: p.Status === "SUCCEEDED" ? ("PAID" as const) : ("SENT" as const) };
  }

  async paymentLink(i: { amountCents: number; description: string; reference: string; returnUrl: string; email?: string | null; idempotencyKey: string; payer?: { firstName: string; lastName: string } }) {
    const email = i.email ?? env("MANGOPAY_DEFAULT_PAYER_EMAIL");
    if (!email) throw new ProviderError("Adresse e-mail du payeur nécessaire pour Mangopay");
    const payer = await this.call<{ Id: string }>("POST", "/sca/users/natural", {
      FirstName: i.payer?.firstName ?? "Client", LastName: i.payer?.lastName ?? i.reference, Email: email, UserCategory: "PAYER", TermsAndConditionsAccepted: true,
    }, `mp-payer-${i.idempotencyKey}`);
    const p = await this.call<{ Id: string; RedirectURL: string }>("POST", "/payins/card/web", {
      AuthorId: payer.Id, DebitedFunds: { Currency: "EUR", Amount: i.amountCents }, Fees: { Currency: "EUR", Amount: 0 },
      CreditedWalletId: env("MANGOPAY_PLATFORM_WALLET_ID"), ReturnURL: i.returnUrl.slice(0, 220), CardType: "CB_VISA_MASTERCARD", Culture: "FR",
      StatementDescriptor: "CLICAB", Tag: `clicab-${i.reference}`.slice(0, 255),
    }, `mp-payin-${i.idempotencyKey}`);
    return { externalRef: p.Id, url: p.RedirectURL };
  }

  /** Notification Mangopay (non signée) : on relit l'opération par l'API pour connaître son vrai statut. */
  async payinStatus(id: string) { return (await this.call<{ Status: string }>("GET", `/payins/${encodeURIComponent(id)}`)).Status; }
  async payoutStatus(id: string) { return (await this.call<{ Status: string }>("GET", `/payouts/${encodeURIComponent(id)}`)).Status; }
}
