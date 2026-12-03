/** Règles pures de la file d'attente aux aéroports (sans dépendance au dispatch, pour éviter une dépendance circulaire). */
import { zonesOf } from "./zones";

/** Course « immédiate » : sans chauffeur à moins de N minutes du rendez-vous (choix de l'utilisateur : 30 ; 0 = rubrique et alerte désactivées). */
export const immediateWindowMin = () => {
  const v = Number(process.env.IMMEDIATE_WINDOW_MIN ?? 30);
  return Number.isFinite(v) && v >= 0 ? v : 30;
};

const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
export function queueConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    enabled: env.QUEUE_ENABLED !== "0",
    zones: (env.QUEUE_ZONES ?? "CDG,ORLY,BEAUVAIS").split(",").map((z) => z.trim().toUpperCase()).filter(Boolean),
    offerSec: Math.max(15, num(env.QUEUE_OFFER_SEC, 60)),
    staleMin: Math.max(1, num(env.QUEUE_STALE_MIN, 10)), // position plus ancienne : sortie de la file
  };
}
export const ZONE_LABEL: Record<string, string> = { CDG: "Aéroport CDG", ORLY: "Aéroport d'Orly", BEAUVAIS: "Aéroport de Beauvais", GARE_LYON: "Gare de Lyon", GARE_NORD: "Gare du Nord", PARIS: "Paris" };

/** Zone de file d'attente du départ d'une course, si la course passe par la file (départ proche dans le temps). */
export function queueZoneOf(ride: { pickupLat: number; pickupLng: number; pickupAt: Date }, now = new Date(), cfg = queueConfig()): string | null {
  if (!cfg.enabled) return null;
  const win = immediateWindowMin();
  if (!win || ride.pickupAt.getTime() - now.getTime() > win * 60_000) return null;
  return zonesOf({ lat: ride.pickupLat, lng: ride.pickupLng }).find((z) => cfg.zones.includes(z)) ?? null;
}

/** La file a-t-elle encore la main sur cette course ? (course de file sans événement « queue.done »). */
export async function queueHolds(db: any, ride: { id: string; pickupLat: number; pickupLng: number; pickupAt: Date }, now = new Date()) {
  if (!queueZoneOf(ride, now)) return false;
  const done = await db.rideEvent.findFirst({ where: { rideId: ride.id, type: "queue.done" }, select: { id: true } });
  return !done;
}

