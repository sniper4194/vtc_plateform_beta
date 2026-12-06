import type { ReactNode } from "react";
import { DeadlinesScreen } from "./deadlines";
import { IdentityScreen } from "./identity";
import { IncidentScreen } from "./incident";
import { CostNote, RescueCard, RescuePicker } from "./rescue";
import { SwapBoard, SwapControl } from "./swap";
import { LostItemsCard } from "./lostItems";
import { ReferralCard } from "./referral";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Linking, Pressable, RefreshControl, ScrollView, SectionList, Switch, Text, View } from "react-native";
import { api, ApiError } from "./api";
import { countdown, equipHint, rangeColor, VEHICLE_NEED_KEYS, WOMEN_COLOR, womenHint, eurShort, NEED_LABEL, needLabels, flightLabel, fuseFraction, groupByDay, isCancelled, NEXT_ACTION, STATUS_LABEL, stepIndex, STEPS, timeOf } from "./format";
import { c } from "./theme";
import { Btn, Card, Chip, Cond, Display, Fuse, HoldButton, Slab, ThemePickerButton, ThemeToggle } from "./ui";
import { OnBoardPaymentModal, paymentBody, type OnBoardPayment } from "./onBoardPayment";
import { useFetch } from "./useFetch";
import { BidBox } from "./BidBox";
import { getPushState, onPushState, pushStateText, registerPushToken, type PushState } from "./driverNotifications";
import { IntentCard, TargetBar } from "./intent";
import { EvaluationsCard } from "./evaluations";
import { PayoutsCard } from "./payouts";
import { DocumentsCard } from "./documents";
import { LoopCard } from "./loop";
import { QueueCard } from "./queue";
import { DriverHomeMap } from "./DriverHomeMap";
import { ACCOUNT_TILES, accountBanner, accountRows, type AccountPage } from "./accountMenu";

type Notify = (text: string, tone?: "ok" | "bad") => void;

function Route({ from, to }: { from: string; to: string }) {
  return (
    <View style={{ flexDirection: "row", gap: 12, marginVertical: 8 }}>
      <View style={{ alignItems: "center", paddingTop: 4 }}>
        <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: c.red, borderWidth: 2.5, borderColor: c.ink }} />
        <View style={{ flex: 1, width: 0, borderLeftWidth: 3, borderColor: c.ink, borderStyle: "dashed", marginVertical: 2 }} />
        <View style={{ width: 15, height: 15, backgroundColor: c.blue, borderWidth: 2.5, borderColor: c.ink, transform: [{ rotate: "45deg" }] }} />
      </View>
      <View style={{ flex: 1, gap: 14 }}>
        <Text2>{from}</Text2>
        <Text2>{to}</Text2>
      </View>
    </View>
  );
}
const Text2 = ({ children }: { children: string }) => <Slab size={15} color={c.ink} shadow={null} style={{ lineHeight: 20 }}>{children}</Slab>;

function Header({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={{ minHeight: 72, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 14, paddingBottom: 10 }}>
      <Display size={32}>{title}</Display>
      {right}
    </View>
  );
}

