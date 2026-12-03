/**
 * HopCab Loop (document 04, phase 2, « Loop à règles simples ») : enchaîner des courses compatibles pour réduire les
 * kilomètres à vide. Fonctions pures, testables sans base de données.
 *
 * Une course suivante est compatible si le chauffeur peut y être à l'heure : fin de la précédente (retard de vol compris)
 * + approche estimée (distance à vol d'oiseau × détour, à vitesse moyenne) + marge ≤ heure de prise en charge, sans attendre
 * plus que LOOP_MAX_WAIT_MIN et sans approche de plus de LOOP_MAX_APPROACH_KM. Parmi les compatibles, la moins coûteuse en
 * kilomètres à vide (l'attente compte un peu). Le chauffeur reste libre de tout refuser (document 04, SECURITY.md § 15).
 * Estimations, pas un calcul d'itinéraire : seuils proposés par Claude, à confirmer.
 */
import { haversineKm } from "./zones";

const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
export function loopConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    maxApproachKm: Math.max(0, num(env.LOOP_MAX_APPROACH_KM, 15)),
    maxWaitMin: Math.max(0, num(env.LOOP_MAX_WAIT_MIN, 90)),
    marginMin: Math.max(0, num(env.LOOP_MARGIN_MIN, 15)),
    speedKmh: Math.max(5, num(env.LOOP_SPEED_KMH, 30)),
    maxLegs: Math.max(0, Math.min(10, num(env.LOOP_MAX_LEGS, 5))), // 0 : Loop désactivé
    // Écart minimal entre deux missions exigé par le dispatch (DISPATCH.bufferMin) : le contrôleur passe la valeur du dispatch.
    minGapMin: 30,
  };
}
/** Détour moyen route / vol d'oiseau (même ordre de grandeur que l'estimation des devis sans routage). */
const DETOUR = 1.3;

export interface LoopPoint { lat: number; lng: number; at: number } // position libre à l'instant `at` (ms)
export interface LoopRide { id: string; startAt: number; durationMin: number; pickupLat: number; pickupLng: number; dropoffLat: number; dropoffLng: number; distanceKm: number; netCents: number }
export interface LoopLeg { rideId: string; startAt: number; approachKm: number; waitMin: number; loadedKm: number; netCents: number }

export function approach(from: LoopPoint, r: LoopRide, cfg = loopConfig()) {
  const km = haversineKm(from, { lat: r.pickupLat, lng: r.pickupLng }) * DETOUR;
  const travelMin = (km / cfg.speedKmh) * 60;
  const readyAt = from.at + (travelMin + cfg.marginMin) * 60_000;
  return { km: Math.round(km * 10) / 10, waitMin: Math.round((r.startAt - readyAt) / 60_000) };
}

/**
 * Chaîne gloutonne à partir d'un point libre (fin de mission, ou position actuelle : fromPosition) : à chaque étape, la course compatible la moins coûteuse en kilomètres à vide
 * (attente comptée à raison de 1 km pour 10 min). S'arrête à `until` (fin de journée déclarée) si elle est fournie.
 */
export function buildChain(anchor: LoopPoint, rides: LoopRide[], opts: { until?: number; fromPosition?: boolean } = {}, cfg = loopConfig()): LoopLeg[] {
  const legs: LoopLeg[] = [];
  const left = [...rides];
  let at = anchor;
  while (legs.length < cfg.maxLegs) {
    let best: { r: LoopRide; km: number; waitMin: number; score: number } | null = null;
    for (const r of left) {
      const a = approach(at, r, cfg);
      // Attendre avant sa toute première course (depuis sa position) n'est pas du temps perdu entre deux missions.
      const waitLimited = legs.length > 0 || !opts.fromPosition;
      if (a.waitMin < 0 || (waitLimited && a.waitMin > cfg.maxWaitMin) || a.km > cfg.maxApproachKm) continue;
      // Après une mission, même écart minimal que le dispatch (sinon l'attribution refuserait l'enchaînement).
      if (legs.length > 0 || !opts.fromPosition) { if (r.startAt - at.at < cfg.minGapMin * 60_000) continue; }
      const end = r.startAt + r.durationMin * 60_000;
      if (opts.until && end > opts.until) continue;
      const score = a.km + (waitLimited ? a.waitMin / 10 : 0);
      if (!best || score < best.score) best = { r, km: a.km, waitMin: a.waitMin, score };
    }
    if (!best) break;
    legs.push({ rideId: best.r.id, startAt: best.r.startAt, approachKm: best.km, waitMin: best.waitMin, loadedKm: Math.round(best.r.distanceKm * 10) / 10, netCents: best.r.netCents });
    left.splice(left.indexOf(best.r), 1);
    at = { lat: best.r.dropoffLat, lng: best.r.dropoffLng, at: best.r.startAt + best.r.durationMin * 60_000 };
  }
  return legs;
}

/** Bilan d'une chaîne : gain, km avec passager, km à vide (approches), taux de km à vide (KPI du document 04). */
export function chainTotals(legs: LoopLeg[]) {
  const netCents = legs.reduce((s, l) => s + l.netCents, 0);
  const emptyKm = Math.round(legs.reduce((s, l) => s + l.approachKm, 0) * 10) / 10;
  const loadedKm = Math.round(legs.reduce((s, l) => s + l.loadedKm, 0) * 10) / 10;
  const emptyRate = emptyKm + loadedKm > 0 ? Math.round((emptyKm / (emptyKm + loadedKm)) * 100) : 0;
  return { legs: legs.length, netCents, emptyKm, loadedKm, emptyRatePercent: emptyRate };
}
