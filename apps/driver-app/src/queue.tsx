import { useEffect, useState } from "react";
import { View } from "react-native";
import { api, ApiError } from "./api";
import { c } from "./theme";
import { Btn, Card, Cond, Display, Slab } from "./ui";

/**
 * File d'attente aux aéroports : le chauffeur dans la zone de l'aéroport rejoint la file d'un appui (le serveur vérifie sa
 * position) et voit sa place. Les courses qui partent de l'aéroport dans moins de 30 min sont proposées dans l'ordre de la
 * file ; laisser passer ne fait pas perdre sa place.
 */
type State = { enabled: boolean; offerSec: number; here: { zone: string; label: string } | null; entry: { zone: string; label: string; position: number; total: number } | null };
type Notify = (msg: string, tone?: "ok" | "bad") => void;

export function QueueCard({ notify }: { notify: Notify }) {
  const [s, setS] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api<State>("/driver/queue").then(setS).catch(() => {});
  useEffect(() => { void load(); const id = setInterval(load, 10000); return () => clearInterval(id); }, []);
  if (!s?.enabled || (!s.entry && !s.here)) return null;
  async function act(path: string, body: unknown, ok: string) {
    setBusy(true);
    try { await api(path, body); notify(ok, "ok"); } catch (e: any) { notify(e instanceof ApiError ? e.message : "Réseau indisponible"); }
    finally { setBusy(false); void load(); }
  }
  if (s.entry) {
    return (
      <Card style={{ marginTop: 12 }}>
        <Cond size={12} color={c.muted}>File d'attente · {s.entry.label}</Cond>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14, marginTop: 4 }}>
          <Display size={56} color={c.red} shadow={c.ink}>{s.entry.position}</Display>
          <View style={{ flex: 1 }}>
            <Slab size={16} color={c.ink} shadow={null}>{s.entry.position === 1 ? "Vous êtes le prochain" : `Votre place sur ${s.entry.total}`}</Slab>
            <Cond size={12} color={c.muted}>Une course au départ de l'aéroport vous est proposée à votre tour ; vous avez {s.offerSec} s pour la prendre. Laisser passer ne vous fait pas perdre votre place.</Cond>
          </View>
        </View>
        <View style={{ marginTop: 10 }}><Btn label={busy ? "…" : "Quitter la file"} onPress={() => act("/driver/queue/leave", {}, "Vous avez quitté la file")} disabled={busy} /></View>
      </Card>
    );
  }
  return (
    <Card style={{ marginTop: 12 }}>
      <Slab size={15} color={c.ink} shadow={null}>Vous êtes à {s.here!.label}</Slab>
      <Cond size={12} color={c.muted}>Rejoignez la file d'attente : les courses au départ de l'aéroport sont proposées dans l'ordre d'arrivée.</Cond>
      <View style={{ marginTop: 10 }}><Btn label={busy ? "…" : "Rejoindre la file"} color={c.yel} onPress={() => act("/driver/queue/join", { zone: s.here!.zone }, "Vous êtes dans la file")} disabled={busy} /></View>
    </Card>
  );
}
