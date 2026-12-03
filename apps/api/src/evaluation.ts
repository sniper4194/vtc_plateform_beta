import { effectivePickup, punctuality } from "./metrics";
import { shieldConfig } from "./shield";

/**
 * Évaluation de chaque course terminée (choix de l'utilisateur, nov. 2026) : quelques points mesurés par le serveur, une note
 * de 0 à 100, un niveau. Le chauffeur voit le détail de SES courses et sa note ; il reçoit des félicitations, ou des conseils
 * fermes quand la course est à revoir. La tour voit tout et le classement. La note sert à l'ordre d'appel des sauveteurs
 * (jamais à exclure qui que ce soit) ; aucune sanction automatique. Seuils et libellés : à confirmer (variables EVAL_*).
 */
export type EvalKey = "SEEN" | "EN_ROUTE" | "ON_TIME" | "POS_APPROACH" | "POS_TRIP" | "CLEAN" | "RATING";
export interface EvalItem { key: EvalKey; label: string; points: number; ok: boolean; detail?: string }
export interface EvalFacts {
  status: string;
  pickupAt: Date; flightDelayMin: number;
  assignedAt: Date | null; ackAt: Date | null; enRouteAt: Date | null; arrivedAt: Date | null;
  /** Réclamation (course contestée) ou étape corrigée par la tour (le chauffeur s'était trompé). */
  disputed: boolean; corrected: boolean;
  ratingScore: number | null;
  /** Début de course (« client à bord ») et fin (terminée ou client absent), pour les phases de partage de position. */
  startedAt?: Date | null; finishedAt?: Date | null;
  track?: PositionTrack | null;
}

/** Compteurs de positions reçues par phase (aucune coordonnée gardée). Dates en millisecondes. */
export type PhaseTrack = { first: number; last: number; count: number; maxGapSec: number };
export type PositionTrack = { approach?: PhaseTrack; trip?: PhaseTrack };

/** Ajoute une position reçue à la phase en cours. */
export function addPing(track: PositionTrack | null | undefined, phase: "approach" | "trip", at: number): PositionTrack {
  const t: PositionTrack = { ...(track ?? {}) };
  const p = t[phase];
  t[phase] = p
    ? { first: p.first, last: at, count: p.count + 1, maxGapSec: Math.max(p.maxGapSec, Math.round((at - p.last) / 1000)) }
    : { first: at, last: at, count: 1, maxGapSec: 0 };
  return t;
}

/**
 * Position partagée pendant toute une phase : aucun silence de plus de N minutes, du début à la fin (avant le premier
 * signal, entre deux signaux, après le dernier). Une phase plus courte que N minutes est réussie d'office.
 */
export function phaseShared(start: Date | null, end: Date | null, p: PhaseTrack | undefined, maxMin: number) {
  if (!start || !end) return { ok: true, detail: "non mesurable" };
  const s = start.getTime(), e = end.getTime(), lim = maxMin * 60_000;
  if (e - s <= lim) return { ok: true, detail: "trop court pour compter" };
  if (!p) return { ok: false, detail: "pas de signal" };
  const gap = Math.max(p.first - s, p.maxGapSec * 1000, e - p.last);
  return gap <= lim ? { ok: true, detail: `signal régulier (${p.count})` } : { ok: false, detail: `${Math.round(gap / 60_000)} min sans signal` };
}

const num = (k: string, d: number) => { const v = Number(process.env[k]); return process.env[k] !== undefined && process.env[k] !== "" && Number.isFinite(v) ? v : d; };
export const evalConfig = () => ({
  /** Délai laissé pour confirmer une mission attribuée tard, et pour partir quand elle tombe au dernier moment. */
  ackGraceMin: num("EVAL_ACK_GRACE_MIN", 10),
  enRouteGraceMin: num("EVAL_ENROUTE_GRACE_MIN", 5),
  goodMin: num("EVAL_GOOD_MIN", 90),
  okMin: num("EVAL_OK_MIN", 60),
  ratingOkMin: num("EVAL_RATING_OK_MIN", 4),
  windowDays: num("EVAL_WINDOW_DAYS", 90),
  /** Sauveteurs : ceux à moins de N km sont appelés par note décroissante, avant les plus éloignés. */
  rescueNearKm: num("RESCUE_NEAR_KM", 20),
  /** Silence maximal toléré dans le partage de position (l'application envoie la position toutes les 15 s environ). */
  positionGapMaxMin: num("EVAL_POSITION_GAP_MAX_MIN", 3),
});

