import { Body, Controller, Get, HttpException, Inject, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { b2cCommissionRate, CHANNELS, ContractSchema, contributionCents, variableCostCents, variableCostsConfigured } from "./channels";
import { monthBounds } from "./hotel-portal";
import { parse } from "./http";
import { PrismaService } from "./prisma";
import { AdminGuard, AdminOnly, FinanceAccess, type AdminIdentity } from "./security";

/** Statuts facturables : course faite, ou client absent (facturé selon le barème). */
const BILLED = ["COMPLETED", "NO_SHOW"] as const;
const CANCELLED = ["CANCELLED_BY_CLIENT", "CANCELLED_BY_PARTNER", "REFUNDED"];

/**
 * Courses déficitaires (contribution < 0) des 30 derniers jours et à venir, non encore vues par la tour.
 * Causes possibles : revenu minimal du chauffeur au-dessus du prix, grille B2B mal saisie, prime électrique, coûts variables.
 */
export async function deficitRides(prisma: PrismaService) {
  const ids = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT r.id FROM "Ride" r
    WHERE r."priceCents" - r."driverNetCents" - CASE WHEN r.channel = 'B2C' THEN ${variableCostCents("B2C")} ELSE ${variableCostCents("B2B")} END < 0
      AND r.status::text NOT IN (${Prisma.join(CANCELLED)})
      AND r."pickupAt" > now() - interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM "RideEvent" e WHERE e."rideId" = r.id AND e.type = 'contribution.acknowledged')
    ORDER BY r."pickupAt" ASC LIMIT 200`);
  if (!ids.length) return [];
  const rides = await prisma.ride.findMany({ where: { id: { in: ids.map((r) => r.id) } }, include: { booking: { include: { partner: true } } }, orderBy: { pickupAt: "asc" } });
  return rides.map((r) => ({
    reason: "DEFICIT" as const, rideId: r.id, ref: r.ref, pickupAt: r.pickupAt, pickup: r.pickupAddress, partner: r.booking.partner?.name,
    channel: r.channel, priceCents: r.priceCents, driverNetCents: r.driverNetCents, variableCostCents: variableCostCents(r.channel), contributionCents: contributionCents(r),
  }));
}

@Controller("admin/channels")
@UseGuards(AdminGuard)
export class AdminChannelsController {
  constructor(@Inject(PrismaService) private prisma: PrismaService) {}

  /** Réglages en vigueur, pour l'affichage de la tour (aucun secret). */
  @Get("settings")
  @FinanceAccess()
  settings() {
    return {
      b2cCommissionPercent: Math.round(b2cCommissionRate() * 1000) / 10,
      variableCostCents: { B2C: variableCostCents("B2C"), B2B: variableCostCents("B2B") },
      variableCostsConfigured: variableCostsConfigured(),
    };
  }

  /**
   * Tableau par canal du mois (heure de Paris) : courses facturables, ventes, rémunération des chauffeurs, marge brute,
   * coûts variables, contribution (formules du document 02). Montants sans traitement de TVA.
   */
  @Get("report")
  @FinanceAccess()
  async report(@Query("month") month?: string, @Query("test") test?: string) {
    const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 7);
    const { from, to } = monthBounds(m);
    const rides = await this.prisma.ride.findMany({
      where: {
        status: { in: [...BILLED] }, pickupAt: { gte: from, lt: to },
        // Courses réelles seulement (clé d'API de production), sauf demande explicite (serveur de test, où tout est en essai).
        ...(test === "1" ? {} : { events: { some: { type: "booking.confirmed", payload: { path: ["sandbox"], equals: false } } } }),
      },
      select: { channel: true, priceCents: true, driverNetCents: true },
    });
    const by = Object.fromEntries(CHANNELS.map((c) => [c, { rides: 0, salesCents: 0, driverCents: 0, marginCents: 0, variableCents: 0, contributionCents: 0, deficitRides: 0 }]));
    for (const r of rides) {
      const t = by[r.channel];
      const contrib = contributionCents(r);
      t.rides++; t.salesCents += r.priceCents; t.driverCents += r.driverNetCents; t.marginCents += r.priceCents - r.driverNetCents;
      t.variableCents += variableCostCents(r.channel); t.contributionCents += contrib; if (contrib < 0) t.deficitRides++;
    }
    const total = { rides: 0, salesCents: 0, driverCents: 0, marginCents: 0, variableCents: 0, contributionCents: 0, deficitRides: 0 };
    for (const c of CHANNELS) for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += by[c][k];
    return { month: m, includesTest: test === "1", channels: by, total, variableCostsConfigured: variableCostsConfigured() };
  }

  /** Canal d'un donneur d'ordre : s'applique aux devis suivants, jamais aux courses déjà chiffrées. */
  @Post("partners/:id")
  @AdminOnly()
  async setChannel(@Req() req: { admin: AdminIdentity }, @Param("id") id: string, @Body() body: unknown) {
    const { channel } = parse(z.object({ channel: z.enum(CHANNELS) }).strict(), body);
    const res = await this.prisma.partner.updateMany({ where: { id }, data: { channel } });
    if (res.count !== 1) throw new HttpException("Partenaire introuvable", 404);
    await this.prisma.auditLog.create({ data: { actor: req.admin.actor, action: "partner.channel", entity: "Partner", entityId: id, data: { channel } } });
    return { channel };
  }

  /** HopCab Trip (Booking.com et toute autre plateforme de voyage) : voitures haut de gamme seulement, nom « HopCab Trip » côté chauffeur. Prochains devis. */
  @Post("partners/:id/trip")
  @AdminOnly()
  async setTrip(@Req() req: { admin: AdminIdentity }, @Param("id") id: string, @Body() body: unknown) {
    const { trip } = parse(z.object({ trip: z.boolean() }).strict(), body);
    const res = await this.prisma.partner.updateMany({ where: { id }, data: { trip } });
    if (res.count !== 1) throw new HttpException("Partenaire introuvable", 404);
    await this.prisma.auditLog.create({ data: { actor: req.admin.actor, action: "partner.trip", entity: "Partner", entityId: id, data: { trip } } });
    return { trip };
  }

  @Get("partners/:id/contracts")
  @AdminOnly()
  async contracts(@Param("id") id: string) {
    const list = await this.prisma.partnerContract.findMany({ where: { partnerId: id }, orderBy: { version: "desc" } });
    const now = Date.now();
    const active = list.filter((c) => c.validFrom.getTime() <= now).sort((a, b) => b.validFrom.getTime() - a.validFrom.getTime() || b.version - a.version)[0];
    return list.map((c) => ({
      id: c.id, version: c.version, validFrom: c.validFrom, active: c.id === active?.id,
      commissionPercent: c.commissionRate == null ? null : Math.round(Number(c.commissionRate) * 1000) / 10,
      priceMultiplier: c.priceMultiplier == null ? null : Number(c.priceMultiplier),
      grid: c.grid, notes: c.notes, createdBy: c.createdBy, createdAt: c.createdAt,
    }));
  }

  /** Nouvelle version de contrat B2B (les versions précédentes restent, pour la trace des courses déjà chiffrées). */
  @Post("partners/:id/contracts")
  @AdminOnly()
  async addContract(@Req() req: { admin: AdminIdentity }, @Param("id") id: string, @Body() body: unknown) {
    const b = parse(ContractSchema, body);
    const partner = await this.prisma.partner.findUnique({ where: { id }, select: { channel: true } });
    if (!partner) throw new HttpException("Partenaire introuvable", 404);
    if (partner.channel !== "B2B") throw new HttpException("Un contrat ne s'applique qu'à un donneur d'ordre B2B", 409);
    const bad = b.grid.find((g) => g.driverCents > g.clientCents);
    if (bad) throw new HttpException(`Grille : le prix chauffeur dépasse le prix client (${bad.fromZone} → ${bad.toZone}, ${bad.category})`, 422);
    const created = await this.prisma.$transaction(async (tx) => {
      const last = await tx.partnerContract.findFirst({ where: { partnerId: id }, orderBy: { version: "desc" }, select: { version: true } });
      const c = await tx.partnerContract.create({
        data: {
          partnerId: id, version: (last?.version ?? 0) + 1, validFrom: new Date(b.validFrom),
          commissionRate: b.commissionPercent == null ? null : b.commissionPercent / 100,
          priceMultiplier: b.priceMultiplier ?? null, grid: b.grid as any, notes: b.notes, createdBy: req.admin.actor,
        },
      });
      await tx.auditLog.create({ data: { actor: req.admin.actor, action: "partner.contract", entity: "Partner", entityId: id, data: { version: c.version, validFrom: b.validFrom, rows: b.grid.length } } });
      return c;
    });
    return { id: created.id, version: created.version };
  }

  /** Course déficitaire vue par la tour : motif obligatoire, l'alerte disparaît (trace dans l'historique de la course). */
  @Post("deficit/:rideId/ack")
  async ackDeficit(@Req() req: { admin: AdminIdentity }, @Param("rideId") rideId: string, @Body() body: unknown) {
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }).strict(), body);
    const ride = await this.prisma.ride.findUnique({ where: { id: rideId }, select: { id: true } });
    if (!ride) throw new HttpException("Course introuvable", 404);
    await this.prisma.rideEvent.create({ data: { rideId, type: "contribution.acknowledged", actor: req.admin.actor, payload: { reason } } });
    return { ok: true };
  }
}

