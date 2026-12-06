"use client";
import { useCallback, useEffect, useState } from "react";
import { adminBlobUrl, api, AdminSession, clearToken, dt, eur, getToken, getUser, login, setToken, setUser } from "../lib/api";
import { PerformanceView } from "./perf";
import { Recruitment } from "./recruitment";
import { MeetingPoints } from "./meeting-points";
import { AlarmButton, useAlarm } from "./alarm";
import { Reliability } from "./reliability";
import { Carbon } from "./carbon";
import { HostedPages } from "./hosted";
import { FrozenModules, useServices } from "./services";
import { LostItems } from "./lost-items";
import { RideImports } from "./imports";
import { LiveMap } from "./live-map";
import { Crm } from "./crm";
import { Support } from "./support";
import { DriverAuthCosts, DriverAuthPanel } from "./driver-auth";
import "./regulator-theme.css";
import { docLabel } from "../lib/documents";
/** États d'un document, en français. */
const DOC_STATUS: Record<string, string> = { PENDING: "à vérifier", APPROVED: "validé", REJECTED: "refusé", EXPIRED: "expiré" };
import { RANGE_KEYS, RANGES, rangeDetails, rangeOf } from "../lib/ranges";
import { DemoDataCard } from "./demo-data";
import { PushConfigCard } from "./push-config";
import { ClassChip, VehicleClassQueue } from "./vehicle-class";
import { ExternalCoverButton } from "./external-cover";
import { QualityRanking } from "./evaluations";
import { Payments } from "./payments";
import { FlightAwareCard } from "./flightaware";
import { QueuesCard } from "./queues";
import { ChannelSelect, ContractEditor, DeficitAlerts } from "./channels";
import { ThemePicker as SharedThemePicker, themeAttrs, useSiteTheme, type SiteTheme } from "./theme";

type Tab = "rides" | "live" | "imports" | "alerts" | "perf" | "drivers" | "lost" | "recruitment" | "meeting" | "companies" | "partners" | "payments" | "crm" | "support" | "team" | "account";
type RegulatorTheme = SiteTheme;
const OPEN_FLIGHT = ["DISPATCHING", "ASSIGNED", "EN_ROUTE", "ARRIVED"];
const COLUMNS: { title: string; statuses: string[]; tone: string }[] = [
  { title: "À attribuer", statuses: ["DISPATCHING"], tone: "yel" },
  { title: "Attribuées", statuses: ["ASSIGNED"], tone: "" },
  { title: "En mouvement", statuses: ["EN_ROUTE", "ARRIVED", "IN_PROGRESS"], tone: "" },
  { title: "Bouclées", statuses: ["COMPLETED", "NO_SHOW", "CANCELLED_BY_PARTNER", "CANCELLED_BY_CLIENT", "DISPUTED", "REFUNDED"], tone: "" },
];
const STATUS_LABEL: Record<string, string> = {
  DISPATCHING: "En recherche", ASSIGNED: "Attribuée", EN_ROUTE: "En route", ARRIVED: "Sur place", IN_PROGRESS: "À bord",
  COMPLETED: "Terminée", NO_SHOW: "Client absent", CANCELLED_BY_PARTNER: "Annulée", CANCELLED_BY_CLIENT: "Annulée", DISPUTED: "Litige", REFUNDED: "Remboursée",
};
/** Ordre des étapes pour la correction par la tour (« client absent » après « sur place »). */
const REVERT_RANK: Record<string, number> = { ASSIGNED: 1, EN_ROUTE: 2, ARRIVED: 3, IN_PROGRESS: 4, NO_SHOW: 4, COMPLETED: 5 };
const REVERT_TARGETS = ["ASSIGNED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"];
const earlierSteps = (status: string, within?: string[]) =>
  REVERT_RANK[status] ? REVERT_TARGETS.filter((t) => REVERT_RANK[t] < REVERT_RANK[status] && (!within || within.includes(t))) : [];

/** Fenêtre de correction d'étape : étape cible + motif obligatoire (tracé, envoyé au chauffeur et au donneur d'ordre). */
function StepFix({ ride, options, onClose, onDone }: { ride: any; options: string[]; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = useState(options[options.length - 1]);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true); setErr("");
    try { await api(`/admin/rides/${ride.id}/revert`, { to, reason }); onDone(); onClose(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <div role="dialog" aria-modal="true" aria-label="Corriger l'étape" style={{ position: "fixed", inset: 0, background: "rgba(10,15,30,.45)", display: "grid", placeItems: "center", zIndex: 50 }} onClick={onClose}>
      <div className="card" style={{ width: "min(460px, 92vw)", margin: 0 }} onClick={(e) => e.stopPropagation()}>
        <h3>Corriger l'étape</h3>
        <p className="muted" style={{ marginTop: 0 }}>{ride.pickupAddress} → {ride.dropoffAddress}<br />Étape actuelle : <b>{STATUS_LABEL[ride.status] ?? ride.status}</b></p>
        <label style={{ display: "block", marginBottom: 8 }}>Revenir à{" "}
          <select aria-label="Étape cible" value={to} onChange={(e) => setTo(e.target.value)}>
            {options.map((o) => <option key={o} value={o}>{STATUS_LABEL[o]}</option>)}
          </select>
        </label>
        <label style={{ display: "block" }}>Motif (obligatoire, transmis au chauffeur et au donneur d'ordre)
          <input aria-label="Motif" style={{ width: "100%", marginTop: 4 }} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="ex. course terminée avant l'arrivée à destination" />
        </label>
        {err && <div className="err">{err}</div>}
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button className="btn primary" disabled={busy || reason.trim().length < 3} onClick={submit}>{busy ? "…" : "Corriger"}</button>
          <button className="btn" onClick={onClose}>Annuler</button>
        </div>
      </div>
    </div>
  );
}

const chipTone = (s: string) => (["COMPLETED", "ASSIGNED"].includes(s) ? "ok" : ["NO_SHOW", "CANCELLED_BY_PARTNER", "CANCELLED_BY_CLIENT", "DISPUTED"].includes(s) ? "bad" : "blue");

function useLoad<T>(path: string, every = 5000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try { setData(await api<T>(path)); setError(""); } catch (e: any) { setError(e.message); }
  }, [path]);
  useEffect(() => {
    reload();
    const t = setInterval(reload, every);
    return () => clearInterval(t);
  }, [reload, every]);
  return { data, error, reload };
}

/** Photo de profil du chauffeur (sa photo de référence), chargée à la demande. */
function DriverPhoto({ id }: { id: string }) {
  const [p, setP] = useState<{ photo: string | null; status: string } | null>(null);
  useEffect(() => { api<{ photo: string | null; status: string }>(`/admin/drivers/${id}/photo`).then(setP).catch(() => setP({ photo: null, status: "NONE" })); }, [id]);
  const box = { width: 56, height: 56, borderRadius: 28, border: "2px solid #14172b", flex: "none" as const };
  return p?.photo
    ? <img src={p.photo} alt="Photo du chauffeur" title={p.status === "PENDING" ? "Photo en attente de validation" : "Photo de profil"} style={{ ...box, objectFit: "cover", opacity: p.status === "PENDING" ? 0.6 : 1 }} />
    : <div title="Aucune photo" style={{ ...box, display: "grid", placeItems: "center", background: "#eee", fontSize: 12 }} className="muted">—</div>;
}

function ThemePicker({ theme, onTheme }: { theme: RegulatorTheme; onTheme: (theme: RegulatorTheme) => void }) {
  return <SharedThemePicker theme={theme} onTheme={onTheme} label="Thème de la tour de contrôle" />;
}

function Login({ onOk, theme, onTheme }: { onOk: () => void; theme: RegulatorTheme; onTheme: (theme: RegulatorTheme) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try { const r = await login(email, password); setToken(r.token); setUser(r.user); onOk(); }
    catch (e: any) { setErr(e.status === 429 ? e.message : e.status === 401 ? "E-mail ou mot de passe incorrect" : e.message); }
    finally { setBusy(false); }
  }
  return (
    <main className="regulator-login">
      <div className="brand">HopCab<small>{theme !== "original" ? "Espace régulateur" : "tour de contrôle"}</small></div>
      <form className="card" onSubmit={submit}>
        {theme !== "original" && <h1>Bon retour !</h1>}
        <label className="cond muted" htmlFor="regulator-email">E-mail</label>
        <input id="regulator-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={theme === "original"} />
        <label className="cond muted" htmlFor="regulator-password">Mot de passe</label>
        <input id="regulator-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <div role="alert" className="err">{err}</div>}
        <button className="btn primary" disabled={!email || !password || busy}>{busy ? "Connexion…" : theme !== "original" ? "Se connecter" : "Entrer"}</button>
      </form>
      <ThemePicker theme={theme} onTheme={onTheme} />
    </main>
  );
}

function Route({ from, to }: { from: string; to: string }) {
  return (
    <div className="route">
      <div className="rail"><i /><u /><em /></div>
      <div><span>{from}</span><span>{to}</span></div>
    </div>
  );
}

