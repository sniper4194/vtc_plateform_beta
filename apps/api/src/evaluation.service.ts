import { Controller, Get, Inject, Injectable, Logger, Param, Req, UseGuards } from "@nestjs/common";
import { ADVICE, ITEM_LABEL, evalConfig, evaluateRide, evaluationMessage, GRADE_LABEL, STAMP_OF, stamps, STARS, type EvalItem, type EvalKey, type Grade, type PositionTrack } from "./evaluation";
import { NotificationsService } from "./notifications";
import { PrismaService } from "./prisma";
import { AdminGuard, DriverGuard } from "./security";

const FINISHED = ["COMPLETED", "NO_SHOW", "DISPUTED"] as const;
const EVENTS = ["ride.assigned", "ride.en_route", "ride.arrived", "ride.in_progress", "ride.completed", "ride.no_show", "ride.status_corrected"];

@Injectable()
export class EvaluationService {
  private log = new Logger("evaluation");
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(NotificationsService) private notif: NotificationsService,
  ) {}

  /**
   * Évalue (ou réévalue) une course terminée. Le message au chauffeur ne part qu'une fois, à la première évaluation ;
   * une note du voyageur arrivée ensuite ou une correction de la tour mettent la note à jour sans nouveau message.
   */
  async evaluate(rideId: string) {
    const ride = await this.prisma.ride.findUnique({
      where: { id: rideId },
      include: { events: { where: { type: { in: EVENTS } }, orderBy: { createdAt: "asc" } }, ratings: true, evaluation: true },
    });
    if (!ride || !ride.driverId || !(FINISHED as readonly string[]).includes(ride.status)) return null;
    const last = (t: string) => [...ride.events].reverse().find((e) => e.type === t)?.createdAt ?? null;
    const first = (t: string) => ride.events.find((e) => e.type === t)?.createdAt ?? null;
    const r = evaluateRide({
      status: ride.status, pickupAt: ride.pickupAt, flightDelayMin: ride.flightDelayMin,
      // La dernière attribution compte (après une restitution, c'est le nouveau chauffeur qui est évalué).
      assignedAt: last("ride.assigned"), ackAt: ride.driverAckAt, enRouteAt: first("ride.en_route"), arrivedAt: first("ride.arrived"),
      disputed: ride.status === "DISPUTED", corrected: ride.events.some((e) => e.type === "ride.status_corrected"),
      ratingScore: ride.ratings[0]?.score ?? null,
      startedAt: last("ride.in_progress"), finishedAt: last("ride.completed") ?? last("ride.no_show"),
      track: (ride.positionTrack as PositionTrack | null) ?? null,
    });
    const saved = await this.prisma.rideEvaluation.upsert({
      where: { rideId }, create: { rideId, driverId: ride.driverId, score: r.score, grade: r.grade, items: r.items as any },
      update: { driverId: ride.driverId, score: r.score, grade: r.grade, items: r.items as any },
    });
    if (!saved.messagedAt) {
      const claimed = await this.prisma.rideEvaluation.updateMany({ where: { id: saved.id, messagedAt: null }, data: { messagedAt: new Date() } });
      if (claimed.count === 1) {
        await this.notif.toDriver(ride.driverId, { type: "RIDE_EVALUATION", ...evaluationMessage(ride.ref, r), data: { rideId, score: r.score, grade: r.grade } }).catch((e) => this.log.warn(e?.message ?? e));
      }
    }
    return { ...r, rideId };
  }

  /** Balayage : courses terminées des 7 derniers jours sans évaluation, et celles corrigées par la tour depuis leur évaluation. */
  async sweep(now = new Date()) {
    const since = new Date(now.getTime() - 7 * 86400_000);
    const todo = await this.prisma.ride.findMany({
      // Seulement les courses terminées par le chauffeur dans l'application (événement de fin récent) : une course importée,
      // créée par les données d'essai ou close par la tour (secours externe) n'a pas d'étapes à juger.
      // Dans l'application, on ne peut finir qu'après « en route » et « sur place » : sans ces étapes (historique de démonstration),
      // il n'y a rien à juger.
      where: {
        status: { in: [...FINISHED] }, driverId: { not: null }, evaluation: null,
        AND: [
          { events: { some: { type: { in: ["ride.completed", "ride.no_show"] }, createdAt: { gte: since } } } },
          { events: { some: { type: "ride.en_route" } } }, { events: { some: { type: "ride.arrived" } } },
        ],
      },
      select: { id: true }, take: 100,
    });
    const corrected = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM "Ride" r JOIN "RideEvaluation" v ON v."rideId" = r.id
      WHERE r."pickupAt" >= ${since} AND EXISTS (SELECT 1 FROM "RideEvent" e WHERE e."rideId" = r.id AND e.type = 'ride.status_corrected' AND e."createdAt" > v."updatedAt")
      LIMIT 100`;
    for (const { id } of [...todo, ...corrected]) await this.evaluate(id);
    return todo.length + corrected.length;
  }

  /** Note interne : moyenne des évaluations de la période (EVAL_WINDOW_DAYS), par chauffeur. */
  async notes(driverIds?: string[], now = new Date()) {
    const since = new Date(now.getTime() - evalConfig().windowDays * 86400_000);
    const rows = await this.prisma.rideEvaluation.groupBy({
      by: ["driverId"], where: { createdAt: { gte: since }, ...(driverIds ? { driverId: { in: driverIds } } : {}) },
      _avg: { score: true }, _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.driverId, { note: Math.round(r._avg.score ?? 0), rides: r._count._all }]));
  }

  async listFor(driverId: string, take = 20) {
    const rows = await this.prisma.rideEvaluation.findMany({
      where: { driverId }, orderBy: { ride: { pickupAt: "desc" } }, take, // la course la plus récente en premier
      include: { ride: { select: { ref: true, pickupAt: true, pickupAddress: true, dropoffAddress: true } } },
    });
    return rows.map((e) => ({
      rideId: e.rideId, ref: e.ride.ref, pickupAt: e.ride.pickupAt, pickup: e.ride.pickupAddress, dropoff: e.ride.dropoffAddress,
      score: e.score, grade: e.grade, gradeLabel: GRADE_LABEL[e.grade as Grade] ?? e.grade, stars: STARS[e.grade as Grade] ?? 1,
      stamps: stamps(e.items as unknown as EvalItem[]),
      // Chaque point rangé sous son tampon ; conseil pour ceux qui sont manqués.
      items: (e.items as unknown as EvalItem[]).map((i) => ({ ...i, label: ITEM_LABEL[i.key as EvalKey] ?? i.label, stamp: STAMP_OF[i.key as EvalKey], ...(i.ok ? {} : { advice: ADVICE[i.key as EvalKey] }) })),
    }));
  }

  /** Classement (tour seulement). */
  async ranking() {
    const notes = await this.notes();
    const drivers = await this.prisma.driver.findMany({ where: { id: { in: [...notes.keys()] } }, select: { id: true, firstName: true, lastName: true, status: true, rescueOptIn: true } });
    const since = new Date(Date.now() - evalConfig().windowDays * 86400_000);
    const excellent = await this.prisma.rideEvaluation.groupBy({ by: ["driverId"], where: { createdAt: { gte: since }, grade: "EXCELLENT" }, _count: { _all: true } });
    const exc = new Map(excellent.map((r) => [r.driverId, r._count._all]));
    return {
      windowDays: evalConfig().windowDays,
      drivers: drivers
        .map((d) => ({ driverId: d.id, name: `${d.firstName} ${d.lastName}`, status: d.status, rescuer: d.rescueOptIn, ...notes.get(d.id)!, excellent: exc.get(d.id) ?? 0 }))
        .sort((a, b) => b.note - a.note || b.rides - a.rides)
        .map((d, i) => ({ rank: i + 1, ...d })),
    };
  }
}

/** Le chauffeur voit sa note et le détail de SES courses (pas le classement des autres : choix de l'utilisateur). */
@Controller("driver/evaluations")
@UseGuards(DriverGuard)
export class DriverEvaluationController {
  constructor(@Inject(EvaluationService) private svc: EvaluationService) {}
  @Get()
  async mine(@Req() req: any) {
    const n = (await this.svc.notes([req.driverId])).get(req.driverId) ?? null;
    return { windowDays: evalConfig().windowDays, note: n?.note ?? null, rides: n?.rides ?? 0, last: await this.svc.listFor(req.driverId) };
  }
}

@Controller("admin/evaluations")
@UseGuards(AdminGuard)
export class AdminEvaluationController {
  constructor(@Inject(EvaluationService) private svc: EvaluationService) {}
  @Get("ranking") ranking() { return this.svc.ranking(); }
  @Get("drivers/:id") driver(@Param("id") id: string) { return this.svc.listFor(id, 50); }
}
