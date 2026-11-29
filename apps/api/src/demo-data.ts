import { Controller, Get, HttpException, Inject, Injectable, Post, Req, UseGuards } from "@nestjs/common";
import type { Partner, PartnerRange } from "@prisma/client";
import { BookingsService } from "./bookings.service";
import { PrismaService } from "./prisma";
import { QuotesService } from "./quotes.service";
import { RecruitmentService } from "./recruitment.service";
import { AdminGuard, type AdminIdentity, AdminOnly, generateApiKey } from "./security";
import { deadlines } from "./support";

/**
 * Données d'essai : remplit le serveur de TEST (ou la démo locale) avec de faux chauffeurs, partenaires, courses,
 * fiches CRM, dossiers SAV… pour que l'utilisateur manipule lui-même toutes les fonctions.
 * Jamais sur le serveur réel : refusé hors APP_ENV=staging, sauf démo locale explicite (DEMO_DATA=1).
 * Numéros britanniques fictifs (+44 7700 900…, réservés aux œuvres de fiction) : aucun SMS ne peut atteindre une vraie personne.
 */
export const demoDataAllowed = (env: NodeJS.ProcessEnv = process.env) => env.APP_ENV === "staging" || env.DEMO_DATA === "1";
const MARK = "(essai)";

const DRIVERS = [
  { firstName: "Claire", lastName: "Dubois", phone: "+447700900101", plate: "ES-101-CD", make: "Toyota", model: "Corolla Hybride", fuel: "HYBRID", women: true, terminal: true, badge: true, pos: [48.8716, 2.3075] },
  { firstName: "Mamadou", lastName: "Diallo", phone: "+447700900102", plate: "ES-102-MD", make: "Renault", model: "Trafic TPMR", category: "VAN", tpmr: true, pos: [48.79, 2.455] },
  { firstName: "Lucas", lastName: "Martin", phone: "+447700900103", plate: "ES-103-LM", make: "Peugeot", model: "508", badge: true, terminal: true, pos: [48.73, 2.37] },
  { firstName: "Sofia", lastName: "Rossi", phone: "+447700900104", plate: "ES-104-SR", make: "Tesla", model: "Model 3", fuel: "ELECTRIC", women: true, pos: [48.9, 2.35] },
  { firstName: "Antoine", lastName: "Lefèvre", phone: "+447700900105", plate: "ES-105-AL", make: "Skoda", model: "Superb", pos: [48.885, 2.34] },
  { firstName: "Kenji", lastName: "Watanabe", phone: "+447700900106", plate: "ES-106-KW", make: "Mercedes", model: "Classe E", category: "BUSINESS", badge: true, pos: [49.0, 2.55] },
] as const;

const PLACES = {
  belvedere: { address: "Hôtel Le Belvédère, 12 rue de Ponthieu, 75008 Paris", lat: 48.8716, lng: 2.3075 },
  cdg: { address: "Aéroport Paris-Charles de Gaulle, Terminal 2E", lat: 49.0046, lng: 2.571 },
  orly: { address: "Aéroport Paris-Orly, Orly 4", lat: 48.7262, lng: 2.3652 },
  lyon: { address: "Gare de Lyon, Paris", lat: 48.8443, lng: 2.3744 },
  creteil: { address: "18 rue des Lilas, 94000 Créteil", lat: 48.79, lng: 2.455 },
  stlouis: { address: "Hôpital Saint-Louis, 1 avenue Claude Vellefaux, 75010 Paris", lat: 48.874, lng: 2.369 },
  rungis: { address: "A86, aire de Rungis (véhicule en panne)", lat: 48.748, lng: 2.348 },
  montreuil: { address: "27 rue de Paris, 93100 Montreuil", lat: 48.8611, lng: 2.4437 },
  stdenis: { address: "Basilique de Saint-Denis, 93200 Saint-Denis", lat: 48.9356, lng: 2.3596 },
  louvre: { address: "Musée du Louvre, 75001 Paris", lat: 48.8606, lng: 2.3376 },
};
const PASSENGERS = [
  { firstName: "Emma", lastName: "Schneider", phone: "+447700900201", language: "en" as const },
  { firstName: "Hugo", lastName: "Fernandes", phone: "+447700900202", language: "fr" as const },
  { firstName: "Aïcha", lastName: "Benali", phone: "+447700900203", language: "fr" as const },
  { firstName: "Oliver", lastName: "Brown", phone: "+447700900204", language: "en" as const },
  { firstName: "Mei", lastName: "Chen", phone: "+447700900205", language: "fr" as const },
  { firstName: "Paul", lastName: "Garnier", phone: "+447700900206", language: "fr" as const },
  { firstName: "Inès", lastName: "Morel", phone: "+447700900207", language: "fr" as const },
];