function FlightControl({ ride, onDone, onError }: { ride: any; onDone: () => void; onError: (m: string) => void }) {
  const [min, setMin] = useState("");
  // Retard positif, avance négative (en minutes par rapport à l'atterrissage prévu). L'atterrissage prévu = prise en charge − délai d'attente.
  const landingMs = new Date(ride.pickupAt).getTime() - (ride.flightBufferMin ?? 0) * 60_000;
  async function apply() {
    const m = Number(min);
    if (!Number.isFinite(m)) return onError("Valeur invalide");
    try {
      await api(`/admin/rides/${ride.id}/flight`, { estimatedArrivalAt: m !== 0 ? new Date(landingMs + m * 60_000).toISOString() : null });
      onError(""); setMin(""); onDone();
    } catch (e: any) { onError(e.message); }
  }
  async function set(status: "LANDED" | "CANCELLED") {
    if (status === "CANCELLED" && !window.confirm("Marquer le vol comme annulé ? Le chauffeur est prévenu de ne pas se déplacer ; la mission n'est pas annulée automatiquement.")) return;
    try { await api(`/admin/rides/${ride.id}/flight`, { status }); onError(""); onDone(); } catch (e: any) { onError(e.message); }
  }
  return (
    <>
      <input type="number" placeholder="Retard + / avance − (min)" value={min} onChange={(e) => setMin(e.target.value)} aria-label="Retard (positif) ou avance (négatif) du vol en minutes" />
      <button className="btn" disabled={min === ""} onClick={apply}>Vol</button>
      <button className="btn" onClick={() => set("LANDED")}>Atterri</button>
      <button className="btn danger" onClick={() => set("CANCELLED")}>Annulé</button>
    </>
  );
}

/** Photos-preuves du chauffeur (client absent, bagages en excès) : heure du serveur, distance au lieu de prise en charge, signalements. */
function RideProofs({ rideId }: { rideId: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<any[] | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open) return;
    let stop = false;
    (async () => {
      try {
        const list = await api<any[]>(`/admin/rides/${rideId}/proofs`);
        if (stop) return;
        setItems(list);
        for (const p of list) adminBlobUrl(p.photo).then((u) => !stop && setThumbs((t) => ({ ...t, [p.id]: u }))).catch(() => {});
      } catch (e: any) { setErr(e.message); }
    })();
    return () => { stop = true; };
  }, [open, rideId]);
  return (
    <div style={{ marginTop: 10 }}>
      <button className="btn" onClick={() => setOpen(!open)}>{open ? "Masquer les preuves" : "Preuves du chauffeur"}</button>
      {open && err && <div className="err">{err}</div>}
      {open && items && !items.length && <p className="muted" style={{ margin: "6px 0 0" }}>Aucune photo-preuve.</p>}
      {open && items?.map((p) => (
        <div key={p.id} style={{ display: "flex", gap: 10, marginTop: 8, alignItems: "flex-start" }}>
          {thumbs[p.id]
            ? <a href={thumbs[p.id]} target="_blank" rel="noreferrer"><img src={thumbs[p.id]} alt={p.label} style={{ width: 84, height: 112, objectFit: "cover", border: "2.5px solid var(--ink)", borderRadius: 10 }} /></a>
            : <div style={{ width: 84, height: 112, border: "2.5px dashed var(--ink)", borderRadius: 10 }} />}
          <div style={{ fontSize: 13 }}>
            <b>{p.label}</b>
            <div className="muted">Reçue le {dt(p.receivedAt)} (heure du serveur)</div>
            <div className="muted">à {p.distanceToPickupM} m du lieu de prise en charge · {p.location.lat.toFixed(5)}, {p.location.lng.toFixed(5)}{p.location.accuracyM != null ? ` (±${Math.round(p.location.accuracyM)} m)` : ""}</div>
            {p.location.address && <div className="muted">{p.location.address}</div>}
            {p.note && <div>{p.note}</div>}
            <div className="chips">{p.flags.map((f: any) => <span className="chip bad" key={f.code}>{f.label}</span>)}</div>
            <div className="muted" style={{ fontSize: 11 }}>Empreinte {p.sha256.slice(0, 16)}…</div>
          </div>
        </div>
      ))}
    </div>
  );
}

type TrackingDelivery = { channel: "SMS" | "EMAIL"; status: "PENDING" | "DELIVERED" | "FAILED" };
const TRACKING_LABEL = { PENDING: "en attente", DELIVERED: "envoyé", FAILED: "en échec" };

