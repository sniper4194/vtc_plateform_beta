import * as Location from "expo-location";
import { useEffect, useState } from "react";
import { Linking, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { api, currentSession } from "./api";
import { backgroundPermissionGranted, liveTrackingRunning, startLiveTracking, stopLiveTracking } from "./liveLocation";
import { countdown, eurShort, needLabels, rangeColor, WOMEN_COLOR, flightLabel, isCancelled, MISSION_TITLE, NEXT_ACTION, secondsUntil, timeOf, waitedMin } from "./format";
import { MissionMap, MapPoint } from "./MissionMap";
import { c } from "./theme";
import { Btn, Card, Chip, Cond, Display, HoldButton, Slab } from "./ui";
import { IncidentScreen } from "./incident";
import { CostNote, JustificatifModal, RescuePicker } from "./rescue";
import { SwapControl } from "./swap";
import { MeetingPointSection, ProofSection } from "./proof";
import { useFetch } from "./useFetch";
import { welcomeCard } from "./welcome";
import { OnBoardPaymentModal, paymentBody, type OnBoardPayment } from "./onBoardPayment";

type Notify = (text: string, tone?: "ok" | "bad") => void;

const navLinks = (p: MapPoint) => [
  { label: "Google Maps", url: `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=driving` },
  { label: "Waze", url: `https://waze.com/ul?ll=${p.lat},${p.lng}&navigate=yes` },
  ...(Platform.OS === "ios" ? [{ label: "Plans", url: `http://maps.apple.com/?daddr=${p.lat},${p.lng}` }] : []),
];

/** Carte de bienvenue : phrases dans la langue du voyageur, en grand, avec la traduction pour le chauffeur en petit. */
function WelcomeModal({ language, firstName, minutes, onClose }: { language: string; firstName: string; minutes: number; onClose: () => void }) {
  const w = welcomeCard(language, firstName, minutes);
  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: c.cream, justifyContent: "center", padding: 28, gap: 22 }}>
        <Cond size={13} color={c.muted}>{w.languageName}</Cond>
        {w.lines.map((l, i) => (
          <View key={i} style={{ gap: 4 }}>
            <Display size={i === 0 ? 36 : 28} color={c.ink} shadow={i === 0 ? c.yel : null}>{l}</Display>
            {w.lang !== "fr" && <Cond size={11} color={c.muted}>{w.french[i]}</Cond>}
          </View>
        ))}
        <Cond size={12} color={c.muted}>Toucher pour fermer</Cond>
      </Pressable>
    </Modal>
  );
}

/** Pancarte plein écran : lisible de loin, à montrer au client dans le hall d'arrivée. */
function SignModal({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: c.cream, alignItems: "center", justifyContent: "center", padding: 28 }}>
        <View style={{ transform: [{ rotate: "90deg" }], width: 640, alignItems: "center" }}>
          <Display size={72} color={c.blue} shadow={c.red} style={{ textAlign: "center", lineHeight: 80 }}>{text}</Display>
        </View>
        <View style={{ position: "absolute", bottom: 40 }}><Cond size={13} color={c.muted}>Toucher pour fermer</Cond></View>
      </Pressable>
    </Modal>
  );
}

