import { Body, Controller, Get, HttpException, Inject, Param, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { parse } from "./http";
import { PrismaService } from "./prisma";
import { DEFAULT_FLAT_RATES } from "./quotes.service";
import { AdminGuard, AdminOnly, CompanyGuard, type AdminIdentity } from "./security";
import { CLASS_CODES, CLASS_LABEL, classifyVehicle, normalizeMake, normalizeModel, type ClassCode, type LearnedRule } from "./vehicle-class";

const CATEGORIES = ["BERLINE", "BUSINESS", "VAN", "GREEN", "PRESTIGE"] as const;

const PreviewSchema = z.object({
  make: z.string().trim().min(1).max(60), model: z.string().trim().min(1).max(80),
  seats: z.number().int().min(1).max(9).default(4),
  fuel: z.enum(["THERMAL", "HYBRID", "ELECTRIC"]).nullable().optional(),
  firstRegistrationAt: z.coerce.date().nullable().optional(),
  collector: z.boolean().optional(),
  category: z.enum(CATEGORIES).nullable().optional(),
}).strict();

/** Forfaits CDG ↔ Paris de la grille par défaut, par classe : repère de ce que rapporte chaque classe (prix client). */
const cdgPrices = () => DEFAULT_FLAT_RATES.find((f) => f.id === "cdg-paris")?.prices ?? {};

async function learned(prisma: PrismaService): Promise<LearnedRule[]> {
  return (await prisma.vehicleModelRule.findMany()).filter((r) => CLASS_CODES.includes(r.code as ClassCode)) as LearnedRule[];
}

async function preview(prisma: PrismaService, body: unknown) {
  const v = parse(PreviewSchema, body);
  const r = classifyVehicle(v, { requested: v.category ?? null, learned: await learned(prisma) });
  return { ...r, label: r.code ? CLASS_LABEL[r.code] : null, cdgPriceEuros: r.category ? (cdgPrices() as any)[r.category] ?? null : null };
}

/**
 * Tour : véhicules à classer (doute du classement automatique) et décision humaine, tracée. « Retenir pour ce modèle »
 * apprend la gamme pour les prochains véhicules du même modèle (règle effaçable par la base, auditée).
 */
@Controller("admin/vehicle-class")
@UseGuards(AdminGuard)
export class AdminVehicleClassController {
  constructor(@Inject(PrismaService) private prisma: PrismaService) {}

  @Get()
  async queue() {
    const list = await this.prisma.vehicle.findMany({
      where: { classStatus: "REVIEW" }, orderBy: { plate: "asc" }, take: 200,
      include: { driver: { select: { firstName: true, lastName: true } }, company: { select: { name: true } } },
    });
    const rules = await learned(this.prisma);
    return {
      labels: CLASS_LABEL, cdgPriceEuros: cdgPrices(),
      vehicles: list.map((v) => {
        const r = classifyVehicle(v, { learned: rules });
        return {
          id: v.id, plate: v.plate, make: v.make, model: v.model, seats: v.seats, fuel: v.fuel, firstRegistrationAt: v.firstRegistrationAt,
          category: v.category, code: v.classCode, reasons: v.classReasons, candidates: r.candidates, suggestion: r.category,
          driver: v.driver ? `${v.driver.firstName} ${v.driver.lastName}` : null, company: v.company?.name ?? null,
        };
      }),
    };
  }

  @Post("preview")
  preview(@Body() body: unknown) { return preview(this.prisma, body); }

  @Post(":id")
  @AdminOnly()
  async decide(@Req() req: { admin: AdminIdentity }, @Param("id") id: string, @Body() body: unknown) {
    const b = parse(z.object({
      category: z.enum(CATEGORIES), code: z.enum(CLASS_CODES as [ClassCode, ...ClassCode[]]).nullable().optional(),
      reason: z.string().trim().min(3).max(300), remember: z.boolean().default(false),
    }).strict(), body);
    const v = await this.prisma.vehicle.findUnique({ where: { id } });
    if (!v) throw new HttpException("Véhicule introuvable", 404);
    if (b.remember && !b.code) throw new HttpException("Choisissez la gamme à retenir pour ce modèle", 422);
    await this.prisma.$transaction(async (tx) => {
      await tx.vehicle.update({ where: { id }, data: { category: b.category, classCode: b.code ?? v.classCode, classStatus: "CONFIRMED", classReasons: [], classBy: req.admin.actor, classAt: new Date() } });
      if (b.remember && b.code) {
        const make = normalizeMake(v.make), model = normalizeModel(v.model);
        await tx.vehicleModelRule.upsert({ where: { make_model: { make, model } }, create: { make, model, code: b.code, createdBy: req.admin.actor }, update: { code: b.code, createdBy: req.admin.actor } });
      }
      await tx.auditLog.create({ data: {
        actor: req.admin.actor, action: "vehicle.class_decided", entity: "Vehicle", entityId: id,
        data: { from: { category: v.category, code: v.classCode, status: v.classStatus }, to: { category: b.category, code: b.code ?? v.classCode }, reason: b.reason, remember: b.remember },
      } });
    });
    return { category: b.category, classStatus: "CONFIRMED" };
  }
}

/** Société : aperçu du classement avant d'enregistrer un véhicule (aucune écriture). */
@Controller("company/vehicle-class")
@UseGuards(CompanyGuard)
export class CompanyVehicleClassController {
  constructor(@Inject(PrismaService) private prisma: PrismaService) {}
  @Post("preview")
  preview(@Body() body: unknown) { return preview(this.prisma, body); }
}