/* ------------------------------ CAP (accueil) ------------------------------ */
export function Cap({ goRadar, onQuit, notify, openMission, openMessages, dark, onToggleTheme, onChooseTheme }: { goRadar: () => void; onQuit: () => void; notify: Notify; openMission: (id: string) => void; openMessages: () => void; dark: boolean; onToggleTheme: () => void; onChooseTheme: () => void }) {
  const me = useFetch<any>("/driver/me", 15000);
  // Mission en cours : reprise en un geste depuis la carte (sinon elle n'est plus accessible depuis l'accueil).
  const home = useFetch<any>("/driver/home", 15000);
  const [busy, setBusy] = useState(false);
  const [showId, setShowId] = useState(false);
  const [showDl, setShowDl] = useState(false);
  const deadlines = useFetch<any[]>("/driver/deadlines", 60000);
  const online = me.data?.availability === "AVAILABLE";
  const active = me.data?.status === "ACTIVE";
  async function toggle() {
    if (!active) return notify(me.data?.status === "SUSPENDED" ? "Votre compte est suspendu : contactez la tour de contrôle" : "Votre compte n'est pas encore validé : envoyez vos documents depuis l'onglet Compte", "bad");
    setBusy(true);
    try { await api("/driver/availability", { availability: online ? "SUSPENDED" : "AVAILABLE" }); await me.reload(); notify(online ? "Vous êtes hors ligne" : "Vous êtes en ligne", "ok"); }
    catch (e: any) { notify(e.message); if (e.code === "IDENTITY_CHECK_REQUIRED") setShowId(true); if (e.code === "DOCUMENTS_EXPIRED") setShowDl(true); } finally { setBusy(false); }
  }
  if (me.loading) return <View style={{ flex: 1, backgroundColor: c.ink, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={c.accent} /></View>;
  return (
    <View style={{ flex: 1, backgroundColor: c.homeBar }}>
      <View style={{ minHeight: 72, paddingHorizontal: 18, paddingVertical: 10, backgroundColor: c.homeBar, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline" }} accessibilityLabel="HopCab">
          <Text style={{ color: c.onFrame, fontSize: 24, fontWeight: "800", letterSpacing: -0.8 }}>Hop</Text>
          <Text style={{ color: c.accent, fontSize: 24, fontWeight: "800", letterSpacing: -0.8 }}>Cab</Text>
        </View>
        <Pressable
          testID="driver-availability-toggle"
          onPress={toggle}
          // Reste touchable quand le compte n'est pas validé : le chauffeur reçoit l'explication au lieu d'un bouton muet.
          disabled={busy}
          accessibilityRole="switch"
          accessibilityLabel={online ? "Passer hors ligne" : "Passer en ligne"}
          accessibilityHint={active ? undefined : "Compte non validé : affiche la raison"}
          accessibilityState={{ checked: online, disabled: busy }}
          style={{ minWidth: 128, minHeight: 48, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: online ? c.accent : c.tabIdle, backgroundColor: online ? "rgba(255,255,255,.08)" : "transparent", opacity: active ? 1 : 0.6, alignItems: "center", justifyContent: "center" }}
        >
          {busy ? <ActivityIndicator color={c.accent} /> : <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: online ? "#39ef75" : "#8a98a6" }} />
            <Text style={{ color: c.onFrame, fontSize: 15, fontWeight: "700" }}>{online ? "En ligne" : "Hors ligne"}</Text>
          </View>}
        </Pressable>
      </View>

      <View style={{ flex: 1, overflow: "hidden" }}>
        <DriverHomeMap dark={dark} />
        <View style={{ position: "absolute", left: 16, right: 74, bottom: 14, minHeight: 52, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: "rgba(255,255,255,.14)", backgroundColor: "rgba(11,42,74,.90)", flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: online ? "#39ef75" : "#8a98a6", alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: c.homeBar, fontSize: 14, fontWeight: "800" }}>{online ? "✓" : "—"}</Text>
          </View>
          <Text style={{ flex: 1, color: c.onFrame, fontSize: 14, lineHeight: 19, fontWeight: "600" }}>{online ? "Prêt à recevoir des courses" : "Passez en ligne pour recevoir des courses"}</Text>
        </View>
      </View>
      {home.data?.liveRideId && (
        <Pressable onPress={() => openMission(home.data.liveRideId)} accessibilityRole="button" accessibilityLabel="Reprendre la mission en cours"
          style={{ position: "absolute", left: 20, right: 20, top: active ? 130 : 186, padding: 14, borderRadius: 16, backgroundColor: c.red }}>
          <Text style={{ color: c.cream, fontSize: 15, fontWeight: "900", textAlign: "center" }}>Mission en cours · toucher pour la reprendre →</Text>
        </Pressable>
      )}
      {!active && (
        <View style={{ position: "absolute", left: 20, right: 20, top: 130, padding: 14, borderRadius: 16, backgroundColor: c.red }}>
          <Text style={{ color: c.cream, fontSize: 14, fontWeight: "800", textAlign: "center" }}>Compte {me.data?.status === "SUSPENDED" ? "suspendu" : "en cours de validation"}</Text>
        </View>
      )}
      {showDl && <DeadlinesScreen onClose={() => setShowDl(false)} />}
      {showId && <IdentityScreen notify={notify} onClose={() => setShowId(false)} onChanged={() => me.reload()} />}
    </View>
  );
}

/* ------------------------------ COMPTE ------------------------------ */
/**
 * Onglet « Compte » (choix de l'utilisateur) : l'accueil est désormais la carte ; tout ce que
 * l'ancien accueil contenait revient ici, pour que rien ne disparaisse : messages, thème, notifications, carnet de route,
 * versements, préférences, équipements, documents, identité, incident, échéances, objets oubliés, sauveteurs, parrainage,
 * déconnexion.
 */
export function Compte({ goRadar, onQuit, notify, openMission, openMessages, dark, onToggleTheme, onChooseTheme }: { goRadar: () => void; onQuit: () => void; notify: Notify; openMission: (id: string) => void; openMessages: () => void; dark: boolean; onToggleTheme: () => void; onChooseTheme: () => void }) {
  const me = useFetch<any>("/driver/me", 15000);
  const home = useFetch<any>("/driver/home");
  const [page, setPage] = useState<AccountPage | null>(null);
  const [showId, setShowId] = useState(false);
  const [showDl, setShowDl] = useState(false);
  const [showInc, setShowInc] = useState(false);
  const deadlines = useFetch<any[]>("/driver/deadlines", 60000);
  const identity = useFetch<any>("/driver/identity", 20000);
  // Ce qui demande une réponse rapide reste visible sur le sommaire (bandeau et pastilles), même sans ouvrir la page.
  const rescue = useFetch<any[]>("/driver/rescue/incoming", 5000);
  const lost = useFetch<any[]>("/driver/lost-items", 30000);

  // Bouton « retour » d'Android : revient au sommaire au lieu de quitter l'application.
  useEffect(() => {
    if (!page) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => { setPage(null); return true; });
    return () => sub.remove();
  }, [page]);

  if (me.loading) return <ActivityIndicator color={c.onSky} style={{ marginTop: 80 }} />;
  const v = me.data?.vehicles?.[0];
  const fatigue = home.data?.fatigue;

  function open(key: AccountPage) {
    // Identité, échéances et incident ont déjà leur propre écran plein.
    if (key === "identite") return setShowId(true);
    if (key === "echeances") return setShowDl(true);
    if (key === "incident") return setShowInc(true);
    setPage(key);
  }

  const modals = (
    <>
      {showInc && <IncidentScreen notify={notify} onClose={() => setShowInc(false)} />}
      {showDl && <DeadlinesScreen onClose={() => setShowDl(false)} />}
      {showId && <IdentityScreen notify={notify} onClose={() => setShowId(false)} onChanged={() => { identity.reload(); me.reload(); }} />}
    </>
  );

  if (page) {
    const tile = ACCOUNT_TILES.find((t) => t.key === page)!;
    return (
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10, borderBottomWidth: 1, borderColor: c.line }}>
          <Pressable onPress={() => setPage(null)} accessibilityRole="button" accessibilityLabel="Retour au compte" hitSlop={10}
            style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: c.line, backgroundColor: c.cream }}>
            <Text style={{ color: c.ink, fontSize: 15, fontWeight: "700" }}>← Compte</Text>
          </Pressable>
          <Text accessibilityRole="header" style={{ flex: 1, color: c.onSky, fontSize: 20, fontWeight: "800" }} numberOfLines={1}>{tile.label}</Text>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
          {page === "documents" && <DocumentsCard notify={notify} />}
          {page === "equipements" && (
            <>
              {v ? <View style={{ alignItems: "flex-start" }}><Chip label={`${v.make} ${v.model} · ${v.plate}`} /></View> : null}
              <EquipmentCard me={me} notify={notify} />
            </>
          )}
          {page === "gains" && (
            <>
              <Card color={c.yel}>
                <Cond size={14}>Gains de la quinzaine · net</Cond>
                <Display size={40} color={c.ink}>{home.data ? eurShort(home.data.fortnightEarningsCents) : "—"}</Display>
              </Card>
              <View style={{ flexDirection: "row", gap: 12 }}>
                <Card color={c.cream} style={{ flex: 1 }} onPress={goRadar}>
                  <Cond size={12} color={c.muted}>À l'horizon →</Cond>
                  <Display size={30} color={c.ink} shadow={null}>{home.data ? eurShort(home.data.potentialCents) : "—"}</Display>
                  <Cond size={12} color={c.muted}>{home.data?.pendingOffers ?? 0} offre(s)</Cond>
                </Card>
                <Card color={c.cream} style={{ flex: 1 }}>
                  <Cond size={12} color={c.muted}>Au programme</Cond>
                  <Display size={30} color={c.blue} shadow={null}>{home.data?.upcomingRides ?? "—"}</Display>
                  <Cond size={12} color={c.muted}>mission(s)</Cond>
                </Card>
              </View>
              {fatigue?.maxMinutes > 0 && fatigue.minutes24h >= fatigue.maxMinutes * 0.8 && (
                <Card color={fatigue.minutes24h >= fatigue.maxMinutes ? c.red : c.yel}>
                  <Slab size={16} color={fatigue.minutes24h >= fatigue.maxMinutes ? c.cream : c.ink} shadow={null}>
                    {fatigue.minutes24h >= fatigue.maxMinutes ? "Temps de repos" : "Pensez au repos"}
                  </Slab>
                  <Cond size={12} color={fatigue.minutes24h >= fatigue.maxMinutes ? c.cream : c.ink}>
                    {`${Math.floor(fatigue.minutes24h / 60)} h ${String(fatigue.minutes24h % 60).padStart(2, "0")} de mission sur 24 h (maximum ${fatigue.maxMinutes / 60} h). Au-delà, plus aucune mission ne vous est proposée.`}
                  </Cond>
                </Card>
              )}
              <PayoutsCard notify={notify} />
            </>
          )}
          {page === "carnet" && <EvaluationsCard />}
          {page === "preferences" && <IntentCard notify={notify} />}
          {page === "objets" && (
            <>
              <LostItemsCard notify={notify} />
              {!(lost.data ?? []).some((l) => l.status === "OPEN") && <Card><Cond size={13} color={c.muted}>Aucun objet oublié à traiter. Un voyageur peut en signaler un pendant 7 jours après la course : il apparaîtra ici.</Cond></Card>}
            </>
          )}
          {page === "sauveteurs" && <RescueCard notify={notify} onAccepted={(id) => { setPage(null); openMission(id); }} />}
          {page === "parrainage" && <ReferralCard notify={notify} />}
          {page === "reglages" && (
            <>
              <Card>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <View style={{ flex: 1 }}>
                    <Slab size={15} color={c.ink} shadow={null}>Mode {dark ? "sombre" : "clair"}</Slab>
                    <Cond size={12} color={c.muted}>Toucher la lune pour changer</Cond>
                  </View>
                  <ThemeToggle dark={dark} onToggle={onToggleTheme} />
                </View>
              </Card>
              <ThemePickerButton onPress={onChooseTheme} color={c.blue} />
              <PushCard />
            </>
          )}
        </ScrollView>
        {modals}
      </View>
    );
  }

  const banner = accountBanner({
    rescueCalls: (rescue.data ?? []).length, liveRideId: home.data?.liveRideId ?? null, status: me.data?.status ?? null,
    fatigueMinutes: fatigue?.minutes24h ?? 0, fatigueMax: fatigue?.maxMinutes ?? 0,
  });
  const idTodo = !!identity.data && (identity.data.missing.length > 0 || identity.data.selfie?.mustVerify);
  const dlTodo = (deadlines.data ?? []).filter((d: any) => d.status === "EXPIRED" || d.status === "MISSING" || d.status === "SOON").length;
  const badge: Partial<Record<AccountPage, string>> = {
    ...(idTodo ? { identite: "!" } : {}),
    ...(me.data?.status && me.data.status !== "ACTIVE" ? { documents: "!" } : {}),
    ...(dlTodo ? { echeances: String(dlTodo) } : {}),
    ...((lost.data ?? []).some((l) => l.status === "OPEN") ? { objets: String((lost.data ?? []).filter((l) => l.status === "OPEN").length) } : {}),
    ...((rescue.data ?? []).length ? { sauveteurs: String((rescue.data ?? []).length) } : {}),
  };

  // Sommaire : accès regroupés en listes courtes, lisibles et défilables, sans grille de pictogrammes.
  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.muted, fontSize: 15, fontWeight: "600" }} numberOfLines={1}>Bonjour {me.data?.firstName},</Text>
          <Text accessibilityRole="header" style={{ color: c.onSky, fontSize: 28, fontWeight: "800", letterSpacing: -0.5 }}>Mon compte</Text>
        </View>
        <Pressable
          onPress={openMessages}
          accessibilityRole="button"
          accessibilityLabel={`Messages${home.data?.unreadNotifications ? `, ${home.data.unreadNotifications} non lus` : ""}`}
          style={{ minWidth: 48, height: 44, paddingHorizontal: 12, borderRadius: 22, borderWidth: 1, borderColor: home.data?.unreadNotifications ? c.red : c.line, backgroundColor: home.data?.unreadNotifications ? c.red : c.cream, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ color: home.data?.unreadNotifications ? c.cream : c.ink, fontSize: 13, fontWeight: "700" }}>{home.data?.unreadNotifications ? home.data.unreadNotifications : "Messages"}</Text>
        </Pressable>
      </View>

      {banner && (
        <Pressable accessibilityRole="button" onPress={() => banner.open === "mission" ? openMission(home.data.liveRideId) : open(banner.open)}
          style={{ backgroundColor: banner.kind === "tired" ? c.yel : banner.kind === "account" ? c.dblue : c.red, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14 }}>
          <Text style={{ color: banner.kind === "tired" ? c.ink : "#ffffff", fontSize: 14, fontWeight: "800" }}>{banner.text}</Text>
        </Pressable>
      )}

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 10, paddingBottom: 8 }}
        showsVerticalScrollIndicator={false}
      >
        {accountRows().map((row, groupIndex) => (
          <View key={groupIndex} style={{ backgroundColor: c.cream, borderRadius: 16, borderWidth: 1, borderColor: c.line, overflow: "hidden" }}>
            {row.map((t, itemIndex) => (
              <Pressable
                key={t.key}
                onPress={() => open(t.key)}
                accessibilityRole="button"
                accessibilityLabel={`${t.label}${badge[t.key] ? ", à traiter" : ""}`}
                style={({ pressed }) => ({
                  minHeight: 52,
                  paddingHorizontal: 16,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  borderTopWidth: itemIndex ? 1 : 0,
                  borderColor: c.line,
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <Text style={{ flex: 1, color: c.ink, fontSize: 15, fontWeight: "600" }}>{t.label}</Text>
                {badge[t.key] ? (
                  <View style={{ minWidth: 22, height: 22, borderRadius: 11, backgroundColor: c.red, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 }}>
                    <Text style={{ color: "#ffffff", fontSize: 11, fontWeight: "800" }}>{badge[t.key]}</Text>
                  </View>
                ) : null}
                <Text accessibilityElementsHidden style={{ color: c.muted, fontSize: 20, fontWeight: "400" }}>›</Text>
              </Pressable>
            ))}
          </View>
        ))}
      </ScrollView>

      <Pressable onPress={onQuit} accessibilityRole="button" style={{ alignSelf: "center", paddingVertical: 8, paddingHorizontal: 18 }}>
        <Text style={{ color: c.muted, fontSize: 14, fontWeight: "700", textDecorationLine: "underline" }}>Se déconnecter</Text>
      </Pressable>
      {modals}
    </View>
  );
}

/** Équipements : simple déclaration du chauffeur ; seuls les chauffeurs équipés reçoivent les courses qui en ont besoin. */
function EquipmentCard({ me, notify }: { me: { data: any; reload: () => Promise<any> | void }; notify: Notify }) {
  return (
    <Card>
      <Slab size={15} color={c.ink} shadow={null}>Mes équipements</Slab>
      <Text style={{ color: c.muted, fontSize: 13, marginTop: 4 }}>Cochez ce que vous avez à bord : vous recevez aussi les courses qui le demandent.</Text>
      <EquipRow label="Terminal de paiement par carte" hint="Courses payées à bord par le client" value={!!me.data?.cardTerminal} disabled={!me.data}
        onChange={async (enabled) => {
          try { await api("/driver/card-terminal", { enabled }); await me.reload(); notify(enabled ? "Terminal déclaré : courses payées à bord ouvertes" : "Terminal retiré", "ok"); }
          catch (e: any) { notify(e.message, "bad"); }
        }} />
      <EquipRow label="Je suis une conductrice (HopCab Women)" hint={womenHint(me.data)} value={!!me.data?.womanDeclared} disabled={!me.data}
        onChange={async (enabled) => {
          try { await api("/driver/women", { enabled }); await me.reload(); notify(enabled ? "Déclaration envoyée : la tour de contrôle va la valider" : "Déclaration retirée", "ok"); }
          catch (e: any) { notify(e.message, "bad"); }
        }} />
      {(me.data?.vehicles ?? []).map((v: any) => (
        <View key={v.id} style={{ marginTop: 6 }}>
          {(me.data?.vehicles ?? []).length > 1 && <Cond size={12} color={c.muted} style={{ marginTop: 8 }}>{`${v.make} ${v.model} · ${v.plate}`}</Cond>}
          {VEHICLE_NEED_KEYS.map((need) => [need, NEED_LABEL[need]] as const).map(([need, label]) => {
            const has = (v.features ?? []).includes(need);
            return <EquipRow key={need} label={label} hint={equipHint(need, v)} value={has} disabled={!me.data}
              onChange={async (on) => {
                const features = on ? [...(v.features ?? []), need] : (v.features ?? []).filter((x: string) => x !== need);
                try { await api(`/driver/vehicles/${v.id}/features`, { features }); await me.reload(); notify(on ? (need === "TPMR" ? "Véhicule TPMR déclaré : la tour de contrôle va le vérifier" : `${label} : déclaré`) : `${label} : retiré`, "ok"); }
                catch (e: any) { notify(e.message, "bad"); }
              }} />;
          })}
        </View>
      ))}
    </Card>
  );
}

/* ------------------------------ LISTE : briques communes ------------------------------ */
const catColor = (cat: string) => ({ BERLINE: c.yel, BUSINESS: c.onSky, VAN: c.red, GREEN: "#3ddc84", PRESTIGE: c.ink } as Record<string, string>)[cat] ?? c.yel;

/** Une ligne de liste : heure + distance | barre de catégorie | trajet + prix. Se déplie en carte. */
function Row({ time, dist, category, from, to, price, rising, flight, badge, expanded, onPress, children }: {
  time: string; dist?: number | null; category: string; from: string; to: string; price: string; rising?: boolean; flight?: boolean;
  badge?: ReactNode; expanded: boolean; onPress?: () => void; children?: ReactNode;
}) {
  const ink = expanded ? c.ink : c.onSky;
  const body = (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View style={{ width: 72 }}>
        {/* Une seule ligne : en polices système (Classique), « 09:00 » ne tenait pas dans 76 px et passait à la ligne. */}
        <Display size={23} color={ink} lines={1}>{time}</Display>
        {dist != null && <Cond size={12} color={expanded ? c.muted : c.dblue}>à {dist} km</Cond>}
      </View>
      <View style={{ width: 4, borderRadius: 2, backgroundColor: catColor(category) }} />
      <View style={{ flex: 1, gap: 3 }}>
        <Slab size={14} color={ink} shadow={null} lines={expanded ? undefined : 2}>{from}</Slab>
        <Cond size={11} color={expanded ? c.red : c.dblue}>vers</Cond>
        <Slab size={14} color={ink} shadow={null} lines={expanded ? undefined : 2}>{to}</Slab>
        {/* Passe à la ligne sur un petit écran plutôt que de couper la catégorie (360 px avec la pastille « Pour vous »). */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 4, alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 6 }}>
            <Display size={22} color={expanded ? c.ink : c.onSky}>{price}</Display>
            {rising ? <Slab size={18} color={expanded ? c.red : c.dblue} shadow={null} style={{ lineHeight: 26 }}>↗</Slab> : null}
          </View>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center", marginLeft: "auto" }}>
            {badge}
            <Cond size={12} color={expanded ? c.muted : c.onSky}>{category}</Cond>
            {flight ? <Slab size={18} color={ink} shadow={null}>✈︎</Slab> : null}
          </View>
        </View>
      </View>
    </View>
  );
  if (expanded) {
    return (
      <View style={{ marginVertical: 10 }}>
        <Card>
          <Pressable onPress={onPress}>{body}</Pressable>
          <View style={{ marginTop: 14 }}>{children}</View>
        </Card>
      </View>
    );
  }
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <View style={{ paddingVertical: 15, borderBottomWidth: 1, borderColor: c.line }}>{body}</View>
    </Pressable>
  );
}

