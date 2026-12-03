import { Body, Controller, Get, HttpException, Inject, Injectable, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { monthBounds } from "./hotel-portal";
import { parse } from "./http";
import { money } from "./messages";
import { NotificationsService } from "./notifications";
import { giveBackPenaltyCents } from "./penalties";
import { minutesBefore, PenaltiesService } from "./penalties.service";
import { PrismaService } from "./prisma";
import { AdminGuard, AdminOnly, FinanceAccess, type AdminIdentity } from "./security";
import { WebhooksService } from "./webhooks.service";
import { sosSteps } from "./sos";

/**
 * Secours externe (choix de l'utilisateur, nov. 2026) : quand aucun chauffeur CliCab ne peut honorer une course, la tour commande
 * un Uber, un Bolt, un taxi… pour respecter l'engagement pris envers le client, et saisit ici le coût réel.
 *  - surcoût = coût réel − ce que la course aurait payé au chauffeur CliCab (jamais négatif) ;
 *  - chauffeur fautif (désigné par un humain, jamais automatiquement) : il rembourse le surcoût réel, plafonné par le barème
 *    de pénalités (choix de l'utilisateur) ; s'il avait rendu la mission, sa pénalité est ramenée à ce montant ;
 *  - course sans coupable : le surcoût reste à la charge de CliCab (pas de réserve dans les prix, choix de l'utilisateur).
 * La course est close comme terminée ; sa « rémunération transport » devient le coût du secours (la contribution reste juste).
 * Aucun encaissement réel : les pénalités sont déduites des relevés (paiements à construire, étape 4).
 */
export const COVER_PROVIDERS = ["UBER", "BOLT", "TAXI", "VTC", "OTHER"] as const;
export const PROVIDER_LABEL: Record<(typeof COVER_PROVIDERS)[number], string> = { UBER: "Uber", BOLT: "Bolt", TAXI: "Taxi", VTC: "Autre VTC", OTHER: "Autre" };
const OPEN = ["DISPATCHING", "ASSIGNED", "EN_ROUTE", "ARRIVED"] as const;

/** Partage du surcoût : part du chauffeur fautif (plafonnée) et reste à la charge de CliCab. */
export function coverSplit(costCents: number, originalNetCents: number, capCents: number | null) {
  const surchargeCents = Math.max(0, costCents - originalNetCents);
  const driverShareCents = capCents == null ? 0 : Math.min(surchargeCents, Math.max(0, capCents));
  return { surchargeCents, driverShareCents, platformCents: surchargeCents - driverShareCents };
}

const CoverSchema = z.object({
  provider: z.enum(COVER_PROVIDERS),
  costCents: z.number().int().min(0).max(5_000_00),
  faultDriverId: z.string().uuid().nullable().optional(),
  note: z.string().trim().max(500).optional(),
}).strict();

@Injectable()
export class ExternalCoverService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(PenaltiesService) private penalties: PenaltiesService,
    @Inject(NotificationsService) private notif: NotificationsService,
    @Inject(WebhooksService) private webhooks: WebhooksService,
  ) {}

  /** Verrou SOS (sos.ts) : étapes faites ou non pour cette course. */
  async gate(rideId: string, now = new Date()) {
    const ride = await this.prisma.ride.findUnique({ where: { id: rideId }, include: { events: { select: { type: true, payload: true } } } });
    if (!ride) throw new HttpException("Course introuvable", 404);
    return sosSteps(ride, now);
  }

  /** Déclaration du dispatcheur : chauffeurs CliCab appelés (nombre), ou chauffeur attribué injoignable. Tracée à son nom. */
  async declare(rideId: string, admin: AdminIdentity, body: unknown) {
    const b = parse(z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("CALLS"), count: z.number().int().min(1).max(100), note: z.string().trim().max(300).optional() }).strict(),
      z.object({ kind: z.literal("UNREACHABLE"), note: z.string().trim().min(3).max(300) }).strict(),
    ]), body);
    const ride = await this.prisma.ride.findUnique({ where: { id: rideId }, select: { status: true, driverId: true } });
    if (!ride) throw new HttpException("Course introuvable", 404);
    if (b.kind === "CALLS" && ride.status !== "DISPATCHING") throw new HttpException("Les appels se déclarent sur une course sans chauffeur", 409);
    if (b.kind === "UNREACHABLE" && (!ride.driverId || !["ASSIGNED", "EN_ROUTE", "ARRIVED"].includes(ride.status))) throw new HttpException("Aucun chauffeur attribué à cette course", 409);
    const payload = b.kind === "CALLS" ? { count: b.count, note: b.note ?? null } : { driverId: ride.driverId, note: b.note };
    await this.prisma.rideEvent.create({ data: { rideId, type: b.kind === "CALLS" ? "sos.calls_declared" : "sos.driver_unreachable", actor: admin.actor, payload } });
    return this.gate(rideId);
  }

  /** Chauffeurs qui peuvent être désignés fautifs : celui qui a la mission, et ceux qui l'ont rendue (pénalité non annulée). */
  async suspects(rideId: string) {
    const ride = await this.prisma.ride.findUnique({ where: { id: rideId }, include: { driver: true } });
    if (!ride) throw new HttpException("Course introuvable", 404);
    const pens = await this.prisma.driverPenalty.findMany({ where: { rideId, kind: "GIVE_BACK", waivedAt: null }, include: { driver: true }, orderBy: { createdAt: "desc" } });
    const list: { driverId: string; name: string; why: string; scaleCents: number }[] = [];
    if (ride.driver && (OPEN as readonly string[]).includes(ride.status) && ride.status !== "DISPATCHING")
      list.push({ driverId: ride.driver.id, name: `${ride.driver.firstName} ${ride.driver.lastName}`, why: "a la mission et ne l'assure pas", scaleCents: giveBackPenaltyCents(ride.driverNetCents, minutesBefore(ride)) });
    for (const p of pens) if (!list.some((x) => x.driverId === p.driverId))
      list.push({ driverId: p.driverId, name: `${p.driver.firstName} ${p.driver.lastName}`, why: "a rendu la mission", scaleCents: p.amountCents });
    return { status: ride.status, originalNetCents: ride.driverNetCents, suspects: list, providers: PROVIDER_LABEL, gate: await this.gate(rideId) };
  }

  async record(rideId: string, admin: AdminIdentity, body: unknown) {
    const b = parse(CoverSchema, body);
    const notices: (() => Promise<void>)[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      const ride = await tx.ride.findUnique({ where: { id: rideId }, include: { externalCover: true } });
      if (!ride) throw new HttpException("Course introuvable", 404);
      if (ride.externalCover) throw new HttpException("Un secours est déjà enregistré pour cette course", 409);
      if (!(OPEN as readonly string[]).includes(ride.status)) throw new HttpException(`Secours impossible : course à l'étape ${ride.status}`, 409);
      // Verrou SOS : vérifié ici aussi (le bouton grisé de la tour ne suffit pas).
      const g = sosSteps({ ...ride, events: await tx.rideEvent.findMany({ where: { rideId }, select: { type: true, payload: true } }) });
      if (!g.unlocked) throw new HttpException({ message: `SOS verrouillé : ${g.steps.filter((x) => !x.done).map((x) => x.label).join(" ; ")}`, missing: g.steps.filter((x) => !x.done).map((x) => x.key) }, 409);
      const originalNetCents = ride.driverNetCents;
      let cap: number | null = null, penaltyId: string | null = null, scaleCents: number | null = null;
      if (b.faultDriverId) {
        const holds = ride.driverId === b.faultDriverId && ride.status !== "DISPATCHING";
        const gaveBack = await tx.driverPenalty.findFirst({ where: { rideId, driverId: b.faultDriverId, kind: "GIVE_BACK", waivedAt: null }, orderBy: { createdAt: "desc" } });
        if (!holds && !gaveBack) throw new HttpException("Ce chauffeur n'a ni la mission ni ne l'a rendue : il ne peut pas être désigné fautif", 422);
        scaleCents = gaveBack ? gaveBack.amountCents : giveBackPenaltyCents(originalNetCents, minutesBefore(ride));
        cap = scaleCents;
        const split = coverSplit(b.costCents, originalNetCents, cap);
        if (gaveBack) {
          // Pénalité déjà comptée à la restitution : ramenée au surcoût réel (jamais augmentée).
          await tx.driverPenalty.update({ where: { id: gaveBack.id }, data: { amountCents: split.driverShareCents } });
          penaltyId = gaveBack.id;
          const ref = ride.ref, from = gaveBack.amountCents, to = split.driverShareCents, d = b.faultDriverId;
          if (from !== to) notices.push(() => this.notif.toDriver(d, { type: "PENALTY_ADJUSTED", title: `Pénalité · R-${ref}`, body: `Votre pénalité pour la mission R-${ref} est ramenée de ${money(from)} à ${money(to)} : le surcoût réel du transport de remplacement.`, data: { amountCents: to } }));
        } else {
          const applied = await this.penalties.apply(tx, b.faultDriverId, ride, "ABANDONED", minutesBefore(ride), split.driverShareCents);
          penaltyId = applied.penaltyId;
          const ref = ride.ref, d = b.faultDriverId;
          notices.push(() => this.penalties.tell(d, ref, "ABANDONED", applied));
        }
      }
      const split = coverSplit(b.costCents, originalNetCents, cap);
      // Un autre chauffeur avait la mission sans être fautif (ex. panne prouvée) : il est prévenu qu'elle lui est retirée.
      if (ride.driverId && ride.driverId !== b.faultDriverId && ride.status !== "DISPATCHING") {
        const d = ride.driverId, ref = ride.ref;
        notices.push(() => this.notif.toDriver(d, { type: "RIDE_WITHDRAWN", title: `Mission R-${ref} retirée`, body: `La tour de contrôle a confié la mission R-${ref} à un autre transport. Vous n'avez plus à l'assurer.`, data: { rideId } }));
      }
      const res = await tx.ride.updateMany({
        where: { id: rideId, version: ride.version },
        data: { status: "COMPLETED", driverId: null, vehicleId: null, driverNetCents: b.costCents, version: { increment: 1 } },
      });
      if (res.count !== 1) throw new HttpException("La course vient de changer, réessayez", 409);
      await tx.dispatchOffer.updateMany({ where: { rideId, status: "PENDING" }, data: { status: "CANCELLED" } });
      const cover = await tx.externalCover.create({ data: {
        rideId, provider: b.provider, costCents: b.costCents, originalNetCents, surchargeCents: split.surchargeCents,
        faultDriverId: b.faultDriverId ?? null, penaltyId, scaleCents, note: b.note, createdBy: admin.actor,
      } });
      await tx.rideEvent.create({ data: { rideId, type: "ride.external_cover", actor: admin.actor, payload: { provider: b.provider, costCents: b.costCents, originalNetCents, ...split, faultDriverId: b.faultDriverId ?? null } } });
      await tx.auditLog.create({ data: { actor: admin.actor, action: "ride.external_cover", entity: "Ride", entityId: rideId, data: { provider: b.provider, costCents: b.costCents, ...split, faultDriverId: b.faultDriverId ?? null, scaleCents } } });
      await this.webhooks.enqueue(tx, rideId, "ride.completed");
      return { id: cover.id, ...split, originalNetCents, scaleCents };
    });
    for (const n of notices) await n().catch(() => {});
    return result;
  }

  /** Bilan du mois (heure de Paris) : coût des secours, surcoût, récupéré sur les chauffeurs fautifs, reste à la charge de CliCab. */
  async report(month?: string) {
    const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 7);
    const { from, to } = monthBounds(m);
    const covers = await this.prisma.externalCover.findMany({ where: { createdAt: { gte: from, lt: to } }, include: { ride: { select: { ref: true, pickupAt: true, priceCents: true } } }, orderBy: { createdAt: "asc" } });
    const pens = await this.prisma.driverPenalty.findMany({ where: { id: { in: covers.map((c) => c.penaltyId).filter((x): x is string => !!x) } }, include: { driver: { select: { firstName: true, lastName: true } } } });
    const byId = new Map(pens.map((p) => [p.id, p]));
    const rows = covers.map((c) => {
      const p = c.penaltyId ? byId.get(c.penaltyId) : undefined;
      // Pénalité annulée par l'équipe (justificatif) : plus rien à récupérer.
      const recovered = p && !p.waivedAt ? Math.min(p.amountCents, c.surchargeCents) : 0;
      return {
        id: c.id, ref: c.ride.ref, pickupAt: c.ride.pickupAt, provider: c.provider, priceCents: c.ride.priceCents, costCents: c.costCents,
        originalNetCents: c.originalNetCents, surchargeCents: c.surchargeCents, recoveredCents: recovered, platformCents: c.surchargeCents - recovered,
        faultDriver: p ? `${p.driver.firstName} ${p.driver.lastName}` : null, waived: !!p?.waivedAt, note: c.note, createdBy: c.createdBy,
      };
    });
    const sum = (k: "costCents" | "surchargeCents" | "recoveredCents" | "platformCents") => rows.reduce((s, r) => s + r[k], 0);
    return { month: m, rows, totals: { count: rows.length, costCents: sum("costCents"), surchargeCents: sum("surchargeCents"), recoveredCents: sum("recoveredCents"), platformCents: sum("platformCents") } };
  }
}

@Controller("admin")
@UseGuards(AdminGuard)
export class AdminExternalCoverController {
  constructor(@Inject(ExternalCoverService) private covers: ExternalCoverService) {}

  @Get("rides/:id/cover")
  suspects(@Param("id") id: string) { return this.covers.suspects(id); }

  @Post("rides/:id/sos/declare")
  declare(@Req() req: { admin: AdminIdentity }, @Param("id") id: string, @Body() body: unknown) { return this.covers.declare(id, req.admin, body); }

  @Post("rides/:id/cover")
  @AdminOnly()
  record(@Req() req: { admin: AdminIdentity }, @Param("id") id: string, @Body() body: unknown) { return this.covers.record(id, req.admin, body); }

  @Get("covers")
  @FinanceAccess()
  report(@Query("month") month?: string) { return this.covers.report(month); }
}
