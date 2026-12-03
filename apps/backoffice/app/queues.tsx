"use client";
import { useEffect, useState } from "react";
import { api } from "../lib/api";

type Zone = { zone: string; label: string; drivers: { position: number; driverId: string; name: string; phone: string; since: string }[] };
const hm = (d: string) => new Date(d).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });

/** Files d'attente des aéroports, dans l'ordre (lecture seule : la file se règle d'elle-même). */
export function QueuesCard() {
  const [zones, setZones] = useState<Zone[] | null>(null);
  useEffect(() => { const load = () => api<Zone[]>("/admin/queues").then(setZones).catch(() => {}); void load(); const id = setInterval(load, 15000); return () => clearInterval(id); }, []);
  if (!zones || zones.every((z) => !z.drivers.length)) return null;
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>Files d'attente aéroports</h3>
      <div className="row" style={{ alignItems: "flex-start", gap: 24 }}>
        {zones.filter((z) => z.drivers.length).map((z) => (
          <div key={z.zone}>
            <b>{z.label}</b> <span className="muted">· {z.drivers.length} chauffeur(s)</span>
            <ol style={{ margin: "6px 0 0", paddingLeft: 20 }}>
              {z.drivers.map((d) => <li key={d.driverId}>{d.name} <span className="muted">depuis {hm(d.since)} · <a href={`tel:${d.phone}`}>{d.phone}</a></span></li>)}
            </ol>
          </div>
        ))}
      </div>
    </div>
  );
}
