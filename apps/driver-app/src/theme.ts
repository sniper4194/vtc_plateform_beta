/** Identité visuelle HopCab. Le style graphique et le mode clair/sombre sont deux préférences indépendantes. */
export const BRAND = process.env.EXPO_PUBLIC_HOPCAB_TEST === "1" ? "HopCab TEST" : "HopCab";

export type ThemeMode = "light" | "dark";
export type ThemeStyle = "classic" | "menthe" | "signature" | "prestige" | "hopcab";

export const PALETTES: Record<ThemeMode, { sky: string; onSky: string }> = {
  light: { sky: "#96d3ed", onSky: "#19172a" }, // fond bleu ciel + texte encre posé dessus
  dark: { sky: "#0e1a2d", onSky: "#f5eedd" }, // fond bleu nuit + texte crème (contraste 14)
};

// Ancienne palette Classique : base inchangée des thèmes Signature, Prestige et Bleu nuit (seul Classique change).
const legacy = {
  blue: "#1552a0", dblue: "#153e74",
  red: "#b52833", yel: "#f9ae00", org: "#eb941c",
  cream: "#fdf7e8", ink: "#142239", white: "#ffffff", muted: "#505d6c", ok: "#15734a",
  line: "#c8cbd0", frame: "#151827",
  // Bandeau d'accueil (fond foncé dans tous les thèmes) et barre d'onglets.
  homeBar: "#142239", onFrame: "#fdf7e8", accent: "#57e3f2", tabActive: "#bff4fa", tabActiveText: "#067995", tabIdle: "#596671", tabLine: "#d8e0e6",
};

// Classique : charte « Classique » appliquée partout (site, application, tour de contrôle ; choix de l'utilisateur du
// 04/12/2026) : fond beige très clair, cartes blanches, texte encre, bleu nuit, bleu des liens, touche jaune.
const classic = {
  blue: "#1552a0", dblue: "#0b2a4a",
  red: "#b52833", yel: "#f7b30a", org: "#eb941c",
  cream: "#ffffff", ink: "#13263b", white: "#ffffff", muted: "#536579", ok: "#197a53",
  line: "#d6dde3", frame: "#0b2a4a",
  // Bandeau d'accueil (fond foncé dans tous les thèmes) et barre d'onglets.
  homeBar: "#0b2a4a", onFrame: "#ffffff", accent: "#f7b30a", tabActive: "#e9edf0", tabActiveText: "#1552a0", tabIdle: "#536579", tabLine: "#d6dde3",
};

// Menthe : couleurs du deuxième logo HopCab (vert menthe #82e4b6, bleu marine #13244f, fond #f0fbf5), au choix du chauffeur
// (demande de l'utilisateur du 05/12/2026 : « les deux thèmes partout, à la personne de choisir »). Même mise en page que
// Classique ; le menthe remplace le jaune (texte marine posé dessus, contraste 10:1), liens en menthe foncé (6:1).
const menthe = {
  blue: "#1d6b4c", dblue: "#13244f",
  red: "#b52833", yel: "#82e4b6", org: "#eb941c",
  cream: "#ffffff", ink: "#13244f", white: "#ffffff", muted: "#4a5b78", ok: "#1d7a52",
  line: "#cbe6da", frame: "#13244f",
  homeBar: "#13244f", onFrame: "#ffffff", accent: "#82e4b6", tabActive: "#e1f5ec", tabActiveText: "#1d6b4c", tabIdle: "#4a5b78", tabLine: "#cbe6da",
};

const styles = {
  classic: { colors: classic, light: { sky: "#f4f3ef", onSky: classic.ink }, dark: { sky: "#0b1d33", onSky: "#f4f3ef" } },
  menthe: { colors: menthe, light: { sky: "#f0fbf5", onSky: menthe.ink }, dark: { sky: "#0d1b3a", onSky: "#f0fbf5" } },
  signature: {
    colors: { ...legacy, blue: "#0b2a4a", dblue: "#071d35", red: "#b52216", cream: "#fffaf0", ink: "#0b2a4a", line: "#cfc4af", frame: "#0b2a4a", yel: "#ee2a14", homeBar: "#0b2a4a", onFrame: "#fffaf0" },
    light: { sky: "#f5eedd", onSky: "#0b2a4a" }, dark: { sky: "#0b2a4a", onSky: "#f5eedd" },
  },
  prestige: {
    colors: { ...legacy, blue: "#715019", dblue: "#4b3719", cream: "#fff5d8", ink: "#211a0d", line: "#806431", frame: "#0d0b08", yel: "#f4cd67", homeBar: "#211a0d", onFrame: "#fff5d8" },
    light: { sky: "#392f20", onSky: "#fff5d8" }, dark: { sky: "#0d0b08", onSky: "#fff5d8" },
  },
  // « Bleu nuit » : ancienne charte du site hopcab.fr (04/12/2026, remplacée sur le site par Classique le même jour) : fond ardoise, cartes un peu
  // plus claires, accent jaune. Comme Prestige, les surfaces sont sombres et le texte clair ; boutons jaunes à texte foncé.
  hopcab: {
    colors: { ...legacy, blue: "#f4b301", dblue: "#ffc933", red: "#f87171", yel: "#f4b301", org: "#fb923c", cream: "#1e293b", ink: "#f8fafc", white: "#ffffff", muted: "#cbd5e1", ok: "#4ade80", line: "#475569", frame: "#0a1324", homeBar: "#0f172a",
      onFrame: "#f8fafc", accent: "#f4b301", tabActive: "#f4b30133", tabActiveText: "#f4b301", tabIdle: "#94a3b8", tabLine: "#334155" },
    light: { sky: "#0f172a", onSky: "#f8fafc" }, dark: { sky: "#020617", onSky: "#f8fafc" },
  },
} satisfies Record<ThemeStyle, { colors: typeof legacy; light: typeof PALETTES.light; dark: typeof PALETTES.dark }>;

/**
 * Thème par défaut de l'application chauffeur : Classique, la charte principale du site hopcab.fr (choix de l'utilisateur
 * du 05/12/2026 ; remplace Bleu nuit, choisi le 04/12/2026). Un thème déjà choisi sur le téléphone est gardé.
 */
export const DEFAULT_STYLE: ThemeStyle = "classic";

/** Les écrans lisent la palette active à chaque rendu. */
export const c = { ...styles.classic.colors, ...styles.classic.light };
export let currentStyle: ThemeStyle = DEFAULT_STYLE;

export const font: Record<"display" | "slab" | "cond" | "script", string | undefined> = {
  display: undefined, slab: undefined, cond: undefined, script: undefined,
};

export function applyTheme(mode: ThemeMode, style: ThemeStyle = DEFAULT_STYLE) {
  currentStyle = style;
  const palette = styles[style];
  Object.assign(c, palette.colors, palette[mode]);
  Object.assign(font, {
    display: style === "prestige" ? "serif" : undefined, slab: undefined, cond: undefined, script: undefined,
  });
}
export const parseTheme = (v: unknown): ThemeMode => (v === "dark" ? "dark" : "light");
/**
 * L'interface publique ne propose plus que Classique et Menthe.
 * Les anciens choix enregistrés sont migrés vers Classique sans casser le démarrage de l'application.
 */
export const parseThemeStyle = (v: unknown): ThemeStyle | null => {
  if (v === "menthe") return "menthe";
  if (v === "classic" || v === "original" || v === "nuit" || v === "signature" || v === "prestige" || v === "hopcab") return "classic";
  return null;
};
