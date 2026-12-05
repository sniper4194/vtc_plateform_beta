"use client";
import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { capi, clearCompanyKey, companyBlobUrl, downloadCompanyFile, dt, eur, getCompanyKey, setCompanyKey } from "../../lib/api";
import { PerformanceView } from "../perf";
import "../regulator-theme.css";
import { ThemePicker, themeAttrs, useSiteTheme } from "../theme";
import { useServices } from "../services";
import { docLabel } from "../../lib/documents";
import { Fleet } from "./fleet";

type Tab = "perf" | "fleet" | "drivers" | "vehicles" | "rides" | "pool" | "payments";

function useLoad<T>(path: string, every = 8000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(async () => { try { setData(await capi<T>(path)); setError(""); } catch (e: any) { setError(e.message); } }, [path]);
  useEffect(() => { reload(); const t = setInterval(reload, every); return () => clearInterval(t); }, [reload, every]);
  return { data, error, reload };
}

function Login({ onOk, picker }: { onOk: () => void; picker: ReactNode }) {
  const [key, setKey] = useState("");
  const [err, setErr] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setCompanyKey(key.trim());
    try { await capi("/company/me"); onOk(); } catch (e: any) { clearCompanyKey(); setErr(e.status === 401 ? "Clé invalide" : e.message); }
  }
  return (
    <main className="regulator-login">
      <div className="brand">HopCab<small>espace société</small></div>
      <form className="card" onSubmit={submit}>
        <div className="cond muted">Clé d'accès de votre société</div>
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="cmp_…" style={{ width: "100%", margin: "8px 0" }} autoFocus />
        {err && <div className="err">{err}</div>}
        <button className="btn primary" disabled={!key}>Entrer</button>
      </form>
      {picker}
    </main>
  );
}

const DOC_STATE: Record<string, [string, string]> = { PENDING: ["en vérification", ""], APPROVED: ["validé", "ok"], REJECTED: ["refusé : à renvoyer", "bad"], EXPIRED: ["expiré : à renvoyer", "bad"] };
const VEHICLE_DOCS = new Set(["REGISTRATION_CERT", "TECHNICAL_INSPECTION", "INSURANCE"]);

/** Fichier choisi (photo ou PDF) lu en base64 pour l'envoi. */
const readFile = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).replace(/^data:[^;]+;base64,/, ""));
  r.onerror = () => reject(new Error("Fichier illisible"));
  r.readAsDataURL(f);
});

/**
 * Documents d'un chauffeur de la société (choix de l'utilisateur : la société peut les déposer pour lui).
 * Photo (appareil du téléphone ou de l'ordinateur) ou fichier (image, PDF). La plateforme valide ou refuse avec un motif.
 */
function DriverDocs({ driverId, onChange }: { driverId: string; onChange: () => void }) {
  const q = useLoad<any>(`/company/drivers/${driverId}/documents`, 30000);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const d = q.data;
  if (!d) return q.error ? <div className="err">{q.error}</div> : <p className="muted">…</p>;
  const types: string[] = [...d.required, ...["REGISTRATION_CERT", "TECHNICAL_INSPECTION", "KBIS", "AIRPORT_BADGE"].filter((t: string) => !d.required.includes(t))];
  const vid = vehicleId || d.vehicles[0]?.id || "";
  async function send(type: string, file: File | undefined) {
    if (!file) return;
    if (file.size > d.maxKb * 1024) { setErr(`Fichier trop lourd (${Math.round(file.size / 1024)} Ko, ${d.maxKb} Ko au plus) : prenez plutôt une photo`); return; }
    setBusy(type); setErr("");
    try { await capi(`/company/drivers/${driverId}/documents`, { type, content: await readFile(file), fileName: file.name, ...(VEHICLE_DOCS.has(type) && vid ? { vehicleId: vid } : {}) }); await q.reload(); onChange(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(null); }
  }
  return (
    <div style={{ marginTop: 10 }} data-testid={`docs-${driverId}`}>
      {d.vehicles.length > 1 && (
        <label className="muted" style={{ fontSize: 13 }}>Voiture concernée (carte grise, contrôle technique, assurance) :{" "}
          <select value={vid} onChange={(e) => setVehicleId(e.target.value)}>{d.vehicles.map((v: any) => <option key={v.id} value={v.id}>{v.plate} · {v.make} {v.model}</option>)}</select>
        </label>
      )}
      {err && <div className="err">{err}</div>}
      {types.map((t) => {
        const x = d.documents.find((y: any) => y.type === t);
        const st = x ? DOC_STATE[x.status] : null;
        const canSend = !x || x.status !== "PENDING";
        return (
          <div key={t} className="doc" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: "6px 0", borderTop: "1px dashed currentColor" }}>
            <span className="cond" style={{ minWidth: 180 }}>{docLabel(t)}{d.required.includes(t) ? "" : " (facultatif)"}</span>
            {st ? <span className={`chip ${st[1]}`}>{st[0]}</span> : d.required.includes(t) ? <span className="chip bad">à envoyer</span> : null}
            {x?.file && <button className="btn" onClick={() => companyBlobUrl(`/company/documents/${x.id}/file`).then((u) => window.open(u, "_blank", "noopener")).catch((e) => setErr(e.message))}>Voir</button>}
            {x?.status === "REJECTED" && x.rejectReason && <span className="err" style={{ fontSize: 13 }}>Motif : {x.rejectReason}</span>}
            {canSend && <>
              {/* Vrais boutons (style de l'espace) qui ouvrent un sélecteur caché : appareil photo, ou fichier image / PDF. */}
              <button type="button" className="btn" disabled={!!busy} onClick={() => (document.getElementById(`photo-${driverId}-${t}`) as HTMLInputElement | null)?.click()}>📷 Photo</button>
              <input id={`photo-${driverId}-${t}`} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void send(t, e.target.files?.[0]); e.target.value = ""; }} />
              <button type="button" className="btn" disabled={!!busy} onClick={() => (document.getElementById(`file-${driverId}-${t}`) as HTMLInputElement | null)?.click()}>📄 Fichier</button>
              <input id={`file-${driverId}-${t}`} type="file" accept="image/jpeg,image/png,application/pdf" hidden onChange={(e) => { void send(t, e.target.files?.[0]); e.target.value = ""; }} />
            </>}
            {busy === t && <span className="muted">envoi…</span>}
          </div>
        );
      })}
    </div>
  );
}

