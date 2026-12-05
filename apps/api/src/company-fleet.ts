import type { Prisma } from "@prisma/client";
import { Body, Controller, Get, Inject, Param, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { DispatchService } from "./dispatch.service";
import { parse } from "./http";
import { driverInstructions, RANGE_INFO, rangeOf, type Details } from "./partner-ranges";
import { PrismaService } from "./prisma";
import { CompanyGuard } from "./security";
import { partnerLabelForDriver } from "./trip";
import { driverPriceNow, tripPricingConfig, tripRuleApplies } from "./trip-pricing";

/**
 * Gérant de flotte (demande de l'utilisateur du 05/12/2026) : « un gérant de flotte peut prendre lui-même ses courses,
 * après il distribue à ses chauffeurs s'il veut ». Une course prise par une société garde `heldByCompanyId` ; quand elle
 * passe à un chauffeur d'une AUTRE société (sauveteur, échange, mise en commun, tour), la réservation est levée.
 */
export async function holdAfterHandover(tx: Prisma.TransactionClient, heldByCompanyId: string | null, newDriverId: string) {
  if (!heldByCompanyId) return {};
  const d = await tx.driver.findUnique({ where: { id: newDriverId }, select: { companyId: true } });
  return d?.companyId === heldByCompanyId ? {} : { heldByCompanyId: null, heldAt: null, heldPriceCents: null };
}


const ACTIVE = ["DISPATCHING", "ASSIGNED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"] as const;

/**
 * Espace société, onglet « Prendre des courses » : le gérant voit les courses que ses chauffeurs peuvent faire, les prend
 * (ou propose un prix HopCab Trip), puis choisit le chauffeur. Comme pour le chauffeur : ni le prix client ni le seuil.
 */
@Controller("company/fleet")
@UseGuards(CompanyGuard)
export class CompanyFleetController {
  constructor(@Inject(PrismaService) private prisma: PrismaService, @Inject(DispatchService) private dispatch: DispatchService) {}

  private card(r: any) {
    const range = rangeOf(r.booking.partner?.range);
    return {
      rideId: r.id, ref: r.ref, pickupAt: r.pickupAt, category: r.category, trip: Boolean(r.trip),
      partner: partnerLabelForDriver(r, r.booking.partner?.name), range: range ? RANGE_INFO[range].label : null,
      instructions: driverInstructions(range, r.booking.details as Details | null),
      pickup: r.pickupAddress, dropoff: r.dropoffAddress, distanceKm: Math.round(r.distanceKm * 10) / 10, durationMin: Math.round(r.durationMin),
      passengers: r.passengers, luggage: r.luggage, needs: r.needs, flightNumber: r.booking.flightNumber,
      payOnBoard: r.payOnBoard ? { collectCents: r.priceCents } : null,
    };
  }

  @Get("open")
  async open(@Req() req: any) {
    const now = new Date();
    const list = await this.dispatch.openRidesForCompany(req.company.id, now);
    const used = await this.dispatch.companyBidsUsed(req.company.id, list.map((x) => x.ride.id));
    const cfg = tripPricingConfig();
    return list.map(({ ride, drivers }) => ({
      ...this.card(ride), drivers,
      // Prix du moment pour le chauffeur (hors prime électrique, qui dépend du véhicule choisi ensuite).
      priceCents: driverPriceNow(ride, now),
      bid: tripRuleApplies(ride, cfg) && cfg.maxBids > 0 ? { max: cfg.maxBids, remaining: Math.max(0, cfg.maxBids - (used.get(ride.id) ?? 0)) } : null,
    }));
  }

  @Get("held")
  async held(@Req() req: any) {
    const rides = await this.prisma.ride.findMany({
      where: { heldByCompanyId: req.company.id, status: { in: [...ACTIVE] }, pickupAt: { gt: new Date(Date.now() - 12 * 3600_000) } },
      include: { booking: { include: { partner: true } }, driver: { select: { id: true, firstName: true, lastName: true } }, events: { where: { type: "dispatch.at_risk" }, select: { id: true }, take: 1 } },
      orderBy: { pickupAt: "asc" },
    });
    return Promise.all(rides.map(async (r) => ({
      ...this.card(r), status: r.status, heldAt: r.heldAt, atRisk: r.events.length > 0,
      priceCents: r.driverId ? r.driverNetCents : r.heldPriceCents ?? r.driverNetCents,
      driver: r.driver ? { id: r.driver.id, name: `${r.driver.firstName} ${r.driver.lastName}` } : null,
      // Choix possibles : chauffeurs de la société qui peuvent la faire (seulement avant le départ).
      candidates: r.status === "DISPATCHING" || r.status === "ASSIGNED" ? (await this.dispatch.companyCandidates(r, req.company.id)).filter((c) => c.id !== r.driverId) : [],
    })));
  }

  @Post(":id/take")
  async take(@Req() req: any, @Param("id") id: string) {
    return { status: "HELD", ...(await this.dispatch.companyTake(req.company.id, id)) };
  }

  @Post(":id/bid")
  async bid(@Req() req: any, @Param("id") id: string, @Body() body: unknown) {
    const { amountCents } = parse(z.object({ amountCents: z.number().int().positive().max(1_000_000) }).strict(), body);
    const r = await this.dispatch.companyBid(req.company.id, id, amountCents);
    return r.accepted
      ? { accepted: true, remaining: r.remaining }
      : { accepted: false, remaining: r.remaining, message: r.remaining > 0 ? `Proposition trop élevée. Il vous reste ${r.remaining} proposition${r.remaining > 1 ? "s" : ""}.` : "Proposition trop élevée. Vous pouvez encore accepter le prix affiché." };
  }

  @Post(":id/assign")
  async assign(@Req() req: any, @Param("id") id: string, @Body() body: unknown) {
    const { driverId } = parse(z.object({ driverId: z.string().uuid() }).strict(), body);
    await this.dispatch.companyAssign(req.company.id, id, driverId);
    return { status: "ASSIGNED" };
  }

  @Post(":id/release")
  async release(@Req() req: any, @Param("id") id: string) {
    await this.dispatch.companyRelease(req.company.id, id);
    return { status: "RELEASED" };
  }
}
