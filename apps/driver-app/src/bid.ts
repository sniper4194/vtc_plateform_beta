/** Règle de prix HopCab Trip : saisie d'une proposition en euros (« 38,50 », « 38.5 », « 38 € ») → centimes, ou null. */
export function parseEuros(raw: string): number | null {
  const t = raw.replace(/\s|€/g, "").replace(",", ".");
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 ? cents : null;
}

/** Exemple affiché dans la case : environ 15 % au-dessus du prix affiché, arrondi à 0,50 € (maquette : 33,40 € → 38,50). */
export function bidExample(startCents: number): string {
  const v = Math.round((startCents * 1.15) / 50) * 50;
  return (v / 100).toFixed(2).replace(".", ",");
}

export const remainingLabel = (remaining: number, max: number) =>
  remaining > 0 ? `${remaining} proposition${remaining > 1 ? "s" : ""} restante${remaining > 1 ? "s" : ""} sur ${max}` : "Plus de proposition possible : vous pouvez encore accepter le prix affiché.";
