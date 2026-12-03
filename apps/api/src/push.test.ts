import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { NotificationsService } from "./notifications";
import { fcmMessage, parseServiceAccount, PushService, signedAssertion, tokenIsDead, type ServiceAccount } from "./push";
import { open, seal } from "./secret-box";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const SA: ServiceAccount = { project_id: "hopcab-essai", client_email: "push@hopcab-essai.iam.gserviceaccount.com", private_key: pem };
const FILE = JSON.stringify({ type: "service_account", ...SA, private_key_id: "x" }, null, 2);

describe("clé du compte de service", () => {
  it("lit le fichier collé tel quel, sur une seule ligne, ou en base64", () => {
    expect(parseServiceAccount(FILE)?.project_id).toBe("hopcab-essai");
    expect(parseServiceAccount(FILE.replace(/\n\s*/g, " "))?.client_email).toBe(SA.client_email);
    expect(parseServiceAccount(Buffer.from(FILE).toString("base64"))?.private_key).toBe(pem);
  });
  it("refuse ce qui n'est pas une clé (vide, texte, JSON incomplet)", () => {
    expect(parseServiceAccount(undefined)).toBeNull();
    expect(parseServiceAccount("  ")).toBeNull();
    expect(parseServiceAccount("bonjour")).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ project_id: "x" }))).toBeNull();
  });
  it("le jeton signé est vérifiable avec la clé publique et limité à l'envoi de notifications", () => {
    const jwt = signedAssertion(SA, 1_800_000_000);
    const [h, c, sig] = jwt.split(".");
    const v = createVerify("RSA-SHA256"); v.update(`${h}.${c}`);
    expect(v.verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    expect(claims).toMatchObject({ iss: SA.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", iat: 1_800_000_000, exp: 1_800_003_600 });
  });
});

describe("message envoyé à Firebase", () => {
  it("priorité haute, canal Android, texte raccourci", () => {
    const m = fcmMessage("tok", { title: "Nouvelle course à prendre", body: "x".repeat(300), channel: "driver-offers-2", data: { rideId: "r1" } }).message;
    expect(m.android).toMatchObject({ priority: "HIGH", notification: { channel_id: "driver-offers-2", sound: "default" } });
    expect(m.notification.body.length).toBe(238);
    expect(m.data).toEqual({ rideId: "r1" });
  });
  it("reconnaît un téléphone qui n'existe plus", () => {
    expect(tokenIsDead(404, {})).toBe(true);
    expect(tokenIsDead(400, { error: { status: "INVALID_ARGUMENT", details: [{ errorCode: "UNREGISTERED" }] } })).toBe(true);
    expect(tokenIsDead(400, { error: { status: "INVALID_ARGUMENT", message: "The registration token is not a valid FCM registration token" } })).toBe(true);
    expect(tokenIsDead(500, { error: { status: "INTERNAL" } })).toBe(false);
    expect(tokenIsDead(429, { error: { status: "RESOURCE_EXHAUSTED" } })).toBe(false);
  });
});

const prisma = new PrismaClient();
let app: INestApplication;
let base: string;
let push: PushService;
let sent: { url: string; body: any }[] = [];
let fcmStatus = 200;
let googleRefuses = false;

async function call(path: string, opts: { token?: string; admin?: boolean; body?: unknown; method?: string } = {}) {
  const res = await fetch(base + path, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers: { "content-type": "application/json", ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.admin ? { "x-admin-token": "test-admin-token-test-admin-token" } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

beforeAll(async () => {
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0);
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  push = app.get(PushService);
  // Faux Google : on enregistre ce qui partirait, rien ne sort de la machine.
  push.fetcher = (async (url: any, init: any) => {
    const u = String(url);
    if (u.startsWith("https://oauth2.googleapis.com/")) return googleRefuses ? new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }) : new Response(JSON.stringify({ access_token: "acces-essai", expires_in: 3600 }), { status: 200 });
    sent.push({ url: u, body: JSON.parse(init.body) });
    return fcmStatus === 200 ? new Response("{}", { status: 200 }) : new Response(JSON.stringify({ error: { status: "NOT_FOUND" } }), { status: fcmStatus });
  }) as typeof fetch;
});
afterAll(async () => { push.configure(null); await app.close(); await prisma.$disconnect(); });
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "PushDevice","AppSecret","AdminUser","Notification","OtpCode","Document","Vehicle","Driver","AuditLog" CASCADE');
  sent = []; fcmStatus = 200; googleRefuses = false; push.configure(SA);
});

let n = 0;
async function mkDriver() {
  n++;
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `P${n}`, lastName: "Test", phone: `+3360007${String(n).padStart(4, "0")}`, email: `p${n}@test.fr`, vehicle: { plate: `PU-${String(n).padStart(3, "0")}-ZZ`, make: "Toyota", model: "Camry", category: "BERLINE" } } });
  expect(r.status).toBe(201);
  const token: string = (await call("/driver/login", { body: { phone: r.json.phone, code: "000000" } })).json.token;
  return { id: r.json.id as string, token };
}
const flush = () => new Promise((r) => setTimeout(r, 50));
const TOKEN = "fcm-jeton-essai-0123456789-abcdefghij";

