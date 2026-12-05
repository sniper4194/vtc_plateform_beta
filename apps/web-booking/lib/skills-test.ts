/** Test de candidature : petites règles d'affichage, testées à part. */

/** Le jeton est dans le fragment (#t=…) : il n'est jamais envoyé au serveur web dans l'adresse. */
export function tokenFromHash(hash: string): string | null {
  const m = /(?:^#|&)t=([A-Za-z0-9_-]{20,64})(?:&|$)/.exec(hash.startsWith("#") ? hash : `#${hash}`);
  return m ? m[1] : null;
}

/** 1500 → « 25:00 » ; jamais négatif. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export const answeredCount = (answers: Record<string, number>) => Object.keys(answers).length;

/** Première question sans réponse, sinon -1. */
export function firstUnanswered(total: number, answers: Record<string, number>): number {
  for (let i = 0; i < total; i++) if (answers[String(i)] === undefined) return i;
  return -1;
}
