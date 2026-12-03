import { Body, Controller, Delete, Get, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { parse } from "./http";
import { PrismaService } from "./prisma";
import { DriverGuard } from "./security";
import { ZONES, zonesOf } from "./zones";

/**
 * CliCab Intent (document 04 du porteur de projet) : le chauffeur déclare volontairement ses horaires, sa zone de fin de
 * journée, ses types de courses préférés et un objectif du jour. Le Radar met en avant les courses qui y correspondent.
 * Rien n'est filtré ni caché, le dispatch n'en tient pas compte, aucun refus n'est sanctionné (SECURITY.md § 15 :
 * minimisation, liberté d'accepter ou de refuser). Données effaçables à tout moment.
 */
export const KINDS = ["AIRPORT", "STATION", "CITY"] as const;
export type Kind = (typeof KINDS)[number];
const AIRPORTS = new Set(["CDG", "ORLY", "BEAUVAIS"]);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const IntentSchema = z.object({
  startTime: z.string().regex(HHMM).nullable().default(null),
  endTime: z.string().regex(HHMM).nullable().default(null),
  endZone: z.enum(ZONES.map((z) => z.code) as [string, ...string[]]).nullable().default(null),
  kinds: z.array(z.enum(KINDS)).max(3).default([]),
  dailyTargetEuros: z.number().int().min(0).max(5000).nullable().default(null),
}).strict();

export interface Intent { startTime: string | null; endTime: string | null; endZone: string | null; kinds: string[]; dailyTargetCents: number | null }

/** Type d'une course : aéroport si un bout est dans une zone d'aéroport, gare si une zone de gare, sinon ville. */
export function rideKind(r: { pickupLat: number; pickupLng: number; dropoffLat: number; dropoffLng: number }): Kind {
  const zs = [...zonesOf({ lat: r.pickupLat, lng: r.pickupLng }), ...zonesOf({ lat: r.dropoffLat, lng: r.dropoffLng })];
  if (zs.some((z) => AIRPORTS.has(z))) return "AIRPORT";
  if (zs.some((z) => z.startsWith("GARE_"))) return "STATION";
  return "CITY";
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Heure de Paris d'une date, en minutes depuis minuit. */
export function parisMinutes(d: Date) {
  const [h, m] = d.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hour12: false }).split(":").map(Number);
  return (h % 24) * 60 + m;
}
/** Dans les horaires (une plage dont la fin précède le début passe minuit). */
export function withinHours(at: Date, start: string, end: string) {
  const t = parisMinutes(at), a = minutesOf(start), b = minutesOf(end);
  return a <= b ? t >= a && t <= b : t >= a || t <= b;
}

const KIND_LABEL: Record<Kind, string> = { AIRPORT: "aéroport", STATION: "gare", CITY: "ville" };
const zoneLabel = (code: string) => ({ CDG: "CDG", ORLY: "Orly", BEAUVAIS: "Beauvais", GARE_LYON: "Gare de Lyon", GARE_NORD: "Gare du Nord", PARIS: "Paris" } as Record<string, string>)[code] ?? code;

/**
 * Correspondance d'une course avec les préférences : raisons lisibles par le chauffeur.
 * « Pour vous » seulement si aucune préférence renseignée n'est contredite et au moins une est satisfaite.
 */
export function intentMatch(intent: Intent | null, r: { pickupAt: Date; pickupLat: number; pickupLng: number; dropoffLat: number; dropoffLng: number }) {
  if (!intent) return { forYou: false, reasons: [] as string[] };
  const reasons: string[] = [];
  let contradicted = false;
  if (intent.startTime && intent.endTime) {
    if (withinHours(r.pickupAt, intent.startTime, intent.endTime)) reasons.push("dans vos horaires"); else contradicted = true;
  }
  if (intent.kinds.length) {
    const k = rideKind(r);
    if (intent.kinds.includes(k)) reasons.push(`course ${KIND_LABEL[k]}`); else contradicted = true;
  }
  if (intent.endZone && zonesOf({ lat: r.dropoffLat, lng: r.dropoffLng }).includes(intent.endZone)) reasons.push(`finit vers ${zoneLabel(intent.endZone)}`);
  return { forYou: !contradicted && reasons.length > 0, reasons };
}

const view = (i: Intent | null) => ({
  startTime: i?.startTime ?? null, endTime: i?.endTime ?? null, endZone: i?.endZone ?? null, kinds: i?.kinds ?? [],
  dailyTargetEuros: i?.dailyTargetCents == null ? null : Math.round(i.dailyTargetCents / 100),
});

@Controller("driver/intent")
@UseGuards(DriverGuard)
export class DriverIntentController {
  constructor(@Inject(PrismaService) private prisma: PrismaService) {}

  /** Préférences et progression de l'objectif du jour (missions du jour, heure de Paris, hors annulées). */
  @Get()
  async get(@Req() req: any) {
    const intent = await this.prisma.driverIntent.findUnique({ where: { driverId: req.driverId } });
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    const rides = await this.prisma.ride.findMany({
      where: { driverId: req.driverId, status: { in: ["ASSIGNED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS", "COMPLETED", "NO_SHOW"] }, pickupAt: { gte: new Date(Date.now() - 36 * 3600_000), lte: new Date(Date.now() + 36 * 3600_000) } },
      select: { pickupAt: true, driverNetCents: true },
    });
    const dayCents = rides.filter((r) => r.pickupAt.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }) === today).reduce((s, r) => s + r.driverNetCents, 0);
    return { ...view(intent), zones: ZONES.map((z) => ({ code: z.code, label: zoneLabel(z.code) })), today: { plannedCents: dayCents, targetCents: intent?.dailyTargetCents ?? null } };
  }

  @Post()
  async save(@Req() req: any, @Body() body: unknown) {
    const b = parse(IntentSchema, body);
    const data = { startTime: b.startTime, endTime: b.endTime, endZone: b.endZone, kinds: [...new Set(b.kinds)], dailyTargetCents: b.dailyTargetEuros == null ? null : b.dailyTargetEuros * 100 };
    const saved = await this.prisma.driverIntent.upsert({ where: { driverId: req.driverId }, create: { driverId: req.driverId, ...data }, update: data });
    return view(saved);
  }

  /** Effacement complet des préférences (droit d'effacement, minimisation). */
  @Delete()
  async remove(@Req() req: any) {
    await this.prisma.driverIntent.deleteMany({ where: { driverId: req.driverId } });
    return view(null);
  }
}
