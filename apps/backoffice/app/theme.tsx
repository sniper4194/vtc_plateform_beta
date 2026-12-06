"use client";
import { useEffect, useState } from "react";

/**
 * Deux apparences publiques, avec une structure identique :
 * Classique reprend l'identité principale HopCab et Menthe ne change que la palette.
 * « Original » reste uniquement dans le type pour migrer les anciennes préférences enregistrées.
 */
export type SiteTheme = "original" | "classique" | "menthe";
const THEME_KEY = "hopcab-theme";

export const parseSiteTheme = (v: unknown, fallback: SiteTheme = "classique"): SiteTheme => {
  if (v === "menthe") return "menthe";
  if (v === "classique" || v === "original") return "classique";
  return fallback === "menthe" ? "menthe" : "classique";
};

/** Menthe reprend toutes les règles Classique et ne change que les couleurs. */
export const themeAttrs = (theme: SiteTheme) =>
  theme === "menthe"
    ? { "data-theme": "classique", "data-palette": "menthe" }
    : { "data-theme": "classique" };

export function useSiteTheme(fallback: SiteTheme = "classique"): [SiteTheme, (next: SiteTheme) => void] {
  const safeFallback = parseSiteTheme(fallback);
  const [theme, setTheme] = useState<SiteTheme>(safeFallback);

  useEffect(() => {
    try {
      setTheme(parseSiteTheme(localStorage.getItem(THEME_KEY) ?? localStorage.getItem("clicab-theme"), safeFallback));
    } catch {
      // Stockage bloqué : le thème par défaut reste actif.
    }
  }, [safeFallback]);

  const change = (next: SiteTheme) => {
    const safeTheme = parseSiteTheme(next);
    setTheme(safeTheme);
    try {
      localStorage.setItem(THEME_KEY, safeTheme);
    } catch {
      // Le choix reste valable pendant la session.
    }
  };

  return [theme, change];
}

export function ThemePicker({ theme, onTheme, label }: { theme: SiteTheme; onTheme: (theme: SiteTheme) => void; label: string }) {
  return (
    <label className="regulator-theme-picker">
      <span>Apparence</span>
      <select aria-label={label} value={parseSiteTheme(theme)} onChange={(event) => onTheme(parseSiteTheme(event.target.value))}>
        <option value="classique">Classique</option>
        <option value="menthe">Menthe</option>
      </select>
    </label>
  );
}
