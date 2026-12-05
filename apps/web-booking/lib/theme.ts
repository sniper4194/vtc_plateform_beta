/**
 * Styles au choix du visiteur : « Classique » (charte HopCab, par défaut depuis le 04/12/2026), « Menthe » (couleurs du
 * deuxième logo, demande de l'utilisateur du 05/12/2026 : « les deux thèmes partout ») et « Original » (affiche rétro).
 */
export type SiteTheme = "original" | "classique" | "menthe";
export const THEME_KEY = "hopcab-theme";
export const parseSiteTheme = (v: unknown): SiteTheme => (v === "original" || v === "menthe" ? v : "classique");

/** Exécuté avant l'affichage (balise <script> du layout) pour éviter un éclair du mauvais thème. */
export const themeBootScript = `try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});document.documentElement.dataset.theme=t==="original"||t==="menthe"?t:"classique"}catch(e){document.documentElement.dataset.theme="classique"}`;
