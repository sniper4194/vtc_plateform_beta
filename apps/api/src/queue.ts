import { Body, Controller, Get, HttpException, Inject, Injectable, Logger, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { airportBadgeZones, driversWithBadge } from "./airport-badge";
import { DispatchService } from "./dispatch.service";
import { immediateWindowMin, queueConfig, queueZoneOf, ZONE_LABEL } from "./queue-rules";
export { queueConfig, queueZoneOf, queueHolds, ZONE_LABEL } from "./queue-rules";
import { parse } from "./http";
import { NotificationsService } from "./notifications";
import { PrismaService } from "./prisma";
import { AdminGuard, DriverGuard } from "./security";
import { zonesOf } from "./zones";

/**
 * File d'attente aux aéroports (choix de l'utilisateur, nov. 2026). Le chauffeur présent dans la zone d'un aéroport, en ligne
 * (et badgé si le badge est exigé), rejoint la file par un bouton ; le serveur vérifie sa position. Une course qui part de cet
 * aéroport dans moins de IMMEDIATE_WINDOW_MIN minutes est proposée au n° 1, puis au suivant après QUEUE_OFFER_SEC secondes
 * (60, à confirmer). Refuser ou laisser passer ne fait PAS perdre sa place (choix de l'utilisateur, aucune sanction).
 * Personne dans la file ne la prend : elle redevient une « course immédiate » qui sonne chez tous.
 * Les courses réservées longtemps à l'avance ne passent pas par la file (elles restent dans « À attribuer »).
 */
@Injectable()
export class QueueService {
  private log = new Logger("queue");
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(DispatchService) private dispatch: DispatchService,
    @Inject(NotificationsService) private notif: NotificationsService,
  ) {}

  /** Place (1 = premier) et effectif de la file d'un chauffeur. */
  async position(driverId: string) {
    const e = await this.prisma.queueEntry.findUnique({ where: { driverId } });
    if (!e) return null;
    const ahead = await this.prisma.queueEntry.count({ where: { zone: e.zone, OR: [{ joinedAt: { lt: e.joinedAt } }, { joinedAt: e.joinedAt, driverId: { lt: driverId } }] } });
    const total = await this.prisma.queueEntry.count({ where: { zone: e.zone } });
    return { zone: e.zone, label: ZONE_LABEL[e.zone] ?? e.zone, position: ahead + 1, total, joinedAt: e.joinedAt };
  }

  async join(driverId: string, zone: string, now = new Date()) {
    const cfg = queueConfig();
    if (!cfg.enabled || !cfg.zones.includes(zone)) throw new HttpException("Pas de file d'attente ici", 404);
    const d = await this.prisma.driver.findUnique({ where: { id: driverId }, select: { status: true, availability: true, lastLat: true, lastLng: true, lastSeenAt: true } });
    if (!d || d.status !== "ACTIVE") throw new HttpException("Compte non actif", 403);
    if (d.availability !== "AVAILABLE") throw new HttpException("Passez en ligne pour rejoindre la file", 409);
    if (d.lastLat == null || d.lastLng == null || !d.lastSeenAt || now.getTime() - d.lastSeenAt.getTime() > cfg.staleMin * 60_000)
      throw new HttpException("Position inconnue ou trop ancienne : activez la localisation et réessayez", 409);
    if (!zonesOf({ lat: d.lastLat, lng: d.lastLng }).includes(zone)) throw new HttpException(`Vous n'êtes pas dans la zone ${ZONE_LABEL[zone] ?? zone}`, 409);
    if (airportBadgeZones().includes(zone) && process.env.AIRPORT_BADGE_ENABLED !== "0" && !(await driversWithBadge(this.prisma, [driverId], now)).has(driverId))
      throw new HttpException("Badge d'accès aéroport requis pour la file d'attente de l'aéroport", 403);
    const busy = await this.prisma.ride.count({ where: { driverId, status: { in: ["EN_ROUTE", "ARRIVED", "IN_PROGRESS"] } } });
    if (busy) throw new HttpException("Terminez votre mission en cours avant de rejoindre la file", 409);
    const existing = await this.prisma.queueEntry.findUnique({ where: { driverId } });
    // Déjà dans cette file : il garde sa place. Changement de file : il repart en fin de la nouvelle.
    if (!existing || existing.zone !== zone) {
      await this.prisma.queueEntry.upsert({ where: { driverId }, create: { driverId, zone, joinedAt: now }, update: { zone, joinedAt: now } });
    }
    return this.position(driverId);
  }

  async leave(driverId: string) {
    await this.prisma.queueEntry.deleteMany({ where: { driverId } });
  }

  /** Sortie automatique : hors ligne, position trop ancienne, hors de la zone, ou en mission. */
  private async cleanup(now: Date) {
    const cfg = queueConfig();
    const entries = await this.prisma.queueEntry.findMany({ include: { driver: { select: { availability: true, lastLat: true, lastLng: true, lastSeenAt: true } } } });
    const busy = new Set((await this.prisma.ride.findMany({ where: { driverId: { in: entries.map((e) => e.driverId) }, status: { in: ["EN_ROUTE", "ARRIVED", "IN_PROGRESS"] } }, select: { driverId: true } })).map((r) => r.driverId));
    const out = entries.filter((e) => {
      const d = e.driver;
      if (d.availability !== "AVAILABLE" || busy.has(e.driverId)) return true;
      if (!d.lastSeenAt || now.getTime() - d.lastSeenAt.getTime() > cfg.staleMin * 60_000) return true;
      return d.lastLat == null || d.lastLng == null || !zonesOf({ lat: d.lastLat, lng: d.lastLng }).includes(e.zone);
    }).map((e) => e.driverId);
    if (out.length) await this.prisma.queueEntry.deleteMany({ where: { driverId: { in: out } } });
    return out.length;
  }

  /**
   * Toutes les quelques secondes : propose chaque course de file au premier chauffeur de la file qui peut la faire et ne l'a
   * pas encore eue ; passe au suivant à l'expiration ; rend la course à tous (« queue.done ») quand la file est épuisée.
   */
  async sweep(now = new Date()) {
    const cfg = queueConfig();
    if (!cfg.enabled) return 0;
    await this.cleanup(now);
    const win = immediateWindowMin();
    if (!win) return 0;
    const rides = await this.prisma.ride.findMany({
      where: { status: "DISPATCHING", driverId: null, heldByCompanyId: null, pickupAt: { lte: new Date(now.getTime() + win * 60_000), gt: new Date(now.getTime() - 15 * 60_000) }, events: { none: { type: "queue.done" } } },
    });
    let offered = 0;
    for (const ride of rides) {
      const zone = queueZoneOf(ride, now, cfg);
      if (!zone) continue;
      const events = await this.prisma.rideEvent.findMany({ where: { rideId: ride.id, type: "queue.offered" }, orderBy: { createdAt: "asc" } });
      const tried = new Set(events.map((e) => (e.payload as any)?.driverId as string));
      const last = events.at(-1);
      if (last) {
        const pending = await this.prisma.dispatchOffer.findFirst({ where: { rideId: ride.id, driverId: (last.payload as any)?.driverId, status: "PENDING", expiresAt: { gt: now } } });
        if (pending) continue; // le chauffeur sollicité a encore le temps de répondre
      }
      const members = await this.prisma.queueEntry.findMany({ where: { zone, driverId: { notIn: [...tried] } }, orderBy: [{ joinedAt: "asc" }, { driverId: "asc" }] });
      let next: string | null = null;
      for (const m of members) {
        const { rested } = await this.dispatch.eligibleDrivers(ride, { requireAvailable: true, onlyDriverId: m.driverId });
        if (rested.length) { next = m.driverId; break; }
      }
      if (!next) {
        await this.prisma.rideEvent.create({ data: { rideId: ride.id, type: "queue.done", actor: "system", payload: { zone, tried: tried.size } } });
        continue;
      }
      const expiresAt = new Date(now.getTime() + cfg.offerSec * 1000);
      await this.prisma.$transaction(async (tx) => {
        // Priorité à la file : les autres offres encore ouvertes pour cette course sont retirées.
        await tx.dispatchOffer.updateMany({ where: { rideId: ride.id, status: "PENDING", driverId: { not: next! } }, data: { status: "CANCELLED" } });
        await tx.dispatchOffer.upsert({ where: { rideId_driverId: { rideId: ride.id, driverId: next! } }, create: { rideId: ride.id, driverId: next!, expiresAt }, update: { status: "PENDING", expiresAt, seenAt: null } });
        await tx.rideEvent.create({ data: { rideId: ride.id, type: "queue.offered", actor: "system", payload: { driverId: next, zone } } });
      });
      const mins = Math.max(0, Math.round((ride.pickupAt.getTime() - now.getTime()) / 60_000));
      this.notif.notifyDriver(next, `File ${ZONE_LABEL[zone] ?? zone} : prise en charge dans ${mins} min · ${ride.pickupAddress} → ${ride.dropoffAddress}. ${cfg.offerSec} s pour la prendre.`, { rideId: ride.id, kind: "queue" }, "À vous dans la file");
      offered++;
    }
    return offered;
  }

  /** Pour la tour : les files, dans l'ordre. */
  async board() {
    const entries = await this.prisma.queueEntry.findMany({ orderBy: [{ joinedAt: "asc" }, { driverId: "asc" }], include: { driver: { select: { firstName: true, lastName: true, phone: true } } } });
    return queueConfig().zones.map((zone) => ({
      zone, label: ZONE_LABEL[zone] ?? zone,
      drivers: entries.filter((e) => e.zone === zone).map((e, i) => ({ position: i + 1, driverId: e.driverId, name: `${e.driver.firstName} ${e.driver.lastName}`, phone: e.driver.phone, since: e.joinedAt })),
    }));
  }
}

