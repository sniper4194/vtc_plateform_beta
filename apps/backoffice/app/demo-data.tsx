"use client";
import { useEffect, useState } from "react";
import { adminBlobUrl, api } from "../lib/api";

type State = { available: boolean; present: boolean; driverCode?: string | null };
type Result = {
  driverCode: string;
  partners: { name: string; key: string }[];
  company: { name: string; key: string };
  drivers: { name: string; phone: string; role: string }[];
  companySpace: string;
};

/** Scénarios à jouer, dans l'ordre (tour = ordinateur, téléphone = application HopCab TEST). */
const SCENARIOS: [string, string][] = [
  ["Documents", "Onglet Chauffeurs : Julien Petit a 7 documents « à vérifier » (Voir, puis Valider ou Refuser avec motif) ; Inès Carvalho a un permis refusé. Validez Julien, puis « Valider le chauffeur »."],
  ["Téléphone", "Connectez-vous dans l'application avec un chauffeur fictif (numéro ci-dessous, code d'essai). Avec Inès : Cap → « Mes documents », motif du refus, renvoyez une photo."],
  ["Radar", "Avec Claire ou Lucas : Radar « À attribuer » (SC01), « Immédiat » (SC05, sonne), enchaînement proposé (SC02 à SC04, « Prendre l'enchaînement »)."],
  ["File d'attente", "Avec Kenji (à CDG) : entrez dans la file de CDG ; la course SC06 (départ CDG dans 25 min) vous est proposée en n° 1."],
  ["Alertes", "Onglet Alertes : SC07 « mission pas encore vue » (Claire), SC08 « chauffeur pas en route » (Antoine), course immédiate SC05, impayé à bord (Claire, carte refusée)."],
  ["SOS verrouillé", "Tableau, course SC05 ou SC08 : le bouton « 🔒 SOS · taxi ou autre plateforme » ne s'ouvre qu'après les étapes (déclarer les appels, chauffeur injoignable…)."],
  ["Sauveteurs", "Lucas a appelé à l'aide pour SC14 (demain 10 h). Connectez-vous avec Élodie, Tomasz ou Abdoulaye : l'appel apparaît (par vagues, du plus proche au plus loin) ; acceptez-le."],
  ["Missions en cours", "SC09 en route (Lucas), SC10 sur place à Orly (Sofia : client absent, photo-preuve), SC11 à bord (Kenji). Carte de la tour : positions. Correction d'étape par la tour."],
  ["Import CSV", "Téléchargez le fichier CSV d'essai ci-dessous, onglet Import, donneur d'ordre « Atlas Transferts (essai) » : 5 lignes bonnes, 4 volontairement fausses (date manquante, adresse introuvable, doublon, date passée). Publiez les bonnes une par une."],
  ["Évaluations", "Onglet Chauffeurs : Classement qualité ; dans l'application, Cap → « Mon carnet de route » (tickets à tampons des courses terminées)."],
  ["Comptabilité", "Onglet Comptabilité : préparez la semaine passée (société Navettes Lumière + indépendants), deux boutons « Envoyer facture » (fermé tant que l'autofacturation n'est pas ouverte) et « Versement »."],
  ["Espace société", "Ouvrez l'espace société avec la clé ci-dessous : chauffeurs, « Documents » d'Inès (motif du refus), dépôt d'un document, paiements."],
  ["Effacer", "Quand vous avez fini : « Effacer les données d'essai » (vos propres données sont gardées), puis recréez une démo neuve."],
];

/**
 * Serveur de test : démo complète centrée sur HopCab Trip (choix de l'utilisateur). Créer, effacer (seulement l'essai),
 * fichier CSV fictif pour l'import, code d'essai des chauffeurs fictifs pour le téléphone. Le serveur refuse ailleurs.
 */
