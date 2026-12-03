"use client";
import { useEffect, useState } from "react";
import { api } from "../lib/api";

const CATS = ["BERLINE", "BUSINESS", "VAN", "GREEN", "PRESTIGE"] as const;
const CAT_LABEL: Record<string, string> = { BERLINE: "Berline", BUSINESS: "Business", VAN: "Van", GREEN: "Électrique", PRESTIGE: "Prestige" };
const CODES = ["S1", "S2", "S3", "S4", "V1", "V2", "V3"] as const;
/** Classe HopCab par défaut de chaque gamme (même table que l'API, réglable par VEHICLE_CLASS_MAP). */
const CODE_CAT: Record<string, string> = { S1: "BERLINE", S2: "BERLINE", S3: "BUSINESS", S4: "PRESTIGE", V1: "VAN", V2: "VAN", V3: "VAN" };
const FUEL: Record<string, string> = { THERMAL: "thermique", HYBRID: "hybride", ELECTRIC: "électrique" };

type Item = {
  id: string; plate: string; make: string; model: string; seats: number; fuel: string | null; firstRegistrationAt: string | null;
  category: string; code: string | null; reasons: string[]; candidates: string[]; suggestion: string | null; driver: string | null; company: string | null;
};
type Queue = { labels: Record<string, string>; cdgPriceEuros: Record<string, number>; vehicles: Item[] };

/**
 * Véhicules que le classement automatique n'a pas su ranger (modèle inconnu, variante, âge, places, classe demandée) :
 * aucune course tant que la tour n'a pas tranché. La décision est tracée ; « retenir » classe d'office ce modèle la prochaine fois.
 */
export function VehicleClassQueue({ isAdmin }: { isAdmin: boolean }) {
  const [q, setQ] = useState<Queue | null>(null);
  const [err, setErr] = useState("");
  const load = () => api<Queue>("/admin/vehicle-class").then(setQ).catch((e) => setErr(e.message));
  useEffect(() => { void load(); const id = setInterval(load, 20000); return () => clearInterval(id); }, []);
  if (!q?.vehicles.length) return err ? <div className="card redbg">{err}</div> : null;
  return (
    <div className="card yel" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Véhicules à classer ({q.vehicles.length})</h3>
      <p className="muted" style={{ marginTop: 0 }}>Le classement automatique a un doute : ces véhicules ne reçoivent aucune course tant que vous n'avez pas choisi leur classe.</p>
      {err && <div className="err">{err}</div>}
      {q.vehicles.map((v) => <Row key={v.id} v={q.vehicles.find((x) => x.id === v.id)!} q={q} isAdmin={isAdmin} done={() => { setErr(""); void load(); }} fail={setErr} />)}
    </div>
  );
}

function Row({ v, q, isAdmin, done, fail }: { v: Item; q: Queue; isAdmin: boolean; done: () => void; fail: (m: string) => void }) {
  const [code, setCode] = useState(v.code ?? v.candidates[0] ?? "");
  const [cat, setCat] = useState(v.suggestion ?? v.category);
  const [reason, setReason] = useState("");
  const [remember, setRemember] = useState(false);
  async function decide() {
    try { await api(`/admin/vehicle-class/${v.id}`, { category: cat, code: code || null, reason, remember }); done(); }
    catch (e: any) { fail(e.message); }
  }
  return (
    <div className="doc" style={{ display: "block", padding: "10px 0", borderTop: "1px dashed currentColor" }}>
      <div><b>{v.make} {v.model}</b> · {v.plate} · {v.seats} places{v.fuel ? ` · ${FUEL[v.fuel] ?? v.fuel}` : ""}{v.firstRegistrationAt ? ` · 1re mise en circulation ${new Date(v.firstRegistrationAt).toLocaleDateString("fr-FR")}` : ""}</div>
      <div className="muted" style={{ fontSize: 13 }}>{[v.driver, v.company].filter(Boolean).join(" · ") || "non affecté"}</div>
      <ul style={{ margin: "4px 0 8px", paddingLeft: 20 }}>{v.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      {isAdmin ? (
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <label>Gamme <select value={code} onChange={(e) => { setCode(e.target.value); if (e.target.value) setCat(v.fuel === "ELECTRIC" && ["S1", "S2"].includes(e.target.value) ? "GREEN" : CODE_CAT[e.target.value]); }}>
            <option value="">—</option>
            {CODES.map((c) => <option key={c} value={c}>{c} {q.labels[c]}{v.candidates.includes(c) ? " (possible)" : ""}</option>)}
          </select></label>
          <label>Classe HopCab <select value={cat} onChange={(e) => setCat(e.target.value)}>
            {CATS.map((c) => <option key={c} value={c}>{CAT_LABEL[c]}{q.cdgPriceEuros[c] ? ` · CDG ${q.cdgPriceEuros[c]} €` : ""}</option>)}
          </select></label>
          <input placeholder="Motif (ex. carte grise vue)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ minWidth: 200 }} />
          <label title="Les prochains véhicules de ce modèle seront classés sans attendre"><input type="checkbox" checked={remember} disabled={!code} onChange={(e) => setRemember(e.target.checked)} /> Retenir pour ce modèle</label>
          <button className="btn primary" disabled={reason.trim().length < 3} onClick={decide}>Valider la classe</button>
        </div>
      ) : <div className="muted">Décision réservée aux administrateurs.</div>}
    </div>
  );
}

/** Pastille d'état du classement d'un véhicule (liste des chauffeurs). */
export function ClassChip({ v }: { v: { classStatus?: string; classCode?: string | null } }) {
  if (v.classStatus === "REVIEW") return <span className="chip yel">à classer par la tour</span>;
  if (v.classStatus === "AUTO") return <span className="chip" title="Classe calculée automatiquement">{v.classCode ? `${v.classCode} · ` : ""}classe auto</span>;
  return null;
}
