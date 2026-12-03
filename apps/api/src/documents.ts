import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Body, Controller, Get, HttpException, Inject, Injectable, Param, Post, Req, Res, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { requiredDocs } from "./driver-docs";
import { parse } from "./http";
import { PrismaService } from "./prisma";
import { EmailService } from "./email";
import { NotificationsService } from "./notifications";
import { AdminGuard, AdminOnly, CompanyGuard, DriverGuard } from "./security";

/**
 * Envoi des documents par le chauffeur (feuille de route, étape 3 ; choix de l'utilisateur : « soit il prend des photos,
 * soit il charge les documents »). Photo prise avec l'appareil, image de la galerie ou PDF.
 *
 * Données personnelles (pièce d'identité, permis…) :
 *  - le type réel du fichier est vérifié sur ses premiers octets (pas seulement sur ce que déclare le téléphone) ;
 *  - contenu chiffré (AES-256-GCM, clé dérivée de TOKEN_SECRET) dans une table à part : jamais chargé dans les listes ;
 *  - lisible seulement par le chauffeur lui-même et par la tour ; chaque consultation par la tour est tracée ;
 *  - un humain valide ou refuse : rien n'est décidé automatiquement.
 * Durée de conservation des documents refusés ou remplacés : non fixée, à confirmer (RGPD).
 */
export const DOC_TYPES = ["VTC_CARD", "DRIVING_LICENSE", "KBIS", "INSURANCE", "REGISTRATION_CERT", "TECHNICAL_INSPECTION", "AIRPORT_BADGE", "ID"] as const;
/** Documents de la voiture : rattachés à un véhicule du chauffeur. */
export const VEHICLE_DOC_TYPES = ["REGISTRATION_CERT", "TECHNICAL_INSPECTION", "INSURANCE"] as const;

const num = (k: string, d: number) => { const v = Number(process.env[k]); return process.env[k] && Number.isFinite(v) && v > 0 ? v : d; };
/** Taille maximale d'un fichier (Ko). 5 Mo par défaut : une photo de téléphone ou un PDF d'une ou deux pages. À confirmer. */
export const docMaxBytes = () => num("DOCUMENT_MAX_KB", 5000) * 1024;

const SIGNATURES: { mime: string; test: (b: Buffer) => boolean }[] = [
  { mime: "image/jpeg", test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "application/pdf", test: (b) => b.length > 5 && b.subarray(0, 5).toString("latin1") === "%PDF-" },
  { mime: "image/webp", test: (b) => b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
];

/** Type réel d'après les premiers octets ; null si ce n'est ni une image JPEG/PNG/WebP ni un PDF. */
export function sniffMime(b: Buffer): string | null {
  return SIGNATURES.find((s) => s.test(b))?.mime ?? null;
}

/** Décode et contrôle le fichier envoyé (base64). Erreurs en français, pour le chauffeur. */
export function checkFile(base64: string, maxBytes = docMaxBytes()) {
  const clean = base64.replace(/^data:[^;]+;base64,/, "");
  if (!/^[A-Za-z0-9+/=\s]+$/.test(clean)) throw new HttpException("Fichier illisible", 422);
  const bytes = Buffer.from(clean, "base64");
  if (bytes.length < 100) throw new HttpException("Fichier vide ou illisible", 422);
  if (bytes.length > maxBytes) throw new HttpException(`Fichier trop lourd (${Math.round(bytes.length / 1024)} Ko, ${Math.round(maxBytes / 1024)} Ko au plus) : prenez plutôt une photo`, 413);
  const mime = sniffMime(bytes);
  if (!mime) throw new HttpException("Format non accepté : photo (JPEG, PNG) ou PDF seulement", 415);
  return { bytes, mime, sha256: createHash("sha256").update(bytes).digest("hex") };
}

const keyFrom = (secret: string) => createHash("sha256").update(`clicab:document:v1:${secret}`).digest();
const secret = () => {
  const s = process.env.TOKEN_SECRET;
  if (!s) throw new HttpException("Serveur mal configuré (TOKEN_SECRET)", 500);
  return s;
};
/** Format : 12 octets d'IV + 16 octets d'étiquette + contenu chiffré. */
export function sealBytes(plain: Buffer, s = secret()): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyFrom(s), iv);
  const data = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]);
}
export function openBytes(sealed: Buffer, s = secret()): Buffer | null {
  if (sealed.length < 29) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", keyFrom(s), sealed.subarray(0, 12));
    d.setAuthTag(sealed.subarray(12, 28));
    return Buffer.concat([d.update(sealed.subarray(28)), d.final()]);
  } catch { return null; }
}

