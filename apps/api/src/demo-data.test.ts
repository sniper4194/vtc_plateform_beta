import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { demoDataAllowed } from "./demo-data";

const prisma = new PrismaClient();
let app: INestApplication;
let base: string;
const call = async (path: string, body?: unknown) => {
  const r = await fetch(base + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-admin-token": "test-admin-token-test-admin-token" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); return { status: r.status, json: t ? JSON.parse(t) : null };
};
beforeAll(async () => { app = await NestFactory.create(AppModule, { logger: ["error"] }); await app.listen(0); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`; });
afterAll(async () => { await app.close(); await prisma.$disconnect(); });
beforeEach(async () => { await prisma.$executeRawUnsafe('TRUNCATE "Partner","Driver","Company","Vehicle","Ride","Booking","Quote","ApiKey","AuditLog","ReferralCode","AppSecret","CrmAccount","SupportTicket","Application","Notification","OtpCode" CASCADE'); });
afterEach(() => { delete process.env.DEMO_DATA; delete process.env.APP_ENV; });

describe("données d'essai", () => {
  it("jamais sur le serveur réel : seulement en préproduction ou en démo locale", () => {
    expect(demoDataAllowed({})).toBe(false);
    expect(demoDataAllowed({ APP_ENV: "production" } as any)).toBe(false);
    expect(demoDataAllowed({ APP_ENV: "staging" } as any)).toBe(true);
    expect(demoDataAllowed({ DEMO_DATA: "1" } as any)).toBe(true);
  });

  it("refusées hors serveur de test ; démo HopCab Trip complète ; code d'essai des seuls numéros fictifs ; effacement sélectif", async () => {
    expect((await call("/admin/demo-data")).json).toEqual({ available: false, present: false });
    expect((await call("/admin/demo-data", {})).status).toBe(403);
    expect((await fetch(`${base}/admin/demo-data`, { method: "DELETE", headers: { "x-admin-token": "test-admin-token-test-admin-token" } })).status).toBe(403);
    // Données de l'utilisateur, qui doivent survivre à l'effacement.
    const mine = (await call("/admin/partners", { name: "Mon partenaire à moi" })).json;
    const myDriver = (await call("/admin/drivers", { firstName: "Moi", lastName: "Même", phone: "+33612345678", email: "moi@test.fr", vehicle: { plate: "MO-123-MI", make: "Skoda", model: "Superb", category: "BERLINE" } })).json;
    process.env.DEMO_DATA = "1";
    const r = await call("/admin/demo-data", {});
    if (r.status !== 201) console.log("CREATION", JSON.stringify(r.json));
    expect(r.status).toBe(201);
    expect(r.json.driverCode).toMatch(/^\d{6}$/);
    expect(r.json.partners).toHaveLength(2);
    expect(r.json.drivers).toHaveLength(11);
    expect(r.json.drivers.filter((d: any) => d.role === "sauveteur")).toHaveLength(3);
    expect(r.json.drivers.every((d: any) => d.phone.startsWith("+447700900"))).toBe(true); // numéros fictifs : aucun SMS réel
    expect(r.json.company.key).toBeTruthy();
    // Tous les donneurs d'ordre sont HopCab Trip (seul service ouvert).
    expect(await prisma.partner.count({ where: { name: { endsWith: "(essai)" }, trip: false } })).toBe(0);
    // Situations : à attribuer, attribuée, en route, sur place, à bord, terminée, annulée ; appel à un sauveteur ouvert.
    const statuses = (await prisma.ride.groupBy({ by: ["status"], _count: true })).map((x) => x.status);
    expect(statuses).toEqual(expect.arrayContaining(["ASSIGNED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS", "COMPLETED", "CANCELLED_BY_PARTNER"]));
    expect(await prisma.rescueRequest.count({ where: { status: "OPEN" } })).toBe(1);
    expect(await prisma.document.count({ where: { status: "PENDING" } })).toBeGreaterThan(5);
    expect(await prisma.document.count({ where: { status: "REJECTED", rejectReason: { not: null } } })).toBe(1);
    // Code d'essai : un chauffeur fictif se connecte ; un vrai numéro, jamais.
    const ok = await call("/driver/login", { phone: "+447700900107", code: r.json.driverCode });
    expect(ok.status).toBe(201);
    expect((await call("/driver/login", { phone: "+33612345678", code: r.json.driverCode })).status).toBe(401);
    // Les 3 sauveteurs voient l'appel à l'aide.
    // Vagues : au moins le sauveteur le plus proche est appelé tout de suite.
    let seen = 0;
    for (const phone of ["+447700900107", "+447700900108", "+447700900109"]) {
      const t = (await call("/driver/login", { phone, code: r.json.driverCode })).json.token;
      const inc = await (await fetch(`${base}/driver/rescue/incoming`, { headers: { authorization: `Bearer ${t}` } })).json();
      seen += Array.isArray(inc) ? inc.length : (inc?.requests?.length ?? 0);
    }
    expect(seen).toBeGreaterThanOrEqual(1);
    // Fichier CSV fictif : se lit dans l'aperçu de l'import.
    const csv = await (await fetch(`${base}/admin/demo-data/import.csv`, { headers: { "x-admin-token": "test-admin-token-test-admin-token" } })).text();
    const atlas = await prisma.partner.findFirstOrThrow({ where: { name: "Atlas Transferts (essai)" } });
    const pv = await call("/admin/imports/preview", { partnerId: atlas.id, csv });
    expect(pv.status).toBe(201);
    expect(JSON.stringify(pv.json)).toContain("ATL-50101");
    expect((await call("/admin/demo-data")).json).toMatchObject({ available: true, present: true, driverCode: r.json.driverCode });
    expect((await call("/admin/demo-data", {})).status).toBe(409);
    // Effacement : seulement l'essai.
    const del = await fetch(`${base}/admin/demo-data`, { method: "DELETE", headers: { "x-admin-token": "test-admin-token-test-admin-token" } });
    expect(del.status).toBe(200);
    expect(await prisma.driver.count({ where: { phone: { startsWith: "+447700900" } } })).toBe(0);
    expect(await prisma.partner.count({ where: { name: { endsWith: "(essai)" } } })).toBe(0);
    expect(await prisma.partner.count({ where: { id: mine.partnerId ?? mine.id } })).toBe(1);
    expect(await prisma.driver.count({ where: { id: myDriver.id } })).toBe(1);
    expect((await call("/admin/demo-data")).json).toMatchObject({ present: false });
    expect((await call("/driver/login", { phone: "+447700900107", code: r.json.driverCode })).status).toBe(401);
    // Recréable aussitôt.
    expect((await call("/admin/demo-data", {})).status).toBe(201);
  }, 120_000);
});