export type Grade = "EXCELLENT" | "OK" | "TO_REVIEW";
/** Étoiles CliCab : 3 (au niveau), 2 (presque), 1 (à reprendre). Libellés à confirmer. */
export const STARS: Record<Grade, number> = { EXCELLENT: 3, OK: 2, TO_REVIEW: 1 };
export const GRADE_LABEL: Record<Grade, string> = { EXCELLENT: "★★★", OK: "★★☆", TO_REVIEW: "★☆☆" };

/** Tampons du ticket de course : chaque point appartient à un thème (présentation propre à CliCab). */
/** Libellés actuels (les évaluations enregistrées avant un changement de mots les reprennent à l'affichage). */
export const ITEM_LABEL: Record<EvalKey, string> = {
  SEEN: "Mission lue dans les temps", EN_ROUTE: "Départ annoncé", ON_TIME: "Au rendez-vous à l'heure",
  POS_APPROACH: "Signal GPS en rejoignant le client", POS_TRIP: "Signal GPS client à bord", CLEAN: "Ni correction ni réclamation", RATING: "Avis du voyageur",
};
export type StampKey = "HORAIRE" | "SUIVI" | "CLIENT";
export const STAMP_LABEL: Record<StampKey, string> = { HORAIRE: "Horaire", SUIVI: "Suivi", CLIENT: "Client" };
export const STAMP_OF: Record<EvalKey, StampKey> = { SEEN: "HORAIRE", EN_ROUTE: "HORAIRE", ON_TIME: "HORAIRE", POS_APPROACH: "SUIVI", POS_TRIP: "SUIVI", CLEAN: "CLIENT", RATING: "CLIENT" };
/** Résumé par tampon (points obtenus / possibles), calculé aussi pour les évaluations déjà enregistrées. */
export function stamps(items: { key: string; points: number }[]) {
  return (Object.keys(STAMP_LABEL) as StampKey[]).map((k) => {
    const its = items.filter((i) => STAMP_OF[i.key as EvalKey] === k);
    return { key: k, label: STAMP_LABEL[k], points: its.reduce((s, i) => s + i.points, 0), max: its.length };
  }).filter((x) => x.max > 0);
}

const fmt = (d: Date) => d.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });

