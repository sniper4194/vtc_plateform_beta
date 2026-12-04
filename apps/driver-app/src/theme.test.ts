import { describe, expect, it } from "vitest";
import { applyTheme, c, font, parseTheme, parseThemeStyle } from "./theme";

describe("thème clair / sombre", () => {
  it("n'accepte que « dark » comme valeur sombre", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme(null)).toBe("light");
    expect(parseTheme("bleu")).toBe("light");
  });
  it("applyTheme change le fond et le texte, mais pas les couleurs de marque", () => {
    const { yel, red, cream, ink } = c;
    applyTheme("dark");
    expect(c.sky).toBe("#151827");
    expect(c.onSky).toBe(cream);
    expect({ yel: c.yel, red: c.red, cream: c.cream, ink: c.ink }).toEqual({ yel, red, cream, ink });
    applyTheme("light");
    expect(c.sky).toBe("#f1ede5");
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
    const original = { ...c };
    try {
      applyTheme("light", "classic");
      expect(c.cream).toBe("#fdf7e8");
      expect(font.slab).toBeUndefined();
      applyTheme("dark", "classic");
      expect(c.sky).toBe("#151827");
      expect(c.cream).toBe("#fdf7e8");
      applyTheme("light", "classic");
      expect(c).toEqual(original);
      expect(font.slab).toBeUndefined();
    } finally {
      applyTheme("light", "classic");
    }
  });
});

it.each(["signature", "prestige", "hopcab"] as const)("restaure le style %s dans les deux modes", style => {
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
