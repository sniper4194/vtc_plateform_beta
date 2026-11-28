import { createSign } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "./prisma";

/**
 * Notifications push vers l'application chauffeur, par Firebase Cloud Messaging (API HTTP v1).
 * Sans FCM_SERVICE_ACCOUNT, rien n'est envoyé : l'application continue de vérifier les offres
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

export interface PushMessage { title: string; body: string; data?: Record<string, string>; channel?: "driver-offers" | "driver-messages" }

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

@Injectable()
export class PushService {
  private log = new Logger("push");
  private sa = parseServiceAccount(process.env.FCM_SERVICE_ACCOUNT);
  private access: { token: string; until: number } | null = null;
  fetcher: Fetch = (...a) => fetch(...a);

  constructor(@Inject(PrismaService) private prisma: PrismaService) {
    if (process.env.FCM_SERVICE_ACCOUNT && !this.sa) this.log.error("FCM_SERVICE_ACCOUNT illisible : collez tout le contenu du fichier JSON du compte de service");
  }

  get enabled() { return this.sa != null; }
  /** Pour les tests. */
  configure(sa: ServiceAccount | null) { this.sa = sa; this.access = null; }

  async register(driverId: string, token: string, platform: string) {
    // Un téléphone change de mains (autre chauffeur connecté) : le jeton suit le dernier chauffeur.
    await this.prisma.pushDevice.upsert({ where: { token }, create: { driverId, token, platform }, update: { driverId, platform } });
  }

  async unregister(driverId: string, token?: string) {
    await this.prisma.pushDevice.deleteMany({ where: { driverId, ...(token ? { token } : {}) } });
  }

  private async accessToken(): Promise<string> {
    if (this.access && this.access.until > Date.now() + 60_000) return this.access.token;
    const res = await this.fetcher("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signedAssertion(this.sa!) }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) throw new Error(`accès Google refusé (${res.status} ${j.error ?? ""})`);
    this.access = { token: j.access_token, until: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
    return this.access.token;
  }

  /** Envoie à tous les téléphones du chauffeur. Ne lève jamais. Renvoie le nombre d'envois acceptés. */
  async toDriver(driverId: string, m: PushMessage): Promise<number> {
    if (!this.sa) return 0;
    try {
      const devices = await this.prisma.pushDevice.findMany({ where: { driverId }, select: { token: true } });
      if (!devices.length) return 0;
      const auth = await this.accessToken();
      let sent = 0;
      for (const { token } of devices) {
        const res = await this.fetcher(`https://fcm.googleapis.com/v1/projects/${this.sa.project_id}/messages:send`, {
          method: "POST",
          headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
          body: JSON.stringify(fcmMessage(token, m)),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) { sent++; continue; }
        const payload: any = await res.json().catch(() => ({}));
        if (tokenIsDead(res.status, payload)) await this.prisma.pushDevice.deleteMany({ where: { token } });
        else this.log.warn(`envoi refusé pour le chauffeur ${driverId} : ${res.status} ${payload?.error?.status ?? ""}`);
        if (res.status === 401) this.access = null;
      }
      return sent;
    } catch (e: any) {
      this.log.warn(`notification push chauffeur ${driverId} : ${e?.message ?? e}`);
      return 0;
    }
  }
}