export function evaluateRide(f: EvalFacts) {
  const cfg = evalConfig(), sh = shieldConfig();
  const pickup = effectivePickup(f.pickupAt, f.flightDelayMin).getTime();
  const assigned = f.assignedAt?.getTime() ?? 0;
  const items: EvalItem[] = [];

  // 1. Mission vue à temps : avant l'heure de l'alerte de la tour, ou vite après une attribution tardive.
  const ackLimit = Math.max(pickup - sh.ackAlertMin * 60_000, assigned + cfg.ackGraceMin * 60_000);
  const seen = !!f.ackAt && f.ackAt.getTime() <= ackLimit;
  items.push({ key: "SEEN", label: "Mission lue dans les temps", points: seen ? 1 : 0, ok: seen, detail: f.ackAt ? `lue à ${fmt(f.ackAt)}` : "jamais lue" });

  // 2. Parti à temps : « en route » au plus tard N min avant (alerte « pas en route » de la tour).
  const goLimit = Math.max(pickup - sh.enRouteAlertMin * 60_000, assigned + cfg.enRouteGraceMin * 60_000);
  const gone = !!f.enRouteAt && f.enRouteAt.getTime() <= goLimit;
  items.push({ key: "EN_ROUTE", label: "Départ annoncé", points: gone ? 1 : 0, ok: gone, detail: f.enRouteAt ? `annoncé à ${fmt(f.enRouteAt)}` : "jamais annoncé" });

  // 3. Arrivé à l'heure : même tolérance que le tableau de performance (léger retard = demi-point).
  const p = punctuality(f.arrivedAt, new Date(pickup));
  items.push({ key: "ON_TIME", label: "Au rendez-vous à l'heure", points: p === "PERFECT" ? 1 : p === "AVERAGE" ? 0.5 : 0, ok: p === "PERFECT", detail: f.arrivedAt ? `${fmt(f.arrivedAt)} pour ${fmt(new Date(pickup))}${p === "AVERAGE" ? ", léger retard" : ""}` : "arrivée non signalée" });

  // 4. Position partagée (application active, localisation allumée) pendant l'approche, puis pendant le trajet.
  if (f.track !== undefined) {
    const a = phaseShared(f.enRouteAt, f.arrivedAt, f.track?.approach, cfg.positionGapMaxMin);
    items.push({ key: "POS_APPROACH", label: "Signal GPS en rejoignant le client", points: a.ok ? 1 : 0, ok: a.ok, detail: a.detail });
    if (f.status !== "NO_SHOW") {
      const t = phaseShared(f.startedAt ?? null, f.finishedAt ?? null, f.track?.trip, cfg.positionGapMaxMin);
      items.push({ key: "POS_TRIP", label: "Signal GPS client à bord", points: t.ok ? 1 : 0, ok: t.ok, detail: t.detail });
    }
  }

  // 5. Terminée sans problème : ni réclamation, ni étape à corriger par la tour. Un incident déclaré (SOS) ne compte jamais contre lui.
  const clean = !f.disputed && !f.corrected;
  items.push({ key: "CLEAN", label: "Ni correction ni réclamation", points: clean ? 1 : 0, ok: clean, detail: f.disputed ? "réclamation" : f.corrected ? "étape corrigée par la tour" : undefined });

  // 6. Note du voyageur, seulement s'il en a laissé une.
  if (f.ratingScore != null) {
    const ok = f.ratingScore >= cfg.ratingOkMin;
    items.push({ key: "RATING", label: "Avis du voyageur", points: ok ? 1 : f.ratingScore >= 3 ? 0.5 : 0, ok, detail: `${f.ratingScore}/5` });
  }

  const score = Math.round((items.reduce((s, i) => s + i.points, 0) / items.length) * 100);
  const grade: Grade = score >= cfg.goodMin ? "EXCELLENT" : score >= cfg.okMin ? "OK" : "TO_REVIEW";
  return { score, grade, items };
}

export const ADVICE: Record<EvalKey, string> = {
  SEEN: "Ouvrez l'Agenda dès qu'une mission vous est attribuée : c'est ce qui la confirme.",
  EN_ROUTE: "Appuyez sur « En route » au moment où vous partez, au plus tard 15 minutes avant le rendez-vous.",
  ON_TIME: "Prévoyez plus large : le voyageur doit vous trouver sur place à l'heure prévue.",
  POS_APPROACH: "Gardez CliCab ouverte (ou autorisez la localisation « Toujours ») pendant que vous rejoignez le client : la tour et le voyageur vous suivent.",
  POS_TRIP: "Gardez CliCab ouverte (ou autorisez la localisation « Toujours ») jusqu'à la fin de la course.",
  CLEAN: "La tour a dû corriger une étape ou traiter une réclamation : suivez les étapes dans l'ordre, au bon moment.",
  RATING: "Le voyageur n'a pas été satisfait : soignez l'accueil, la conduite et la propreté du véhicule.",
};

/** Message au chauffeur : félicitations, ou conseils (ton ferme quand la course n'a qu'une étoile). */
export function evaluationMessage(ref: number, r: { score: number; grade: Grade; items: EvalItem[] }) {
  const missed = r.items.filter((i) => !i.ok);
  const stars = GRADE_LABEL[r.grade];
  if (r.grade === "EXCELLENT" && !missed.length) {
    return { title: `${stars} R-${ref}`, body: `R-${ref} : trois tampons pleins. Horaire, suivi et client, tout y est. Merci, c'est exactement ce qu'on promet à nos clients.` };
  }
  const lines = missed.map((i) => `• ${STAMP_LABEL[STAMP_OF[i.key]]} : ${ADVICE[i.key]}`);
  if (r.grade === "TO_REVIEW") {
    return { title: `${stars} R-${ref} : à reprendre`, body: [`R-${ref} : une seule étoile (${r.score}/100). On attend mieux de vous.`, ...lines, "", "Votre carnet de route compte pour l'ordre d'appel des sauveteurs. Un imprévu ? Expliquez-le au support."].join("\n") };
  }
  return { title: `${stars} R-${ref}`, body: [`R-${ref} : deux étoiles. Il manque peu de chose :`, ...lines].join("\n") };
}
