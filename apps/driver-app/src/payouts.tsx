import { useEffect, useState } from "react";
import { Linking, Pressable, Text, TextInput, View } from "react-native";
import { api, ApiError } from "./api";
import { eurShort } from "./format";
import { c, font } from "./theme";
import { Btn, Card, Chip, Cond, Slab } from "./ui";

/**
 * « Mes versements » : versements de chaque semaine et inscription chez le prestataire de paiement de CliCab (Stripe Connect ou
 * Mangopay). L'identité et l'IBAN sont saisis chez le prestataire (Stripe) ou transmis tels quels à Mangopay : CliCab ne les
 * garde pas. Rien n'est prélevé : un solde négatif est reporté sur la semaine suivante.
 */
type Notify = (msg: string, tone?: "ok" | "bad") => void;
type Data = { provider: "stripe" | "mangopay" | "none"; status: string | null; needsDetails: boolean; company?: string; payouts: { from: string; to: string; amountCents: number; status: string }[] };
const STATUS: Record<string, string> = { PENDING: "en préparation", APPROVED: "validé", SENT: "envoyé", PAID: "versé", FAILED: "à régulariser", CARRIED: "reporté", MANUAL: "virement en cours" };
const day = (d: string) => new Date(d).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" });
/** Fin de période exclusive (lundi 0 h) : dernier jour compris. */
const lastDay = (d: string) => day(new Date(new Date(d).getTime() - 1).toISOString());
const input = { fontFamily: font.slab, fontSize: 15, color: c.ink, paddingVertical: 6, borderBottomWidth: 2.5, borderColor: c.ink, marginTop: 4 };

export function PayoutsCard({ notify }: { notify: Notify }) {
  const [d, setD] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ birthday: "", nationality: "FR", countryOfResidence: "FR", iban: "", terms: false });
  const load = () => api<Data>("/driver/payments").then(setD).catch(() => {});
  useEffect(() => { void load(); }, []);
  if (!d) return null;

  async function start() {
    setBusy(true);
    try {
      const body = d!.needsDetails ? { birthday: f.birthday, nationality: f.nationality, countryOfResidence: f.countryOfResidence, iban: f.iban, termsAccepted: f.terms } : {};
      const r = await api<{ url: string | null; status: string }>("/driver/payments/account", body);
      if (r.url) await Linking.openURL(r.url);
      else notify("Compte de versement vérifié", "ok");
      await load();
    } catch (e: any) { notify(e instanceof ApiError ? e.message : "Réseau indisponible"); } finally { setBusy(false); }
  }
  async function refresh() { try { setD(await api<Data>("/driver/payments/account/refresh", {})); } catch { notify("Réseau indisponible"); } }

  const label = d.provider === "stripe" ? "Stripe" : "Mangopay";
  // Chauffeur d'une société : la société reçoit un seul versement pour tous ses chauffeurs et le rémunère elle-même.
  if (d.company) return (
    <Card>
      <Slab size={15} color={c.ink} shadow={null}>Mes versements</Slab>
      <Text style={{ color: c.ink, fontSize: 13, marginTop: 4 }}>
        Vos courses sont versées chaque semaine à votre société, {d.company}. C'est elle qui vous rémunère. Le détail de vos courses reste visible dans vos revenus.
      </Text>
    </Card>
  );
  return (
    <Card>
      <Slab size={15} color={c.ink} shadow={null}>Mes versements</Slab>
      <Text style={{ color: c.muted, fontSize: 13, marginTop: 4 }}>
        Chaque semaine (lundi → lundi), CliCab verse vos courses terminées, moins les pénalités et la part CliCab des courses payées à bord. Un solde négatif est reporté, jamais prélevé.
      </Text>
      {d.provider !== "none" && (
        <View style={{ marginTop: 10 }}>
          <Cond size={12} color={c.muted}>Compte de versement · {label}</Cond>
          {d.status === "ACTIVE" ? <Chip label="✓ Vérifié" color={c.ok} text={c.cream} /> : (
            <>
              <Text style={{ color: c.ink, marginTop: 4 }}>{d.status === "NONE" ? `Pour être payé, ouvrez votre compte ${label} : identité et IBAN, directement chez ${label}.` : `Vérification ${label} en cours : terminez-la sur leur page si ce n'est pas fait.`}</Text>
              {d.needsDetails && (
                <View style={{ marginTop: 6 }}>
                  <TextInput style={input} placeholder="Date de naissance (AAAA-MM-JJ)" placeholderTextColor="#9a9ab0" value={f.birthday} onChangeText={(v) => setF({ ...f, birthday: v })} accessibilityLabel="Date de naissance" />
                  <View style={{ flexDirection: "row", gap: 12 }}>
                    <TextInput style={[input, { flex: 1 }]} placeholder="Nationalité (FR)" placeholderTextColor="#9a9ab0" maxLength={2} autoCapitalize="characters" value={f.nationality} onChangeText={(v) => setF({ ...f, nationality: v.toUpperCase() })} accessibilityLabel="Nationalité" />
                    <TextInput style={[input, { flex: 1 }]} placeholder="Pays de résidence (FR)" placeholderTextColor="#9a9ab0" maxLength={2} autoCapitalize="characters" value={f.countryOfResidence} onChangeText={(v) => setF({ ...f, countryOfResidence: v.toUpperCase() })} accessibilityLabel="Pays de résidence" />
                  </View>
                  <TextInput style={input} placeholder="IBAN" placeholderTextColor="#9a9ab0" autoCapitalize="characters" value={f.iban} onChangeText={(v) => setF({ ...f, iban: v })} accessibilityLabel="IBAN" />
                  <Pressable onPress={() => setF({ ...f, terms: !f.terms })} accessibilityRole="checkbox" accessibilityState={{ checked: f.terms }} style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
                    <Text style={{ color: c.ink }}>{f.terms ? "☑" : "☐"}</Text>
                    <Text style={{ color: c.ink, flex: 1, fontSize: 13 }}>J'accepte les conditions générales de Mangopay. Ces informations sont transmises à Mangopay ; CliCab ne les conserve pas.</Text>
                  </Pressable>
                </View>
              )}
              <View style={{ flexDirection: "row", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                <Btn label={d.status === "NONE" ? "Ouvrir mon compte de versement" : "Continuer la vérification"} color={c.yel} disabled={busy || (d.needsDetails && !(f.terms && /^\d{4}-\d{2}-\d{2}$/.test(f.birthday) && f.iban.trim().length >= 15))} onPress={start} />
                {d.status !== "NONE" && <Btn label="J'ai terminé" onPress={refresh} />}
              </View>
            </>
          )}
        </View>
      )}
      <Cond size={12} color={c.muted} style={{ marginTop: 12 }}>Dernières semaines</Cond>
      {!d.payouts.length && <Text style={{ color: c.muted }}>Pas encore de versement.</Text>}
      {d.payouts.map((p) => (
        <View key={p.from} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
          <Text style={{ color: c.ink }}>{day(p.from)} → {lastDay(p.to)}</Text>
          <Text style={{ color: p.amountCents < 0 ? c.red : c.ink, fontFamily: font.slab }}>{eurShort(p.amountCents)} · {STATUS[p.status] ?? p.status}</Text>
        </View>
      ))}
    </Card>
  );
}
