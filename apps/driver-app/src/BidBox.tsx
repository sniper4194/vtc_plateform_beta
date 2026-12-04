import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { api, ApiError } from "./api";
import { bidExample, parseEuros, remainingLabel } from "./bid";
import { eur } from "./format";
import { c } from "./theme";

type Notify = (text: string, tone?: "ok" | "bad") => void;

/**
 * Règle de prix HopCab Trip (décision de l'utilisateur du 04/12/2026, maquette « Nouvelle course ») : le chauffeur accepte le prix
 * affiché ou propose plus, 3 fois au plus. Le serveur vérifie la marge ; le chauffeur ne voit jamais ni le seuil ni le prix client.
 */
export function BidBox({ rideId, startCents, bid, notify, onDone }: {
  rideId: string; startCents: number; bid: { max: number; remaining: number }; notify: Notify; onDone: () => void;
}) {
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const left = bid.remaining;

  async function send() {
    const cents = parseEuros(value);
    if (cents == null) { setMsg({ text: "Saisissez un montant, par exemple " + bidExample(startCents) + ".", ok: false }); return; }
    if (cents <= startCents) { setMsg({ text: `Proposez un montant supérieur à ${eur(startCents)}, ou acceptez le prix affiché.`, ok: false }); return; }
    setBusy(true);
    try {
      const r = await api<{ accepted: boolean; remaining: number; message?: string }>(`/driver/open-rides/${rideId}/bid`, { amountCents: cents });
      if (r.accepted) { notify(`Proposition acceptée : ${eur(cents)}. La course est dans votre Agenda`, "ok"); setValue(""); setMsg(null); }
      else setMsg({ text: r.message ?? "Proposition trop élevée.", ok: false });
      onDone();
    } catch (e: any) {
      setMsg({ text: e instanceof ApiError ? e.message : "Réseau indisponible", ok: false });
      onDone();
    } finally { setBusy(false); }
  }

  const disabled = busy || left <= 0;
  return (
    <View style={{ backgroundColor: c.cream, borderWidth: 1, borderColor: c.line, borderRadius: 16, padding: 14, marginBottom: 12 }}>
      <Text style={{ color: c.muted, fontSize: 13, marginBottom: 8 }}>Ou proposez un prix plus élevé</Text>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "stretch" }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: c.line, borderRadius: 12, paddingHorizontal: 12, minHeight: 50, opacity: left > 0 ? 1 : 0.5 }}>
          <TextInput
            value={value} onChangeText={(t) => { setValue(t); setMsg(null); }} editable={!disabled}
            placeholder={`ex. ${bidExample(startCents)}`} placeholderTextColor={c.muted} keyboardType="decimal-pad" maxLength={8}
            accessibilityLabel="Votre prix en euros" onSubmitEditing={send}
            style={{ flex: 1, color: c.ink, fontSize: 17, paddingVertical: 10 }}
          />
          <Text style={{ color: c.muted, fontSize: 16 }}>€</Text>
        </View>
        <Pressable onPress={send} disabled={disabled} accessibilityRole="button" accessibilityLabel="Proposer ce prix"
          style={({ pressed }) => ({ backgroundColor: c.ink, borderRadius: 12, paddingHorizontal: 18, justifyContent: "center", opacity: disabled ? 0.4 : pressed ? 0.8 : 1 })}>
          <Text style={{ color: c.cream, fontWeight: "800", fontSize: 15 }}>{busy ? "…" : "Proposer"}</Text>
        </Pressable>
      </View>
      <Text style={{ color: c.ink, fontSize: 13, marginTop: 10 }}>Vous touchez le prix que vous proposez.</Text>
      {msg ? <Text style={{ color: msg.ok ? c.ok : c.red, fontSize: 13, marginTop: 6 }}>{msg.text}</Text> : null}
      <Text style={{ color: c.muted, fontSize: 12, marginTop: 4 }}>{remainingLabel(left, bid.max)}</Text>
    </View>
  );
}
