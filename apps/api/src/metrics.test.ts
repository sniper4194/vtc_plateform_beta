import { describe, expect, it } from "vitest";
import { csvCell, daysBetween, dayKeyTz, deltaPct, effectivePickup, noShowAllowedAt, pct, punctuality } from "./metrics";

const t = (s: string) => new Date(s);

describe("ponctualité", () => {
  const pickup = t("2026-11-21T10:00:00Z");
  it("à l'heure ou en avance : parfaite", () => {
    expect(punctuality(t("2026-11-21T09:50:00Z"), pickup)).toBe("PERFECT");
    expect(punctuality(t("2026-11-21T10:00:00Z"), pickup)).toBe("PERFECT");
  });
  it("jusqu'à 15 min de retard : moyenne ; au-delà : mauvaise", () => {
    expect(punctuality(t("2026-11-21T10:15:00Z"), pickup)).toBe("AVERAGE");
    expect(punctuality(t("2026-11-21T10:16:00Z"), pickup)).toBe("POOR");
  });
  it("jamais arrivé : mauvaise", () => expect(punctuality(null, pickup)).toBe("POOR"));
  it("un vol retardé repousse l'heure de référence", () => {
    const eff = effectivePickup(pickup, 62);
    expect(eff.toISOString()).toBe("2026-11-21T11:02:00.000Z");
    expect(punctuality(t("2026-11-21T10:50:00Z"), eff)).toBe("PERFECT"); // arrivé avant le vol, pas de pénalité
    expect(punctuality(t("2026-11-21T10:50:00Z"), pickup)).toBe("POOR"); // sans la prise en compte du retard
  });
});

describe("statistiques", () => {
  it("pourcentages et variations", () => {
    expect(pct(9, 10)).toBe(90);
    expect(pct(1, 3)).toBe(33.3);
    expect(pct(0, 0)).toBeNull();
    expect(deltaPct(397, 478)).toBe(-16.9);
    expect(deltaPct(10, 0)).toBeNull();
  });
  it("jours au fuseau de Paris (23h30 UTC = lendemain à Paris)", () => {
    expect(dayKeyTz(t("2026-11-20T23:30:00Z"))).toBe("2026-11-21");
  });
  it("liste de jours continue", () => {
    const d = daysBetween(t("2026-11-14T23:00:00Z"), t("2026-11-21T23:00:00Z"));
    expect(d[0]).toBe("2026-11-15");
    expect(d[d.length - 1]).toBe("2026-11-21");
    expect(d).toHaveLength(7);
  });
});

describe("CSV", () => {
  it("échappe et neutralise les formules", () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell(null)).toBe("");
    expect(csvCell(12.5)).toBe("12.5");
  });
});

describe("client absent : heure à partir de laquelle il est déclarable", () => {
  const pickupAt = t("2026-12-05T10:00:00Z");
  const arrivedAt = t("2026-12-05T09:50:00Z");
  it("sans vol : 15 min après l'heure de prise en charge (ou l'arrivée du chauffeur si elle est plus tardive)", () => {
    expect(noShowAllowedAt({ pickupAt, flightDelayMin: 0, flightBufferMin: 0, hasFlight: false }, arrivedAt).toISOString()).toBe("2026-12-05T10:15:00.000Z");
    expect(noShowAllowedAt({ pickupAt, flightDelayMin: 0, flightBufferMin: 0, hasFlight: false }, t("2026-12-05T10:20:00Z")).toISOString()).toBe("2026-12-05T10:35:00.000Z");
  });
  it("avec vol : 45 min après l'heure d'atterrissage annoncée (choix de l'utilisateur du 05/12/2026)", () => {
    expect(noShowAllowedAt({ pickupAt, flightDelayMin: 0, flightBufferMin: 0, hasFlight: true }, arrivedAt).toISOString()).toBe("2026-12-05T10:45:00.000Z");
  });
  it("avec vol retardé : l'attente part de l'atterrissage retardé", () => {
    expect(noShowAllowedAt({ pickupAt, flightDelayMin: 30, flightBufferMin: 0, hasFlight: true }, arrivedAt).toISOString()).toBe("2026-12-05T11:15:00.000Z");
  });
  it("avec délai atterrissage → prise en charge : l'atterrissage prévu est pickupAt − délai, jamais avant la règle de base", () => {
    // atterrissage 09:30, prise en charge 10:00 : 09:30 + 45 = 10:15 (= 10:00 + 15)
    expect(noShowAllowedAt({ pickupAt, flightDelayMin: 0, flightBufferMin: 30, hasFlight: true }, arrivedAt).toISOString()).toBe("2026-12-05T10:15:00.000Z");
    // atterrissage 08:30, prise en charge 10:00 : la règle de base (10:15) l'emporte
    expect(noShowAllowedAt({ pickupAt, flightDelayMin: 0, flightBufferMin: 90, hasFlight: true }, arrivedAt).toISOString()).toBe("2026-12-05T10:15:00.000Z");
  });
  it("chauffeur arrivé en retard : au moins 15 min d'attente sur place", () => {
    expect(noShowAllowedAt({ pickupAt, flightDelayMin: 0, flightBufferMin: 0, hasFlight: true }, t("2026-12-05T10:40:00Z")).toISOString()).toBe("2026-12-05T10:55:00.000Z");
  });
  it("les durées se règlent (NO_SHOW_WAIT_MIN, NO_SHOW_FLIGHT_WAIT_MIN)", () => {
    process.env.NO_SHOW_FLIGHT_WAIT_MIN = "60";
    try {
      expect(noShowAllowedAt({ pickupAt, flightDelayMin: 0, flightBufferMin: 0, hasFlight: true }, arrivedAt).toISOString()).toBe("2026-12-05T11:00:00.000Z");
    } finally { delete process.env.NO_SHOW_FLIGHT_WAIT_MIN; }
  });
});
