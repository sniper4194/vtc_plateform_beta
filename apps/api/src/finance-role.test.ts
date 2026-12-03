import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";

const prisma = new PrismaClient();
let app: INestApplication;
let base: string;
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
  await prisma.$executeRawUnsafe('TRUNCATE "AdminUser","AuditLog" CASCADE');
});
afterAll(async () => { await app.close(); await prisma.$disconnect(); });

async function staff(role: string, email: string) {
  const password = "Grenier-Bleu-Etoile-2027!";
  const c = await call("/admin/users", { admin: true, body: { email, name: `Compte ${role}`, role, password } });
  expect(c.status).toBe(201);
  const l = await call("/auth/login", { body: { email, password } });
  expect(l.status).toBe(201);
  return l.json.token as string;
}

describe("rôle Financier (comptabilité seulement)", () => {
  it("le financier voit la comptabilité, rien d'autre ; le régulateur ne voit pas la comptabilité ; l'administrateur voit tout", async () => {
    const fin = await staff("FINANCE", "compta@hopcab.test");
    const disp = await staff("DISPATCHER", "regul@hopcab.test");
    const adm = await staff("ADMIN", "chef@hopcab.test");
    // Comptabilité
    for (const p of ["/admin/payments/settings", "/admin/payments/batches", "/admin/payments/invoices", "/admin/channels/report", "/admin/covers"]) {
      expect((await call(p, { token: fin })).status).toBe(200);
      expect((await call(p, { token: adm })).status).toBe(200);
      expect((await call(p, { token: disp })).status).toBe(403);
    }
    // Son compte : oui. Courses, chauffeurs, alertes, équipe, partenaires : non.
    expect((await call("/auth/me", { token: fin })).json).toMatchObject({ role: "FINANCE" });
    for (const p of ["/admin/rides", "/admin/drivers", "/admin/alerts", "/admin/users", "/admin/partners", "/admin/live"]) {
      expect((await call(p, { token: fin })).status).toBe(403);
    }
    expect((await call("/admin/rides", { token: disp })).status).toBe(200);
    // Seuls financier et administrateur préparent un lot.
    expect((await call("/admin/payments/batches", { token: fin, body: {} })).status).toBe(201);
  });
});
