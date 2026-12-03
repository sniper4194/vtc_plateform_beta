import { minDriverPayCents } from "./ladder";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import { Partner } from "@prisma/client";
import { commissionRateFor, computeQuote, findFlatRate, FlatRate, PricingConfig, VehicleCategory } from "@vtc/pricing";
import { QuoteRequest } from "@vtc/shared";
import { cents, euros } from "./http";
import { PrismaService } from "./prisma";
import { RoutingService } from "./routing";
import { zonesOf } from "./zones";
import { activeContract, b2cCommissionRate, gridPrice, type GridRow } from "./channels";
import { tripCategory } from "./trip";

/** Config par défaut, utilisée tant qu'aucun PricingRuleSet actif n'existe en base. */
export const DEFAULT_PRICING: PricingConfig = {
  baseFare: 5, perKm: 1.2, perMinute: 0.4, minFare: 15,
  categoryMultiplier: { BERLINE: 1, BUSINESS: 1.3, VAN: 1.7, GREEN: 1.1, PRESTIGE: 2 }, // van : 1,5 auparavant (valeur à confirmer) ; Prestige ×2,0 (choix de l'utilisateur)
  nightSurcharge: 0.2, weekendSurcharge: 0.1, peakSurcharge: 0.15,
  luggageFee: 3, includedLuggage: 2, waitingPerMinute: 0.5,
  partnerMultiplier: 1, commissionRate: 0.2,
  // Chauffeurs de van mieux rémunérés : 5 points de commission en moins (soit 15 % au lieu de 20 %, valeur à confirmer).
  categoryCommissionAdjust: { VAN: -0.05 },
};
export const DEFAULT_FLAT_RATES: FlatRate[] = [
  { id: "cdg-paris", fromZone: "CDG", toZone: "PARIS", bidirectional: true, prices: { BERLINE: 55, BUSINESS: 75, VAN: 95, GREEN: 60, PRESTIGE: 110 } },
  { id: "orly-paris", fromZone: "ORLY", toZone: "PARIS", bidirectional: true, prices: { BERLINE: 45, BUSINESS: 65, VAN: 85, GREEN: 50, PRESTIGE: 90 } },
];
export const QUOTE_TTL_MIN = 15;

/** Cherche le forfait le plus précis : une adresse près de la Gare du Nord retombe sur « PARIS » si aucun forfait gare n'existe. */
export function matchZones(from: string[], to: string[], flat: FlatRate[], category: VehicleCategory) {
  for (const f of from) for (const t of to) {
    if (findFlatRate(flat, f, t)?.prices[category] !== undefined) return { fromZone: f, toZone: t };
  }
  return { fromZone: from[0], toZone: to[0] };
}

/**
 * Grille enregistrée en base (seed, serveur de test) : une catégorie ajoutée depuis (ex. Prestige) n'y figure pas. Sans fusion,
 * son coefficient manquait et le devis plantait (prix NaN, erreur 500 constatée le 29/11/2026). Les valeurs enregistrées
 * gardent la priorité ; seules les catégories absentes reprennent la valeur par défaut.
 */
export function mergePricing(stored: unknown): PricingConfig {
  if (!stored || typeof stored !== "object") return DEFAULT_PRICING;
  const s = stored as Partial<PricingConfig>;
  return {
    ...DEFAULT_PRICING, ...s,
    categoryMultiplier: { ...DEFAULT_PRICING.categoryMultiplier, ...(s.categoryMultiplier ?? {}) },
    categoryCommissionAdjust: { ...DEFAULT_PRICING.categoryCommissionAdjust, ...(s.categoryCommissionAdjust ?? {}) },
  };
}

/** Forfaits enregistrés : une catégorie absente reprend le forfait par défaut du même trajet, s'il existe. */
export function mergeFlats(rows: { id: string; fromZone: string; toZone: string; bidirectional: boolean; prices: unknown }[]): FlatRate[] {
  if (!rows.length) return DEFAULT_FLAT_RATES;
  return rows.map((f) => {
    const def = DEFAULT_FLAT_RATES.find((d) => (d.fromZone === f.fromZone && d.toZone === f.toZone) || (d.bidirectional && d.fromZone === f.toZone && d.toZone === f.fromZone));
    return { id: f.id, fromZone: f.fromZone, toZone: f.toZone, bidirectional: f.bidirectional, prices: { ...(def?.prices ?? {}), ...((f.prices as object) ?? {}) } as FlatRate["prices"] };
  });
}

