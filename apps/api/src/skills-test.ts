import { createHash, randomBytes, randomInt } from "node:crypto";
import { z } from "zod";

/**
 * Test de candidature en ligne (choix de l'utilisateur du 05/12/2026) : 25 minutes, quatre parties (métier, code de la
 * route, éthique, anglais), questions tirées au hasard dans la banque et réponses mélangées à chaque session (contre la
 * triche). Le serveur garde les bonnes réponses et le chronomètre ; pendant le test, le candidat ne voit que les questions ;
 * à la fin, il voit sa note, ses erreurs et la correction expliquée (transparence voulue par l'utilisateur).
 * Le résultat est une INFORMATION pour l'équipe : il ne refuse ni n'accepte personne. Un humain reporte les notes
 * dans la candidature s'il le juge bon (règle du dépôt : aucune décision automatique sur une personne).
 */
export const SECTIONS = ["METIER", "CODE", "ETHIQUE", "ANGLAIS"] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABEL: Record<Section, string> = { METIER: "Métier de chauffeur privé", CODE: "Code de la route", ETHIQUE: "Éthique et comportement", ANGLAIS: "Anglais" };

export const BankQuestionSchema = z.object({
  id: z.string().trim().min(1).max(20),
  section: z.enum(SECTIONS),
  text: z.string().trim().min(5).max(400),
  choices: z.array(z.string().trim().min(1).max(200)).min(2).max(6),
  answer: z.number().int().min(0),
  /** Explication montrée au candidat avec la correction (facultative). */
  why: z.string().trim().max(500).optional(),
}).refine((q) => q.answer < q.choices.length, { message: "La bonne réponse doit être l'un des choix" });
export type BankQuestion = z.infer<typeof BankQuestionSchema>;
export const BankSchema = z.array(BankQuestionSchema).min(1).max(1000)
  .refine((b) => new Set(b.map((q) => q.id)).size === b.length, { message: "Deux questions ont le même identifiant" });

/** Une question telle que tirée pour une session : copie figée (si la banque change, la note ne bouge pas). */
export interface DrawnItem { id: string; section: Section; text: string; choices: string[]; answer: number; why?: string }

export function skillsTestConfig(env: NodeJS.ProcessEnv = process.env) {
  const n = (v: string | undefined, d: number, min: number, max: number) => {
    const x = v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Math.round(Number(v)) : d;
    return Math.min(max, Math.max(min, x));
  };
  const counts: Record<Section, number> = { METIER: 6, CODE: 6, ETHIQUE: 6, ANGLAIS: 7 };
  for (const part of (env.SKILLS_TEST_COUNTS ?? "").split(",")) {
    const [k, v] = part.split(":").map((s) => s.trim().toUpperCase());
    if ((SECTIONS as readonly string[]).includes(k) && v && Number.isFinite(Number(v))) counts[k as Section] = Math.min(50, Math.max(0, Math.round(Number(v))));
  }
  // Seuils indicatifs du niveau d'anglais (pourcentage de bonnes réponses), à confirmer : B2 ≥ 85, B1 ≥ 60, A2 ≥ 35, sinon A1.
  const english: { level: string; min: number }[] = [];
  for (const part of (env.SKILLS_TEST_ENGLISH ?? "B2:85,B1:60,A2:35").split(",")) {
    const [lvl, v] = part.split(":").map((s) => s.trim().toUpperCase());
    if (/^(A1|A2|B1|B2|C1|C2)$/.test(lvl) && v && Number.isFinite(Number(v))) english.push({ level: lvl, min: Number(v) });
  }
  english.sort((a, b) => b.min - a.min);
  return {
    minutes: n(env.SKILLS_TEST_MINUTES, 25, 5, 120),
    validDays: n(env.SKILLS_TEST_VALID_DAYS, 14, 1, 90), // délai pour commencer le test après la candidature
    graceSec: 20, // tolérance réseau pour la dernière réponse
    counts, english,
  };
}

/** Mélange de Fisher-Yates avec un tirage cryptographique (pas Math.random). */
export function shuffle<T>(arr: T[], rnd: (n: number) => number = randomInt): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Tire les questions d'une session : N par partie (moins si la banque est trop petite), réponses mélangées. */
export function drawTest(bank: BankQuestion[], counts: Record<Section, number>, rnd: (n: number) => number = randomInt): DrawnItem[] {
  const out: DrawnItem[] = [];
  for (const s of SECTIONS) {
    for (const q of shuffle(bank.filter((x) => x.section === s), rnd).slice(0, counts[s])) {
      const order = shuffle(q.choices.map((_, i) => i), rnd);
      out.push({ id: q.id, section: s, text: q.text, choices: order.map((i) => q.choices[i]), answer: order.indexOf(q.answer), ...(q.why ? { why: q.why } : {}) });
    }
  }
  return out;
}

/**
 * Correction montrée au candidat UNE FOIS LE TEST TERMINÉ (choix de l'utilisateur du 05/12/2026 : « transparent,
 * avec ses erreurs et la correction ; le but est d'aider à améliorer le niveau »). Jamais pendant le test.
 */
export const reviewItems = (items: DrawnItem[], answers: Record<string, number>) => items.map((q, i) => {
  const given = answers[String(i)];
  return { index: i, section: q.section, text: q.text, choices: q.choices, given: given ?? null, correct: q.answer, ok: given === q.answer, why: q.why ?? null };
});

/** Ce que le candidat reçoit PENDANT le test : jamais la bonne réponse. */
export const publicItems = (items: DrawnItem[]) => items.map((q, i) => ({ index: i, section: q.section, text: q.text, choices: q.choices }));

export function englishLevel(percent: number, cfg = skillsTestConfig()): string {
  for (const e of cfg.english) if (percent >= e.min) return e.level;
  return "A1";
}

/** Note par partie et globale, en pourcentage (une question sans réponse compte faux). */
export function scoreTest(items: DrawnItem[], answers: Record<string, number>, cfg = skillsTestConfig()) {
  const sections: Partial<Record<Section, { correct: number; total: number; percent: number }>> = {};
  let correct = 0;
  items.forEach((q, i) => {
    const s = (sections[q.section] ??= { correct: 0, total: 0, percent: 0 });
    s.total++;
    if (answers[String(i)] === q.answer) { s.correct++; correct++; }
  });
  for (const s of Object.values(sections)) s!.percent = s!.total ? Math.round((s!.correct * 100) / s!.total) : 0;
  const answered = Object.keys(answers).length;
  return {
    sections, correct, total: items.length, answered, percent: items.length ? Math.round((correct * 100) / items.length) : 0,
    // Propositions pour l'équipe (jamais appliquées seules) : note d'éthique /100 et niveau d'anglais indicatif.
    suggested: { ethicsScore: sections.ETHIQUE?.percent ?? null, englishLevel: sections.ANGLAIS ? englishLevel(sections.ANGLAIS.percent, cfg) : null },
  };
}

/** Jeton du lien de test : seul son empreinte est enregistrée. */
export const newTestToken = () => randomBytes(24).toString("base64url");
export const hashToken = (t: string) => createHash("sha256").update(`hopcab:skills-test:${t}`).digest("hex");
