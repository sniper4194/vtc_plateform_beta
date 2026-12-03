import { randomInt } from "node:crypto";
import { Controller, Delete, Get, HttpException, Inject, Injectable, Logger, Post, Req, Res, UseGuards } from "@nestjs/common";
import type { Partner } from "@prisma/client";
import { BookingsService } from "./bookings.service";
import { DOC_LABEL, rejectText, sealBytes } from "./documents";
import { PrismaService } from "./prisma";
import { QuotesService } from "./quotes.service";
import { RecruitmentService } from "./recruitment.service";
import { RescueService } from "./rescue.service";
import { open, seal } from "./secret-box";
import { AdminGuard, type AdminIdentity, AdminOnly, generateApiKey, generateCompanyKey } from "./security";
import { deadlines } from "./support";

/**
 * Démo complète du serveur de TEST, centrée sur HopCab Trip (choix de l'utilisateur ; les services figés restent figés).
 * « Effacer » retire seulement ce qui est marqué « (essai) » ou porte un numéro fictif ; ce que l'utilisateur a créé
 * lui-même est gardé. Jamais sur le serveur réel : refusé hors APP_ENV=staging, sauf démo locale explicite (DEMO_DATA=1).
 * Numéros britanniques fictifs (+44 7700 900…, réservés aux œuvres de fiction) : aucun SMS ne peut atteindre une vraie personne.
 * Connexion des chauffeurs fictifs dans l'application de test : code d'essai fixe (choix de l'utilisateur), tiré au hasard à
 * chaque création, affiché dans la tour, accepté seulement sur le serveur de test et seulement pour ces numéros fictifs.
 */
export const demoDataAllowed = (env: NodeJS.ProcessEnv = process.env) => env.APP_ENV === "staging" || env.DEMO_DATA === "1";
const MARK = "(essai)";
export const DEMO_PHONE_PREFIX = "+447700900";
const CODE_SECRET = "demo-driver-code";

/** Code d'essai des chauffeurs fictifs (null s'il n'y en a pas, ou hors serveur de test). */
export async function demoDriverCode(prisma: PrismaService, phone: string): Promise<string | null> {
  if (!demoDataAllowed() || !phone.startsWith(DEMO_PHONE_PREFIX) || !process.env.TOKEN_SECRET) return null;
  const s = await prisma.appSecret.findUnique({ where: { name: CODE_SECRET } });
  return s ? open(s.ciphertext, process.env.TOKEN_SECRET) : null;
}

type DriverSpec = {
  key: string; firstName: string; lastName: string; phone: string; plate: string; make: string; model: string; category?: string; fuel?: string;
  pos: [number, number]; women?: boolean; terminal?: boolean; badge?: boolean; rescuer?: boolean; company?: boolean; pending?: "TO_REVIEW" | "REJECTED";
};
const DRIVERS: DriverSpec[] = [
  { key: "claire", firstName: "Claire", lastName: "Dubois", phone: "+447700900101", plate: "ES-101-CD", make: "Toyota", model: "Camry Hybride", fuel: "HYBRID", women: true, terminal: true, badge: true, pos: [48.8716, 2.3075] },
  { key: "lucas", firstName: "Lucas", lastName: "Martin", phone: "+447700900102", plate: "ES-102-LM", make: "Peugeot", model: "508", badge: true, terminal: true, pos: [48.73, 2.37] },
  { key: "sofia", firstName: "Sofia", lastName: "Rossi", phone: "+447700900103", plate: "ES-103-SR", make: "Tesla", model: "Model 3", fuel: "ELECTRIC", women: true, badge: true, pos: [48.7262, 2.3652] },
  { key: "kenji", firstName: "Kenji", lastName: "Watanabe", phone: "+447700900104", plate: "ES-104-KW", make: "Mercedes", model: "Classe E", category: "BUSINESS", badge: true, pos: [49.0046, 2.571] },
  { key: "antoine", firstName: "Antoine", lastName: "Lefèvre", phone: "+447700900105", plate: "ES-105-AL", make: "Skoda", model: "Superb", company: true, pos: [48.885, 2.34] },
  { key: "mamadou", firstName: "Mamadou", lastName: "Diallo", phone: "+447700900106", plate: "ES-106-MD", make: "Mercedes", model: "Vito Tourer", category: "VAN", company: true, pos: [48.79, 2.455] },
  // Trois sauveteurs (demande de l'utilisateur) : critères remplis, inscrits sur la liste.
  { key: "elodie", firstName: "Élodie", lastName: "Garnier", phone: "+447700900107", plate: "ES-107-EG", make: "Toyota", model: "Corolla Touring", rescuer: true, pos: [48.86, 2.35] },
  { key: "tomasz", firstName: "Tomasz", lastName: "Nowak", phone: "+447700900108", plate: "ES-108-TN", make: "Volkswagen", model: "Passat", rescuer: true, pos: [48.84, 2.32] },
  { key: "abdoulaye", firstName: "Abdoulaye", lastName: "Sow", phone: "+447700900109", plate: "ES-109-AS", make: "Kia", model: "EV6", fuel: "ELECTRIC", rescuer: true, badge: true, pos: [48.75, 2.38] },
  // Dossiers à traiter par la tour : documents à valider, ou document refusé à renvoyer.
  { key: "julien", firstName: "Julien", lastName: "Petit", phone: "+447700900110", plate: "ES-110-JP", make: "Hyundai", model: "Ioniq", fuel: "HYBRID", pending: "TO_REVIEW", pos: [48.82, 2.29] },
  { key: "ines", firstName: "Inès", lastName: "Carvalho", phone: "+447700900111", plate: "ES-111-IC", make: "Renault", model: "Talisman", pending: "REJECTED", company: true, pos: [48.9, 2.4] },
];

