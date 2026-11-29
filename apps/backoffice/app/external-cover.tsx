"use client";
import { useEffect, useState } from "react";
import { api, dt, eur } from "../lib/api";

type Suspect = { driverId: string; name: string; why: string; scaleCents: number };
type Info = { status: string; originalNetCents: number; suspects: Suspect[]; providers: Record<string, string> };

/** Même calcul que l'API (external-cover.ts) : surcoût réel, plafonné par le barème pour le chauffeur fautif. */
const split = (cost: number, net: number, cap: number | null) => {
  const surcharge = Math.max(0, cost - net);
  const driver = cap == null ? 0 : Math.min(surcharge, cap);
  return { surcharge, driver, platform: surcharge - driver };
};

/**
 * Secours externe : la tour a commandé un Uber, un Bolt, un taxi… pour honorer la course. Le chauffeur fautif est désigné par
 * la personne qui saisit (aucun choix par défaut) ; il rembourse le surcoût réel, plafonné par le barème.
 */
export function ExternalCoverButton({ rideId, onDone, onError }: { rideId: string; onDone: () => void; onError: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<Info | null>(null);
  const [provider, setProvider] = useState("UBER");
  const [cost, setCost] = useState("");
  const [fault, setFault] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) api<Info>(`/admin/rides/${rideId}/cover`).then(setInfo).catch((e) => onError(e.message)); }, [open, rideId]);
  if (!open) return <button className="btn" style={{ marginTop: 6 }} onClick={() => setOpen(true)}>Secours externe (Uber, taxi…)</button>;
  const costCents = Math.round(Number(cost.replace(",", ".")) * 100);
  const valid = cost.trim() !== "" && Number.isFinite(costCents) && costCents >= 0;
  const suspect = info?.suspects.find((s) => s.driverId === fault) ?? null;
  const s = info && valid ? split(costCents, info.originalNetCents, suspect ? suspect.scaleCents : null) : null;
  async function save() {
    setBusy(true);
    try {
      await api(`/admin/rides/${rideId}/cover`, { provider, costCents, faultDriverId: fault || null, ...(note.trim() ? { note: note.trim() } : {}) });
      setOpen(false); onDone();
    } catch (e: any) { onError(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="card yel" style={{ marginTop: 8, padding: 12 }}>
      <b>Course assurée par un secours</b>
      <p className="muted" style={{ margin: "4px 0 8px", fontSize: 13 }}>À saisir une fois le transport commandé. La course sera close comme terminée.</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <label>Transport <select value={provider} onChange={(e) => setProvider(e.target.value)}>{Object.entries(info?.providers ?? { UBER: "Uber" }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Coût réel (€) <input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} style={{ width: 90 }} placeholder="ex. 78,50" /></label>
      </div>
      <label style={{ display: "block", marginTop: 8 }}>Chauffeur fautif{" "}
        <select value={fault} onChange={(e) => setFault(e.target.value)}>
          <option value="">Aucun (pas de faute d'un chauffeur)</option>
          {info?.suspects.map((x) => <option key={x.driverId} value={x.driverId}>{x.name} · {x.why} · barème {eur(x.scaleCents)}</option>)}
        </select>
      </label>
      <input placeholder="Note (facultatif : n° de reçu…)" value={note} onChange={(e) => setNote(e.target.value)} style={{ width: "100%", marginTop: 8 }} />
      {s && info && (
        <p style={{ margin: "8px 0 0", fontSize: 14 }} data-testid="cover-split">
          Prévu pour le chauffeur CliCab : {eur(info.originalNetCents)} · surcoût {eur(s.surcharge)}
          {suspect ? ` · à la charge de ${suspect.name} : ${eur(s.driver)}` : ""} · reste à la charge de CliCab : {eur(s.platform)}
        </p>
      )}
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <button className="btn primary" disabled={!valid || busy} onClick={() => { if (confirm("Enregistrer le secours ? La course sera close et ne pourra plus être attribuée.")) void save(); }}>Enregistrer le secours</button>
        <button className="btn" onClick={() => setOpen(false)}>Annuler</button>
      </div>
    </div>
  );
}

type Report = {
  month: string;
  rows: { id: string; ref: number; pickupAt: string; provider: string; costCents: number; originalNetCents: number; surchargeCents: number; recoveredCents: number; platformCents: number; faultDriver: string | null; waived: boolean; note: string | null }[];
  totals: { count: number; costCents: number; surchargeCents: number; recoveredCents: number; platformCents: number };
};
const PROVIDER: Record<string, string> = { UBER: "Uber", BOLT: "Bolt", TAXI: "Taxi", VTC: "Autre VTC", OTHER: "Autre" };

/** Bilan mensuel des secours externes (administrateurs). */
export function ExternalCoverReport() {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 7));
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<Report>(`/admin/covers?month=${month}`).then((x) => { setR(x); setErr(""); }).catch((e) => setErr(e.message)); }, [month]);
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>Secours externes</h3>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Mois" />
      </div>
      {err && <div className="err">{err}</div>}
      {r && (
        <>
          <p style={{ margin: "8px 0" }}>
            <b>{r.totals.count}</b> course(s) sauvée(s) · coût {eur(r.totals.costCents)} · surcoût {eur(r.totals.surchargeCents)} ·
            récupéré sur les chauffeurs fautifs {eur(r.totals.recoveredCents)} · <b>reste à la charge de CliCab {eur(r.totals.platformCents)}</b>
          </p>
          <p className="muted" style={{ margin: "0 0 8px", fontSize: 13 }}>« Récupéré » = pénalités enregistrées, déduites des relevés : rien n'est encore encaissé (paiements à construire).</p>
          {r.rows.length > 0 && (
            <table>
              <thead><tr><th>Course</th><th>Transport</th><th>Coût</th><th>Surcoût</th><th>Chauffeur fautif</th><th>Récupéré</th><th>CliCab</th></tr></thead>
              <tbody>{r.rows.map((x) => (
                <tr key={x.id}>
                  <td>R-{x.ref} · {dt(x.pickupAt)}</td><td>{PROVIDER[x.provider] ?? x.provider}{x.note ? ` · ${x.note}` : ""}</td><td>{eur(x.costCents)}</td><td>{eur(x.surchargeCents)}</td>
                  <td>{x.faultDriver ? `${x.faultDriver}${x.waived ? " (pénalité annulée)" : ""}` : "—"}</td><td>{eur(x.recoveredCents)}</td><td>{eur(x.platformCents)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
