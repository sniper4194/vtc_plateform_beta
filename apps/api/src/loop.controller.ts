import { Body, Controller, Get, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { DISPATCH, DispatchService } from "./dispatch.service";
import { parse } from "./http";
import { driverOfferCents } from "./ladder";
import { buildChain, chainTotals, loopConfig, type LoopRide } from "./loop";
import { effectivePickup } from "./metrics";
import { PrismaService } from "./prisma";
import { DriverGuard } from "./security";

const ACTIVE = ["ASSIGNED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"] as const;

/** Prochaine occurrence d'une heure « HH:MM » de Paris après un instant (fin de journée déclarée dans Intent). */
export function nextParisTime(hhmm: string, after: number) {
  for (let d = 0; d < 3; d++) {
    const day = new Date(after + d * 86400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    // Décalage de Paris ce jour-là (heure d'été ou d'hiver).
    const probe = new Date(`${day}T12:00:00Z`);
    const offMin = Math.round((new Date(probe.toLocaleString("en-US", { timeZone: "Europe/Paris" })).getTime() - new Date(probe.toLocaleString("en-US", { timeZone: "UTC" })).getTime()) / 60_000);
    const t = new Date(`${day}T${hhmm}:00Z`).getTime() - offMin * 60_000;
    if (t > after) return t;
  }
  return undefined;
}

@Controller("driver/loop")
@UseGuards(DriverGuard)
export class DriverLoopController {
  constructor(@Inject(PrismaService) private prisma: PrismaService, @Inject(DispatchService) private dispatch: DispatchService) {}

  /**
   * Enchaînement proposé (CliCab Loop) : depuis la fin de la dernière mission prévue (ou la position actuelle), les courses
   * « À attribuer » que ce chauffeur peut faire, enchaînables à l'heure. Proposition seulement : rien n'est réservé.
   */
  @Get()
  async proposal(@Req() req: any) {
    const now = new Date();
    const cfg = { ...loopConfig(), minGapMin: DISPATCH.bufferMin };
    if (!cfg.maxLegs) return { enabled: false, legs: [], totals: chainTotals([]) };
    const me = await this.prisma.driver.findUnique({ where: { id: req.driverId }, select: { lastLat: true, lastLng: true } });
    const mine = await this.prisma.ride.findMany({ where: { driverId: req.driverId, status: { in: [...ACTIVE] }, pickupAt: { lte: new Date(now.getTime() + 24 * 3600_000) } } });
    const endOf = (r: (typeof mine)[number]) => effectivePickup(r.pickupAt, r.flightDelayMin).getTime() + r.durationMin * 60_000;
    const last = mine.filter((r) => endOf(r) > now.getTime()).sort((a, b) => endOf(b) - endOf(a))[0];
    const anchor = last
      ? { lat: last.dropoffLat, lng: last.dropoffLng, at: endOf(last), afterRef: last.ref }
      : me?.lastLat != null && me.lastLng != null ? { lat: me.lastLat, lng: me.lastLng, at: now.getTime(), afterRef: null } : null;
    if (!anchor) return { enabled: true, legs: [], totals: chainTotals([]), reason: "Position inconnue : passez en ligne pour recevoir un enchaînement." };
    const intent = await this.prisma.driverIntent.findUnique({ where: { driverId: req.driverId } });
    const until = intent?.endTime ? nextParisTime(intent.endTime, anchor.at) : undefined;
    const open = await this.dispatch.openRidesFor(req.driverId, now);
    const byId = new Map(open.map((r) => [r.id, r]));
    const candidates: LoopRide[] = open.map((r) => {
      const cap = r.driverCapCents > 0 ? r.driverCapCents : r.driverNetCents;
      // Même prix que dans le Radar : B2C fixe, B2B selon l'échelle à l'instant présent.
      const net = r.channel === "B2C" ? cap : driverOfferCents(cap, effectivePickup(r.pickupAt, r.flightDelayMin), now);
      return { id: r.id, startAt: effectivePickup(r.pickupAt, r.flightDelayMin).getTime(), durationMin: r.durationMin, pickupLat: r.pickupLat, pickupLng: r.pickupLng, dropoffLat: r.dropoffLat, dropoffLng: r.dropoffLng, distanceKm: r.distanceKm, netCents: net };
    });
    const legs = buildChain(anchor, candidates, { until, fromPosition: !anchor.afterRef }, cfg);
    return {
      enabled: true,
      from: anchor.afterRef ? `après R-${anchor.afterRef}` : "depuis votre position",
      legs: legs.map((l) => {
        const r = byId.get(l.rideId)!;
        return { ...l, startAt: new Date(l.startAt), category: r.category, pickup: r.pickupAddress, dropoff: r.dropoffAddress };
      }),
      totals: chainTotals(legs),
    };
  }

  /** Prendre tout l'enchaînement (tout ou rien). */
  @Post("take")
  async take(@Req() req: any, @Body() body: unknown) {
    const { rideIds } = parse(z.object({ rideIds: z.array(z.string().uuid()).min(1).max(10) }).strict(), body);
    await this.dispatch.takeMany(req.driverId, [...new Set(rideIds)]);
    return { status: "ASSIGNED", count: new Set(rideIds).size };
  }
}
