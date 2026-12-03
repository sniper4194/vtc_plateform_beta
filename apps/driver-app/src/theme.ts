/** Identité visuelle CliCab. Le style graphique et le mode clair/sombre sont deux préférences indépendantes. */
export const BRAND = process.env.EXPO_PUBLIC_CLICAB_TEST === "1" ? "CliCab TEST" : "CliCab";

export type ThemeMode = "light" | "dark";
export type ThemeStyle = "classic" | "signature" | "prestige";

export const PALETTES: Record<ThemeMode, { sky: string; onSky: string }> = {
  light: { sky: "#96d3ed", onSky: "#19172a" }, // fond bleu ciel + texte encre posé dessus
  dark: { sky: "#0e1a2d", onSky: "#f5eedd" }, // fond bleu nuit + texte crème (contraste 14)
};

const classic = {
  blue: "#1552a0", dblue: "#153e74",
  red: "#b52833", yel: "#f9ae00", org: "#eb941c",
  cream: "#fdf7e8", ink: "#142239", white: "#ffffff", muted: "#505d6c", ok: "#15734a",
  line: "#c8cbd0", frame: "#151827",
};

const styles = {
  classic: { colors: classic, light: { sky: "#f1ede5", onSky: classic.ink }, dark: { sky: classic.frame, onSky: classic.cream } },
  signature: {
    colors: { ...classic, blue: "#0b2a4a", dblue: "#071d35", red: "#b52216", cream: "#fffaf0", ink: "#0b2a4a", line: "#cfc4af", frame: "#0b2a4a", yel: "#ee2a14" },
    light: { sky: "#f5eedd", onSky: "#0b2a4a" }, dark: { sky: "#0b2a4a", onSky: "#f5eedd" },
  },
  prestige: {
    colors: { ...classic, blue: "#715019", dblue: "#4b3719", cream: "#fff5d8", ink: "#211a0d", line: "#806431", frame: "#0d0b08", yel: "#f4cd67" },
    light: { sky: "#392f20", onSky: "#fff5d8" }, dark: { sky: "#0d0b08", onSky: "#fff5d8" },
  },
} satisfies Record<ThemeStyle, { colors: typeof classic; light: typeof PALETTES.light; dark: typeof PALETTES.dark }>;

/** Les écrans lisent la palette active à chaque rendu. */
export const c = { ...styles.classic.light, ...classic };
export let currentStyle: ThemeStyle = "classic";

export const font: Record<"display" | "slab" | "cond" | "script", string | undefined> = {
  display: undefined, slab: undefined, cond: undefined, script: undefined,
};

export function applyTheme(mode: ThemeMode, style: ThemeStyle = "classic") {
  currentStyle = style;
  const palette = styles[style];
  Object.assign(c, palette.colors, palette[mode]);
  Object.assign(font, {
    display: style === "prestige" ? "serif" : undefined, slab: undefined, cond: undefined, script: undefined,
  });
}
export const parseTheme = (v: unknown): ThemeMode => (v === "dark" ? "dark" : "light");
export const parseThemeStyle = (v: unknown): ThemeStyle | null =>
  v === "original" ? "classic" : v === "nuit" ? "signature" : typeof v === "string" && Object.prototype.hasOwnProperty.call(styles, v) ? v as ThemeStyle : null;