function TrackingDeliveries({ rideId, deliveries, onDone, onError }: {
  rideId: string;
  deliveries: TrackingDelivery[];
  onDone: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);

  async function retry() {
    setBusy(true);
    try {
      const { queued } = await api<{ queued: number }>(`/admin/rides/${rideId}/tracking/retry`, {});
      onError(queued ? "" : "Aucun envoi de suivi à relancer.");
      await onDone();
    } catch (error) {
      onError(error instanceof Error ? error.message : "La relance a échoué.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chips">
      {deliveries.map(({ channel, status }) => (
        <span key={channel} className={`chip ${status === "FAILED" ? "bad" : ""}`}>
          Suivi {channel === "SMS" ? "SMS" : "e-mail"} · {TRACKING_LABEL[status]}
        </span>
      ))}
      {deliveries.some(({ status }) => status === "FAILED") && (
        <button className="btn" disabled={busy} onClick={retry}>Relancer le suivi</button>
      )}
    </div>
  );
}

function ManualAssignment({ rideId, drivers, capCents, onDone, onError }: {
  rideId: string;
  drivers: { id: string; firstName: string; lastName: string; phone?: string }[];
  capCents: number;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const [driverId, setDriverId] = useState("");
  const [price, setPrice] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const amount = price.trim().replace(",", ".");
  const priceCents = Math.round(Number(amount) * 100);
  const canConfirm = Boolean(driverId) && /^\d+(\.\d{1,2})?$/.test(amount) && priceCents <= Math.min(capCents, 1_000_000);
  const phone = drivers.find((driver) => driver.id === driverId)?.phone;

  async function assign() {
    if (!canConfirm || !confirmed || busy) return;
    setBusy(true);
    setConfirmed(false);
    try {
      await api(`/admin/rides/${rideId}/assign`, { driverId, priceCents, verbalConsentConfirmed: true });
      onDone();
    } catch (error) {
      onError(error instanceof Error ? error.message : "L’attribution a échoué.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="row" style={{ marginTop: 10 }}>
        <select aria-label="Chauffeur à appeler" disabled={busy} value={driverId}
          onChange={(e) => { setDriverId(e.target.value); setConfirmed(false); }}>
          <option value="">Attribuer à…</option>
          {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.firstName} {driver.lastName}</option>)}
        </select>
        <input type="text" inputMode="decimal" placeholder="Montant en €" aria-label="Rémunération convenue hors prime écologique en euros"
          disabled={busy} value={price} onChange={(e) => { setPrice(e.target.value); setConfirmed(false); }} style={{ width: 130 }} />
        <button className="btn primary" disabled={!canConfirm || !confirmed || busy} onClick={assign}>Attribuer</button>
      </div>
      {phone && <p className="muted">Téléphone du chauffeur {phone}</p>}
      <p className="muted">Rémunération de base en euros. La prime écologique s’ajoute si le véhicule est éligible.</p>
      <label>
        <input type="checkbox" checked={confirmed} disabled={!canConfirm || busy} onChange={(e) => setConfirmed(e.target.checked)} />
        {" "}Je confirme avoir obtenu l'accord verbal du chauffeur par téléphone pour cette course et sa rémunération.
      </label>
    </>
  );
}

function Board() {
  const rides = useLoad<any[]>("/admin/rides");
  const drivers = useLoad<any[]>("/admin/drivers?status=ACTIVE", 15000);
  const alerts = useLoad<any[]>("/admin/alerts");
  const [err, setErr] = useState("");
  const [fix, setFix] = useState<{ ride: any; options: string[] } | null>(null);
  const [dragging, setDragging] = useState<any>(null);
  const [range, setRange] = useState<string>("");
  // Filtre par gamme HopCab ; « OTHER » = donneurs d'ordre sans gamme (plateformes, agences…).
  const list = (rides.data ?? []).filter((r) => !range || (r.booking.partner?.range ?? "OTHER") === range);
  const n = (...s: string[]) => list.filter((r) => s.includes(r.status)).length;
  const alerted = new Set((alerts.data ?? []).map((a) => a.rideId));
  return (
    <>
      <details className="board-tools">
        <summary>Outils de simulation et files</summary>
        <div className="board-tools-content">
          <DemoDataCard />
          <QueuesCard />
        </div>
      </details>
      <div className="kpis">
        <div className="sticker s1"><span className="cond">À attribuer</span><b>{n("DISPATCHING")}</b></div>
        <div className={`sticker s2 ${alerts.data?.length ? "alert" : ""}`}><span className="cond">Alertes</span><b>{alerts.data?.length ?? 0}</b></div>
        <div className="sticker s3"><span className="cond">En mouvement</span><b>{n("EN_ROUTE", "ARRIVED", "IN_PROGRESS")}</b></div>
        <div className="sticker s4"><span className="cond">Terminées</span><b>{n("COMPLETED")}</b></div>
      </div>
      <div className="board-filter">
        <label htmlFor="range-filter">Gamme</label>
        <select id="range-filter" value={range} onChange={(event) => setRange(event.target.value)}>
          <option value="">Toutes les gammes</option>
          {RANGE_KEYS.map((key) => <option key={key} value={key}>{RANGES[key].label}</option>)}
          <option value="OTHER">Autres donneurs d'ordre</option>
        </select>
        <span className="muted">{list.length} course{list.length > 1 ? "s" : ""} affichée{list.length > 1 ? "s" : ""}</span>
      </div>
      {(rides.error || err) && <div className="card redbg">{rides.error || err}</div>}
      <div className="board">
        {COLUMNS.map((col) => {
          const items = list.filter((r) => col.statuses.includes(r.status));
          return (
            <section className="col" key={col.title}
              style={dragging && earlierSteps(dragging.status, col.statuses).length ? { outline: "3px dashed var(--yel)", outlineOffset: 4, borderRadius: 12 } : undefined}
              onDragOver={(e) => { if (dragging && earlierSteps(dragging.status, col.statuses).length) e.preventDefault(); }}
              onDrop={(e) => {
                e.preventDefault();
                const opts = dragging ? earlierSteps(dragging.status, col.statuses) : [];
                if (dragging && opts.length) setFix({ ride: dragging, options: opts });
                setDragging(null);
              }}>
              <h2>{col.title}<span className="n">{items.length}</span></h2>
              {items.map((r) => {
                const pending = r.offers.filter((o: any) => o.status === "PENDING").length;
                return (
                  <article className="card ride" key={r.id} draggable={!!earlierSteps(r.status).length && !!r.driver}
                    style={rangeOf(r.booking.partner?.range) ? { borderLeft: `10px solid ${rangeOf(r.booking.partner?.range)!.color}` } : undefined}
                    onDragStart={() => setDragging(r)} onDragEnd={() => setDragging(null)}
                    title={earlierSteps(r.status).length && r.driver ? "Glisser vers une colonne précédente pour corriger l'étape" : undefined}>
                    <div className="price"><div><b style={{ fontSize: eur(r.driverNetCents).replace(",00", "").length > 6 ? 15 : 20 }}>{eur(r.driverNetCents).replace(",00", "")}</b><br /><span>net</span></div></div>
                    <div className="when">{dt(r.pickupAt)}</div>
                    <Route from={r.pickupAddress} to={r.dropoffAddress} />
                    <div className="chips">
                      <span className={`chip ${chipTone(r.status)}`}>{STATUS_LABEL[r.status] ?? r.status}</span>
                      <span className="chip">{r.category}</span>
                      {r.payOnBoard && <span className={`chip ${r.onBoardPayment === "PAID" ? "ok" : r.onBoardPayment === "ISSUE" ? "bad" : "yel"}`}>{r.onBoardPayment === "PAID" ? "Payé à bord ✓" : r.onBoardPayment === "ISSUE" ? (r.onBoardPaymentResolvedAt ? "Impayé à bord (traité)" : "Impayé à bord") : "Paiement à bord (carte)"}</span>}
                      {(r.needs ?? []).map((n: string) => <span className="chip bad" key={n} style={n === "WOMEN_DRIVER" ? { background: "#7c3aed", borderColor: "#7c3aed", color: "#fff" } : undefined}>{({ CHILD_SEAT: "Siège enfant", BOOSTER: "Rehausseur", WHEELCHAIR: "Fauteuil pliable (coffre)", PET: "Animal", TPMR: "Véhicule TPMR (passager en fauteuil)", WOMEN_DRIVER: "HopCab Women : conductrice" } as Record<string, string>)[n] ?? n}</span>)}
                      {/* HopCab Shield reste visible : c'est une information opérationnelle immédiate. */}
                      {r.status === "DISPATCHING" && r.offers.length > 0 && <span className="chip" title="Chauffeurs dont l'application a affiché l'offre">Offre vue {r.offers.filter((o: any) => o.seenAt).length}/{r.offers.length}</span>}
                      {r.status === "ASSIGNED" && <span className={`chip ${r.driverAckAt ? "ok" : "bad"}`}>{r.driverAckAt ? "Vue par le chauffeur" : "Pas encore vue par le chauffeur"}</span>}
                    </div>

                    <details className="ride-details">
                      <summary>Détails commerciaux</summary>
                      <div className="chips">
                        {rangeOf(r.booking.partner?.range) && <span className="chip" style={{ background: rangeOf(r.booking.partner?.range)!.color, color: rangeOf(r.booking.partner?.range)!.text, borderColor: rangeOf(r.booking.partner?.range)!.color }}>{rangeOf(r.booking.partner?.range)!.label}</span>}
                        <span className="chip">{r.booking.partner?.name ?? "—"}</span>
                        <span className="chip">Client {eur(r.priceCents).replace(",00", "")}</span>
                        {r.channel === "B2C" && <span className="chip blue">B2C</span>}
                        {r.trip && <span className="chip" style={{ background: "#14172b", color: "#f7b30a", borderColor: "#14172b" }}>HopCab Trip</span>}
                      </div>
                      {r.booking.details && Object.keys(r.booking.details).length > 0 && <div className="muted ride-booking-details">{rangeDetails(r.booking.details).join(" · ")}</div>}
                      {r.driverCapCents > 0 && (
                        <div className="chips">
                          <span className="chip">Plafond {eur(r.driverCapCents).replace(",00", "")}</span>
                          {r.driver && <span className="chip">Accepté {eur(r.driverNetCents).replace(",00", "")}</span>}
                          {r.driver && <span className="chip ok">Marge {eur(r.priceCents - r.driverNetCents).replace(",00", "")}</span>}
                        </div>
                      )}
                    </details>
                    {!!r.trackingDeliveries?.length && <TrackingDeliveries rideId={r.id} deliveries={r.trackingDeliveries} onDone={rides.reload} onError={setErr} />}
                    {r.booking.flightNumber && (
                      <div className="flightrow">
                        <span className={`chip ${r.flightStatus === "CANCELLED" ? "bad" : r.flightDelayMin > 0 ? "ok" : ""}`}>✈ {r.booking.flightNumber}{r.flightStatus === "CANCELLED" ? " · annulé" : r.flightStatus === "LANDED" ? " · posé" : r.flightDelayMin > 0 ? ` · +${r.flightDelayMin} min` : r.flightStatus === "EARLY" ? ` · −${r.flightEarlyMin} min` : ""}</span>
                        {OPEN_FLIGHT.includes(r.status) && <FlightControl ride={r} onDone={rides.reload} onError={setErr} />}
                      </div>
                    )}
                    {r.driver && <p style={{ margin: "10px 0 0" }}><span className="cond muted">Chauffeur</span><br /><b style={{ fontFamily: "var(--slab)", fontWeight: 400 }}>{r.driver.firstName} {r.driver.lastName}</b></p>}
                    {r.driver && ["ARRIVED", "IN_PROGRESS", "NO_SHOW", "COMPLETED"].includes(r.status) && <RideProofs rideId={r.id} />}
                    {r.driver && earlierSteps(r.status).length > 0 && <button className="btn" style={{ marginTop: 6 }} onClick={() => setFix({ ride: r, options: earlierSteps(r.status) })}>↶ Corriger l'étape</button>}
                    {r.status === "DISPATCHING" && (
                      <>
                        <p className="muted" style={{ margin: "10px 0 6px" }}>{pending} offre(s) en circulation</p>
                        {alerted.has(r.id) && <div className="alertbar">⚠ Personne n'a pris la mission : à vous de jouer</div>}
                        <ManualAssignment key={`${r.version}:${r.pickupAt}:${r.flightDelayMin}`} rideId={r.id}
                          drivers={drivers.data ?? []} capCents={r.driverCapCents || r.driverNetCents}
                          onDone={() => { setErr(""); rides.reload(); alerts.reload(); }} onError={setErr} />
                      </>
                    )}
                    {["DISPATCHING", "ASSIGNED", "EN_ROUTE", "ARRIVED"].includes(r.status) && (
                      <ExternalCoverButton rideId={r.id} onDone={() => { setErr(""); rides.reload(); alerts.reload(); }} onError={setErr} />
                    )}
                  </article>
                );
              })}
              {!items.length && <div className="card muted" style={{ boxShadow: "none", borderStyle: "dashed", background: "transparent", color: "var(--on-sky)" }}>Rien ici.</div>}
            </section>
          );
        })}
      </div>
      {fix && <StepFix ride={fix.ride} options={fix.options} onClose={() => setFix(null)} onDone={rides.reload} />}
    </>
  );
}

/** Badge d'accès aéroport : l'équipe a vu la facture de parking ADP. Sans badge, pas de départ d'aéroport (le chauffeur reste en ligne pour le reste). */
function AirportBadge({ driver, act }: { driver: any; act: (path: string, body?: unknown) => Promise<void> }) {
  const [until, setUntil] = useState("");
  const now = Date.now();
  const valid = (driver.documents ?? []).filter((x: any) => x.type === "AIRPORT_BADGE" && x.status === "APPROVED" && (!x.expiresAt || new Date(x.expiresAt).getTime() > now));
  const best = valid.sort((a: any, b: any) => (b.expiresAt ? new Date(b.expiresAt).getTime() : Infinity) - (a.expiresAt ? new Date(a.expiresAt).getTime() : Infinity))[0];
  return (
    <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", margin: "8px 0" }}>
      <span className="cond">Badge aéroport</span>
      {best ? <span className="chip ok">vérifié{best.expiresAt ? ` jusqu'au ${new Date(best.expiresAt).toLocaleDateString("fr-FR")}` : ""}</span> : <span className="chip bad">non vérifié : pas de départ d'aéroport</span>}
      {best
        ? <button className="btn" onClick={() => { if (confirm("Retirer le badge aéroport ? Les départs d'aéroport seront fermés à ce chauffeur.")) act(`/admin/drivers/${driver.id}/airport-badge`, { verified: false }); }}>Retirer le badge</button>
        : <>
            <label className="muted" style={{ fontSize: 13 }}>Fin de validité (facultatif) <input type="date" aria-label="Fin de validité du badge" value={until} onChange={(e) => setUntil(e.target.value)} /></label>
            <button className="btn primary" onClick={() => act(`/admin/drivers/${driver.id}/airport-badge`, { verified: true, ...(until ? { expiresAt: until } : {}) })}>Badge vérifié</button>
          </>}
    </div>
  );
}

/** Véhicule adapté TPMR (le passager reste dans son fauteuil) : déclaré par le chauffeur, validé ici après contrôle. */
function TpmrCheck({ vehicle: v, act }: { vehicle: any; act: (path: string, body?: unknown) => Promise<void> }) {
  return (
    <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", margin: "8px 0" }}>
      <span className="cond">TPMR · {v.plate}</span>
      {v.tpmrVerifiedAt ? <span className="chip ok">validé le {new Date(v.tpmrVerifiedAt).toLocaleDateString("fr-FR")}</span> : <span className="chip yel">déclaré par le chauffeur : à vérifier</span>}
      {v.tpmrVerifiedAt
        ? <button className="btn" onClick={() => { if (confirm("Retirer la validation TPMR ? Ce véhicule ne recevra plus les courses de passagers en fauteuil.")) act(`/admin/vehicles/${v.id}/tpmr`, { verified: false }); }}>Retirer</button>
        : <button className="btn primary" onClick={() => { if (confirm("Avez-vous vérifié la carte grise (mention handicap / TPMR) et la rampe ou l'élévateur ?")) act(`/admin/vehicles/${v.id}/tpmr`, { verified: true }); }}>Véhicule TPMR vérifié</button>}
    </div>
  );
}

/** HopCab Women : la conductrice s'est déclarée dans l'application ; la tour valide après contrôle de la pièce d'identité. */
function WomenCheck({ driver: d, act }: { driver: any; act: (path: string, body?: unknown) => Promise<void> }) {
  return (
    <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", margin: "8px 0" }}>
      <span className="cond">HopCab Women</span>
      {d.womanVerifiedAt ? <span className="chip" style={{ background: "#7c3aed", borderColor: "#7c3aed", color: "#fff" }}>conductrice validée</span> : <span className="chip yel">déclarée : à vérifier</span>}
      {d.womanVerifiedAt
        ? <button className="btn" onClick={() => { if (confirm("Retirer la validation HopCab Women ?")) act(`/admin/drivers/${d.id}/women`, { verified: false }); }}>Retirer</button>
        : <button className="btn primary" onClick={() => { if (confirm("Avez-vous vérifié la pièce d'identité ?")) act(`/admin/drivers/${d.id}/women`, { verified: true }); }}>Conductrice vérifiée</button>}
    </div>
  );
}

function Drivers({isAdmin}:{isAdmin:boolean}) {
  const drivers = useLoad<any[]>("/admin/drivers", 8000);
  const [msg, setMsg] = useState("");
  async function act(path: string, body: unknown = {}) {
    try { await api(path, body); setMsg(""); } catch (e: any) { setMsg(e.body?.missing ? `${e.message} : ${e.body.missing.map(docLabel).join(", ")}` : e.message); }
    drivers.reload();
  }
  return (
    <>
      <h1 className="title">Chauffeurs</h1>
      {isAdmin&&<DriverAuthCosts/>}
      <VehicleClassQueue isAdmin={isAdmin} />
      <QualityRanking />
      {(drivers.error || msg) && <div className="card redbg">{drivers.error || msg}</div>}
      <div className="grid">
        {drivers.data?.map((d) => (
          <div className="card" key={d.id}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="row" style={{ gap: 12 }}><DriverPhoto id={d.id} /><b style={{ fontFamily: "var(--slab)", fontWeight: 400, fontSize: 18 }}>{d.firstName} {d.lastName}</b></span>
              <span className="chips">
                {d.rescueOptIn && <span className="chip blue">Sauveteur</span>}
                {d.rescueRevokedAt && <span className="chip bad">Sauveteur retiré</span>}
                {d.suspendedBy === "auto" && <span className="chip bad">{d.suspendedUntil ? `Suspendu jusqu'au ${dt(d.suspendedUntil)}` : "À examiner (récidive)"}</span>}
                <span className={`chip ${d.status === "ACTIVE" ? "ok" : d.status === "SUSPENDED" ? "bad" : ""}`}>{d.status}</span>
              </span>
            </div>
            <div className="muted">{d.phone}</div>
            {isAdmin&&<DriverAuthPanel id={d.id}/> }
            <div className="chips">{d.vehicles.map((v: any) => <span className={`chip ${v.compliance?.ok === false ? "bad" : "blue"}`} key={v.id} title={v.compliance?.problems?.join(" · ")}>{v.make} {v.model} · {v.plate}{v.compliance?.ok === false ? " · non conforme" : ""}</span>)}{d.vehicles.map((v: any) => <ClassChip key={`c${v.id}`} v={v} />)}</div>
            {d.vehicles.filter((v: any) => v.compliance?.ok === false).map((v: any) => <div className="muted" key={v.id} style={{ fontSize: 13 }}>{v.plate} : {v.compliance.problems.join(" · ")}</div>)}
            {isAdmin && <AirportBadge driver={d} act={act} />}
            {isAdmin && d.vehicles.filter((v: any) => (v.features ?? []).includes("TPMR") || v.tpmrVerifiedAt).map((v: any) => <TpmrCheck key={v.id} vehicle={v} act={act} />)}
            {isAdmin && (d.womanDeclaredAt || d.womanVerifiedAt) && <WomenCheck driver={d} act={act} />}
            <div style={{ margin: "12px 0" }}>
              {d.documents.map((x: any) => (
                <DocRow key={x.id} x={x} act={act} />
              ))}
              {!d.documents.length && <span className="muted">Aucun document</span>}
            </div>
            {d.status !== "ACTIVE" && <button className="btn primary" onClick={() => act(`/admin/drivers/${d.id}/approve`)}>Valider le chauffeur</button>}
            {d.status === "ACTIVE" && <button className="btn danger" onClick={() => act(`/admin/drivers/${d.id}/suspend`)}>Suspendre</button>}
            {d.status === "ACTIVE" && <button className="btn" style={{ marginLeft: 8 }} onClick={() => act(`/admin/drivers/${d.id}/identity-spot`)}>Demander un selfie</button>}
            {d.status === "ACTIVE" && (d.rescueRevokedAt
              ? <button className="btn" style={{ marginLeft: 8 }} onClick={() => act(`/admin/drivers/${d.id}/rescue-restore`)}>Rétablir le statut sauveteur</button>
              : d.rescueOptIn && <button className="btn" style={{ marginLeft: 8 }} onClick={() => act(`/admin/drivers/${d.id}/rescue-revoke`)}>Retirer le statut sauveteur</button>)}
          </div>
        ))}
      </div>
      {!drivers.data?.length && <div className="card">Aucun chauffeur.</div>}
    </>
  );
}

function AdminPerformance() {
  const companies = useLoad<any[]>("/admin/companies", 30000);
  const drivers = useLoad<any[]>("/admin/drivers", 30000);
  const [companyId, setCompanyId] = useState("");
  const load = useCallback((qs: string) => api(`/admin/performance?${qs}${companyId ? `&companyId=${companyId}` : ""}`), [companyId]);
  const scoped = (drivers.data ?? []).filter((d) => !companyId || d.companyId === companyId);
  return (
    <>
      <div className="card filters">
        <span className="cond muted">Société</span>
        <select value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          <option value="">Toutes (plateforme)</option>
          {companies.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <PerformanceView
        load={load} scopeKey={companyId}
        drivers={scoped.map((d) => ({ id: d.id, label: `${d.firstName} ${d.lastName}` }))}
        vehicles={scoped.flatMap((d) => d.vehicles.map((v: any) => ({ id: v.id, label: `${v.plate} · ${d.firstName}` })))}
      />
    </>
  );
}

function Companies() {
  const list = useLoad<any[]>("/admin/companies", 10000);
  const [name, setName] = useState("");
  const [siret, setSiret] = useState("");
  const [created, setCreated] = useState<any>(null);
  const [err, setErr] = useState("");
  async function create(e: React.FormEvent) {
    e.preventDefault();
    try { setCreated(await api("/admin/companies", { name, siret: siret || undefined })); setErr(""); setName(""); setSiret(""); list.reload(); }
    catch (e: any) { setErr(e.body?.errors ? "SIRET : 14 chiffres" : e.message); }
  }
  return (
    <>
      <h1 className="title">Sociétés</h1>
      <form className="card yel" onSubmit={create}>
        <h3>Nouvelle société partenaire</h3>
        <div className="row">
          <input placeholder="Raison sociale" value={name} onChange={(e) => setName(e.target.value)} style={{ minWidth: 260 }} />
          <input placeholder="SIRET (14 chiffres)" value={siret} onChange={(e) => setSiret(e.target.value)} />
          <button className="btn" disabled={!name}>Créer</button>
        </div>
        {err && <div className="err">{err}</div>}
        {created && <div style={{ marginTop: 14 }}><b>Clé d'accès de l'espace société — à transmettre maintenant, elle ne sera plus affichée :</b><p><code>{created.accessKey}</code></p><p className="muted">Espace société : <code>/societe</code></p></div>}
      </form>
      <div className="grid">
        {list.data?.map((c) => (
          <div className="card" key={c.id}>
            <b style={{ fontFamily: "var(--slab)", fontWeight: 400, fontSize: 18 }}>{c.name}</b>
            <div className="muted">{c.siret ?? "SIRET non renseigné"}</div>
            <div className="chips"><span className="chip blue">{c.drivers} chauffeur(s)</span><span className="chip">{c.vehicles} véhicule(s)</span><span className="chip">clé {c.keyPrefix}…</span></div>
          </div>
        ))}
      </div>
    </>
  );
}

/** Motifs de refus proposés (le serveur exige l'un d'eux ; « Autre » demande une précision). */
const REJECT_REASONS: [string, string][] = [
  ["BLURRY", "Photo floue ou illisible"], ["INCOMPLETE", "Document incomplet (recto ou verso manquant, bords coupés)"],
  ["EXPIRED", "Document expiré"], ["WRONG", "Ce n'est pas le document demandé"], ["NAME", "Le nom ne correspond pas au chauffeur"], ["OTHER", "Autre"],
];

/** Un document : voir le fichier, « Valider » (date de fin) ou « Refuser » avec motif ; le chauffeur et sa société sont prévenus. */
function DocRow({ x, act }: { x: any; act: (path: string, body?: unknown) => Promise<void> | void }) {
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("BLURRY");
  const [note, setNote] = useState("");
  const [end, setEnd] = useState("");
  return (
    <div className="doc" data-testid={`doc-${x.id}`}>
      <span className="cond">{docLabel(x.type)}{x.vehicle?.plate ? ` · ${x.vehicle.plate}` : ""}</span>
      <span className={`chip ${x.status === "APPROVED" ? "ok" : x.status === "REJECTED" ? "bad" : ""}`}>{DOC_STATUS[x.status] ?? x.status}</span>
      {x.uploadedBy === "COMPANY" && <span className="muted" style={{ fontSize: 12 }}>déposé par la société</span>}
      {x.expiresAt && <span className="muted" style={{ fontSize: 12 }}>fin {new Date(x.expiresAt).toLocaleDateString("fr-FR")}</span>}
      {x.file ? <button className="btn" onClick={() => adminBlobUrl(`/admin/documents/${x.id}/file`).then((u) => window.open(u, "_blank", "noopener")).catch((e) => alert(e.message))}>Voir {x.file.mime === "application/pdf" ? "le PDF" : "la photo"}</button>
        : <span className="muted" style={{ fontSize: 12 }}>sans fichier</span>}
      {x.status === "REJECTED" && x.rejectReason && <span className="muted" style={{ fontSize: 12 }}>motif : {x.rejectReason}</span>}
      {x.status === "PENDING" && !refusing && <>
        <label className="muted" style={{ fontSize: 12 }}>fin de validité <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} aria-label="Date de fin de validité" /></label>
        <button className="btn primary" onClick={() => act(`/admin/documents/${x.id}/review`, { status: "APPROVED", ...(end ? { expiresAt: end } : {}) })}>Valider</button>
        <button className="btn danger" onClick={() => setRefusing(true)}>Refuser…</button>
      </>}
      {x.status === "PENDING" && refusing && (
        <span className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Motif du refus">{REJECT_REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <input placeholder={reason === "OTHER" ? "Précisez le motif (obligatoire)" : "Précision (facultatif)"} value={note} onChange={(e) => setNote(e.target.value)} style={{ minWidth: 220 }} aria-label="Précision du motif" />
          <button className="btn danger" disabled={reason === "OTHER" && note.trim().length < 3} onClick={() => act(`/admin/documents/${x.id}/review`, { status: "REJECTED", reason, ...(note.trim() ? { note: note.trim() } : {}) })}>Refuser</button>
          <button className="btn" onClick={() => setRefusing(false)}>Annuler</button>
          <span className="muted" style={{ fontSize: 12 }}>Le chauffeur et sa société seront prévenus avec ce motif.</span>
        </span>
      )}
    </div>
  );
}

function Team() {
  const frozen = <FrozenModules />;
  const users = useLoad<any[]>("/admin/users", 15000);
  const [f, setF] = useState({ email: "", name: "", role: "DISPATCHER", password: "" });
  const [err, setErr] = useState("");
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  async function add(e: React.FormEvent) {
    e.preventDefault();
    try { await api("/admin/users", f); setErr(""); setF({ email: "", name: "", role: "DISPATCHER", password: "" }); users.reload(); }
    catch (e: any) { setErr(e.body?.errors?.password?.[0] ?? e.message); }
  }
  async function act(path: string, body: unknown = {}) {
    try { await api(path, body); setErr(""); } catch (e: any) { setErr(e.body?.errors?.password?.[0] ?? e.message); }
    users.reload();
  }
  return (
    <>
      <h1 className="title">Équipe</h1>
      {frozen}
      <form className="card yel" onSubmit={add}>
        <h3>Nouveau compte</h3>
        <div className="row">
          <input placeholder="Nom" value={f.name} onChange={set("name")} /><input type="email" placeholder="E-mail" value={f.email} onChange={set("email")} />
          <select value={f.role} onChange={set("role")}><option value="DISPATCHER">Régulateur</option><option value="FINANCE">Financier (comptabilité seulement)</option><option value="ADMIN">Administrateur</option></select>
          <input type="password" autoComplete="new-password" placeholder="Mot de passe (12 car. min.)" value={f.password} onChange={set("password")} style={{ minWidth: 240 }} />
          <button className="btn" disabled={!f.name || !f.email || !f.password}>Créer</button>
        </div>
        <p className="muted" style={{ margin: "8px 0 0" }}>Régulateur : courses, attribution, vol, alertes, lecture. Administrateur : tout, y compris partenaires, sociétés, validation des chauffeurs et comptes.</p>
        {err && <div className="err">{err}</div>}
      </form>
      <div className="grid">
        {users.data?.map((u) => (
          <div className="card" key={u.id}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b style={{ fontFamily: "var(--slab)", fontWeight: 400, fontSize: 18 }}>{u.name}</b>
              <span className={`chip ${u.active ? "ok" : "bad"}`}>{u.active ? (u.role === "ADMIN" ? "Admin" : u.role === "FINANCE" ? "Financier" : "Régulateur") : "Désactivé"}</span>
            </div>
            <div className="muted">{u.email}</div>
            <div className="muted">{u.lastLoginAt ? `Dernière connexion : ${dt(u.lastLoginAt)}` : "Jamais connecté"}</div>
            <div className="row" style={{ marginTop: 12 }}>
              {u.active ? <button className="btn danger" onClick={() => act(`/admin/users/${u.id}/deactivate`)}>Désactiver</button> : <button className="btn primary" onClick={() => act(`/admin/users/${u.id}/activate`)}>Réactiver</button>}
              <button className="btn" onClick={() => { const p = window.prompt(`Nouveau mot de passe pour ${u.email} (12 caractères minimum)`); if (p) act(`/admin/users/${u.id}/password`, { password: p }); }}>Réinitialiser</button>
            </div>
          </div>
        ))}
      </div>
      <PushConfigCard />
      <FlightAwareCard />
    </>
  );
}

function Account({ user }: { user: AdminSession | null }) {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try { await api("/auth/password", { current: cur, next }); setMsg({ ok: true, text: "Mot de passe changé : reconnectez-vous." }); setTimeout(() => { clearToken(); window.dispatchEvent(new Event("vtc-auth-expired")); }, 1200); }
    catch (e: any) { if (e.status !== 401) setMsg({ ok: false, text: e.body?.errors?.password?.[0] ?? e.message }); }
  }
  return (
    <>
      <h1 className="title">Mon compte</h1>
      <form className="card" onSubmit={submit} style={{ maxWidth: 480 }}>
        <p><b>{user?.name}</b><br /><span className="muted">{user?.email} · {user?.role === "ADMIN" ? "Administrateur" : user?.role === "FINANCE" ? "Financier" : "Régulateur"}</span></p>
        <div className="cond muted">Mot de passe actuel</div>
        <input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} style={{ width: "100%", margin: "6px 0 12px" }} />
        <div className="cond muted">Nouveau mot de passe (12 caractères minimum)</div>
        <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} style={{ width: "100%", margin: "6px 0" }} />
        {msg && <div className={msg.ok ? "" : "err"}>{msg.text}</div>}
        <button className="btn primary" disabled={!cur || !next}>Changer</button>
      </form>
    </>
  );
}

function Partners() {
  const services = useServices();
  /** HopCab Trip (Booking.com et toute autre plateforme de voyage) : voitures haut de gamme seulement ; s'applique aux prochains devis. */
  async function changeTrip(id: string, trip: boolean) {
    try { await api(`/admin/channels/partners/${id}/trip`, { trip }); } catch (e: any) { alert(e.message); }
    partners.reload();
  }
  const [contractFor, setContractFor] = useState<{ id: string; name: string } | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [newRange, setNewRange] = useState("");
  const [newTrip, setNewTrip] = useState(false);
  const [created, setCreated] = useState<any>(null);
  const [err, setErr] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [statementError, setStatementError] = useState("");
  const partners = useLoad<{ id: string; name: string; range?: string | null; active?: boolean; channel?: string; trip?: boolean }[]>("/admin/partners", 15000);
  async function remove(pt: { id: string; name: string }) {
    if (!confirm(`Supprimer « ${pt.name} » ?\n\nSans aucune course : il est effacé avec ses clés.\nAvec des courses : il est désactivé (ses clés ne marchent plus), l'historique et les relevés sont gardés, et vous pourrez le réactiver.`)) return;
    try {
      const r = await api<{ result: string; bookings?: number }>(`/admin/partners/${pt.id}`, undefined, "DELETE");
      setErr(""); alert(r.result === "DELETED" ? `« ${pt.name} » est supprimé.` : `« ${pt.name} » a ${r.bookings} course(s) : il est désactivé, son historique est gardé.`);
    } catch (e: any) { setErr(e.message); }
    void partners.reload();
  }
  async function reactivate(id: string) {
    try { await api(`/admin/partners/${id}/reactivate`, {}); setErr(""); } catch (e: any) { setErr(e.message); }
    void partners.reload();
  }
  async function changeRange(id: string, value: string) {
    try { await api(`/admin/partners/${id}/range`, { range: value || null }); setErr(""); } catch (e: any) { setErr(e.message); }
    void partners.reload();
  }
  const hooks = useLoad<any[]>("/admin/webhooks", 8000);
  async function create(e: React.FormEvent) {
    e.preventDefault();
    try { setCreated(await api("/admin/partners", { name, webhookUrl: url || undefined, range: newRange || null, trip: newTrip })); setErr(""); setName(""); setUrl(""); setNewRange(""); setNewTrip(false); void partners.reload(); }
    catch (e: any) { setErr(e.message); }
  }
  async function downloadStatement() {
    try {
      const url = await adminBlobUrl(`/admin/partners/${partnerId}/statement.csv`);
      const link = Object.assign(document.createElement("a"), { href: url, download: "releve-partenaire.csv" });
      link.click();
      URL.revokeObjectURL(url);
      setStatementError("");
    } catch (error) {
      setStatementError(error instanceof Error ? error.message : "Téléchargement impossible.");
    }
  }
  return (
    <>
      <h1 className="title">Partenaires</h1>
      <form className="card yel" onSubmit={create}>
        <h3>Nouveau partenaire</h3>
        <div className="row">
          <input placeholder="Nom (ex. une agence de voyage)" value={name} onChange={(e) => setName(e.target.value)} style={{ minWidth: 260 }} />
          <input placeholder="URL webhook (https://…)" value={url} onChange={(e) => setUrl(e.target.value)} style={{ minWidth: 300 }} />
          <select aria-label="Gamme HopCab" value={newRange} onChange={(e) => setNewRange(e.target.value)}>
            <option value="">Sans gamme (plateforme, agence…)</option>
            {RANGE_KEYS.map((k) => <option key={k} value={k}>{RANGES[k].label} ({RANGES[k].who})</option>)}
          </select>
          <label title="Booking.com, Transferz, Mozio, Talixo… : voitures haut de gamme seulement, « HopCab Trip » côté chauffeur"><input type="checkbox" checked={newTrip} onChange={(e) => setNewTrip(e.target.checked)} /> Plateforme de voyage (HopCab Trip)</label>
          <button className="btn" disabled={!name}>Créer</button>
        </div>
        {err && <div className="err">{err}</div>}
        {created && (
          <div style={{ marginTop: 14 }}>
            <b>À copier maintenant : ces secrets ne seront plus jamais affichés.</b>
            <p>Clé API (sandbox) : <code>{created.apiKey}</code></p>
            {created.webhookSecret && <p>Secret webhook : <code>{created.webhookSecret}</code></p>}
          </div>
        )}
      </form>
      <div className="card">
        <h3>Partenaires et gammes HopCab</h3>
        <p className="muted" style={{ fontSize: 13 }}>La gamme donne une couleur aux courses du partenaire dans le tableau, et permet de les filtrer. Elle ne change ni le prix ni la commission.</p>
        <table>
          <thead><tr><th>Partenaire</th><th>Gamme</th><th>Canal</th><th title="Plateformes de voyage (Booking.com, Transferz, Mozio, Talixo…) : voitures haut de gamme seulement (Berline, Business, Van, Prestige), « HopCab Trip » côté chauffeur">HopCab Trip</th><th>État</th><th></th></tr></thead>
          <tbody>{partners.data?.map((pt) => (
            <tr key={pt.id}>
              <td><span style={{ display: "inline-block", width: 12, height: 12, borderRadius: 3, marginRight: 8, background: rangeOf(pt.range)?.color ?? "transparent", border: "1px solid var(--line, #999)" }} />{pt.name}</td>
              <td><select aria-label={`Gamme de ${pt.name}`} value={pt.range ?? ""} onChange={(e) => changeRange(pt.id, e.target.value)}>
                <option value="">Sans gamme</option>
                {RANGE_KEYS.map((k) => <option key={k} value={k}>{RANGES[k].label}</option>)}
              </select></td>
              <td><ChannelSelect partner={pt} onChanged={partners.reload} />{(pt.channel ?? "B2B") === "B2B" && <> <button className="btn" onClick={() => setContractFor(pt)}>Contrat</button></>}</td>
              <td><label><input type="checkbox" aria-label={`HopCab Trip pour ${pt.name}`} checked={!!pt.trip} onChange={(e) => changeTrip(pt.id, e.target.checked)} /> Trip</label></td>
              <td>{pt.active === false ? <span className="chip bad">désactivé</span> : <span className="chip ok">actif</span>}</td>
              <td>{pt.active === false
                ? <button className="btn" onClick={() => reactivate(pt.id)}>Réactiver</button>
                : <button className="btn danger" onClick={() => remove(pt)}>Supprimer</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {contractFor && <ContractEditor partner={contractFor} onClose={() => setContractFor(null)} />}
      <p className="muted" style={{ fontSize: 13 }}>Contribution par canal et secours externes : onglet Comptabilité.</p>
      <div className="card">
        <h3>Relevé partenaire des 30 derniers jours</h3>
        <div className="row">
          <select aria-label="Partenaire du relevé" value={partnerId} onChange={(event) => setPartnerId(event.target.value)}>
            <option value="">Choisir un partenaire</option>
            {partners.data?.map((partner) => <option key={partner.id} value={partner.id}>{partner.name}</option>)}
          </select>
          <button className="btn" disabled={!partnerId} onClick={downloadStatement}>Télécharger le CSV</button>
        </div>
        {(statementError || partners.error) && <div className="err">{statementError || partners.error}</div>}
      </div>
      <div className="card">
        <h3>Courrier sortant (webhooks)</h3>
        <table>
          <thead><tr><th>Date</th><th>Événement</th><th>Statut</th><th>Essais</th><th>Erreur</th></tr></thead>
          <tbody>
            {hooks.data?.map((h) => (
              <tr key={h.id}>
                <td>{dt(h.createdAt)}</td><td>{h.eventType}</td>
                <td><span className={`chip ${h.status === "DELIVERED" ? "ok" : h.status === "FAILED" ? "bad" : ""}`}>{h.status}</span></td>
                <td>{h.attempts}</td><td className="muted">{h.lastError ?? ""}</td>
              </tr>
            ))}
            {!hooks.data?.length && <tr><td colSpan={5} className="muted">Aucun envoi.</td></tr>}
          </tbody>
        </table>
      </div>
      {services.B2C && <HostedPages />}
      <Reliability />
      {services.CARBON && <Carbon />}
    </>
  );
}

const UNPAID_LABEL: Record<string, string> = { DECLINED: "Carte refusée", REFUSED: "Le client refuse de payer", TERMINAL: "Terminal en panne ou sans réseau", OTHER: "Autre problème" };

/** Courses payées à bord que le chauffeur n'a pas pu encaisser : la tour décide de la suite puis marque l'impayé comme traité. */
function UnpaidOnBoard({ alerts, reload }: { alerts: any[]; reload: () => void }) {
  async function resolve(rideId: string) {
    const resolution = window.prompt("Comment l'impayé est-il traité ? (ex. client relancé, facturé au donneur d'ordre, geste commercial)");
    if (!resolution) return;
    try { await api(`/admin/rides/${rideId}/payment-resolve`, { resolution }); } catch (e: any) { alert(e.message); }
    reload();
  }
  return (
    <div className="card" style={{ marginTop: 16, borderColor: alerts.length ? "#ee2a14" : undefined }}>
      <h3>Paiements à bord non encaissés</h3>
      {alerts.length ? (
        <table>
          <thead><tr><th>Course</th><th>Date</th><th>Donneur d'ordre</th><th>Chauffeur</th><th>Montant</th><th>Motif</th><th></th></tr></thead>
          <tbody>{alerts.map((a) => (
            <tr key={a.rideId}>
              <td>R-{a.ref}</td><td>{dt(a.pickupAt)}</td><td>{a.partner ?? "—"}</td><td>{a.driver ?? "—"}</td><td>{eur(a.amountCents)}</td>
              <td><span className="chip bad">{UNPAID_LABEL[a.issue] ?? a.issue}</span>{a.note ? <div className="muted" style={{ fontSize: 13 }}>{a.note}</div> : null}</td>
              <td><button className="btn" onClick={() => resolve(a.rideId)}>Marquer traité</button></td>
            </tr>
          ))}</tbody>
        </table>
      ) : <p className="muted">Aucun impayé. Le chauffeur confirme l'encaissement à la fin de chaque course payée à bord.</p>}
    </div>
  );
}

const RESCUE_LABEL: Record<string, string> = { OPEN: "En attente", ACCEPTED: "Reprise", DECLINED: "Refusé", EXPIRED: "Expiré", CANCELLED: "Annulé" };

function AlertsTab() {
  const alerts = useLoad<any[]>("/admin/alerts");
  const rescues = useLoad<any[]>("/admin/rescues", 8000);
  const pens = useLoad<any[]>("/admin/penalties", 15000);
  const inc = useLoad<any[]>("/admin/incidents", 6000);
  async function incAct(id: string, act: "ack" | "close") {
    let body: any = {};
    if (act === "close") { const r = window.prompt("Résolution (visible par le chauffeur) : ex. dépanneuse envoyée, client rappelé"); if (!r) return; body = { resolution: r }; }
    try { await api(`/admin/incidents/${id}/${act}`, body); } catch (e: any) { alert(e.message); }
    inc.reload();
  }
  const ids = useLoad<any[]>("/admin/identity-checks", 15000);
  async function reviewId(id: string, approve: boolean) {
    let reason: string | undefined;
    if (!approve) { reason = window.prompt("Motif du refus (visible par le chauffeur) : ex. photo floue, visage différent de la référence") ?? undefined; if (!reason) return; }
    try { await api(`/admin/identity-checks/${id}/review`, { decision: approve ? "APPROVE" : "REJECT", reason }); } catch (e: any) { alert(e.message); }
    ids.reload();
  }
  async function waive(id: string) {
    const reason = window.prompt("Motif de la dérogation (accident, urgence médicale, justificatif reçu…)");
    if (!reason) return;
    try { await api(`/admin/penalties/${id}/waive`, { reason }); } catch (e: any) { alert(e.message); }
    pens.reload();
  }
  return (
    <>
      <h1 className="title">Alertes</h1>
      <div className="card" style={{ borderColor: inc.data?.some((x) => x.urgent && x.status === "OPEN") ? "#ee2a14" : undefined }}>
        <h3>Incidents signalés par les chauffeurs</h3>
        <p className="muted" style={{ fontSize: 13 }}>Les urgences d'abord. L'équipe n'est pas un service d'urgence : en cas de danger immédiat, le chauffeur est renvoyé vers le 112.</p>
        {inc.error && <div className="err">{inc.error}</div>}
        {inc.data?.length ? (
          <table>
            <thead><tr><th>Heure</th><th>Chauffeur</th><th>Type</th><th>Mission</th><th>Détail</th><th>État</th><th></th></tr></thead>
            <tbody>{inc.data.map((x) => (
              <tr key={x.id}>
                <td>{dt(x.createdAt)}</td>
                <td>{x.driver}<br /><a href={`tel:${x.phone}`}>{x.phone}</a>{x.map && <> · <a href={x.map} target="_blank" rel="noreferrer">carte</a></>}</td>
                <td><span className={`chip ${x.urgent ? "bad" : ""}`}>{x.urgent ? "URGENT · " : ""}{x.label}</span></td>
                <td>{x.ref ? `R-${x.ref}` : "—"}</td><td>{x.message ?? "—"}</td>
                <td><span className={`chip ${x.status === "CLOSED" ? "ok" : x.status === "OPEN" ? "bad" : ""}`}>{x.status === "OPEN" ? "À traiter" : x.status === "ACKNOWLEDGED" ? "Pris en charge" : `Clos${x.resolution ? ` : ${x.resolution}` : ""}`}</span></td>
                <td>{x.status === "OPEN" && <button className="btn primary" onClick={() => incAct(x.id, "ack")}>Prendre en charge</button>}{" "}{x.status !== "CLOSED" && <button className="btn" onClick={() => incAct(x.id, "close")}>Clore</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="muted">Aucun incident.</p>}
      </div>
      <UnpaidOnBoard alerts={alerts.data?.filter((a) => a.reason === "UNPAID_ON_BOARD") ?? []} reload={alerts.reload} />
      <DeficitAlerts alerts={alerts.data?.filter((a) => a.reason === "DEFICIT") ?? []} reload={alerts.reload} />
      <div className="card" style={{ marginTop: 16 }}>
        <h3>Missions à surveiller : sans chauffeur, non vues par le chauffeur, chauffeur pas en route, vols annulés</h3>
        {alerts.error && <div className="err">{alerts.error}</div>}
        {alerts.data?.some((a) => a.reason !== "UNPAID_ON_BOARD" && a.reason !== "DEFICIT") ? (
          <table>
            <thead><tr><th>Motif</th><th>Prise en charge</th><th>Départ</th><th>Partenaire</th></tr></thead>
            <tbody>{alerts.data.filter((a) => a.reason !== "UNPAID_ON_BOARD" && a.reason !== "DEFICIT").map((a) => <tr key={`${a.reason}-${a.rideId}`}><td><span className="chip bad">{a.reason === "FLIGHT_CANCELLED" ? `Vol ${a.flight ?? ""} annulé` : a.reason === "AT_RISK" ? "À risque : sans chauffeur, prise en charge proche" : a.reason === "NO_ACK" ? "Mission pas encore vue par le chauffeur" : a.reason === "NOT_EN_ROUTE" ? "Chauffeur pas encore en route" : "Sans chauffeur"}</span>{a.driver && <div style={{ fontSize: 13, marginTop: 4 }}>{a.driver}{a.phone && <> · <a href={`tel:${a.phone}`}>{a.phone}</a></>}</div>}{a.heldBy && <div style={{ fontSize: 13, marginTop: 4 }}>Prise par la société <b>{a.heldBy}</b>, chauffeur pas encore désigné{" "}<button className="btn" onClick={async () => { const reason = window.prompt(`Lever la réservation de ${a.heldBy} ? La course repartira vers tous les chauffeurs. Motif (obligatoire) :`); if (!reason) return; try { await api(`/admin/rides/${a.rideId}/release-hold`, { reason }); alerts.reload(); } catch (e: any) { alert(e.message); } }}>Lever la réservation</button></div>}</td><td>{dt(a.pickupAt)}</td><td>{a.pickup}</td><td>{a.partner}</td></tr>)}</tbody>
          </table>
        ) : <p className="muted">Aucune alerte. Vous pouvez attribuer à la main depuis le tableau.</p>}
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h3>Appels à l'aide des chauffeurs (sauveteurs)</h3>
        {rescues.error && <div className="err">{rescues.error}</div>}
        {rescues.data?.length ? (
          <table>
            <thead><tr><th>Mission</th><th>Prise en charge</th><th>Demandeur</th><th>Motif</th><th>Sauveteur</th><th>État</th></tr></thead>
            <tbody>{rescues.data.map((r) => (
              <tr key={r.id}>
                <td>R-{r.ref}</td><td>{dt(r.pickupAt)}</td><td>{r.requester}</td><td>{r.reason}</td><td>{r.rescuer ?? (r.direct ? "ciblé" : "tous")}</td>
                <td><span className={`chip ${r.status === "ACCEPTED" ? "ok" : r.needsAttention ? "bad" : ""}`}>{r.needsAttention ? "À traiter : sans repreneur" : RESCUE_LABEL[r.status]}</span></td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="muted">Aucun appel à l'aide.</p>}
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h3>Vérifications d'identité (selfies)</h3>
        <p className="muted" style={{ fontSize: 13 }}>Première photo : à comparer avec la pièce d'identité. Selfies de prise de service : à signaler si le visage diffère de la référence (le compte est alors suspendu). Conservation : 30 jours.</p>
        {ids.error && <div className="err">{ids.error}</div>}
        {ids.data?.length ? (
          <table>
            <thead><tr><th>Date</th><th>Chauffeur</th><th>Type</th><th>Selfie</th><th>Référence</th><th>État</th><th></th></tr></thead>
            <tbody>{ids.data.map((x) => (
              <tr key={x.id}>
                <td>{dt(x.createdAt)}</td><td>{x.driver}</td><td>{x.kind === "REFERENCE" ? "Référence" : x.kind === "SPOT" ? "Vérification aléatoire" : "Prise de service"}</td>
                <td>{x.image ? <img src={x.image} alt="Selfie" style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 10, border: "2px solid #14172b" }} /> : "—"}</td>
                <td>{x.reference ? <img src={x.reference} alt="Référence" style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 10, border: "2px solid #14172b" }} /> : "—"}</td>
                <td><span className={`chip ${x.status === "VALID" ? "ok" : x.status === "REJECTED" || x.status === "MISSED" ? "bad" : ""}`}>{x.status === "PENDING" ? "À valider" : x.status === "VALID" ? "Valide" : x.status === "REQUESTED" ? `Demandé (avant ${dt(x.dueAt)})` : x.status === "MISSED" ? `Sans réponse${x.missedLast30Days > 1 ? ` · ${x.missedLast30Days} en 30 j` : ""}` : `Refusé${x.reason ? ` (${x.reason})` : ""}`}</span></td>
                <td>
                  {x.status === "PENDING" && <button className="btn primary" onClick={() => reviewId(x.id, true)}>Valider</button>}{" "}
                  {(x.status === "PENDING" || (x.status === "VALID" && x.kind !== "REFERENCE")) && <button className="btn danger" onClick={() => reviewId(x.id, false)}>{x.status === "VALID" ? "Signaler" : "Refuser"}</button>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="muted">Aucun selfie.</p>}
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h3>Pénalités chauffeurs (mission rendue ou sauveteur)</h3>
        {pens.error && <div className="err">{pens.error}</div>}
        {pens.data?.length ? (
          <table>
            <thead><tr><th>Date</th><th>Chauffeur</th><th>Mission</th><th>Motif</th><th>Délai</th><th>Montant</th><th>Sanction</th><th></th></tr></thead>
            <tbody>{pens.data.map((p) => (
              <tr key={p.id}>
                <td>{dt(p.createdAt)}</td><td>{p.driver}</td><td>R-{p.ref}</td><td>{p.kind === "RESCUE" ? "Sauveteur" : p.kind === "ABANDONED" ? "Abandonnée (secours)" : "Rendue"}</td>
                <td>{p.minutesBefore >= 120 ? `${Math.round(p.minutesBefore / 60)} h` : `${p.minutesBefore} min`}</td>
                <td>{p.waived ? <span className="muted">annulée ({p.waiveReason})</span> : (p.amountCents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}</td>
                <td>{p.sanction ? <span className="chip bad">{p.sanction}</span> : "—"}</td>
                <td>{!p.waived && <button className="btn" onClick={() => waive(p.id)}>Annuler</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="muted">Aucune pénalité.</p>}
      </div>
    </>
  );
}

export default function Home() {
  const services = useServices();
  const [ready, setReady] = useState(false);
  // La tour de contrôle s'ouvre en Classique ; Menthe conserve exactement la même structure.
  const [theme, changeTheme] = useSiteTheme("classique");
  const [authed, setAuthed] = useState(false);
  const [user, setUserState] = useState<AdminSession | null>(null);
  const [tab, setTab] = useState<Tab>("rides");
  const alerts = useLoad<any[]>("/admin/alerts", 8000);
  const rescues = useLoad<any[]>("/admin/rescues?open=1", 8000);
  const pendingIds = useLoad<any[]>("/admin/identity-checks?status=PENDING", 8000);
  const openInc = useLoad<any[]>("/admin/incidents?status=OPEN", 6000);
  const urgentIncidents = (openInc.data ?? [])
    .filter((incident) => incident.urgent)
    .map((incident) => ({ reason: "URGENT_INCIDENT", rideId: incident.id }));
  const alarm = useAlarm([...(alerts.data ?? []), ...urgentIncidents], authed);
  const sync = () => { setAuthed(Boolean(getToken())); setUserState(getUser()); };
  useEffect(() => {
    sync(); setReady(true);
    const expired = () => sync();
    window.addEventListener("vtc-auth-expired", expired);
    return () => window.removeEventListener("vtc-auth-expired", expired);
  }, []);
  if (!ready) return null;
  if (!authed) {
    return <div className="regulator regulator-signed-out" {...themeAttrs(theme)}><Login onOk={sync} theme={theme} onTheme={changeTheme} /></div>;
  }
  const isAdmin = user?.role === "ADMIN";
  // Financier : la comptabilité seulement (le serveur refuse tout le reste de toute façon).
  const isFinance = user?.role === "FINANCE";
  // Le financier arrive directement sur la comptabilité (les autres onglets lui sont refusés par le serveur).
  const view: Tab = isFinance && tab !== "payments" && tab !== "account" ? "payments" : tab;
  const primaryTabs: [Tab, string][] = isFinance ? [["payments", "Comptabilité"]] : [
    ["rides", "Tableau"],
    ["live", "Carte"],
    ["alerts", "Alertes"],
    ["drivers", "Chauffeurs"],
    ["imports", "Import"],
    ["perf", "Performance"],
  ];
  const secondaryTabs: [Tab, string][] = isFinance ? [] : [
    ["lost", "Objets oubliés"],
    ...(isAdmin ? ([
      ["recruitment", "Recrutement"],
      ["meeting", "Points de RDV"],
      ["companies", "Sociétés"],
      ["partners", "Partenaires"],
      ["payments", "Comptabilité"],
      ...(services.CRM ? [["crm", "CRM"]] : []),
      ["support", "SAV"],
      ["team", "Équipe"],
    ] as [Tab, string][]) : []),
  ];
  const secondaryValue = secondaryTabs.some(([key]) => key === view) ? view : "";
  const nAlerts = (alerts.data?.length ?? 0) + (rescues.data?.length ?? 0) + (pendingIds.data?.length ?? 0) + (openInc.data?.length ?? 0);
  return (
    <div className="regulator" {...themeAttrs(theme)}>
      <header>
        <div className="brand">HopCab<small>tour de contrôle</small></div>
        <nav aria-label="Navigation principale">
          {primaryTabs.map(([k, l]) => (
            <button key={k} className={view === k ? "on" : ""} aria-current={view === k ? "page" : undefined} onClick={() => setTab(k)}>
              {l}{k === "alerts" && nAlerts > 0 && <span className="dot">{nAlerts}</span>}
            </button>
          ))}
          {secondaryTabs.length > 0 && (
            <select
              aria-label="Autres espaces"
              className={secondaryValue ? "on" : ""}
              value={secondaryValue}
              onChange={(event) => {
                if (event.target.value) setTab(event.target.value as Tab);
              }}
            >
              <option value="">Plus</option>
              {secondaryTabs.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          )}
        </nav>
        <span className="header-alarm"><AlarmButton alarm={alarm} /></span>
        <details className={`header-account ${view === "account" ? "active" : ""}`}>
          <summary aria-label="Ouvrir le menu du compte">{user?.name ?? "Compte"}</summary>
          <div className="header-account-menu">
            <ThemePicker theme={theme} onTheme={changeTheme} />
            <button className="btn" onClick={() => setTab("account")}>Mon compte</button>
            <button className="btn" onClick={() => { clearToken(); sync(); }}>Se déconnecter</button>
          </div>
        </details>
      </header>
      <main>
        {view === "rides" && <Board />}
        {view === "alerts" && <AlertsTab />}
        {view === "perf" && <AdminPerformance />}
        {view === "drivers" && <Drivers isAdmin={isAdmin}/>}
        {view === "lost" && <LostItems />}
        {view === "imports" && <RideImports />}
        {view === "live" && <LiveMap />}
        {isAdmin && view === "recruitment" && <Recruitment />}
        {isAdmin && view === "meeting" && <MeetingPoints />}
        {isAdmin && view === "companies" && <Companies />}
        {isAdmin && view === "partners" && <Partners />}
        {(isAdmin || isFinance) && view === "payments" && <Payments />}
        {isAdmin && view === "crm" && services.CRM && <Crm />}
        {isAdmin && view === "support" && <Support />}
        {isAdmin && view === "team" && <Team />}
        {view === "account" && <Account user={user} />}
      </main>
    </div>
  );
}
