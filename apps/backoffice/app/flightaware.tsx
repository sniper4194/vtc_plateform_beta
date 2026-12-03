"use client";
import { useEffect, useState } from "react";
import { api } from "../lib/api";

type Status = { enabled: boolean; source: "env" | "tower" | null; tower: { updatedAt: string; updatedBy: string } | null };
const fmt = (d: string) => new Date(d).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });

/**
 * Clé FlightAware AeroAPI (service payant) : retards, avances et atterrissage des vols des missions ; l'atterrissage
 * sonne chez le chauffeur. Le serveur essaie la clé avant de l'enregistrer, la range chiffrée et ne la renvoie jamais.
 */
export function FlightAwareCard() {
  const [s, setS] = useState<Status | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { api<Status>("/admin/flightaware").then(setS).catch((e) => setErr(e.message)); }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    try { setS(await api<Status>("/admin/flightaware", { apiKey: key.trim() })); setKey(""); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function remove() {
    if (!confirm("Retirer la clé FlightAware ? Les vols ne seront plus suivis automatiquement.")) return;
    setBusy(true); setErr("");
    try { setS(await api<Status>("/admin/flightaware", undefined, "DELETE")); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h3 style={{ marginTop: 0 }}>Suivi des vols (FlightAware)</h3>
      {s && (s.enabled
        ? <p><span className="chip ok">Actif</span> {s.source === "env" ? "Clé réglée dans hPanel." : s.tower ? `Clé enregistrée le ${fmt(s.tower.updatedAt)} par ${s.tower.updatedBy.replace(/^admin:/, "")}.` : ""}</p>
        : <p><span className="chip">Inactif</span> Sans clé, les retards se saisissent à la main et l'atterrissage n'est pas annoncé.</p>)}
      <p className="muted" style={{ fontSize: 13 }}>
        Clé d'API « AeroAPI » de votre compte FlightAware (service payant : chaque interrogation peut être facturée). Les vols des missions
        sont interrogés toutes les 15 min, puis toutes les 3 min dans l'heure de l'atterrissage, et plus du tout une fois posés.
        À l'atterrissage, le chauffeur reçoit une notification avec le son d'atterrissage.
      </p>
      {s?.source !== "env" && (
        <form className="row" onSubmit={save} style={{ alignItems: "center" }}>
          <input type="password" autoComplete="off" aria-label="Clé AeroAPI" placeholder="Clé AeroAPI" value={key} onChange={(e) => setKey(e.target.value)} style={{ minWidth: 320 }} />
          <button className="btn primary" disabled={busy || key.trim().length < 10}>{busy ? "Vérification…" : "Vérifier et enregistrer"}</button>
          {s?.source === "tower" && <button type="button" className="btn" onClick={remove} disabled={busy}>Retirer la clé</button>}
        </form>
      )}
      {err && <div className="err">{err}</div>}
    </div>
  );
}
