// Écran d'ouverture « La course » : calculs sans affichage, partagés avec le site (apps/site/splash.js, style.css).
// Mêmes couleurs que le site (charte Classique : bleu nuit, jaune), mêmes temps que le site (rythme ralenti, avion jaune).

export const SPLASH_COLORS = { bg: "#0b2a4a", primary: "#f7b30a", ink: "#ffffff", muted: "#b6c8d8", road: "#46607d" } as const;

// Temps en millisecondes depuis l'ouverture. Rythme ralenti à la demande de l'utilisateur (04/12/2026 : « trop rapide »),
// identique au site (apps/site/style.css, splash.js).
export const SPLASH_TIMING = {
  roadStart: 200, roadEnd: 1000,
  driveStart: 400, driveEnd: 2200,
  morphStart: 2200, morphEnd: 2700,
  lettersStart: 2400, stagger: 100, letterDuration: 500,
  breathStart: 3300, breathEnd: 3800,
  nominal: 3800, min: 1200, max: 6000, out: 800,
} as const;

// Avion jaune (assets/splash-avion.svg, rendu en PNG) : taille affichée.
export const PLANE = { width: 56, height: 28 } as const;

// Scène de 300 × 230 : route de (-10, 200) au centre du logo (150, 60).
export const STAGE = { width: 300, height: 230 } as const;
export const SYMBOL = { left: 114, top: 20, width: 72, height: 80 } as const;
export const SYMBOL_CENTER = { x: SYMBOL.left + SYMBOL.width / 2, y: SYMBOL.top + SYMBOL.height / 2 } as const;
export const WORD = { left: 76, top: 118, width: 148, height: 40 } as const;
const ROAD: [number, number][] = [[-10, 200], [70, 205], [110, 120], [150, 60]];

export type RoadPoint = { x: number; y: number; angle: number };

/** Points de la route (courbe de Bézier cubique) avec l'angle de la tangente en degrés. */
export function roadPoints(n = 24): RoadPoint[] {
  const [p0, p1, p2, p3] = ROAD;
  const pts: RoadPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const x = u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0];
    const y = u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1];
    const dx = 3 * u * u * (p1[0] - p0[0]) + 6 * u * t * (p2[0] - p1[0]) + 3 * t * t * (p3[0] - p2[0]);
    const dy = 3 * u * u * (p1[1] - p0[1]) + 6 * u * t * (p2[1] - p1[1]) + 3 * t * t * (p3[1] - p2[1]);
    pts.push({ x, y, angle: (Math.atan2(dy, dx) * 180) / Math.PI });
  }
  return pts;
}

/** Découpe du logo « hopcab » (image de 444 px ramenée à 148 px) en 6 lettres : position et largeur. */
export const LETTER_CUTS = [0, 76, 149, 230, 297, 373, 444].map((x) => x / 3);
export function letters(): { x: number; width: number }[] {
  return LETTER_CUTS.slice(0, -1).map((x, i) => ({ x, width: LETTER_CUTS[i + 1] - x }));
}

/** Moment où la sortie commence : animation jouée et application prête, jamais avant le minimum ni après le maximum. */
export function exitStart(readyAtMs: number | null): number {
  const t = SPLASH_TIMING;
  const latest = t.max - t.out;
  if (readyAtMs === null) return latest;
  return Math.min(latest, Math.max(t.nominal, t.min, readyAtMs));
}

/** Rayon nécessaire pour que le cercle qui s'ouvre au centre du logo couvre tout l'écran. */
export function revealRadius(width: number, height: number, cx: number, cy: number): number {
  return Math.ceil(Math.max(
    Math.hypot(cx, cy), Math.hypot(width - cx, cy), Math.hypot(cx, height - cy), Math.hypot(width - cx, height - cy),
  ));
}
