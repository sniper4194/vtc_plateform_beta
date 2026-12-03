import { Body, Controller, Delete, Get, HttpException, Inject, Injectable, Logger, OnModuleInit, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { FlightProvider, FlightsService, FlightStatus } from "./flights.service";
import { parse } from "./http";
import { PrismaService } from "./prisma";
import { open, seal } from "./secret-box";
import { AdminGuard, AdminOnly, config, type AdminIdentity } from "./security";

/**
 * Suivi des vols par FlightAware AeroAPI v4 (service payant, clé d'API ; jamais de lecture automatique du site web).
 * Champs vérifiés dans la spécification officielle (aeroapi-openapi.yml, version 4.17.1, lue le 29/11/2026) :
 *  - base https://aeroapi.flightaware.com/aeroapi, clé dans l'en-tête « x-apikey » ;
 *  - GET /flights/{ident}?ident_type=designator&start&end : start/end comparés à l'heure de DÉPART prévue (scheduled_out),
 *    au plus 10 jours en arrière et 2 jours en avant ;
 *  - flights[] : scheduled_on / estimated_on / actual_on = heures d'arrivée sur la piste (ISO 8601 UTC).
 * « cancelled » signifie seulement « plus suivi par FlightAware », pas toujours une annulation (texte officiel) :
 * il n'est donc PAS traduit en « vol annulé ». Atterrissage = actual_on renseigné.
 */
export const AEROAPI_BASE = "https://aeroapi.flightaware.com/aeroapi";
const STORE_NAME = "FLIGHTAWARE_API_KEY";

export interface AeroFlight { scheduled_on?: string | null; estimated_on?: string | null; actual_on?: string | null; scheduled_in?: string | null; cancelled?: boolean }

/** Numéro de vol saisi (« AF 1234 », « af1234 ») → identifiant FlightAware (« AF1234 »). */
export const identOf = (flightNumber: string) => flightNumber.replace(/\s+/g, "").toUpperCase();

/** Parmi les vols du même numéro, celui dont l'atterrissage prévu est le plus proche de l'atterrissage attendu. */
export function pickFlight(flights: AeroFlight[], expectedLanding: Date): AeroFlight | null {
  const ref = (f: AeroFlight) => f.scheduled_on ?? f.scheduled_in ?? f.estimated_on ?? null;
  const usable = flights.filter((f) => ref(f));
  if (!usable.length) return null;
  const gap = (f: AeroFlight) => Math.abs(new Date(ref(f)!).getTime() - expectedLanding.getTime());
  const best = usable.reduce((a, b) => (gap(b) < gap(a) ? b : a));
  // Plus de 6 h d'écart : ce n'est probablement pas le vol du voyageur (numéro réutilisé un autre jour).
  return gap(best) <= 6 * 3600_000 ? best : null;
}

/** Traduction d'un vol FlightAware pour le suivi HopCab. */
export function toFlightInfo(f: AeroFlight): { estimatedArrivalAt: Date | null; status?: FlightStatus } {
  if (f.actual_on) return { estimatedArrivalAt: new Date(f.actual_on), status: "LANDED" };
  const est = f.estimated_on ?? f.scheduled_on ?? null;
  return { estimatedArrivalAt: est ? new Date(est) : null };
}

type Fetch = typeof fetch;

export class AeroApiProvider implements FlightProvider {
  constructor(private key: () => Promise<string | null>, private fetcher: Fetch) {}
  async lookup(flightNumber: string, expectedLanding: Date) {
    const apiKey = await this.key();
    if (!apiKey) return null;
    // Départ entre 20 h avant et 1 h après l'atterrissage attendu (bornes de l'API : -10 j / +2 j).
    const qs = new URLSearchParams({
      ident_type: "designator",
      start: new Date(expectedLanding.getTime() - 20 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z"),
      end: new Date(expectedLanding.getTime() + 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z"),
    });
    const res = await this.fetcher(`${AEROAPI_BASE}/flights/${encodeURIComponent(identOf(flightNumber))}?${qs}`, { headers: { "x-apikey": apiKey, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`FlightAware ${res.status}`);
    const j: any = await res.json();
    const f = pickFlight(Array.isArray(j?.flights) ? j.flights : [], expectedLanding);
    return f ? toFlightInfo(f) : null;
  }
}

/** Clé FlightAware : FLIGHTAWARE_API_KEY (hPanel), sinon celle choisie dans la tour (rangée chiffrée, jamais réaffichée). */
@Injectable()
export class FlightAwareService implements OnModuleInit {
  private log = new Logger("flightaware");
  private cached: { key: string | null; source: "env" | "tower" | null } | null = null;
  fetcher: Fetch = (...a) => fetch(...a);
  constructor(@Inject(PrismaService) private prisma: PrismaService, @Inject(FlightsService) private flights: FlightsService) {}

  onModuleInit() {
    // Le fournisseur est branché d'office : sans clé il ne fait rien (lookup renvoie null, aucune requête).
    this.flights.provider = new AeroApiProvider(() => this.key(), (...a) => this.fetcher(...a));
  }

  async key(): Promise<string | null> {
    if (this.cached) return this.cached.key;
    const env = (process.env.FLIGHTAWARE_API_KEY ?? "").trim();
    if (env) { this.cached = { key: env, source: "env" }; return env; }
    const row = await this.prisma.appSecret.findUnique({ where: { name: STORE_NAME } });
    const key = row ? open(row.ciphertext, config.tokenSecret) : null;
    if (row && !key) this.log.error("Clé FlightAware de la tour illisible (TOKEN_SECRET changé ?) : la recoller dans l'onglet Équipe");
    this.cached = { key, source: key ? "tower" : null };
    return key;
  }
  reset() { this.cached = null; }

  async status() {
    const key = await this.key();
    const row = await this.prisma.appSecret.findUnique({ where: { name: STORE_NAME }, select: { updatedAt: true, updatedBy: true } });
    return { enabled: Boolean(key), source: this.cached?.source ?? null, tower: row ? { updatedAt: row.updatedAt, updatedBy: row.updatedBy } : null };
  }

  /** Essaie la clé (une requête facturée par FlightAware) avant de l'enregistrer. */
  async save(apiKey: string, admin: AdminIdentity) {
    if ((process.env.FLIGHTAWARE_API_KEY ?? "").trim()) throw new HttpException("La clé est déjà réglée dans hPanel (FLIGHTAWARE_API_KEY).", 409);
    let res: Response;
    try { res = await this.fetcher(`${AEROAPI_BASE}/flights/AFR1006?max_pages=1`, { headers: { "x-apikey": apiKey, accept: "application/json" }, signal: AbortSignal.timeout(10_000) }); }
    catch (e: any) { throw new HttpException(`Le serveur n'arrive pas à joindre FlightAware (${e?.message ?? e}) : vérifiez son accès à Internet.`, 502); }
    if (res.status === 401 || res.status === 403) throw new HttpException("FlightAware refuse cette clé : vérifiez-la dans votre compte AeroAPI.", 422);
    if (!res.ok && res.status !== 404) throw new HttpException(`FlightAware répond ${res.status} : réessayez plus tard.`, 502);
    await this.prisma.$transaction([
      this.prisma.appSecret.upsert({ where: { name: STORE_NAME }, create: { name: STORE_NAME, ciphertext: seal(apiKey, config.tokenSecret), updatedBy: admin.actor }, update: { ciphertext: seal(apiKey, config.tokenSecret), updatedBy: admin.actor } }),
      this.prisma.auditLog.create({ data: { actor: admin.actor, action: "flightaware.key_saved", entity: "AppSecret", entityId: STORE_NAME } }),
    ]);
    this.reset();
    return this.status();
  }

  async remove(admin: AdminIdentity) {
    await this.prisma.$transaction([
      this.prisma.appSecret.deleteMany({ where: { name: STORE_NAME } }),
      this.prisma.auditLog.create({ data: { actor: admin.actor, action: "flightaware.key_removed", entity: "AppSecret", entityId: STORE_NAME } }),
    ]);
    this.reset();
    return this.status();
  }
}

@Controller("admin/flightaware")
@UseGuards(AdminGuard)
export class FlightAwareController {
  constructor(@Inject(FlightAwareService) private fa: FlightAwareService) {}
  @Get() @AdminOnly() status() { return this.fa.status(); }
  @Post() @AdminOnly()
  save(@Req() req: { admin: AdminIdentity }, @Body() body: unknown) {
    if (!req.admin.id) throw new HttpException("Compte nominatif requis", 403);
    return this.fa.save(parse(z.object({ apiKey: z.string().trim().min(10).max(200) }).strict(), body).apiKey, req.admin);
  }
  @Delete() @AdminOnly()
  remove(@Req() req: { admin: AdminIdentity }) {
    if (!req.admin.id) throw new HttpException("Compte nominatif requis", 403);
    return this.fa.remove(req.admin);
  }
}
