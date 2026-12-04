import { describe, expect, it } from "vitest";
import { ACCOUNT_TILES, accountBanner, accountRows } from "./accountMenu";

const base = { rescueCalls: 0, liveRideId: null, status: "ACTIVE", fatigueMinutes: 0, fatigueMax: 600 };

describe("onglet Compte en pages", () => {
  it("garde une page pour chaque carte de l'ancien onglet", () => {
    expect(ACCOUNT_TILES.map((t) => t.key).sort()).toEqual(
      ["carnet", "documents", "echeances", "equipements", "gains", "identite", "incident", "objets", "parrainage", "preferences", "reglages", "sauveteurs"]);
    expect(new Set(ACCOUNT_TILES.map((t) => t.key)).size).toBe(ACCOUNT_TILES.length);
  });
  it("range les tuiles en 4 lignes de 3", () => {
    const rows = accountRows();
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.length === 3)).toBe(true);
  });
  it("montre un seul bandeau, le plus urgent d'abord", () => {
    expect(accountBanner(base)).toBeNull();
    expect(accountBanner({ ...base, fatigueMinutes: 500 })?.kind).toBe("tired");
    expect(accountBanner({ ...base, fatigueMinutes: 600 })?.kind).toBe("rest");
    expect(accountBanner({ ...base, fatigueMinutes: 600, status: "PENDING" })?.open).toBe("documents");
    expect(accountBanner({ ...base, status: "PENDING", liveRideId: "r1" })?.open).toBe("mission");
    expect(accountBanner({ ...base, liveRideId: "r1", rescueCalls: 2 })).toMatchObject({ kind: "rescue", open: "sauveteurs" });
    expect(accountBanner({ ...base, fatigueMax: 0, fatigueMinutes: 9999 })).toBeNull();
  });
});