@Injectable()
export class QuotesService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(RoutingService) private routing: RoutingService,
  ) {}

  private async loadConfig(): Promise<{ cfg: PricingConfig; flat: FlatRate[] }> {
    const [rules, flats] = await Promise.all([
      this.prisma.pricingRuleSet.findFirst({ where: { active: true }, orderBy: { createdAt: "desc" } }),
      this.prisma.flatRate.findMany(),
    ]);
    return { cfg: mergePricing(rules?.config), flat: mergeFlats(flats) };
  }

  async create(partner: Partner, req: QuoteRequest) {
    // HopCab Trip : catégorie haut de gamme obligatoire (Green surclassée en Berline, au prix Berline).
    if (partner.trip) req = { ...req, category: tripCategory(req.category) as QuoteRequest["category"] };
    const pickupAt = new Date(req.pickupAt);
    if (pickupAt.getTime() <= Date.now()) throw new HttpException({ errors: { pickupAt: ["doit être dans le futur"] } }, 422);

    const { cfg, flat } = await this.loadConfig();
    const { distanceKm, durationMin, source } = await this.routing.estimate(req.pickup, req.dropoff);
    const fromZones = zonesOf(req.pickup), toZones = zonesOf(req.dropoff);
    const channel = partner.channel;
    // B2B : contrat en vigueur à la date du devis (versions datées, jamais modifiées après coup).
    const contract = channel === "B2B"
      ? activeContract(await this.prisma.partnerContract.findMany({ where: { partnerId: partner.id } }), new Date())
      : null;
    const row = contract ? gridPrice(contract.grid as unknown as GridRow[], fromZones, toZones, req.category) : null;
    let priceCents: number, baseDriverCents: number, flatRateId: string | null = null, rate: number;
    if (row) {
      // Trajet au forfait du contrat : prix client et prix chauffeur négociés séparément.
      priceCents = row.clientCents; baseDriverCents = row.driverCents;
      rate = priceCents > 0 ? (priceCents - baseDriverCents) / priceCents : 0;
    } else {
      // B2C : taux fixe, identique pour toutes les catégories (décision du fondateur, le van compris).
      // B2B hors grille : commission et multiplicateur du contrat, sinon ceux du partenaire.
      rate = channel === "B2C" ? b2cCommissionRate() : Number(contract?.commissionRate ?? partner.commissionRate);
      const config: PricingConfig = {
        ...cfg, partnerMultiplier: Number(contract?.priceMultiplier ?? partner.priceMultiplier), commissionRate: rate,
        categoryCommissionAdjust: channel === "B2C" ? {} : cfg.categoryCommissionAdjust,
      };
      const q = computeQuote(
        { distanceKm, durationMin, category: req.category, pickupAt, luggage: req.luggage, ...matchZones(fromZones, toZones, flat, req.category) },
        config,
        flat,
      );
      rate = commissionRateFor(config, req.category); // taux réellement appliqué (ex. réduction Van en B2B)
      priceCents = cents(q.total); baseDriverCents = priceCents - cents(q.commission); flatRateId = q.flatRateId ?? null;
    }
    // Revenu minimal du chauffeur par course (net de commission) : si le prix client est trop bas, la plateforme complète (commission réduite, voire négative).
    const driverNetCents = Math.max(baseDriverCents, minDriverPayCents());
    const commissionCents = priceCents - driverNetCents;
    const commissionBps = Math.round(rate * 10_000);
    const expiresAt = new Date(Date.now() + QUOTE_TTL_MIN * 60_000);
    const saved = await this.prisma.quote.create({
      data: {
        partnerId: partner.id, request: req as any, category: req.category, pickupAt,
        distanceKm, durationMin, priceCents, commissionCents,
        driverNetCents, flatRateId, expiresAt, channel, contractId: contract?.id ?? null, commissionBps,
      },
    });
    return {
      quoteId: saved.id,
      total: euros(priceCents),
      currency: "EUR",
      distanceKm: Math.round(distanceKm * 10) / 10,
      durationMin: Math.round(durationMin),
      flatRate: Boolean(flatRateId || row),
      category: req.category,
      routing: source,
      expiresAt: expiresAt.toISOString(),
    };
  }
}
