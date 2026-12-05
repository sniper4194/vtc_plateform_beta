export type HopCabThemeName = "classic" | "menthe";

type SemanticColors = {
  background: string;
  surface: string;
  surfaceSubtle: string;
  text: string;
  textMuted: string;
  primary: string;
  primaryPressed: string;
  onPrimary: string;
  accent: string;
  onAccent: string;
  success: string;
  successSubtle: string;
  danger: string;
  dangerSubtle: string;
  border: string;
  focus: string;
  mapOverlay: string;
};

export type HopCabDesignTokens = {
  name: HopCabThemeName;
  colors: SemanticColors;
  spacing: typeof spacing;
  radii: typeof radii;
  typography: typeof typography;
  sizing: typeof sizing;
  motion: typeof motion;
  shadows: typeof shadows;
};

export const spacing = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
} as const;

export const radii = {
  chip: 999,
  button: 14,
  card: 18,
  sheet: 24,
} as const;

export const sizing = {
  touchTarget: 48,
  icon: 22,
  bottomNavigation: 72,
  contentMaxWidth: 720,
} as const;

export const typography = {
  pageTitle: { fontSize: 32, lineHeight: 38, fontWeight: "700" as const },
  sectionTitle: { fontSize: 20, lineHeight: 26, fontWeight: "700" as const },
  cardTitle: { fontSize: 17, lineHeight: 23, fontWeight: "700" as const },
  price: { fontSize: 30, lineHeight: 36, fontWeight: "800" as const },
  body: { fontSize: 16, lineHeight: 23, fontWeight: "400" as const },
  label: { fontSize: 14, lineHeight: 19, fontWeight: "600" as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: "400" as const },
} as const;

export const motion = {
  quick: 150,
  standard: 220,
  deliberate: 300,
} as const;

export const shadows = {
  card: {
    shadowColor: "#0B2A4A",
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 2,
  },
  floating: {
    shadowColor: "#0B2A4A",
    shadowOpacity: 0.14,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 5,
  },
} as const;

const classicColors: SemanticColors = {
  background: "#F4F3EF",
  surface: "#FFFFFF",
  surfaceSubtle: "#E9EDF0",
  text: "#13263B",
  textMuted: "#536579",
  primary: "#0B2A4A",
  primaryPressed: "#153E6E",
  onPrimary: "#FFFFFF",
  accent: "#F7B30A",
  onAccent: "#13263B",
  success: "#197A53",
  successSubtle: "#E2F1E9",
  danger: "#B52833",
  dangerSubtle: "#FBEAEC",
  border: "#D6DDE3",
  focus: "#1552A0",
  mapOverlay: "rgba(11, 42, 74, 0.92)",
};

const mentheColors: SemanticColors = {
  background: "#F0FBF5",
  surface: "#FFFFFF",
  surfaceSubtle: "#E1F5EC",
  text: "#13244F",
  textMuted: "#4A5B78",
  primary: "#13244F",
  primaryPressed: "#1F3670",
  onPrimary: "#FFFFFF",
  accent: "#82E4B6",
  onAccent: "#13244F",
  success: "#1D7A52",
  successSubtle: "#DCF4E8",
  danger: "#B52833",
  dangerSubtle: "#FBEAEC",
  border: "#CBE6DA",
  focus: "#1D6B4C",
  mapOverlay: "rgba(19, 36, 79, 0.92)",
};

function makeTheme(name: HopCabThemeName, colors: SemanticColors): HopCabDesignTokens {
  return { name, colors, spacing, radii, typography, sizing, motion, shadows };
}

export const HOPCAB_THEMES: Record<HopCabThemeName, HopCabDesignTokens> = {
  classic: makeTheme("classic", classicColors),
  menthe: makeTheme("menthe", mentheColors),
};

export const getHopCabTheme = (name: HopCabThemeName = "classic") => HOPCAB_THEMES[name];
