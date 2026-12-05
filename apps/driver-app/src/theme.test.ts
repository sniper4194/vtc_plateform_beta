import { describe, expect, it } from "vitest";
import { applyTheme, c, DEFAULT_STYLE, font, parseTheme, parseThemeStyle } from "./theme";

describe("thème clair / sombre", () => {
  it("n'accepte que « dark » comme valeur sombre", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme(null)).toBe("light");
    expect(parseTheme("bleu")).toBe("light");
  });

  it("utilise Classique par défaut", () => {
    expect(DEFAULT_STYLE).toBe("classic");
    expect({ sky: c.sky, cream: c.cream, yel: c.yel }).toEqual({
      sky: "#f4f3ef",
      cream: "#ffffff",
      yel: "#f7b30a",
    });
  });

  it.each(["classic", "menthe"] as const)("applique %s dans les deux modes", style => {
    try {
      applyTheme("light", style);
      const light = c.sky;
      applyTheme("dark", style);
      expect(c.sky).not.toBe(light);
    } finally {
      applyTheme("light", "classic");
    }
  });
});

describe("choix d'apparence HopCab", () => {
  it("ne restitue publiquement que Classique et Menthe", () => {
    expect(parseThemeStyle("classic")).toBe("classic");
    expect(parseThemeStyle("menthe")).toBe("menthe");
    expect(parseThemeStyle("dark")).toBeNull();
    expect(parseThemeStyle("inconnu")).toBeNull();
    expect(parseThemeStyle(null)).toBeNull();
  });

  it.each(["original", "nuit", "signature", "prestige", "hopcab"])(
    "migre l'ancien choix %s vers Classique",
    legacy => expect(parseThemeStyle(legacy)).toBe("classic"),
  );

  it("conserve la même typographie système dans Classique et Menthe", () => {
    applyTheme("light", "classic");
    expect(font.display).toBeUndefined();
    expect(font.slab).toBeUndefined();
    applyTheme("light", "menthe");
    expect(font.display).toBeUndefined();
    expect(font.slab).toBeUndefined();
    applyTheme("light", "classic");
  });
});

it("Classique reprend la charte principale du site", () => {
  applyTheme("light", "classic");
  expect(c.sky).toBe("#f4f3ef");
  expect(c.cream).toBe("#ffffff");
  expect(c.ink).toBe("#13263b");
  expect(c.homeBar).toBe("#0b2a4a");
  expect(c.accent).toBe("#f7b30a");
});

it("Menthe conserve la même structure avec sa palette dédiée", () => {
  try {
    applyTheme("light", "menthe");
    expect(c.sky).toBe("#f0fbf5");
    expect(c.cream).toBe("#ffffff");
    expect(c.ink).toBe("#13244f");
    expect(c.homeBar).toBe("#13244f");
    expect(c.accent).toBe("#82e4b6");
  } finally {
    applyTheme("light", "classic");
  }
});