describe("notifications push du chauffeur", () => {
  it("le téléphone s'enregistre, reçoit offres et messages, puis plus rien après la déconnexion", async () => {
    const d = await mkDriver();
    expect((await call("/driver/push", { body: { token: TOKEN, platform: "android" } })).status).toBe(401);
    expect((await call("/driver/push", { token: d.token, body: { token: "court", platform: "android" } })).status).toBe(422);
    const r = await call("/driver/push", { token: d.token, body: { token: TOKEN, platform: "android" } });
    expect(r.status).toBe(201);
    expect(r.json).toEqual({ ok: true, enabled: true });

    const notif = app.get(NotificationsService);
    notif.notifyDriver(d.id, "28/11/2026 21:30 · Aéroport CDG → Paris", { rideId: "r-1" });
    await notif.toDriver(d.id, { type: "message", title: "Message de la tour", body: "Rappelez-nous" });
    await flush();
    expect(sent).toHaveLength(2);
    expect(sent[0].url).toBe("https://fcm.googleapis.com/v1/projects/hopcab-essai/messages:send");
    expect(sent[0].body.message).toMatchObject({ token: TOKEN, notification: { title: "Nouvelle course à prendre" }, data: { type: "offer", rideId: "r-1" }, android: { notification: { channel_id: "driver-offers-2" } } });
    expect(sent[1].body.message).toMatchObject({ notification: { title: "Message de la tour" }, android: { notification: { channel_id: "driver-messages" } } });

    expect((await call("/driver/push/remove", { token: d.token, body: { token: TOKEN } })).status).toBe(201);
    notif.notifyDriver(d.id, "autre course");
    await flush();
    expect(sent).toHaveLength(2);
  });

  it("le même téléphone repris par un autre chauffeur ne sonne plus pour le premier", async () => {
    const a = await mkDriver(), b = await mkDriver();
    await call("/driver/push", { token: a.token, body: { token: TOKEN, platform: "android" } });
    await call("/driver/push", { token: b.token, body: { token: TOKEN, platform: "android" } });
    expect(await push.toDriver(a.id, { title: "t", body: "b" })).toBe(0);
    expect(await push.toDriver(b.id, { title: "t", body: "b" })).toBe(1);
  });

  it("un téléphone déclaré inconnu par Firebase est oublié", async () => {
    const d = await mkDriver();
    await call("/driver/push", { token: d.token, body: { token: TOKEN, platform: "android" } });
    fcmStatus = 404;
    expect(await push.toDriver(d.id, { title: "t", body: "b" })).toBe(0);
    expect(await prisma.pushDevice.count()).toBe(0);
  });

  it("révocation des accès par la tour : le téléphone ne reçoit plus d'offres", async () => {
    const d = await mkDriver();
    await call("/driver/push", { token: d.token, body: { token: TOKEN, platform: "android" } });
    await app.get((await import("./driver-auth.service")).DriverAuthService).revoke(d.id, "admin:test", "téléphone perdu", false);
    expect(await prisma.pushDevice.count()).toBe(0);
  });

  it("bouton d'essai de la tour : dit s'il y a un téléphone et ce que Firebase répond", async () => {
    const d = await mkDriver();
    const t1 = await call("/admin/push-config/test", { admin: true, body: { driverId: d.id } });
    expect(t1.status).toBe(201);
    expect(t1.json).toMatchObject({ enabled: true, devices: 0, sent: 0, errors: [] });
    await call("/driver/push", { token: d.token, body: { token: TOKEN, platform: "android" } });
    expect((await call("/admin/push-config", { admin: true })).json.phones).toBe(1);
    const t2 = await call("/admin/push-config/test", { admin: true, body: { driverId: d.id } });
    expect(t2.json).toMatchObject({ enabled: true, devices: 1, sent: 1, errors: [] });
    expect(sent.at(-1)!.body.message.notification.title).toBe("Essai HopCab");
    fcmStatus = 404;
    const t3 = await call("/admin/push-config/test", { admin: true, body: { driverId: d.id } });
    expect(t3.json).toMatchObject({ devices: 1, sent: 0 });
    expect(t3.json.errors[0]).toMatch(/inconnu de Firebase/);
    expect((await call("/admin/push-config/test", { admin: true, body: { driverId: "x" } })).status).toBe(422);
  });

  it("sans clé configurée : rien n'est envoyé et rien ne casse", async () => {
    push.configure(null);
    const d = await mkDriver();
    const r = await call("/driver/push", { token: d.token, body: { token: TOKEN, platform: "android" } });
    expect(r.json.enabled).toBe(false);
    expect(await push.toDriver(d.id, { title: "t", body: "b" })).toBe(0);
    expect(sent).toHaveLength(0);
  });
});

