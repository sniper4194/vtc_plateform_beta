"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  apiMessage, CATEGORY_LABEL, DRIVER_DEVICE_KEY, DRIVER_TOKEN_KEY, eur, NEED_LABEL, parisWhen, parseEuros, remainingLabel, STATUS_LABEL, takePath, untilLabel,
} from "../../lib/driver-space";
import { API_URL } from "../../lib/tracking";

type OpenRide = {
  rideId: string; offerId: string | null; secondsLeft: number | null; minutesToPickup: number; immediate: boolean;
  intent?: { forYou: boolean; reasons: string[] } | null;
  pickupAt: string; category: string; partner: string; trip: boolean; range: string | null; instructions: string[] | null;
  pickup: string; dropoff: string; pickupDistanceKm: number | null; distanceKm: number; durationMin: number;
  netCents: number; ecoBonusCents: number; priceRising: boolean; flightNumber: string | null; needs: string[];
  payOnBoard: { collectCents: number } | null; returnTrip: unknown; bid: { max: number; remaining: number } | null;
};
type Mission = {
  rideId: string; reference: string; status: string; category: string; trip: boolean; pickupAt: string; effectivePickupAt: string; partner: string;
  pickup: { address: string }; dropoff: { address: string }; passenger: { name: string }; signText: string; notes: string | null;
  flight: { number: string; delayMin: number } | null; passengers: number; luggage: number; netCents: number; ecoBonusCents: number; needs: string[];
  payOnBoard: { collectCents: number } | null; instructions: string[] | null;
};

class HttpError extends Error { constructor(msg: string, public status: number) { super(msg); } }

const read = (store: "session" | "local", key: string) => { try { return (store === "session" ? sessionStorage : localStorage).getItem(key); } catch { return null; } };
const write = (store: "session" | "local", key: string, v: string | null) => {
  try { const s = store === "session" ? sessionStorage : localStorage; if (v) s.setItem(key, v); else s.removeItem(key); } catch { /* stockage refusé : la session reste en mémoire */ }
};

/**
 * Espace chauffeur web : choisir ses courses sur ordinateur (liste « À prendre », acceptation ou proposition de prix
 * HopCab Trip) et voir son agenda. Tout est vérifié par le serveur, comme dans l'application. La mission se fait
 * ensuite dans l'application (étapes, photos, position).
 */