export function MissionScreen({ rideId, onClose, notify }: { rideId: string; onClose: () => void; notify: Notify }) {
  const ride = useFetch<any>(`/driver/rides/${rideId}`, 4000);
  const [pos, setPos] = useState<MapPoint | null>(null);
  const [, setTick] = useState(0);
  const [sign, setSign] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [nav, setNav] = useState(false);
  const [problem, setProblem] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [rescue, setRescue] = useState(false);
  const [proof, setProof] = useState(false);
  const [incident, setIncident] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payBusy, setPayBusy] = useState(false);

  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    let stop = false;
    async function locate() {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status !== "granted" || stop) return;
        const p = await Location.getCurrentPositionAsync({});
        setPos({ lat: p.coords.latitude, lng: p.coords.longitude });
        // Écran ouvert : la position part aussi vers la tour et le voyageur (suivi en direct), sans attendre le partage en arrière-plan.
        api("/driver/location", { lat: p.coords.latitude, lng: p.coords.longitude }).catch(() => {});
      } catch { /* la carte fonctionne sans la position du chauffeur */ }
    }
    locate();
    const t = setInterval(locate, 15_000);
    return () => { stop = true; clearInterval(t); };
  }, []);

  const r = ride.data;
  const liveStatus = !!r && ["EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(r.status);
  const [live, setLive] = useState<"running" | "off" | "denied">("off");
  useEffect(() => {
    if (Platform.OS === "web" || !r) return;
    let gone = false;
    (async () => {
      if (!liveStatus) { await stopLiveTracking(); if (!gone) setLive("off"); return; }
      // Autorisation « Toujours » déjà donnée : le partage démarre seul. Sinon, le chauffeur l'active d'un geste (carte ci-dessous).
      if (await liveTrackingRunning()) { if (!gone) setLive("running"); return; }
      if (await backgroundPermissionGranted()) {
        const res = await startLiveTracking(currentSession(), false);
        if (!gone) setLive(res === "started" ? "running" : "off");
      }
    })();
    return () => { gone = true; };
  }, [liveStatus, r?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  async function enableLive() {
    const res = await startLiveTracking(currentSession(), true);
    setLive(res === "started" ? "running" : res === "denied" ? "denied" : "off");
    if (res === "unavailable") notify("Partage de position indisponible sur cet appareil");
  }
  if (!r) return <View style={{ flex: 1, backgroundColor: c.sky, justifyContent: "center", alignItems: "center" }}><Cond size={14} color={c.onSky}>{ride.error || "Chargement…"}</Cond></View>;

  const target: "pickup" | "dropoff" = r.status === "IN_PROGRESS" ? "dropoff" : "pickup";
  const place = r[target];
  const next = NEXT_ACTION(r.status);
  const done = r.status === "COMPLETED";
  const cancelled = isCancelled(r.status);
  const delayed = (r.flight?.delayMin ?? 0) > 0;
  const waited = waitedMin(r.arrivedAt);
  const noShowIn = r.status === "ARRIVED" ? secondsUntil(r.noShowAllowedAt) : 0;

  async function run(action: string) {
    // Course payée à bord : on demande d'abord si le client a payé (le serveur refuse la fin de course sans réponse).
    if (action === "complete" && r.payOnBoard) { setPaying(true); return; }
    try { await api(`/driver/rides/${rideId}/${action}`, {}); await ride.reload(); }
    catch (e: any) { notify(e.message); }
  }
  async function finishPaid(p: OnBoardPayment) {
    setPayBusy(true);
    try {
      await api(`/driver/rides/${rideId}/complete`, paymentBody(p));
      setPaying(false);
      notify(p.status === "PAID" ? "Course terminée, paiement encaissé." : "Course terminée. La tour de contrôle est prévenue du problème de paiement.", p.status === "PAID" ? "ok" : "bad");
      await ride.reload();
    } catch (e: any) { notify(e.message); } finally { setPayBusy(false); }
  }
  async function giveBack() {
    if (!confirm) { setConfirm(true); notify("Une pénalité s'applique (voir le montant ci-dessus). Touchez à nouveau pour confirmer."); return; }
    await run("cancel"); onClose();
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.sky }}>
      {paying && r.payOnBoard && <OnBoardPaymentModal amountCents={r.payOnBoard.collectCents} busy={payBusy} onAnswer={finishPaid} onClose={() => setPaying(false)} />}
      <View style={{ flex: 1 }}>
        <MissionMap pickup={r.pickup} dropoff={r.dropoff} driver={pos} target={target} />
        <View style={{ position: "absolute", top: 14, left: 16 }}>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Retour" style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: c.line, backgroundColor: c.cream, alignItems: "center", justifyContent: "center" }}><Slab size={20} color={c.ink} shadow={null}>←</Slab></Pressable>
        </View>
        <View style={{ position: "absolute", top: 14, right: 16 }}><Chip label={r.partner ?? "Mission"} color={c.yel} /></View>
      </View>

      <View style={{ maxHeight: "68%", backgroundColor: c.cream, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderColor: c.line }}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
          <Display size={28} color={c.ink}>{MISSION_TITLE[r.status] ?? r.status}</Display>
          <Cond size={12} color={c.muted}>{r.reference}</Cond>
          {liveStatus && Platform.OS !== "web" && (live === "running"
            ? <Chip label="Position partagée en direct" color={c.tabActive} />
            : <Card color={c.tabActive}>
                <Slab size={14} color={c.ink} shadow={null}>Partager ma position pendant la mission</Slab>
                <Cond size={11} color={c.ink}>{live === "denied" ? "Autorisez la position « Toujours » dans les réglages du téléphone, puis réessayez." : "La tour et le voyageur vous suivent même si vous passez sur Waze ou Google Maps. Arrêt automatique en fin de mission."}</Cond>
                <Btn label="Activer le partage" onPress={enableLive} />
              </Card>)}
          <Slab size={14} color={c.muted} shadow={null}>{place.address}</Slab>

          {r.flight && !cancelled && (() => {
            const fl = flightLabel(r.flight);
            const early = r.flight.status === "EARLY" && r.flight.earlyMin > 0;
            const bg = fl.tone === "bad" ? c.red : fl.tone === "warn" ? c.yel : c.cream;
            const fg = fl.tone === "bad" ? c.cream : c.ink;
            return (
              <View style={{ backgroundColor: bg, borderWidth: 1, borderColor: fl.tone === "bad" ? c.red : c.line, borderRadius: 14, padding: 12 }}>
                <Cond size={12} color={fg}>Vol {r.flight.number} · {fl.text}</Cond>
                {r.flight.status === "CANCELLED" ? (
                  <Slab size={16} color={fg} shadow={null}>Ne vous déplacez pas : attendez la consigne de l'équipe.</Slab>
                ) : (
                  <Slab size={16} color={fg} shadow={null}>
                    {r.flight.status === "LANDED" ? `Posé${r.flight.estimatedArrivalAt ? ` à ${timeOf(r.flight.estimatedArrivalAt)}` : ""}`
                      : delayed ? `Atterrissage ${timeOf(r.flight.scheduledArrivalAt)}  →  ${timeOf(new Date(new Date(r.flight.scheduledArrivalAt).getTime() + r.flight.delayMin * 60_000).toISOString())}  (+${r.flight.delayMin} min)`
                      : early ? `Atterrissage ${timeOf(r.flight.scheduledArrivalAt)}  →  ${timeOf(new Date(new Date(r.flight.scheduledArrivalAt).getTime() - r.flight.earlyMin * 60_000).toISOString())}  (−${r.flight.earlyMin} min)`
                      : `Atterrissage prévu ${timeOf(r.flight.scheduledArrivalAt)}`}
                  </Slab>
                )}
                {r.flight.status !== "CANCELLED" && <Cond size={12} color={fg}>Prise en charge {timeOf(r.effectivePickupAt)}{r.flight.bufferMin > 0 ? ` · ${r.flight.bufferMin} min après l'atterrissage` : ""}{early ? " · inchangée, soyez en avance" : ""}</Cond>}
              </View>
            );
          })()}

          {r.status === "ARRIVED" && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View style={{ width: 62, height: 62, borderRadius: 31, backgroundColor: c.red, alignItems: "center", justifyContent: "center" }}><Display size={24} color={c.cream}>{waited}</Display><Cond size={9} color={c.cream}>min</Cond></View>
              <View style={{ flex: 1 }}>
                <Slab size={16} color={c.ink} shadow={null}>Attente depuis {waited} min</Slab>
                <Cond size={12} color={c.muted}>{noShowIn > 0 ? `Client absent déclarable dans ${countdown(noShowIn)}` : "Vous pouvez déclarer le client absent (Un souci ?)"}</Cond>
                {(r.noShowProofsRequired ?? 0) > 0 && <Cond size={12} color={c.muted}>{`Avant de déclarer le client absent : ${r.noShowProofsRequired} photo${r.noShowProofsRequired > 1 ? "s" : ""} « Client absent » prises sur place (Preuves sur place, plus bas).`}</Cond>}
              </View>
            </View>
          )}

          {(r.status === "EN_ROUTE" || r.status === "ARRIVED" || r.status === "ASSIGNED") && (
            <Btn label="Afficher la pancarte" color={c.blue} text={c.cream} onPress={() => setSign(true)} />
          )}
          {(r.status === "EN_ROUTE" || r.status === "ARRIVED" || r.status === "ASSIGNED") && r.passenger.language && r.passenger.language !== "fr" && (
            <Btn label={`Accueil traduit (${welcomeCard(r.passenger.language, "", 1).languageName})`} onPress={() => setWelcome(true)} />
          )}

          <ProofSection rideId={rideId} rideRef={r.reference} status={r.status} notify={notify} />
          <MeetingPointSection rideRef={r.reference} status={r.status} notify={notify} />

          <View style={{ gap: 6 }}>
            <Cond size={11} color={c.muted}>Passager</Cond>
            <Slab size={17} color={c.ink} shadow={null}>{r.passenger.name}</Slab>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Chip label={r.rideType === "FORFAIT" ? "Course au forfait" : "Au compteur"} color={c.yel} />
              <Chip label={r.category} />
              <Chip label={`${r.passengers} pers. · ${r.luggage} bag.`} />
              {needLabels(r.needs).map((l) => <Chip key={l} label={`⚠ ${l}`} color={/HopCab Women/.test(l) ? WOMEN_COLOR : c.red} text={c.cream} />)}
              {r.payOnBoard && <Chip label={`💳 Paiement à bord par carte : encaissez ${eurShort(r.payOnBoard.collectCents)}`} color={c.yel} />}
              <Chip label={`${eurShort(r.netCents)} net`} color={c.blue} text={c.cream} />
            </View>
            {/* Consignes propres à la gamme du donneur d'ordre (dossier, service, aide à la marche…). */}
            {(r.range || r.instructions?.length > 0) && (
              <View style={{ marginTop: 10, padding: 10, borderRadius: 12, borderWidth: 2, borderColor: rangeColor(r.range) ?? c.ink, backgroundColor: c.white, gap: 4 }}>
                {r.range && <Cond size={13} color={c.ink}>{r.range}</Cond>}
                {(r.instructions ?? []).map((l: string) => <Slab key={l} size={14} color={c.ink} shadow={null}>{`• ${l}`}</Slab>)}
              </View>
            )}
            {r.notes ? <Cond size={13} color={c.red}>Consigne : {r.notes}</Cond> : null}
          </View>

          {!cancelled && !done && <Btn label="Justificatif de réservation (contrôle)" onPress={() => setProof(true)} />}
          {!cancelled && <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}><Btn label="Appeler" color={c.yel} onPress={() => Linking.openURL(`tel:${r.passenger.phone}`)} /></View>
            <View style={{ flex: 1 }}><Btn label="Guidage" onPress={() => setNav(!nav)} /></View>
          </View>}
          {nav && (
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              {navLinks(place).map((n) => <Btn key={n.label} label={n.label} onPress={() => Linking.openURL(n.url)} />)}
            </View>
          )}

          {cancelled ? (
            <Card color={c.red}>
              <Slab size={16} color={c.cream} shadow={null}>Vous n'êtes plus tenu de réaliser cette mission.</Slab>
              <Cond size={13} color={c.cream}>{r.compensationCents > 0 ? `Indemnité d'annulation : ${eurShort(r.compensationCents)}, versée avec votre prochain relevé.` : "Aucune indemnité d'annulation n'est due."}</Cond>
              <View style={{ marginTop: 10 }}><Btn label="Retour" onPress={onClose} color={c.cream} /></View>
            </Card>
          ) : done ? (
            <Card color={c.yel}>
              <Cond size={13}>Mission terminée</Cond>
              <Display size={44} color={c.ink} shadow={c.red}>{eurShort(r.netCents)}</Display>
              <Cond size={12} color={c.muted}>net pour vous</Cond>
              {r.payOnBoard?.status && <Cond size={12} color={r.payOnBoard.status === "PAID" ? c.ok : c.red} style={{ marginTop: 6 }}>{r.payOnBoard.status === "PAID" ? `💳 ${eurShort(r.payOnBoard.collectCents)} encaissés à bord` : "💳 Impayé signalé à la tour de contrôle"}</Cond>}
              <View style={{ marginTop: 10 }}><Btn label="Retour à l'agenda" onPress={onClose} color={c.cream} /></View>
            </Card>
          ) : (
            <>
              {next && <HoldButton label={next.hold} onComplete={() => run(next.action)} />}
              <Pressable onPress={() => { setProblem(!problem); setConfirm(false); }}><Cond size={13} color={c.blue} style={{ textAlign: "center", textDecorationLine: "underline" }}>Un souci ?</Cond></Pressable>
              {problem && <Btn label="Signaler un incident" color={c.red} text={c.cream} onPress={() => setIncident(true)} />}
              {problem && r.status === "ARRIVED" && <Btn label={noShowIn > 0 ? `Client absent (dans ${countdown(noShowIn)})` : "Client introuvable (no-show)"} color={c.red} text={c.cream} disabled={noShowIn > 0} onPress={() => run("no-show")} />}
              {(problem || r.swapOfferedAt) && <SwapControl r={{ ...r, rideId }} notify={notify} reload={ride.reload} />}
              {problem && (r.status === "ASSIGNED" || r.status === "EN_ROUTE") && <CostNote rideId={rideId} notify={notify} />}
              {problem && (r.status === "ASSIGNED" || r.status === "EN_ROUTE") && <Btn label="Appeler un sauveteur" color={c.yel} onPress={() => setRescue(true)} />}
              {problem && (r.status === "ASSIGNED" || r.status === "EN_ROUTE") && <Btn label={confirm ? "Confirmer : je rends la mission" : "Je ne peux plus la faire"} color={c.red} text={c.cream} onPress={giveBack} />}
            </>
          )}
        </ScrollView>
      </View>
      {incident && <IncidentScreen rideId={rideId} notify={notify} onClose={() => setIncident(false)} />}
      {proof && <JustificatifModal rideId={rideId} onClose={() => setProof(false)} />}
      {rescue && <RescuePicker rideId={rideId} notify={notify} onClose={() => { setRescue(false); ride.reload(); }} />}
      {welcome && <WelcomeModal language={r.passenger.language} firstName={String(r.passenger.name).split(" ")[0]} minutes={r.durationMin ?? 30} onClose={() => setWelcome(false)} />}
      {sign && <SignModal text={r.signText} onClose={() => setSign(false)} />}
    </View>
  );
}
