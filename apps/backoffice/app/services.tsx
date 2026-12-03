"use client";
import { useEffect, useState } from "react";
import { api, API_URL } from "../lib/api";

/**
 * Recentrage CliCab Trip : les écrans des services figés sont retirés. Le serveur les refuse de toute façon (503) :
 * masquer un bouton ne suffit jamais. Tant que l'état n'est pas connu, un service figé est considéré comme fermé.
 */
export type Services = Record<string, boolean>;
export function useServices(): Services {
  const [s, setS] = useState<Services>({});
  useEffect(() => {
    let live = true;
    fetch(`${API_URL}/public/services`).then((r) => (r.ok ? r.json() : {})).then((j) => { if (live) setS(j); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return s;
}

/** Écran « Modules gelés » (onglet Équipe) : lecture seule. Le réglage se change dans l'hébergeur, jamais depuis la tour. */
export function FrozenModules() {
  const [list, setList] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<any[]>("/admin/services").then(setList).catch((e) => setErr(e.message)); }, []);
  return (
    <div className="card" data-testid="frozen-modules">
      <h3 style={{ marginTop: 0 }}>Modules gelés</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Recentrage sur CliCab Trip : les services hors Trip sont figés, rien n'est supprimé (code, données, historiques).
        Pour rouvrir un service, mettre son réglage à « true » dans l'hébergeur (hPanel), après décision écrite. Aucun bouton ici ne le fait.
      </p>
      {err && <div className="err">{err}</div>}
      <table>
        <thead><tr><th>Service</th><th>État</th><th>Ce qui est concerné</th><th>Réglage</th></tr></thead>
        <tbody>{(list ?? []).map((s) => (
          <tr key={s.key}>
            <td><b>{s.label}</b></td>
            <td><span className={`chip ${s.enabled ? "ok" : "bad"}`}>{s.enabled ? "ouvert" : "figé"}</span></td>
            <td className="muted" style={{ fontSize: 13 }}>{s.detail}</td>
            <td><code>{s.env}</code></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
