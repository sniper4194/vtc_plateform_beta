import { describe, expect, it } from "vitest";
import { applyTheme, c, DEFAULT_STYLE, font, parseTheme, parseThemeStyle } from "./theme";

describe("thème clair / sombre", () => {
  it("n'accepte que « dark » comme valeur sombre", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme(null)).toBe("light");
    expect(parseTheme("bleu")).toBe("light");
  });
  it("Classique par défaut, la charte du site (choix de l'utilisateur du 05/12/2026), avant tout choix du chauffeur", () => {
    expect(DEFAULT_STYLE).toBe("classic");
    expect({ sky: c.sky, cream: c.cream, yel: c.yel }).toEqual({ sky: "#f4f3ef", cream: "#ffffff", yel: "#f7b30a" });
  });
  it("applyTheme change le fond et le texte, mais pas les couleurs de marque", () => {
    applyTheme("light", "classic");
    const { yel, red, cream, ink } = c;
    applyTheme("dark", "classic");
    expect(c.sky).toBe("#0b1d33");
    expect(c.onSky).toBe("#f4f3ef");
    expect({ yel: c.yel, red: c.red, cream: c.cream, ink: c.ink }).toEqual({ yel, red, cream, ink });
    applyTheme("light", "classic");
    expect(c.sky).toBe("#f4f3ef");
    applyTheme("light", "hopcab");
    expect(c.sky).toBe("#0f172a");
    applyTheme("light", "menthe");
    expect({ sky: c.sky, yel: c.yel, ink: c.ink }).toEqual({ sky: "#f0fbf5", yel: "#82e4b6", ink: "#13244f" });
    applyTheme("light"); // sans style : le thème par défaut, Classique
    expect(c.sky).toBe("#f4f3ef");
  });
});

describe("styles d'affichage", () => {
  it("demande un choix tant qu'aucun style valide n'a été enregistré", () => {
    expect(parseThemeStyle("original")).toBe("classic");
    expect(parseThemeStyle("nuit")).toBe("signature");
    expect(parseThemeStyle("classic")).toBe("classic");
    expect(parseThemeStyle("dark")).toBeNull();
    expect(parseThemeStyle(null)).toBeNull();
  });

  it("restitue la palette et les polices d'origine après un passage au thème Classique", () => {
    applyTheme("light", "classic");
    const original = { ...c };
    try {
      applyTheme("light", "classic");
      expect(c.cream).toBe("#ffffff");
      expect(font.slab).toBeUndefined();
      applyTheme("dark", "classic");
      expect(c.sky).toBe("#0b1d33");
      expect(c.cream).toBe("#ffffff");
      applyTheme("light", "classic");
      expect(c).toEqual(original);
      expect(font.slab).toBeUndefined();
    } finally {
      applyTheme("light", "classic");
    }
  });
});

it.each(["menthe", "signature", "prestige", "hopcab"] as const)("restaure le style %s dans les deux modes", style => {
  try {
    expect(parseThemeStyle(style)).toBe(style);
    applyTheme("light", style);
    const light = c.sky;
    applyTheme("dark", style);
    expect(c.sky).not.toBe(light);
  } finally {
    applyTheme("light", "classic");
  }
});

it("Bleu nuit reprend la charte du site : fond ardoise, cartes plus claires, boutons jaunes", () => {
  try {
    applyTheme("light", "hopcab");
    expect(c.sky).toBe("#0f172a");
    expect(c.cream).toBe("#1e293b");
    expect(c.blue).toBe("#f4b301");
    expect(c.ink).toBe("#f8fafc");
  } finally {
    applyTheme("light", "classic");
  }
});

it("Classique reprend la charte du site : fond beige clair, cartes blanches, bleu nuit et touche jaune", () => {
  applyTheme("light", "classic");
  expect(c.sky).toBe("#f4f3ef");
  expect(c.cream).toBe("#ffffff");
  expect(c.ink).toBe("#13263b");
  expect(c.homeBar).toBe("#0b2a4a");
  expect(c.accent).toBe("#f7b30a");
});

it("le passage à Classique ne change pas les autres thèmes (Signature garde son accent cyan d'origine)", () => {
  try {
    applyTheme("light", "signature");
    expect(c.accent).toBe("#57e3f2");
    expect(c.tabActiveText).toBe("#067995");
  } finally {
    applyTheme("light", "classic");
  }
});
