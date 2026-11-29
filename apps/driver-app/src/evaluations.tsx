import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { api } from "./api";
import { c, font } from "./theme";
import { Card, Chip, Cond, Slab } from "./ui";

/**
 * « Ma qualité de service » : note interne du chauffeur (moyenne des évaluations de la période) et détail de SES dernières
 * courses, point par point. Il ne voit pas le classement des autres (choix de l'utilisateur). Aucune sanction automatique.
 */
type Item = { key: string; label: string; ok: boolean; points: number; detail?: string };
type Ev = { rideId: string; ref: number; pickupAt: string; pickup: string; dropoff: string; score: number; grade: string; gradeLabel: string; items: Item[] };
type Data = { windowDays: number; note: number | null; rides: number; last: Ev[] };

const gradeColor = (g: string) => (g === "EXCELLENT" ? c.ok : g === "OK" ? c.yel : c.red);
const when = (d: string) => new Date(d).toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function EvaluationsCard() {
  const [d, setD] = useState<Data | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { api<Data>("/driver/evaluations").then(setD).catch(() => {}); }, []);
  if (!d) return null;
  return (
    <Card>
      <Slab size={15} color={c.ink} shadow={null}>Ma qualité de service</Slab>
      <Text style={{ color: c.muted, fontSize: 13, marginTop: 4 }}>
        Chaque course terminée est évaluée sur quelques points simples. Votre note ({d.windowDays} derniers jours) fixe l'ordre d'appel des sauveteurs.
      </Text>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, marginTop: 10 }}>
        <Slab size={34} color={d.note == null ? c.muted : d.note >= 90 ? c.ok : d.note >= 60 ? c.ink : c.red} shadow={null}>{d.note == null ? "—" : String(d.note)}</Slab>
        <Text style={{ color: c.ink, fontFamily: font.cond }}>/ 100 · {d.rides} course(s)</Text>
      </View>
      {!d.last.length && <Text style={{ color: c.muted, marginTop: 6 }}>Pas encore de course évaluée.</Text>}
      {d.last.map((e) => (
        <Pressable key={e.rideId} onPress={() => setOpen(open === e.rideId ? null : e.rideId)} accessibilityRole="button" style={{ marginTop: 10, borderTopWidth: 1.5, borderColor: c.ink, paddingTop: 8 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Cond size={13} color={c.ink}>R-{e.ref} · {when(e.pickupAt)}</Cond>
            <Chip label={`${e.gradeLabel} · ${e.score}`} color={gradeColor(e.grade)} text={e.grade === "OK" ? c.ink : c.cream} />
          </View>
          {open === e.rideId && (
            <View style={{ marginTop: 6 }}>
              <Text style={{ color: c.muted, fontSize: 12 }} numberOfLines={1}>{e.pickup} → {e.dropoff}</Text>
              {e.items.map((i) => (
                <View key={i.key} style={{ flexDirection: "row", gap: 8, marginTop: 6, alignItems: "flex-start" }}>
                  <Text style={{ fontSize: 16, color: i.ok ? c.ok : i.points > 0 ? c.org : c.red }}>{i.ok ? "✔" : i.points > 0 ? "◐" : "✖"}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: i.ok ? c.ink : c.red, fontWeight: "700" }}>{i.label}</Text>
                    {i.detail ? <Text style={{ color: c.muted, fontSize: 12 }}>{i.detail}</Text> : null}
                  </View>
                </View>
              ))}
            </View>
          )}
        </Pressable>
      ))}
    </Card>
  );
}
