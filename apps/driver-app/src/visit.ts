/**
 * Mode « Visite » (demande de l'utilisateur, provisoire) : un APK à part qui s'ouvre sans connexion, avec des données
 * fictives, pour parcourir l'application sans s'identifier à chaque fois. Il ne contacte JAMAIS le serveur :
 * les lectures reçoivent les réponses fabriquées ici, les actions sont refusées avec un message clair.
 * Activé seulement à la compilation par EXPO_PUBLIC_VISITE=1 ; l'application normale n'est pas concernée.
 * À retirer quand l'utilisateur le demandera (fichier, drapeau et workflow « APK HopCab VISITE »).
 */
export const VISIT = process.env.EXPO_PUBLIC_VISITE === "1";

export const VISIT_REFUSED = "Mode Visite : rien n'est envoyé. Cette action marche dans la vraie application.";

/** Envois techniques en tâche de fond : ignorés sans message (position, jeton de notification, rapport d'erreur). */
const SILENT = new Set(["/driver/location", "/driver/push-token", "/driver/client-error", "/driver/auth/logout", "/driver/notifications/read"]);
export const visitSilent = (path: string) => SILENT.has(path.split("?")[0]) || path.startsWith("/driver/push");

const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
const VEHICLE = { id: "visite-vehicule", plate: "VI-517-TE", make: "Toyota", model: "Camry", category: "BERLINE", seats: 4 };

type Place = { address: string; lat: number; lng: number };
const P = {
  cdg: { address: "Aéroport CDG Terminal 2E", lat: 49.0035, lng: 2.5703 },
  orly: { address: "Aéroport d'Orly Terminal 4", lat: 48.7262, lng: 2.3652 },
  gdl: { address: "Gare de Lyon, Paris", lat: 48.8443, lng: 2.3744 },
  opera: { address: "12 rue Scribe, Paris (hôtel fictif)", lat: 48.8712, lng: 2.3313 },
  defense: { address: "1 parvis de la Défense, Puteaux", lat: 48.8919, lng: 2.2384 },
  bastille: { address: "3 place de la Bastille, Paris", lat: 48.8532, lng: 2.3692 },
  montparnasse: { address: "Gare Montparnasse, Paris", lat: 48.8412, lng: 2.3209 },
} satisfies Record<string, Place>;

type Seed = { n: number; status: string; at: number; from: Place; to: Place; min: number; km: number; net: number; client: number; passenger: string; partner: string; trip?: boolean; flight?: string; payOnBoard?: number; rideType?: string };

/** Courses fictives, décalées par rapport à l'heure d'ouverture : l'Agenda a toujours des missions à venir. */
function seeds(now: number): Seed[] {
  const day = startOfDay(now);
  return [
    { n: 1, status: "ASSIGNED", at: Math.ceil((now + 3 * H) / (15 * MIN)) * 15 * MIN, from: P.opera, to: P.orly, min: 35, km: 19, net: 4400, client: 5500, passenger: "Sofia Lindqvist", partner: "Hôtel des Lilas (fictif)" },
    { n: 2, status: "ASSIGNED", at: day + DAY + 7.5 * H, from: P.cdg, to: P.defense, min: 45, km: 33, net: 6400, client: 8000, passenger: "Kenji Watanabe", partner: "Voyages Atlas (fictif)", trip: true, flight: "AF1234" },
    { n: 3, status: "ASSIGNED", at: day + DAY + 18 * H, from: P.gdl, to: P.opera, min: 20, km: 5, net: 2400, client: 3000, passenger: "Amara Diallo", partner: "Hôtel des Lilas (fictif)", payOnBoard: 3000, rideType: "COMPTEUR" },
    { n: 4, status: "COMPLETED", at: now - 5 * H, from: P.cdg, to: P.bastille, min: 50, km: 31, net: 4400, client: 5500, passenger: "Lucas Moreau", partner: "Voyages Atlas (fictif)", trip: true },
    { n: 5, status: "COMPLETED", at: now - DAY - 2 * H, from: P.montparnasse, to: P.defense, min: 30, km: 12, net: 2800, client: 3500, passenger: "Elena Popescu", partner: "Hôtel des Lilas (fictif)", rideType: "COMPTEUR" },
    { n: 6, status: "COMPLETED", at: now - 3 * DAY, from: P.opera, to: P.cdg, min: 55, km: 30, net: 4400, client: 5500, passenger: "Noah Bernard", partner: "Hôtel des Lilas (fictif)" },
    { n: 7, status: "COMPLETED", at: now - 9 * DAY, from: P.orly, to: P.gdl, min: 30, km: 16, net: 3600, client: 4500, passenger: "Priya Raman", partner: "Voyages Atlas (fictif)", trip: true },
  ];
}