/** Libellés des documents (messages au chauffeur et à la société). */
export const DOC_LABEL: Record<string, string> = {
  VTC_CARD: "carte professionnelle VTC", DRIVING_LICENSE: "permis de conduire", ID: "pièce d'identité", INSURANCE: "assurance transport de personnes",
  REGISTRATION_CERT: "carte grise", TECHNICAL_INSPECTION: "contrôle technique", KBIS: "Kbis ou avis de situation Sirene", AIRPORT_BADGE: "badge aéroport",
};

/** Motifs de refus proposés à la tour (choix de l'utilisateur : refus avec motif ; « Autre » exige une précision). */
export const REJECT_REASONS = {
  BLURRY: "Photo floue ou illisible",
  INCOMPLETE: "Document incomplet (recto ou verso manquant, bords coupés)",
  EXPIRED: "Document expiré",
  WRONG: "Ce n'est pas le document demandé",
  NAME: "Le nom ne correspond pas au chauffeur",
  OTHER: "Autre",
} as const;

export const ReviewSchema = z.union([
  /** Date de fin lue sur le document : facultative (obligatoire en pratique pour le contrôle technique). */
  z.object({ status: z.literal("APPROVED"), expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict(),
  z.object({ status: z.literal("REJECTED"), reason: z.enum(["BLURRY", "INCOMPLETE", "EXPIRED", "WRONG", "NAME", "OTHER"]), note: z.string().trim().max(300).optional() }).strict()
    .refine((b) => b.reason !== "OTHER" || (b.note && b.note.length >= 3), { message: "Précisez le motif", path: ["note"] }),
]);

/** Texte du motif montré au chauffeur et à la société. */
export function rejectText(reason: keyof typeof REJECT_REASONS, note?: string) {
  return reason === "OTHER" ? note! : note ? `${REJECT_REASONS[reason]} : ${note}` : REJECT_REASONS[reason];
}

const UploadSchema = z.object({
  type: z.enum(DOC_TYPES),
  /** Fichier en base64 (photo ou PDF). Sans fichier : ancienne déclaration par référence (scripts d'essai), signalée « sans fichier » à la tour. */
  content: z.string().max(12_000_000).optional(),
  fileName: z.string().trim().max(120).optional(),
  storageKey: z.string().min(1).max(200).optional(),
  expiresAt: z.string().datetime().optional(),
  vehicleId: z.string().uuid().optional(),
}).refine((b) => b.content || b.storageKey, { message: "Fichier manquant" });

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(NotificationsService) private notifications: NotificationsService,
    @Inject(EmailService) private email: EmailService,
  ) {}

  /** `companyId` : envoi par la société pour l'un de SES chauffeurs (voiture de ce chauffeur ou de la société). */
  async upload(driverId: string, body: unknown, by: "DRIVER" | "COMPANY" = "DRIVER", companyId?: string) {
    const b = parse(UploadSchema, body);
    if (companyId) {
      const d = await this.prisma.driver.findFirst({ where: { id: driverId, companyId } });
      if (!d) throw new HttpException("Chauffeur introuvable", 404);
    }
    if (b.vehicleId) {
      const v = await this.prisma.vehicle.findFirst({ where: { id: b.vehicleId, OR: [{ driverId }, ...(companyId ? [{ companyId }] : [])] } });
      if (!v) throw new HttpException("Véhicule introuvable", 404);
    }
    const file = b.content ? checkFile(b.content) : null;
    const doc = await this.prisma.document.create({
      data: {
        driverId, type: b.type, vehicleId: b.vehicleId ?? null, uploadedBy: by,
        storageKey: file ? `db:${file.sha256.slice(0, 16)}` : b.storageKey!,
        expiresAt: b.expiresAt ? new Date(b.expiresAt) : null,
        ...(file ? { file: { create: { mime: file.mime, sizeBytes: file.bytes.length, fileName: b.fileName ?? null, sha256: file.sha256, content: sealBytes(file.bytes) } } } : {}),
      },
    });
    return this.view(doc, file ? { mime: file.mime, sizeBytes: file.bytes.length } : null);
  }

  private view(d: { id: string; type: string; status: string; expiresAt: Date | null; createdAt: Date; vehicleId?: string | null; reviewedAt?: Date | null; rejectReason?: string | null; uploadedBy?: string | null }, f: { mime: string; sizeBytes: number } | null) {
    return { id: d.id, type: d.type, status: d.status, expiresAt: d.expiresAt, createdAt: d.createdAt, vehicleId: d.vehicleId ?? null, reviewedAt: d.reviewedAt ?? null, rejectReason: d.rejectReason ?? null, uploadedBy: d.uploadedBy ?? null, file: f };
  }

  /** Ce que voit le chauffeur : ses documents (sans contenu), ce qui manque, ses voitures. */
  async mine(driverId: string) {
    const [docs, vehicles] = await Promise.all([
      this.prisma.document.findMany({ where: { driverId }, orderBy: { createdAt: "desc" }, include: { file: { select: { mime: true, sizeBytes: true } } } }),
      this.prisma.vehicle.findMany({ where: { driverId }, select: { id: true, plate: true, make: true, model: true } }),
    ]);
    const now = Date.now();
    const ok = new Set<string>(docs.filter((d) => d.status === "APPROVED" && (!d.expiresAt || d.expiresAt.getTime() > now)).map((d) => d.type));
    const pending = new Set<string>(docs.filter((d) => d.status === "PENDING").map((d) => d.type));
    return {
      required: requiredDocs(),
      missing: requiredDocs().filter((t) => !ok.has(t) && !pending.has(t)),
      maxKb: Math.round(docMaxBytes() / 1024),
      vehicles,
      documents: docs.map((d) => this.view(d, d.file)),
    };
  }

  /**
   * Décision de la tour (choix de l'utilisateur) : « Valider », ou « Refuser » avec un motif obligatoire. Au refus, le chauffeur
   * est prévenu (message dans l'application, notification, e-mail) et sa société aussi (e-mail ; visible dans son espace),
   * pour renvoyer un document valable ou une photo plus nette. Un humain décide toujours ; tout est tracé.
   */
  async review(id: string, body: unknown, actor: string) {
    const b = parse(ReviewSchema, body);
    const doc = await this.prisma.document.findUnique({ where: { id }, include: { driver: { include: { company: true } } } });
    if (!doc) throw new HttpException("Document introuvable", 404);
    const label = DOC_LABEL[doc.type] ?? doc.type;
    if (b.status === "APPROVED") {
      // Date de fin lue par la tour : fin de journée (23:59 UTC, approximation de l'heure de Paris).
      const end = b.expiresAt ? new Date(`${b.expiresAt}T23:59:00Z`) : undefined;
      const d = await this.prisma.document.update({ where: { id }, data: { status: "APPROVED", rejectReason: null, reviewedAt: new Date(), reviewedBy: actor, ...(end ? { expiresAt: end } : {}) } });
      await this.prisma.auditLog.create({ data: { actor, action: "document.approved", entity: "Document", entityId: id, data: { type: d.type, driverId: d.driverId, ...(b.expiresAt ? { expiresAt: b.expiresAt } : {}) } } });
      return d;
    }
    const reason = rejectText(b.reason, b.note);
    const d = await this.prisma.document.update({ where: { id }, data: { status: "REJECTED", rejectReason: reason, reviewedAt: new Date(), reviewedBy: actor } });
    await this.prisma.auditLog.create({ data: { actor, action: "document.rejected", entity: "Document", entityId: id, data: { type: d.type, driverId: d.driverId, reason: b.reason } } });
    const who = `${doc.driver.firstName} ${doc.driver.lastName}`;
    await this.notifications.toDriver(doc.driverId, {
      type: "document_rejected",
      title: `Document à renvoyer : ${label}`,
      body: `Motif : ${reason}. Renvoyez un document valable ou une photo plus nette depuis Cap, carte « Mes documents ».`,
      data: { documentId: id, documentType: doc.type },
    }, { email: true });
    const co = doc.driver.company;
    if (co?.email && this.email.provider) {
      try {
        await this.email.provider.send({ to: co.email, subject: `Document à renvoyer pour ${who} : ${label}`, text: `Bonjour,\n\nLe document « ${label} » de ${who} a été refusé.\nMotif : ${reason}.\n\nMerci de déposer un document valable ou une photo plus nette dans votre espace société (onglet Chauffeurs), ou de demander à ${doc.driver.firstName} de le faire depuis l'application.\n\n— ${process.env.BRAND_NAME ?? "CliCab"}` });
      } catch { /* l'envoi d'e-mail ne doit jamais bloquer la décision ; le refus reste visible dans l'espace société */ }
    }
    return d;
  }

  /** Contenu déchiffré. `driverId` : le chauffeur ne lit que les siens ; `companyId` : la société, ceux de ses chauffeurs. */
  async file(id: string, driverId: string | null, companyId?: string) {
    const d = await this.prisma.document.findUnique({ where: { id }, include: { file: true, driver: { select: { companyId: true } } } });
    if (!d || (driverId && d.driverId !== driverId) || (companyId && d.driver.companyId !== companyId)) throw new HttpException("Document introuvable", 404);
    if (!d.file) throw new HttpException("Aucun fichier pour ce document (déclaration sans fichier)", 404);
    const bytes = openBytes(Buffer.from(d.file.content));
    if (!bytes) throw new HttpException("Fichier illisible (clé du serveur changée ?)", 500);
    return { bytes, mime: d.file.mime, doc: d };
  }
}

