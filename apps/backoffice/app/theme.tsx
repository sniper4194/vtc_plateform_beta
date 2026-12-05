"use client";
import { useEffect, useState } from "react";

/**
 * Styles au choix de chaque utilisateur : « Original » (affiche rétro), « Classique » (sobre) et « Menthe » (mise en page
 * Classique aux couleurs du deuxième logo ; demande de l'utilisateur du 05/12/2026 : « les deux thèmes partout, à la
 * personne de choisir »). Le défaut dépend de l'espace.
 */
export type SiteTheme = "original" | "classique" | "menthe";
// Même clé pour la tour de contrôle et l'espace société : un seul choix par navigateur.
const THEME_KEY = "hopcab-theme";

export const parseSiteTheme = (v: unknown, fallback: SiteTheme = "original"): SiteTheme =>
  v === "classique" || v === "original" || v === "menthe" ? v : fallback;

/** Attributs de l'élément racine : Menthe reprend toutes les règles Classique et ne change que la palette (regulator-theme.css). */
export const themeAttrs = (theme: SiteTheme) =>
  theme === "menthe" ? { "data-theme": "classique", "data-palette": "menthe" } : { "data-theme": theme };

export function useSiteTheme(fallback: SiteTheme = "original"): [SiteTheme, (next: SiteTheme) => void] {
  const [theme, setTheme] = useState<SiteTheme>(fallback);
  useEffect(() => {
    try { setTheme(parseSiteTheme(localStorage.getItem(THEME_KEY) ?? localStorage.getItem("clicab-theme"), fallback)); } catch { /* stockage bloqué : thème par défaut */ }
  }, [fallback]);
  const change = (next: SiteTheme) => {
    setTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* le choix reste valable pendant la session */ }
  };
  return [theme, change];
}

export function ThemePicker({ theme, onTheme, label }: { theme: SiteTheme; onTheme: (theme: SiteTheme) => void; label: string }) {
  return (
    <label className="regulator-theme-picker">
      <span>Thème</span>
      <select aria-label={label} value={theme} onChange={(event) => onTheme(parseSiteTheme(event.target.value))}>
        <option value="original">Original</option>
        <option value="classique">Classique</option>
        <option value="menthe">Menthe</option>
      </select>
    </label>
  );
}
