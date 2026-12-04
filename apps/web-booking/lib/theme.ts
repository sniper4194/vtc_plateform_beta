/** Deux styles au choix du visiteur : « Classique » (charte HopCab, par défaut depuis le 04/12/2026) et « Original » (affiche rétro). */
export type SiteTheme = "original" | "classique";
export const THEME_KEY = "hopcab-theme";
export const parseSiteTheme = (v: unknown): SiteTheme => (v === "original" ? "original" : "classique");

/** Exécuté avant l'affichage (balise <script> du layout) pour éviter un éclair du mauvais thème. */
export const themeBootScript = `try{document.documentElement.dataset.theme=localStorage.getItem(${JSON.stringify(THEME_KEY)})==="original"?"original":"classique"}catch(e){document.documentElement.dataset.theme="classique"}`;
