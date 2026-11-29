import { createSign } from "node:crypto";
import { Body, Controller, Delete, Get, HttpException, Inject, Injectable, Logger, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { parse } from "./http";
import { PrismaService } from "./prisma";
import { open, seal } from "./secret-box";
import { AdminGuard, AdminOnly, config, type AdminIdentity } from "./security";

/**
 * Notifications push vers l'application chauffeur, par Firebase Cloud Messaging (API HTTP v1).
 * La clé du compte de service vient de FCM_SERVICE_ACCOUNT (hPanel) ou, à défaut, de la tour (onglet Équipe) :
 * hPanel limite une variable à 256 caractères alors que la clé en fait environ 2 500.
 * Sans clé, rien n'est envoyé : l'application continue de vérifier les offres
 * toutes les 10 secondes, comme avant. Un échec d'envoi ne fait jamais échouer l'opération métier.
 */

export interface ServiceAccount { project_id: string; client_email: string; private_key: string }

/** Accepte le contenu du fichier JSON tel quel (collé sur une ou plusieurs lignes) ou encodé en base64. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const candidates = [text];
  if (!text.startsWith("{")) {
    try { candidates.push(Buffer.from(text, "base64").toString("utf8").trim()); } catch { /* pas du base64 */ }
  }
  for (const c of candidates) {
    try {
      const j = JSON.parse(c);
      if (typeof j?.project_id === "string" && typeof j?.client_email === "string" && typeof j?.private_key === "string") {
        // Certains copier-coller transforment les retours à la ligne de la clé en « \n » littéraux.
        return { project_id: j.project_id, client_email: j.client_email, private_key: j.private_key.replace(/\\n/g, "\n") };
      }
    } catch { /* essai suivant */ }
  }
  return null;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** Jeton signé (RS256) échangé contre un accès Google limité à l'envoi de notifications. */
export function signedAssertion(sa: ServiceAccount, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token", iat: nowSec, exp: nowSec + 3600,
  }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
}

export interface PushMessage { title: string; body: string; data?: Record<string, string>; channel?: "driver-offers-2" | "driver-messages" | "driver-landings-2" }

/** Message FCM : priorité haute et canal Android dédié (sonnerie), corps raccourci. */
export function fcmMessage(token: string, m: PushMessage) {
  const body = m.body.length > 240 ? `${m.body.slice(0, 237)}…` : m.body;
  return {
    message: {
      token,
      notification: { title: m.title, body },
      data: m.data ?? {},
      android: { priority: "HIGH", ttl: "600s", notification: { channel_id: m.channel ?? "driver-messages", sound: "default" } },
    },
  };
}

/** Le jeton n'existe plus chez Firebase (application désinstallée, données effacées) : on l'oublie. */
export function tokenIsDead(status: number, payload: any) {
  if (status === 404) return true;
  const code = payload?.error?.details?.find?.((d: any) => d?.errorCode)?.errorCode ?? payload?.error?.status;
  return code === "UNREGISTERED" || (status === 400 && code === "INVALID_ARGUMENT" && /token/i.test(payload?.error?.message ?? ""));
}

type Fetch = typeof fetch;

const STORE_NAME = "FCM_SERVICE_ACCOUNT";
export type PushSource = "env" | "tower";

@Injectable()
export class PushService {
  private log = new Logger("push");
  private sa: ServiceAccount | null = parseServiceAccount(process.env.FCM_SERVICE_ACCOUNT);
  private source: PushSource | null = this.sa ? "env" : null;
  private storeChecked = false;
  private storeUnreadable = false;
  private access: { token: string; until: number } | null = null;
  fetcher: Fetch = (...a) => fetch(...a);

  constructor(@Inject(PrismaService) private prisma: PrismaService) {
    if (process.env.FCM_SERVICE_ACCOUNT && !this.sa) this.log.error("FCM_SERVICE_ACCOUNT illisible : collez tout le contenu du fichier JSON du compte de service");
  }

  /** Pour les tests : impose une clé (ou aucune) et oublie celle de la tour. */
  configure(sa: ServiceAccount | null) { this.sa = sa; this.source = sa ? "env" : null; this.storeChecked = true; this.access = null; }
  /** Pour les tests : relira la clé de la tour au prochain envoi. */
  reloadStore() { if (this.source !== "env") { this.sa = null; this.source = null; } this.storeChecked = false; this.access = null; }

