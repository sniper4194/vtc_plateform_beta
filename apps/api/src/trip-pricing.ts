import { driverOfferCents, minDriverPayCents } from "./ladder";
import { effectivePickup } from "./metrics";

/**
 * Règle de prix chauffeur des courses HopCab Trip (décision écrite de l'utilisateur du 04/12/2026, maquette « Coulisses ») :
 * - prix de départ affiché = 60 % du prix client hors taxe, arrondi aux 10 centimes inférieurs, FIXE (pas de montée automatique) ;
 * - le chauffeur l'accepte, ou fait jusqu'à 3 propositions plus élevées ;
 * - une proposition est acceptée automatiquement si HopCab garde au moins 25 % du prix HT ; sinon elle est refusée et compte ;
 * - le premier qui accepte ou dont la proposition est valable obtient la course ; le prix client ne change jamais.
 * Le prix client enregistré (priceCents) est lu comme TTC avec TVA_PERCENT (10 %) : base HT/TVA à valider par l'expert-comptable.
 * Chaque valeur est réglable (variables d'environnement) ; TRIP_BIDDING_ENABLED=0 revient à l'échelle de prix habituelle.
 */
export type TripPricingConfig = { enabled: boolean; vatPercent: number; startPercent: number; minMarginPercent: number; maxBids: number };

const num = (v: string | undefined, d: number) => (v !== undefined && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : d);

export function tripPricingConfig(env: NodeJS.ProcessEnv = process.env): TripPricingConfig {
  return {
    enabled: env.TRIP_BIDDING_ENABLED !== "0",
    vatPercent: Math.max(0, num(env.TRIP_VAT_PERCENT, 10)),
    startPercent: Math.min(100, Math.max(0, num(env.TRIP_START_PERCENT_HT, 60))),
    minMarginPercent: Math.min(100, Math.max(0, num(env.TRIP_MIN_MARGIN_PERCENT, 25))),
    maxBids: Math.max(0, Math.round(num(env.TRIP_MAX_BIDS, 3))),
  };
}

/** La règle s'applique-t-elle à cette course ? (courses HopCab Trip seulement) */
export const tripRuleApplies = (ride: { trip?: boolean | null }, cfg: TripPricingConfig = tripPricingConfig()) => cfg.enabled && Boolean(ride.trip);

export type TripPrices = { htCents: number; startCents: number; capCents: number };

/** Prix HT, prix de départ affiché et plafond (prix chauffeur le plus haut qui laisse la marge minimale). */
export function tripPrices(priceCents: number, cfg: TripPricingConfig = tripPricingConfig()): TripPrices {
  const htCents = Math.round((priceCents * 100) / (100 + cfg.vatPercent));
  const capCents = Math.floor((htCents * (100 - cfg.minMarginPercent)) / 100);
  const raw = Math.floor((htCents * cfg.startPercent) / 100 / 10) * 10;
  // Jamais sous le revenu minimal par course, jamais au-dessus du plafond.
  const startCents = Math.min(capCents, Math.max(raw, Math.min(capCents, minDriverPayCents())));
  return { htCents, startCents, capCents };
}

export type BidCheck = { kind: "too_low" } | { kind: "accepted" } | { kind: "too_high" };

/** Vérification automatique d'une proposition (montant en centimes). */
export function checkBid(amountCents: number, prices: TripPrices): BidCheck {
  if (amountCents <= prices.startCents) return { kind: "too_low" };
  return amountCents <= prices.capCents ? { kind: "accepted" } : { kind: "too_high" };
}

/**
 * Prix proposé au chauffeur à l'instant `now`, le même partout (Radar, offres, enchaînement, attribution) :
 * HopCab Trip = prix de départ fixe ; B2C = plafond (commission fixe) ; sinon l'échelle de prix habituelle.
 */
export function driverPriceNow(
  ride: { trip?: boolean | null; channel?: string | null; priceCents: number; driverCapCents: number; driverNetCents: number; pickupAt: Date; flightDelayMin: number },
  now: Date,
  cfg: TripPricingConfig = tripPricingConfig(),
): number {
  if (tripRuleApplies(ride, cfg)) return tripPrices(ride.priceCents, cfg).startCents;
  const cap = ride.driverCapCents > 0 ? ride.driverCapCents : ride.driverNetCents;
  if (ride.channel === "B2C") return cap;
  return driverOfferCents(cap, effectivePickup(ride.pickupAt, ride.flightDelayMin), now);
}