@Controller("driver/queue")
@UseGuards(DriverGuard)
export class DriverQueueController {
  constructor(@Inject(QueueService) private queue: QueueService, @Inject(PrismaService) private prisma: PrismaService) {}

  /** État : file où il se trouve (place, effectif), et file qu'il peut rejoindre d'après sa dernière position. */
  @Get()
  async state(@Req() req: any) {
    const cfg = queueConfig();
    const me = await this.prisma.driver.findUnique({ where: { id: req.driverId }, select: { lastLat: true, lastLng: true } });
    const here = me?.lastLat != null && me.lastLng != null ? zonesOf({ lat: me.lastLat, lng: me.lastLng }).find((z) => cfg.zones.includes(z)) ?? null : null;
    return { enabled: cfg.enabled, offerSec: cfg.offerSec, here: here ? { zone: here, label: ZONE_LABEL[here] ?? here } : null, entry: await this.queue.position(req.driverId) };
  }

  @Post("join")
  join(@Req() req: any, @Body() body: unknown) {
    return this.queue.join(req.driverId, parse(z.object({ zone: z.string().trim().toUpperCase() }).strict(), body).zone);
  }

  @Post("leave")
  async leave(@Req() req: any) {
    await this.queue.leave(req.driverId);
    return { ok: true };
  }
}

@Controller("admin/queues")
@UseGuards(AdminGuard)
export class AdminQueueController {
  constructor(@Inject(QueueService) private queue: QueueService) {}
  @Get() board() { return this.queue.board(); }
}