function startOfDay(t: number) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
const iso = (t: number) => new Date(t).toISOString();
const rideId = (n: number) => `visite-${n}`;
const ref = (n: number) => 200000 + n;

function ride(s: Seed) {
  return {
    rideId: rideId(s.n), ref: ref(s.n), reference: `R-${ref(s.n)}`, status: s.status, category: "BERLINE",
    pickupAt: iso(s.at), effectivePickupAt: iso(s.at), compensationCents: 0, rideType: s.rideType ?? "FORFAIT",
    partner: s.trip ? "HopCab Trip" : s.partner, trip: Boolean(s.trip), range: null, instructions: [],
    pickup: s.from, dropoff: s.to,
    passenger: { name: s.passenger, phone: "+33 6 00 00 00 00", language: "fr" }, signText: s.passenger,
    notes: s.n === 1 ? "Exemple : le client attend à la réception." : null,
    flight: s.flight ? { number: s.flight, status: "SCHEDULED", delayMin: 0, earlyMin: 0, scheduledArrivalAt: iso(s.at - 30 * MIN), estimatedArrivalAt: null, bufferMin: 30 } : null,
    flightNumber: s.flight ?? null,
    durationMin: s.min, needs: [], payOnBoard: s.payOnBoard ? { collectCents: s.payOnBoard, status: null } : null,
    swapOfferedAt: null, swapDeadline: iso(s.at - 2 * DAY), passengers: 1, luggage: 1, netCents: s.net, ecoBonusCents: 0,
    vehicle: { plate: VEHICLE.plate, model: `${VEHICLE.make} ${VEHICLE.model}` },
    arrivedAt: s.status === "COMPLETED" ? iso(s.at - 5 * MIN) : null, noShowAllowedAt: iso(s.at + 15 * MIN),
  };
}

/** Courses du Radar : une immédiate, deux à attribuer. */
function openRides(now: number) {
  // Courses HopCab Trip : prix fixe, le chauffeur peut proposer plus (3 essais) ; en visite, la proposition est refusée (rien n'est envoyé).
  const base = { range: null, instructions: [], needs: [], payOnBoard: null, ecoBonusCents: 0, priceRising: false, returnTrip: null, secondsLeft: 0, offerId: null, intent: null, bid: { max: 3, remaining: 3 } };
  return [
    { ...base, rideId: "visite-radar-1", key: "visite-radar-1", immediate: true, minutesToPickup: 18, pickupAt: iso(now + 18 * MIN), category: "BERLINE", pickup: P.gdl.address, dropoff: P.cdg.address, distanceKm: 32, durationMin: 45, pickupDistanceKm: 2.4, netCents: 4400, netPerHourCents: 5900, partner: "HopCab Trip", trip: true, flightNumber: null },
    { ...base, rideId: "visite-radar-2", key: "visite-radar-2", immediate: false, minutesToPickup: 300, pickupAt: iso(now + 5 * H), category: "BERLINE", pickup: P.orly.address, dropoff: P.opera.address, distanceKm: 18, durationMin: 35, pickupDistanceKm: 14, netCents: 4000, netPerHourCents: 6900, partner: "HopCab Trip", trip: true, flightNumber: "TO4567", intent: { forYou: true, reasons: ["aéroport"] } },
    { ...base, rideId: "visite-radar-3", key: "visite-radar-3", immediate: false, minutesToPickup: 1500, pickupAt: iso(startOfDay(now) + DAY + 9 * H), category: "VAN", pickup: P.defense.address, dropoff: P.cdg.address, distanceKm: 35, durationMin: 50, pickupDistanceKm: 9, netCents: 7200, netPerHourCents: 8600, partner: "HopCab Trip", trip: true, flightNumber: null },
  ];
}