describe("coffre des secrets", () => {
  it("se relit avec le même TOKEN_SECRET, pas avec un autre, et refuse un texte abîmé", () => {
    const box = seal(FILE, "secret-de-test-secret-de-test-123");
    expect(box).not.toContain("BEGIN PRIVATE KEY");
    expect(open(box, "secret-de-test-secret-de-test-123")).toBe(FILE);
    expect(open(box, "un-autre-secret-un-autre-secret-12")).toBeNull();
    expect(open(box.slice(0, -4) + "AAAA", "secret-de-test-secret-de-test-123")).toBeNull();
    expect(open("n'importe quoi", "x")).toBeNull();
  });
});

describe("clé Firebase collée dans la tour", () => {
  const PW = "une-phrase-de-passe-solide";
  async function session(email: string, role: "ADMIN" | "DISPATCHER") {
    expect((await call("/admin/users", { admin: true, body: { email, name: email.split("@")[0], role, password: PW } })).status).toBe(201);
    return (await call("/auth/login", { body: { email, password: PW } })).json.token as string;
  }

  it("un administrateur la colle une fois ; elle sert aux envois, n'est jamais réaffichée, et peut être retirée", async () => {
    push.configure(null); push.reloadStore();
    const admin = await session("ines.morel@exemple.fr", "ADMIN");
    expect((await call("/admin/push-config", { token: admin })).json).toMatchObject({ enabled: false, source: null, tower: null });

    const r = await call("/admin/push-config", { token: admin, body: { serviceAccount: FILE } });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ enabled: true, source: "tower", projectId: "hopcab-essai", clientEmail: SA.client_email, tower: { updatedBy: "admin:ines.morel@exemple.fr" } });
    expect(JSON.stringify(r.json)).not.toMatch(/PRIVATE KEY/);
    const row = await prisma.appSecret.findUniqueOrThrow({ where: { name: "FCM_SERVICE_ACCOUNT" } });
    expect(row.ciphertext).not.toMatch(/PRIVATE KEY|hopcab-essai/);
    expect(await prisma.auditLog.count({ where: { action: "push.key_saved" } })).toBe(1);

    // Après un redémarrage du serveur, la clé est relue depuis la base.
    push.reloadStore();
    const d = await mkDriver();
    await call("/driver/push", { token: d.token, body: { token: TOKEN, platform: "android" } });
    expect(await push.toDriver(d.id, { title: "t", body: "b" })).toBe(1);
    expect(sent.at(-1)!.url).toContain("/projects/hopcab-essai/");

    expect((await call("/admin/push-config", { token: admin, method: "DELETE" })).json).toMatchObject({ enabled: false, tower: null });
    expect(await push.toDriver(d.id, { title: "t", body: "b" })).toBe(0);
  });

  it("refuse un texte qui n'est pas une clé, et une clé que Google refuse ; rien n'est enregistré", async () => {
    push.configure(null); push.reloadStore();
    const admin = await session("noah.petit@exemple.fr", "ADMIN");
    expect((await call("/admin/push-config", { token: admin, body: { serviceAccount: "bonjour" } })).status).toBe(422);
    googleRefuses = true;
    const r = await call("/admin/push-config", { token: admin, body: { serviceAccount: Buffer.from(FILE).toString("base64") } });
    expect(r.status).toBe(422);
    expect(r.json.message).toMatch(/Google refuse cette clé/);
    expect(await prisma.appSecret.count()).toBe(0);
    // Google injoignable : la clé n'est pas accusée.
    const real = push.fetcher;
    push.fetcher = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
    try {
      const n = await call("/admin/push-config", { token: admin, body: { serviceAccount: FILE } });
      expect(n.status).toBe(502);
      expect(n.json.message).toMatch(/n'arrive pas à joindre Google/);
    } finally { push.fetcher = real; }
    expect(await prisma.appSecret.count()).toBe(0);
  });

  it("réservé aux administrateurs nominatifs ; refusé si hPanel fournit déjà la clé", async () => {
    push.configure(null); push.reloadStore();
    const dispatcher = await session("leo.garnier@exemple.fr", "DISPATCHER");
    expect((await call("/admin/push-config", { token: dispatcher, body: { serviceAccount: FILE } })).status).toBe(403);
    expect((await call("/admin/push-config", { token: dispatcher })).status).toBe(403);
    expect((await call("/admin/push-config", { admin: true, body: { serviceAccount: FILE } })).status).toBe(403);
    push.configure(SA);
    const admin = await session("yuki.tanaka@exemple.fr", "ADMIN");
    expect((await call("/admin/push-config", { token: admin, body: { serviceAccount: FILE } })).status).toBe(409);
    expect((await call("/admin/push-config", { token: admin })).json).toMatchObject({ enabled: true, source: "env" });
  });
});
