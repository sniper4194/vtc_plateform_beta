"use client";
import { useEffect, useState } from "react";
import { api, dt, eur } from "../lib/api";

type Suspect = { driverId: string; name: string; why: string; scaleCents: number };
type Step = { key: string; label: string; done: boolean; detail?: string; declarable?: boolean };
type Gate = { steps: Step[]; unlocked: boolean; applicable: boolean };
type Info = { status: string; originalNetCents: number; suspects: Suspect[]; providers: Record<string, string>; gate: Gate };

/** Même calcul que l'API (external-cover.ts) : surcoût réel, plafonné par le barème pour le chauffeur fautif. */
const split = (cost: number, net: number, cap: number | null) => {
  const surcharge = Math.max(0, cost - net);
  const driver = cap == null ? 0 : Math.min(surcharge, cap);
  return { surcharge, driver, platform: surcharge - driver };
};

/**
 * Bouton SOS (choix de l'utilisateur) : commander un taxi ou un chauffeur d'une autre plateforme. Verrouillé tant que toutes
 * les solutions HopCab n'ont pas été essayées (liste vérifiée par le serveur, qui refuse aussi la saisie). Une fois ouvert :
 * le chauffeur fautif est désigné par la personne qui saisit (aucun choix par défaut) ; il rembourse le surcoût réel, plafonné.
 */
export function ExternalCoverButton({ rideId, onDone, onError }: { rideId: string; onDone: () => void; onError: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<Info | null>(null);
  const [provider, setProvider] = useState("UBER");
  const [cost, setCost] = useState("");
  const [fault, setFault] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api<Info>(`/admin/rides/${rideId}/cover`).then(setInfo).catch((e) => onError(e.message));
  // Tant que le panneau est ouvert : mise à jour régulière (les étapes automatiques arrivent d'elles-mêmes).
  useEffect(() => { if (!open) return; void load(); const id = setInterval(load, 15000); return () => clearInterval(id); }, [open, rideId]);
  if (!open) return <button className="btn danger" style={{ marginTop: 6 }} onClick={() => setOpen(true)} title="Commander un taxi ou un chauffeur d'une autre plateforme : se déverrouille quand toutes les solutions HopCab ont été essayées">🔒 SOS · taxi ou autre plateforme</button>;
  if (info && !info.gate.unlocked) return <SosLock rideId={rideId} gate={info.gate} onChange={(g) => setInfo({ ...info, gate: g })} onClose={() => setOpen(false)} onError={onError} />;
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
      <b>🔓 SOS déverrouillé · course assurée par un secours</b>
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
          Prévu pour le chauffeur HopCab : {eur(info.originalNetCents)} · surcoût {eur(s.surcharge)}
          {suspect ? ` · à la charge de ${suspect.name} : ${eur(s.driver)}` : ""} · reste à la charge de HopCab : {eur(s.platform)}
        </p>
      )}
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <button className="btn primary" disabled={!valid || busy} onClick={() => { if (confirm("Enregistrer le secours ? La course sera close et ne pourra plus être attribuée.")) void save(); }}>Enregistrer le secours</button>
        <button className="btn" onClick={() => setOpen(false)}>Annuler</button>
      </div>
    </div>
  );
}

/** Liste des étapes à franchir avant le SOS, avec les déclarations du dispatcheur (appels passés, chauffeur injoignable). */
function SosLock({ rideId, gate, onChange, onClose, onError }: { rideId: string; gate: Gate; onChange: (g: Gate) => void; onClose: () => void; onError: (m: string) => void }) {
  const [count, setCount] = useState("");
  const [note, setNote] = useState("");
  async function declare(body: unknown) {
    try { onChange(await api<Gate>(`/admin/rides/${rideId}/sos/declare`, body)); setCount(""); setNote(""); } catch (e: any) { onError(e.message); }
  }
  const pending = gate.steps.filter((x) => !x.done && x.declarable);
  return (
    <div className="card" style={{ marginTop: 8, padding: 12, borderColor: "var(--red, #ee2a14)" }} data-testid="sos-lock">
      <b>🔒 SOS verrouillé</b>
      <p className="muted" style={{ margin: "4px 0 8px", fontSize: 13 }}>Il s'ouvre quand toutes les solutions HopCab ont été essayées :</p>
      {!gate.applicable && <p>SOS impossible à cette étape de la course.</p>}
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {gate.steps.map((x) => <li key={x.key} style={{ margin: "4px 0" }}>{x.done ? "✅" : "⬜"} {x.label}{x.detail ? <span className="muted"> · {x.detail}</span> : null}</li>)}
      </ul>
      {pending.some((x) => x.key === "CALLS") && (
        <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <input type="number" min={1} max={100} placeholder="Nb d'appels" value={count} onChange={(e) => setCount(e.target.value)} style={{ width: 110 }} aria-label="Nombre de chauffeurs appelés" />
          <input placeholder="Note (facultatif)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn" disabled={!(Number(count) >= 1)} onClick={() => declare({ kind: "CALLS", count: Number(count), ...(note.trim() ? { note: note.trim() } : {}) })}>J'ai appelé des chauffeurs</button>
        </div>
      )}
      {pending.some((x) => x.key === "UNREACHABLE") && (
        <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <input placeholder="Motif (ex. 3 appels sans réponse)" value={note} onChange={(e) => setNote(e.target.value)} style={{ minWidth: 220 }} />
          <button className="btn" disabled={note.trim().length < 3} onClick={() => declare({ kind: "UNREACHABLE", note: note.trim() })}>Chauffeur injoignable</button>
        </div>
      )}
      <p className="muted" style={{ margin: "8px 0 0", fontSize: 12 }}>Déclarations enregistrées à votre nom dans l'historique de la course.</p>
      <button className="btn" style={{ marginTop: 8 }} onClick={onClose}>Fermer</button>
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
            récupéré sur les chauffeurs fautifs {eur(r.totals.recoveredCents)} · <b>reste à la charge de HopCab {eur(r.totals.platformCents)}</b>
          </p>
          <p className="muted" style={{ margin: "0 0 8px", fontSize: 13 }}>« Récupéré » = pénalités enregistrées, déduites des relevés : rien n'est encore encaissé (paiements à construire).</p>
          {r.rows.length > 0 && (
            <table>
              <thead><tr><th>Course</th><th>Transport</th><th>Coût</th><th>Surcoût</th><th>Chauffeur fautif</th><th>Récupéré</th><th>HopCab</th></tr></thead>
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