const PLACES = {
  cdg: { address: "Aéroport Paris-Charles de Gaulle, Terminal 2E", lat: 49.0046, lng: 2.571 },
  orly: { address: "Aéroport Paris-Orly, Orly 4", lat: 48.7262, lng: 2.3652 },
  lyon: { address: "Gare de Lyon, Paris", lat: 48.8443, lng: 2.3744 },
  nord: { address: "Gare du Nord, Paris", lat: 48.8809, lng: 2.3553 },
  louvre: { address: "Musée du Louvre, 75001 Paris", lat: 48.8606, lng: 2.3376 },
  opera: { address: "Place de l'Opéra, 75009 Paris", lat: 48.8708, lng: 2.3318 },
  defense: { address: "Parvis de La Défense, 92800 Puteaux", lat: 48.8918, lng: 2.2389 },
  montreuil: { address: "27 rue de Paris, 93100 Montreuil", lat: 48.8611, lng: 2.4437 },
  versailles: { address: "Château de Versailles, 78000 Versailles", lat: 48.8049, lng: 2.1204 },
  ponthieu: { address: "12 rue de Ponthieu, 75008 Paris", lat: 48.8716, lng: 2.3075 },
};
const PASSENGERS = [
  { firstName: "Emma", lastName: "Schneider", phone: "+447700900201", language: "en" as const },
  { firstName: "Hugo", lastName: "Fernandes", phone: "+447700900202", language: "fr" as const },
  { firstName: "Aïcha", lastName: "Benali", phone: "+447700900203", language: "fr" as const },
  { firstName: "Oliver", lastName: "Brown", phone: "+447700900204", language: "en" as const },
  { firstName: "Mei", lastName: "Chen", phone: "+447700900205", language: "en" as const },
  { firstName: "Paul", lastName: "Garnier", phone: "+447700900206", language: "fr" as const },
  { firstName: "Lars", lastName: "Johansson", phone: "+447700900207", language: "en" as const },
];

/** PDF d'une page, texte simple : « spécimen » des documents d'essai (jamais un vrai document). */
export function specimenPdf(lines: string[]): Buffer {
  const esc = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[()\\]/g, (c) => `\\${c}`);
  const text = lines.map((l, i) => `BT /F1 ${i === 0 ? 20 : 13} Tf 40 ${300 - i * 32} Td (${esc(l)}) Tj ET`).join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 520 340] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/**
 * Fichier CSV fictif d'un donneur d'ordre (plateforme « Atlas Transferts », inventée) pour l'onglet Import :
 * format d'export plausible (dates jour/mois, colonnes en anglais), avec des lignes volontairement fausses à repérer.
 */
