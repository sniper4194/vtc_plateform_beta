import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { classifyVehicle, matchCode, normalizeModel } from "./vehicle-class";
import { firstCompliant } from "./vehicle-rules";

const NOW = new Date("2026-12-01T12:00:00Z");
const recent = new Date("2024-03-01");
const c = (make: string, model: string, extra: Partial<Parameters<typeof classifyVehicle>[0]> = {}, opts: Parameters<typeof classifyVehicle>[1] = {}) =>
  classifyVehicle({ make, model, seats: 5, fuel: "THERMAL", firstRegistrationAt: recent, ...extra }, { now: NOW, ...opts });

describe("classement automatique (règles)", () => {
  it("modèles connus : gamme et classe CliCab, sans intervention", () => {
    expect(c("Toyota", "Camry", { fuel: "HYBRID" })).toMatchObject({ code: "S2", category: "BERLINE", status: "AUTO" });
    expect(c("Mercedes", "E-Class 220d")).toMatchObject({ code: "S3", category: "BUSINESS", status: "AUTO" });
    expect(c("BMW", "Série 7")).toMatchObject({ code: "S4", category: "PRESTIGE", status: "AUTO" });
    expect(c("BMW", "7 Series")).toMatchObject({ code: "S4" });
    expect(c("VW", "Caravelle", { seats: 8 })).toMatchObject({ code: "V1", category: "VAN", status: "AUTO" });
    expect(c("Toyota", "Prius+", { seats: 7 })).toMatchObject({ code: "V1" });
  });
  it("électrique (pas hybride) en Standard ou Comfort : classe Électrique", () => {
    expect(c("Tesla", "Model 3", { fuel: "ELECTRIC" })).toMatchObject({ code: "S2", category: "GREEN", status: "AUTO" });
    expect(c("Toyota", "Corolla", { fuel: "HYBRID" })).toMatchObject({ code: "S1", category: "BERLINE" });
    expect(c("Mercedes-Benz", "EQE", { fuel: "ELECTRIC" })).toMatchObject({ code: "S3", category: "BUSINESS" });
  });
  it("5008 et Jogger : les places départagent berline et van", () => {
    expect(c("Peugeot", "5008", { seats: 5 })).toMatchObject({ code: "S2", status: "AUTO" });
    expect(c("Peugeot", "5008", { seats: 7 })).toMatchObject({ code: "V1", status: "AUTO" });
    expect(c("Dacia", "Jogger", { seats: 7 })).toMatchObject({ code: "V1" });
    expect(c("Dacia", "Jogger", { seats: 5 })).toMatchObject({ code: "S1" });
  });
  it("Classe V, Panamera, Trafic : variante à préciser, la tour décide", () => {
    for (const [make, model] of [["Mercedes", "Classe V"], ["Porsche", "Panamera"], ["Renault", "Trafic"]]) {
      const r = c(make, model, { seats: 8 });
      expect(r.status).toBe("REVIEW");
      expect(r.code).toBeNull();
      expect(r.candidates.length).toBeGreaterThan(1);
    }
    expect(c("Mercedes", "Classe V VIP", { seats: 7 })).toMatchObject({ code: "V3", status: "AUTO" });
    expect(c("Porsche", "Panamera Executive")).toMatchObject({ code: "S4", status: "AUTO" });
  });
  it("modèle inconnu, van sans assez de places, trop ancien pour sa gamme, classe demandée différente : en revue", () => {
    expect(c("Lada", "Niva")).toMatchObject({ status: "REVIEW", code: null, category: null });
    expect(c("Lada", "Niva", {}, { requested: "BERLINE" })).toMatchObject({ status: "REVIEW", category: "BERLINE" });
    expect(c("Kia", "Carnival", { seats: 4 }).status).toBe("REVIEW");
    // S4 : 4 ans au plus ; jamais de déclassement automatique vers Business.
    const old = c("Audi", "A8", { firstRegistrationAt: new Date("2021-06-01") });
    expect(old).toMatchObject({ status: "REVIEW", code: "S4", category: "PRESTIGE" });
    expect(old.reasons.join(" ")).toMatch(/pas de déclassement/);
    expect(c("Skoda", "Superb", {}, { requested: "BUSINESS" })).toMatchObject({ status: "REVIEW", category: "BERLINE" });
    expect(c("Skoda", "Superb", {}, { requested: "BERLINE" }).status).toBe("AUTO");
  });
  it("une règle apprise par la tour l'emporte sur le catalogue", () => {
    expect(matchCode("Lada", "Niva", 5, [{ make: "lada", model: normalizeModel("Niva"), code: "S1" }])).toMatchObject({ code: "S1", known: true });
    expect(matchCode("Mercedes", "Classe V", 8, [{ make: "mercedes benz", model: "classe v", code: "V2" }]).code).toBe("V2");
  });
  it("dispatch : véhicule à classer exclu, places insuffisantes refusées", () => {
    const v = { active: true, category: "BERLINE", seats: 5, collector: false, fuel: "HYBRID" as const, firstRegistrationAt: recent, doors: 5, lengthMm: 4700, widthMm: 1800, powerKw: 100, features: [], classStatus: "AUTO" };
    expect(firstCompliant([v], "BERLINE", [], null, 4)).toBeTruthy();
    expect(firstCompliant([v], "BERLINE", [], null, 6)).toBeUndefined();
    expect(firstCompliant([{ ...v, classStatus: "REVIEW" }], "BERLINE", [], null, 1)).toBeUndefined();
  });
});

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
});
afterAll(async () => { await app.close(); await prisma.$disconnect(); });
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "VehicleModelRule","Document","Vehicle","Driver","Company","AuditLog" CASCADE');
});

