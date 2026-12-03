import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { api, ApiError } from "./api";
import { eurShort, timeOf } from "./format";
import { c } from "./theme";
import { Card, Chip, Cond, HoldButton, Slab } from "./ui";

/**
 * CliCab Loop (document 04) : enchaînement de courses compatibles proposé en haut du Radar. Proposition seulement :
 * le chauffeur prend tout d'un coup (tout ou rien), course par course plus bas, ou rien du tout. Aucune sanction.
 */
type Leg = { rideId: string; startAt: string; approachKm: number; waitMin: number; loadedKm: number; netCents: number; category: string; pickup: string; dropoff: string };
type Proposal = { enabled: boolean; from?: string; legs: Leg[]; totals: { legs: number; netCents: number; emptyKm: number; loadedKm: number; emptyRatePercent: number } };
type Notify = (msg: string, tone?: "ok" | "bad") => void;

export function LoopCard({ notify, onTaken, refreshKey }: { notify: Notify; onTaken: () => void; refreshKey?: number }) {
  const [p, setP] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api<Proposal>("/driver/loop").then(setP).catch(() => setP(null));
  useEffect(() => { void load(); const id = setInterval(load, 30000); return () => clearInterval(id); }, [refreshKey]);
  if (!p?.enabled || p.legs.length < 2) return null;
  async function takeAll() {
    setBusy(true);
    try {
      await api("/driver/loop/take", { rideIds: p!.legs.map((l) => l.rideId) });
      notify(`Enchaînement pris : ${p!.legs.length} missions, direction l'Agenda`, "ok");
      onTaken();
    } catch (e: any) { notify(e instanceof ApiError ? e.message : "Réseau indisponible"); }
    finally { setBusy(false); void load(); }
  }
  return (
    <Card style={{ marginTop: 12 }}>
      <Slab size={15} color={c.ink} shadow={null}>Enchaînement proposé</Slab>
      <Cond size={12} color={c.muted}>{p.from} · {p.totals.legs} courses · {eurShort(p.totals.netCents)} · {p.totals.emptyKm} km à vide estimés</Cond>
      <View style={{ marginTop: 8, gap: 6 }}>
        {p.legs.map((l, i) => (
          <View key={l.rideId} style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
            <Text style={{ color: c.ink, fontWeight: "700", width: 46 }}>{timeOf(l.startAt)}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.ink, fontSize: 13 }} numberOfLines={2}>{l.pickup} → {l.dropoff}</Text>
              <Cond size={11} color={c.muted}>{i === 0 && p.from === "depuis votre position" ? `approche ${l.approachKm} km` : `approche ${l.approachKm} km · attente ${l.waitMin} min`} · {eurShort(l.netCents)}</Cond>
            </View>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
        <Chip label={`${p.totals.loadedKm} km avec passager`} />
        <Chip label={`${p.totals.emptyRatePercent} % de km à vide`} color={c.yel} />
      </View>
      <Cond size={11} color={c.muted} style={{ marginTop: 6 }}>Estimation (distance à vol d'oiseau, vitesse moyenne). Tout ou rien : si une course vient d'être prise, rien n'est pris. Vous pouvez aussi les prendre une par une plus bas, ou ne rien prendre.</Cond>
      <View style={{ marginTop: 10 }}><HoldButton label={busy ? "…" : "Prendre l'enchaînement"} hint="Maintenir pour valider" onComplete={takeAll} disabled={busy} /></View>
    </Card>
  );
}
