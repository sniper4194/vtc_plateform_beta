"use client";
import { Fragment, useCallback, useEffect, useState } from "react";
import { api, dt, eur } from "../lib/api";
import { ChannelReport } from "./channels";
import { ExternalCoverReport } from "./external-cover";

/**
 * Paiements (administrateurs) : versements hebdomadaires des chauffeurs (préparer → vérifier → valider → envoyer) et factures
 * mensuelles des sociétés (brouillons tant que l'expert-comptable n'a pas validé TVA et mentions). Prestataire actif au choix :
 * Stripe Connect ou Mangopay (réglage PAYMENT_PROVIDER), ou aucun (virements à la main).
 */
const PROVIDER: Record<string, string> = { stripe: "Stripe Connect", mangopay: "Mangopay", none: "aucun (virements à la main)" };
const STATUS: Record<string, string> = {
  PENDING: "à valider", APPROVED: "validé", SENT: "envoyé", PAID: "payé", FAILED: "échec", CARRIED: "reporté", MANUAL: "à virer à la main",
  DRAFT: "brouillon", VALIDATED: "validée",
};
const tone = (s: string) => (s === "PAID" ? "ok" : s === "FAILED" ? "bad" : s === "CARRIED" || s === "DRAFT" ? "" : "blue");
const day = (d: string) => new Date(d).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" });
/** Fin de période exclusive (lundi 0 h) : on affiche le dernier jour compris (dimanche). */
const lastDay = (d: string) => day(new Date(new Date(d).getTime() - 1).toISOString());

