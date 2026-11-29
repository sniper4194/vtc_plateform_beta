/**
 * CliCab Trip (choix de l'utilisateur, nov. 2026) : les courses des donneurs d'ordre marqués « Trip » (Booking.com et toute
 * autre plateforme de voyage : Transferz, Mozio, Talixo, Welcome Pickups…) sont
 * réservées aux voitures haut de gamme. Catégories admises : TRIP_CATEGORIES (Berline, Business, Van, Prestige) ; une
 * demande dans une autre catégorie (Green) est surclassée en Berline, au prix Berline. Le chauffeur voit « CliCab Trip »
 * au lieu du nom du donneur d'ordre. Le reste des courses reste ouvert à toutes les voitures.
 */
export const TRIP_LABEL = "CliCab Trip";
export function tripCategories(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.TRIP_CATEGORIES ?? "BERLINE,BUSINESS,VAN,PRESTIGE").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
}
export function tripCategory<T extends string>(requested: T): T | "BERLINE" {
  return tripCategories().includes(requested) ? requested : "BERLINE";
}
/** Nom du donneur d'ordre montré au chauffeur : « CliCab Trip » pour les courses Trip. */
export const partnerLabelForDriver = (ride: { trip?: boolean | null }, name: string | null | undefined) => (ride.trip ? TRIP_LABEL : name ?? null);
