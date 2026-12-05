"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { answeredCount, clock, firstUnanswered, tokenFromHash } from "../../../lib/skills-test";
import { API_URL } from "../../../lib/tracking";
import { Suspended, useService } from "../../suspended";

type Section = { key: string; label: string; count?: number; percent?: number };
type Question = { index: number; section: string; text: string; choices: string[] };
type State = {
  status: "NOT_STARTED" | "IN_PROGRESS" | "FINISHED";
  firstName: string | null; minutes: number; questionCount: number; sections: Section[];
  expiresAt?: string; remainingSec?: number; questions?: Question[]; answers?: Record<string, number>;
  result?: { percent: number; correct: number; answered: number; total: number; sections: (Section & { correct?: number; total?: number })[]; englishLevel?: string | null };
  review?: { index: number; section: string; text: string; choices: string[]; given: number | null; correct: number; ok: boolean; why: string | null }[];
};

/**
 * Test en ligne de la candidature : le serveur tire les questions, garde les bonnes réponses et le chronomètre.
 * Chaque réponse est enregistrée dès qu'elle est choisie : si la connexion coupe ou si le temps s'écoule,
 * ce qui a été répondu compte.
 */
export default function SkillsTest() {
  const open = useService("DRIVER_OPEN_SIGNUP");
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [st, setSt] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cur, setCur] = useState(0);
  const [left, setLeft] = useState(0);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const deadline = useRef(0);

  const post = useCallback(async (path: string, extra: object = {}) => {
    const res = await fetch(`${API_URL}/apply/test/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, ...extra }) });
    const j = await res.json().catch(() => null);
    if (!res.ok) throw new Error(j?.message ?? `Erreur ${res.status}`);
    return j;
  }, [token]);

  const load = useCallback((s: State) => {
    setSt(s);
    if (s.status === "IN_PROGRESS") { deadline.current = Date.now() + (s.remainingSec ?? 0) * 1000; setLeft(s.remainingSec ?? 0); }
  }, []);

  useEffect(() => { setToken(tokenFromHash(window.location.hash)); }, []);
  useEffect(() => {
    if (!token) return;
    post("state").then(load).catch((e) => setError(e.message === "Failed to fetch" ? "Connexion impossible : réessayez dans un instant." : e.message));
  }, [token, post, load]);

  // Chrono : calculé sur l'heure de fin (pas un simple décompte) pour rester juste si l'onglet est mis en veille.
  useEffect(() => {
    if (st?.status !== "IN_PROGRESS") return;
    const id = setInterval(() => {
      const s = Math.max(0, Math.round((deadline.current - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) { clearInterval(id); setTimeout(() => post("state").then(load).catch(() => undefined), 22_000); }
    }, 1000);
    return () => clearInterval(id);
  }, [st?.status, post, load]);

  async function start() {
    setBusy(true); setError("");
    try { load(await post("start")); setCur(0); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  async function choose(index: number, choice: number) {
    if (!st || left === 0) return;
    const before = st.answers ?? {};
    setSt({ ...st, answers: { ...before, [String(index)]: choice } });
    try { await post("answer", { index, choice }); setError(""); }
    catch (e: any) {
      setSt((s) => (s ? { ...s, answers: before } : s));
      setError(e.message === "Failed to fetch" ? "Réponse non enregistrée (connexion) : choisissez-la à nouveau." : e.message);
      if (/terminé|écoulé/.test(e.message)) post("state").then(load).catch(() => undefined);
    }
  }

  async function finish() {
    setBusy(true); setError("");
    try { load(await post("finish")); } catch (e: any) { setError(e.message); } finally { setBusy(false); setConfirmEnd(false); }
  }

  if (open === false) return <Suspended what="Le test de candidature" />;
  const shell = (children: ReactNode) => <main className="wrap"><div className="brand">HopCab</div>{children}</main>;

  if (token === null) return shell(<div className="card"><h1>Lien incomplet</h1><p className="muted">Ouvrez le lien reçu par e-mail après votre candidature, en entier. Besoin d'aide : contact@hopcab.fr.</p></div>);
  if (error && !st) return shell(<div className="card"><h1>Test indisponible</h1><p className="err" role="alert">{error}</p></div>);
  if (!st) return shell(<div className="card"><p className="muted">Chargement…</p></div>);

  if (st.status === "NOT_STARTED") return shell(
    <div className="card">
      <h1>Test de candidature</h1>
      <p className="muted">{st.firstName ? `${st.firstName}, voici` : "Voici"} la deuxième étape : {st.questionCount} questions en {st.minutes} minutes.</p>
      <ul className="test-parts">{st.sections.map((s) => <li key={s.key}><b>{s.label}</b><span>{s.count} questions</span></li>)}</ul>
      <h2>Avant de commencer</h2>
      <ul className="muted test-rules">
        <li>Une seule tentative. Le chrono démarre au clic et ne s'arrête pas.</li>
        <li>Chaque réponse est enregistrée dès que vous la choisissez. Vous pouvez revenir en arrière et changer d'avis.</li>
        <li>Les questions sont tirées au hasard : chaque candidat a sa propre série.</li>
        <li>À la fin, vous voyez votre note, vos erreurs et la correction de chaque question, pour progresser.</li>
        <li>Seul, au calme, sans aide. Ce test aide l'équipe à préparer l'entretien : il ne décide pas seul de votre candidature.</li>
      </ul>
      {st.expiresAt && <p className="small">À commencer avant le {new Date(st.expiresAt).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}.</p>}
      {error && <p className="err" role="alert">{error}</p>}
      <button className="primary" onClick={start} disabled={busy}>{busy ? "Préparation…" : `Commencer le test (${st.minutes} min)`}</button>
    </div>,
  );

  if (st.status === "FINISHED" && st.result) {
    const res = st.result;
    const label = (k: string) => st.sections.find((x) => x.key === k)?.label ?? k;
    return shell(<>
      <div className="card">
        <h1>Test terminé : {res.correct} / {res.total}</h1>
        <p className="muted">Résultat global : <b>{res.percent} %</b> · {res.answered} réponse{res.answered > 1 ? "s" : ""} donnée{res.answered > 1 ? "s" : ""} sur {res.total}{res.englishLevel ? ` · niveau d'anglais indicatif : ${res.englishLevel}` : ""}.</p>
        <ul className="test-parts">{res.sections.map((x) => <li key={x.key}><b>{x.label}</b><span>{x.correct ?? "?"} / {x.total ?? "?"} ({x.percent} %)</span></li>)}</ul>
        <p className="muted">Vos résultats sont transmis à l'équipe. Ils préparent l'entretien et ne décident pas seuls de votre candidature. La suite : vérification de votre carte professionnelle et de votre permis, test de français, puis un entretien.</p>
      </div>
      {st.review && st.review.length > 0 && <div className="card">
        <h2>Vos réponses et la correction</h2>
        {st.review.map((x) => (
          <div key={x.index} className={`test-review ${x.ok ? "good" : "bad"}`}>
            <div className="small">{x.index + 1}. {label(x.section)}</div>
            <p className="test-review-q">{x.text}</p>
            {x.ok
              ? <p className="test-ok">✓ Bonne réponse : {x.choices[x.correct]}</p>
              : <>
                  <p className="test-ko">✗ {x.given === null ? "Sans réponse" : `Votre réponse : ${x.choices[x.given]}`}</p>
                  <p className="test-ok">Bonne réponse : {x.choices[x.correct]}</p>
                </>}
            {x.why && <p className="small">{x.why}</p>}
          </div>
        ))}
      </div>}
    </>);
  }

  const qs = st.questions ?? [];
  const answers = st.answers ?? {};
  const q = qs[cur];
  const done = answeredCount(answers);
  const sectionLabel = st.sections.find((s) => s.key === q?.section)?.label ?? "";
  const missing = firstUnanswered(qs.length, answers);
  return shell(<>
    <div className={`test-bar${left <= 120 ? " low" : ""}`} role="timer" aria-live="off">
      <span>Question {cur + 1} / {qs.length}</span>
      <b aria-label={`Temps restant ${clock(left)}`}>{clock(left)}</b>
      <span>{done} répondue{done > 1 ? "s" : ""}</span>
    </div>
    {left === 0 ? (
      <div className="card"><h1>Temps écoulé</h1><p className="muted">Vos réponses enregistrées sont prises en compte. Résultat dans un instant…</p></div>
    ) : q && (
      <div className="card">
        <h2>{sectionLabel}</h2>
        <p className="test-q">{q.text}</p>
        <div role="radiogroup" aria-label={q.text}>
          {q.choices.map((c, i) => (
            <label key={i} className={`test-choice${answers[String(q.index)] === i ? " on" : ""}`}>
              <input type="radio" name={`q${q.index}`} checked={answers[String(q.index)] === i} onChange={() => choose(q.index, i)} />
              <span>{c}</span>
            </label>
          ))}
        </div>
        {error && <p className="err" role="alert">{error}</p>}
        <div className="test-nav">
          <button className="link" onClick={() => setCur(Math.max(0, cur - 1))} disabled={cur === 0}>← Précédente</button>
          {cur < qs.length - 1
            ? <button className="link" onClick={() => setCur(cur + 1)}>Suivante →</button>
            : <button className="link" onClick={() => setConfirmEnd(true)}>Terminer</button>}
        </div>
      </div>
    )}
    {left > 0 && <div className="card">
      <h2>Toutes les questions</h2>
      <div className="test-grid">{qs.map((x, i) => (
        <button key={i} className={`${answers[String(i)] !== undefined ? "on" : ""}${i === cur ? " here" : ""}`} onClick={() => setCur(i)} aria-label={`Question ${i + 1}${answers[String(i)] !== undefined ? ", répondue" : ""}`}>{i + 1}</button>
      ))}</div>
      {confirmEnd ? (
        <div className="test-confirm">
          <p className="muted">{missing >= 0 ? `Il reste ${qs.length - done} question(s) sans réponse : elles compteront comme fausses.` : "Toutes les questions ont une réponse."} Terminer définitivement ?</p>
          <button className="primary" onClick={finish} disabled={busy}>{busy ? "Envoi…" : "Oui, terminer le test"}</button>
          <button className="link" onClick={() => { setConfirmEnd(false); if (missing >= 0) setCur(missing); }}>{missing >= 0 ? "Voir la première question sans réponse" : "Continuer à relire"}</button>
        </div>
      ) : <button className="primary" onClick={() => setConfirmEnd(true)}>Terminer le test</button>}
    </div>}
  </>);
}
