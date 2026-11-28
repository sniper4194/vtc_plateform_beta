"use client";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { rangeOf } from "../lib/ranges";

type Result = { partners: { name: string; range: string | null; key: string }[]; drivers: { name: string; phone: string }[]; hotelPage: string; partnerSpace: string };

/**
 * Bouton « données d'essai », affiché seulement sur le serveur de test : remplit CliCab de faux chauffeurs, partenaires,
 * courses, fiches CRM et dossiers SAV pour tout manipuler soi-même. Le serveur refuse ailleurs.
 */
export function DemoDataCard() {
  const [state, setState] = useState<{ available: boolean; present: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<Result | null>(null);
  useEffect(() => { api<{ available: boolean; present: boolean }>("/admin/demo-data").then(setState).catch(() => setState(null)); }, []);
  if (!state?.available || (state.present && !res)) return null;
  async function fill() {
    setBusy(true); setErr("");
    try { setRes(await api<Result>("/admin/demo-data", {})); setState({ available: true, present: true }); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const copy = (t: string) => { navigator.clipboard?.writeText(t).catch(() => {}); };
  return (
    <div className="card yel" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Serveur de test : données d'essai</h3>
      {!res ? (
        <>
          <p className="muted" style={{ fontSize: 14 }}>Un clic crée 6 faux chauffeurs, 5 partenaires (un par gamme et une plateforme), des courses à toutes les étapes, 4 fiches CRM, 3 dossiers SAV, une candidature, un objet oublié et un incident. Tout porte la mention « essai » et des numéros fictifs : aucun SMS ne peut partir vers une vraie personne.</p>
          <button className="btn primary" disabled={busy} onClick={fill}>{busy ? "Création…" : "Remplir avec des données d'essai"}</button>
          {err && <div className="err">{err}</div>}
        </>
      ) : (
        <>
          <p><b>C'est prêt.</b> Copiez maintenant les clés des partenaires : elles ne seront plus affichées. Rechargez ensuite la page pour voir les courses au tableau.</p>
          <table>
            <thead><tr><th>Partenaire</th><th>Clé (pour l'espace partenaire)</th><th></th></tr></thead>
            <tbody>{res.partners.map((p) => (
              <tr key={p.key}>
                <td><span style={{ display: "inline-block", width: 12, height: 12, borderRadius: 3, marginRight: 8, background: rangeOf(p.range)?.color ?? "transparent", border: "1px solid #999" }} />{p.name}</td>
                <td><code style={{ fontSize: 12, wordBreak: "break-all" }}>{p.key}</code></td>
                <td><button className="btn" onClick={() => copy(p.key)}>Copier</button></td>
              </tr>
            ))}</tbody>
          </table>
          <p style={{ marginBottom: 4 }}><b>Espace partenaire :</b> <a href={res.partnerSpace} target="_blank" rel="noreferrer">{res.partnerSpace}</a> (collez une clé ci-dessus)</p>
          <p style={{ marginTop: 0 }}><b>Page de réservation de l'hôtel :</b> <a href={res.hotelPage} target="_blank" rel="noreferrer">{res.hotelPage}</a></p>
          <p className="muted" style={{ fontSize: 14 }}>Faux chauffeurs : {res.drivers.map((d) => `${d.name} (${d.phone})`).join(", ")}. Pour en piloter un dans l'application de test, connectez-vous avec son numéro : le code est dans le journal du serveur (ligne « SMS → »).</p>
        </>
      )}
    </div>
  );
}
