/** Identité visuelle CliCab. Le style graphique et le mode clair/sombre sont deux préférences indépendantes. */
export const BRAND = process.env.EXPO_PUBLIC_CLICAB_TEST === "1" ? "CliCab TEST" : "CliCab";

export type ThemeMode = "light" | "dark";
export type ThemeStyle = "original" | "classic" | "nuit" | "prestige" | "aeroport";

export const PALETTES: Record<ThemeMode, { sky: string; onSky: string }> = {
  light: { sky: "#96d3ed", onSky: "#19172a" }, // fond bleu ciel + texte encre posé dessus
  dark: { sky: "#0e1a2d", onSky: "#f5eedd" }, // fond bleu nuit + texte crème (contraste 14)
};

/** Style « Original » : l'affiche rétro (couleurs retouchées en préproduction, validées par l'utilisateur). */
const original = {
  blue: "#1a66c2", dblue: "#0f4a96", // bleu soutenu : boutons, pastilles, accents (texte crème dessus : contraste 4,9)
  red: "#dc2626", yel: "#ffbc00", org: "#f59a0c",
  cream: "#f4efdc", ink: "#19172a", white: "#ffffff", muted: "#5b5f7a", ok: "#0a8f5b",
  line: "#19172a", frame: "#0b2a4a",
};

const classic = {
  blue: "#1552a0", dblue: "#153e74",
  red: "#b52833", yel: "#f9ae00", org: "#eb941c",
  cream: "#fdf7e8", ink: "#142239", white: "#ffffff", muted: "#505d6c", ok: "#15734a",
  line: "#c8cbd0", frame: "#151827",
};

const styles = {
  original: { colors: original, light: PALETTES.light, dark: PALETTES.dark },
  classic: { colors: classic, light: { sky: "#f1ede5", onSky: classic.ink }, dark: { sky: classic.frame, onSky: classic.cream } },
  nuit: {
    colors: { ...classic, blue: "#17598a", dblue: "#123651", cream: "#e1eef7", ink: "#10243a", line: "#496682", frame: "#071321", yel: "#ffbd2e" },
    light: { sky: "#18334d", onSky: "#f4f8fc" }, dark: { sky: "#071321", onSky: "#f4f8fc" },
  },
  prestige: {
    colors: { ...classic, blue: "#715019", dblue: "#4b3719", cream: "#fff5d8", ink: "#211a0d", line: "#806431", frame: "#0d0b08", yel: "#f4cd67" },
    light: { sky: "#392f20", onSky: "#fff5d8" }, dark: { sky: "#0d0b08", onSky: "#fff5d8" },
  },
  aeroport: {
    colors: { ...classic, blue: "#0069a6", dblue: "#003b70", cream: "#eef7ff", ink: "#0b2540", line: "#8babc3", frame: "#003b70", yel: "#ffb900" },
    light: { sky: "#dceeff", onSky: "#0b2540" }, dark: { sky: "#082c4a", onSky: "#eef7ff" },
  },
} satisfies Record<ThemeStyle, { colors: typeof original; light: typeof PALETTES.light; dark: typeof PALETTES.dark }>;

/** Les écrans lisent la palette active à chaque rendu. */
export const c = { ...PALETTES.light, ...original };
export let currentStyle: ThemeStyle = "original";

const originalFonts = {
  display: "RozhaOne_400Regular",
  slab: "AlfaSlabOne_400Regular",
  cond: "Anton_400Regular",
  script: "KaushanScript_400Regular",
};
export const font: Record<keyof typeof originalFonts, string | undefined> = { ...originalFonts };

export function applyTheme(mode: ThemeMode, style: ThemeStyle = "original") {
  currentStyle = style;
  const palette = styles[style];
  Object.assign(c, palette.colors, palette[mode]);
  Object.assign(font, style === "original" ? originalFonts : {
    display: style === "prestige" ? "serif" : undefined, slab: undefined, cond: undefined, script: undefined,
  });
}
export const parseTheme = (v: unknown): ThemeMode => (v === "dark" ? "dark" : "light");
export const parseThemeStyle = (v: unknown): ThemeStyle | null =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(styles, v) ? v as ThemeStyle : null;
