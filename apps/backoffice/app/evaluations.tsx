"use client";
import { useEffect, useState } from "react";
import { api, dt } from "../lib/api";

type Row = { rank: number; driverId: string; name: string; status: string; rescuer: boolean; note: number; rides: number; excellent: number };
type Item = { key: string; label: string; ok: boolean; points: number; detail?: string };
type Ev = { rideId: string; ref: number; pickupAt: string; score: number; grade: string; gradeLabel: string; items: Item[] };
const tone = (g: string) => (g === "EXCELLENT" ? "ok" : g === "OK" ? "yel" : "bad");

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
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>Note = moyenne des évaluations des courses (mission confirmée à temps, départ, arrivée à l'heure, position partagée pendant l'approche et le trajet, fin sans problème, avis du voyageur). Elle fixe l'ordre d'appel des sauveteurs proches.</p>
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
          {!detail ? <p className="muted">Chargement…</p> : detail.map((e) => (
            <div key={e.rideId} style={{ borderTop: "1px dashed currentColor", padding: "6px 0" }}>
              <b>R-{e.ref}</b> · {dt(e.pickupAt)} <span className={`chip ${tone(e.grade)}`}>{e.gradeLabel} · {e.score}</span>
              <div className="chips">{e.items.map((i) => <span key={i.key} className={`chip ${i.ok ? "ok" : i.points > 0 ? "yel" : "bad"}`} title={i.detail}>{i.ok ? "✔" : "✖"} {i.label}{i.detail ? ` · ${i.detail}` : ""}</span>)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
