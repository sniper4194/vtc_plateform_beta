import { describe, expect, it } from "vitest";
import { bidExample, parseEuros, remainingLabel } from "./bid";

describe("proposition de prix (HopCab Trip)", () => {
  it("lit les montants en euros tels qu'un chauffeur les tape", () => {
    expect(parseEuros("38,50")).toBe(3850);
    expect(parseEuros("38.5")).toBe(3850);
    expect(parseEuros(" 41 € ")).toBe(4100);
    expect(parseEuros("41,799")).toBeNull();
    expect(parseEuros("-5")).toBeNull();
    expect(parseEuros("abc")).toBeNull();
    expect(parseEuros("0")).toBeNull();
  });
  it("exemple de la maquette et compteur d'essais", () => {
    expect(bidExample(3340)).toBe("38,50");
    expect(remainingLabel(3, 3)).toBe("3 propositions restantes sur 3");
    expect(remainingLabel(1, 3)).toBe("1 proposition restante sur 3");
    expect(remainingLabel(0, 3)).toContain("accepter le prix affiché");
  });
});