function Drivers() {
  const drivers = useLoad<any[]>("/company/drivers");
  const [f, setF] = useState({ firstName: "", lastName: "", phone: "", email: "", plate: "", make: "", model: "", category: "" });
  const [msg, setMsg] = useState("");
  const [docsOf, setDocsOf] = useState<string | null>(null);
  async function act(path: string) {
    try { await capi(path, {}); setMsg(""); } catch (e: any) { setMsg(e.body?.missing ? `${e.message} : ${e.body.missing.map(docLabel).join(", ")}` : e.message); }
    drivers.reload();
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    const { plate, make, model, category, ...p } = f;
    try { await capi("/company/drivers", { ...p, vehicle: plate ? { plate, make, model, category: category || undefined } : undefined }); setMsg(""); setF({ ...f, firstName: "", lastName: "", phone: "", email: "", plate: "" }); drivers.reload(); }
    catch (e: any) { setMsg(e.message); }
  }
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <h1 className="title">Chauffeurs</h1>
      <form className="card yel" onSubmit={add}>
        <h3>Ajouter un chauffeur</h3>
        <div className="row">
          <input placeholder="Prénom" value={f.firstName} onChange={set("firstName")} /><input placeholder="Nom" value={f.lastName} onChange={set("lastName")} />
          <input placeholder="Téléphone" value={f.phone} onChange={set("phone")} /><input placeholder="E-mail" value={f.email} onChange={set("email")} />
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <input placeholder="Plaque (optionnel)" value={f.plate} onChange={set("plate")} /><input placeholder="Marque" value={f.make} onChange={set("make")} /><input placeholder="Modèle" value={f.model} onChange={set("model")} />
          <select value={f.category} onChange={set("category")} aria-label="Classe"><option value="">Classe automatique</option><option>BERLINE</option><option>BUSINESS</option><option>VAN</option><option>GREEN</option><option>PRESTIGE</option></select>
          <button className="btn" disabled={!f.firstName || !f.phone || !f.email}>Ajouter</button>
        </div>
        <p className="muted" style={{ margin: "8px 0 0" }}>Le chauffeur dépose ses documents depuis l'application, ou vous les déposez ici (bouton « Documents ») ; la plateforme les valide ou les refuse avec un motif.</p>
      </form>
      {(drivers.error || msg) && <div className="card redbg">{drivers.error || msg}</div>}
      <div className="grid">
        {drivers.data?.map((d) => (
          <div className="card" key={d.id}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b style={{ fontFamily: "var(--slab)", fontWeight: 400, fontSize: 18 }}>{d.firstName} {d.lastName}</b>
              <span className={`chip ${d.status === "ACTIVE" ? "ok" : d.status === "SUSPENDED" ? "bad" : ""}`}>{d.status}</span>
            </div>
            <div className="muted">{d.phone}</div>
            <div className="chips">{d.vehicles.map((v: any) => <span className="chip blue" key={v.id}>{v.plate}</span>)}</div>
            {d.missingDocuments.length > 0 && <p className="err" style={{ margin: "10px 0 0" }}>Documents manquants : {d.missingDocuments.map(docLabel).join(", ")}</p>}
            {(() => {
              // Dernier envoi de chaque type : refusé = à renvoyer, avec le motif de la plateforme.
              const seen = new Set<string>();
              const refused = d.documents.filter((x: any) => (seen.has(x.type) ? false : (seen.add(x.type), true)) && x.status === "REJECTED");
              return refused.length > 0 && <p className="err" style={{ margin: "6px 0 0" }}>Refusé : {refused.map((x: any) => `${docLabel(x.type)} (${x.rejectReason ?? "motif non précisé"})`).join(" · ")}</p>;
            })()}
            <div style={{ marginTop: 12 }}>
              {d.status === "ACTIVE" && <button className="btn danger" onClick={() => act(`/company/drivers/${d.id}/suspend`)}>Suspendre</button>}
              {d.status === "SUSPENDED" && <button className="btn primary" onClick={() => act(`/company/drivers/${d.id}/resume`)}>Réactiver</button>}
              <button className="btn" style={{ marginLeft: 8 }} onClick={() => setDocsOf(docsOf === d.id ? null : d.id)}>{docsOf === d.id ? "Fermer les documents" : "Documents"}</button>
            </div>
            {docsOf === d.id && <DriverDocs driverId={d.id} onChange={() => drivers.reload()} />}
          </div>
        ))}
      </div>
      {!drivers.data?.length && <div className="card">Aucun chauffeur pour l'instant.</div>}
    </>
  );
}