  /** Clé de la tour lue une seule fois (puis à chaque modification), seulement si hPanel n'en fournit pas. */
  private async ready(): Promise<ServiceAccount | null> {
    if (this.source === "env" || this.storeChecked) return this.sa;
    this.storeChecked = true;
    const row = await this.prisma.appSecret.findUnique({ where: { name: STORE_NAME } });
    if (!row) return null;
    const plain = open(row.ciphertext, config.tokenSecret);
    const sa = plain ? parseServiceAccount(plain) : null;
    this.storeUnreadable = !sa;
    if (!sa) { this.log.error("Clé Firebase de la tour illisible (TOKEN_SECRET changé ?) : recollez-la dans l'onglet Équipe"); return null; }
    this.sa = sa; this.source = "tower";
    return sa;
  }

  async isEnabled() { return (await this.ready()) != null; }

  /** État affiché dans la tour : jamais la clé elle-même. */
  async status() {
    const sa = await this.ready();
    const row = await this.prisma.appSecret.findUnique({ where: { name: STORE_NAME }, select: { updatedAt: true, updatedBy: true } });
    return {
      enabled: sa != null, source: this.source, projectId: sa?.project_id ?? null, clientEmail: sa?.client_email ?? null,
      unreadable: this.storeUnreadable, tower: row ? { updatedAt: row.updatedAt, updatedBy: row.updatedBy } : null,
      phones: await this.prisma.pushDevice.count(),
    };
  }

