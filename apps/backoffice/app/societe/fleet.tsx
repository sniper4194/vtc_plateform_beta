"use client";
import { useCallback, useEffect, useState } from "react";
import { capi, dt, eur } from "../../lib/api";

const NEED: Record<string, string> = { CHILD_SEAT: "Siège enfant", BOOSTER: "Rehausseur", WHEELCHAIR: "Fauteuil pliable", PET: "Animal", TPMR: "Véhicule TPMR", WOMEN_DRIVER: "Conductrice demandée" };
const CAT: Record<string, string> = { BERLINE: "Berline", BUSINESS: "Business", VAN: "Van", GREEN: "Green", PRESTIGE: "Prestige" };
const STATUS: Record<string, string> = { DISPATCHING: "Chauffeur à choisir", ASSIGNED: "Attribuée", EN_ROUTE: "En route", ARRIVED: "Sur place", IN_PROGRESS: "En course" };

/** Proposition saisie en euros (« 38,50 », « 38 € ») → centimes, ou null. Même règle que l'application chauffeur. */
export function parseEuros(raw: string): number | null {
  const t = raw.replace(/\s|€/g, "").replace(",", ".");
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(t)) return null;
  const c = Math.round(Number(t) * 100);
  return c > 0 ? c : null;
}

function Route({ r }: { r: any }) {
  const tags = [CAT[r.category] ?? r.category, r.trip ? "★ HopCab Trip" : r.partner, r.range, r.flightNumber ? `✈ ${r.flightNumber}` : null,
    `${r.passengers} pass. · ${r.luggage} bag.`, ...(r.needs ?? []).map((n: string) => NEED[n] ?? n), r.payOnBoard ? `Paiement à bord ${eur(r.payOnBoard.collectCents)}` : null].filter(Boolean);
  return (
    <>
      <div><b>{dt(r.pickupAt)}</b> <span className="muted">· R-{r.ref} · {r.distanceKm} km · {r.durationMin} min</span></div>
      <div style={{ margin: "6px 0" }}>{r.pickup}<br /><span className="muted">→ {r.dropoff}</span></div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{tags.map((t, i) => <span key={i} className="chip">{t}</span>)}</div>
      {r.instructions?.length > 0 && <ul className="muted" style={{ margin: "6px 0 0", paddingLeft: 18 }}>{r.instructions.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>}
    </>
  );
}

function OpenRide({ r, onDone, say }: { r: any; onDone: () => void; say: (m: string, bad?: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [bidOpen, setBidOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const cents = parseEuros(amount);
  async function run(fn: () => Promise<void>) { setBusy(true); try { await fn(); } catch (e: any) { say(e.message, true); } finally { setBusy(false); onDone(); } }
  return (
    <div className="card">
      <Route r={r} />
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 10 }}>
        <b style={{ fontSize: 22 }}>{eur(r.priceCents)}</b>
        <span className="muted">{r.drivers} de vos chauffeurs peuvent la faire</span>
        <button className="btn primary" disabled={busy} onClick={() => run(async () => { await capi(`/company/fleet/${r.rideId}/take`, {}); say(`R-${r.ref} prise à ${eur(r.priceCents)} : choisissez le chauffeur dans « Mes courses à distribuer ».`); })}>Prendre à {eur(r.priceCents)}</button>
        {r.bid && r.bid.remaining > 0 && !bidOpen && <button className="btn" onClick={() => setBidOpen(true)}>Proposer un autre prix</button>}
      </div>
      {r.bid && bidOpen && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="ex. 45,00" style={{ width: 120 }} aria-label="Votre prix en euros" />
          <button className="btn primary" disabled={busy || !cents} onClick={() => run(async () => {
            const x = await capi<{ accepted: boolean; message?: string }>(`/company/fleet/${r.rideId}/bid`, { amountCents: cents });
            if (x.accepted) say(`Proposition acceptée : R-${r.ref} prise à ${eur(cents!)}. Choisissez le chauffeur.`); else say(x.message ?? "Proposition trop élevée.", true);
          })}>Proposer {cents ? eur(cents) : ""}</button>
          <button className="btn" onClick={() => setBidOpen(false)}>Annuler</button>
          <span className="muted">{r.bid.remaining} proposition{r.bid.remaining > 1 ? "s" : ""} restante{r.bid.remaining > 1 ? "s" : ""} sur {r.bid.max}</span>
        </div>
      )}
    </div>
  );
}

function HeldRide({ r, onDone, say }: { r: any; onDone: () => void; say: (m: string, bad?: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState("");
  async function run(fn: () => Promise<void>) { setBusy(true); try { await fn(); } catch (e: any) { say(e.message, true); } finally { setBusy(false); onDone(); } }
  const canChange = r.status === "DISPATCHING" || r.status === "ASSIGNED";
  return (
    <div className="card" style={r.status === "DISPATCHING" ? { borderLeft: `5px solid ${r.atRisk ? "#b52833" : "#f7b30a"}` } : undefined}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <span className={`chip ${r.status === "DISPATCHING" ? (r.atRisk ? "bad" : "") : "ok"}`}>{STATUS[r.status] ?? r.status}{r.atRisk && r.status === "DISPATCHING" ? " · à risque, la tour est alertée" : ""}</span>
        <b>{eur(r.priceCents)}</b>
      </div>
      <div style={{ marginTop: 8 }}><Route r={r} /></div>
      <div style={{ marginTop: 8 }}>Chauffeur : <b>{r.driver?.name ?? "à choisir"}</b></div>
      {canChange && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          {r.candidates.length ? <>
            <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Chauffeur">
              <option value="">{r.driver ? "Changer de chauffeur…" : "Choisir un chauffeur…"}</option>
              {r.candidates.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button className="btn primary" disabled={busy || !pick} onClick={() => run(async () => {
              const name = r.candidates.find((c: any) => c.id === pick)?.name;
              await capi(`/company/fleet/${r.rideId}/assign`, { driverId: pick }); setPick("");
              say(`R-${r.ref} confiée à ${name}${r.driver ? ` (${r.driver.name} est prévenu)` : ""}.`);
            })}>{r.driver ? "Changer" : "Attribuer"}</button>
          </> : <span className="muted">Aucun autre de vos chauffeurs ne peut la faire (véhicule, équipements, planning, repos).</span>}
          {r.status === "DISPATCHING" && <button className="btn" disabled={busy} onClick={() => { if (confirm(`Rendre R-${r.ref} ? Elle sera de nouveau proposée à tous les chauffeurs HopCab.`)) void run(async () => { await capi(`/company/fleet/${r.rideId}/release`, {}); say(`R-${r.ref} rendue : elle repart vers tous les chauffeurs.`); }); }}>Rendre la course</button>}
        </div>
      )}
    </div>
  );
}

/**
 * Gérant de flotte (demande de l'utilisateur du 05/12/2026) : prendre des courses pour la société, puis les distribuer
 * à ses chauffeurs. Le serveur refait tous les contrôles ; cet écran n'affiche que ce qu'il renvoie.
 */
export function Fleet() {
  const [open, setOpen] = useState<any[] | null>(null);
  const [held, setHeld] = useState<any[] | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [err, setErr] = useState("");
  const reload = useCallback(async () => {
    try { const [o, h] = await Promise.all([capi<any[]>("/company/fleet/open"), capi<any[]>("/company/fleet/held")]); setOpen(o); setHeld(h); setErr(""); }
    catch (e: any) { setErr(e.message); }
  }, []);
  useEffect(() => { void reload(); const t = setInterval(() => { if (document.visibilityState === "visible") void reload(); }, 15_000); return () => clearInterval(t); }, [reload]);
  const say = (text: string, bad = false) => setMsg({ text, bad });
  const toAssign = held?.filter((r) => r.status === "DISPATCHING").length ?? 0;
  return (
    <>
      <h1 className="title">Courses</h1>
      <p className="muted">Prenez des courses pour votre société, puis confiez-les à vos chauffeurs. Une course prise n'est plus proposée aux autres chauffeurs HopCab. Sans chauffeur désigné à l'approche de l'heure, la tour de contrôle est alertée.</p>
      {msg && <div className="card" role="status" style={{ color: msg.bad ? "#b52833" : "#197a53", fontWeight: 600 }}>{msg.text}</div>}
      {err && <div className="card err">{err}</div>}
      <h2>Mes courses à distribuer{held ? ` (${toAssign} sans chauffeur)` : ""}</h2>
      {held === null ? <div className="card muted">Chargement…</div> : held.length === 0 ? <div className="card muted">Aucune course prise par la société.</div>
        : held.map((r) => <HeldRide key={r.rideId} r={r} onDone={reload} say={say} />)}
      <h2>Courses à prendre{open ? ` (${open.length})` : ""}</h2>
      <p className="muted">Seulement les courses qu'au moins un de vos chauffeurs peut faire. Prix = ce que reçoit le chauffeur (hors prime électrique, selon la voiture choisie).</p>
      {open === null ? <div className="card muted">Chargement…</div> : open.length === 0 ? <div className="card muted">Aucune course à prendre en ce moment. La liste se met à jour toute seule.</div>
        : open.map((r) => <OpenRide key={r.rideId} r={r} onDone={reload} say={say} />)}
    </>
  );
}