/** Aperçu du classement pendant la saisie (aucune écriture) : classe proposée, forfait CDG de la classe, ou motif du doute. */
function useClassPreview(f: { make: string; model: string; seats: string; fuel: string; firstRegistrationAt: string; category: string }) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!f.make.trim() || !f.model.trim()) { setText(""); return; }
    const id = setTimeout(() => {
      capi<any>("/company/vehicle-class/preview", { make: f.make, model: f.model, seats: Number(f.seats) || 4, fuel: f.fuel || null, firstRegistrationAt: f.firstRegistrationAt || null, category: f.category || null })
        .then((r) => setText(r.status === "AUTO"
          ? `Classe proposée : ${r.category}${r.label ? ` (gamme ${r.code} ${r.label})` : ""}${r.cdgPriceEuros ? ` · forfait CDG ↔ Paris ${r.cdgPriceEuros} €` : ""}.`
          : `À classer par HopCab : ${r.reasons.join(" ; ")}. Le véhicule ne recevra pas de course avant la décision.`))
        .catch(() => setText(""));
    }, 400);
    return () => clearTimeout(id);
  }, [f.make, f.model, f.seats, f.fuel, f.firstRegistrationAt, f.category]);
  return text;
}

function Vehicles() {
  const vehicles = useLoad<any[]>("/company/vehicles");
  const drivers = useLoad<any[]>("/company/drivers", 30000);
  const [f, setF] = useState({ plate: "", make: "", model: "", category: "", seats: "4", fuel: "", firstRegistrationAt: "", driverId: "" });
  const preview = useClassPreview(f);
  const [err, setErr] = useState("");
  async function add(e: React.FormEvent) {
    e.preventDefault();
    try { await capi("/company/vehicles", { ...f, seats: Number(f.seats), category: f.category || undefined, fuel: f.fuel || undefined, firstRegistrationAt: f.firstRegistrationAt || undefined, driverId: f.driverId || undefined }); setErr(""); setF({ ...f, plate: "" }); vehicles.reload(); }
    catch (e: any) { setErr(e.message); }
  }
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <h1 className="title">Véhicules</h1>
      <form className="card yel" onSubmit={add}>
        <h3>Ajouter un véhicule</h3>
        <div className="row">
          <input placeholder="Plaque" value={f.plate} onChange={set("plate")} /><input placeholder="Marque" value={f.make} onChange={set("make")} /><input placeholder="Modèle" value={f.model} onChange={set("model")} />
          <select value={f.category} onChange={set("category")} aria-label="Classe"><option value="">Classe automatique</option><option>BERLINE</option><option>BUSINESS</option><option>VAN</option><option>GREEN</option><option>PRESTIGE</option></select>
          <select value={f.fuel} onChange={set("fuel")} aria-label="Motorisation"><option value="">Motorisation</option><option value="THERMAL">Thermique</option><option value="HYBRID">Hybride</option><option value="ELECTRIC">Électrique</option></select>
          <input type="date" value={f.firstRegistrationAt} onChange={set("firstRegistrationAt")} aria-label="Première mise en circulation" title="Première mise en circulation (champ B de la carte grise)" />
          <input type="number" min={1} max={9} value={f.seats} onChange={set("seats")} style={{ width: 80 }} aria-label="Places" />
          <select value={f.driverId} onChange={set("driverId")}><option value="">Sans chauffeur</option>{drivers.data?.map((d) => <option key={d.id} value={d.id}>{d.firstName} {d.lastName}</option>)}</select>
          <button className="btn" disabled={!f.plate || !f.make || !f.model}>Ajouter</button>
        </div>
        {preview && <p className="muted" style={{ margin: "8px 0 0" }} data-testid="class-preview">{preview}</p>}
        {err && <div className="err">{err}</div>}
      </form>
      <div className="grid">
        {vehicles.data?.map((v) => (
          <div className="card" key={v.id}>
            <b style={{ fontFamily: "var(--slab)", fontWeight: 400, fontSize: 18 }}>{v.plate}</b>
            <div>{v.make} {v.model}</div>
            <div className="chips">{v.classStatus !== "REVIEW" && <span className="chip blue">{v.category}</span>}{v.classStatus === "REVIEW" ? <span className="chip yel" title={(v.classReasons ?? []).join(" · ")}>à classer par HopCab</span> : v.classStatus === "AUTO" ? <span className="chip">classe auto{v.classCode ? ` · ${v.classCode}` : ""}</span> : null}<span className="chip">{v.seats} places</span><span className="chip">{v.driver ? `${v.driver.firstName} ${v.driver.lastName}` : "non affecté"}</span></div>
          </div>
        ))}
      </div>
    </>
  );
}

