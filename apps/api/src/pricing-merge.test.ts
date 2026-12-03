import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { DEFAULT_PRICING, mergeFlats, mergePricing } from "./quotes.service";

/** Grille enregistrée avant l'ajout de Prestige (comme sur le serveur de test). */
const OLD = { ...DEFAULT_PRICING, categoryMultiplier: { BERLINE: 1, BUSINESS: 1.3, VAN: 1.7, GREEN: 1.1 } };

describe("grille enregistrée sans les catégories récentes", () => {
  it("les catégories absentes reprennent la valeur par défaut, les valeurs enregistrées restent prioritaires", () => {
    const m = mergePricing({ ...OLD, categoryMultiplier: { ...OLD.categoryMultiplier, VAN: 1.6 } });
    expect(m.categoryMultiplier).toMatchObject({ PRESTIGE: 2, VAN: 1.6, BERLINE: 1 });
    expect(mergePricing(null)).toBe(DEFAULT_PRICING);
    const f = mergeFlats([{ id: "x", fromZone: "PARIS", toZone: "CDG", bidirectional: true, prices: { BERLINE: 58 } }]);
    expect(f[0].prices).toMatchObject({ BERLINE: 58, PRESTIGE: 110 });
  });
});

const prisma = new PrismaClient();
let app: INestApplication;
let base: string;
beforeAll(async () => {
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0);
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});
afterEach(async () => { await prisma.pricingRuleSet.deleteMany(); await prisma.flatRate.deleteMany(); });
afterAll(async () => { await app.close(); await prisma.$disconnect(); });

describe("devis Prestige avec une grille enregistrée ancienne", () => {
  it("ne plante plus (erreur 500 constatée) : forfait CDG Prestige 110 €", async () => {
    await prisma.pricingRuleSet.create({ data: { name: "Grille de test", config: OLD as any } });
    await prisma.flatRate.create({ data: { fromZone: "CDG", toZone: "PARIS", bidirectional: true, prices: { VAN: 95, GREEN: 60, BERLINE: 55, BUSINESS: 75 } } });
    const p = await (await fetch(base + "/admin/partners", { method: "POST", headers: { "content-type": "application/json", "x-admin-token": "test-admin-token-test-admin-token" }, body: JSON.stringify({ name: "Hôtel Grille" }) })).json();
    const q = await fetch(base + "/v1/quotes", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${p.apiKey}` },
      body: JSON.stringify({ pickup: { address: "Aéroport CDG T2", lat: 49.0097, lng: 2.5479 }, dropoff: { address: "10 rue de Rivoli, Paris", lat: 48.8566, lng: 2.3522 }, pickupAt: new Date(Date.now() + 86400_000).toISOString(), category: "PRESTIGE", passengers: 1, luggage: 0 }),
    });
    expect(q.status).toBe(201);
    expect(await q.json()).toMatchObject({ category: "PRESTIGE", total: 110 });
  });
});
