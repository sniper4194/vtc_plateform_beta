import { useState } from "react";
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, Share, Text, View } from "react-native";
import { apiText } from "./api";
import { dayLabel, eurShort, hoursLabel, timeOf } from "./format";
import { c } from "./theme";
import { Btn, Card, Chip, Cond, Display, Slab } from "./ui";
import { useFetch } from "./useFetch";

type Notify = (text: string, tone?: "ok" | "bad") => void;
const PERIODS = [{ key: "day", label: "Jour" }, { key: "week", label: "Semaine" }, { key: "fortnight", label: "Quinzaine" }, { key: "month", label: "Mois" }];

function Row({ label, value, tone }: { label: string; value: string; tone?: "bad" | "ok" }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 10, borderBottomWidth: 1, borderColor: "#d9e0e7" }}>
      <Cond size={14} color={c.ink}>{label}</Cond>
      <Slab size={16} color={tone === "bad" ? c.red : c.ink} shadow={null}>{value}</Slab>
    </View>
  );
}

/** Onglet Revenus : net de la période, détail, rendement par heure de mission, jours, courses, export. */
export function Earnings({ notify }: { notify: Notify }) {
  const [period, setPeriod] = useState("fortnight");
  const [showDetails, setShowDetails] = useState(false);
  const q = useFetch<any>(`/driver/earnings?period=${period}`, 20000);
  const d = q.data;

  async function exportCsv() {
    try {
      const csv = await apiText(`/driver/earnings/csv?period=${period}`);
      if (Platform.OS === "web") {
        const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a"); a.href = url; a.download = "mes-revenus.csv"; a.click(); URL.revokeObjectURL(url);
      } else await Share.share({ title: "Mes revenus", message: csv });
      notify("Export prêt", "ok");
    } catch (e: any) { notify(e.message); }
  }

  const max = Math.max(1, ...(d?.days ?? []).map((x: any) => Math.abs(x.cents)));
  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} refreshControl={<RefreshControl refreshing={false} onRefresh={q.reload} tintColor={c.onSky} />}>
      <Display size={32}>Revenus</Display>
      <View style={{ flexDirection: "row", gap: 6 }}>
        {PERIODS.map((p) => {
          const selected = period === p.key;
          return (
            <Pressable
              key={p.key}
              onPress={() => { setPeriod(p.key); setShowDetails(false); }}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={{ flex: 1, minHeight: 42, borderRadius: 21, borderWidth: 1, borderColor: selected ? c.blue : c.line, backgroundColor: selected ? c.tabActive : c.cream, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}
            >
              <Text numberOfLines={1} style={{ color: selected ? c.tabActiveText : c.ink, fontSize: 13, fontWeight: selected ? "700" : "600" }}>{p.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {!d ? <ActivityIndicator color={c.onSky} style={{ marginTop: 40 }} /> : (
        <>
          <Card>
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: c.accent, marginBottom: 8 }} />
            <Text style={{ color: c.muted, fontSize: 13, fontWeight: "600" }}>Net de la période</Text>
            <Display size={40} color={c.ink}>{eurShort(d.totals.netCents)}</Display>
            <Text style={{ color: c.muted, fontSize: 13, lineHeight: 19, fontWeight: "600" }}>{d.totals.rides} course(s){d.upcomingRides ? ` · à venir : ${eurShort(d.upcomingCents)} (${d.upcomingRides})` : ""}</Text>
          </Card>

          <Card>
            <Row label="Courses" value={eurShort(d.totals.ridesCents)} />
            <Row label="Indemnités d'annulation" value={`+ ${eurShort(d.totals.compensationCents)}`} />
            {d.totals.referralCents > 0 && <Row label="Primes de parrainage" value={`+ ${eurShort(d.totals.referralCents)}`} />}
            <Row label="Pénalités" value={d.totals.penaltyCents ? `− ${eurShort(d.totals.penaltyCents)}` : eurShort(0)} tone={d.totals.penaltyCents ? "bad" : undefined} />
          </Card>

          <Card>
            <Cond size={13} color={c.muted}>Rendement des missions</Cond>
            <Display size={30} color={c.blue}>{d.totals.netPerMissionHourCents != null ? `${eurShort(d.totals.netPerMissionHourCents)} / h` : "—"}</Display>
            <Cond size={12} color={c.muted}>{hoursLabel(d.totals.missionHours)} de mission{d.totals.avgPerRideCents != null ? ` · ${eurShort(d.totals.avgPerRideCents)} par course` : ""}</Cond>
            <Cond size={11} color={c.muted}>Heures de mission : de la mise en route à la fin de la course. Le temps en ligne sans mission n'est pas compté.</Cond>
          </Card>

          <Pressable
            onPress={() => setShowDetails((value) => !value)}
            accessibilityRole="button"
            accessibilityState={{ expanded: showDetails }}
            style={{ minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: c.line, backgroundColor: c.cream, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 }}
          >
            <Text style={{ color: c.blue, fontSize: 14, fontWeight: "700" }}>{showDetails ? "Masquer le détail" : "Voir le détail et exporter"}</Text>
          </Pressable>

          {showDetails && (
            <>
            {d.days.length > 0 && (
              <Card>
                <Cond size={13} color={c.muted}>Par jour</Cond>
                {d.days.map((x: any) => (
                  <View key={x.day} style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8 }}>
                    <View style={{ width: 84 }}><Cond size={12} color={c.ink}>{dayLabel(x.day)}</Cond></View>
                    <View style={{ flex: 1, height: 14, backgroundColor: "#e6ecf2", borderRadius: 7, overflow: "hidden" }}>
                      <View style={{ width: `${Math.max(4, (Math.abs(x.cents) / max) * 100)}%`, height: "100%", backgroundColor: x.cents < 0 ? c.red : c.blue, borderRadius: 7 }} />
                    </View>
                    <View style={{ width: 80, alignItems: "flex-end" }}><Cond size={12} color={c.ink}>{eurShort(x.cents)}</Cond></View>
                  </View>
                ))}
              </Card>
            )}
  
            {d.rides.length > 0 && (
              <Card>
                <Cond size={13} color={c.muted}>Courses</Cond>
                {d.rides.map((r: any) => (
                  <View key={r.rideId} style={{ paddingVertical: 10, borderBottomWidth: 1, borderColor: "#d9e0e7" }}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                      <Cond size={12} color={c.muted}>R-{r.ref} · {dayLabel(r.at.slice(0, 10))} {timeOf(r.at)}</Cond>
                      <Slab size={16} color={c.ink} shadow={null}>{eurShort(r.netCents)}</Slab>
                    </View>
                    <Cond size={12} color={c.ink}>{r.route}</Cond>
                    {r.clientCents != null && <Cond size={11} color={c.muted}>Prix client {eurShort(r.clientCents)} · commission {eurShort(r.commissionCents)}</Cond>}
                  </View>
                ))}
              </Card>
            )}
            {d.rides.length === 0 && <Card><Slab size={15} color={c.ink} shadow={null}>Aucune course terminée sur cette période.</Slab></Card>}
            <Btn label="Exporter pour mon comptable (CSV)" onPress={exportCsv} />
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}
