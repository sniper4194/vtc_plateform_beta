import { describe, expect, it } from "vitest";
import { checkBid, tripPrices, tripPricingConfig, tripRuleApplies } from "./trip-pricing";

const cfg = tripPricingConfig({});

describe("règle de prix chauffeur HopCab Trip (décision du 04/12/2026)", () => {
  it("reprend l'exemple de la maquette : 61,30 € TTC", () => {
    expect(tripPrices(6130, cfg)).toEqual({ htCents: 5573, startCents: 3340, capCents: 4179 });
  });

  it("arrondit le prix de départ aux 10 centimes inférieurs", () => {
    expect(tripPrices(4870, cfg).startCents).toBe(2650);
    expect(tripPrices(2260, cfg).startCents).toBe(1230);
  });

  it("le plafond laisse toujours au moins 25 % du HT à HopCab", () => {
    for (let p = 1000; p < 30000; p += 37) {
      const { htCents, capCents } = tripPrices(p, cfg);
      expect(htCents - capCents).toBeGreaterThanOrEqual(htCents * 0.25 - 1e-9);
      expect(htCents - (capCents + 1)).toBeLessThan(htCents * 0.25);
    }
  });

  it("vérifie automatiquement une proposition", () => {
    const pr = tripPrices(6130, cfg);
    expect(checkBid(3340, pr)).toEqual({ kind: "too_low" });
    expect(checkBid(4179, pr)).toEqual({ kind: "accepted" });
    expect(checkBid(4180, pr)).toEqual({ kind: "too_high" });
  });

  it("ne descend jamais sous le revenu minimal (9 €) tant que le plafond le permet", () => {
    expect(tripPrices(1500, cfg).startCents).toBe(900);
    const tiny = tripPrices(1000, cfg);
    expect(tiny.startCents).toBe(tiny.capCents);
  });

  it("réglable, et seulement pour les courses Trip", () => {
    const c = tripPricingConfig({ TRIP_MIN_MARGIN_PERCENT: "30", TRIP_START_PERCENT_HT: "50", TRIP_MAX_BIDS: "2", TRIP_VAT_PERCENT: "20" });
    expect(c).toMatchObject({ minMarginPercent: 30, startPercent: 50, maxBids: 2, vatPercent: 20 });
    expect(tripRuleApplies({ trip: true }, cfg)).toBe(true);
    expect(tripRuleApplies({ trip: false }, cfg)).toBe(false);
    expect(tripRuleApplies({ trip: true }, tripPricingConfig({ TRIP_BIDDING_ENABLED: "0" }))).toBe(false);
  });
});
