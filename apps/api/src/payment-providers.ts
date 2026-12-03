/**
 * Interface commune des prestataires de paiement. Stripe Connect et Mangopay la mettent en œuvre (stripe.ts, mangopay.ts) ;
 * PAYMENT_PROVIDER choisit lequel est actif (choix de l'utilisateur : « au choix par réglage »). Sans prestataire (« none »),
 * rien ne part : la tour vire à la main et marque payé.
 */
export interface DriverIdentity {
  id: string; firstName: string; lastName: string; email: string; phone: string;
}
export interface CompanyIdentity { id: string; name: string; email: string; siret: string | null }
export interface AccountRef { accountId: string; extra?: Record<string, string> | null }
export type AccountStatus = "PENDING" | "ACTIVE" | "RESTRICTED";

export interface PaymentProvider {
  readonly name: "stripe" | "mangopay" | "none";
  /** Crée (ou reprend) le compte du chauffeur et renvoie le lien où IL complète lui-même son identité et son IBAN. */
  onboardDriver(driver: DriverIdentity, existing: AccountRef | null, returnUrl: string): Promise<{ account: AccountRef; url: string | null; status: AccountStatus }>;
  /** Compte d'une SOCIÉTÉ bénéficiaire (versement unique pour tous ses chauffeurs, choix de l'utilisateur). */
  onboardCompany(company: CompanyIdentity, existing: AccountRef | null, returnUrl: string): Promise<{ account: AccountRef; url: string | null; status: AccountStatus }>;
  accountStatus(account: AccountRef): Promise<AccountStatus>;
  /** Verse `amountCents` au chauffeur. `idempotencyKey` : l'identifiant du versement, pour ne jamais payer deux fois. */
  payDriver(input: { account: AccountRef; amountCents: number; reference: string; idempotencyKey: string }): Promise<{ externalRef: string; status: "SENT" | "PAID"; pendingUserActionUrl?: string | null }>;
  /** Lien de paiement par carte (facture d'une société, ou réservation d'un voyageur). */
  paymentLink(input: { amountCents: number; description: string; reference: string; returnUrl: string; email?: string | null; idempotencyKey: string }): Promise<{ externalRef: string; url: string }>;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status?: number, readonly detail?: unknown) { super(message); }
}

/** Sans prestataire : aucun mouvement d'argent automatique. */
export class ManualProvider implements PaymentProvider {
  readonly name = "none" as const;
  async onboardDriver(): Promise<never> { throw new ProviderError("Aucun prestataire de paiement actif (PAYMENT_PROVIDER)"); }
  async onboardCompany(): Promise<never> { throw new ProviderError("Aucun prestataire de paiement actif (PAYMENT_PROVIDER)"); }
  async accountStatus(): Promise<AccountStatus> { return "PENDING"; }
  async payDriver(): Promise<never> { throw new ProviderError("Aucun prestataire de paiement actif : virement à faire à la main"); }
  async paymentLink(): Promise<never> { throw new ProviderError("Aucun prestataire de paiement actif (PAYMENT_PROVIDER)"); }
}
