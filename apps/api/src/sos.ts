import { driverOfferCents, ladderFromEnv } from "./ladder";
import { effectivePickup } from "./metrics";
import { immediateWindowMin } from "./queue-rules";
import { shieldConfig } from "./shield";
import { tripRuleApplies } from "./trip-pricing";

/**
 * Verrou du bouton SOS (choix de l'utilisateur, nov. 2026) : commander un taxi ou un chauffeur d'une autre plateforme n'est
 * possible qu'une fois toutes les solutions HopCab essayées. Le serveur vérifie lui-même ce qu'il peut (historique de la course) ;
 * les appels du dispatcheur et le chauffeur injoignable sont déclarés, tracés au nom de la personne.
 *
 * Course sans chauffeur : offres épuisées + alerte « course immédiate » + SMS de secours + prix chauffeur au plafond (B2B)
 *   + appels déclarés. L'alerte immédiate ne part qu'à IMMEDIATE_WINDOW_MIN (30) minutes du rendez-vous : le SOS s'ouvre donc
 *   au plus tôt vers ce moment-là.
 * Chauffeur attribué qui ne vient pas : alerte « pas en route » (SHIELD_ENROUTE_ALERT_MIN avant) + chauffeur injoignable déclaré.
 * Chauffeur déjà en route ou sur place (panne, accident) : chauffeur injoignable ou en panne déclaré.
 * SOS_GATE=0 retire le verrou (à éviter : réglage de secours si une étape ne peut jamais se faire).
 */
export type StepKey = "EXHAUSTED" | "IMMEDIATE" | "SMS" | "PRICE_MAX" | "CALLS" | "NOT_EN_ROUTE" | "UNREACHABLE";
export interface Step { key: StepKey; label: string; done: boolean; detail?: string; declarable?: boolean }

export interface SosFacts {
  status: string;
  channel: "B2C" | "B2B";
  pickupAt: Date; flightDelayMin: number;
  driverCapCents: number; driverNetCents: number;
  /** HopCab Trip : prix chauffeur fixe (pas d'échelle), le chauffeur peut proposer plus. */
  trip?: boolean | null;
  driverId: string | null;
  /** Événements de la course (les alertes et l'épuisement ne se produisent qu'une fois par course). */
  events: { type: string; payload?: any }[];
}

export function sosSteps(f: SosFacts, now = new Date()): { steps: Step[]; unlocked: boolean; applicable: boolean } {
  const has = (t: string) => f.events.some((e) => e.type === t);
  // « Injoignable » vaut pour le chauffeur actuel seulement (pas pour celui d'avant une réattribution).
  const unreachable = f.events.some((e) => e.type === "sos.driver_unreachable" && e.payload?.driverId === f.driverId);
  const calls = f.events.filter((e) => e.type === "sos.calls_declared").reduce((s, e) => s + (Number(e.payload?.count) || 0), 0);
  const pickup = effectivePickup(f.pickupAt, f.flightDelayMin);
  const steps: Step[] = [];
  if (f.status === "DISPATCHING") {
    steps.push({ key: "EXHAUSTED", label: "Offres envoyées à tous les chauffeurs HopCab possibles, sans preneur", done: has("dispatch.exhausted") });
    const win = immediateWindowMin();
    steps.push(win > 0
      ? { key: "IMMEDIATE", label: "Alerte « course immédiate » : a sonné chez tous les chauffeurs en ligne", done: has("dispatch.immediate"), detail: `part ${win} min avant le rendez-vous` }
      : { key: "IMMEDIATE", label: "Alerte « course immédiate »", done: true, detail: "désactivée par réglage" });
    const sh = shieldConfig();
    steps.push(sh.immediateSmsAfterMin > 0 && sh.smsMax > 0 && win > 0
      ? { key: "SMS", label: `SMS de secours aux ${sh.smsMax} chauffeurs en ligne les plus proches`, done: has("shield.immediate_sms"), detail: `${sh.immediateSmsAfterMin} min après l'alerte` }
      : { key: "SMS", label: "SMS de secours", done: true, detail: "désactivé par réglage" });
    const cap = f.driverCapCents > 0 ? f.driverCapCents : f.driverNetCents;
    const ladder = ladderFromEnv();
    const tripFixed = tripRuleApplies(f);
    steps.push(f.channel === "B2C" || !ladder.enabled || tripFixed
      ? { key: "PRICE_MAX", label: "Prix chauffeur au plafond", done: true, detail: tripFixed ? "HopCab Trip : prix fixe, le chauffeur peut proposer plus" : f.channel === "B2C" ? "B2C : prix fixe, pas d'échelle" : "échelle désactivée" }
      : { key: "PRICE_MAX", label: "Prix proposé au chauffeur arrivé à son plafond", done: driverOfferCents(cap, pickup, now, ladder) >= cap, detail: `plafond atteint ${ladder.rampToMin} min avant` });
    steps.push({ key: "CALLS", label: "Chauffeurs HopCab appelés par le dispatcheur", done: calls > 0, detail: calls > 0 ? `${calls} appel(s) déclaré(s)` : undefined, declarable: true });
  } else if (f.status === "ASSIGNED") {
    const min = shieldConfig().enRouteAlertMin;
    steps.push({ key: "NOT_EN_ROUTE", label: `Alerte « chauffeur pas en route » (${min} min avant le rendez-vous)`, done: now.getTime() >= pickup.getTime() - min * 60_000 });
    steps.push({ key: "UNREACHABLE", label: "Chauffeur injoignable (déclaré par le dispatcheur)", done: unreachable, declarable: true });
  } else if (f.status === "EN_ROUTE" || f.status === "ARRIVED") {
    steps.push({ key: "UNREACHABLE", label: "Chauffeur injoignable ou en panne (déclaré par le dispatcheur)", done: unreachable, declarable: true });
  } else {
    return { steps: [], unlocked: false, applicable: false };
  }
  return { steps, unlocked: process.env.SOS_GATE === "0" || steps.every((s) => s.done), applicable: true };
}