function DayHeader({ title, count, unit }: { title: string; count: number; unit: string }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: 18, paddingBottom: 9, borderBottomWidth: 1, borderColor: c.line }}>
      <Text style={{ color: c.onSky, fontSize: 15, fontWeight: "700" }}>{title}</Text>
      <Text style={{ color: c.muted, fontSize: 13, fontWeight: "600" }}>{count} {unit}{count > 1 ? "s" : ""}</Text>
    </View>
  );
}

function FilterChips<T extends string>({ options, value, onChange }: { options: { key: T; label: string }[]; value: T; onChange: (k: T) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 20, paddingVertical: 12, alignItems: "center" }} style={{ flexGrow: 0, flexShrink: 0 }}>
      {options.map((o) => (
        <Pressable
          key={o.key}
          onPress={() => onChange(o.key)}
          accessibilityRole="button"
          accessibilityState={{ selected: value === o.key }}
          style={{ minHeight: 44, paddingHorizontal: 16, borderRadius: 22, borderWidth: 1, borderColor: value === o.key ? c.blue : c.line, backgroundColor: value === o.key ? c.tabActive : c.cream, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ color: value === o.key ? c.tabActiveText : c.ink, fontSize: 14, fontWeight: value === o.key ? "700" : "600" }}>{o.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/* ------------------------------ RADAR (offres en liste) ------------------------------ */
export function Radar({ notify }: { notify: Notify }) {
  // Courses encore sans chauffeur que ce chauffeur peut faire : « Immédiat » (rendez-vous proche) puis « À attribuer ».
  const open = useFetch<{ windowMin: number; rides: any[] }>("/driver/open-rides", 5000);
  const [, setTick] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [showTools, setShowTools] = useState(false);
  const seen = useRef<Record<string, { at: number; total: number }>>({});
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const all = open.data?.rides ?? [];
  const windowMin = open.data?.windowMin ?? 30;
  // Offre du dispatch adressée à ce chauffeur : la barre-mèche part de 100 % à son arrivée.
  for (const o of all) if (o.offerId && !seen.current[o.offerId]) seen.current[o.offerId] = { at: Date.now(), total: o.secondsLeft };
  const leftOf = (o: any) => o.offerId ? Math.max(0, o.secondsLeft - Math.floor((Date.now() - (seen.current[o.offerId]?.at ?? Date.now())) / 1000)) : 0;

  async function take(o: any) {
    try {
      // Offre encore valide : on l'accepte ; sinon on prend la course dans la liste (mêmes contrôles côté serveur).
      if (o.offerId && leftOf(o) > 0) await api(`/driver/offers/${o.offerId}/accept`, {});
      else await api(`/driver/open-rides/${o.rideId}/take`, {});
      notify("Mission à vous ! Direction l'Agenda", "ok"); setExpandedId(null);
    } catch (e: any) { notify(e instanceof ApiError ? e.message : "Réseau indisponible"); }
    open.reload();
  }
  async function pass(o: any) {
    try { await api(`/driver/offers/${o.offerId}/decline`, {}); setExpandedId(null); }
    catch (e: any) { notify(e instanceof ApiError ? e.message : "Réseau indisponible"); }
    open.reload();
  }

  const cats = Array.from(new Set(all.map((o) => o.category as string)));
  const options = [{ key: "all", label: "Tout" }, ...(all.some((o) => o.flightNumber) ? [{ key: "flight", label: "Avec vol" }] : []), ...cats.map((k) => ({ key: k, label: k }))];
  const shown = all.filter((o) => filter === "all" || (filter === "flight" ? Boolean(o.flightNumber) : o.category === filter));
  const immediate = shown.filter((o) => o.immediate);
  const sections: { title: string; data: any[]; immediate?: boolean }[] = [
    ...(immediate.length ? [{ title: `Immédiat · rendez-vous dans moins de ${windowMin} min`, data: immediate, immediate: true }] : []),
    ...groupByDay(shown.filter((o) => !o.immediate), (o) => o.pickupAt).map((sec) => ({ ...sec, title: `À attribuer · ${sec.title}` })),
  ];

  return (
    <View style={{ flex: 1 }}>
      <Header title="Radar" right={
        <View style={{ minWidth: 42, height: 32, paddingHorizontal: 10, borderRadius: 16, backgroundColor: immediate.length ? c.red : c.tabActive, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: immediate.length ? c.cream : c.tabActiveText, fontSize: 15, fontWeight: "700" }}>{all.length}</Text>
        </View>
      } />
      <FilterChips options={options} value={options.some((o) => o.key === filter) ? filter : "all"} onChange={setFilter} />
      <SectionList
        sections={sections}
        keyExtractor={(o) => o.rideId}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 30 }}
        refreshControl={<RefreshControl refreshing={false} onRefresh={open.reload} tintColor={c.cream} />}
        ListHeaderComponent={
          <View style={{ marginTop: 6, marginBottom: 4 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showTools }}
              accessibilityLabel={showTools ? "Masquer les outils et objectifs" : "Afficher les outils et objectifs"}
              onPress={() => setShowTools((value) => !value)}
              style={{ minHeight: 48, borderWidth: 1, borderColor: c.line, borderRadius: 14, backgroundColor: c.cream, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
            >
              <Text style={{ color: c.ink, fontSize: 14, fontWeight: "700" }}>Outils et objectifs</Text>
              <Text style={{ color: c.blue, fontSize: 13, fontWeight: "700" }}>{showTools ? "Masquer" : "Afficher"}</Text>
            </Pressable>
            {showTools && (
              <View style={{ gap: 10, paddingTop: 10 }}>
                <QueueCard notify={notify} />
                <TargetBar />
                <LoopCard notify={notify} onTaken={open.reload} />
                <SwapBoard notify={notify} />
              </View>
            )}
          </View>
        }
        renderSectionHeader={({ section }) => section.immediate
          ? <View style={{ backgroundColor: c.red, borderWidth: 1, borderColor: c.red, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 12, marginTop: 14, marginBottom: 6, gap: 2 }}>
              <Text style={{ color: c.cream, fontSize: 15, lineHeight: 20, fontWeight: "700" }}>{section.title}</Text>
              <Text style={{ color: c.cream, fontSize: 12, lineHeight: 17, fontWeight: "500" }}>Disponible immédiatement · attribution au premier chauffeur</Text>
            </View>
          : <DayHeader title={section.title} count={section.data.length} unit="mission" />}
        ListEmptyComponent={
          <View style={{ alignItems: "center", marginTop: 48, gap: 8, paddingHorizontal: 24 }}>
            <Text style={{ color: c.onSky, fontSize: 18, fontWeight: "700" }}>Aucune course disponible</Text>
            <Text style={{ color: c.muted, fontSize: 14, lineHeight: 20, textAlign: "center" }}>{open.error || "Les nouvelles courses apparaîtront automatiquement ici."}</Text>
          </View>
        }
        renderItem={({ item: o }) => {
          const hasOffer = Boolean(o.offerId);
          const left = leftOf(o), total = (o.offerId && seen.current[o.offerId]?.total) || o.secondsLeft || 0;
          const expanded = expandedId === o.rideId;
          const badge = o.immediate
            ? <Chip label={`dans ${Math.max(0, o.minutesToPickup)} min`} color={c.red} text={c.cream} />
            : hasOffer && left > 0 ? <Chip label={countdown(left)} color={left < 60 ? c.red : c.cream} text={left < 60 ? c.cream : c.ink} />
            : o.intent?.forYou ? <Chip label="★ Pour vous" color={c.yel} /> : null;
          return (
            <Row
              time={timeOf(o.pickupAt)} dist={o.pickupDistanceKm} category={o.category}
              from={o.pickup} to={o.dropoff} price={eurShort(o.netCents)} rising={o.priceRising} flight={Boolean(o.flightNumber)}
              badge={!expanded ? badge : null}
              expanded={expanded} onPress={() => setExpandedId(expanded ? null : o.rideId)}
            >
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
                <Chip label={`≈ ${eurShort(o.netPerHourCents)}/h`} color={c.yel} />
                {o.intent?.forYou ? <Chip label={`★ Pour vous : ${o.intent.reasons.join(", ")}`} color={c.yel} /> : null}
                {o.range && <Chip label={o.range} color={rangeColor(o.range) ?? c.cream} text={/Hôtel/.test(o.range) ? c.ink : c.cream} />}
                {(o.instructions ?? []).map((l: string) => <Chip key={l} label={`ℹ ${l}`} color={c.cream} />)}
                {needLabels(o.needs).map((l) => <Chip key={l} label={`⚠ ${l}`} color={/HopCab Women/.test(l) ? WOMEN_COLOR : c.red} text={c.cream} />)}
                {o.payOnBoard && <Chip label={`💳 À encaisser à bord : ${eurShort(o.payOnBoard.collectCents)}`} color={c.yel} />}
                {o.returnTrip ? <Chip label={`↩ Retour après R-${o.returnTrip.afterRef} · ${o.returnTrip.gapMin} min · ${o.returnTrip.km} km`} color={c.yel} /> : null}
                {o.priceRising ? <Chip label="Prix en hausse ↗" color={c.cream} /> : null}
                {o.ecoBonusCents > 0 ? <Chip label={`⚡ dont ${eurShort(o.ecoBonusCents)} prime électrique`} color="#3ddc84" /> : null}
                <Chip label={`${o.durationMin} min · ${o.distanceKm} km`} />
                {o.partner ? <Chip label={o.trip ? `★ ${o.partner}` : o.partner} color={o.trip ? c.ink : c.blue} text={o.trip ? c.yel : c.cream} /> : null}
                {o.flightNumber ? <Chip label={`Vol ${o.flightNumber}`} color={c.red} text={c.cream} /> : null}
              </View>
              {o.priceRising ? <Cond size={12} color={c.muted} style={{ marginBottom: 8 }}>Le prix augmente à l'approche de la mission. Il est fixé au moment où vous acceptez.</Cond> : null}
              {hasOffer && left > 0 ? <Fuse fraction={fuseFraction(left, total)} label={`Proposée à vous · sursis ${countdown(left)}`} /> : null}
              {/* HopCab Trip : le chauffeur accepte le prix affiché ou propose plus (3 essais, marge vérifiée par le serveur). */}
              {o.bid ? <BidBox rideId={o.rideId} startCents={o.netCents - (o.ecoBonusCents ?? 0)} bid={o.bid} notify={notify} onDone={() => open.reload()} /> : null}
              <View style={{ flexDirection: "row", gap: 10, marginTop: 12, alignItems: "flex-start" }}>
                {hasOffer ? <View style={{ flex: 1 }}><Btn label="Passer" onPress={() => pass(o)} /></View> : null}
                <View style={{ flex: 2 }}><HoldButton label={o.bid ? `Accepter à ${eurShort(o.netCents)}` : "Je prends"} hint="Maintenir pour valider" onComplete={() => take(o)} /></View>
              </View>
            </Row>
          );
        }}
      />
    </View>
  );
}

/* ------------------------------ AGENDA (missions en liste) ------------------------------ */
function Stepper({ status }: { status: string }) {
  const idx = stepIndex(status);
  return (
    <View style={{ flexDirection: "row", marginVertical: 10 }}>
      {STEPS.map((s, i) => {
        const done = i < idx, now = i === idx;
        return (
          <View key={s.status} style={{ flex: 1, alignItems: "center", gap: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", width: "100%" }}>
              <View style={{ flex: 1, height: 4, backgroundColor: i === 0 ? "transparent" : done || now ? c.ink : "#c9c3b2" }} />
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2.5, borderColor: c.ink, backgroundColor: done ? c.blue : now ? c.yel : c.cream }} />
              <View style={{ flex: 1, height: 4, backgroundColor: i === STEPS.length - 1 ? "transparent" : done ? c.ink : "#c9c3b2" }} />
            </View>
            <Cond size={11} color={now ? c.red : c.muted}>{s.short}</Cond>
          </View>
        );
      })}
    </View>
  );
}

function MissionDetail({ r, run, notify, openMission, reload }: { r: any; run: (id: string, action: string) => void; notify: Notify; openMission: (id: string) => void; reload: () => void }) {
  const next = NEXT_ACTION(r.status);
  const [problem, setProblem] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [rescue, setRescue] = useState(false);
  const [incident, setIncident] = useState(false);
  const target = r.status === "IN_PROGRESS" ? r.dropoff : r.pickup;
  return (
    <View style={{ gap: 10 }}>
      <Btn label="Ouvrir le mode mission" color={c.blue} text={c.cream} onPress={() => openMission(r.rideId)} />
      <View style={{ backgroundColor: c.cream, borderWidth: 2, borderColor: c.ink, borderRadius: 12, padding: 10, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View style={{ flex: 1 }}>
          <Cond size={11} color={c.muted}>Passager</Cond>
          <Slab size={16} color={c.ink} shadow={null}>{r.passenger.name}</Slab>
          <Cond size={12} color={c.muted}>{r.passengers} pers. · {r.luggage} bagage(s){r.flightNumber ? ` · vol ${r.flightNumber}` : ""}</Cond>
          {r.flight && (() => { const fl = flightLabel(r.flight); return <View style={{ alignSelf: "flex-start", marginTop: 4 }}><Chip label={`✈︎ ${r.flight.number} · ${fl.text}`} color={fl.tone === "bad" ? c.red : fl.tone === "warn" ? c.yel : c.cream} text={fl.tone === "bad" ? c.cream : c.ink} /></View>; })()}
        </View>
        <Btn label="Appeler" onPress={() => Linking.openURL(`tel:${r.passenger.phone}`)} color={c.yel} />
      </View>
      <Stepper status={r.status} />
      <Btn label="Guidage GPS" onPress={() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${target.lat},${target.lng}`)} />
      {next && <HoldButton label={next.hold} onComplete={() => run(r.rideId, next.action)} />}
      <Pressable onPress={() => { setProblem(!problem); setConfirm(false); }}><Cond size={13} color={c.blue} style={{ textAlign: "center", textDecorationLine: "underline" }}>Un souci ?</Cond></Pressable>
      {problem && r.status === "ARRIVED" && <Btn label="Client introuvable (no-show)" color={c.red} text={c.cream} onPress={() => run(r.rideId, "no-show")} />}
      {(problem || r.swapOfferedAt) && <SwapControl r={r} notify={notify} reload={reload} />}
      {problem && (r.status === "ASSIGNED" || r.status === "EN_ROUTE") && <CostNote rideId={r.rideId} notify={notify} />}
      {problem && (r.status === "ASSIGNED" || r.status === "EN_ROUTE") && <Btn label="Appeler un sauveteur" color={c.yel} onPress={() => setRescue(true)} />}
      {rescue && <RescuePicker rideId={r.rideId} notify={notify} onClose={() => setRescue(false)} />}
      {incident && <IncidentScreen rideId={r.rideId} notify={notify} onClose={() => setIncident(false)} />}
      {problem && <Btn label="Signaler un incident" color={c.red} text={c.cream} onPress={() => setIncident(true)} />}
      {problem && (r.status === "ASSIGNED" || r.status === "EN_ROUTE") && (
        <Btn
          label={confirm ? "Confirmer : je rends la mission" : "Je ne peux plus la faire"}
          color={c.red} text={c.cream}
          onPress={() => { if (confirm) run(r.rideId, "cancel"); else { setConfirm(true); notify("Une pénalité s'applique (voir le montant ci-dessus). Touchez à nouveau pour confirmer."); } }}
        />
      )}
    </View>
  );
}

export function Agenda({ notify, openMission }: { notify: Notify; openMission: (id: string) => void }) {
  const [scope, setScope] = useState<"upcoming" | "history">("upcoming");
  const rides = useFetch<any[]>(`/driver/rides?scope=${scope}`, 5000);
  const [open, setOpen] = useState<string | null>(null);
  const upcoming = scope === "upcoming";
  // Une mission déjà commencée s'ouvre toute seule.
  const live = upcoming ? rides.data?.find((r) => r.status !== "ASSIGNED")?.rideId ?? null : null;
  const openId = open ?? live;
  // Fin d'une course payée à bord : même question d'encaissement que dans le mode mission (sinon le serveur refuse).
  const [paying, setPaying] = useState<{ rideId: string; amountCents: number } | null>(null);
  const [payBusy, setPayBusy] = useState(false);
  async function run(rideId: string, action: string) {
    const ride = rides.data?.find((x) => x.rideId === rideId);
    if (action === "complete" && ride?.payOnBoard) { setPaying({ rideId, amountCents: ride.payOnBoard.collectCents }); return; }
    try { await api(`/driver/rides/${rideId}/${action}`, {}); } catch (e: any) { notify(e.message); }
    rides.reload();
  }
  async function finishPaid(p: OnBoardPayment) {
    if (!paying) return;
    setPayBusy(true);
    try {
      await api(`/driver/rides/${paying.rideId}/complete`, paymentBody(p));
      setPaying(null);
      notify(p.status === "PAID" ? "Course terminée, paiement encaissé." : "Course terminée. La tour de contrôle est prévenue du problème de paiement.", p.status === "PAID" ? "ok" : "bad");
      rides.reload();
    } catch (e: any) { notify(e.message); } finally { setPayBusy(false); }
  }
  const sections = groupByDay(rides.data ?? [], (r) => r.pickupAt);
  return (
    <View style={{ flex: 1 }}>
      {paying && <OnBoardPaymentModal amountCents={paying.amountCents} busy={payBusy} onAnswer={finishPaid} onClose={() => setPaying(null)} />}
      <Header title="Agenda" />
      <FilterChips options={[{ key: "upcoming", label: "À venir" }, { key: "history", label: "Archives" }]} value={scope} onChange={(k) => { setScope(k); setOpen(null); }} />
      <SectionList
        sections={sections}
        keyExtractor={(r) => r.rideId}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 30 }}
        refreshControl={<RefreshControl refreshing={false} onRefresh={rides.reload} tintColor={c.cream} />}
        renderSectionHeader={({ section }) => <DayHeader title={section.title} count={section.data.length} unit="mission" />}
        ListEmptyComponent={<View style={{ alignItems: "center", marginTop: 40, paddingHorizontal: 24 }}><Text style={{ color: c.muted, fontSize: 15, fontWeight: "600", textAlign: "center" }}>{rides.error || (upcoming ? "Aucune mission au programme" : "Rien dans les archives")}</Text></View>}
        renderItem={({ item: r }) => {
          const expanded = upcoming && openId === r.rideId;
          return (
            <Row
              time={timeOf(r.pickupAt)} category={r.category} from={r.pickup.address} to={r.dropoff.address}
              price={isCancelled(r.status) ? (r.compensationCents ? `+${eurShort(r.compensationCents)}` : "—") : eurShort(r.netCents)} flight={Boolean(r.flight)}
              badge={<Chip label={upcoming ? (STEPS[stepIndex(r.status)]?.short ?? r.status) : (STATUS_LABEL[r.status] ?? r.status)} color={upcoming ? c.yel : isCancelled(r.status) ? c.red : c.cream} text={!upcoming && isCancelled(r.status) ? c.cream : c.ink} />}
              expanded={expanded} onPress={upcoming ? () => setOpen(expanded ? "" : r.rideId) : undefined}
            >
              <MissionDetail r={r} run={run} notify={notify} openMission={openMission} reload={rides.reload} />
            </Row>
          );
        }}
      />
    </View>
  );
}

/* ------------------------------ MESSAGES ------------------------------ */
export function Messages({ onClose, notify, openMission }: { onClose: () => void; notify: Notify; openMission: (id: string) => void }) {
  const box = useFetch<{ unread: number; items: any[] }>("/driver/notifications", 8000);
  async function read(ids?: string[]) {
    try { await api("/driver/notifications/read", ids ? { ids } : {}); } catch (e: any) { notify(e.message); }
    box.reload();
  }
  const items = box.data?.items ?? [];
  return (
    <View style={{ flex: 1 }}>
      <View style={{ minHeight: 72, flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8, gap: 12 }}>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Retour"
          style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: c.line, backgroundColor: c.cream, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ color: c.ink, fontSize: 22, fontWeight: "600" }}>←</Text>
        </Pressable>
        <Display size={32}>Messages</Display>
      </View>
      <View style={{ paddingHorizontal: 20, paddingVertical: 10, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Cond size={13} color={c.onSky}>{box.data?.unread ? `${box.data.unread} non lu(s)` : "Tout est lu"}</Cond>
        {box.data?.unread ? <Btn label="Tout marquer comme lu" onPress={() => read()} /> : null}
      </View>
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 4, gap: 18 }} refreshControl={<RefreshControl refreshing={false} onRefresh={box.reload} tintColor={c.onSky} />}>
        {items.map((m) => (
          <Card key={m.id} color={m.readAt ? c.cream : c.tabActive} onPress={() => !m.readAt && read([m.id])}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <View style={{ flex: 1 }}><Slab size={16} color={c.ink} shadow={null}>{m.title}</Slab></View>
              {!m.readAt && <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: c.red, marginTop: 5 }} />}
            </View>
            <Cond size={11} color={c.muted}>{new Date(m.createdAt).toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</Cond>
            <Text style={{ color: c.ink, marginTop: 6, lineHeight: 20 }}>{m.body}</Text>
            {m.data?.rideId ? <View style={{ marginTop: 10, alignItems: "flex-start" }}><Btn label="Voir la mission" onPress={() => { read([m.id]); onClose(); openMission(m.data.rideId); }} /></View> : null}
            
          </Card>
        ))}
        {!items.length && <View style={{ alignItems: "center", marginTop: 40 }}><Text style={{ color: c.muted, fontSize: 15, fontWeight: "600" }}>{box.error || "Aucun message"}</Text></View>}
      </ScrollView>
    </View>
  );
}

function EquipRow({ label, hint, value, disabled, onChange }: { label: string; hint?: string; value: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginTop: 10 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.ink, fontSize: 15, fontWeight: "600" }}>{label}</Text>
        {hint && <Text style={{ color: c.muted, fontSize: 12 }}>{hint}</Text>}
      </View>
      <Switch accessibilityLabel={label} value={value} disabled={disabled} onValueChange={onChange} />
    </View>
  );
}

/** État des notifications push du téléphone : le chauffeur voit s'il sonnera pour les courses, et quoi faire sinon. */
function PushCard() {
  const [state, setState] = useState<PushState>(getPushState());
  const [busy, setBusy] = useState(false);
  useEffect(() => onPushState(setState), []);
  const t = pushStateText(state);
  const blocked = state.status === "denied" && !state.canAskAgain;
  async function retry() {
    setBusy(true);
    try { await registerPushToken((path, body) => api(path, body), true); } finally { setBusy(false); }
  }
  return (
    <Card>
      <Slab size={15} color={c.ink} shadow={null}>Notifications</Slab>
      <Text style={{ color: t.ok ? c.ink : c.red, fontSize: 13, marginTop: 4 }}>{t.text}</Text>
      {!t.ok && state.status !== "unsupported" && (
        <View style={{ flexDirection: "row", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          {blocked
            ? <Btn label="Ouvrir les réglages" onPress={() => { void Linking.openSettings(); }} />
            : <Btn label={busy ? "…" : "Réessayer"} disabled={busy} onPress={retry} />}
        </View>
      )}
    </Card>
  );
}
