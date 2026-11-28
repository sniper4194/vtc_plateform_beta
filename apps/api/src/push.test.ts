import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { NotificationsService } from "./notifications";
import { fcmMessage, parseServiceAccount, PushService, signedAssertion, tokenIsDead, type ServiceAccount } from "./push";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const SA: ServiceAccount = { project_id: "clicab-essai", client_email: "push@clicab-essai.iam.gserviceaccount.com", private_key: pem };
const FILE = JSON.stringify({ type: "service_account", ...SA, private_key_id: "x" }, null, 2);

describe("clé du compte de service", () => {
  it("lit le fichier collé tel quel, sur une seule ligne, ou en base64", () => {
    expect(parseServiceAccount(FILE)?.project_id).toBe("clicab-essai");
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
    const m = fcmMessage("tok", { title: "Nouvelle course à prendre", body: "x".repeat(300), channel: "driver-offers", data: { rideId: "r1" } }).message;
    expect(m.android).toMatchObject({ priority: "HIGH", notification: { channel_id: "driver-offers", sound: "default" } });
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

async function call(path: string, opts: { token?: string; admin?: boolean; body?: unknown } = {}) {
  const res = await fetch(base + path, {
    method: opts.body !== undefined ? "POST" : "GET",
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
    if (u.startsWith("https://oauth2.googleapis.com/")) return new Response(JSON.stringify({ access_token: "acces-essai", expires_in: 3600 }), { status: 200 });
    sent.push({ url: u, body: JSON.parse(init.body) });
    return fcmStatus === 200 ? new Response("{}", { status: 200 }) : new Response(JSON.stringify({ error: { status: "NOT_FOUND" } }), { status: fcmStatus });
  }) as typeof fetch;
});
afterAll(async () => { push.configure(null); await app.close(); await prisma.$disconnect(); });
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "PushDevice","Notification","OtpCode","Document","Vehicle","Driver","AuditLog" CASCADE');
  sent = []; fcmStatus = 200; push.configure(SA);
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
    expect(sent[0].url).toBe("https://fcm.googleapis.com/v1/projects/clicab-essai/messages:send");
    expect(sent[0].body.message).toMatchObject({ token: TOKEN, notification: { title: "Nouvelle course à prendre" }, data: { type: "offer", rideId: "r-1" }, android: { notification: { channel_id: "driver-offers" } } });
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

  it("sans clé configurée : rien n'est envoyé et rien ne casse", async () => {
    push.configure(null);
    const d = await mkDriver();
    const r = await call("/driver/push", { token: d.token, body: { token: TOKEN, platform: "android" } });
    expect(r.json.enabled).toBe(false);
    expect(await push.toDriver(d.id, { title: "t", body: "b" })).toBe(0);
    expect(sent).toHaveLength(0);
  });
});
