import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { api, ApiError } from "./api";
import { eurShort } from "./format";
import { c, font } from "./theme";
import { Btn, Card, Chip, Cond, Slab } from "./ui";

/**
 * CliCab Intent (document 04) : préférences déclarées par le chauffeur, effaçables. Elles mettent en avant des courses dans
 * le Radar (« ★ Pour vous ») ; elles ne cachent rien, ne changent pas le dispatch et ne servent jamais à sanctionner.
 */
type Notify = (msg: string, tone?: "ok" | "bad") => void;
type IntentData = { startTime: string | null; endTime: string | null; endZone: string | null; kinds: string[]; dailyTargetEuros: number | null; zones: { code: string; label: string }[]; today: { plannedCents: number; targetCents: number | null } };

const KIND_LABEL: Record<string, string> = { AIRPORT: "Aéroport", STATION: "Gare", CITY: "Ville" };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const input = { fontFamily: font.slab, fontSize: 16, color: c.ink, paddingVertical: 6, borderBottomWidth: 2.5, borderColor: c.ink, minWidth: 70, textAlign: "center" as const };

function Toggle({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}><Chip label={on ? `✓ ${label}` : label} color={on ? c.yel : c.cream} /></Pressable>;
}

export function IntentCard({ notify }: { notify: Notify }) {
  const [d, setD] = useState<IntentData | null>(null);
  const [start, setStart] = useState(""); const [end, setEnd] = useState("");
  const [zone, setZone] = useState<string | null>(null);
  const [kinds, setKinds] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const fill = (x: IntentData) => { setD(x); setStart(x.startTime ?? ""); setEnd(x.endTime ?? ""); setZone(x.endZone); setKinds(x.kinds); setTarget(x.dailyTargetEuros == null ? "" : String(x.dailyTargetEuros)); };
  useEffect(() => { api<IntentData>("/driver/intent").then(fill).catch(() => {}); }, []);

  async function save() {
    if ((start || end) && !(HHMM.test(start) && HHMM.test(end))) return notify("Horaires au format 08:00 et 18:00");
    const t = target.trim() ? Number(target.replace(",", ".")) : null;
    if (t != null && !(Number.isInteger(t) && t >= 0 && t <= 5000)) return notify("Objectif en euros, nombre entier");
    setBusy(true);
    try {
      await api("/driver/intent", { startTime: start || null, endTime: end || null, endZone: zone, kinds, dailyTargetEuros: t });
      fill(await api<IntentData>("/driver/intent"));
      notify("Préférences enregistrées : les courses qui vous correspondent sont signalées dans le Radar", "ok");
    } catch (e: any) { notify(e instanceof ApiError ? e.message : "Réseau indisponible"); } finally { setBusy(false); }
  }
  async function erase() {
    setBusy(true);
    try { await api("/driver/intent", undefined, "DELETE"); fill(await api<IntentData>("/driver/intent")); notify("Préférences effacées", "ok"); }
    catch (e: any) { notify(e instanceof ApiError ? e.message : "Réseau indisponible"); } finally { setBusy(false); }
  }

  return (
    <Card>
      <Slab size={15} color={c.ink} shadow={null}>Mes préférences</Slab>
      <Text style={{ color: c.muted, fontSize: 13, marginTop: 4 }}>Facultatif. Les courses qui vous correspondent sont signalées « ★ Pour vous » dans le Radar. Vous voyez toujours toutes les courses et restez libre de refuser : aucune sanction.</Text>
      <Cond size={12} color={c.muted} style={{ marginTop: 12 }}>Horaires</Cond>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <TextInput style={input} value={start} onChangeText={setStart} placeholder="08:00" placeholderTextColor="#9a9ab0" maxLength={5} accessibilityLabel="Début de journée" />
        <Text style={{ color: c.ink }}>à</Text>
        <TextInput style={input} value={end} onChangeText={setEnd} placeholder="18:00" placeholderTextColor="#9a9ab0" maxLength={5} accessibilityLabel="Fin de journée" />
      </View>
      <Cond size={12} color={c.muted} style={{ marginTop: 12 }}>Types de courses préférés</Cond>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
        {Object.keys(KIND_LABEL).map((k) => <Toggle key={k} label={KIND_LABEL[k]} on={kinds.includes(k)} onPress={() => setKinds(kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k])} />)}
      </View>
      <Cond size={12} color={c.muted} style={{ marginTop: 12 }}>Finir ma journée vers</Cond>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
        {(d?.zones ?? []).map((z) => <Toggle key={z.code} label={z.label} on={zone === z.code} onPress={() => setZone(zone === z.code ? null : z.code)} />)}
      </View>
      <Cond size={12} color={c.muted} style={{ marginTop: 12 }}>Objectif du jour (€ net, indicatif)</Cond>
      <TextInput style={{ ...input, alignSelf: "flex-start" }} value={target} onChangeText={setTarget} placeholder="250" placeholderTextColor="#9a9ab0" keyboardType="number-pad" maxLength={4} accessibilityLabel="Objectif du jour en euros" />
      <View style={{ flexDirection: "row", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
        <Btn label={busy ? "…" : "Enregistrer"} color={c.yel} onPress={save} disabled={busy} />
        <Btn label="Tout effacer" onPress={erase} disabled={busy} />
      </View>
    </Card>
  );
}

/** Bandeau du Radar : objectif du jour (missions du jour déjà acceptées). Indicatif, jamais garanti. */
export function TargetBar() {
  const [t, setT] = useState<IntentData["today"] | null>(null);
  useEffect(() => { const load = () => api<IntentData>("/driver/intent").then((x) => setT(x.today)).catch(() => {}); void load(); const id = setInterval(load, 30000); return () => clearInterval(id); }, []);
  if (!t?.targetCents) return null;
  const frac = Math.min(1, t.plannedCents / t.targetCents);
  return (
    <View style={{ backgroundColor: c.cream, borderWidth: 2.5, borderColor: c.ink, borderRadius: 12, padding: 10, marginTop: 10 }}>
      <Cond size={12} color={c.ink}>Objectif du jour · {eurShort(t.plannedCents)} prévus sur {eurShort(t.targetCents)}</Cond>
      <View style={{ height: 8, backgroundColor: "#e2dcc8", borderRadius: 4, marginTop: 6, overflow: "hidden" }}>
        <View style={{ width: `${Math.round(frac * 100)}%`, height: 8, backgroundColor: frac >= 1 ? "#0a8f5b" : c.yel }} />
      </View>
    </View>
  );
}