@Injectable()
export class DemoDataService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(QuotesService) private quotes: QuotesService,
    @Inject(BookingsService) private bookings: BookingsService,
    @Inject(RecruitmentService) private recruitment: RecruitmentService,
  ) {}

  private check() {
    if (!demoDataAllowed()) throw new HttpException("Réservé au serveur de test", 403);
  }

  async status() {
    const present = demoDataAllowed() ? (await this.prisma.partner.count({ where: { name: { endsWith: MARK } } })) > 0 : false;
    return { available: demoDataAllowed(), present };
  }

  async create(admin: AdminIdentity) {
    this.check();
    if ((await this.status()).present) throw new HttpException("Les données d'essai existent déjà", 409);
    const now = Date.now();
    const at = (min: number) => new Date(now + min * 60_000);

    // ── Chauffeurs : comptes actifs, documents validés, en ligne autour de Paris ──
    const drivers: Record<string, string> = {};
    for (const p of DRIVERS) {
      const d = await this.prisma.driver.create({ data: {
        firstName: p.firstName, lastName: p.lastName, phone: p.phone, email: `${p.firstName.toLowerCase()}.essai@example.invalid`,
        status: "ACTIVE", availability: "AVAILABLE", lastLat: p.pos[0], lastLng: p.pos[1], lastSeenAt: new Date(), rating: 4.8,
        cardTerminal: "terminal" in p, ...("women" in p ? { womanDeclaredAt: new Date(), womanVerifiedAt: new Date(), womanVerifiedBy: admin.actor } : {}),
        vehicles: { create: { plate: p.plate, make: p.make, model: p.model, category: ("category" in p ? p.category : "BERLINE") as any, fuel: ("fuel" in p ? p.fuel : "THERMAL") as any,
          firstRegistrationAt: new Date(now - 2 * 365 * 86400_000), doors: 4, lengthMm: 4800, widthMm: 1850, powerKw: 120,
          ...("tpmr" in p ? { features: ["TPMR", "WHEELCHAIR"], tpmrVerifiedAt: new Date(), tpmrVerifiedBy: admin.actor } : {}) } },
      } });
      const types = ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID", "REGISTRATION_CERT", ...("badge" in p ? ["AIRPORT_BADGE"] : [])];
      await this.prisma.document.createMany({ data: types.map((type) => ({ driverId: d.id, type: type as any, storageKey: "donnees-essai", status: "APPROVED" as const, reviewedAt: new Date(), reviewedBy: admin.actor })) });
      drivers[p.firstName] = d.id;
    }

    // ── Partenaires : un par gamme, et une plateforme sans gamme (import CSV) ──
    const keys: { name: string; range: PartnerRange | null; key: string }[] = [];
    const partners: Record<string, Partner> = {};
    const mkPartner = async (id: string, name: string, range: PartnerRange | null, hosted?: { hostedEnabled: boolean; hostedSlug: string; hostedPlaceLabel: string; hostedAddress: string; hostedLat: number; hostedLng: number }) => {
      const p = await this.prisma.partner.create({ data: { name: `${name} ${MARK}`, range, ...(hosted ?? {}), ...(id === "platform" ? { trip: true } : {}) } });
      const k = generateApiKey(true);
      await this.prisma.apiKey.create({ data: { partnerId: p.id, keyHash: k.hash, prefix: k.prefix, sandbox: true } });
      keys.push({ name: p.name, range, key: k.key }); partners[id] = p;
    };
    await mkPartner("hotel", "Hôtel Le Belvédère", "HOTEL", { hostedEnabled: true, hostedSlug: "belvedere-essai", hostedPlaceLabel: "Hôtel Le Belvédère", hostedAddress: "12 rue de Ponthieu, 75008 Paris", hostedLat: 48.8716, hostedLng: 2.3075 });
    await mkPartner("garage", "Garage Moreau Assistance", "DEPANNAGE");
    await mkPartner("asso", "Association Les Ailes", "ASSOCIATION");
    await mkPartner("care", "Clinique des Tilleuls", "CARE");
    await mkPartner("platform", "Globetrans", null);

    // ── Courses : passent par le vrai devis et la vraie réservation (prix, suivi, dispatch), puis mises à l'étape voulue ──
    let n = 0;
    const book = async (p: string, from: keyof typeof PLACES, to: keyof typeof PLACES, when: Date, extra: Record<string, unknown> = {}, q: Record<string, unknown> = {}) => {
      const quote = await this.quotes.create(partners[p], { pickup: PLACES[from], dropoff: PLACES[to], pickupAt: when.toISOString(), category: "BERLINE", passengers: 1, luggage: 1, ...q } as any);
      const res = await this.bookings.create(partners[p], `essai-${now}-${n}`, { quoteId: quote.quoteId, passenger: PASSENGERS[n++ % PASSENGERS.length], ...extra } as any, true);
      return this.prisma.ride.findFirstOrThrow({ where: { bookingId: (res.booking as any).id } });
    };
    const put = async (ride: { id: string }, driver: string, status: "ASSIGNED" | "EN_ROUTE" | "IN_PROGRESS" | "COMPLETED", extra: Record<string, unknown> = {}) => {
      const v = await this.prisma.vehicle.findFirstOrThrow({ where: { driverId: drivers[driver] } });
      await this.prisma.dispatchOffer.updateMany({ where: { rideId: ride.id, status: "PENDING" }, data: { status: "CANCELLED" } });
      await this.prisma.ride.update({ where: { id: ride.id }, data: { driverId: drivers[driver], vehicleId: v.id, status, ...extra } });
    };
    const details = (ride: { bookingId: string }, d: object) => this.prisma.booking.update({ where: { id: ride.bookingId }, data: { details: d as any } });

    await book("hotel", "belvedere", "cdg", at(18 * 60), { externalReference: "Chambre 214" }, { passengers: 2, luggage: 3 }); // à attribuer
    await put(await book("hotel", "belvedere", "orly", at(20 * 60), { externalReference: "Chambre 108", payOnBoard: true }), "Lucas", "ASSIGNED");
    const r3 = await book("garage", "rungis", "montreuil", at(25), { externalReference: "Dossier SIN-2026-118" });
    await details(r3, { caseNumber: "SIN-2026-118", brokenPlate: "GH-482-KT", asap: true }); await put(r3, "Antoine", "EN_ROUTE");
    const r4 = await book("care", "creteil", "stlouis", at(22 * 60), { externalReference: "CliCab Care", needs: ["TPMR"] });
    await details(r4, { department: "Consultations, 2e étage", escorts: 1, walkingAssist: true, leg: "ALLER" }); await put(r4, "Mamadou", "ASSIGNED");
    const r5 = await book("care", "stlouis", "creteil", at(25 * 60), { externalReference: "CliCab Care", needs: ["TPMR"] });
    await details(r5, { department: "Consultations, 2e étage", escorts: 1, walkingAssist: true, leg: "RETOUR" }); // retour à attribuer
    await put(await book("asso", "stdenis", "louvre", at(5), {}, { passengers: 3 }), "Sofia", "IN_PROGRESS");
    await put(await book("hotel", "belvedere", "lyon", at(26 * 60), { needs: ["WOMEN_DRIVER"] }), "Claire", "ASSIGNED");
    await book("hotel", "louvre", "lyon", at(60), { externalReference: "Chambre 305", payOnBoard: true }); // payée à bord, à prendre dans l'application
    await book("platform", "cdg", "louvre", at(3 * 60)); // plateforme, à attribuer
    // Historique : courses terminées les jours précédents (performance, revenus, objet oublié).
    const done: { id: string; driverId: string | null }[] = [];
    for (const [i, d] of (["Kenji", "Lucas", "Claire", "Antoine"] as const).entries()) {
      const r = await book(i % 2 ? "hotel" : "platform", i % 2 ? "belvedere" : "cdg", i % 2 ? "cdg" : "louvre", at(60 + i * 30));
      const pickupAt = new Date(now - (i + 1) * 86400_000);
      await put(r, d, "COMPLETED", { pickupAt });
      await this.prisma.rideEvent.create({ data: { rideId: r.id, type: "ride.completed", actor: `driver:${drivers[d]}`, createdAt: new Date(pickupAt.getTime() + 50 * 60_000) } });
      done.push({ id: r.id, driverId: drivers[d] });
    }

    // ── Objet oublié, incident, CRM, SAV, candidature parrainée ──
    await this.prisma.lostItem.create({ data: { rideId: done[0].id, driverId: done[0].driverId, description: "Parapluie noir, oublié sur la banquette arrière" } });
    await this.prisma.incident.create({ data: { driverId: drivers.Lucas, kind: "BREAKDOWN", message: "Crevaison sur le périphérique, je change la roue", lat: 48.83, lng: 2.39 } });
    const crm = async (data: any, notes: { kind: "CALL" | "EMAIL" | "MEETING" | "NOTE"; note: string }[]) => {
      const a = await this.prisma.crmAccount.create({ data });
      for (const x of notes) await this.prisma.crmInteraction.create({ data: { ...x, accountId: a.id, actor: admin.actor } });
    };
    await crm({ name: `Hôtel Le Belvédère ${MARK}`, kind: "HOTEL", stage: "WON", contactName: "Nathalie Perrin (réception)", partnerId: partners.hotel.id }, [{ kind: "MEETING", note: "Démonstration de l'espace hôtel sur tablette." }]);
    await crm({ name: `Résidence seniors Les Lilas ${MARK}`, kind: "OTHER", stage: "OFFER", contactName: "Marc Dupont", nextAction: "Relancer pour l'offre aller-retour CliCab Care", nextActionAt: at(2 * 24 * 60) }, [{ kind: "CALL", note: "Besoin : rendez-vous médicaux des résidents." }]);
    await crm({ name: `Assurances Horizon Mutuelle ${MARK}`, kind: "COMPANY", stage: "NEGOTIATION", contactName: "Sarah Klein", nextAction: "Envoyer la grille Dépannage", nextActionAt: at(24 * 60) }, [{ kind: "EMAIL", note: "Intéressés par CliCab Dépannage pour leurs assurés en panne." }]);
    await crm({ name: `Restaurant La Table de Léon ${MARK}`, kind: "OTHER", stage: "PROSPECT", nextAction: "Premier appel au chef de salle", nextActionAt: at(-24 * 60) }, []);
    const ticket = async (data: any) => {
      const t = await this.prisma.supportTicket.create({ data: { ...data, ...deadlines(data.priority, new Date()) } });
      await this.prisma.supportEvent.create({ data: { ticketId: t.id, kind: "CREATED", note: "Dossier créé (données d'essai)", actor: admin.actor } });
    };
    await ticket({ title: "Retard de 15 minutes à Orly (essai)", description: "La cliente signale un retard du chauffeur.", source: "CLIENT", category: "DELAY", priority: "NORMAL", partnerId: partners.hotel.id });
    await ticket({ title: "Écharpe oubliée dans le véhicule (essai)", description: "Écharpe grise en laine, siège arrière droit.", source: "PARTNER", category: "LOST_ITEM", priority: "LOW", partnerId: partners.hotel.id });
    await ticket({ title: "Paiement refusé à bord (essai)", description: "Carte refusée deux fois, le client promet un virement.", source: "DRIVER", category: "PAYMENT", priority: "HIGH", driverId: drivers.Lucas });
    const code = await this.prisma.referralCode.create({ data: { code: `ESSAI-${String(now).slice(-6)}`, ownerDriverId: drivers.Lucas, maxUses: 3, issuedBy: admin.actor } });
    await this.recruitment.apply({ firstName: "Yasmine", lastName: "Haddad", phone: "+447700900301", email: "yasmine.essai@example.invalid", yearsExperience: 4, otherPlatforms: [{ name: "Plateforme A", rating: 4.9 }], referralCode: code.code, consent: true });

    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "demo_data.created", entity: "System", entityId: "demo-data" } });
    return {
      partners: keys,
      drivers: DRIVERS.map((d) => ({ name: `${d.firstName} ${d.lastName}`, phone: d.phone })),
      hotelPage: `${(process.env.TRACKING_BASE_URL ?? "http://localhost:3002").replace(/\/$/, "")}/reserver/belvedere-essai`,
      partnerSpace: `${(process.env.TRACKING_BASE_URL ?? "http://localhost:3002").replace(/\/$/, "")}/hotel`,
    };
  }
}

@Controller("admin/demo-data")
@UseGuards(AdminGuard)
export class DemoDataController {
  constructor(@Inject(DemoDataService) private svc: DemoDataService) {}
  @Get() status() { return this.svc.status(); }
  @Post() @AdminOnly() create(@Req() req: { admin: AdminIdentity }) { return this.svc.create(req.admin); }
}
