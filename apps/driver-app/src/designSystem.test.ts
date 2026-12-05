import { describe, expect, it } from "vitest";
import { getHopCabTheme, HOPCAB_THEMES, sizing, typography } from "./designSystem";

function luminance(hex: string) {
  const values = hex.match(/[a-f\d]{2}/gi)?.map(value => parseInt(value, 16) / 255) ?? [];
  const [r, g, b] = values.map(value => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("design system HopCab", () => {
  it("ne propose que les deux identités validées", () => {
    expect(Object.keys(HOPCAB_THEMES)).toEqual(["classic", "menthe"]);
  });

  it("utilise Classique par défaut", () => {
    expect(getHopCabTheme().name).toBe("classic");
    expect(getHopCabTheme().colors.background).toBe("#F4F3EF");
  });

  it("conserve exactement la même géométrie entre Classique et Menthe", () => {
    const classic = getHopCabTheme("classic");
    const menthe = getHopCabTheme("menthe");
    expect(menthe.spacing).toBe(classic.spacing);
    expect(menthe.radii).toBe(classic.radii);
    expect(menthe.typography).toBe(classic.typography);
    expect(menthe.sizing).toBe(classic.sizing);
    expect(menthe.motion).toBe(classic.motion);
  });

  it("réserve une cible tactile d'au moins 48 px", () => {
    expect(sizing.touchTarget).toBeGreaterThanOrEqual(48);
  });

  it("garde le texte courant à 16 px et les légendes à 13 px minimum", () => {
    expect(typography.body.fontSize).toBeGreaterThanOrEqual(16);
    expect(typography.caption.fontSize).toBeGreaterThanOrEqual(13);
  });

  it.each(["classic", "menthe"] as const)("%s respecte le contraste AA pour les combinaisons principales", name => {
    const { colors } = getHopCabTheme(name);
    expect(contrast(colors.text, colors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.text, colors.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.onPrimary, colors.primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.onAccent, colors.accent)).toBeGreaterThanOrEqual(4.5);
  });
});