function earnings(now: number, period: string) {
  const span = period === "day" ? DAY : period === "week" ? 7 * DAY : period === "fortnight" ? 14 * DAY : 30 * DAY;
  const from = period === "day" ? startOfDay(now) : startOfDay(now) - span + DAY;
  const done = seeds(now).filter((s) => s.status === "COMPLETED" && s.at >= from && s.at <= now);
  const coming = seeds(now).filter((s) => s.status === "ASSIGNED");
  const sum = (f: (s: Seed) => number) => done.reduce((a, s) => a + f(s), 0);
  const hours = sum((s) => s.min) / 60;
  const days = new Map<string, { day: string; rides: number; cents: number }>();
  for (const s of done) { const d = new Date(s.at).toISOString().slice(0, 10); const x = days.get(d) ?? { day: d, rides: 0, cents: 0 }; x.rides++; x.cents += s.net; days.set(d, x); }
  return {
    period, from: iso(from), to: iso(from + span), showClientPrice: true,
    totals: { rides: done.length, ridesCents: sum((s) => s.net), compensationCents: 0, referralCents: 0, penaltyCents: 0, netCents: sum((s) => s.net), missionHours: Math.round(hours * 100) / 100, netPerMissionHourCents: hours ? Math.round(sum((s) => s.net) / hours) : 0, avgPerRideCents: done.length ? Math.round(sum((s) => s.net) / done.length) : 0 },
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    rides: done.map((s) => ({ rideId: rideId(s.n), ref: ref(s.n), at: iso(s.at), route: `${s.from.address} → ${s.to.address}`, netCents: s.net, clientCents: s.client, commissionCents: s.client - s.net, missionMin: s.min })),
    compensations: [], penalties: [], referrals: [],
    upcomingCents: coming.reduce((a, s) => a + s.net, 0), upcomingRides: coming.length,
  };
}

const STAMPS = (h: number, s: number) => [{ key: "HORAIRE", label: "Horaire", points: h, max: 3 }, { key: "SUIVI", label: "Suivi", points: s, max: 2 }, { key: "CLIENT", label: "Client", points: 1, max: 1 }];
function evaluations(now: number) {
  const done = seeds(now).filter((s) => s.status === "COMPLETED");
  return {
    windowDays: 90, note: 92, rides: done.length,
    last: done.map((s, i) => {
      const gpsOk = i !== 1;
      return {
        rideId: rideId(s.n), ref: ref(s.n), pickupAt: iso(s.at), pickup: s.from.address, dropoff: s.to.address,
        score: gpsOk ? 100 : 83, grade: gpsOk ? "EXCELLENT" : "OK", gradeLabel: gpsOk ? "★★★" : "★★☆", stars: gpsOk ? 3 : 2,
        stamps: STAMPS(3, gpsOk ? 2 : 1),
        items: [
          { ok: true, key: "SEEN", label: "Mission lue dans les temps", points: 1, stamp: "HORAIRE" },
          { ok: true, key: "EN_ROUTE", label: "Départ annoncé", points: 1, stamp: "HORAIRE" },
          { ok: true, key: "ON_TIME", label: "Au rendez-vous à l'heure", points: 1, stamp: "HORAIRE" },
          gpsOk ? { ok: true, key: "POS_APPROACH", label: "Signal GPS en rejoignant le client", points: 1, stamp: "SUIVI" }
            : { ok: false, key: "POS_APPROACH", label: "Signal GPS en rejoignant le client", detail: "pas de signal", points: 0, stamp: "SUIVI", advice: "Gardez HopCab ouverte pendant que vous rejoignez le client : la tour et le voyageur vous suivent." },
          { ok: true, key: "POS_TRIP", label: "Signal GPS client à bord", points: 1, stamp: "SUIVI" },
          { ok: true, key: "CLEAN", label: "Ni correction ni réclamation", points: 1, stamp: "CLIENT" },
        ],
      };
    }),
  };
}

