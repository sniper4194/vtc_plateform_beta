import { HttpException, Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "./prisma";
import { open, seal } from "./secret-box";
import { DEFAULT_BANK } from "./skills-test-bank";
import {
  BankSchema, DrawnItem, SECTION_LABEL, SECTIONS, drawTest, hashToken, newTestToken, publicItems, reviewItems, scoreTest, skillsTestConfig, type BankQuestion,
} from "./skills-test";

/** Banque privée importée par la tour, chiffrée (le dépôt étant public, la banque par défaut est lisible par tous). */
export const BANK_SECRET = "skills-test-bank";

@Injectable()
export class SkillsTestService {
  constructor(@Inject(PrismaService) private prisma: PrismaService) {}

  /** Lien à envoyer au candidat. Le jeton est dans le fragment (#) : il n'apparaît pas dans les journaux du serveur web. */
  link(token: string) {
    return `${(process.env.TRACKING_BASE_URL ?? "http://localhost:3002").replace(/\/$/, "")}/candidature/test#t=${token}`;
  }

  /** Crée le test d'une candidature et renvoie le jeton en clair (une seule fois). */
  async createFor(applicationId: string) {
    const token = newTestToken();
    const cfg = skillsTestConfig();
    await this.prisma.skillTest.create({ data: { applicationId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + cfg.validDays * 86_400_000) } });
    return token;
  }

  // ---------- banque de questions ----------
  async bank(): Promise<{ bank: BankQuestion[]; source: "private" | "default"; updatedAt?: Date; updatedBy?: string; unreadable?: boolean }> {
    const row = await this.prisma.appSecret.findUnique({ where: { name: BANK_SECRET } });
    if (row && process.env.TOKEN_SECRET) {
      const plain = open(row.ciphertext, process.env.TOKEN_SECRET);
      const parsed = plain ? BankSchema.safeParse(JSON.parse(plain)) : null;
      if (parsed?.success) return { bank: parsed.data, source: "private", updatedAt: row.updatedAt, updatedBy: row.updatedBy };
      return { bank: DEFAULT_BANK, source: "default", unreadable: true };
    }
    return { bank: DEFAULT_BANK, source: "default" };
  }

  async bankInfo() {
    const b = await this.bank();
    const cfg = skillsTestConfig();
    const perSection = Object.fromEntries(SECTIONS.map((s) => [s, { label: SECTION_LABEL[s], available: b.bank.filter((q) => q.section === s).length, drawn: cfg.counts[s] }]));
    return { source: b.source, unreadable: !!b.unreadable, updatedAt: b.updatedAt ?? null, updatedBy: b.updatedBy ?? null, minutes: cfg.minutes, perSection, total: b.bank.length };
  }

  /** Modèle à télécharger : la banque par défaut, à compléter puis à réimporter. */
  template() { return DEFAULT_BANK; }

  async importBank(raw: unknown, actor: string) {
    if (!process.env.TOKEN_SECRET) throw new HttpException("TOKEN_SECRET manquant : impossible de ranger la banque chiffrée", 503);
    const parsed = BankSchema.safeParse(raw);
    if (!parsed.success) throw new HttpException({ message: "Banque de questions invalide", errors: parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".")} : ${i.message}`) }, 422);
    const cfg = skillsTestConfig();
    const short = SECTIONS.filter((s) => parsed.data.filter((q) => q.section === s).length < cfg.counts[s]);
    if (short.length) throw new HttpException(`Pas assez de questions pour : ${short.map((s) => `${SECTION_LABEL[s]} (${cfg.counts[s]} tirées par test)`).join(", ")}`, 422);
    const ciphertext = seal(JSON.stringify(parsed.data), process.env.TOKEN_SECRET);
    await this.prisma.appSecret.upsert({ where: { name: BANK_SECRET }, create: { name: BANK_SECRET, ciphertext, updatedBy: actor }, update: { ciphertext, updatedBy: actor } });
    await this.prisma.auditLog.create({ data: { actor, action: "skill_test.bank_imported", entity: "AppSecret", entityId: BANK_SECRET, data: { questions: parsed.data.length } } });
    return this.bankInfo();
  }

  async resetBank(actor: string) {
    await this.prisma.appSecret.deleteMany({ where: { name: BANK_SECRET } });
    await this.prisma.auditLog.create({ data: { actor, action: "skill_test.bank_reset", entity: "AppSecret", entityId: BANK_SECRET } });
    return this.bankInfo();
  }

  // ---------- candidat ----------
  private async byToken(token: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new HttpException("Lien de test invalide", 404);
    const t = await this.prisma.skillTest.findUnique({ where: { tokenHash: hashToken(token) }, include: { application: { select: { status: true, anonymizedAt: true, firstName: true } } } });
    if (!t) throw new HttpException("Lien de test invalide", 404);
    if (t.application.anonymizedAt || ["REJECTED", "WITHDRAWN"].includes(t.application.status)) throw new HttpException("Ce lien de test n'est plus valable", 410);
    return t;
  }

  private expired(t: { deadlineAt: Date | null }, now = new Date()) {
    return !!t.deadlineAt && now.getTime() > t.deadlineAt.getTime() + skillsTestConfig().graceSec * 1000;
  }

  /** Clôture (fin demandée ou temps écoulé) : note calculée une seule fois. */
  private async close(id: string, applicationId: string, actor: string) {
    const t = await this.prisma.skillTest.findUniqueOrThrow({ where: { id } });
    if (t.finishedAt) return t;
    const scores = scoreTest((t.items ?? []) as unknown as DrawnItem[], (t.answers ?? {}) as Record<string, number>);
    const done = await this.prisma.skillTest.updateMany({ where: { id, finishedAt: null }, data: { finishedAt: new Date(), scores: scores as any } });
    if (done.count) await this.prisma.auditLog.create({ data: { actor, action: "application.skill_test_finished", entity: "Application", entityId: applicationId, data: { percent: scores.percent, answered: scores.answered, total: scores.total } } });
    return this.prisma.skillTest.findUniqueOrThrow({ where: { id } });
  }

  private candidateView(t: any) {
    const cfg = skillsTestConfig();
    const total = Object.values(cfg.counts).reduce((a, b) => a + b, 0);
    const base = { firstName: t.application?.firstName ?? null, minutes: cfg.minutes, sections: SECTIONS.filter((s) => cfg.counts[s] > 0).map((s) => ({ key: s, label: SECTION_LABEL[s], count: cfg.counts[s] })), questionCount: total };
    if (t.finishedAt) {
      const s = t.scores as ReturnType<typeof scoreTest>;
      // Transparence (choix de l'utilisateur) : note, erreurs et corrections, pour progresser.
      return {
        ...base, status: "FINISHED", finishedAt: t.finishedAt,
        result: { percent: s.percent, correct: s.correct, answered: s.answered, total: s.total, sections: SECTIONS.filter((k) => s.sections[k]).map((k) => ({ key: k, label: SECTION_LABEL[k], ...s.sections[k]! })), englishLevel: s.suggested.englishLevel },
        review: reviewItems((t.items ?? []) as DrawnItem[], (t.answers ?? {}) as Record<string, number>),
      };
    }
    if (t.startedAt) {
      const remainingSec = Math.max(0, Math.floor((t.deadlineAt.getTime() - Date.now()) / 1000));
      return { ...base, status: "IN_PROGRESS", remainingSec, deadlineAt: t.deadlineAt, questions: publicItems(t.items as DrawnItem[]), answers: t.answers ?? {} };
    }
    return { ...base, status: "NOT_STARTED", expiresAt: t.expiresAt };
  }

  async state(token: string) {
    let t: any = await this.byToken(token);
    if (!t.startedAt && t.expiresAt < new Date()) throw new HttpException("Ce lien de test a expiré : écrivez-nous à contact@hopcab.fr", 410);
    if (t.startedAt && !t.finishedAt && this.expired(t)) t = { ...(await this.close(t.id, t.applicationId, "system")), application: t.application };
    return this.candidateView(t);
  }

  async start(token: string) {
    const t = await this.byToken(token);
    if (!t.startedAt) {
      if (t.expiresAt < new Date()) throw new HttpException("Ce lien de test a expiré : écrivez-nous à contact@hopcab.fr", 410);
      const cfg = skillsTestConfig();
      const items = drawTest((await this.bank()).bank, cfg.counts);
      const now = new Date();
      // updateMany + startedAt null : deux clics simultanés ne tirent pas deux séries de questions.
      const n = await this.prisma.skillTest.updateMany({ where: { id: t.id, startedAt: null }, data: { items: items as any, startedAt: now, deadlineAt: new Date(now.getTime() + cfg.minutes * 60_000) } });
      if (n.count) await this.prisma.auditLog.create({ data: { actor: "candidate", action: "application.skill_test_started", entity: "Application", entityId: t.applicationId, data: { questions: items.map((q) => q.id) } } });
    }
    return this.state(token);
  }

  async answer(token: string, index: number, choice: number) {
    const t = await this.byToken(token);
    if (!t.startedAt || !t.items) throw new HttpException("Le test n'a pas commencé", 409);
    if (t.finishedAt) throw new HttpException("Le test est terminé", 409);
    if (this.expired(t)) { await this.close(t.id, t.applicationId, "system"); throw new HttpException("Le temps est écoulé : vos réponses enregistrées ont été prises en compte", 409); }
    const items = t.items as unknown as DrawnItem[];
    if (index >= items.length || choice >= items[index].choices.length) throw new HttpException("Réponse invalide", 422);
    // Mise à jour atomique (pas de lecture-écriture) : deux réponses envoyées en même temps ne s'écrasent pas.
    const n = await this.prisma.$executeRaw`UPDATE "SkillTest" SET answers = answers || jsonb_build_object(${String(index)}::text, ${choice}::int) WHERE id = ${t.id} AND "finishedAt" IS NULL`;
    if (!n) throw new HttpException("Le test est terminé", 409);
    return { ok: true, index, choice };
  }

  async finish(token: string) {
    const t = await this.byToken(token);
    if (!t.startedAt) throw new HttpException("Le test n'a pas commencé", 409);
    await this.close(t.id, t.applicationId, "candidate");
    return this.state(token);
  }

  // ---------- équipe ----------
  /** Résumé pour la fiche de candidature (le détail des questions reste au serveur). */
  static summary(t: any) {
    if (!t) return null;
    const status = t.finishedAt ? "FINISHED" : t.startedAt ? (Date.now() > t.deadlineAt.getTime() + skillsTestConfig().graceSec * 1000 ? "TIME_UP" : "IN_PROGRESS") : t.expiresAt < new Date() ? "EXPIRED" : "NOT_STARTED";
    const s = t.scores as ReturnType<typeof scoreTest> | null;
    return {
      status, expiresAt: t.expiresAt, startedAt: t.startedAt, finishedAt: t.finishedAt,
      durationSec: t.startedAt && t.finishedAt ? Math.round((t.finishedAt.getTime() - t.startedAt.getTime()) / 1000) : null,
      result: s ? { percent: s.percent, answered: s.answered, total: s.total, sections: SECTIONS.filter((k) => s.sections[k]).map((k) => ({ key: k, label: SECTION_LABEL[k], ...s.sections[k]! })), suggested: s.suggested } : null,
    };
  }

  /** Fiche équipe : si le temps est écoulé sans clôture, on clôture avant d'afficher. */
  async settle(applicationId: string) {
    const t = await this.prisma.skillTest.findUnique({ where: { applicationId } });
    if (t && t.startedAt && !t.finishedAt && this.expired(t)) await this.close(t.id, applicationId, "system");
  }

  /** Nouveau lien (premier lien expiré ou incident technique) : décision d'un administrateur, tracée. Les anciennes réponses sont effacées. */
  async renew(applicationId: string, actor: string) {
    const a = await this.prisma.application.findUnique({ where: { id: applicationId }, include: { skillTest: true } });
    if (!a) throw new HttpException("Candidature introuvable", 404);
    if (!["SUBMITTED", "IN_REVIEW"].includes(a.status) || a.anonymizedAt) throw new HttpException("Cette candidature est clôturée", 409);
    const previous = a.skillTest ? SkillsTestService.summary(a.skillTest) : null;
    await this.prisma.skillTest.deleteMany({ where: { applicationId } });
    const token = await this.createFor(applicationId);
    await this.prisma.auditLog.create({ data: { actor, action: "application.skill_test_renewed", entity: "Application", entityId: applicationId, data: { previous: previous ? { status: previous.status, percent: previous.result?.percent ?? null } : null } } });
    return { token, link: this.link(token), email: a.email, firstName: a.firstName };
  }
}