export function demoImportCsv(now = new Date()) {
  const day = (plus: number) => { const d = new Date(now.getTime() + plus * 86400_000); return d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }); };
  const rows = [
    ["Booking ref", "Pickup date", "Pickup time", "From", "To", "Lead passenger", "Phone", "Pax", "Bags", "Vehicle", "Flight", "Price EUR", "Notes"],
    ["ATL-50101", day(2), "08:30", "Paris CDG Airport Terminal 2E", "12 rue de Ponthieu, 75008 Paris", "Anna Kowalski", "+447700900401", "2", "2", "Sedan", "LO335", "58,00", "Pancarte au nom du client"],
    ["ATL-50102", day(2), "11:15", "Orly Airport", "Gare de Lyon, Paris", "James Miller", "+447700900402", "1", "1", "Sedan", "", "49,50", ""],
    ["ATL-50103", day(2), "14:00", "Gare du Nord, Paris", "Paris CDG Airport Terminal 2E", "Sophie Laurent", "+447700900403", "3", "4", "Business", "", "79,00", "Siège enfant non demandé"],
    ["ATL-50104", day(3), "06:45", "Place de l'Opéra, 75009 Paris", "Orly Airport", "Kwame Mensah", "+447700900404", "6", "6", "Minivan", "", "105,00", "Groupe de 6"],
    ["ATL-50105", day(3), "17:30", "Paris CDG Airport Terminal 2E", "Château de Versailles, 78000 Versailles", "Lucía Romero", "+447700900405", "2", "3", "Sedan", "IB3436", "", "Prix non communiqué : grille HopCab"],
    // Lignes à problème, pour voir ce que fait l'import :
    ["ATL-50106", "", "09:00", "Orly Airport", "Musée du Louvre, 75001 Paris", "Tom Becker", "+447700900406", "1", "1", "Sedan", "", "45,00", "ERREUR VOLONTAIRE : date manquante"],
    ["ATL-50107", day(2), "10:00", "99 rue Imaginaire, 00000 Nulle-Part", "Gare de Lyon, Paris", "Nora Haddad", "+447700900407", "1", "0", "Sedan", "", "40,00", "ERREUR VOLONTAIRE : adresse introuvable"],
    ["ATL-50101", day(2), "08:30", "Paris CDG Airport Terminal 2E", "12 rue de Ponthieu, 75008 Paris", "Anna Kowalski", "+447700900401", "2", "2", "Sedan", "LO335", "58,00", "DOUBLON VOLONTAIRE de ATL-50101"],
    ["ATL-50108", day(-1), "15:00", "Gare du Nord, Paris", "Orly Airport", "Ivan Petrov", "+447700900408", "1", "1", "Sedan", "", "52,00", "ERREUR VOLONTAIRE : date passée"],
  ];
  const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return "﻿" + rows.map((r) => r.map(cell).join(";")).join("\r\n") + "\r\n";
}