export default function DriverSpace() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const call = useCallback(async <R,>(path: string, body?: unknown, bearer?: string | null): Promise<R> => {
    let r: Response;
    try {
      r = await fetch(`${API_URL}${path}`, {
        method: body !== undefined ? "POST" : "GET", cache: "no-store",
        headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch { throw new HttpError("Connexion impossible : vérifiez Internet et réessayez.", 0); }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new HttpError(apiMessage(r.status, j, Boolean(bearer)), r.status);
    return j as R;
  }, []);

  // Session gardée seulement pour cet onglet (sessionStorage) : fermer le navigateur déconnecte.
  useEffect(() => {
    const saved = read("session", DRIVER_TOKEN_KEY);
    if (!saved) { setReady(true); return; }
    call("/driver/auth/session", undefined, saved).then(() => setToken(saved)).catch(() => write("session", DRIVER_TOKEN_KEY, null)).finally(() => setReady(true));
  }, [call]);

  const signIn = (t: string) => { write("session", DRIVER_TOKEN_KEY, t); setToken(t); };
  const signOut = async () => {
    if (token) await call("/driver/auth/logout", {}, token).catch(() => undefined);
    write("session", DRIVER_TOKEN_KEY, null); setToken(null);
  };

  if (!ready) return <main className="wrap"><div className="brand">HopCab</div><div className="card"><p className="muted">Chargement…</p></div></main>;
  if (!token) return <Login call={call} onToken={signIn} />;
  return <Space token={token} call={call} onLogout={signOut} />;
}

type Call = <R>(path: string, body?: unknown, bearer?: string | null) => Promise<R>;

function Login({ call, onToken }: { call: Call; onToken: (t: string) => void }) {
  const [mode, setMode] = useState<"password" | "sms">("password");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(false);
  const [needSms, setNeedSms] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function run(fn: () => Promise<void>) { setBusy(true); setErr(""); try { await fn(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }

  const passwordLogin = () => run(async () => {
    const deviceKey = read("local", DRIVER_DEVICE_KEY);
    const r = await call<{ token?: string; deviceKey?: string; requiresSms?: boolean }>("/driver/auth/password", {
      phone: phone.trim(), password, ...(deviceKey ? { deviceKey } : {}), ...(needSms && code.trim() ? { code: code.trim() } : {}),
    });
    if (r.requiresSms) { setNeedSms(true); return; }
    if (!r.token) throw new Error("Session non reçue");
    // Ordinateur de confiance seulement si le chauffeur l'a demandé (ordinateur personnel) : sinon un SMS à chaque connexion.
    if (r.deviceKey) write("local", DRIVER_DEVICE_KEY, remember ? r.deviceKey : null);
    onToken(r.token);
  });
  const sendDeviceCode = () => run(async () => { await call("/driver/auth/device-code", { phone: phone.trim(), password }); setCodeSent(true); });
  const sendSms = () => run(async () => { await call("/driver/otp", { phone: phone.trim() }); setCodeSent(true); });
  const smsLogin = () => run(async () => { const r = await call<{ token: string }>("/driver/login", { phone: phone.trim(), code: code.trim() }); onToken(r.token); });

  return (
    <main className="wrap">
      <div className="brand">HopCab</div>
      <div className="card">
        <h1>Espace chauffeur</h1>
        <p className="muted">Choisissez vos courses depuis un ordinateur. Pour faire la mission (en route, sur place, photos, position), utilisez l'application HopCab Chauffeur.</p>
        <label className="field"><span>Numéro de téléphone</span>
          <input type="tel" autoComplete="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="06 12 34 56 78" />
        </label>
        {mode === "password" ? (<>
          <label className="field"><span>Mot de passe</span>
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {needSms && (<>
            <p className="small">Nouvel ordinateur ou autorisation expirée : confirmez votre numéro par SMS.</p>
            {codeSent
              ? <label className="field"><span>Code reçu par SMS</span><input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></label>
              : <button className="link" onClick={sendDeviceCode} disabled={busy}>Recevoir le code par SMS</button>}
          </>)}
          <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span>Se souvenir de cet ordinateur (pas de SMS la prochaine fois). À ne pas cocher sur un ordinateur partagé.</span></label>
          {err && <p className="err" role="alert">{err}</p>}
          <button className="primary" onClick={passwordLogin} disabled={busy || phone.trim().length < 6 || !password || (needSms && !code.trim())}>{busy ? "Connexion…" : "Se connecter"}</button>
          <p className="small">Première connexion ? Activez d'abord votre compte dans l'application. Mot de passe oublié : contactez le support.</p>
          <button className="link" onClick={() => { setMode("sms"); setErr(""); setCode(""); setCodeSent(false); }}>Ancien compte : se connecter avec un code SMS</button>
        </>) : (<>
          {codeSent && <label className="field"><span>Code reçu par SMS</span><input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></label>}
          {err && <p className="err" role="alert">{err}</p>}
          {codeSent
            ? <button className="primary" onClick={smsLogin} disabled={busy || !code.trim()}>{busy ? "Connexion…" : "Se connecter"}</button>
            : <><button className="primary" onClick={sendSms} disabled={busy || phone.trim().length < 6}>{busy ? "Envoi…" : "Recevoir mon code"}</button>
                <button className="link" onClick={() => { setCodeSent(true); setErr(""); }}>J'ai déjà reçu un code</button></>}
          <button className="link" onClick={() => { setMode("password"); setErr(""); setCode(""); setCodeSent(false); }}>← Connexion avec mot de passe</button>
        </>)}
      </div>
    </main>
  );
}

function Space({ token, call, onLogout }: { token: string; call: Call; onLogout: () => void }) {
  const [tab, setTab] = useState<"open" | "agenda">("open");
  const [name, setName] = useState("");
  const [open, setOpen] = useState<OpenRide[] | null>(null);
  const [agenda, setAgenda] = useState<Mission[] | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [at, setAt] = useState<Date | null>(null);

  const get = useCallback(<R,>(path: string) => call<R>(path, undefined, token), [call, token]);
  // keepMessage : après une action, garder son message (refus, erreur) au lieu de l'effacer par l'actualisation.
  const refresh = useCallback(async (keepMessage = false) => {
    try {
      const [o, a] = await Promise.all([get<{ rides: OpenRide[] }>("/driver/open-rides"), get<Mission[]>("/driver/rides")]);
      setOpen(o.rides); setAgenda(a); if (!keepMessage) setErr(""); setAt(new Date());
    } catch (e: any) {
      if (e.status === 401) onLogout(); else setErr(e.message);
    }
  }, [get, onLogout]);

  useEffect(() => { get<{ firstName: string }>("/driver/me").then((m) => setName(m.firstName)).catch(() => undefined); }, [get]);
  // Liste rafraîchie toutes les 15 s tant que l'onglet est visible (les courses partent vite).
  useEffect(() => {
    void refresh();
    const id = setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 15_000);
    return () => clearInterval(id);
  }, [refresh]);

  async function act(path: string, body: unknown, done: string) {
    setNote(""); setErr("");
    try { await call(path, body, token); setNote(done); await refresh(true); }
    catch (e: any) { if (e.status === 401) onLogout(); else { setErr(e.message); await refresh(true); } }
  }

  return (
    <main className="wrap wide">
      <div className="brand">HopCab</div>
      <div className="hotel-head">
        <div><h1>Espace chauffeur</h1><p className="muted">{name ? `Bonjour ${name}. ` : ""}Choisissez vos courses ici ; faites la mission dans l'application.</p></div>
        <button className="link" onClick={onLogout}>Se déconnecter</button>
      </div>
      <div className="ds-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "open"} className={tab === "open" ? "on" : ""} onClick={() => setTab("open")}>À prendre{open ? ` (${open.length})` : ""}</button>
        <button role="tab" aria-selected={tab === "agenda"} className={tab === "agenda" ? "on" : ""} onClick={() => setTab("agenda")}>Mon agenda{agenda ? ` (${agenda.length})` : ""}</button>
        <button className="link" onClick={() => void refresh()}>Actualiser{at ? ` · ${at.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}` : ""}</button>
      </div>
      {note && <p className="ds-note" role="status">{note}</p>}
      {err && <p className="err" role="alert">{err}</p>}
      {tab === "open" ? (
        open === null ? <div className="card"><p className="muted">Chargement…</p></div>
          : open.length === 0 ? <div className="card"><p className="muted">Aucune course à prendre pour vous en ce moment. La liste se met à jour toute seule.</p></div>
          : <div className="hotel-grid">{open.map((r) => <OpenCard key={r.rideId} r={r} onTake={() => act(takePath(r), {}, "Course prise : elle est dans votre agenda et dans l'application.")}
              onDecline={r.offerId ? () => act(`/driver/offers/${r.offerId}/decline`, {}, "Offre refusée.") : null}
              onBid={async (cents) => {
                setNote(""); setErr("");
                try {
                  const x = await call<{ accepted: boolean; message?: string }>(`/driver/open-rides/${r.rideId}/bid`, { amountCents: cents }, token);
                  if (x.accepted) setNote(`Proposition acceptée à ${eur(cents)} : la course est dans votre agenda.`); else setErr(x.message ?? "Proposition trop élevée.");
                } catch (e: any) { if (e.status === 401) onLogout(); else setErr(e.message); }
                await refresh(true);
              }} />)}</div>
      ) : (
        agenda === null ? <div className="card"><p className="muted">Chargement…</p></div>
          : agenda.length === 0 ? <div className="card"><p className="muted">Aucune mission prévue.</p></div>
          : <div className="hotel-grid">{agenda.map((m) => <MissionCard key={m.rideId} m={m} />)}</div>
      )}
      <p className="small">Les prix affichés sont ceux que vous recevez. La liste montre seulement les courses que vous pouvez faire avec votre véhicule et vos équipements.</p>
    </main>
  );
}

const Tags = ({ items }: { items: ReactNode[] }) => <div className="ds-tags">{items.filter(Boolean).map((t, i) => <span key={i} className="hotel-chip">{t}</span>)}</div>;

function OpenCard({ r, onTake, onDecline, onBid }: { r: OpenRide; onTake: () => Promise<void>; onDecline: (() => Promise<void>) | null; onBid: (cents: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [bidOpen, setBidOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const cents = parseEuros(amount);
  const wrap = (fn: () => Promise<void>) => async () => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  return (
    <div className={`card ds-ride${r.immediate ? " ds-now" : ""}`}>
      <div className="hotel-ride-top">
        <b>{parisWhen(r.pickupAt)}</b>
        <span className={`hotel-chip${r.immediate ? " live" : ""}`}>{r.immediate ? "Immédiat" : untilLabel(r.minutesToPickup)}</span>
      </div>
      <p className="ds-route"><span>{r.pickup}</span><span aria-hidden="true">↓</span><span>{r.dropoff}</span></p>
      <p className="small">{r.distanceKm} km · {r.durationMin} min{r.pickupDistanceKm != null ? ` · départ à ${r.pickupDistanceKm} km de votre dernière position` : ""}</p>
      <Tags items={[
        CATEGORY_LABEL[r.category] ?? r.category, r.trip ? "★ HopCab Trip" : r.partner, r.range,
        r.flightNumber ? `Vol ${r.flightNumber}` : null, ...r.needs.map((n) => NEED_LABEL[n] ?? n),
        r.payOnBoard ? `Paiement à bord : ${eur(r.payOnBoard.collectCents)} à encaisser` : null,
        r.intent?.forYou ? `★ Pour vous${r.intent.reasons.length ? ` : ${r.intent.reasons.join(", ")}` : ""}` : null, r.returnTrip ? "Retour après une de vos missions" : null,
      ]} />
      {r.instructions && r.instructions.length > 0 && <ul className="small ds-instr">{r.instructions.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      <div className="ds-price"><b>{eur(r.netCents)}</b>{r.ecoBonusCents > 0 && <span className="small"> dont prime électrique {eur(r.ecoBonusCents)}</span>}{r.priceRising && <span className="small"> · le prix peut encore monter</span>}</div>
      <button className="primary" disabled={busy} onClick={wrap(onTake)}>{busy ? "Envoi…" : `Accepter à ${eur(r.netCents)}`}</button>
      {r.bid && (bidOpen ? (
        <div className="ds-bid">
          <label className="field"><span>Votre prix (€)</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="ex. 45,00" /></label>
          <p className="small">{remainingLabel(r.bid.remaining, r.bid.max)}</p>
          <button className="primary" disabled={busy || !cents || r.bid.remaining <= 0} onClick={wrap(() => onBid(cents!))}>Proposer {cents ? eur(cents) : ""}</button>
          <button className="link" onClick={() => setBidOpen(false)}>Annuler</button>
        </div>
      ) : r.bid.remaining > 0 && <button className="link" onClick={() => setBidOpen(true)}>Proposer un autre prix ({remainingLabel(r.bid.remaining, r.bid.max).toLowerCase()})</button>)}
      {onDecline && <button className="link danger" disabled={busy} onClick={wrap(onDecline)}>Refuser cette offre</button>}
    </div>
  );
}

function MissionCard({ m }: { m: Mission }) {
  return (
    <div className="card ds-ride">
      <div className="hotel-ride-top"><b>{parisWhen(m.effectivePickupAt ?? m.pickupAt)}</b><span className="hotel-chip live">{STATUS_LABEL[m.status] ?? m.status}</span></div>
      <p className="ds-route"><span>{m.pickup.address}</span><span aria-hidden="true">↓</span><span>{m.dropoff.address}</span></p>
      <Tags items={[m.reference, CATEGORY_LABEL[m.category] ?? m.category, m.trip ? "★ HopCab Trip" : m.partner,
        m.flight ? `Vol ${m.flight.number}${m.flight.delayMin > 0 ? ` (+${m.flight.delayMin} min)` : ""}` : null,
        `${m.passengers} passager${m.passengers > 1 ? "s" : ""}`, `${m.luggage} bagage${m.luggage > 1 ? "s" : ""}`, ...m.needs.map((n) => NEED_LABEL[n] ?? n),
        m.payOnBoard ? `Paiement à bord : ${eur(m.payOnBoard.collectCents)}` : null]} />
      <p className="small">Pancarte : <b>{m.signText}</b>{m.notes ? ` · ${m.notes}` : ""}</p>
      {m.instructions && m.instructions.length > 0 && <ul className="small ds-instr">{m.instructions.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      <div className="ds-price"><b>{eur(m.netCents + (m.ecoBonusCents ?? 0))}</b></div>
      <p className="small">Le jour J, ouvrez la mission dans l'application HopCab Chauffeur.</p>
    </div>
  );
}