export function DemoDataCard() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<Result | null>(null);
  const load = () => api<State>("/admin/demo-data").then(setState).catch(() => setState(null));
  useEffect(() => { void load(); }, []);
  if (!state?.available) return null;
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(""); try { await f(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const fill = () => run(async () => { setRes(await api<Result>("/admin/demo-data", {})); await load(); });
  const wipe = () => {
    if (!confirm("Effacer toutes les données d'essai (marquées « essai », numéros fictifs) ? Vos propres chauffeurs, partenaires et réglages sont gardés.")) return;
    void run(async () => { await api("/admin/demo-data", undefined, "DELETE"); setRes(null); await load(); });
  };
  const csv = () => run(async () => {
    const url = await adminBlobUrl("/admin/demo-data/import.csv");
    Object.assign(document.createElement("a"), { href: url, download: "atlas-transferts-export-essai.csv" }).click();
  });
  const copy = (t: string) => { navigator.clipboard?.writeText(t).catch(() => {}); };
  const code = res?.driverCode ?? state.driverCode;
  return (
    <div className="card yel" style={{ marginBottom: 16 }} data-testid="demo-card">
      <h3 style={{ marginTop: 0 }}>Serveur de test : démo complète HopCab Trip</h3>
      <p className="muted" style={{ fontSize: 14, marginTop: 0 }}>
        11 chauffeurs fictifs (dont 3 sauveteurs, 2 dossiers de documents à traiter, 3 chauffeurs d'une société), 2 donneurs d'ordre HopCab Trip,
        une société, des courses dans toutes les situations, un appel à un sauveteur, l'historique de la semaine passée, un fichier CSV d'import.
        Numéros fictifs (+44 7700 900…) : aucun SMS ne part vers une vraie personne. Les services figés restent figés.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {!state.present && <button className="btn primary" disabled={busy} onClick={fill}>{busy ? "Création…" : "Créer la démo complète"}</button>}
        {state.present && <button className="btn danger" disabled={busy} onClick={wipe}>{busy ? "…" : "Effacer les données d'essai"}</button>}
        <button className="btn" disabled={busy} onClick={csv}>Télécharger le fichier CSV d'essai</button>
      </div>
      {err && <div className="err">{err}</div>}
      {state.present && code && (
        <p style={{ marginBottom: 0 }}><b>Code d'essai des chauffeurs fictifs (application HopCab TEST) :</b> <code style={{ fontSize: 18 }}>{code}</code>{" "}
          <span className="muted" style={{ fontSize: 13 }}>— à la place du code SMS, seulement sur ce serveur et seulement pour les numéros +44 7700 900…</span></p>
      )}
      {res && (
        <>
          <p><b>C'est prêt.</b> Copiez maintenant les clés : elles ne seront plus affichées.</p>
          <table>
            <thead><tr><th>Accès</th><th>Clé</th><th></th></tr></thead>
            <tbody>
              {res.partners.map((p) => <tr key={p.key}><td>{p.name} (API, donneur d'ordre Trip)</td><td><code style={{ fontSize: 12, wordBreak: "break-all" }}>{p.key}</code></td><td><button className="btn" onClick={() => copy(p.key)}>Copier</button></td></tr>)}
              <tr><td>{res.company.name} : <a href={res.companySpace} target="_blank" rel="noreferrer">espace société</a></td><td><code style={{ fontSize: 12, wordBreak: "break-all" }}>{res.company.key}</code></td><td><button className="btn" onClick={() => copy(res.company.key)}>Copier</button></td></tr>
            </tbody>
          </table>
          <table style={{ marginTop: 8 }}>
            <thead><tr><th>Chauffeur fictif</th><th>Téléphone (connexion)</th><th>Rôle dans la démo</th></tr></thead>
            <tbody>{res.drivers.map((d) => <tr key={d.phone}><td>{d.name}</td><td><code>{d.phone}</code></td><td>{d.role}</td></tr>)}</tbody>
          </table>
        </>
      )}
      {state.present && (
        <details style={{ marginTop: 10 }} open={!!res}>
          <summary><b>Scénarios à jouer</b> (dans cet ordre)</summary>
          <ol style={{ fontSize: 14 }}>{SCENARIOS.map(([t, d]) => <li key={t} style={{ marginBottom: 6 }}><b>{t}</b> : {d}</li>)}</ol>
        </details>
      )}
    </div>
  );
}