@Injectable()
export class DemoDataService {
  private log = new Logger("demo-data");
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(QuotesService) private quotes: QuotesService,
    @Inject(BookingsService) private bookings: BookingsService,
    @Inject(RecruitmentService) private recruitment: RecruitmentService,
    @Inject(RescueService) private rescue: RescueService,
  ) {}

  private check() {
    if (!demoDataAllowed()) throw new HttpException("Réservé au serveur de test", 403);
  }

  async status() {
    if (!demoDataAllowed()) return { available: false, present: false };
    const present = (await this.prisma.partner.count({ where: { name: { endsWith: MARK } } })) > 0 || (await this.prisma.driver.count({ where: { phone: { startsWith: DEMO_PHONE_PREFIX } } })) > 0;
    const s = present && process.env.TOKEN_SECRET ? await this.prisma.appSecret.findUnique({ where: { name: CODE_SECRET } }) : null;
    return { available: true, present, driverCode: s ? open(s.ciphertext, process.env.TOKEN_SECRET!) : null };
  }

  // ───────────────────────── Effacer ─────────────────────────

  /** Liens « clé étrangère » de la base : qui pointe vers quoi (lu dans le catalogue de PostgreSQL, jamais deviné). */
  private async foreignKeys() {
    return this.prisma.$queryRawUnsafe<{ child: string; col: string; parent: string; nullable: string }[]>(`
      SELECT kcu.table_name AS child, kcu.column_name AS col, ccu.table_name AS parent, c.is_nullable AS nullable
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
      JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
      JOIN information_schema.columns c ON c.table_name = kcu.table_name AND c.column_name = kcu.column_name AND c.table_schema = kcu.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = current_schema()`);
  }

  /**
   * Supprime des lignes et tout ce qui en dépend. Un lien facultatif (colonne qui accepte « vide ») est simplement vidé :
   * une course de l'utilisateur attribuée à un chauffeur fictif reste, sans chauffeur.
   */
  private async purge(table: string, ids: string[], fks: Awaited<ReturnType<DemoDataService["foreignKeys"]>>, depth = 0): Promise<void> {
    if (!ids.length || depth > 12) return;
    const q = (t: string) => `"${t.replace(/"/g, "")}"`;
    for (const fk of fks.filter((f) => f.parent === table && !(f.child === table && f.nullable === "YES"))) {
      if (fk.nullable === "YES") {
        await this.prisma.$executeRawUnsafe(`UPDATE ${q(fk.child)} SET ${q(fk.col)} = NULL WHERE ${q(fk.col)} = ANY($1::text[])`, ids);
        continue;
      }
      const hasId = await this.prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = 'id'`, fk.child);
      if (hasId[0].n) {
        const rows = await this.prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT id::text AS id FROM ${q(fk.child)} WHERE ${q(fk.col)} = ANY($1::text[])`, ids);
        await this.purge(fk.child, rows.map((r) => r.id), fks, depth + 1);
      } else {
        await this.prisma.$executeRawUnsafe(`DELETE FROM ${q(fk.child)} WHERE ${q(fk.col)} = ANY($1::text[])`, ids);
      }
    }
    // Liens d'une table vers elle-même (report d'un versement…) : vidés avant de supprimer.
    for (const fk of fks.filter((f) => f.parent === table && f.child === table && f.nullable === "YES")) {
      await this.prisma.$executeRawUnsafe(`UPDATE ${q(table)} SET ${q(fk.col)} = NULL WHERE ${q(fk.col)} = ANY($1::text[])`, ids);
    }
    await this.prisma.$executeRawUnsafe(`DELETE FROM ${q(table)} WHERE id = ANY($1::text[])`, ids);
  }

  /** Efface seulement les données d'essai (« (essai) », numéros fictifs) ; ce que l'utilisateur a créé reste. Tracé. */
  async remove(admin: AdminIdentity) {
    this.check();
    const fks = await this.foreignKeys();
    const ids = async (sql: string) => (await this.prisma.$queryRawUnsafe<{ id: string }[]>(sql)).map((r) => r.id);
    const drivers = await ids(`SELECT id FROM "Driver" WHERE phone LIKE '${DEMO_PHONE_PREFIX}%'`);
    const companies = await ids(`SELECT id FROM "Company" WHERE name LIKE '%${MARK}'`);
    const partners = await ids(`SELECT id FROM "Partner" WHERE name LIKE '%${MARK}'`);
    const counts = { drivers: drivers.length, companies: companies.length, partners: partners.length };
    // Versements et voitures rattachés par un lien facultatif : supprimés explicitement (sinon ils resteraient sans titulaire).
    if (drivers.length || companies.length) {
      const pay = await this.prisma.payout.findMany({ where: { OR: [{ driverId: { in: drivers } }, { companyId: { in: companies } }] }, select: { id: true } });
      await this.purge("Payout", pay.map((p) => p.id), fks);
      const veh = await this.prisma.vehicle.findMany({ where: { OR: [{ driverId: { in: drivers } }, { companyId: { in: companies } }] }, select: { id: true } });
      await this.purge("Vehicle", veh.map((v) => v.id), fks);
    }
    await this.purge("Partner", partners, fks);
    await this.purge("Driver", drivers, fks);
    await this.purge("Company", companies, fks);
    await this.purge("CrmAccount", await ids(`SELECT id FROM "CrmAccount" WHERE name LIKE '%${MARK}'`), fks);
    await this.purge("SupportTicket", await ids(`SELECT id FROM "SupportTicket" WHERE title LIKE '%${MARK}%'`), fks);
    await this.purge("Application", await ids(`SELECT id FROM "Application" WHERE phone LIKE '${DEMO_PHONE_PREFIX}%'`), fks);
    await this.purge("ReferralCode", await ids(`SELECT id FROM "ReferralCode" WHERE code LIKE 'ESSAI-%'`), fks);
    await this.prisma.appSecret.deleteMany({ where: { name: CODE_SECRET } });
    // Lots de versements devenus vides (créés pendant les essais).
    await this.prisma.payoutBatch.deleteMany({ where: { payouts: { none: {} } } });
    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "demo_data.removed", entity: "System", entityId: "demo-data", data: counts } });
    return { removed: counts };
  }

  // ───────────────────────── Créer ─────────────────────────

  async create(admin: AdminIdentity) {
    this.check();
    if ((await this.status()).present) throw new HttpException("Des données d'essai existent déjà : effacez-les d'abord", 409);
    if (!process.env.TOKEN_SECRET) throw new HttpException("TOKEN_SECRET manquant", 500);
    const now = Date.now();
    const at = (min: number) => new Date(now + min * 60_000);
    const tomorrow = (h: number, m = 0) => { const d = new Date(now + 86400_000); d.setUTCHours(h - 1, m, 0, 0); return d; }; // heure de Paris (hiver) approchée

    // Code d'essai des chauffeurs fictifs : 6 chiffres au hasard, chiffré en base.
    const driverCode = String(randomInt(100000, 1000000));
    await this.prisma.appSecret.upsert({ where: { name: CODE_SECRET }, create: { name: CODE_SECRET, ciphertext: seal(driverCode, process.env.TOKEN_SECRET), updatedBy: admin.actor }, update: { ciphertext: seal(driverCode, process.env.TOKEN_SECRET), updatedBy: admin.actor } });

    // ── Société (avec ses chauffeurs) ──
    const companyKey = generateCompanyKey();
    const company = await this.prisma.company.create({ data: { name: `Navettes Lumière ${MARK}`, siret: "12345678900019", vtcRegistry: "EVTC000000001", email: "flotte.essai@example.invalid", accessKeyHash: companyKey.hash, accessKeyPrefix: companyKey.prefix } as any });

    // ── Chauffeurs ──
    const drivers: Record<string, { id: string; vehicleId: string }> = {};
    const specimen = (type: string, who: string, extra = "") => sealBytes(specimenPdf([`SPECIMEN - ${DOC_LABEL[type] ?? type}`, `Titulaire : ${who}`, "Donnees d'essai HopCab : aucun vrai document", extra].filter(Boolean)));
    for (const p of DRIVERS) {
      const d = await this.prisma.driver.create({ data: {
        firstName: p.firstName, lastName: p.lastName, phone: p.phone, email: `${p.key}.essai@example.invalid`,
        status: p.pending ? "PENDING_REVIEW" : "ACTIVE", ...(p.pending ? {} : { availability: "AVAILABLE" as const }),
        lastLat: p.pos[0], lastLng: p.pos[1], lastSeenAt: new Date(), rating: p.rescuer ? 4.95 : 4.8, reliability: p.rescuer ? 0.98 : 0.95,
        rescueOptIn: !!p.rescuer, cardTerminal: !!p.terminal, ...(p.company ? { companyId: company.id } : {}),
        ...(p.women ? { womanDeclaredAt: new Date(), womanVerifiedAt: new Date(), womanVerifiedBy: admin.actor } : {}),
        vehicles: { create: { plate: p.plate, make: p.make, model: p.model, category: (p.category ?? "BERLINE") as any, fuel: (p.fuel ?? "THERMAL") as any,
          firstRegistrationAt: new Date(now - 2 * 365 * 86400_000), doors: 4, lengthMm: 4800, widthMm: 1850, powerKw: 120, ...(p.company ? { companyId: company.id } : {}) } },
      }, include: { vehicles: true } });
      drivers[p.key] = { id: d.id, vehicleId: d.vehicles[0].id };
      const who = `${p.firstName} ${p.lastName}`;
      const types = ["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID", "REGISTRATION_CERT", "TECHNICAL_INSPECTION", ...(p.badge ? ["AIRPORT_BADGE"] : [])];
      for (const type of types) {
        const vehicle = ["REGISTRATION_CERT", "TECHNICAL_INSPECTION", "INSURANCE"].includes(type) ? d.vehicles[0].id : null;
        const rejected = p.pending === "REJECTED" && type === "DRIVING_LICENSE";
        const status = !p.pending ? "APPROVED" : rejected ? "REJECTED" : "PENDING";
        const bytes = specimen(type, who, vehicle ? `Vehicule ${p.plate}` : "");
        await this.prisma.document.create({ data: {
          driverId: d.id, type: type as any, vehicleId: vehicle, storageKey: "db:essai", status: status as any, uploadedBy: p.company && p.pending ? "COMPANY" : "DRIVER",
          expiresAt: type === "TECHNICAL_INSPECTION" ? new Date(now + 300 * 86400_000) : null,
          ...(status !== "PENDING" ? { reviewedAt: new Date(), reviewedBy: admin.actor } : {}),
          ...(rejected ? { rejectReason: rejectText("BLURRY", "le numéro du permis est illisible") } : {}),
          file: { create: { mime: "application/pdf", sizeBytes: bytes.length - 28, sha256: "essai", content: bytes } },
        } });
      }
      if (p.pending === "REJECTED") {
        await this.prisma.notification.create({ data: { driverId: d.id, type: "document_rejected", title: "Document à renvoyer : permis de conduire", body: `Motif : ${rejectText("BLURRY", "le numéro du permis est illisible")}. Renvoyez un document valable ou une photo plus nette depuis Cap, carte « Mes documents ».` } });
      }
    }

    // ── Donneurs d'ordre HopCab Trip (plateformes inventées) ──
    const keys: { name: string; key: string }[] = [];
    const partners: Record<string, Partner> = {};
    for (const [id, name] of [["atlas", "Atlas Transferts"], ["horizon", "Voyages Horizon"]] as const) {
      const p = await this.prisma.partner.create({ data: { name: `${name} ${MARK}`, trip: true } });
      const k = generateApiKey(true);
      await this.prisma.apiKey.create({ data: { partnerId: p.id, keyHash: k.hash, prefix: k.prefix, sandbox: true } });
      keys.push({ name: p.name, key: k.key }); partners[id] = p;
    }

    // ── Courses : vrai devis et vraie réservation (prix et règles inchangés), puis mises dans la situation voulue ──
    let n = 0;
    const book = async (p: string, from: keyof typeof PLACES, to: keyof typeof PLACES, when: Date, ref: string, extra: Record<string, unknown> = {}, q: Record<string, unknown> = {}) => {
      const quote = await this.quotes.create(partners[p], { pickup: PLACES[from], dropoff: PLACES[to], pickupAt: when.toISOString(), category: "BERLINE", passengers: 1, luggage: 1, ...q } as any);
      const res = await this.bookings.create(partners[p], `essai-${now}-${n}`, { quoteId: quote.quoteId, externalReference: ref, passenger: PASSENGERS[n++ % PASSENGERS.length], ...extra } as any, true);
      return this.prisma.ride.findFirstOrThrow({ where: { bookingId: (res.booking as any).id } });
    };
    const put = async (ride: { id: string }, driver: string, status: "ASSIGNED" | "EN_ROUTE" | "ARRIVED" | "IN_PROGRESS" | "COMPLETED", extra: Record<string, unknown> = {}) => {
      await this.prisma.dispatchOffer.updateMany({ where: { rideId: ride.id, status: "PENDING" }, data: { status: "CANCELLED" } });
      await this.prisma.ride.update({ where: { id: ride.id }, data: { driverId: drivers[driver].id, vehicleId: drivers[driver].vehicleId, status, ...extra } });
    };
    const ev = (rideId: string, type: string, driver: string, when: Date) => this.prisma.rideEvent.create({ data: { rideId, type, actor: `driver:${drivers[driver].id}`, createdAt: when } });

    // Radar « À attribuer » et enchaînement proposé (demain).
    await book("atlas", "cdg", "louvre", tomorrow(9), "SC01 À attribuer");
    await book("horizon", "orly", "lyon", tomorrow(13), "SC02 Enchaînement 1/3");
    await book("horizon", "lyon", "montreuil", tomorrow(14, 30), "SC03 Enchaînement 2/3");
    await book("horizon", "montreuil", "cdg", tomorrow(16), "SC04 Enchaînement 3/3");
    // Course immédiate (moins de 30 min, sans chauffeur) : sonne chez tous ; le bouton SOS se déverrouille étape par étape.
    await book("atlas", "louvre", "orly", at(20), "SC05 Immédiate");
    // Départ de CDG dans 25 min : proposé d'abord au n° 1 de la file d'attente de CDG.
    await book("atlas", "cdg", "defense", at(25), "SC06 File d'attente CDG", { flightNumber: "AF1081" });
    // Mission attribuée jamais ouverte (alerte « pas encore vue ») ; mission vue mais chauffeur pas parti (alerte « pas en route »).
    await put(await book("horizon", "opera", "cdg", at(40), "SC07 Pas encore vue"), "claire", "ASSIGNED");
    await put(await book("horizon", "ponthieu", "orly", at(12), "SC08 Pas en route"), "antoine", "ASSIGNED", { driverAckAt: new Date() });
    // Étapes en cours.
    await put(await book("atlas", "nord", "cdg", at(30), "SC09 En route"), "lucas", "EN_ROUTE", { driverAckAt: new Date() });
    // Réservées dans le futur (le devis refuse le passé), puis ramenées à l'heure de la situation.
    await put(await book("atlas", "orly", "louvre", at(60), "SC10 Sur place (client absent ?)", { flightNumber: "IB3436" }), "sofia", "ARRIVED", { driverAckAt: new Date(), pickupAt: at(2) });
    await put(await book("atlas", "cdg", "ponthieu", at(60), "SC11 À bord"), "kenji", "IN_PROGRESS", { driverAckAt: new Date(), pickupAt: at(-20) });
    // Conductrice demandée (HopCab Women) et paiement à bord.
    await book("horizon", "versailles", "cdg", tomorrow(18), "SC12 Conductrice demandée", { needs: ["WOMEN_DRIVER"] });
    await book("atlas", "lyon", "opera", tomorrow(11), "SC13 Paiement à bord", { payOnBoard: true });
    // Appel à un sauveteur : Lucas ne peut plus faire sa mission de demain ; les 3 sauveteurs la voient.
    const sos = await book("atlas", "ponthieu", "cdg", tomorrow(10), "SC14 Appel à un sauveteur");
    await put(sos, "lucas", "ASSIGNED", { driverAckAt: new Date() });
    // Annulation tardive par le donneur d'ordre (frais d'annulation au barème actuel).
    const cancelled = await book("horizon", "opera", "orly", at(90), "SC15 Annulée tardivement");
    await this.bookings.cancel(partners.horizon, cancelled.bookingId).catch((e) => this.log.warn(`annulation d'essai : ${e?.message}`));

    // Historique : courses terminées avec toutes les étapes (évaluations, revenus, versements de la semaine dernière).
    const history: [string, number][] = [["claire", 2], ["antoine", 3], ["mamadou", 4], ["kenji", 5], ["lucas", 6], ["sofia", 7], ["antoine", 8]];
    const finished: { id: string; driver: string }[] = [];
    for (const [d, daysAgo] of history) {
      const r = await book(daysAgo % 2 ? "atlas" : "horizon", "cdg", "louvre", tomorrow(8), `SC16 Terminée il y a ${daysAgo} j`, {}, d === "mamadou" ? { category: "VAN" } : d === "kenji" ? { category: "BUSINESS" } : {});
      const pickupAt = new Date(now - daysAgo * 86400_000);
      await put(r, d, "COMPLETED", { pickupAt, driverAckAt: new Date(pickupAt.getTime() - 3 * 3600_000), ...(d === "claire" ? { payOnBoard: true, onBoardPayment: "ISSUE", onBoardPaymentReason: "CARD_DECLINED" } : {}) });
      await ev(r.id, "ride.en_route", d, new Date(pickupAt.getTime() - 40 * 60_000));
      await ev(r.id, "ride.arrived", d, new Date(pickupAt.getTime() - 5 * 60_000));
      await ev(r.id, "ride.completed", d, new Date(pickupAt.getTime() + 55 * 60_000));
      finished.push({ id: r.id, driver: d });
    }
    // Sauveteurs : 32 missions terminées chacun (critère « missions terminées »), copiées d'une course modèle.
    const model = await book("atlas", "orly", "opera", tomorrow(7), "Historique sauveteurs");
    const { id: _id, ref: _ref, createdAt: _c, updatedAt: _u, bookingId: _b, ...rideData } = model as any;
    const modelBooking = await this.prisma.booking.findUniqueOrThrow({ where: { id: model.bookingId } });
    const { id: _bid, createdAt: _bc, updatedAt: _bu, trackingToken: _tt, idempotencyKey: _ik, ...bookingData } = modelBooking as any;
    for (const d of ["elodie", "tomasz", "abdoulaye"]) {
      for (let i = 0; i < 32; i++) {
        const pickupAt = new Date(now - (10 + i) * 86400_000);
        const b = await this.prisma.booking.create({ data: { ...bookingData, idempotencyKey: `essai-hist-${now}-${d}-${i}` } });
        await this.prisma.ride.create({ data: { ...rideData, bookingId: b.id, driverId: drivers[d].id, vehicleId: drivers[d].vehicleId, status: "COMPLETED", pickupAt, driverAckAt: pickupAt } });
      }
    }
    await this.prisma.ride.delete({ where: { id: model.id } }).catch(() => {});
    await this.prisma.booking.delete({ where: { id: model.bookingId } }).catch(() => {});
    // L'appel au sauveteur passe par le vrai service (liste, vagues, prime, pénalité réduite).
    await this.rescue.request(drivers.lucas.id, sos.id, { reason: "Rendez-vous médical imprévu (essai)" }).catch((e) => this.log.warn(`appel d'essai : ${e?.message}`));

    // ── Objet oublié, incident, SAV, candidature reçue ──
    await this.prisma.lostItem.create({ data: { rideId: finished[0].id, driverId: drivers[finished[0].driver].id, description: "Parapluie noir, oublié sur la banquette arrière" } });
    await this.prisma.incident.create({ data: { driverId: drivers.lucas.id, kind: "BREAKDOWN", message: "Crevaison sur le périphérique, je change la roue (essai)", lat: 48.83, lng: 2.39 } });
    const ticket = async (data: any) => {
      const t = await this.prisma.supportTicket.create({ data: { ...data, ...deadlines(data.priority, new Date()) } });
      await this.prisma.supportEvent.create({ data: { ticketId: t.id, kind: "CREATED", note: "Dossier créé (données d'essai)", actor: admin.actor } });
    };
    await ticket({ title: `Retard de 15 minutes à Orly ${MARK}`, description: "La voyageuse signale un retard du chauffeur.", source: "CLIENT", category: "DELAY", priority: "NORMAL", partnerId: partners.atlas.id });
    await ticket({ title: `Paiement refusé à bord ${MARK}`, description: "Carte refusée deux fois, le client promet un virement.", source: "DRIVER", category: "PAYMENT", priority: "HIGH", driverId: drivers.claire.id });
    const code = await this.prisma.referralCode.create({ data: { code: `ESSAI-${String(now).slice(-6)}`, ownerDriverId: drivers.lucas.id, maxUses: 3, issuedBy: admin.actor } });
    await this.recruitment.apply({ firstName: "Yasmine", lastName: "Haddad", phone: "+447700900301", email: "yasmine.essai@example.invalid", yearsExperience: 4, otherPlatforms: [{ name: "Plateforme A", rating: 4.9 }], referralCode: code.code, consent: true }).catch((e) => this.log.warn(`candidature d'essai : ${e?.message}`));

    await this.prisma.auditLog.create({ data: { actor: admin.actor, action: "demo_data.created", entity: "System", entityId: "demo-data" } });
    return {
      driverCode,
      partners: keys,
      company: { name: company.name, key: companyKey.key },
      drivers: DRIVERS.map((d) => ({ name: `${d.firstName} ${d.lastName}`, phone: d.phone, role: d.rescuer ? "sauveteur" : d.pending === "TO_REVIEW" ? "documents à valider" : d.pending === "REJECTED" ? "document refusé" : d.company ? "chauffeur de la société" : "chauffeur" })),
      companySpace: `${(process.env.PUBLIC_ADMIN_URL || "http://localhost:3001").replace(/\/$/, "")}/societe`,
    };
  }
}

@Controller("admin/demo-data")
@UseGuards(AdminGuard)
export class DemoDataController {
  constructor(@Inject(DemoDataService) private svc: DemoDataService) {}
  @Get() status() { return this.svc.status(); }
  @Post() @AdminOnly() create(@Req() req: { admin: AdminIdentity }) { return this.svc.create(req.admin); }
  @Delete() @AdminOnly() remove(@Req() req: { admin: AdminIdentity }) { return this.svc.remove(req.admin); }
  /** Fichier CSV fictif d'un donneur d'ordre, à charger dans l'onglet Import. */
  @Get("import.csv") csv(@Res() res: any) {
    if (!demoDataAllowed()) throw new HttpException("Réservé au serveur de test", 403);
    res.setHeader("content-type", "text/csv; charset=utf-8");
    res.setHeader("content-disposition", 'attachment; filename="atlas-transferts-export-essai.csv"');
    res.send(demoImportCsv());
  }
}