function Payouts({ settings }: { settings: any }) {
  const [list, setList] = useState<any[]>([]);
  const [b, setB] = useState<any | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => api<any[]>("/admin/payments/batches").then(setList).catch((e) => setErr(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const run = async (f: () => Promise<any>) => { try { setB(await f()); setErr(""); void load(); } catch (e: any) { setErr(e.message); } };
  const lastWeek = settings?.lastWeek ? `${day(settings.lastWeek.from)} → ${lastDay(settings.lastWeek.to)}` : "";
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Recettes de la semaine : sociétés et indépendants</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Relevé = courses terminées + indemnités + primes − pénalités − prix encaissés à bord (CliCab reprend sa commission) ± report.
        Un solde négatif ou trop petit est reporté sur la semaine suivante, jamais prélevé. Une société reçoit un seul versement pour tous
        ses chauffeurs ; un chauffeur indépendant est sa propre société. CliCab établit la facture au nom du bénéficiaire (autofacturation,
        mandat signé requis). Rien ne part sans votre validation.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn primary" onClick={() => run(() => api("/admin/payments/batches", {}))}>Préparer la semaine {lastWeek}</button>
        {list.map((x) => <button key={x.id} className="btn" onClick={() => run(() => api(`/admin/payments/batches/${x.id}`))}>{day(x.from)} → {lastDay(x.to)} · {STATUS[x.status] ?? x.status}</button>)}
      </div>
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
      {b && (
        <div style={{ marginTop: 12 }} data-testid="payout-batch">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <b>Semaine du {day(b.from)} au {lastDay(b.to)} · {STATUS[b.status] ?? b.status} · total à verser {eur(b.totalCents)}</b>
            <span className="row" style={{ gap: 8 }}>
              {b.status === "DRAFT" && <button className="btn primary" onClick={() => { if (confirm(`Valider ce lot (${eur(b.totalCents)}) ? Il ne pourra plus être recalculé.`)) void run(() => api(`/admin/payments/batches/${b.id}/approve`, {})); }}>Valider le lot</button>}
              {(b.status === "APPROVED" || b.status === "SENT") && <button className="btn primary" onClick={() => { if (confirm(b.provider === "none" ? "Aucun prestataire actif : les versements passeront « à virer à la main ». Continuer ?" : `Envoyer les versements via ${PROVIDER[b.provider]} ?`)) void run(() => api(`/admin/payments/batches/${b.id}/send`, {})); }}>{b.status === "SENT" ? "Relancer les échecs" : "Envoyer les versements"}</button>}
            </span>
          </div>
          {!b.selfBillingEnabled && <p className="muted" style={{ fontSize: 13, margin: "6px 0" }}>Autofacturation pas encore ouverte (SELF_BILLING_ENABLED) : les factures restent des brouillons, en attente de l'accord de l'expert-comptable.</p>}
          <table style={{ marginTop: 8 }}>
            <thead><tr><th>Bénéficiaire</th><th>Montant</th><th>Facture</th><th>Versement</th><th>Compte {PROVIDER[b.provider] ?? ""}</th><th></th></tr></thead>
            <tbody>{b.payouts.map((p: any) => {
              const sent = b.status === "APPROVED" || b.status === "SENT";
              const missing = [!p.mandate && "mandat", !p.hasEmail && "e-mail", !p.hasAddress && "adresse"].filter(Boolean) as string[];
              const reload = () => run(() => api(`/admin/payments/batches/${b.id}`));
              const act = (path: string, body: unknown) => api(path, body).then(reload).catch((e) => setErr(e.message));
              const who = p.companyId ? { companyId: p.companyId } : { driverId: p.driverId };
              return (
              <Fragment key={p.id}>
                <tr>
                  <td><b>{p.payee}</b><div className="muted" style={{ fontSize: 12 }}>{p.payeeType === "COMPANY" ? `société · ${p.statement?.drivers?.length ?? 0} chauffeur(s)` : "chauffeur indépendant"}</div></td>
                  <td><b>{eur(p.amountCents)}</b></td>
                  <td>{p.invoice ? <><span className={`chip ${p.invoice.status === "SENT" ? "ok" : ""}`}>{p.invoice.status === "SENT" ? "envoyée" : "brouillon"}</span>{p.invoice.number && <div className="muted" style={{ fontSize: 12 }}>{p.invoice.number}</div>}{p.invoice.status === "DRAFT" && missing.length > 0 && <div className="muted" style={{ fontSize: 12 }}>manque : {missing.join(", ")}</div>}</> : "—"}</td>
                  <td><span className={`chip ${tone(p.status)}`}>{STATUS[p.status] ?? p.status}</span>{p.failure && <div className="muted" style={{ fontSize: 12 }}>{p.failure}</div>}</td>
                  <td>{b.provider === "none" ? "—" : p.account === "ACTIVE" ? "vérifié" : p.account ? "en cours" : "pas inscrit"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {p.invoice?.status === "DRAFT" && <button className="btn" disabled={!sent || !b.selfBillingEnabled || missing.length > 0} title={!b.selfBillingEnabled ? "Autofacturation pas encore ouverte" : !sent ? "Validez d'abord le lot" : missing.length ? `Il manque : ${missing.join(", ")}` : ""} onClick={() => { if (confirm(`Envoyer la facture de ${p.payee} (${eur(p.invoice.totalCents)}) établie en son nom par CliCab ?`)) void act(`/admin/payments/payouts/${p.id}/invoice`, {}); }}>Envoyer facture</button>}
                    {(p.status === "APPROVED" || p.status === "FAILED") && <button className="btn primary" style={{ marginLeft: 6 }} disabled={!sent} onClick={() => { if (confirm(b.provider === "none" ? `Aucun prestataire actif : le versement de ${p.payee} passera « à virer à la main ». Continuer ?` : `Verser ${eur(p.amountCents)} à ${p.payee} via ${PROVIDER[b.provider]} ?`)) void act(`/admin/payments/payouts/${p.id}/send`, {}); }}>Versement</button>}
                    {p.status === "MANUAL" && <button className="btn" style={{ marginLeft: 6 }} onClick={() => { const reason = prompt("Virement fait ? Motif (ex. virement banque du 03/12)"); if (reason && reason.trim().length >= 3) void act(`/admin/payments/payouts/${p.id}/paid`, { reason }); }}>Marquer payé</button>}
                    <button className="btn" style={{ marginLeft: 6 }} onClick={() => setOpen(open === p.id ? null : p.id)}>Détail</button>
                  </td>
                </tr>
                {open === p.id && p.statement && (
                  <tr><td colSpan={6} style={{ fontSize: 13 }}>
                    {(p.statement.drivers ?? []).map((d: any) => (
                      <div key={d.driverId} className="muted">
                        <b>{d.name}</b> : {eur(d.amountCents)} · {d.rides} course(s) {eur(d.ridesCents)} · indemnités {eur(d.compensationCents)} · primes {eur(d.referralCents)} · pénalités −{eur(d.penaltyCents)}
                        {d.onBoardCents ? ` · encaissé à bord −${eur(d.onBoardCents)} (dont commission CliCab ${eur(d.commissionOnBoardCents)})` : ""}
                      </div>
                    ))}
                    {p.statement.carriedCents ? <div className="muted">Report des semaines précédentes : {eur(p.statement.carriedCents)}</div> : null}
                    {p.invoice && <div className="muted" style={{ marginTop: 4 }}>Facture : {eur(p.invoice.totalCents)} de prestations · retenues (pénalités, commissions à bord, primes) {eur(p.statement.adjustmentsCents ?? 0)}</div>}
                    <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                      <button className="btn" onClick={() => { const at = prompt("Date de signature du mandat d'autofacturation (AAAA-MM-JJ). Le document signé est à conserver par CliCab."); if (at && /^\d{4}-\d{2}-\d{2}$/.test(at.trim())) void act("/admin/payments/mandates", { ...who, signedAt: at.trim() }); }}>{p.mandate ? "Mandat signé ✓ (modifier)" : "Enregistrer le mandat signé"}</button>
                      {p.companyId && <button className="btn" onClick={() => { const email = prompt("E-mail de facturation de la société"); if (email && email.includes("@")) void act("/admin/payments/payees", { companyId: p.companyId, email: email.trim() }); }}>E-mail{p.hasEmail ? " ✓" : ""}</button>}
                      <button className="btn" onClick={() => { const line1 = prompt("Adresse (numéro et rue)"); if (!line1) return; const postalCode = prompt("Code postal"); if (!postalCode) return; const city = prompt("Ville"); if (!city) return; void act("/admin/payments/payees", { ...who, address: { line1: line1.trim(), postalCode: postalCode.trim(), city: city.trim(), country: "FR" } }); }}>Adresse{p.hasAddress ? " ✓" : ""}</button>
                    </div>
                  </td></tr>
                )}
              </Fragment>
              );
            })}</tbody>
          </table>
          {!b.payouts.length && <p className="muted">Aucune activité cette semaine.</p>}
        </div>
      )}
    </div>
  );
}

function Invoices() {
  const prev = (() => { const [y, m] = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; })();
  const [month, setMonth] = useState(prev);
  const [d, setD] = useState<any | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => api<any>(`/admin/payments/invoices?month=${month}`).then((x) => { setD(x); setErr(""); }).catch((e) => setErr(e.message)), [month]);
  useEffect(() => { void load(); }, [load]);
  const act = async (f: () => Promise<any>) => { try { await f(); await load(); } catch (e: any) { setErr(e.message); } };
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>Factures des sociétés (chaque mois)</h3>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Mois" />
      </div>
      {d && !d.enabled && <p className="chip yel" style={{ display: "inline-block", margin: "8px 0" }}>Brouillons seulement : facturation ouverte après accord de l'expert-comptable (TVA, mentions légales)</p>}
      <p className="muted" style={{ fontSize: 13 }}>Sociétés B2B payées sur facture : courses terminées du mois (hors paiement à bord). Montants sans traitement de TVA.</p>
      <button className="btn primary" onClick={() => act(() => api("/admin/payments/invoices", { month }))}>Préparer les brouillons du mois</button>
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
      {d?.invoices?.length > 0 && (
        <table style={{ marginTop: 10 }}>
          <thead><tr><th>Société</th><th>Courses</th><th>Total</th><th>État</th><th></th></tr></thead>
          <tbody>{d.invoices.map((i: any) => (
            <Fragment key={i.id}>
              <tr key={i.id}>
                <td>{i.partner}</td><td>{i.rides}</td><td><b>{eur(i.totalCents)}</b></td>
                <td><span className={`chip ${tone(i.status)}`}>{i.number ?? STATUS[i.status] ?? i.status}</span></td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button className="btn" onClick={() => setOpen(open === i.id ? null : i.id)}>Détail</button>
                  {i.status === "DRAFT" && <button className="btn" style={{ marginLeft: 6 }} disabled={!d.enabled} title={d.enabled ? "" : "Facturation pas encore ouverte"} onClick={() => { if (confirm("Valider cette facture ? Un numéro définitif lui sera attribué.")) void act(() => api(`/admin/payments/invoices/${i.id}/validate`, {})); }}>Valider</button>}
                  {i.status === "VALIDATED" && (i.paymentUrl ? <a className="btn" style={{ marginLeft: 6 }} href={i.paymentUrl} target="_blank" rel="noreferrer">Lien de paiement</a> : <button className="btn" style={{ marginLeft: 6 }} disabled={d.provider === "none"} onClick={() => act(() => api(`/admin/payments/invoices/${i.id}/link`, {}))}>Créer le lien de paiement</button>)}
                </td>
              </tr>
              {open === i.id && <tr key={`${i.id}-d`}><td colSpan={5}><ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>{i.lines.map((l: any) => <li key={l.rideId}>R-{l.ref} · {dt(l.at)} · {l.route}{l.externalReference ? ` · réf. ${l.externalReference}` : ""} · {eur(l.priceCents)}</li>)}</ul></td></tr>}
            </Fragment>
          ))}</tbody>
        </table>
      )}
      {d && !d.invoices.length && <p className="muted">Aucun brouillon pour ce mois.</p>}
    </div>
  );
}

export function Payments() {
  const [s, setS] = useState<any | null>(null);
  useEffect(() => { api("/admin/payments/settings").then(setS).catch(() => {}); }, []);
  return (
    <>
      <h1 className="title">Comptabilité</h1>
      <div className="card" style={{ marginBottom: 16 }}>
        Prestataire actif : <b>{PROVIDER[s?.provider ?? "none"]}</b>
        <span className="muted" style={{ fontSize: 13 }}> · Stripe Connect et Mangopay sont branchés tous les deux ; le choix se fait par le réglage PAYMENT_PROVIDER (hPanel), avec les clés de test du prestataire.</span>
      </div>
      <Payouts settings={s} />
      <Invoices />
      <div style={{ marginTop: 16 }}><ChannelReport /></div>
      <ExternalCoverReport />
    </>
  );
}