function notifications(now: number) {
  const items = [
    { id: "visite-n1", type: "INFO", title: "Bienvenue dans la visite", body: "Toutes les données de cette version sont fictives. Rien de ce que vous touchez n'est envoyé.", data: null, readAt: null, createdAt: iso(now - 2 * MIN) },
    { id: "visite-n2", type: "RIDE_EVALUATION", title: `★★★ R-${ref(4)}`, body: `R-${ref(4)} : trois tampons pleins. Horaire, suivi et client, tout y est.`, data: { rideId: rideId(4) }, readAt: null, createdAt: iso(now - 4 * H) },
    { id: "visite-n3", type: "RIDE_ASSIGNED", title: `Mission R-${ref(2)}`, body: `Vous avez accepté la mission R-${ref(2)} (exemple).`, data: { rideId: rideId(2) }, readAt: iso(now - DAY), createdAt: iso(now - DAY) },
  ];
  return { unread: items.filter((x) => !x.readAt).length, items };
}

const DOC_TYPES = ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID", "REGISTRATION_CERT"];
function documents(now: number) {
  return DOC_TYPES.map((type, i) => ({
    id: `visite-doc-${i}`, type, status: type === "INSURANCE" ? "PENDING" : "APPROVED", expiresAt: type === "INSURANCE" ? null : iso(now + 400 * DAY),
    createdAt: iso(now - 20 * DAY), vehicleId: type === "REGISTRATION_CERT" || type === "INSURANCE" ? VEHICLE.id : null,
    reviewedAt: type === "INSURANCE" ? null : iso(now - 19 * DAY), rejectReason: null, uploadedBy: null, file: { mime: "image/jpeg", sizeBytes: 240000 },
  }));
}

