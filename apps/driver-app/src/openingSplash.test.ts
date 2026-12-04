import { describe, expect, it } from "vitest";
import { exitStart, letters, revealRadius, roadPoints, SPLASH_TIMING, SYMBOL_CENTER } from "./openingSplash";

describe("écran d'ouverture", () => {
  it("la route part de la gauche et finit au centre du logo", () => {
    const pts = roadPoints(24);
    expect(pts).toHaveLength(25);
    expect(pts[0]).toMatchObject({ x: -10, y: 200 });
    expect(pts[24].x).toBeCloseTo(SYMBOL_CENTER.x);
    expect(pts[24].y).toBeCloseTo(SYMBOL_CENTER.y);
    // La pastille monte vers la droite à l'arrivée.
    expect(pts[24].angle).toBeLessThan(0);
  });
  it("découpe les 6 lettres sans trou ni chevauchement", () => {
    const l = letters();
    expect(l).toHaveLength(6);
    expect(l.reduce((s, x) => s + x.width, 0)).toBeCloseTo(148);
    for (let i = 1; i < l.length; i++) expect(l[i].x).toBeCloseTo(l[i - 1].x + l[i - 1].width);
  });
  it("respecte 1,2 s minimum et 3,5 s maximum, sortie comprise", () => {
    expect(exitStart(0)).toBe(SPLASH_TIMING.nominal);
    expect(exitStart(2000)).toBe(2000);
    expect(exitStart(10_000) + SPLASH_TIMING.out).toBe(SPLASH_TIMING.max);
    expect(exitStart(null) + SPLASH_TIMING.out).toBe(SPLASH_TIMING.max);
    expect(exitStart(0)).toBeGreaterThanOrEqual(SPLASH_TIMING.min);
  });
  it("le cercle final couvre tout l'écran", () => {
    expect(revealRadius(400, 800, 200, 300)).toBe(Math.ceil(Math.hypot(200, 500)));
  });
});
