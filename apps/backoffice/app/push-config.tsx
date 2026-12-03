"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";

type Status = {
  enabled: boolean; source: "env" | "tower" | null; projectId: string | null; clientEmail: string | null; unreadable: boolean;
  tower: { updatedAt: string; updatedBy: string } | null; phones: number;
};
type Driver = { id: string; firstName: string; lastName: string; phone: string; availability: string };
type Test = { enabled: boolean; devices: number; sent: number; errors: string[]; availability: string | null; status: string | null };

/** Traduit le résultat de l'essai en une consigne claire. */
function testAdvice(t: Test): { ok: boolean; text: string } {
  if (!t.enabled) return { ok: false, text: "Pas de clé Firebase : choisissez d'abord le fichier .json ci-dessus." };
  if (t.devices === 0) return { ok: false, text: "Aucun téléphone enregistré pour ce chauffeur. Sur le téléphone : installer la dernière APK de test, ouvrir l'application, se connecter, accepter les notifications ; puis fermer et rouvrir l'application une fois, et réessayer." };
  if (t.sent === 0) return { ok: false, text: `Firebase a refusé l'envoi : ${t.errors.join(" ; ")}` };
  const offline = t.availability !== "AVAILABLE" ? " Attention : ce chauffeur n'est pas « en ligne », il ne recevra donc pas les offres de courses (seulement les messages)." : "";
  return { ok: true, text: `Envoyée à ${t.sent} téléphone(s). Si rien n'apparaît sur le téléphone : Réglages Android → Applications → CliCab TEST → Notifications doivent être autorisées.${offline}` };
}

const fmt = (d: string) => new Date(d).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });

/**
 * Clé Firebase des notifications push, collée ici parce que hPanel limite une variable à 256 caractères.
 * Le serveur la vérifie auprès de Google, la range chiffrée et ne la renvoie jamais : la page ne montre que le projet.
 */
export function PushConfigCard() {
  const [s, setS] = useState<Status | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [driverId, setDriverId] = useState("");
  const [test, setTest] = useState<Test | null>(null);
  useEffect(() => { api<Driver[]>("/admin/drivers").then(setDrivers).catch(() => {}); }, []);
  async function sendTest() {
    setBusy(true); setErr(""); setTest(null);
    try { setTest(await api<Test>("/admin/push-config/test", { driverId })); api<Status>("/admin/push-config").then(setS).catch(() => {}); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  useEffect(() => { api<Status>("/admin/push-config").then(setS).catch((e) => setErr(e.message)); }, []);

  async function save(value: string) {
    setBusy(true); setErr(""); setOk("");
    try { setS(await api<Status>("/admin/push-config", { serviceAccount: value })); setText(""); setOk("Clé vérifiée auprès de Google et enregistrée. Les offres sonnent maintenant sur les téléphones des chauffeurs."); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) await save(await file.text());
  }
  async function remove() {
    if (!confirm("Retirer la clé Firebase ? Les téléphones ne sonneront plus application fermée.")) return;
    setBusy(true); setErr(""); setOk("");
    try { setS(await api<Status>("/admin/push-config", undefined, "DELETE")); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h3 style={{ marginTop: 0 }}>Notifications push (Firebase)</h3>
      {s && (s.enabled
        ? <p><span className="chip ok">Actives</span> Projet <b>{s.projectId}</b>{s.source === "env" ? " · clé réglée dans hPanel" : s.tower ? ` · clé enregistrée le ${fmt(s.tower.updatedAt)} par ${s.tower.updatedBy.replace(/^admin:/, "")}` : ""}</p>
        : <p><span className="chip">Inactives</span> Sans clé, l'application ne voit les offres que lorsqu'elle est ouverte.</p>)}
      {s?.unreadable && <div className="err">La clé enregistrée ne peut plus être lue (le secret du serveur a changé). Choisissez de nouveau le fichier.</div>}
      {s?.source !== "env" && (
        <>
          <p className="muted" style={{ fontSize: 14 }}>
            Dans Firebase : Paramètres du projet → Comptes de service → « Générer une nouvelle clé privée ». Choisissez ici le fichier <code>.json</code> téléchargé
            (ou collez son contenu). La clé est vérifiée auprès de Google, rangée chiffrée, et n'est plus jamais affichée.
          </p>
          <div className="row" style={{ alignItems: "center" }}>
            <button type="button" className="btn primary" disabled={busy} onClick={() => fileInput.current?.click()}>{busy ? "Vérification…" : "Choisir le fichier .json"}</button>
            <input ref={fileInput} type="file" accept=".json,application/json" onChange={pick} disabled={busy} aria-label="Fichier de clé Firebase" style={{ display: "none" }} />
            {s?.source === "tower" && <button className="btn" onClick={remove} disabled={busy}>Retirer la clé</button>}
          </div>
          <details style={{ marginTop: 8 }}>
            <summary className="muted" style={{ cursor: "pointer" }}>Coller le contenu à la place</summary>
            <textarea aria-label="Contenu du fichier de clé" value={text} onChange={(e) => setText(e.target.value)} rows={5} autoComplete="off" spellCheck={false}
              style={{ width: "100%", fontFamily: "monospace", fontSize: 12, marginTop: 8 }} placeholder='{ "type": "service_account", … }' />
            <button className="btn" disabled={busy || !text.trim()} onClick={() => save(text)}>Enregistrer</button>
          </details>
        </>
      )}
      {s?.enabled && (
        <div style={{ marginTop: 12, borderTop: "1px solid rgba(0,0,0,.12)", paddingTop: 12 }}>
          <b>Essai</b> <span className="muted">· {s.phones} téléphone(s) enregistré(s) au total</span>
          <div className="row" style={{ alignItems: "center", marginTop: 8 }}>
            <select aria-label="Chauffeur" value={driverId} onChange={(e) => { setDriverId(e.target.value); setTest(null); }}>
              <option value="">Choisir un chauffeur…</option>
              {drivers.map((d) => <option key={d.id} value={d.id}>{d.firstName} {d.lastName} · {d.phone}{d.availability === "AVAILABLE" ? " · en ligne" : ""}</option>)}
            </select>
            <button type="button" className="btn" disabled={busy || !driverId} onClick={sendTest}>Envoyer une notification d'essai</button>
          </div>
          {test && (() => { const a = testAdvice(test); return <p className={a.ok ? "" : "err"} style={{ marginBottom: 0 }}>{a.ok ? "✓ " : ""}{a.text}</p>; })()}
        </div>
      )}
      {ok && <p className="chip ok" style={{ display: "inline-block" }}>{ok}</p>}
      {err && <div className="err">{err}</div>}
    </div>
  );
}
