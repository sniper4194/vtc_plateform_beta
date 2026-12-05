import { describe, expect, it } from "vitest";
import { parseSiteTheme, themeBootScript } from "./theme";

describe("thème des pages publiques", () => {
  it("prend « Classique » par défaut et accepte « original » et « menthe »", () => {
    expect(parseSiteTheme("classique")).toBe("classique");
    expect(parseSiteTheme("original")).toBe("original");
    expect(parseSiteTheme("menthe")).toBe("menthe");
    expect(parseSiteTheme(null)).toBe("classique");
    expect(parseSiteTheme("sombre")).toBe("classique");
  });
  it("le script de démarrage applique le thème enregistré, ou Classique si le stockage est bloqué", () => {
    const run = (storage: { getItem: (k: string) => string | null }) => {
      const documentElement = { dataset: {} as Record<string, string> };
      new Function("document", "localStorage", themeBootScript)({ documentElement }, storage);
      return documentElement.dataset.theme;
    };
    expect(run({ getItem: () => "classique" })).toBe("classique");
    expect(run({ getItem: () => "original" })).toBe("original");
    expect(run({ getItem: () => "menthe" })).toBe("menthe");
    expect(run({ getItem: () => "autre" })).toBe("classique");
    expect(run({ getItem: () => null })).toBe("classique");
    expect(run({ getItem: () => { throw new Error("bloqué"); } })).toBe("classique");
  });
});
