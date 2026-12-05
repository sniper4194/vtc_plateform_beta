import { z } from "zod";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import { Prisma, Ride, RideStatus } from "@prisma/client";
import { canTransition } from "@vtc/shared";
import { checkBid, driverPriceNow, tripPrices, tripPricingConfig, tripRuleApplies } from "./trip-pricing";
import { ecoBonusCents } from "./eco";
import { acceptanceMessage } from "./messages";
import { fmtDateTime, NotificationsService } from "./notifications";
import { minutesBefore, PenaltiesService } from "./penalties.service";
import { PrismaService } from "./prisma";
import { effectivePickup, NO_SHOW_WAIT_MIN, noShowAllowedAt, noShowMinProofs } from "./metrics";
import { firstCompliant } from "./vehicle-rules";
import { isAtRisk } from "./guarantee";
import { fatigueBlocks, planningConfig, PlannedRide, returnMatch, Slot } from "./planning";
import { haversineKm } from "./zones";
import { assertAirportBadge, driversWithBadge, needsAirportBadge } from "./airport-badge";
import { assertCardTerminal, driversWithTerminal } from "./card-terminal";
import { WEBHOOK_BY_STATUS } from "./views";
import { WebhooksService } from "./webhooks.service";
import { grantReferralReward } from "./referral-rewards";

import type { AdminIdentity } from "./security";

type Tx = Prisma.TransactionClient;

/** Ordre des étapes pour la correction par la tour : « client absent » se place après « sur place ». */
export const REVERT_RANK: Record<string, number> = { ASSIGNED: 1, EN_ROUTE: 2, ARRIVED: 3, IN_PROGRESS: 4, NO_SHOW: 4, COMPLETED: 5 };

export const DISPATCH = {
  maxRounds: 3,
  urgentWithinMin: 120,
  urgentTtlSec: 60,
  normalTtlSec: 300,
  retryDelaySec: 60,
  maxOffersPerRound: 20,
  bufferMin: 30, // marge entre deux courses d'un même chauffeur
  noShowWaitMin: NO_SHOW_WAIT_MIN,
};
const ACTIVE: RideStatus[] = ["ASSIGNED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"];

export { immediateWindowMin } from "./queue-rules";
import { immediateWindowMin, queueHolds } from "./queue-rules";
/** Nombre maximum de courses examinées pour la liste « À attribuer » d'un chauffeur (les plus proches dans le temps). */
const OPEN_RIDES_SCAN = 60;

export const ON_BOARD_ISSUES = ["DECLINED", "REFUSED", "TERMINAL", "OTHER"] as const;
export const OnBoardPaymentSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("PAID") }).strict(),
  z.object({ status: z.literal("ISSUE"), reason: z.enum(ON_BOARD_ISSUES), note: z.string().trim().max(300).optional() }).strict(),
]);
export type OnBoardPaymentInput = z.infer<typeof OnBoardPaymentSchema>;

export type DriverAction = "en-route" | "arrived" | "start" | "complete" | "no-show";
const ACTIONS: Record<DriverAction, [RideStatus, RideStatus]> = {
  "en-route": ["ASSIGNED", "EN_ROUTE"],
  arrived: ["EN_ROUTE", "ARRIVED"],
  start: ["ARRIVED", "IN_PROGRESS"],
  complete: ["IN_PROGRESS", "COMPLETED"],
  "no-show": ["ARRIVED", "NO_SHOW"],
};

