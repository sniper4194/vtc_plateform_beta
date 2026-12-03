"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";

/**
 * Canaux B2C / B2B (documents 02 et 03 du porteur de projet) : choix du canal d'un donneur d'ordre, contrats B2B versionnés,
 * tableau « contribution par canal » et alerte « course déficitaire ». Montants sans traitement de TVA (base HT/TTC à valider).
 */

const eur = (c: number) => (c / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
const day = (d: string) => new Date(d).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
/** Zones reconnues par le serveur (apps/api/src/zones.ts), de la plus précise à la plus large. */
export const ZONES = [
  { code: "CDG", label: "Aéroport CDG" }, { code: "ORLY", label: "Aéroport d'Orly" }, { code: "BEAUVAIS", label: "Aéroport de Beauvais" },
  { code: "GARE_LYON", label: "Gare de Lyon" }, { code: "GARE_NORD", label: "Gare du Nord" }, { code: "PARIS", label: "Paris" },
];
const CATEGORIES = ["BERLINE", "BUSINESS", "VAN", "GREEN", "PRESTIGE"];
const zoneLabel = (z: string) => ZONES.find((x) => x.code === z)?.label ?? z;

export function ChannelSelect({ partner, onChanged }: { partner: { id: string; name: string; channel?: string }; onChanged: () => void }) {
  const [err, setErr] = useState("");
  async function change(channel: string) {
    if (!confirm(`Passer « ${partner.name} » en ${channel} ? Cela s'applique aux prochains devis, jamais aux courses déjà chiffrées.`)) return;
    try { await api(`/admin/channels/partners/${partner.id}`, { channel }); setErr(""); onChanged(); } catch (e: any) { setErr(e.message); }
  }
  return (
    <>
      <select aria-label={`Canal de ${partner.name}`} value={partner.channel ?? "B2B"} onChange={(e) => change(e.target.value)}>
        <option value="B2B">B2B (contrat)</option>
        <option value="B2C">B2C (20 % fixe)</option>
      </select>
      {err && <div className="err">{err}</div>}
    </>
  );
}

type Row = { fromZone: string; toZone: string; category: string; client: string; driver: string; bidirectional: boolean };
const emptyRow = (): Row => ({ fromZone: "CDG", toZone: "PARIS", category: "BERLINE", client: "", driver: "", bidirectional: true });
const toCents = (s: string) => Math.round(Number(s.replace(",", ".")) * 100);

/** Contrats B2B d'un donneur d'ordre : versions datées, jamais modifiées ; une nouvelle version s'applique à partir de sa date d'effet. */
export function ContractEditor({ partner, onClose }: { partner: { id: string; name: string }; onClose: () => void }) {
  const [list, setList] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const [validFrom, setValidFrom] = useState(() => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }));
  const [commission, setCommission] = useState("");
  const [multiplier, setMultiplier] = useState("");
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const load = useCallback(() => api<any[]>(`/admin/channels/partners/${partner.id}/contracts`).then(setList).catch((e) => setErr(e.message)), [partner.id]);
  useEffect(() => { void load(); }, [load]);
  const setRow = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const bad = rows.find((r) => !(toCents(r.client) > 0) || !(toCents(r.driver) >= 0) || r.driver.trim() === "");
    if (bad) return setErr("Chaque ligne de la grille doit avoir un prix client et un prix chauffeur.");
    try {
      await api(`/admin/channels/partners/${partner.id}/contracts`, {
        // Date d'effet à minuit, heure de Paris.
        validFrom: new Date(`${validFrom}T00:00:00${parisOffset(validFrom)}`).toISOString(),
        commissionPercent: commission.trim() ? Number(commission.replace(",", ".")) : null,
        priceMultiplier: multiplier.trim() ? Number(multiplier.replace(",", ".")) : null,
        grid: rows.map((r) => ({ fromZone: r.fromZone, toZone: r.toZone, category: r.category, clientCents: toCents(r.client), driverCents: toCents(r.driver), bidirectional: r.bidirectional })),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      setRows([]); setCommission(""); setMultiplier(""); setNotes(""); void load();
    } catch (e: any) { setErr(e.message); }
  }

  return (
    <div className="card" style={{ borderColor: "var(--blue, #1a66c2)" }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>Contrat B2B · {partner.name}</h3>
        <button className="btn" onClick={onClose}>Fermer</button>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        Trajets au forfait : prix client et prix chauffeur négociés séparément. Hors grille : la commission et le multiplicateur du contrat
        (vides = ceux du partenaire). Chaque enregistrement crée une nouvelle version datée ; les courses déjà chiffrées gardent la leur.
      </p>
      {list?.length ? (
        <table>
          <thead><tr><th>Version</th><th>En vigueur le</th><th>Hors grille</th><th>Grille</th><th>Par</th></tr></thead>
          <tbody>{list.map((c) => (
            <tr key={c.id}>
              <td>v{c.version} {c.active && <span className="chip ok">en vigueur</span>}</td>
              <td>{day(c.validFrom)}</td>
              <td>{c.commissionPercent != null ? `${c.commissionPercent} %` : "commission du partenaire"}{c.priceMultiplier != null ? ` · ×${c.priceMultiplier}` : ""}</td>
              <td>{(c.grid as any[]).length ? (c.grid as any[]).map((g, i) => <div key={i} style={{ fontSize: 13 }}>{zoneLabel(g.fromZone)} {g.bidirectional ? "↔" : "→"} {zoneLabel(g.toZone)} · {g.category} · client {eur(g.clientCents)} · chauffeur {eur(g.driverCents)}</div>) : <span className="muted">aucun trajet</span>}</td>
              <td className="muted">{String(c.createdBy).replace(/^admin:/, "")}{c.notes ? <div>{c.notes}</div> : null}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <p className="muted">Aucun contrat : les devis utilisent la commission et le multiplicateur du partenaire.</p>}

      <form onSubmit={save} style={{ marginTop: 12 }}>
        <h3>Nouvelle version</h3>
        <div className="row">
          <label>En vigueur le <input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} required /></label>
          <label>Commission hors grille (%) <input inputMode="decimal" placeholder="vide = partenaire" value={commission} onChange={(e) => setCommission(e.target.value)} style={{ width: 170 }} /></label>
          <label>Multiplicateur de prix <input inputMode="decimal" placeholder="vide = partenaire" value={multiplier} onChange={(e) => setMultiplier(e.target.value)} style={{ width: 170 }} /></label>
        </div>
        {rows.map((r, i) => {
          const margin = toCents(r.client) - toCents(r.driver);
          return (
            <div className="row" key={i} style={{ alignItems: "center", marginTop: 6 }}>
              <select aria-label="Départ" value={r.fromZone} onChange={(e) => setRow(i, { fromZone: e.target.value })}>{ZONES.map((z) => <option key={z.code} value={z.code}>{z.label}</option>)}</select>
              <select aria-label="Sens" value={r.bidirectional ? "1" : "0"} onChange={(e) => setRow(i, { bidirectional: e.target.value === "1" })}><option value="1">↔ aller ou retour</option><option value="0">→ ce sens seulement</option></select>
              <select aria-label="Arrivée" value={r.toZone} onChange={(e) => setRow(i, { toZone: e.target.value })}>{ZONES.map((z) => <option key={z.code} value={z.code}>{z.label}</option>)}</select>
              <select aria-label="Catégorie" value={r.category} onChange={(e) => setRow(i, { category: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
              <input aria-label="Prix client (€)" inputMode="decimal" placeholder="Prix client €" value={r.client} onChange={(e) => setRow(i, { client: e.target.value })} style={{ width: 120 }} />
              <input aria-label="Prix chauffeur (€)" inputMode="decimal" placeholder="Prix chauffeur €" value={r.driver} onChange={(e) => setRow(i, { driver: e.target.value })} style={{ width: 130 }} />
              {r.client && r.driver && Number.isFinite(margin) && <span className={`chip ${margin < 0 ? "bad" : ""}`}>marge {eur(margin)}</span>}
              <button type="button" className="btn" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Retirer</button>
            </div>
          );
        })}
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="btn" onClick={() => setRows([...rows, emptyRow()])}>+ Ajouter un trajet au forfait</button>
          <input placeholder="Note (référence du contrat signé…)" value={notes} onChange={(e) => setNotes(e.target.value)} style={{ minWidth: 280 }} />
          <button className="btn primary">Enregistrer la version</button>
        </div>
        {err && <div className="err">{err}</div>}
      </form>
    </div>
  );
}

/** Décalage horaire de Paris à une date (heure d'été ou d'hiver), pour une date d'effet à minuit heure de Paris. */
function parisOffset(isoDate: string) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  const paris = new Date(d.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
  const utc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" }));
  const min = Math.round((paris.getTime() - utc.getTime()) / 60000);
  const sign = min >= 0 ? "+" : "-";
  const a = Math.abs(min);
  return `${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

/** Tableau du mois par canal (document 02 : marge brute, coûts variables, contribution). Administrateurs seulement. */
export function ChannelReport() {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 7));
  const [test, setTest] = useState(false);
  const [rep, setRep] = useState<any>(null);
  const [settings, setSettings] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api("/admin/channels/settings").then(setSettings).catch(() => {}); }, []);
  useEffect(() => { api(`/admin/channels/report?month=${month}${test ? "&test=1" : ""}`).then(setRep).catch((e) => setErr(e.message)); }, [month, test]);
  const cols: [string, string][] = [["rides", "Courses"], ["salesCents", "Ventes"], ["driverCents", "Chauffeurs"], ["marginCents", "Marge brute"], ["variableCents", "Coûts variables"], ["contributionCents", "Contribution"]];
  const cell = (t: any, k: string) => (k === "rides" ? t[k] : eur(t[k]));
  return (
    <div className="card">
      <h3>Contribution par canal</h3>
      <p className="muted" style={{ fontSize: 13 }}>
        Courses faites ou client absent du mois (heure de Paris). Contribution = ventes − chauffeurs − coûts variables. Montants sans TVA :
        la base HT/TTC reste à valider avec l'expert-comptable.
        {settings && <> Commission B2C : <b>{settings.b2cCommissionPercent} %</b>.</>}
      </p>
      <div className="row" style={{ alignItems: "center" }}>
        <input type="month" aria-label="Mois" value={month} onChange={(e) => setMonth(e.target.value)} />
        <label><input type="checkbox" checked={test} onChange={(e) => setTest(e.target.checked)} /> Inclure les courses d'essai</label>
      </div>
      {rep && !rep.variableCostsConfigured && <p className="muted" style={{ fontSize: 13 }}>Coûts variables non renseignés (0 €) : réglages VARIABLE_COST_B2C_CENTS et VARIABLE_COST_B2B_CENTS.</p>}
      {err && <div className="err">{err}</div>}
      {rep && (
        <table>
          <thead><tr><th>Canal</th>{cols.map(([, l]) => <th key={l}>{l}</th>)}<th>Déficitaires</th></tr></thead>
          <tbody>
            {(["B2C", "B2B"] as const).map((c) => (
              <tr key={c}><td><b>{c}</b></td>{cols.map(([k]) => <td key={k} style={k === "contributionCents" && rep.channels[c][k] < 0 ? { color: "#ee2a14" } : undefined}>{cell(rep.channels[c], k)}</td>)}<td>{rep.channels[c].deficitRides || "—"}</td></tr>
            ))}
            <tr><td><b>Total</b></td>{cols.map(([k]) => <td key={k}><b>{cell(rep.total, k)}</b></td>)}<td>{rep.total.deficitRides || "—"}</td></tr>
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Alertes « course déficitaire » : la tour les marque vues avec un motif (trace dans l'historique de la course). */
export function DeficitAlerts({ alerts, reload }: { alerts: any[]; reload: () => void }) {
  if (!alerts.length) return null;
  async function ack(id: string) {
    const reason = window.prompt("Motif (ex. revenu minimal du chauffeur, geste commercial, erreur de grille corrigée)");
    if (!reason) return;
    try { await api(`/admin/channels/deficit/${id}/ack`, { reason }); } catch (e: any) { alert(e.message); }
    reload();
  }
  return (
    <div className="card" style={{ marginTop: 16, borderColor: "#ee2a14" }}>
      <h3>Courses déficitaires</h3>
      <p className="muted" style={{ fontSize: 13 }}>Contribution négative : la rémunération du chauffeur (et les coûts variables) dépasse le prix client.</p>
      <table>
        <thead><tr><th>Course</th><th>Prise en charge</th><th>Donneur d'ordre</th><th>Canal</th><th>Client</th><th>Chauffeur</th><th>Contribution</th><th></th></tr></thead>
        <tbody>{alerts.map((a) => (
          <tr key={a.rideId}>
            <td>R-{a.ref}</td><td>{new Date(a.pickupAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}</td>
            <td>{a.partner ?? "—"}</td><td>{a.channel}</td><td>{eur(a.priceCents)}</td><td>{eur(a.driverNetCents)}</td>
            <td><span className="chip bad">{eur(a.contributionCents)}</span></td>
            <td><button className="btn" onClick={() => ack(a.rideId)}>Vu</button></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
