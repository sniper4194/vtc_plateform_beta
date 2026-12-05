import { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "./app.module";
import { DEFAULT_BANK } from "./skills-test-bank";
import { BankSchema, SECTIONS, drawTest, englishLevel, publicItems, scoreTest, skillsTestConfig } from "./skills-test";

describe("test de candidature : règles pures", () => {
  const cfg = skillsTestConfig({});

  it("25 minutes et 25 questions par défaut, banque par défaut valide et assez fournie", () => {
    expect(cfg.minutes).toBe(25);
    expect(Object.values(cfg.counts).reduce((a, b) => a + b, 0)).toBe(25);
    expect(BankSchema.safeParse(DEFAULT_BANK).success).toBe(true);
    for (const s of SECTIONS) expect(DEFAULT_BANK.filter((q) => q.section === s).length).toBeGreaterThan(cfg.counts[s]);
  });

  it("tire le bon nombre par partie, mélange les réponses et garde la bonne réponse", () => {
    const items = drawTest(DEFAULT_BANK, cfg.counts);
    expect(items).toHaveLength(25);
    for (const s of SECTIONS) expect(items.filter((q) => q.section === s)).toHaveLength(cfg.counts[s]);
    for (const it of items) {
      const src = DEFAULT_BANK.find((q) => q.id === it.id)!;
      expect(it.choices[it.answer]).toBe(src.choices[src.answer]);
      expect([...it.choices].sort()).toEqual([...src.choices].sort());
    }
    expect(new Set(items.map((q) => q.id)).size).toBe(25);
  });

  it("deux sessions n'ont pas les mêmes questions dans le même ordre", () => {
    const sig = () => drawTest(DEFAULT_BANK, cfg.counts).map((q) => q.id + q.choices.join("|")).join(",");
    const seen = new Set(Array.from({ length: 5 }, sig));
    expect(seen.size).toBeGreaterThan(1);
  });

  it("n'envoie jamais la bonne réponse au candidat", () => {
    const pub = publicItems(drawTest(DEFAULT_BANK, cfg.counts));
    expect(JSON.stringify(pub)).not.toContain("answer");
  });

  it("note par partie, sans réponse = faux, propositions d'éthique et d'anglais", () => {
    const items = drawTest(DEFAULT_BANK, cfg.counts);
    const all = Object.fromEntries(items.map((q, i) => [String(i), q.answer]));
    const perfect = scoreTest(items, all, cfg);
    expect(perfect.percent).toBe(100);
    expect(perfect.suggested).toEqual({ ethicsScore: 100, englishLevel: "B2" });
    const none = scoreTest(items, {}, cfg);
    expect(none.percent).toBe(0);
    expect(none.answered).toBe(0);
    expect(none.suggested.englishLevel).toBe("A1");
  });

  it("niveaux d'anglais indicatifs réglables", () => {
    expect(englishLevel(85, cfg)).toBe("B2");
    expect(englishLevel(60, cfg)).toBe("B1");
    expect(englishLevel(59, cfg)).toBe("A2");
    expect(englishLevel(10, cfg)).toBe("A1");
    expect(englishLevel(70, skillsTestConfig({ SKILLS_TEST_ENGLISH: "C1:65" }))).toBe("C1");
    expect(skillsTestConfig({ SKILLS_TEST_COUNTS: "anglais:3,metier:2", SKILLS_TEST_MINUTES: "3" })).toMatchObject({ minutes: 5, counts: { ANGLAIS: 3, METIER: 2, CODE: 6 } });
  });

  it("chaque question par défaut a son explication, gardée au tirage", () => {
    expect(DEFAULT_BANK.every((q) => (q.why ?? "").length > 10)).toBe(true);
    expect(drawTest(DEFAULT_BANK, cfg.counts).every((q) => q.why)).toBe(true);
  });

  it("refuse une banque mal formée", () => {
    expect(BankSchema.safeParse([{ id: "X", section: "CODE", text: "Question ?", choices: ["a", "b"], answer: 2 }]).success).toBe(false);
    expect(BankSchema.safeParse([DEFAULT_BANK[0], DEFAULT_BANK[0]]).success).toBe(false);
  });
});

const prisma = new PrismaClient();
let app: INestApplication;
let base: string;

async function call(path: string, opts: { admin?: boolean; body?: unknown } = {}) {
  const res = await fetch(base + path, {
    method: opts.body !== undefined ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(opts.admin ? { "x-admin-token": "test-admin-token-test-admin-token" } : {}) },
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
afterAll(async () => { await prisma.appSecret.deleteMany({ where: { name: "skills-test-bank" } }); await app.close(); await prisma.$disconnect(); });
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "Application","ReferralCode","Driver","AuditLog" CASCADE');
  await prisma.appSecret.deleteMany({ where: { name: "skills-test-bank" } });
});

let seq = 0;
async function applyAndGetToken() {
  const [code] = (await call("/admin/applications/codes", { admin: true, body: { label: "Test", count: 1, maxUses: 1 } })).json;
  const n = ++seq;
  const r = await call("/apply", { body: { firstName: "Ana", lastName: "Kowalski", phone: `+3361222${String(n).padStart(4, "0")}`, email: `t${n}@test.fr`, yearsExperience: 3, referralCode: code.code, consent: true } });
  expect(r.status).toBe(201);
  expect(typeof r.json.testToken).toBe("string");
  const id = (await prisma.application.findFirstOrThrow({ where: { email: `t${n}@test.fr` } })).id;
  return { token: r.json.testToken as string, id };
}

describe("test de candidature : parcours par l'API", () => {
  it("la candidature crée le test ; seul l'empreinte du jeton est enregistrée", async () => {
    const { token, id } = await applyAndGetToken();
    const row = await prisma.skillTest.findUniqueOrThrow({ where: { applicationId: id } });
    expect(row.tokenHash).not.toContain(token);
    const s = await call("/apply/test/state", { body: { token } });
    expect(s.json).toMatchObject({ status: "NOT_STARTED", minutes: 25, questionCount: 25 });
    expect((await call("/apply/test/state", { body: { token: "x".repeat(30) } })).status).toBe(404);
  });

  it("démarre, enregistre les réponses, termine et note sans révéler les bonnes réponses", async () => {
    const { token, id } = await applyAndGetToken();
    const st = await call("/apply/test/start", { body: { token } });
    expect(st.json.status).toBe("IN_PROGRESS");
    expect(st.json.questions).toHaveLength(25);
    expect(JSON.stringify(st.json)).not.toContain('"answer"');
    expect(st.json.remainingSec).toBeGreaterThan(24 * 60);
    // Un second « démarrer » ne retire pas d'autres questions.
    const again = await call("/apply/test/start", { body: { token } });
    expect(again.json.questions.map((q: any) => q.text)).toEqual(st.json.questions.map((q: any) => q.text));

    const items = (await prisma.skillTest.findUniqueOrThrow({ where: { applicationId: id } })).items as any[];
    // Réponses envoyées en même temps : aucune n'est perdue.
    await Promise.all(items.map((q, i) => call("/apply/test/answer", { body: { token, index: i, choice: i < 20 ? q.answer : (q.answer + 1) % q.choices.length } })));
    expect((await call("/apply/test/answer", { body: { token, index: 99, choice: 0 } })).status).toBe(422);
    const fin = await call("/apply/test/finish", { body: { token } });
    expect(fin.json.status).toBe("FINISHED");
    expect(fin.json.result).toMatchObject({ percent: 80, correct: 20, answered: 25, total: 25 });
    // Transparence après le test (choix de l'utilisateur) : chaque question avec sa réponse, la bonne réponse et l'explication.
    expect(fin.json.review).toHaveLength(25);
    expect(fin.json.review.filter((x: any) => x.ok)).toHaveLength(20);
    const wrong = fin.json.review.find((x: any) => !x.ok);
    expect(wrong.given).not.toBe(wrong.correct);
    expect(wrong.why).toBeTruthy();
    expect((await call("/apply/test/answer", { body: { token, index: 0, choice: 0 } })).status).toBe(409);

    const view = (await call(`/admin/applications/${id}`, { admin: true })).json;
    expect(view.skillTest).toMatchObject({ status: "FINISHED", result: { percent: 80 } });
    expect(view.skillTest.result.suggested).toHaveProperty("englishLevel");
    // Le test ne remplit rien tout seul : les notes de la candidature restent vides jusqu'à la décision d'un humain.
    expect(view.tests).toMatchObject({ ethicsScore: null, englishLevel: null });
    expect(view.history.map((h: any) => h.action)).toEqual(expect.arrayContaining(["application.skill_test_started", "application.skill_test_finished"]));
  });

  it("temps écoulé : réponses refusées, test clos avec ce qui a été enregistré", async () => {
    const { token, id } = await applyAndGetToken();
    await call("/apply/test/start", { body: { token } });
    await call("/apply/test/answer", { body: { token, index: 0, choice: 0 } });
    await prisma.skillTest.update({ where: { applicationId: id }, data: { deadlineAt: new Date(Date.now() - 60_000) } });
    expect((await call("/apply/test/answer", { body: { token, index: 1, choice: 0 } })).status).toBe(409);
    const s = await call("/apply/test/state", { body: { token } });
    expect(s.json.status).toBe("FINISHED");
    expect(s.json.result.answered).toBe(1);
  });

  it("lien expiré avant le début : refusé ; un administrateur peut en envoyer un nouveau", async () => {
    const { token, id } = await applyAndGetToken();
    await prisma.skillTest.update({ where: { applicationId: id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await call("/apply/test/start", { body: { token } })).status).toBe(410);
    const r = await call(`/admin/applications/${id}/skill-test/renew`, { admin: true, body: {} });
    expect(r.status).toBe(201);
    const fresh = r.json.link.split("#t=")[1];
    expect((await call("/apply/test/state", { body: { token: fresh } })).json.status).toBe("NOT_STARTED");
    expect((await call("/apply/test/state", { body: { token } })).status).toBe(404);
  });

  it("candidature anonymisée : test effacé", async () => {
    const { token, id } = await applyAndGetToken();
    await call(`/admin/applications/${id}/reject`, { admin: true, body: { reason: "Dossier incomplet" } });
    expect((await call("/apply/test/state", { body: { token } })).status).toBe(410);
    await call(`/admin/applications/${id}/anonymize`, { admin: true, body: {} });
    expect(await prisma.skillTest.count({ where: { applicationId: id } })).toBe(0);
  });

  it("banque privée : importée chiffrée, utilisée pour les nouveaux tests, refusée si incomplète", async () => {
    expect((await call("/admin/applications/test-bank", { admin: true })).json.source).toBe("default");
    const template = (await call("/admin/applications/test-bank/template", { admin: true })).json;
    expect(template.length).toBe(DEFAULT_BANK.length);
    const tooSmall = await call("/admin/applications/test-bank", { admin: true, body: template.slice(0, 5) });
    expect(tooSmall.status).toBe(422);
    const mine = template.map((q: any) => ({ ...q, id: `P-${q.id}`, text: `[Privée] ${q.text}` }));
    const imp = await call("/admin/applications/test-bank", { admin: true, body: { questions: mine } });
    expect(imp.status).toBe(201);
    expect(imp.json.source).toBe("private");
    const row = await prisma.appSecret.findUniqueOrThrow({ where: { name: "skills-test-bank" } });
    expect(row.ciphertext).not.toContain("Privée");
    const { token } = await applyAndGetToken();
    const st = await call("/apply/test/start", { body: { token } });
    expect(st.json.questions.every((q: any) => q.text.startsWith("[Privée]"))).toBe(true);
    expect((await call("/admin/applications/test-bank/reset", { admin: true, body: {} })).json.source).toBe("default");
  });

  it("réservé aux administrateurs côté équipe", async () => {
    expect((await call("/admin/applications/test-bank")).status).toBe(401);
  });
});
