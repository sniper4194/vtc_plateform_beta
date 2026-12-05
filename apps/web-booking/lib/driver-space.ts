/**
 * Espace chauffeur web (choix de l'utilisateur du 05/12/2026, option « page web simple ») : le chauffeur choisit ses
 * courses dans l'application OU ici, sur ordinateur. Mêmes adresses de l'API et mêmes règles que l'application
 * (contrôles faits par le serveur) ; la mission elle-même (en route, sur place, photos, position) reste dans l'application.
 */
export const DRIVER_TOKEN_KEY = "hopcab-driver-token";
/** Clé « appareil de confiance » : évite un SMS à chaque connexion, seulement si le chauffeur coche « se souvenir ». */
export const DRIVER_DEVICE_KEY = "hopcab-driver-device";

export const CATEGORY_LABEL: Record<string, string> = {
  BERLINE: "Berline", BUSINESS: "Business", VAN: "Van", GREEN: "Green", PRESTIGE: "Prestige",
};
export const NEED_LABEL: Record<string, string> = {
  CHILD_SEAT: "Siège enfant", BOOSTER: "Rehausseur", WHEELCHAIR: "Fauteuil roulant pliable (coffre)", PET: "Animal", TPMR: "Véhicule adapté TPMR", WOMEN_DRIVER: "HopCab Women : conductrice demandée",
};
export const STATUS_LABEL: Record<string, string> = {
  ASSIGNED: "Attribuée", EN_ROUTE: "En route", ARRIVED: "Sur place", IN_PROGRESS: "En course",
};

export const eur = (cents: number) => (cents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });

/** Proposition en euros (« 38,50 », « 38.5 », « 38 € ») → centimes, ou null. Même règle que l'application. */
export function parseEuros(raw: string): number | null {
  const t = raw.replace(/\s|€/g, "").replace(",", ".");
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 ? cents : null;
}

export const remainingLabel = (remaining: number, max: number) =>
  remaining > 0
    ? `${remaining} proposition${remaining > 1 ? "s" : ""} restante${remaining > 1 ? "s" : ""} sur ${max}`
    : "Plus de proposition possible : vous pouvez encore accepter le prix affiché.";

/** Date et heure de prise en charge, toujours à l'heure de Paris (l'ordinateur peut être réglé autrement). */
export function parisWhen(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => x.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  const time = d.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
  if (day(d) === day(now)) return `Aujourd'hui ${time}`;
  if (day(d) === day(new Date(now.getTime() + 86_400_000))) return `Demain ${time}`;
  return `${d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short" })} ${time}`;
}

export function untilLabel(minutes: number): string {
  if (minutes < 60) return `dans ${Math.max(0, minutes)} min`;
  const h = Math.floor(minutes / 60);
  if (h < 24) return `dans ${h} h ${String(minutes % 60).padStart(2, "0")}`;
  const d = Math.round(h / 24);
  return `dans ${d} jour${d > 1 ? "s" : ""}`;
}

/** Une offre du dispatch encore valable s'accepte par l'offre ; sinon la course se prend dans la liste « À attribuer ». */
export const takePath = (r: { rideId: string; offerId: string | null; secondsLeft: number | null }) =>
  r.offerId && (r.secondsLeft ?? 0) > 0 ? `/driver/offers/${r.offerId}/accept` : `/driver/open-rides/${r.rideId}/take`;

/** Message d'erreur lisible pour une réponse de l'API (validation zod ou message simple). */
export function apiMessage(status: number, j: any, signedIn = true): string {
  // 401 sans session (connexion) = identifiants refusés : on montre le message du serveur.
  if (status === 401 && signedIn) return "Session expirée : reconnectez-vous.";
  if (status === 401) return typeof j?.message === "string" && j.message !== "Unauthorized" ? j.message : "Numéro ou mot de passe incorrect.";
  const first = j?.errors?.fieldErrors ? Object.values(j.errors.fieldErrors as Record<string, string[]>)[0]?.[0] : null;
  return first ?? (typeof j?.message === "string" ? j.message : `Erreur ${status}`);
}
