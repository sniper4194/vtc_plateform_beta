import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { cancellationFeeCents, driverCompensationCents } from "./bookings.service";
import { giveBackPenaltyCents, rescuePenaltyCents, sanctionFor, SANCTION_HOURS } from "./penalties";

/**
 * Tests de caractérisation (plan de recentrage CliCab Trip, §6.0) : ils figent les prix, commissions, frais d'annulation et
 * pénalités tels qu'ils sont AVANT le gel. Les mêmes entrées doivent donner exactement les mêmes montants après. Un écart
 * fait échouer ce test : il ne se corrige jamais en mettant à jour l'instantané sans décision métier écrite.
 */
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
  await prisma.$executeRawUnsafe('TRUNCATE "Quote","Ride","Booking","ApiKey","PartnerContract","Partner","AuditLog","PricingRuleSet","FlatRate" CASCADE');
});
afterAll(async () => { await app.close(); await prisma.$disconnect(); });

const CDG = { address: "Aéroport CDG T2", lat: 49.0097, lng: 2.5479 };
const ORLY = { address: "Aéroport d'Orly", lat: 48.7262, lng: 2.3652 };
const PARIS = { address: "10 rue de Rivoli, Paris", lat: 48.8566, lng: 2.3522 };
const BOULOGNE = { address: "5 avenue Victor Hugo, Boulogne-Billancourt", lat: 48.8397, lng: 2.2399 };
const CATS = ["GREEN", "BERLINE", "BUSINESS", "VAN", "PRESTIGE"] as const;
// Mercredi en journée, lundi de nuit, samedi : majorations comprises. Dates futures fixes.
const WHEN = { semaine: "2027-03-10T09:00:00.000Z", nuit: "2027-03-08T23:30:00.000Z", samedi: "2027-03-13T14:00:00.000Z" };

describe("caractérisation : prix et commissions inchangés", () => {
  it("devis par canal, type de partenaire, catégorie, trajet et moment", async () => {
    const partners = {
      b2b: (await call("/admin/partners", { admin: true, body: { name: "Caract B2B" } })).json,
      trip: (await call("/admin/partners", { admin: true, body: { name: "Caract Trip", trip: true } })).json,
      b2c: (await call("/admin/partners", { admin: true, body: { name: "Caract B2C" } })).json,
    };
    // Le canal se règle dans l'onglet Partenaires (pas à la création) : on le pose directement.
    await prisma.partner.update({ where: { id: partners.b2c.partnerId ?? partners.b2c.id }, data: { channel: "B2C" } });
    const rows: string[] = [];
    for (const [kind, p] of Object.entries(partners)) {
      for (const [route, [from, to]] of Object.entries({ "CDG→Paris": [CDG, PARIS], "Paris→Orly": [PARIS, ORLY], "Paris→Boulogne": [PARIS, BOULOGNE] })) {
        for (const [when, at] of Object.entries(WHEN)) {
          for (const category of CATS) {
            for (const [passengers, luggage] of [[1, 0], [3, 4]]) {
              const q = await call("/v1/quotes", { token: p.apiKey, body: { pickup: from, dropoff: to, pickupAt: at, category, passengers, luggage } });
              const j = q.json ?? {};
              const db = j.quoteId ? await prisma.quote.findUnique({ where: { id: j.quoteId } }) : null;
              rows.push(`${kind} ${route} ${when} ${category} ${passengers}p/${luggage}b → ${q.status} ` + (db
                ? `client=${db.priceCents} commission=${db.commissionCents} chauffeur=${db.driverNetCents} total=${JSON.stringify(j.total)} cat=${(db as any).category} forfait=${db.flatRateId ? "oui" : "non"}`
                : `${j.message}`));
            }
          }
        }
      }
    }
    expect(rows.join("\n")).toMatchSnapshot();
  });
});

describe("caractérisation : annulations et pénalités inchangées", () => {
  it("frais d'annulation, part du chauffeur, pénalités de restitution et d'appel à un sauveteur, sanctions", () => {
    const now = new Date("2027-03-10T09:00:00Z");
    const out: Record<string, unknown> = {};
    for (const h of [48, 24, 23.9, 2, 1.9, 0.5, -1]) out[`annulation ${h} h avant, 80 €`] = cancellationFeeCents(8000, new Date(now.getTime() + h * 3600_000), now);
    out["part chauffeur de 40 € de frais (course 80 €, commission 16 €)"] = driverCompensationCents(4000, { priceCents: 8000, commissionCents: 1600 });
    for (const m of [72 * 60, 48 * 60, 30 * 60, 24 * 60, 12 * 60, 6 * 60, 3 * 60, 0, -10]) {
      out[`restitution ${m} min avant, 50 €`] = giveBackPenaltyCents(5000, m);
      out[`sauveteur ${m} min avant, 50 €`] = rescuePenaltyCents(5000, m);
    }
    for (const s of [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5]) out[`récidive ${s}`] = `${sanctionFor(s)} (${SANCTION_HOURS[sanctionFor(s)]} h)`;
    expect(out).toMatchSnapshot();
  });
});
