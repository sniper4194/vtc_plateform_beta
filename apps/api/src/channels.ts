import { z } from "zod";

/**
 * Canaux de vente (documents 02 et 03 du porteur de projet, novembre 2026) :
 *  - B2C : commission fixe (B2C_COMMISSION_PERCENT, 20 % par décision du fondateur), même taux pour toutes les catégories,
 *    sans échelle de prix chauffeur (sinon la commission réelle dépasserait le taux annoncé) ;
 *  - B2B : prix client et prix chauffeur fixés par contrat (PartnerContract), versionné et daté.
 * La base HT/TTC et la qualification comptable restent à valider (documents 02 et 03) : les montants sont ceux de la plateforme,
 * sans traitement de TVA.
 */
export type Channel = "B2C" | "B2B";
export const CHANNELS = ["B2C", "B2B"] as const;

const envNumber = (name: string, fallback: number, min = 0, max = Number.POSITIVE_INFINITY) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const v = Number(raw);
  return Number.isFinite(v) && v >= min && v <= max ? v : fallback;
};

/** Taux de commission B2C (fraction). Décision du fondateur : 20 %. */
export const b2cCommissionRate = () => envNumber("B2C_COMMISSION_PERCENT", 20, 0, 90) / 100;

/** Coûts variables directs par course (centimes) : 0 tant que le porteur de projet n'a pas de chiffre réel (choix de l'utilisateur). */
export const variableCostCents = (channel: Channel) =>
  Math.round(envNumber(channel === "B2C" ? "VARIABLE_COST_B2C_CENTS" : "VARIABLE_COST_B2B_CENTS", 0, 0, 100_000));
export const variableCostsConfigured = () => variableCostCents("B2C") > 0 || variableCostCents("B2B") > 0;

/** Contribution d'une course = prix client − rémunération chauffeur − coûts variables directs (formule du document 02). */
export function contributionCents(r: { channel: Channel; priceCents: number; driverNetCents: number }) {
  return r.priceCents - r.driverNetCents - variableCostCents(r.channel);
}

/** Ligne de grille d'un contrat B2B : un trajet au forfait, prix client et prix chauffeur distincts. */
export const GridRowSchema = z.object({
  fromZone: z.string().trim().min(1).max(30).transform((s) => s.toUpperCase()),
  toZone: z.string().trim().min(1).max(30).transform((s) => s.toUpperCase()),
  category: z.enum(["BERLINE", "BUSINESS", "VAN", "GREEN", "PRESTIGE"]),
  clientCents: z.number().int().min(100).max(10_000_00),
  driverCents: z.number().int().min(0).max(10_000_00),
  bidirectional: z.boolean().default(true),
}).strict();
export type GridRow = z.infer<typeof GridRowSchema>;

export const ContractSchema = z.object({
  validFrom: z.string().datetime(),
  commissionPercent: z.number().min(0).max(90).nullable().optional(),
  priceMultiplier: z.number().min(0.5).max(3).nullable().optional(),
  grid: z.array(GridRowSchema).max(500).default([]),
  notes: z.string().trim().max(1000).optional(),
}).strict();

/**
 * Cherche le trajet dans la grille, de la zone la plus précise à la plus large (ex. GARE_NORD puis PARIS),
 * dans les deux sens si la ligne le permet.
 */
export function gridPrice(grid: GridRow[], from: string[], to: string[], category: string): GridRow | null {
  for (const f of from) for (const t of to) {
    const row = grid.find((g) => g.category === category && ((g.fromZone === f && g.toZone === t) || (g.bidirectional && g.fromZone === t && g.toZone === f)));
    if (row) return row;
  }
  return null;
}

/** Contrat en vigueur à une date : la version la plus récente dont la date d'effet est passée. */
export function activeContract<T extends { validFrom: Date; version: number }>(contracts: T[], at: Date): T | null {
  return contracts.filter((c) => c.validFrom.getTime() <= at.getTime())
    .sort((a, b) => b.validFrom.getTime() - a.validFrom.getTime() || b.version - a.version)[0] ?? null;
}
