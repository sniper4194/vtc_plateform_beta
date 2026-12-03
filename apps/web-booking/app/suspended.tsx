"use client";
import { useEffect, useState } from "react";
import { API_URL } from "../lib/tracking";

/**
 * Recentrage HopCab Trip : services hors Trip figés. Le serveur les refuse (503) ; la page le dit simplement au lieu
 * d'afficher un formulaire qui échouerait. `null` tant que l'état n'est pas connu.
 */
export function useService(key: string): boolean | null {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`${API_URL}/public/services`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (live) setOpen(j ? j[key] === true : true); })
      // Hors ligne : on laisse la page tenter, elle affichera sa propre erreur de connexion.
      .catch(() => { if (live) setOpen(true); });
    return () => { live = false; };
  }, [key]);
  return open;
}

export function Suspended({ lang = "fr", what }: { lang?: "fr" | "en"; what: string }) {
  return (
    <main className="wrap">
      <div className="brand">HopCab</div>
      <div className="card" data-testid="service-suspended">
        <h2 style={{ marginTop: 0 }}>{lang === "en" ? "Temporarily unavailable" : "Service temporairement suspendu"}</h2>
        <p>{lang === "en" ? `${what} is paused for now. Thank you for your understanding.` : `${what} est suspendu pour le moment. Merci de votre compréhension.`}</p>
      </div>
    </main>
  );
}