function send(res: any, f: { bytes: Buffer; mime: string; doc: { type: string } }) {
  res.setHeader("content-type", f.mime);
  res.setHeader("cache-control", "private, no-store");
  res.setHeader("x-content-type-options", "nosniff");
  // Affiché dans le navigateur, jamais exécuté : un PDF n'a pas accès à la session de la tour.
  res.setHeader("content-security-policy", "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  res.setHeader("content-disposition", `inline; filename="${f.doc.type.toLowerCase()}${f.mime === "application/pdf" ? ".pdf" : ".jpg"}"`);
  res.send(f.bytes);
}

@Controller("driver/documents")
@UseGuards(DriverGuard)
export class DriverDocumentsController {
  constructor(@Inject(DocumentsService) private svc: DocumentsService) {}
  @Get() mine(@Req() req: any) { return this.svc.mine(req.driverId); }
  @Post() upload(@Req() req: any, @Body() body: unknown) { return this.svc.upload(req.driverId, body); }
  @Get(":id/file") async file(@Req() req: any, @Param("id") id: string, @Res() res: any) { send(res, await this.svc.file(id, req.driverId)); }
}

/** Espace société : documents de SES chauffeurs (dépôt, état, motifs de refus, consultation). */
@Controller("company")
@UseGuards(CompanyGuard)
export class CompanyDocumentsController {
  constructor(@Inject(DocumentsService) private svc: DocumentsService, @Inject(PrismaService) private prisma: PrismaService) {}
  private async own(companyId: string, driverId: string) {
    if (!(await this.prisma.driver.findFirst({ where: { id: driverId, companyId }, select: { id: true } }))) throw new HttpException("Chauffeur introuvable", 404);
  }
  @Get("drivers/:id/documents") async list(@Req() req: any, @Param("id") id: string) {
    await this.own(req.company.id, id);
    const m = await this.svc.mine(id);
    // Voitures de la société en plus de celles du chauffeur (une voiture de société peut ne pas lui être attribuée).
    const fleet = await this.prisma.vehicle.findMany({ where: { companyId: req.company.id }, select: { id: true, plate: true, make: true, model: true } });
    return { ...m, vehicles: [...m.vehicles, ...fleet.filter((v) => !m.vehicles.some((x) => x.id === v.id))] };
  }
  @Post("drivers/:id/documents") upload(@Req() req: any, @Param("id") id: string, @Body() body: unknown) { return this.svc.upload(id, body, "COMPANY", req.company.id); }
  @Get("documents/:id/file") async file(@Req() req: any, @Param("id") id: string, @Res() res: any) { send(res, await this.svc.file(id, null, req.company.id)); }
}

/** La tour (administrateurs et régulateurs ; le financier est refusé par la garde) consulte le fichier avant de valider. */
@Controller("admin/documents")
@UseGuards(AdminGuard)
export class AdminDocumentsController {
  constructor(@Inject(DocumentsService) private svc: DocumentsService, @Inject(PrismaService) private prisma: PrismaService) {}
  @Get(":id/file") async file(@Req() req: any, @Param("id") id: string, @Res() res: any) {
    const f = await this.svc.file(id, null);
    await this.prisma.auditLog.create({ data: { actor: req.admin.actor, action: "document.viewed", entity: "Document", entityId: id, data: { type: f.doc.type, driverId: f.doc.driverId } } });
    send(res, f);
  }
  /** « Valider » ou « Refuser » avec motif (administrateurs). */
  @Post(":id/review") @AdminOnly() review(@Req() req: any, @Param("id") id: string, @Body() body: unknown) { return this.svc.review(id, body, req.admin.actor); }
}