@Injectable()
export class DispatchService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(WebhooksService) private webhooks: WebhooksService,
    @Inject(NotificationsService) private notif: NotificationsService,
    @Inject(PenaltiesService) private penalties: PenaltiesService,
  ) {}

  // ---------- helpers ----------
  async event(db: Tx | PrismaService, rideId: string, type: string, actor: string, payload?: object) {
    await db.rideEvent.create({ data: { rideId, type, actor, payload: payload as any } });
  }

  private window(r: Pick<Ride, "pickupAt" | "durationMin" | "flightDelayMin">) {
    const start = effectivePickup(r.pickupAt, r.flightDelayMin).getTime();
    return { start, end: start + (r.durationMin + DISPATCH.bufferMin) * 60_000 };
  }

  /** Créneau occupé par une mission (prise en charge effective → arrivée + marge). */
  slotOf(r: Pick<Ride, "pickupAt" | "durationMin" | "flightDelayMin">): Slot { return this.window(r); }

  /** Missions des chauffeurs autour de celle-ci (± 48 h), terminées comprises : elles comptent dans le temps de travail. */
  async ridesAround(db: Tx | PrismaService, driverIds: string[], ride: Ride) {
    const p = ride.pickupAt.getTime();
    const rows = await db.ride.findMany({
      where: { driverId: { in: driverIds }, id: { not: ride.id }, status: { in: [...ACTIVE, "COMPLETED"] }, pickupAt: { gte: new Date(p - 48 * 3600_000), lte: new Date(p + 48 * 3600_000) } },
    });
    const by = new Map<string, typeof rows>();
    for (const r of rows) by.set(r.driverId!, [...(by.get(r.driverId!) ?? []), r]);
    return by;
  }

  /** Garde-fou fatigue : vrai si cette mission ferait dépasser le maximum d'heures de mission sur 24 h. */
  async fatigueBlocked(db: Tx | PrismaService, driverId: string, ride: Ride) {
    const mine = (await this.ridesAround(db, [driverId], ride)).get(driverId) ?? [];
    return fatigueBlocks(mine.map((r) => this.slotOf(r)), this.slotOf(ride));
  }

  /** Missions prévues d'un chauffeur, vues comme des points d'arrivée (pour repérer les missions de retour). */
  planned(rides: Ride[]): PlannedRide[] {
    return rides.filter((r) => ACTIVE.includes(r.status)).map((r) => ({
      ref: r.ref, dropLat: r.dropoffLat, dropLng: r.dropoffLng, endAt: effectivePickup(r.pickupAt, r.flightDelayMin).getTime() + r.durationMin * 60_000,
    }));
  }

  private async overlappingDrivers(db: Tx | PrismaService, driverIds: string[], ride: Ride) {
    if (!driverIds.length) return new Set<string>();
    const window = this.window(ride);
    const others = await db.ride.findMany({
      where: {
        driverId: { in: driverIds }, status: { in: ACTIVE }, id: { not: ride.id },
        pickupAt: { gte: new Date(window.start - 24 * 3600_000), lte: new Date(window.end + 24 * 3600_000) },
      },
      select: { driverId: true, pickupAt: true, durationMin: true, flightDelayMin: true },
    });
    const blocked = new Set<string>();
    for (const other of others) {
      const slot = this.window(other);
      if (other.driverId && slot.start < window.end && slot.end > window.start) blocked.add(other.driverId);
    }
    return blocked;
  }

  async hasOverlap(db: Tx | PrismaService, driverId: string, ride: Ride) {
    return (await this.overlappingDrivers(db, [driverId], ride)).has(driverId);
  }

  // ---------- démarrage et tours de dispatch ----------
  async start(rideId: string) {
    await this.round(rideId);
  }

  private async roundsDone(rideId: string) {
    const reset = await this.prisma.rideEvent.findFirst({ where: { rideId, type: "dispatch.reset" }, orderBy: { createdAt: "desc" } });
    return this.prisma.rideEvent.count({ where: { rideId, type: "dispatch.round", ...(reset ? { createdAt: { gt: reset.createdAt } } : {}) } });
  }

  /**
   * Chauffeurs qui peuvent faire cette course : compte actif, véhicule de la catégorie conforme et équipé, badge aéroport,
   * terminal si paiement à bord, pas de chevauchement ni de dépassement du temps de mission, et pas un chauffeur qui l'a
   * refusée ou rendue. Même règle pour le dispatch, la liste « À attribuer » du Radar et l'alerte « course immédiate ».
   * onlyDriverId : limite le calcul à un chauffeur (liste de son Radar).
   */
  async eligibleDrivers(ride: Ride, opts: { requireAvailable: boolean; onlyDriverId?: string; companyId?: string }) {
    const rideId = ride.id;
    // Exclus : ceux qui ont refusé, et ceux qui ont rendu cette mission après l'avoir acceptée.
    const refused = (await this.prisma.dispatchOffer.findMany({ where: { rideId, status: "DECLINED" }, select: { driverId: true } })).map((o) => o.driverId);
    const gaveBack = (await this.prisma.rideEvent.findMany({ where: { rideId, type: "driver.cancelled" }, select: { actor: true } }))
      .map((e) => (e.actor ?? "").replace("driver:", "")).filter(Boolean);
    const declined = [...refused, ...gaveBack];
    const candidates = await this.prisma.driver.findMany({
      where: {
        status: "ACTIVE", ...(opts.requireAvailable ? { availability: "AVAILABLE" as const } : {}), ...(opts.companyId ? { companyId: opts.companyId } : {}),
        id: opts.onlyDriverId ? { equals: opts.onlyDriverId, notIn: declined } : { notIn: declined },
        vehicles: { some: { active: true, category: ride.category } },
      },
      include: { vehicles: true },
    });
    const vehicleOk = candidates.filter((driver) => firstCompliant(driver.vehicles, ride.category, ride.needs, driver, ride.passengers));
    // Prise en charge à l'aéroport : seuls les chauffeurs au badge validé reçoivent l'offre (les autres gardent leurs autres courses).
    const badged = needsAirportBadge(ride) ? await driversWithBadge(this.prisma, vehicleOk.map((d) => d.id)) : null;
    const withBadge = badged ? vehicleOk.filter((d) => badged.has(d.id)) : vehicleOk;
    // Paiement à bord : seuls les chauffeurs équipés d'un terminal reçoivent l'offre.
    const equipped = ride.payOnBoard ? await driversWithTerminal(this.prisma, withBadge.map((d) => d.id)) : null;
    const compliant = equipped ? withBadge.filter((d) => equipped.has(d.id)) : withBadge;
    const overlapping = await this.overlappingDrivers(this.prisma, compliant.map((driver) => driver.id), ride);
    const eligible = compliant.filter((driver) => !overlapping.has(driver.id));
    // Garde-fou fatigue (personne au-delà du maximum d'heures sur 24 h), puis priorité aux chauffeurs pour qui c'est une mission de retour.
    const around = await this.ridesAround(this.prisma, eligible.map((d) => d.id), ride);
    const newSlot = this.slotOf(ride);
    const rested = eligible.filter((d) => !fatigueBlocks((around.get(d.id) ?? []).map((r) => this.slotOf(r)), newSlot));
    return { rested, eligible, around };
  }

  async round(rideId: string): Promise<number> {
    const ride = await this.prisma.ride.findUnique({ where: { id: rideId } });
    if (!ride || ride.status !== "DISPATCHING") return 0;
    // Course prise par une société (gérant de flotte) : c'est elle qui choisit le chauffeur, pas d'offre aux autres.
    if (ride.heldByCompanyId) return 0;
    const done = await this.roundsDone(rideId);
    if (done >= DISPATCH.maxRounds) return 0;
    // Départ d'un aéroport dans moins de 30 min : la file d'attente a la priorité (QueueService), pas de tour d'offres.
    if (await queueHolds(this.prisma, ride)) return 0;

    const { rested, eligible, around } = await this.eligibleDrivers(ride, { requireAvailable: true });
    const start = this.slotOf(ride).start;
    const dist = (d: (typeof rested)[number]) =>
      d.lastLat != null && d.lastLng != null ? haversineKm({ lat: d.lastLat, lng: d.lastLng }, { lat: ride.pickupLat, lng: ride.pickupLng }) : Infinity;
    const gap = new Map(rested.map((d) => [d.id, returnMatch(this.planned(around.get(d.id) ?? []), { pickupLat: ride.pickupLat, pickupLng: ride.pickupLng, startAt: start })?.gapMin ?? Infinity]));
    const chosen = rested.sort((a, b) => (gap.get(a.id)! - gap.get(b.id)!) || dist(a) - dist(b)).slice(0, DISPATCH.maxOffersPerRound);

    const minutesToPickup = (ride.pickupAt.getTime() - Date.now()) / 60_000;
    const ttl = minutesToPickup <= DISPATCH.urgentWithinMin ? DISPATCH.urgentTtlSec : DISPATCH.normalTtlSec;
    const expiresAt = new Date(Date.now() + ttl * 1000);

    await this.prisma.$transaction(async (tx) => {
      for (const d of chosen) {
        await tx.dispatchOffer.upsert({
          where: { rideId_driverId: { rideId, driverId: d.id } },
          create: { rideId, driverId: d.id, expiresAt },
          update: { status: "PENDING", expiresAt },
        });
      }
      await this.event(tx, rideId, "dispatch.round", "system", { round: done + 1, offered: chosen.length, rested: eligible.length - rested.length, returnTrips: chosen.filter((d) => gap.get(d.id)! < Infinity).length });
    });
    for (const d of chosen) this.notif.notifyDriver(d.id, `${fmtDateTime(ride.pickupAt)} · ${ride.pickupAddress} → ${ride.dropoffAddress}`, { rideId });
    return chosen.length;
  }

  /** À exécuter périodiquement : expire les offres, relance ou signale l'épuisement. */
  async sweep(now = new Date()) {
    await this.penalties.sweep(now);
    await this.prisma.dispatchOffer.updateMany({ where: { status: "PENDING", expiresAt: { lte: now } }, data: { status: "EXPIRED" } });
    const stalled = await this.prisma.ride.findMany({
      where: { status: "DISPATCHING", heldByCompanyId: null, offers: { none: { status: "PENDING" } } },
    });
    for (const ride of stalled) {
      const done = await this.roundsDone(ride.id);
      if (done >= DISPATCH.maxRounds) {
        const flagged = await this.prisma.rideEvent.findFirst({ where: { rideId: ride.id, type: "dispatch.exhausted" } });
        if (!flagged) await this.event(this.prisma, ride.id, "dispatch.exhausted", "system", { rounds: done });
        continue;
      }
      const last = await this.prisma.rideEvent.findFirst({ where: { rideId: ride.id, type: "dispatch.round" }, orderBy: { createdAt: "desc" } });
      if (last && now.getTime() - last.createdAt.getTime() < DISPATCH.retryDelaySec * 1000) continue;
      await this.round(ride.id);
    }
    await this.guarantee(now);
    await this.broadcastImmediate(now);
  }

  /**
   * Garantie de prise en charge : une mission encore sans chauffeur à l'approche de la prise en charge est relancée auprès de tous
   * (si elle n'a pas déjà épuisé ses tours), le partenaire est averti (webhook « booking.at_risk ») et la tour de contrôle alertée. Une seule fois.
   */
  private async guarantee(now: Date) {
    const open = await this.prisma.ride.findMany({ where: { status: "DISPATCHING", events: { none: { type: "dispatch.at_risk" } } } });
    for (const ride of open) {
      if (!isAtRisk(effectivePickup(ride.pickupAt, ride.flightDelayMin), now)) continue;
      const exhausted = await this.prisma.rideEvent.findFirst({ where: { rideId: ride.id, type: "dispatch.exhausted" }, select: { id: true } });
      await this.prisma.$transaction(async (tx) => {
        await this.event(tx, ride.id, "dispatch.at_risk", "system", { relaunched: !exhausted });
        if (!exhausted) await this.event(tx, ride.id, "dispatch.reset", "system", { reason: "garantie de prise en charge" });
        await this.webhooks.enqueue(tx, ride.id, "booking.at_risk");
      });
    }
  }

  /**
   * Radar « À attribuer » : courses encore sans chauffeur que CE chauffeur peut faire (même règle que le dispatch, sauf
   * qu'il n'a pas besoin d'être en ligne pour les voir). Les plus proches dans le temps d'abord.
   */
  async openRidesFor(driverId: string, now = new Date()) {
    const rides = await this.prisma.ride.findMany({
      where: { status: "DISPATCHING", driverId: null, heldByCompanyId: null, pickupAt: { gt: new Date(now.getTime() - 15 * 60_000) } },
      include: { booking: { include: { partner: true } }, offers: { where: { driverId, status: "PENDING", expiresAt: { gt: now } }, select: { id: true, expiresAt: true } } },
      orderBy: { pickupAt: "asc" },
      take: OPEN_RIDES_SCAN,
    });
    const out: typeof rides = [];
    for (const ride of rides) {
      // Course réservée à la file d'attente de l'aéroport : visible seulement par le chauffeur à qui la file la propose.
      if (!ride.offers.length && (await queueHolds(this.prisma, ride, now))) continue;
      const { rested } = await this.eligibleDrivers(ride, { requireAvailable: false, onlyDriverId: driverId });
      if (rested.length) out.push(ride);
    }
    return out;
  }

  /** « Je prends » depuis la liste À attribuer : mêmes contrôles que l'acceptation d'une offre (claim). */
  async take(driverId: string, rideId: string) {
    await this.prisma.$transaction(async (tx) => {
      const ride = await tx.ride.findUnique({ where: { id: rideId } });
      if (!ride) throw new HttpException("Course introuvable", 404);
      const driver = await tx.driver.findUnique({ where: { id: driverId }, select: { status: true } });
      if (driver?.status !== "ACTIVE") throw new HttpException("Compte non actif", 403);
      const declined = await tx.dispatchOffer.findFirst({ where: { rideId, driverId, status: "DECLINED" }, select: { id: true } });
      const gaveBack = await tx.rideEvent.findFirst({ where: { rideId, type: "driver.cancelled", actor: `driver:${driverId}` }, select: { id: true } });
      if (declined || gaveBack) throw new HttpException("Vous avez déjà refusé ou rendu cette course", 409);
      if (ride.status !== "DISPATCHING" || ride.driverId) throw new HttpException("Course déjà attribuée", 409);
      await this.assertQueueTurn(tx, ride, driverId);
      await this.claim(tx, ride, driverId, `driver:${driverId}`);
    });
    await this.confirmToDriver(driverId, rideId, false);
  }

  /**
   * Proposition de prix sur une course HopCab Trip (règle de l'utilisateur du 04/12/2026, voir trip-pricing.ts) :
   * mêmes contrôles que « Je prends » ; acceptée automatiquement si HopCab garde la marge minimale, sinon refusée (l'essai compte).
   * Une proposition acceptée attribue la course dans la même transaction : si l'attribution échoue, l'essai n'est pas compté.
   */
  async bid(driverId: string, rideId: string, amountCents: number) {
    const cfg = tripPricingConfig();
    const out = await this.prisma.$transaction(async (tx) => {
      // Verrous dans le même ordre que l'attribution (chauffeur puis course) : deux essais simultanés ne se doublent pas.
      await tx.$queryRaw`SELECT id FROM "Driver" WHERE id = ${driverId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Ride" WHERE id = ${rideId} FOR UPDATE`;
      const ride = await tx.ride.findUnique({ where: { id: rideId } });
      if (!ride) throw new HttpException("Course introuvable", 404);
      if (!tripRuleApplies(ride, cfg)) throw new HttpException("Les propositions de prix ne sont ouvertes que sur les courses HopCab Trip", 409);
      const driver = await tx.driver.findUnique({ where: { id: driverId }, select: { status: true } });
      if (driver?.status !== "ACTIVE") throw new HttpException("Compte non actif", 403);
      const declined = await tx.dispatchOffer.findFirst({ where: { rideId, driverId, status: "DECLINED" }, select: { id: true } });
      const gaveBack = await tx.rideEvent.findFirst({ where: { rideId, type: "driver.cancelled", actor: `driver:${driverId}` }, select: { id: true } });
      if (declined || gaveBack) throw new HttpException("Vous avez déjà refusé ou rendu cette course", 409);
      if (ride.status !== "DISPATCHING" || ride.driverId) throw new HttpException("Course déjà attribuée", 409);
      await this.assertQueueTurn(tx, ride, driverId);
      const used = await tx.rideBid.count({ where: { rideId, driverId } });
      if (used >= cfg.maxBids) throw new HttpException(`Vous avez déjà fait vos ${cfg.maxBids} propositions. Vous pouvez encore accepter le prix affiché.`, 409);
      const prices = tripPrices(ride.priceCents, cfg);
      const check = checkBid(amountCents, prices);
      if (check.kind === "too_low") throw new HttpException(`Proposez un montant supérieur au prix affiché, ou acceptez-le.`, 422);
      const accepted = check.kind === "accepted";
      await tx.rideBid.create({ data: { rideId, driverId, amountCents, accepted } });
      await this.event(tx, rideId, accepted ? "ride.bid_accepted" : "ride.bid_refused", `driver:${driverId}`, { amountCents, startCents: prices.startCents, capCents: prices.capCents });
      if (accepted) await this.claim(tx, ride, driverId, `driver:${driverId}`, amountCents);
      return { accepted, remaining: cfg.maxBids - used - 1 };
    });
    if (out.accepted) await this.confirmToDriver(driverId, rideId, false);
    return out;
  }

  /** Propositions déjà faites par ce chauffeur, par course (pour afficher les essais restants). */
  async bidsUsed(driverId: string, rideIds: string[]) {
    if (!rideIds.length) return new Map<string, number>();
    const rows = await this.prisma.rideBid.groupBy({ by: ["rideId"], where: { driverId, rideId: { in: rideIds } }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.rideId, r._count._all]));
  }

  /** File d'attente : tant qu'elle a la main, seul le chauffeur à qui elle propose la course peut la prendre. */
  private async assertQueueTurn(tx: Tx, ride: Ride, driverId: string) {
    if (!(await queueHolds(tx, ride))) return;
    const mine = await tx.dispatchOffer.findFirst({ where: { rideId: ride.id, driverId, status: "PENDING", expiresAt: { gt: new Date() } }, select: { id: true } });
    if (!mine) throw new HttpException("Cette course est d'abord proposée à la file d'attente de l'aéroport", 409);
  }

  /**
   * HopCab Loop : prendre un enchaînement en une seule opération, tout ou rien (« réservation atomique », document 04).
   * Chaque course passe par les mêmes contrôles que « Je prends » ; le contrôle de chevauchement voit les courses déjà prises
   * dans la même opération. Si une seule échoue (déjà attribuée, conflit…), aucune n'est prise.
   */
  async takeMany(driverId: string, rideIds: string[]) {
    const ordered = await this.prisma.ride.findMany({ where: { id: { in: rideIds } }, orderBy: { pickupAt: "asc" }, select: { id: true, ref: true } });
    if (ordered.length !== rideIds.length) throw new HttpException("Course introuvable", 404);
    await this.prisma.$transaction(async (tx) => {
      const driver = await tx.driver.findUnique({ where: { id: driverId }, select: { status: true } });
      if (driver?.status !== "ACTIVE") throw new HttpException("Compte non actif", 403);
      for (const { id, ref } of ordered) {
        const ride = await tx.ride.findUniqueOrThrow({ where: { id } });
        const refused = await tx.dispatchOffer.findFirst({ where: { rideId: id, driverId, status: "DECLINED" }, select: { id: true } })
          ?? await tx.rideEvent.findFirst({ where: { rideId: id, type: "driver.cancelled", actor: `driver:${driverId}` }, select: { id: true } });
        if (refused) throw new HttpException(`R-${ref} : vous avez déjà refusé ou rendu cette course`, 409);
        if (ride.status !== "DISPATCHING" || ride.driverId) throw new HttpException(`R-${ref} vient d'être prise : enchaînement non pris, rien n'a changé`, 409);
        try { await this.assertQueueTurn(tx, ride, driverId); }
        catch (e: any) { throw new HttpException(`R-${ref} : ${e?.message ?? e} (enchaînement non pris, rien n'a changé)`, 409); }
        try { await this.claim(tx, ride, driverId, `driver:${driverId}`); }
        catch (e: any) { throw new HttpException(`R-${ref} : ${e?.message ?? e} (enchaînement non pris, rien n'a changé)`, e?.status ?? 409); }
      }
    }, { timeout: 20_000 });
    for (const { id } of ordered) await this.confirmToDriver(driverId, id, false);
  }

  /**
   * Course immédiate : sans chauffeur à moins de IMMEDIATE_WINDOW_MIN du rendez-vous, elle sonne une fois chez tous les
   * chauffeurs en ligne qui peuvent la faire (choix de l'utilisateur), sans limite de nombre. Le premier qui la prend l'a.
   */
  async broadcastImmediate(now = new Date()) {
    const win = immediateWindowMin();
    if (!win) return 0;
    const rides = await this.prisma.ride.findMany({
      where: {
        status: "DISPATCHING", driverId: null, heldByCompanyId: null,
        pickupAt: { lte: new Date(now.getTime() + win * 60_000), gt: new Date(now.getTime() - 15 * 60_000) },
        events: { none: { type: "dispatch.immediate" } },
      },
    });
    let rang = 0;
    for (const ride of rides) {
      // La file d'attente de l'aéroport passe d'abord ; l'alerte à tous ne part qu'une fois la file épuisée.
      if (await queueHolds(this.prisma, ride, now)) continue;
      const { rested } = await this.eligibleDrivers(ride, { requireAvailable: true });
      await this.event(this.prisma, ride.id, "dispatch.immediate", "system", { notified: rested.length, windowMin: win });
      const mins = Math.max(0, Math.round((ride.pickupAt.getTime() - now.getTime()) / 60_000));
      for (const d of rested) {
        this.notif.notifyDriver(d.id, `Prise en charge dans ${mins} min · ${ride.pickupAddress} → ${ride.dropoffAddress}`, { rideId: ride.id, kind: "immediate" }, "Course immédiate");
        rang++;
      }
    }
    return rang;
  }

  // ---------- gérant de flotte (société) ----------
  /**
   * Courses « à attribuer » qu'au moins un chauffeur de la société peut faire (même règle que le Radar : véhicule, badge,
   * terminal, planning, repos). Les courses réservées à la file d'attente de l'aéroport n'y sont pas.
   */
  async openRidesForCompany(companyId: string, now = new Date()) {
    const rides = await this.prisma.ride.findMany({
      where: { status: "DISPATCHING", driverId: null, heldByCompanyId: null, pickupAt: { gt: now } },
      include: { booking: { include: { partner: true } } },
      orderBy: { pickupAt: "asc" },
      take: OPEN_RIDES_SCAN,
    });
    const out: { ride: (typeof rides)[number]; drivers: number }[] = [];
    for (const ride of rides) {
      if (await queueHolds(this.prisma, ride, now)) continue;
      const { rested } = await this.eligibleDrivers(ride, { requireAvailable: false, companyId });
      if (rested.length) out.push({ ride, drivers: rested.length });
    }
    return out;
  }

  /** Chauffeurs de la société qui peuvent faire cette course maintenant (pour la liste « Attribuer à »). */
  async companyCandidates(ride: Ride, companyId: string) {
    const { rested } = await this.eligibleDrivers(ride, { requireAvailable: false, companyId });
    return rested.map((d) => ({ id: d.id, name: `${d.firstName} ${d.lastName}` }));
  }

  /** Contrôles communs avant qu'une société prenne une course (verrou de la course pris par l'appelant). */
  private async assertCompanyCanTake(tx: Tx, companyId: string, rideId: string) {
    await tx.$queryRaw`SELECT id FROM "Ride" WHERE id = ${rideId} FOR UPDATE`;
    const ride = await tx.ride.findUnique({ where: { id: rideId } });
    if (!ride) throw new HttpException("Course introuvable", 404);
    if (ride.status !== "DISPATCHING" || ride.driverId || ride.heldByCompanyId) throw new HttpException("Course déjà prise", 409);
    if (ride.pickupAt <= new Date()) throw new HttpException("L'heure de prise en charge est passée", 409);
    if (await queueHolds(tx, ride)) throw new HttpException("Cette course est d'abord proposée à la file d'attente de l'aéroport", 409);
    const { rested } = await this.eligibleDrivers(ride, { requireAvailable: false, companyId });
    if (!rested.length) throw new HttpException("Aucun de vos chauffeurs ne peut faire cette course (véhicule, équipements, planning)", 409);
    return ride;
  }

  private async hold(tx: Tx, ride: Ride, companyId: string, priceCents: number, actor: string) {
    const res = await tx.ride.updateMany({
      where: { id: ride.id, status: "DISPATCHING", driverId: null, heldByCompanyId: null },
      data: { heldByCompanyId: companyId, heldAt: new Date(), heldPriceCents: priceCents, version: { increment: 1 } },
    });
    if (res.count !== 1) throw new HttpException("Course déjà prise", 409);
    // Les offres en cours aux autres chauffeurs sont retirées : la course n'est plus disponible pour eux.
    await tx.dispatchOffer.updateMany({ where: { rideId: ride.id, status: "PENDING" }, data: { status: "CANCELLED" } });
    await this.event(tx, ride.id, "company.took", actor, { companyId, priceCents });
  }

  /** « Prendre » : la société réserve la course au prix du moment ; elle choisira le chauffeur ensuite. */
  async companyTake(companyId: string, rideId: string) {
    return this.prisma.$transaction(async (tx) => {
      const ride = await this.assertCompanyCanTake(tx, companyId, rideId);
      const price = driverPriceNow(ride, new Date());
      await this.hold(tx, ride, companyId, price, `company:${companyId}`);
      return { priceCents: price };
    });
  }

  /** Proposition de prix HopCab Trip par la société : même règle que pour un chauffeur (3 essais, marge minimale). */
  async companyBid(companyId: string, rideId: string, amountCents: number) {
    const cfg = tripPricingConfig();
    return this.prisma.$transaction(async (tx) => {
      const ride = await this.assertCompanyCanTake(tx, companyId, rideId);
      if (!tripRuleApplies(ride, cfg)) throw new HttpException("Les propositions de prix ne sont ouvertes que sur les courses HopCab Trip", 409);
      const used = await tx.rideBid.count({ where: { rideId, companyId } });
      if (used >= cfg.maxBids) throw new HttpException(`Vous avez déjà fait vos ${cfg.maxBids} propositions. Vous pouvez encore accepter le prix affiché.`, 409);
      const prices = tripPrices(ride.priceCents, cfg);
      const check = checkBid(amountCents, prices);
      if (check.kind === "too_low") throw new HttpException("Proposez un montant supérieur au prix affiché, ou acceptez-le.", 422);
      const accepted = check.kind === "accepted";
      await tx.rideBid.create({ data: { rideId, companyId, amountCents, accepted } });
      await this.event(tx, rideId, accepted ? "ride.bid_accepted" : "ride.bid_refused", `company:${companyId}`, { amountCents, startCents: prices.startCents, capCents: prices.capCents });
      if (accepted) await this.hold(tx, ride, companyId, amountCents, `company:${companyId}`);
      return { accepted, remaining: cfg.maxBids - used - 1 };
    });
  }

  async companyBidsUsed(companyId: string, rideIds: string[]) {
    if (!rideIds.length) return new Map<string, number>();
    const rows = await this.prisma.rideBid.groupBy({ by: ["rideId"], where: { companyId, rideId: { in: rideIds } }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.rideId, r._count._all]));
  }

  /**
   * Attribuer (ou changer de chauffeur) : la société désigne un de SES chauffeurs. Mêmes contrôles que toute attribution
   * (véhicule conforme et équipé, badge, terminal, planning, repos). Changement possible tant que la mission n'a pas commencé
   * (« attribuée ») ; l'ancien chauffeur est prévenu. Prix : celui retenu quand la société a pris la course.
   */
  async companyAssign(companyId: string, rideId: string, driverId: string) {
    const actor = `company:${companyId}`;
    let previous: string | null = null;
    let ref = 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Ride" WHERE id = ${rideId} FOR UPDATE`;
      let ride = await tx.ride.findUnique({ where: { id: rideId } });
      if (!ride || ride.heldByCompanyId !== companyId) throw new HttpException("Course introuvable", 404);
      ref = ride.ref;
      const driver = await tx.driver.findUnique({ where: { id: driverId }, select: { companyId: true, status: true } });
      if (!driver || driver.companyId !== companyId) throw new HttpException("Chauffeur introuvable", 404);
      if (driver.status !== "ACTIVE") throw new HttpException("Ce chauffeur n'est pas actif", 409);
      if (ride.driverId === driverId) throw new HttpException("Ce chauffeur a déjà la mission", 409);
      const gaveBack = await tx.rideEvent.findFirst({ where: { rideId, type: "driver.cancelled", actor: `driver:${driverId}` }, select: { id: true } });
      if (gaveBack) throw new HttpException("Ce chauffeur a rendu cette mission : choisissez-en un autre", 409);
      if (ride.status === "ASSIGNED" && ride.driverId) {
        // Changement de chauffeur entre les siens, avant le départ : la mission repasse par « à attribuer » dans la même transaction.
        previous = ride.driverId;
        const res = await tx.ride.updateMany({
          where: { id: rideId, status: "ASSIGNED", driverId: previous },
          data: { status: "DISPATCHING", driverId: null, vehicleId: null, swapOfferedAt: null, driverAckAt: null, version: { increment: 1 } },
        });
        if (res.count !== 1) throw new HttpException("La mission vient de changer, réessayez", 409);
        await this.event(tx, rideId, "company.unassigned", actor, { driverId: previous });
        ride = await tx.ride.findUniqueOrThrow({ where: { id: rideId } });
      } else if (ride.status !== "DISPATCHING" || ride.driverId) {
        throw new HttpException("Mission déjà commencée : le chauffeur ne peut plus être changé", 409);
      }
      await this.claim(tx, ride, driverId, actor, ride.heldPriceCents ?? driverPriceNow(ride, new Date()), { company: companyId });
    });
    if (previous) await this.notif.toDriver(previous, { type: "RIDE_CANCELLED", title: `Mission R-${ref} retirée`, body: "Votre société a confié cette mission à un autre chauffeur.", data: { rideId, ref } }, { email: true });
    await this.confirmToDriver(driverId, rideId, true);
  }

  /** Rendre une course prise et pas encore attribuée : elle repart vers tous les chauffeurs (Radar et offres). */
  async companyRelease(companyId: string, rideId: string) {
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.ride.updateMany({
        where: { id: rideId, heldByCompanyId: companyId, status: "DISPATCHING", driverId: null },
        data: { heldByCompanyId: null, heldAt: null, heldPriceCents: null, version: { increment: 1 } },
      });
      if (res.count !== 1) throw new HttpException("Course introuvable, ou déjà attribuée à un de vos chauffeurs (il doit la rendre depuis l'application)", 409);
      await this.event(tx, rideId, "company.released", `company:${companyId}`);
      await this.event(tx, rideId, "dispatch.reset", "system", { reason: "rendue par la société" });
    });
    await this.round(rideId);
  }

  /** La tour lève la réservation d'une société (course à risque, société injoignable…) : motif obligatoire, décision humaine. */
  async adminReleaseHold(rideId: string, admin: AdminIdentity, reason: string) {
    if (!admin.id) throw new HttpException("Compte nominatif requis", 403);
    await this.prisma.$transaction(async (tx) => {
      const ride = await tx.ride.findUnique({ where: { id: rideId } });
      if (!ride?.heldByCompanyId) throw new HttpException("Cette course n'est pas réservée par une société", 409);
      if (ride.status !== "DISPATCHING" || ride.driverId) throw new HttpException("Course déjà attribuée à un chauffeur : utilisez la réattribution", 409);
      await tx.ride.update({ where: { id: rideId }, data: { heldByCompanyId: null, heldAt: null, heldPriceCents: null, version: { increment: 1 } } });
      await this.event(tx, rideId, "company.hold_lifted", admin.actor, { companyId: ride.heldByCompanyId, reason });
      await this.event(tx, rideId, "dispatch.reset", "system", { reason: "réservation de la société levée par la tour" });
    });
    await this.round(rideId);
  }

  // ---------- attribution ----------
  /** Plafond de rémunération d'une mission (les missions antérieures à l'échelle de prix n'ont que leur prix net). */
  private capOf(ride: Pick<Ride, "driverCapCents" | "driverNetCents">) {
    return ride.driverCapCents > 0 ? ride.driverCapCents : ride.driverNetCents;
  }

  /**
   * hold : course prise par une société (gérant de flotte). « company » = la société attribue à un de ses chauffeurs
   * (la course reste marquée comme prise par elle) ; « override » = la tour attribue quand même (décision humaine) :
   * la réservation de la société est levée si le chauffeur n'est pas des siens. Sans hold, une course tenue est refusée.
   */
  private async claim(tx: Tx, ride: Ride, driverId: string, actor: string, priceOverride?: number, hold?: { company: string } | "override") {
    if (ride.heldByCompanyId && !hold) throw new HttpException("Course déjà prise par une société", 409);
    if (hold && hold !== "override" && ride.heldByCompanyId !== hold.company) throw new HttpException("Course introuvable", 404);
    // Sérialise les attributions concurrentes à un même chauffeur avant le contrôle du planning.
    await tx.$queryRaw`SELECT id FROM "Driver" WHERE id = ${driverId} FOR UPDATE`;
    const vehicle = firstCompliant(await tx.vehicle.findMany({ where: { driverId, active: true, category: ride.category } }), ride.category, ride.needs, await tx.driver.findUnique({ where: { id: driverId } }), ride.passengers);
    if (!vehicle) throw new HttpException(ride.needs.length ? "Aucun véhicule compatible, conforme et équipé pour les besoins du voyageur" : "Aucun véhicule compatible et conforme", 409);
    await assertAirportBadge(tx, driverId, ride);
    await assertCardTerminal(tx, driverId, ride);
    if (await this.hasOverlap(tx, driverId, ride)) throw new HttpException("Conflit avec une autre course de votre planning", 409);
    if (await this.fatigueBlocked(tx, driverId, ride)) throw new HttpException(`Repos nécessaire : avec cette mission, vous dépasseriez ${planningConfig().maxMissionHours} h de mission sur 24 h`, 409);
    // Prix accepté = prix proposé AU MOMENT de l'acceptation, calculé ici (jamais fourni par le client).
    const cap = this.capOf(ride);
    // B2C : commission fixe annoncée, donc pas d'échelle (le chauffeur touche toujours le plafond, prix client − commission).
    // HopCab Trip : prix de départ fixe (60 % du HT), ou la proposition acceptée du chauffeur (priceOverride).
    const price = priceOverride ?? driverPriceNow(ride, new Date());
    // Prime écologique : véhicule électrique, prélevée sur la commission restante (jamais sur le prix client).
    const eco = ecoBonusCents(vehicle.fuel, ride.priceCents, ride.priceCents - price);
    // Tour qui attribue une course tenue à un chauffeur d'une autre société : la réservation de la société est levée.
    const liftHold = hold === "override" && ride.heldByCompanyId != null
      && (await tx.driver.findUnique({ where: { id: driverId }, select: { companyId: true } }))?.companyId !== ride.heldByCompanyId;
    const res = await tx.ride.updateMany({
      where: { id: ride.id, status: "DISPATCHING", driverId: null, heldByCompanyId: hold === "override" ? ride.heldByCompanyId : hold ? hold.company : null },
      data: { ...(liftHold ? { heldByCompanyId: null, heldAt: null, heldPriceCents: null } : {}), status: "ASSIGNED", driverId, vehicleId: vehicle.id, swapOfferedAt: null, version: { increment: 1 }, driverAckAt: actor.startsWith("driver:") ? new Date() : null, driverCapCents: cap, driverNetCents: price + eco, commissionCents: ride.priceCents - price - eco, ecoBonusCents: eco },
    });
    if (res.count !== 1) throw new HttpException("Course déjà attribuée", 409);
    await tx.dispatchOffer.updateMany({ where: { rideId: ride.id, driverId }, data: { status: "ACCEPTED" } });
    // Course prise : le chauffeur quitte la file d'attente où il se trouvait.
    await tx.queueEntry.deleteMany({ where: { driverId } });
    await tx.dispatchOffer.updateMany({ where: { rideId: ride.id, status: "PENDING" }, data: { status: "CANCELLED" } });
    if (liftHold) await this.event(tx, ride.id, "company.hold_lifted", actor, { companyId: ride.heldByCompanyId, reason: "attribuée par la tour à un autre chauffeur" });
    await this.event(tx, ride.id, "ride.assigned", actor, { driverId, capCents: cap, acceptedCents: price, ecoBonusCents: eco, ...(ride.heldByCompanyId && !liftHold ? { companyId: ride.heldByCompanyId } : {}) });
    await this.webhooks.enqueue(tx, ride.id, "driver.assigned");
    return { ecoBonusCents: eco, driverNetCents: price + eco };
  }

  async accept(driverId: string, offerId: string) {
    let rideId = "";
    await this.prisma.$transaction(async (tx) => {
      const offer = await tx.dispatchOffer.findUnique({ where: { id: offerId }, include: { ride: true, driver: true } });
      if (!offer || offer.driverId !== driverId) throw new HttpException("Offre introuvable", 404);
      if (offer.status !== "PENDING" || offer.expiresAt <= new Date()) throw new HttpException("Offre expirée", 409);
      if (offer.driver.status !== "ACTIVE") throw new HttpException("Compte non actif", 403);
      await this.claim(tx, offer.ride, driverId, `driver:${driverId}`);
      rideId = offer.rideId;
    });
    await this.confirmToDriver(driverId, rideId, false);
  }

  /** Confirmation d'acceptation / d'attribution : message dans l'application + e-mail (jamais bloquant). */
  private async confirmToDriver(driverId: string, rideId: string, byDispatch: boolean) {
    const ride = await this.prisma.ride.findUnique({ where: { id: rideId }, include: { booking: true } });
    if (!ride) return;
    const msg = acceptanceMessage(ride, ride.booking.flightNumber, byDispatch);
    await this.notif.toDriver(driverId, { type: byDispatch ? "ASSIGNED_BY_DISPATCH" : "RIDE_ACCEPTED", ...msg, data: { rideId, ref: ride.ref } }, { email: true });
  }

  async decline(driverId: string, offerId: string) {
    const res = await this.prisma.dispatchOffer.updateMany({
      where: { id: offerId, driverId, status: "PENDING" }, data: { status: "DECLINED" },
    });
    if (res.count !== 1) throw new HttpException("Offre introuvable ou déjà traitée", 404);
  }

  async adminAssign(
    rideId: string,
    { id: dispatcherId, actor }: AdminIdentity,
    { driverId, priceCents, verbalConsentConfirmed }: { driverId: string; priceCents: number; verbalConsentConfirmed: true },
  ) {
    if (!dispatcherId) throw new HttpException("Un compte nominatif est requis pour l’attribution manuelle", 403);
    if (verbalConsentConfirmed !== true) throw new HttpException("L’accord verbal du chauffeur doit être confirmé", 422);
    await this.prisma.$transaction(async (tx) => {
      const ride = await tx.ride.findUnique({ where: { id: rideId } });
      if (!ride) throw new HttpException("Course introuvable", 404);
      const driver = await tx.driver.findUnique({ where: { id: driverId } });
      if (!driver || driver.status !== "ACTIVE") throw new HttpException("Chauffeur non actif", 409);
      if (priceCents > this.capOf(ride)) {
        throw new HttpException({ errors: { priceCents: [`ne peut pas dépasser le plafond de la mission (${this.capOf(ride)} centimes)`] } }, 422);
      }
      const payment = await this.claim(tx, ride, driverId, actor, priceCents, "override");
      await this.event(tx, ride.id, "ride.assignment_consent_declared", actor, {
        dispatcherId,
        driverId,
        method: "PHONE",
        agreedPriceCents: priceCents,
        ...payment,
      });
    });
    await this.confirmToDriver(driverId, rideId, true);
  }

  // ---------- cycle de vie côté chauffeur ----------
  async driverCancel(driverId: string, rideId: string) {
    let applied: Awaited<ReturnType<PenaltiesService["apply"]>> | null = null;
    let ref = 0;
    await this.prisma.$transaction(async (tx) => {
      const ride = await tx.ride.findUnique({ where: { id: rideId } });
      if (!ride || ride.driverId !== driverId) throw new HttpException("Course introuvable", 404);
      if (ride.status !== "ASSIGNED" && ride.status !== "EN_ROUTE") throw new HttpException("Annulation impossible à ce stade", 409);
      ref = ride.ref;
      // La pénalité se calcule sur le délai restant au moment de la restitution (avant que la mission ne reparte au dispatch).
      applied = await this.penalties.apply(tx, driverId, ride, "GIVE_BACK", minutesBefore(ride));
      const res = await tx.ride.updateMany({
        where: { id: rideId, status: ride.status, driverId },
        data: { status: "DISPATCHING", driverId: null, vehicleId: null, swapOfferedAt: null, driverAckAt: null, version: { increment: 1 } },
      });
      if (res.count !== 1) throw new HttpException("Conflit, réessayez", 409);
      const d = await tx.driver.findUniqueOrThrow({ where: { id: driverId } });
      // Course prise par sa société : elle revient à la société, qui choisit un autre de ses chauffeurs (pas de retour au Radar).
      if (ride.heldByCompanyId && ride.heldByCompanyId !== d.companyId) await tx.ride.update({ where: { id: rideId }, data: { heldByCompanyId: null, heldAt: null, heldPriceCents: null } });
      await tx.driver.update({ where: { id: driverId }, data: { reliability: Math.max(0, d.reliability - 0.05) } });
      await this.event(tx, rideId, "driver.cancelled", `driver:${driverId}`);
      await this.event(tx, rideId, "dispatch.reset", "system");
    });
    if (applied) await this.penalties.tell(driverId, ref, "GIVE_BACK", applied);
    await this.round(rideId);
  }

  /**
   * Correction d'étape par la tour : le chauffeur s'est trompé (course terminée avant l'arrivée, client absent déclaré à tort…).
   * Retour vers n'importe quelle étape antérieure (choix de l'utilisateur), jamais vers « à attribuer » (pour cela : réattribuer).
   * Motif obligatoire, tracé dans l'historique ; le chauffeur et le donneur d'ordre sont prévenus.
   */
  async adminRevertStatus(rideId: string, admin: AdminIdentity, to: string, reason: string) {
    const target = REVERT_RANK[to];
    if (!target) throw new HttpException("Étape cible non autorisée", 422);
    let from = "", driverId = "";
    await this.prisma.$transaction(async (tx) => {
      const ride = await tx.ride.findUnique({ where: { id: rideId } });
      if (!ride) throw new HttpException("Course introuvable", 404);
      const current = REVERT_RANK[ride.status];
      if (!current || !ride.driverId) throw new HttpException(`Correction impossible depuis l'étape ${ride.status}`, 409);
      if (target >= current) throw new HttpException("On ne peut revenir qu'à une étape antérieure", 409);
      const res = await tx.ride.updateMany({ where: { id: rideId, status: ride.status, version: ride.version }, data: { status: to as RideStatus, version: { increment: 1 } } });
      if (res.count !== 1) throw new HttpException("La course vient de changer, réessayez", 409);
      // Une course qui n'est plus terminée ne doit plus rapporter de prime de parrainage.
      if (ride.status === "COMPLETED") await tx.referralReward.deleteMany({ where: { rideId } });
      await this.event(tx, rideId, "ride.status_corrected", admin.actor, { from: ride.status, to, reason });
      await this.webhooks.enqueue(tx, rideId, "ride.status_corrected");
      from = ride.status; driverId = ride.driverId;
    });
    const label = (s: string) => ({ ASSIGNED: "Attribuée", EN_ROUTE: "En route", ARRIVED: "Sur place", IN_PROGRESS: "À bord", COMPLETED: "Terminée", NO_SHOW: "Client absent" } as Record<string, string>)[s] ?? s;
    await this.notif.toDriver(driverId, {
      type: "status_corrected", title: "Étape de mission corrigée",
      body: `La tour de contrôle a remis la mission à l'étape « ${label(to)} » (au lieu de « ${label(from)} »). Motif : ${reason}`,
      data: { rideId },
    });
    return { from, to };
  }

  async transition(driverId: string, rideId: string, action: DriverAction, payment?: OnBoardPaymentInput) {
    const [from, to] = ACTIONS[action];
    await this.prisma.$transaction(async (tx) => {
      const ride = await tx.ride.findUnique({ where: { id: rideId } });
      if (!ride || ride.driverId !== driverId) throw new HttpException("Course introuvable", 404);
      if (ride.status !== from || !canTransition(from, to)) throw new HttpException(`Transition impossible depuis ${ride.status}`, 409);
      if (action === "no-show") {
        const arrived = await tx.rideEvent.findFirst({ where: { rideId, type: "ride.arrived" }, orderBy: { createdAt: "desc" } });
        // Attente : règle de base + 45 min après l'atterrissage annoncé pour une course avec vol (metrics.noShowAllowedAt).
        const booking = await tx.booking.findUnique({ where: { id: ride.bookingId }, select: { flightNumber: true } });
        const allowedAt = arrived
          ? noShowAllowedAt({ pickupAt: ride.pickupAt, flightDelayMin: ride.flightDelayMin, flightBufferMin: ride.flightBufferMin, hasFlight: !!booking?.flightNumber }, arrived.createdAt).getTime()
          : Infinity;
        if (Date.now() < allowedAt) {
          const hm = new Date(allowedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
          throw new HttpException(`Client absent déclarable à partir de ${hm}`, 409);
        }
        // Justificatif obligatoire (choix de l'utilisateur du 05/12/2026) : photos « Client absent » prises sur place avec la
        // caméra de l'application (cachet date, heure, adresse, position), après l'arrivée, toutes différentes.
        const need = noShowMinProofs();
        if (need > 0) {
          const proofs = await tx.rideProof.findMany({ where: { rideId, driverId, kind: "NO_SHOW", receivedAt: { gte: arrived!.createdAt } }, select: { imageSha256: true } });
          const have = new Set(proofs.map((p) => p.imageSha256)).size;
          if (have < need) {
            throw new HttpException({
              message: `Avant de déclarer le client absent, prenez ${need} photo${need > 1 ? "s" : ""} « Client absent » sur place avec l'appareil photo de l'application (déjà : ${have}).`,
              code: "NO_SHOW_PROOF_REQUIRED", need, have,
            }, 409);
          }
        }
      }
      // Course payée à bord : pas de fin de course sans réponse du chauffeur sur l'encaissement (oubli = perte pour tous).
      let paid = {};
      if (action === "complete" && ride.payOnBoard) {
        if (!payment) throw new HttpException({ message: "Course payée à bord : confirmez l'encaissement avant de terminer (mettez à jour l'application si ce choix n'apparaît pas).", code: "PAYMENT_CONFIRMATION_REQUIRED" }, 422);
        paid = { onBoardPayment: payment.status, onBoardPaymentReason: payment.status === "ISSUE" ? payment.reason : null, onBoardPaymentNote: payment.status === "ISSUE" ? payment.note ?? null : null, onBoardPaymentAt: new Date() };
      }
      const res = await tx.ride.updateMany({ where: { id: rideId, status: from, driverId }, data: { status: to, swapOfferedAt: null, version: { increment: 1 }, ...paid } });
      if (res.count !== 1) throw new HttpException("Conflit, réessayez", 409);
      await this.event(tx, rideId, `ride.${to === "ARRIVED" ? "arrived" : to.toLowerCase()}`, `driver:${driverId}`);
      if (payment && action === "complete" && ride.payOnBoard) await this.event(tx, rideId, payment.status === "PAID" ? "payment.on_board_paid" : "payment.on_board_issue", `driver:${driverId}`, payment.status === "ISSUE" ? { reason: payment.reason, note: payment.note ?? null } : {});
      if (to === "COMPLETED") await grantReferralReward(tx, rideId, driverId);
      const hook = WEBHOOK_BY_STATUS[to];
      if (hook) await this.webhooks.enqueue(tx, rideId, hook);
    });
    if (to === "ARRIVED") void this.notif.passengerAlert(rideId, "ARRIVED"); // SMS « votre chauffeur est arrivé », sans retarder le chauffeur
  }
}