describe("classement à l'inscription du véhicule", () => {
  async function company() {
    const r = await call("/admin/companies", { admin: true, body: { name: "Société Essai" } });
    return r.json.accessKey as string;
  }
  it("société : classe calculée sans rien choisir ; doute = à classer par la tour, décision tracée, modèle retenu", async () => {
    const key = await company();
    const preview = await call("/company/vehicle-class/preview", { token: key, body: { make: "Mercedes", model: "Classe E", seats: 5 } });
    expect(preview.json).toMatchObject({ code: "S3", category: "BUSINESS", status: "AUTO", cdgPriceEuros: 75 });

    const ok = await call("/company/vehicles", { token: key, body: { plate: "CL-001-AA", make: "Mercedes", model: "Classe E", seats: 5 } });
    expect(ok.status).toBe(201);
    expect(ok.json).toMatchObject({ category: "BUSINESS", classCode: "S3", classStatus: "AUTO", classBy: "auto" });

    // Demande de classe supérieure : jamais accordée d'office.
    const asked = await call("/company/vehicles", { token: key, body: { plate: "CL-002-AA", make: "Skoda", model: "Superb", seats: 5, category: "PRESTIGE" } });
    expect(asked.json).toMatchObject({ classStatus: "REVIEW", category: "BERLINE" });

    const unknown = await call("/company/vehicles", { token: key, body: { plate: "CL-003-AA", make: "Lada", model: "Niva", seats: 5 } });
    expect(unknown.json.classStatus).toBe("REVIEW");

    const q = await call("/admin/vehicle-class", { admin: true });
    expect(q.json.vehicles.map((v: any) => v.plate).sort()).toEqual(["CL-002-AA", "CL-003-AA"]);
    expect(q.json.vehicles.find((v: any) => v.plate === "CL-003-AA").reasons[0]).toMatch(/catalogue/);

    // Motif obligatoire.
    expect((await call(`/admin/vehicle-class/${unknown.json.id}`, { admin: true, body: { category: "BERLINE", code: "S1" } })).status).toBe(422);
    const d = await call(`/admin/vehicle-class/${unknown.json.id}`, { admin: true, body: { category: "BERLINE", code: "S1", reason: "Carte grise vue", remember: true } });
    expect(d.status).toBe(201);
    expect(await prisma.vehicle.findUnique({ where: { id: unknown.json.id } })).toMatchObject({ classStatus: "CONFIRMED", category: "BERLINE", classCode: "S1" });
    expect(await prisma.auditLog.count({ where: { action: "vehicle.class_decided", entityId: unknown.json.id } })).toBe(1);

    // Le modèle appris : la Niva suivante est classée sans attendre.
    const next = await call("/company/vehicles", { token: key, body: { plate: "CL-004-AA", make: "LADA", model: "niva", seats: 5 } });
    expect(next.json).toMatchObject({ classStatus: "AUTO", classCode: "S1", category: "BERLINE" });
    expect((await call("/admin/vehicle-class", { admin: true })).json.vehicles).toHaveLength(1);
  });

  it("tour : la classe choisie par la tour est une décision ; sans classe, classement automatique", async () => {
    const mine = await call("/admin/drivers", { admin: true, body: { firstName: "Inès", lastName: "Moreau", phone: "+33600170001", email: "ines@test.fr", vehicle: { plate: "TW-001-AA", make: "Lada", model: "Niva", category: "BERLINE" } } });
    expect(mine.json.vehicles[0]).toMatchObject({ classStatus: "CONFIRMED", category: "BERLINE", classBy: "service" });
    const auto = await call("/admin/drivers", { admin: true, body: { firstName: "Hugo", lastName: "Petit", phone: "+33600170002", email: "hugo@test.fr", vehicle: { plate: "TW-002-AA", make: "Audi", model: "A8", seats: 5 } } });
    expect(auto.json.vehicles[0]).toMatchObject({ classStatus: "AUTO", category: "PRESTIGE", classCode: "S4" });
  });

  it("contrôle d'accès : une société ne décide pas, un chauffeur ne voit rien", async () => {
    const key = await company();
    const v = await call("/company/vehicles", { token: key, body: { plate: "AC-001-AA", make: "Lada", model: "Niva", seats: 5 } });
    expect((await call("/admin/vehicle-class", { token: key })).status).toBe(401);
    expect((await call(`/admin/vehicle-class/${v.json.id}`, { token: key, body: { category: "BERLINE", reason: "moi-même" } })).status).toBe(401);
    expect((await call("/company/vehicle-class/preview", { body: { make: "A", model: "B" } })).status).toBe(401);
  });
});