function Pool() {
  const b = useLoad<any>("/company/pool", 15000);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const d = b.data;
  async function run(fn: () => Promise<any>, ok: string) { try { await fn(); setMsg(ok); } catch (e: any) { setMsg(e.message); } b.reload(); }
  if (!d) return <div className="card muted">{b.error || "Chargement…"}</div>;
  return (
    <>
      <h1 className="title">Mise en commun</h1>
      <div className="card">
        <p style={{ marginTop: 0 }}>
          Confiez une mission que vous ne pouvez pas assurer à une autre société partenaire, ou prenez celles des autres. C'est réciproque : il faut être inscrit pour confier comme pour recevoir.
          Possible jusqu'à {d.minHours} h avant la prise en charge. Part du net reversée à la société d'origine : <b>{d.sharePercent} %</b>, annoncée avant d'accepter. Aucune pénalité.
        </p>
        <button className={`btn ${d.optIn ? "" : "primary"}`} onClick={() => run(() => capi("/company/pool/opt-in", { enabled: !d.optIn }), d.optIn ? "Vous ne participez plus à la mise en commun" : "Inscription enregistrée")}>
          {d.optIn ? "Ne plus participer" : "Participer à la mise en commun"}
        </button>
        {msg && <p className="muted">{msg}</p>}
      </div>
      {d.optIn && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Missions proposées par d'autres sociétés</h3>
          {!d.available.length && <p className="muted">Aucune pour le moment.</p>}
          {d.available.map((p: any) => (
            <div key={p.id} className="row" style={{ borderTop: "2px solid var(--ink)", paddingTop: 10, marginTop: 10, justifyContent: "space-between", alignItems: "flex-start" }}>
              <div style={{ minWidth: 260, flex: 1 }}>
                <b>{dt(p.ride.pickupAt)} · R-{p.ride.ref}</b> <span className="chip">{p.ride.category}</span>
                <div>{p.ride.pickup} <span className="muted">→ {p.ride.dropoff}</span></div>
                <div className="muted" style={{ fontSize: 13 }}>
                  De {p.fromCompany} · net {eur(p.ride.baseNetCents)}{p.shareCents > 0 ? ` − part reversée ${eur(p.shareCents)} (${p.sharePercent} %)` : ""} · {Math.round(p.ride.distanceKm)} km
                  {p.ride.needs?.length ? ` · besoins : ${p.ride.needs.join(", ")}` : ""}
                </div>
              </div>
              {p.drivers.length ? (
                <div className="row">
                  <select value={pick[p.id] ?? ""} onChange={(e) => setPick({ ...pick, [p.id]: e.target.value })} aria-label="Chauffeur">
                    <option value="">Choisir un chauffeur…</option>
                    {p.drivers.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                  <button className="btn primary" disabled={!pick[p.id]} onClick={() => run(() => capi(`/company/pool/${p.id}/take`, { driverId: pick[p.id] }), `Mission R-${p.ride.ref} attribuée`)}>Prendre</button>
                </div>
              ) : <span className="muted">Aucun de vos chauffeurs n'est disponible et équipé.</span>}
            </div>
          ))}
        </div>
      )}
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Vos missions confiées</h3>
        {!d.given.length && <p className="muted">Aucune. Pour confier une mission, utilisez le bouton « Confier » dans l'onglet Missions.</p>}
        <table>
          <tbody>
            {d.given.map((p: any) => (
              <tr key={p.id}>
                <td>{dt(p.ride.pickupAt)} · R-{p.ride.ref}</td><td>{p.ride.pickup} → {p.ride.dropoff}</td>
                <td><span className={`chip ${p.status === "TAKEN" ? "ok" : ""}`}>{p.status === "OPEN" ? "En attente" : p.status === "TAKEN" ? `Prise par ${p.toCompany}` : "Annulée"}</span></td>
                <td>{p.status === "TAKEN" && p.shareCents > 0 ? `+ ${eur(p.shareCents)}` : ""}</td>
                <td>{p.status === "OPEN" && <button className="btn" onClick={() => run(() => capi(`/company/pool/${p.id}/cancel`, {}), "Proposition retirée")}>Retirer</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Rides({ drivers }: { drivers: any[] }) {
  const [driverId, setDriverId] = useState("");
  const [msg, setMsg] = useState("");
  async function give(id: string) { try { await capi("/company/pool", { rideId: id }); setMsg("Mission proposée aux sociétés partenaires (onglet Mise en commun)"); } catch (e: any) { setMsg(e.message); } }
  // 30 jours passés ET 30 jours à venir : les missions à venir sont celles qu'on peut confier. Bornes figées au montage.
  const [range] = useState(() => `from=${encodeURIComponent(new Date(Date.now() - 30 * 86400_000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 30 * 86400_000).toISOString())}`);
  const rides = useLoad<any[]>(`/company/rides?${range}${driverId ? `&driverId=${driverId}` : ""}`);
  return (
    <>
      <h1 className="title">Missions</h1>
      <div className="card filters">
        <select value={driverId} onChange={(e) => setDriverId(e.target.value)}><option value="">Tous les chauffeurs</option>{drivers.map((d) => <option key={d.id} value={d.id}>{d.firstName} {d.lastName}</option>)}</select>
        <span className="muted">30 jours avant et après aujourd'hui</span>
      </div>
      {msg && <div className="card">{msg}</div>}
      <div className="card" style={{ overflowX: "auto" }}>
        <table>
          <thead><tr><th>Prise en charge</th><th>Trajet</th><th>Chauffeur</th><th>Vol</th><th>Statut</th><th>Net</th><th></th></tr></thead>
          <tbody>
            {rides.data?.map((r) => (
              <tr key={r.id}>
                <td>{dt(r.pickupAt)}</td><td>{r.pickup}<br /><span className="muted">→ {r.dropoff}</span></td><td>{r.driver ?? "—"}<br /><span className="muted">{r.plate}</span></td>
                <td>{r.flight ? `✈ ${r.flight}${r.flightDelayMin ? ` +${r.flightDelayMin} min` : ""}` : "—"}</td>
                <td><span className={`chip ${r.status === "COMPLETED" ? "ok" : ["NO_SHOW", "DISPUTED"].includes(r.status) ? "bad" : ""}`}>{r.status}</span></td><td>{eur(r.netCents)}</td>
                <td>{r.status === "ASSIGNED" && new Date(r.pickupAt).getTime() > Date.now() && <button className="btn" title="Confier à une société partenaire" onClick={() => give(r.id)}>Confier</button>}</td>
              </tr>
            ))}
            {!rides.data?.length && <tr><td colSpan={7} className="muted">Aucune mission sur la période.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

const PSTATUS: Record<string, string> = { PENDING: "en préparation", APPROVED: "validé, à envoyer", SENT: "envoyé", PAID: "payé", FAILED: "échec", CARRIED: "reporté", MANUAL: "virement en cours" };
const shortDay = (d: string) => new Date(d).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" });
const lastIncl = (d: string) => shortDay(new Date(new Date(d).getTime() - 1).toISOString());

/**
 * Recette de la semaine : la société reçoit UN versement pour tous ses chauffeurs, et la facture que HopCab établit en son
 * nom (autofacturation, mandat signé). Elle ouvre ici son compte de versement chez le prestataire choisi par HopCab.
 */
function WeeklyPayouts() {
  const st = useLoad<any>("/company/payouts", 30000);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [bill, setBill] = useState<{ email: string; line1: string; postalCode: string; city: string } | null>(null);
  const [mp, setMp] = useState({ firstName: "", lastName: "", email: "", birthday: "", nationality: "FR", countryOfResidence: "FR", iban: "", terms: false });
  const d = st.data;
  if (!d) return st.error ? <div className="card redbg">{st.error}</div> : null;
  const label = d.provider === "stripe" ? "Stripe" : "Mangopay";
  const addr = d.billing.address as any;
  const run = async (f: () => Promise<any>) => { setBusy(true); try { await f(); setErr(""); await st.reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const onboard = () => run(async () => {
    const body = d.needsDetails ? {
      headquarters: { line1: addr?.line1 ?? "", postalCode: addr?.postalCode ?? "", city: addr?.city ?? "", country: addr?.country ?? "FR" },
      representative: { firstName: mp.firstName, lastName: mp.lastName, email: mp.email, birthday: mp.birthday, nationality: mp.nationality, countryOfResidence: mp.countryOfResidence },
      iban: mp.iban, termsAccepted: mp.terms,
    } : {};
    const r = await capi<{ url: string | null }>("/company/payouts/account", body);
    if (r.url) window.location.href = r.url;
  });
  return (
    <div className="card" data-testid="company-weekly">
      <h3>Versements de la semaine et factures</h3>
      <p className="muted" style={{ marginTop: 0 }}>Chaque semaine, HopCab verse à la société les courses de tous ses chauffeurs (moins pénalités et part HopCab des courses payées à bord) et établit la facture en votre nom, selon le mandat d'autofacturation signé. Vous rémunérez ensuite vos chauffeurs.</p>
      {err && <div className="card redbg">{err}</div>}
      <div className="row" style={{ gap: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ minWidth: 260 }}>
          <b>Coordonnées de facturation</b>
          <div className="muted" style={{ fontSize: 13 }}>{d.billing.email ?? "e-mail à renseigner"}<br />{addr ? `${addr.line1}, ${addr.postalCode} ${addr.city}` : "adresse à renseigner"}<br />SIRET {d.billing.siret ?? "à fournir à HopCab"} · mandat {d.billing.mandateAt ? `signé le ${shortDay(d.billing.mandateAt)}` : "non enregistré"}</div>
          {!bill ? <button className="btn" style={{ marginTop: 6 }} onClick={() => setBill({ email: d.billing.email ?? "", line1: addr?.line1 ?? "", postalCode: addr?.postalCode ?? "", city: addr?.city ?? "" })}>Modifier</button> : (
            <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
              <input placeholder="E-mail de facturation" value={bill.email} onChange={(e) => setBill({ ...bill, email: e.target.value })} />
              <input placeholder="Numéro et rue" value={bill.line1} onChange={(e) => setBill({ ...bill, line1: e.target.value })} />
              <div className="row" style={{ gap: 6 }}><input placeholder="Code postal" value={bill.postalCode} onChange={(e) => setBill({ ...bill, postalCode: e.target.value })} style={{ width: 110 }} /><input placeholder="Ville" value={bill.city} onChange={(e) => setBill({ ...bill, city: e.target.value })} /></div>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn primary" disabled={busy} onClick={() => run(async () => { await capi("/company/payouts/billing", { ...(bill.email ? { email: bill.email.trim() } : {}), ...(bill.line1 && bill.postalCode && bill.city ? { address: { line1: bill.line1.trim(), postalCode: bill.postalCode.trim(), city: bill.city.trim(), country: "FR" } } : {}) }); setBill(null); })}>Enregistrer</button>
                <button className="btn" onClick={() => setBill(null)}>Annuler</button>
              </div>
            </div>
          )}
        </div>
        <div style={{ minWidth: 260, flex: 1 }}>
          <b>Compte de versement</b>
          {d.provider === "none" ? <div className="muted" style={{ fontSize: 13 }}>Versements par virement bancaire fait par HopCab (pas encore de prestataire de paiement).</div>
            : d.status === "ACTIVE" ? <div><span className="chip ok">✓ Vérifié chez {label}</span></div> : (
              <div style={{ fontSize: 13 }}>
                <div className="muted">{d.status === "NONE" ? `Ouvrez le compte de la société chez ${label} : SIRET, dirigeant et IBAN sont vérifiés directement chez ${label}.` : `Vérification ${label} en cours : terminez-la sur leur page si ce n'est pas fait.`}</div>
                {d.needsDetails && (
                  <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
                    <span className="muted">Siège : l'adresse de facturation ci-contre. Représentant légal :</span>
                    <div className="row" style={{ gap: 6 }}><input placeholder="Prénom" value={mp.firstName} onChange={(e) => setMp({ ...mp, firstName: e.target.value })} /><input placeholder="Nom" value={mp.lastName} onChange={(e) => setMp({ ...mp, lastName: e.target.value })} /></div>
                    <input placeholder="E-mail du représentant" value={mp.email} onChange={(e) => setMp({ ...mp, email: e.target.value })} />
                    <div className="row" style={{ gap: 6 }}><input placeholder="Naissance AAAA-MM-JJ" value={mp.birthday} onChange={(e) => setMp({ ...mp, birthday: e.target.value })} /><input placeholder="Nationalité" maxLength={2} value={mp.nationality} onChange={(e) => setMp({ ...mp, nationality: e.target.value.toUpperCase() })} style={{ width: 90 }} /><input placeholder="Résidence" maxLength={2} value={mp.countryOfResidence} onChange={(e) => setMp({ ...mp, countryOfResidence: e.target.value.toUpperCase() })} style={{ width: 90 }} /></div>
                    <input placeholder="IBAN de la société" value={mp.iban} onChange={(e) => setMp({ ...mp, iban: e.target.value })} />
                    <label style={{ fontSize: 13 }}><input type="checkbox" checked={mp.terms} onChange={(e) => setMp({ ...mp, terms: e.target.checked })} /> La société accepte les conditions de Mangopay</label>
                    <span className="muted">Ces informations sont transmises à Mangopay, HopCab ne les conserve pas.</span>
                  </div>
                )}
                <button className="btn primary" style={{ marginTop: 6 }} disabled={busy || !d.billing.email || (d.needsDetails && !(mp.terms && addr && /^\d{4}-\d{2}-\d{2}$/.test(mp.birthday) && mp.iban.trim().length >= 15))} onClick={onboard}>{d.status === "NONE" ? "Ouvrir le compte de versement" : "Continuer la vérification"}</button>
                {d.status !== "NONE" && <button className="btn" style={{ marginLeft: 6, marginTop: 6 }} disabled={busy} onClick={() => run(() => capi("/company/payouts/account/refresh", {}))}>Actualiser</button>}
              </div>
            )}
        </div>
      </div>
      <table style={{ marginTop: 12 }}>
        <thead><tr><th>Semaine</th><th>Versement</th><th>État</th><th>Chauffeurs</th></tr></thead>
        <tbody>{d.payouts.map((p: any) => (
          <tr key={p.id}><td>{shortDay(p.from)} → {lastIncl(p.to)}</td><td><b>{eur(p.amountCents)}</b>{p.statement?.carriedCents ? <div className="muted" style={{ fontSize: 12 }}>dont report {eur(p.statement.carriedCents)}</div> : null}</td><td>{PSTATUS[p.status] ?? p.status}</td>
            <td style={{ fontSize: 13 }}>{(p.statement?.drivers ?? []).map((x: any) => <div key={x.driverId}>{x.name} : {eur(x.amountCents)} ({x.rides} course(s))</div>)}</td></tr>
        ))}{!d.payouts.length && <tr><td colSpan={4} className="muted">Aucun versement pour l'instant.</td></tr>}</tbody>
      </table>
      <h3 style={{ marginTop: 16 }}>Factures établies par HopCab en votre nom</h3>
      <table>
        <thead><tr><th>Numéro</th><th>Envoyée le</th><th>Montant</th><th></th></tr></thead>
        <tbody>{d.invoices.map((i: any) => (
          <Fragment key={i.id}>
            <tr><td>{i.number}</td><td>{shortDay(i.sentAt)}</td><td>{eur(i.totalCents)}</td><td><button className="btn" onClick={() => setOpen(open === i.id ? null : i.id)}>Détail</button></td></tr>
            {open === i.id && <tr><td colSpan={4} style={{ fontSize: 13 }}>
              {(i.lines ?? []).map((l: any, k: number) => <div key={k}>{l.driver} · {l.label} · {eur(l.cents)}</div>)}
              {(i.deductions ?? []).length > 0 && <div className="muted" style={{ marginTop: 4 }}>Retenues sur le versement : {(i.deductions ?? []).map((a: any) => `${a.label} (${a.driver}) ${eur(a.cents)}`).join(" · ")}</div>}
            </td></tr>}
          </Fragment>
        ))}{!d.invoices.length && <tr><td colSpan={4} className="muted">Aucune facture envoyée.</td></tr>}</tbody>
      </table>
    </div>
  );
}

function Payments() {
  const stmt = useLoad<any>("/company/payments", 15000);
  const [err, setErr] = useState("");
  const d = stmt.data;
  return (
    <>
      <h1 className="title">Relevé de paiements</h1>
      {(stmt.error || err) && <div className="card redbg">{stmt.error || err}</div>}
      <WeeklyPayouts />
      {d && (
        <>
          <div className="kpis">
            <div className="sticker s1" style={{ width: 170, height: 170 }}><span className="cond">Net à percevoir</span><b style={{ fontSize: 34 }}>{eur(d.totals.netCents).replace(",00", "")}</b><span className="cond">15 derniers jours</span></div>
            <div className="sticker s3"><span className="cond">Missions</span><b>{d.totals.rides}</b>{d.totals.cancellations > 0 && <span className="cond muted">+{d.totals.cancellations} annulation(s)</span>}</div>
            <div className="sticker s2"><span className="cond">Commission</span><b style={{ fontSize: 30 }}>{eur(d.totals.commissionCents).replace(",00", "")}</b></div>
            <button className="btn primary" onClick={() => downloadCompanyFile("/company/payments.csv", "releve-paiements.csv").catch((e) => setErr(e.message))}>Télécharger le CSV</button>
          </div>
          <div className="card">
            <h3>Par chauffeur</h3>
            <table><thead><tr><th>Chauffeur</th><th>Missions</th><th>Net</th></tr></thead>
              <tbody>{d.byDriver.map((x: any) => <tr key={x.driverId}><td>{x.driver}</td><td>{x.rides}</td><td>{eur(x.netCents)}</td></tr>)}
                {!d.byDriver.length && <tr><td colSpan={3} className="muted">Aucune mission terminée sur la période.</td></tr>}</tbody></table>
          </div>
          <div className="card" style={{ overflowX: "auto" }}>
            <h3>Détail</h3>
            <table><thead><tr><th>Date</th><th>Réf.</th><th>Chauffeur</th><th>Brut</th><th>Commission</th><th>Net</th></tr></thead>
              <tbody>{d.rows.map((r: any) => <tr key={`${r.kind}-${r.rideId}-${r.at}`}><td>{dt(r.pickupAt)}</td><td>{r.kind === "ANNULATION" && <span className="chip bad">Annulation</span>}{r.kind === "PENALITE" && <span className="chip bad">Pénalité</span>} {r.reference ?? "—"}</td><td>{r.driver}</td><td>{eur(r.grossCents)}</td><td>{eur(r.commissionCents)}</td><td>{eur(r.netCents)}</td></tr>)}</tbody></table>
          </div>
        </>
      )}
    </>
  );
}

export default function CompanyPortal() {
  const services = useServices();
  const [ready, setReady] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [tab, setTab] = useState<Tab>("perf");
  const [theme, changeTheme] = useSiteTheme("classique");
  const me = useLoad<any>("/company/me", 60000);
  const drivers = useLoad<any[]>("/company/drivers", 30000);
  useEffect(() => { setAuthed(Boolean(getCompanyKey())); setReady(true); }, []);
  const loadPerf = useCallback((qs: string) => capi(`/company/performance?${qs}`), []);
  if (!ready) return null;
  const picker = <ThemePicker theme={theme} onTheme={changeTheme} label="Thème de l'espace société" />;
  if (!authed) return <div className="regulator regulator-signed-out" {...themeAttrs(theme)}><Login onOk={() => setAuthed(true)} picker={picker} /></div>;
  // Mise en commun entre sociétés : figée pendant le recentrage HopCab Trip (le serveur la refuse aussi).
  const tabs: [Tab, string][] = [["perf", "Performance"], ["fleet", "Courses"], ["drivers", "Chauffeurs"], ["vehicles", "Véhicules"], ["rides", "Missions"], ...(services.MARKETPLACE ? [["pool", "Mise en commun"] as [Tab, string]] : []), ["payments", "Paiements"]];
  return (
    <div className="regulator" {...themeAttrs(theme)}>
      <header>
        <div className="brand">HopCab<small>{me.data?.name ?? "espace société"}</small></div>
        <nav>{tabs.map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</nav>
        <span style={{ marginLeft: "auto" }}>{picker}</span>
        <button className="btn" onClick={() => { clearCompanyKey(); setAuthed(false); }}>Quitter</button>
      </header>
      <main>
        {tab === "perf" && <PerformanceView load={loadPerf} drivers={(drivers.data ?? []).map((d) => ({ id: d.id, label: `${d.firstName} ${d.lastName}` }))} vehicles={(drivers.data ?? []).flatMap((d) => d.vehicles.map((v: any) => ({ id: v.id, label: `${v.plate} · ${d.firstName}` })))} />}
        {tab === "fleet" && <Fleet />}
        {tab === "drivers" && <Drivers />}
        {tab === "vehicles" && <Vehicles />}
        {tab === "rides" && <Rides drivers={drivers.data ?? []} />}
        {tab === "pool" && services.MARKETPLACE && <Pool />}
        {tab === "payments" && <Payments />}
      </main>
    </div>
  );
}