/** Réponse fictive d'une lecture (GET), ou `undefined` si l'adresse n'est pas connue. */
export function visitGet(path: string, now = Date.now()): unknown {
  const [p, query = ""] = path.split("?");
  const q = new URLSearchParams(query);
  const all = seeds(now);
  const rideMatch = /^\/driver\/rides\/([^/]+)(\/[a-z-]+)?$/.exec(p);
  if (rideMatch) {
    const s = all.find((x) => rideId(x.n) === rideMatch[1]);
    if (!s) return undefined;
    if (rideMatch[2] === "/proofs") return [];
    if (rideMatch[2] === "/justificatif") return { reference: `R-${ref(s.n)}`, complete: true, missing: [], lines: [["Exploitant (VTC)", "Camille Durand (fictif)"], ["Client", s.passenger], ["Prise en charge souhaitée le", new Date(s.at).toLocaleString("fr-FR")], ["Lieu de prise en charge", s.from.address]] };
    return rideMatch[2] ? undefined : ride(s);
  }
  switch (p) {
    case "/driver/auth/session": return { ok: true };
    case "/public/services": return { HOPCAB_TRIP: true };
    case "/driver/me": return {
      id: "visite-chauffeur", firstName: "Camille", lastName: "Durand", status: "ACTIVE", availability: "AVAILABLE", rating: 4.9,
      cardTerminal: true, womanDeclared: false, womanVerified: false,
      vehicles: [{ ...VEHICLE, companyId: null, driverId: "visite-chauffeur", color: "Noir", electric: false, features: [], tpmrVerifiedAt: null, classStatus: "CONFIRMED", classReasons: [], active: true, compliance: { ok: true, problems: [] } }],
      documents: documents(now).map(({ id, type, status, expiresAt }) => ({ id, type, status, expiresAt })),
    };
    case "/driver/home": {
      const coming = all.filter((s) => s.status === "ASSIGNED");
      return { upcomingRides: coming.length, unreadNotifications: notifications(now).unread, liveRideId: null, pendingOffers: 0, potentialCents: coming.reduce((a, s) => a + s.net, 0), fortnightEarningsCents: earnings(now, "fortnight").totals.netCents, fatigue: { minutes24h: 50, maxMinutes: 600 } };
    }
    case "/driver/rides": return all.filter((s) => (q.get("scope") === "history" ? s.status === "COMPLETED" : s.status !== "COMPLETED")).sort((a, b) => (q.get("scope") === "history" ? b.at - a.at : a.at - b.at)).map(ride);
    case "/driver/open-rides": return { windowMin: 30, rides: openRides(now) };
    case "/driver/offers": return [];
    case "/driver/earnings": return earnings(now, q.get("period") ?? "week");
    case "/driver/evaluations": return evaluations(now);
    case "/driver/notifications": return notifications(now);
    case "/driver/documents": return { required: ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"], missing: [], maxKb: 5000, vehicles: [{ id: VEHICLE.id, plate: VEHICLE.plate, make: VEHICLE.make, model: VEHICLE.model }], documents: documents(now) };
    case "/driver/deadlines": return [
      { type: "VTC_CARD", label: "Carte professionnelle VTC", status: "OK", daysLeft: 400, expiresAt: iso(now + 400 * DAY) },
      { type: "DRIVING_LICENSE", label: "Permis de conduire", status: "OK", daysLeft: 400, expiresAt: iso(now + 400 * DAY) },
      { type: "INSURANCE", label: "Assurance", status: "SOON", daysLeft: 20, expiresAt: iso(now + 20 * DAY) },
      { type: "ID", label: "Pièce d'identité", status: "OK", daysLeft: 400, expiresAt: iso(now + 400 * DAY) },
    ];
    case "/driver/identity": return { attachedToCompany: false, companyName: null, businessName: "Camille Durand VTC (fictif)", siret: "000 000 000 00000", revtcNumber: "EVTC000000000", proCardNumber: "000000", missing: [], selfie: { spotCheck: null, enabled: false, referenceStatus: "NONE", verifiedAt: null, validUntil: null, mustVerify: false, validHours: 12 }, photo: null, photoConsent: { given: false, at: null } };
    case "/driver/incidents": return [];
    case "/driver/lost-items": return [];
    case "/driver/swaps": return [];
    case "/driver/referral": return { codes: [], remaining: 3, canCreate: true, reward: null };
    case "/driver/rescue/incoming": return [];
    case "/driver/rescue/rescuers": return [];
    case "/driver/rescue/status": return { eligible: true, listed: false, optIn: false, revoked: false, bonusCents: 1000, incoming: 0, criteria: [
      { key: "active", label: "Compte actif", ok: true, value: "oui", required: "oui" },
      { key: "rating", label: "Note moyenne", ok: true, value: "4.90", required: "≥ 4.8" },
      { key: "reliability", label: "Fiabilité", ok: true, value: "98 %", required: "≥ 90 %" },
      { key: "rides", label: "Missions terminées", ok: true, value: "42", required: "≥ 30" },
    ] };
    case "/driver/intent": return { startTime: "07:00", endTime: "19:00", endZone: "PARIS", kinds: ["AIRPORT"], dailyTargetEuros: 200, zones: [{ code: "CDG", label: "CDG" }, { code: "ORLY", label: "Orly" }, { code: "BEAUVAIS", label: "Beauvais" }, { code: "GARE_LYON", label: "Gare de Lyon" }, { code: "GARE_NORD", label: "Gare du Nord" }, { code: "PARIS", label: "Paris" }], today: { plannedCents: 4400, targetCents: 20000 } };
    case "/driver/loop": return { enabled: true, from: "depuis votre position", legs: [], totals: { legs: 0, netCents: 0, emptyKm: 0, loadedKm: 0, emptyRatePercent: 0 } };
    case "/driver/queue": return { enabled: true, offerSec: 60, here: null, entry: null };
    case "/driver/payments": return { provider: "none", status: null, needsDetails: false, payouts: [] };
    default: return undefined;
  }
}

/** Export CSV fictif des gains. */
export function visitCsv(path: string, now = Date.now()) {
  const e = earnings(now, new URLSearchParams(path.split("?")[1] ?? "").get("period") ?? "week");
  const eur = (c: number) => (c / 100).toFixed(2).replace(".", ",");
  return ["type;date;reference;detail;montant_eur", ...e.rides.map((r) => `COURSE;${r.at.slice(0, 10)};R-${r.ref};"${r.route}";${eur(r.netCents)}`), `TOTAL;;;"Net de la période (données fictives)";${eur(e.totals.netCents)}`].join("\n") + "\n";
}
