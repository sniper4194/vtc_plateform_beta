"use client";
import { useEffect, useState } from "react";
import { api, dt } from "../lib/api";

type Row = { rank: number; driverId: string; name: string; status: string; rescuer: boolean; note: number; rides: number; excellent: number };
type Item = { key: string; stamp: string; label: string; ok: boolean; points: number; detail?: string };
type Stamp = { key: string; label: string; points: number; max: number };
type Ev = { rideId: string; ref: number; pickupAt: string; score: number; stars: number; gradeLabel: string; stamps: Stamp[]; items: Item[] };
const pts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(".", ","));

/**
 * Classement qualité (tour seulement) : note interne = moyenne des évaluations des courses de la période. Sert à l'ordre
 * d'appel des sauveteurs ; aucune sanction automatique. Les chauffeurs voient leur note, pas ce classement.
 */
export function QualityRanking() {
  const [d, setD] = useState<{ windowDays: number; drivers: Row[] } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<Ev[] | null>(null);
  useEffect(() => { api<{ windowDays: number; drivers: Row[] }>("/admin/evaluations/ranking").then(setD).catch(() => {}); }, []);
  useEffect(() => { setDetail(null); if (open) api<Ev[]>(`/admin/evaluations/drivers/${open}`).then(setDetail).catch(() => {}); }, [open]);
  if (!d) return null;
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Classement qualité ({d.windowDays} derniers jours)</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>Chaque course terminée donne un ticket à trois tampons — Horaire (mission lue, départ annoncé, rendez-vous à l'heure), Suivi (signal GPS en rejoignant le client et client à bord), Client (ni correction ni réclamation, avis du voyageur) — et une note sur 100. La moyenne fixe l'ordre d'appel des sauveteurs proches.</p>
      {!d.drivers.length ? <p className="muted">Aucune course évaluée pour l'instant.</p> : (
        <table>
          <thead><tr><th>#</th><th>Chauffeur</th><th>Note</th><th>Courses</th><th>Excellentes</th><th>Sauveteur</th></tr></thead>
          <tbody>{d.drivers.map((r) => (
            <tr key={r.driverId} onClick={() => setOpen(open === r.driverId ? null : r.driverId)} style={{ cursor: "pointer" }} title="Voir le détail des courses">
              <td>{r.rank}</td><td>{r.name}</td><td><span className={`chip ${r.note >= 90 ? "ok" : r.note >= 60 ? "yel" : "bad"}`}>{r.note}/100</span></td>
              <td>{r.rides}</td><td>{r.excellent}</td><td>{r.rescuer ? "oui" : "—"}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {open && (
        <div style={{ marginTop: 12 }} data-testid="quality-detail">
          {!detail ? <p className="muted">Chargement…</p> : detail.map((e) => {
            const missed = e.items.filter((i) => !i.ok);
            return (
              <div key={e.rideId} style={{ borderTop: "1px dashed currentColor", padding: "6px 0" }}>
                <b>Ticket R-{e.ref}</b> · {dt(e.pickupAt)} · <span title={`${e.stars} étoile(s) sur 3`}>{e.gradeLabel}</span> <span className="muted">({e.score}/100)</span>
                <div className="chips">{e.stamps.map((s) => <span key={s.key} className={`chip ${s.points >= s.max ? "ok" : s.points > 0 ? "" : "bad"}`}>{s.label} {pts(s.points)}/{s.max}</span>)}</div>
                {missed.length > 0 && <div className="muted" style={{ fontSize: 13 }}>À reprendre : {missed.map((i) => `${i.label}${i.detail ? ` (${i.detail})` : ""}`).join(" · ")}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
