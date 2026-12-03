import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { api } from "./api";
import { c, font } from "./theme";
import { Card, Cond, Slab } from "./ui";

/**
 * « Mon carnet de route » : chaque course terminée est un ticket HopCab avec trois tampons (Horaire, Suivi, Client) et des
 * étoiles. Toucher un tampon montre ce qu'il contient et, s'il manque quelque chose, le conseil. Présentation propre à HopCab
 * (style affiche rétro). Le chauffeur voit sa note et ses courses, pas le classement des autres ; aucune sanction automatique.
 */
type Item = { key: string; stamp: string; label: string; ok: boolean; points: number; detail?: string; advice?: string };
type Stamp = { key: string; label: string; points: number; max: number };
type Ev = { rideId: string; ref: number; pickupAt: string; pickup: string; dropoff: string; score: number; stars: number; stamps: Stamp[]; items: Item[] };
type Data = { windowDays: number; note: number | null; rides: number; last: Ev[] };

const when = (d: string) => new Date(d).toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const starText = (n: number) => "★".repeat(n) + "☆".repeat(3 - n);
const pts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(".", ","));
/** Tampon plein : vert ; entamé : jaune ; vide : rouge. */
const stampColor = (s: Stamp) => (s.points >= s.max ? c.ok : s.points > 0 ? c.yel : c.red);

function StampMark({ s, rot, on, onPress }: { s: Stamp; rot: number; on: boolean; onPress: () => void }) {
  const col = stampColor(s);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Tampon ${s.label} : ${pts(s.points)} sur ${s.max}`}
      style={{ alignItems: "center", justifyContent: "center", width: 86, height: 62, borderWidth: on ? 3.5 : 2.5, borderColor: col, borderRadius: 8, borderStyle: s.points >= s.max ? "solid" : "dashed", transform: [{ rotate: `${rot}deg` }], backgroundColor: on ? c.white : "transparent" }}>
      <Cond size={13} color={col}>{s.label.toUpperCase()}</Cond>
      <Slab size={18} color={col} shadow={null}>{pts(s.points)}/{s.max}</Slab>
    </Pressable>
  );
}

function Ticket({ e }: { e: Ev }) {
  const [stamp, setStamp] = useState<string | null>(null);
  const its = e.items.filter((i) => i.stamp === stamp);
  return (
    <View style={{ marginTop: 12, borderWidth: 2.5, borderColor: c.ink, borderRadius: 10, backgroundColor: c.cream, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 10, paddingVertical: 6, backgroundColor: c.ink }}>
        <Cond size={13} color={c.cream}>TICKET R-{e.ref} · {when(e.pickupAt)}</Cond>
        <Text style={{ color: c.yel, fontSize: 18, letterSpacing: 2 }} accessibilityLabel={`${e.stars} étoile(s) sur 3`}>{starText(e.stars)}</Text>
      </View>
      <View style={{ borderTopWidth: 0, borderBottomWidth: 2, borderStyle: "dashed", borderColor: c.ink, flexDirection: "row", justifyContent: "space-around", paddingVertical: 12 }}>
        {e.stamps.map((s, i) => <StampMark key={s.key} s={s} rot={[-6, 3, -2][i] ?? 0} on={stamp === s.key} onPress={() => setStamp(stamp === s.key ? null : s.key)} />)}
      </View>
      {stamp ? (
        <View style={{ padding: 10, gap: 8 }}>
          {its.map((i) => (
            <View key={i.key}>
              <Text style={{ color: i.ok ? c.ink : c.red, fontWeight: "700" }}>{i.ok ? "● " : "○ "}{i.label}{i.detail ? <Text style={{ color: c.muted, fontWeight: "400" }}> — {i.detail}</Text> : null}</Text>
              {i.advice ? <Text style={{ color: c.ink, fontSize: 13, marginTop: 2 }}>→ {i.advice}</Text> : null}
            </View>
          ))}
        </View>
      ) : (
        <Text style={{ color: c.muted, fontSize: 12, padding: 8, textAlign: "center" }}>{e.pickup} → {e.dropoff} · touchez un tampon</Text>
      )}
    </View>
  );
}

export function EvaluationsCard() {
  const [d, setD] = useState<Data | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { api<Data>("/driver/evaluations").then(setD).catch(() => {}); }, []);
  if (!d) return null;
  return (
    <Card>
      <Slab size={15} color={c.ink} shadow={null}>Mon carnet de route</Slab>
      <Text style={{ color: c.muted, fontSize: 13, marginTop: 4 }}>
        Trois tampons par course : Horaire, Suivi, Client. Votre note des {d.windowDays} derniers jours décide de l'ordre d'appel des sauveteurs.
      </Text>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, marginTop: 10 }}>
        <Slab size={34} color={d.note == null ? c.muted : d.note >= 90 ? c.ok : d.note >= 60 ? c.ink : c.red} shadow={null}>{d.note == null ? "—" : String(d.note)}</Slab>
        <Text style={{ color: c.ink, fontFamily: font.cond }}>/ 100 · {d.rides} ticket(s)</Text>
      </View>
      {!d.last.length && <Text style={{ color: c.muted, marginTop: 6 }}>Pas encore de ticket : il arrive à la fin de votre première course.</Text>}
      {(all ? d.last : d.last.slice(0, 3)).map((e) => <Ticket key={e.rideId} e={e} />)}
      {d.last.length > 3 && (
        <Pressable onPress={() => setAll(!all)} accessibilityRole="button" style={{ marginTop: 10, alignSelf: "center" }}>
          <Cond size={13} color={c.ink}>{all ? "Voir moins" : `Voir les ${d.last.length} tickets`}</Cond>
        </Pressable>
      )}
    </Card>
  );
}
