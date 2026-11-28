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
beforeAll(async () => { app = await NestFactory.create(AppModule, { logger: false }); await app.listen(0); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`; });
afterAll(async () => { await app.close(); await prisma.$disconnect(); });
beforeEach(async () => { await prisma.$executeRawUnsafe('TRUNCATE "Partner","Driver","Ride","Booking","Quote","ApiKey","AuditLog","ReferralCode" CASCADE'); });
afterEach(() => { delete process.env.DEMO_DATA; delete process.env.APP_ENV; });

describe("données d'essai", () => {
  it("jamais sur le serveur réel : seulement en préproduction ou en démo locale", () => {
    expect(demoDataAllowed({})).toBe(false);
    expect(demoDataAllowed({ APP_ENV: "production" } as any)).toBe(false);
    expect(demoDataAllowed({ APP_ENV: "staging" } as any)).toBe(true);
    expect(demoDataAllowed({ DEMO_DATA: "1" } as any)).toBe(true);
  });

  it("refusées hors serveur de test ; créées une seule fois, avec les clés des partenaires", async () => {
    expect((await call("/admin/demo-data")).json).toEqual({ available: false, present: false });
    expect((await call("/admin/demo-data", {})).status).toBe(403);
    process.env.DEMO_DATA = "1";
    const r = await call("/admin/demo-data", {});
    expect(r.status).toBe(201);
    expect(r.json.partners.map((p: any) => p.range)).toEqual(["HOTEL", "DEPANNAGE", "ASSOCIATION", "CARE", null]);
    expect(r.json.partners.every((p: any) => p.key.startsWith("vtc_test_"))).toBe(true);
    expect(r.json.drivers).toHaveLength(6);
    expect(r.json.drivers.every((d: any) => d.phone.startsWith("+447700900"))).toBe(true); // numéros fictifs : aucun SMS réel
    // La clé ouvre bien l'espace de commande de la gamme.
    const care = r.json.partners.find((p: any) => p.range === "CARE").key;
    const s = await fetch(`${base}/v1/hotel/session`, { headers: { authorization: `Bearer ${care}` } });
    expect((await s.json()).space).toBe("Espace CliCab Care");
    // Courses à toutes les étapes, et le reste de la démonstration.
    const statuses = (await prisma.ride.groupBy({ by: ["status"], _count: true })).map((x) => x.status).sort();
    expect(statuses).toEqual(expect.arrayContaining(["ASSIGNED", "COMPLETED", "EN_ROUTE", "IN_PROGRESS"]));
    expect(await prisma.crmAccount.count()).toBe(4);
    expect(await prisma.supportTicket.count()).toBe(3);
    expect(await prisma.application.count()).toBe(1);
    expect(await prisma.lostItem.count()).toBe(1);
    expect(await prisma.incident.count()).toBe(1);
    expect((await call("/admin/demo-data")).json).toEqual({ available: true, present: true });
    expect((await call("/admin/demo-data", {})).status).toBe(409);
  }, 60_000);
});
