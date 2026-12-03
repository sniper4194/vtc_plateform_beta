import { parisToUtc } from "./csv-import";

/**
 * Règles d'argent indépendantes du prestataire (Stripe Connect ou Mangopay, au choix par PAYMENT_PROVIDER, choix de
 * l'utilisateur). Versements chauffeurs chaque semaine (choix de l'utilisateur) : lundi 0 h → lundi 0 h, heure de Paris.
 * Rien ne part sans validation d'un administrateur. Montants en centimes, sans traitement de TVA (à valider avec l'expert-comptable).
 */

const parisDay = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

/** Semaine (lundi → lundi, Paris) qui contient `at`. */
export function weekOf(at: Date) {
  const [y, m, d] = parisDay(at).split("-").map(Number);
  // Jour de la semaine à Paris (0 = dimanche), calculé sur la date civile pour ne pas dépendre du fuseau du serveur.
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const back = (dow + 6) % 7; // jours depuis lundi
  const monday = new Date(Date.UTC(y, m - 1, d - back));
  const next = new Date(Date.UTC(y, m - 1, d - back + 7));
  return {
    from: parisToUtc(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate(), 0, 0),
    to: parisToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0),
  };
}

/** Dernière semaine complète avant `now` (celle qu'on verse). */
export const lastFullWeek = (now = new Date()) => weekOf(new Date(weekOf(now).from.getTime() - 3600_000));

export interface StatementInput {
  /** Gains de la période (courses, indemnités, primes) moins les pénalités non annulées : `EarningsService.compute().totals.netCents`. */
  earningsNetCents: number;
  /** Courses payées à bord et ENCAISSÉES par le chauffeur : il garde le prix client, HopCab reprend sa part. */
  paidOnBoard: { ref: number; priceCents: number; netCents: number }[];
  /** Soldes négatifs des semaines précédentes, reportés (le chauffeur doit encore cette somme). */
  carriedCents: number;
}

/**
 * Relevé de la semaine : gains − (prix encaissés à bord) + report négatif. Pour une course payée à bord, le chauffeur
 * a déjà le prix client en poche alors que ses gains comptent sa part : on retire donc le prix entier, ce qui revient à
 * reprendre la commission de HopCab. Un impayé à bord (problème de paiement) n'est pas retiré : la tour le traite à part.
 */
export function statement(i: StatementInput) {
  const onBoardCents = i.paidOnBoard.reduce((s, r) => s + r.priceCents, 0);
  const commissionOnBoardCents = i.paidOnBoard.reduce((s, r) => s + (r.priceCents - r.netCents), 0);
  const amountCents = i.earningsNetCents - onBoardCents + i.carriedCents;
  return { earningsNetCents: i.earningsNetCents, onBoardCents, commissionOnBoardCents, carriedCents: i.carriedCents, amountCents };
}

const num = (k: string, d: number) => { const v = Number(process.env[k]); return process.env[k] !== undefined && process.env[k] !== "" && Number.isFinite(v) ? v : d; };
export const paymentsConfig = () => ({
  /** stripe | mangopay | none (sans prestataire : virements à faire à la main, puis marqués payés). */
  provider: (process.env.PAYMENT_PROVIDER ?? "none").toLowerCase() as "stripe" | "mangopay" | "none",
  /** En dessous, on ne vire pas : le montant est reporté sur la semaine suivante (frais de virement inutiles). */
  minPayoutCents: num("PAYOUT_MIN_CENTS", 100),
  /** Factures sociétés : brouillons seulement tant que l'expert-comptable n'a pas validé TVA et mentions (choix de l'utilisateur). */
  invoicesEnabled: process.env.INVOICES_ENABLED === "1",
  /** Autofacturation au nom des sociétés et indépendants : fermée tant que l'expert-comptable n'a pas validé (mandats, TVA, mentions). */
  selfBillingEnabled: process.env.SELF_BILLING_ENABLED === "1",
  invoicePrefix: process.env.INVOICE_PREFIX ?? "CLI",
});

/** Numéro de facture continu et sans trou par année : CLI-2027-00001. */
export const invoiceNumber = (prefix: string, year: number, seq: number) => `${prefix}-${year}-${String(seq).padStart(5, "0")}`;
