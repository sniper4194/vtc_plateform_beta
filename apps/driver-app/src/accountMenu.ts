// Onglet « Compte » découpé en pages (demande de l'utilisateur du 04/12/2026 : « par page, le chauffeur ne scroll plus
// dans la page profil ») : un sommaire de tuiles qui tient sur un écran, chaque tuile ouvre sa propre page.
// Rien n'est retiré : chaque carte de l'ancien onglet a sa page (liste ci-dessous, vérifiée par accountMenu.test.ts).

export type AccountPage =
  | "identite" | "documents" | "equipements" | "gains" | "carnet" | "preferences"
  | "echeances" | "incident" | "objets" | "sauveteurs" | "parrainage" | "reglages";

export type AccountTile = { key: AccountPage; label: string; glyph: string };

/** 12 tuiles, 3 par ligne : 4 lignes qui se partagent la hauteur de l'écran. */
export const ACCOUNT_TILES: AccountTile[] = [
  { key: "identite", label: "Mon identité", glyph: "👤" },
  { key: "documents", label: "Mes documents", glyph: "📄" },
  { key: "equipements", label: "Équipements", glyph: "🧰" },
  { key: "gains", label: "Gains et versements", glyph: "€" },
  { key: "carnet", label: "Carnet de route", glyph: "★" },
  { key: "preferences", label: "Préférences", glyph: "🎯" },
  { key: "echeances", label: "Échéances", glyph: "⏰" },
  { key: "incident", label: "Signaler un incident", glyph: "⚠" },
  { key: "objets", label: "Objets oubliés", glyph: "🧳" },
  { key: "sauveteurs", label: "Sauveteurs", glyph: "🛟" },
  { key: "parrainage", label: "Parrainage", glyph: "🤝" },
  { key: "reglages", label: "Thème et notifications", glyph: "⚙" },
];

export const accountRows = (tiles: AccountTile[] = ACCOUNT_TILES, perRow = 3): AccountTile[][] =>
  Array.from({ length: Math.ceil(tiles.length / perRow) }, (_, i) => tiles.slice(i * perRow, i * perRow + perRow));

export type AccountState = {
  rescueCalls: number;          // appels à l'aide reçus, en attente de réponse
  liveRideId: string | null;    // mission en cours
  status: string | null;        // ACTIVE, PENDING, SUSPENDED…
  fatigueMinutes: number;       // minutes de mission sur 24 h
  fatigueMax: number;           // maximum (0 = garde-fou désactivé)
};

export type AccountBanner = { kind: "rescue" | "mission" | "account" | "rest" | "tired"; text: string; open: AccountPage | "mission" };

/** Un seul bandeau en haut du sommaire, le plus urgent, pour que tout tienne sans défiler. */
export function accountBanner(s: AccountState): AccountBanner | null {
  if (s.rescueCalls > 0) return { kind: "rescue", text: `${s.rescueCalls > 1 ? `${s.rescueCalls} appels` : "Un appel"} à l'aide d'un chauffeur : répondre →`, open: "sauveteurs" };
  if (s.liveRideId) return { kind: "mission", text: "Mission en cours : toucher pour la reprendre →", open: "mission" };
  if (s.status && s.status !== "ACTIVE") return { kind: "account", text: s.status === "SUSPENDED" ? "Compte suspendu : contactez la tour de contrôle" : "Compte en cours de validation : vos documents →", open: "documents" };
  if (s.fatigueMax > 0 && s.fatigueMinutes >= s.fatigueMax) return { kind: "rest", text: "Temps de repos : plus aucune mission proposée →", open: "gains" };
  if (s.fatigueMax > 0 && s.fatigueMinutes >= s.fatigueMax * 0.8) return { kind: "tired", text: "Pensez au repos : limite de mission bientôt atteinte →", open: "gains" };
  return null;
}
