"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";

type Status = {
  enabled: boolean; source: "env" | "tower" | null; projectId: string | null; clientEmail: string | null; unreadable: boolean;
  tower: { updatedAt: string; updatedBy: string } | null;
};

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
      {ok && <p className="chip ok" style={{ display: "inline-block" }}>{ok}</p>}
      {err && <div className="err">{err}</div>}
    </div>
  );
}