  /** Essaie la clé auprès de Google avant de l'enregistrer : une clé révoquée ou mal copiée est refusée tout de suite. */
  private async exchange(sa: ServiceAccount) {
    const res = await this.fetcher("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signedAssertion(sa) }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) throw new Error(`accès Google refusé (${res.status} ${j.error ?? ""})`);
    return { token: j.access_token as string, until: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  }

  async saveFromTower(raw: string, admin: AdminIdentity) {
    if (this.source === "env") throw new HttpException("La clé est déjà réglée dans hPanel (FCM_SERVICE_ACCOUNT) : retirez-la d'abord de hPanel.", 409);
    let sa: ServiceAccount | null = null;
    try { sa = parseServiceAccount(raw); } catch { sa = null; }
    if (!sa) throw new HttpException("Ce n'est pas une clé de compte de service Firebase : collez tout le contenu du fichier .json téléchargé dans Firebase.", 422);
    let access;
    try { access = await this.exchange(sa); }
    catch (e: any) {
      const msg = String(e?.message ?? e);
      // Sans réponse de Google (réseau, pare-feu), la clé n'est pas en cause : le dire pour ne pas envoyer chercher au mauvais endroit.
      if (!msg.startsWith("accès Google refusé")) throw new HttpException(`Le serveur n'arrive pas à joindre Google (${msg}) : vérifiez son accès à Internet. La clé n'a pas pu être essayée.`, 502);
      throw new HttpException(`Google refuse cette clé (${msg}). Vérifiez que c'est la dernière clé générée et qu'elle n'a pas été supprimée dans Firebase.`, 422);
    }
    await this.prisma.$transaction([
      this.prisma.appSecret.upsert({ where: { name: STORE_NAME }, create: { name: STORE_NAME, ciphertext: seal(JSON.stringify(sa), config.tokenSecret), updatedBy: admin.actor }, update: { ciphertext: seal(JSON.stringify(sa), config.tokenSecret), updatedBy: admin.actor } }),
      this.prisma.auditLog.create({ data: { actor: admin.actor, action: "push.key_saved", entity: "AppSecret", entityId: STORE_NAME, data: { projectId: sa.project_id } } }),
    ]);
    this.sa = sa; this.source = "tower"; this.storeChecked = true; this.storeUnreadable = false; this.access = access;
    return this.status();
  }

  async removeFromTower(admin: AdminIdentity) {
    await this.prisma.$transaction([
      this.prisma.appSecret.deleteMany({ where: { name: STORE_NAME } }),
      this.prisma.auditLog.create({ data: { actor: admin.actor, action: "push.key_removed", entity: "AppSecret", entityId: STORE_NAME } }),
    ]);
    if (this.source === "tower") { this.sa = null; this.source = null; this.access = null; }
    this.storeUnreadable = false;
    return this.status();
  }

  async register(driverId: string, token: string, platform: string) {
    // Un téléphone change de mains (autre chauffeur connecté) : le jeton suit le dernier chauffeur.
    await this.prisma.pushDevice.upsert({ where: { token }, create: { driverId, token, platform }, update: { driverId, platform } });
  }

  async unregister(driverId: string, token?: string) {
    await this.prisma.pushDevice.deleteMany({ where: { driverId, ...(token ? { token } : {}) } });
  }

  private async accessToken(sa: ServiceAccount): Promise<string> {
    if (this.access && this.access.until > Date.now() + 60_000) return this.access.token;
    this.access = await this.exchange(sa);
    return this.access.token;
  }

  /** Envoie à tous les téléphones du chauffeur. Ne lève jamais. Renvoie le nombre d'envois acceptés. */
  async toDriver(driverId: string, m: PushMessage): Promise<number> {
    return (await this.deliver(driverId, m)).sent;
  }

  /**
   * Envoi détaillé (pour le bouton d'essai de la tour) : nombre de téléphones, envois acceptés, raisons des refus.
   * Ne lève jamais.
   */
  async deliver(driverId: string, m: PushMessage): Promise<{ enabled: boolean; devices: number; sent: number; errors: string[] }> {
    const out = { enabled: false, devices: 0, sent: 0, errors: [] as string[] };
    try {
      const sa = await this.ready();
      if (!sa) return out;
      out.enabled = true;
      const devices = await this.prisma.pushDevice.findMany({ where: { driverId }, select: { token: true } });
      out.devices = devices.length;
      if (!devices.length) return out;
      const auth = await this.accessToken(sa);
      for (const { token } of devices) {
        const res = await this.fetcher(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
          method: "POST",
          headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
          body: JSON.stringify(fcmMessage(token, m)),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) { out.sent++; continue; }
        const payload: any = await res.json().catch(() => ({}));
        const reason = `${res.status} ${payload?.error?.status ?? ""} ${payload?.error?.message ?? ""}`.trim();
        if (tokenIsDead(res.status, payload)) { await this.prisma.pushDevice.deleteMany({ where: { token } }); out.errors.push(`téléphone inconnu de Firebase, oublié (${reason})`); }
        else { this.log.warn(`envoi refusé pour le chauffeur ${driverId} : ${reason}`); out.errors.push(reason); }
        if (res.status === 401) this.access = null;
      }
    } catch (e: any) {
      this.log.warn(`notification push chauffeur ${driverId} : ${e?.message ?? e}`);
      out.errors.push(String(e?.message ?? e));
    }
    return out;
  }
}

const KeySchema = z.object({ serviceAccount: z.string().trim().min(1).max(20_000) });
const TestSchema = z.object({ driverId: z.string().uuid() });

/** Onglet Équipe de la tour : la clé Firebase se colle ici, par un administrateur nominatif. */
@Controller("admin/push-config")
@UseGuards(AdminGuard)
export class PushConfigController {
  constructor(@Inject(PushService) private push: PushService, @Inject(PrismaService) private prisma: PrismaService) {}

  @Get() @AdminOnly() status() { return this.push.status(); }

  @Post() @AdminOnly()
  save(@Req() req: { admin: AdminIdentity }, @Body() body: unknown) {
    if (!req.admin.id) throw new HttpException("Compte nominatif requis", 403);
    return this.push.saveFromTower(parse(KeySchema, body).serviceAccount, req.admin);
  }

  /** Bouton d'essai : dit si le chauffeur a un téléphone enregistré et ce que Firebase répond. */
  @Post("test") @AdminOnly()
  async test(@Body() body: unknown) {
    const { driverId } = parse(TestSchema, body);
    const r = await this.push.deliver(driverId, { title: "Essai CliCab", body: "Notification d'essai envoyée depuis la tour de contrôle.", channel: "driver-messages", data: { type: "test" } });
    const driver = await this.prisma.driver.findUnique({ where: { id: driverId }, select: { availability: true, status: true } });
    return { ...r, availability: driver?.availability ?? null, status: driver?.status ?? null };
  }

  @Delete() @AdminOnly()
  remove(@Req() req: { admin: AdminIdentity }) {
    if (!req.admin.id) throw new HttpException("Compte nominatif requis", 403);
    return this.push.removeFromTower(req.admin);
  }
}
