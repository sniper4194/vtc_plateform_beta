import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { checkFile, openBytes, sealBytes, sniffMime } from "./documents";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(400, 65)]);
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(400, 1)]);

describe("contrôle des fichiers", () => {
  it("type réel lu sur les premiers octets (le nom ou le type déclaré ne suffisent pas)", () => {
    expect(sniffMime(JPEG)).toBe("image/jpeg");
    expect(sniffMime(PDF)).toBe("application/pdf");
    expect(sniffMime(EXE)).toBeNull();
    expect(() => checkFile(EXE.toString("base64"))).toThrow(/Format non accepté/);
    expect(() => checkFile(JPEG.toString("base64"), 300)).toThrow(/trop lourd/);
    expect(() => checkFile("pas du base64 !")).toThrow(/illisible/);
    expect(checkFile(`data:image/jpeg;base64,${JPEG.toString("base64")}`).mime).toBe("image/jpeg");
  });
  it("chiffrement : relu avec la même clé, refusé avec une autre ou s'il est modifié", () => {
    const s = sealBytes(PDF, "cle-a-cle-a-cle-a-cle-a-cle-a-cle-a");
    expect(s.includes(Buffer.from("%PDF"))).toBe(false);
    expect(openBytes(s, "cle-a-cle-a-cle-a-cle-a-cle-a-cle-a")?.equals(PDF)).toBe(true);
    expect(openBytes(s, "autre-cle-autre-cle-autre-cle-autre")).toBeNull();
    const t = Buffer.from(s); t[t.length - 1] ^= 1;
    expect(openBytes(t, "cle-a-cle-a-cle-a-cle-a-cle-a-cle-a")).toBeNull();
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
  const buf = Buffer.from(await res.arrayBuffer());
  let json: any = null; try { json = JSON.parse(buf.toString("utf8")); } catch { /* fichier */ }
  return { status: res.status, json, buf, type: res.headers.get("content-type"), csp: res.headers.get("content-security-policy") };
}
beforeAll(async () => {
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0);
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});
afterAll(async () => { await app.close(); await prisma.$disconnect(); });
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "DocumentFile","DocumentReminder","Document","Notification","OtpCode","Vehicle","Driver","Company","AuditLog" CASCADE');
});
afterEach(() => { delete process.env.DOCUMENT_MAX_KB; });

let n = 0;
async function driver() {
  n++;
  const phone = `+3360055${String(n).padStart(4, "0")}`;
  const r = await call("/admin/drivers", { admin: true, body: { firstName: `Ines${n}`, lastName: "Okafor", phone, email: `doc${n}@test.fr`, vehicle: { plate: `DC-${String(n).padStart(3, "0")}-ZZ`, make: "Skoda", model: "Superb", category: "BERLINE" } } });
  const token = (await call("/driver/login", { body: { phone, code: "000000" } })).json.token as string;
  const vehicleId = (await prisma.vehicle.findFirstOrThrow({ where: { driverId: r.json.id } })).id;
  return { id: r.json.id as string, token, vehicleId };
}

describe("envoi des documents par le chauffeur", () => {
  it("photo ou PDF envoyés, chiffrés en base, relus par le chauffeur ; la tour les voit et la consultation est tracée", async () => {
    const d = await driver();
    const before = (await call("/driver/documents", { token: d.token })).json;
    expect(before.missing).toEqual(expect.arrayContaining(["VTC_CARD", "DRIVING_LICENSE", "INSURANCE", "ID"]));
    const photo = await call("/driver/documents", { token: d.token, body: { type: "VTC_CARD", content: JPEG.toString("base64") } });
    expect(photo.status).toBe(201);
    expect(photo.json).toMatchObject({ type: "VTC_CARD", status: "PENDING", file: { mime: "image/jpeg", sizeBytes: JPEG.length } });
    const pdf = await call("/driver/documents", { token: d.token, body: { type: "REGISTRATION_CERT", vehicleId: d.vehicleId, fileName: "carte-grise.pdf", content: PDF.toString("base64") } });
    expect(pdf.json).toMatchObject({ vehicleId: d.vehicleId, file: { mime: "application/pdf" } });
    // Chiffré en base : le contenu stocké n'est pas le fichier.
    const stored = await prisma.documentFile.findUniqueOrThrow({ where: { documentId: pdf.json.id } });
    expect(Buffer.from(stored.content).includes(Buffer.from("%PDF"))).toBe(false);
    // Le chauffeur relit son fichier ; le serveur l'envoie sans pouvoir l'exécuter.
    const mine = await call(`/driver/documents/${pdf.json.id}/file`, { token: d.token });
    expect(mine.buf.equals(PDF)).toBe(true);
    expect(mine.type).toContain("application/pdf");
    expect(mine.csp).toContain("sandbox");
    const after = (await call("/driver/documents", { token: d.token })).json;
    expect(after.missing).not.toContain("VTC_CARD"); // en attente de la tour
    expect(after.documents).toHaveLength(2);
    // La tour : liste sans contenu, consultation du fichier tracée.
    const list = await call("/admin/drivers", { admin: true });
    expect(JSON.stringify(list.json)).not.toContain(JPEG.toString("base64").slice(0, 40));
    const seen = await call(`/admin/documents/${photo.json.id}/file`, { admin: true });
    expect(seen.buf.equals(JPEG)).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: "document.viewed", entityId: photo.json.id } })).toBe(1);
    // Validation avec date de fin lue sur le document.
    const r = await call(`/admin/documents/${photo.json.id}/review`, { admin: true, body: { status: "APPROVED", expiresAt: "2031-05-31" } });
    expect(r.json).toMatchObject({ status: "APPROVED", expiresAt: "2031-05-31T23:59:00.000Z" });
    expect((await call("/driver/documents", { token: d.token })).json.documents.find((x: any) => x.id === photo.json.id).status).toBe("APPROVED");
  });

  it("refus : faux fichier, fichier trop lourd, voiture d'un autre, document d'un autre chauffeur", async () => {
    const a = await driver(), b = await driver();
    expect((await call("/driver/documents", { token: a.token, body: { type: "ID", content: EXE.toString("base64") } })).status).toBe(415);
    process.env.DOCUMENT_MAX_KB = "0.2";
    expect((await call("/driver/documents", { token: a.token, body: { type: "ID", content: JPEG.toString("base64") } })).status).toBe(413);
    delete process.env.DOCUMENT_MAX_KB;
    expect((await call("/driver/documents", { token: a.token, body: { type: "REGISTRATION_CERT", vehicleId: b.vehicleId, content: PDF.toString("base64") } })).status).toBe(404);
    expect((await call("/driver/documents", { token: a.token, body: { type: "ID" } })).status).toBe(422);
    const doc = (await call("/driver/documents", { token: b.token, body: { type: "ID", content: JPEG.toString("base64") } })).json;
    expect((await call(`/driver/documents/${doc.id}/file`, { token: a.token })).status).toBe(404);
    expect((await call(`/driver/documents/${doc.id}/file`)).status).toBe(401);
    expect(await prisma.document.count({ where: { driverId: a.id } })).toBe(0);
  });
});
