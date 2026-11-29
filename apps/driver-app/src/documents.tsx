import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { Platform, View } from "react-native";
import { api, ApiError } from "./api";
import { c } from "./theme";
import { Btn, Card, Chip, Cond, Slab } from "./ui";
import { useFetch } from "./useFetch";

type Notify = (text: string, tone?: "ok" | "bad") => void;

/**
 * « Mes documents » (choix de l'utilisateur : le chauffeur prend une photo OU charge le document, image ou PDF).
 * Pas de hook fourni par les modules Expo (piège Windows + pnpm) : seulement leurs fonctions directes.
 */
export const DOC_LABEL: Record<string, string> = {
  VTC_CARD: "Carte professionnelle VTC",
  DRIVING_LICENSE: "Permis de conduire",
  ID: "Pièce d'identité",
  INSURANCE: "Assurance transport de personnes",
  REGISTRATION_CERT: "Carte grise",
  TECHNICAL_INSPECTION: "Contrôle technique",
  KBIS: "Kbis ou avis de situation Sirene",
  AIRPORT_BADGE: "Badge aéroport (facture de parking ADP)",
};
const VEHICLE_TYPES = new Set(["REGISTRATION_CERT", "TECHNICAL_INSPECTION", "INSURANCE"]);
const STATUS: Record<string, { label: string; color: string }> = {
  PENDING: { label: "En vérification", color: c.yel },
  APPROVED: { label: "✓ Validé", color: c.ok },
  REJECTED: { label: "Refusé : à renvoyer", color: c.red },
  EXPIRED: { label: "Expiré : à renvoyer", color: c.red },
};

/** Lit un fichier choisi en base64 : sur le web via le navigateur, sur le téléphone via le système de fichiers. */
async function readBase64(asset: DocumentPicker.DocumentPickerAsset): Promise<string> {
  if (Platform.OS === "web") {
    const blob = asset.file ?? (await (await fetch(asset.uri)).blob());
    return await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^;]+;base64,/, ""));
      r.onerror = () => reject(new Error("Fichier illisible"));
      r.readAsDataURL(blob);
    });
  }
  return FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
}

export function DocumentsCard({ notify }: { notify: Notify }) {
  const q = useFetch<any>("/driver/documents", 60000);
  const [busy, setBusy] = useState<string | null>(null);
  const d = q.data;
  if (!d) return null;
  const vehicle = d.vehicles?.[0] ?? null;
  // Exigés d'abord, puis les documents de la voiture et les autres, toujours proposés (marqués « facultatif » s'ils ne sont pas exigés).
  const types: string[] = [...d.required, ...["REGISTRATION_CERT", "TECHNICAL_INSPECTION", "KBIS", "AIRPORT_BADGE"].filter((t) => !d.required.includes(t))];
  const latest = (t: string) => d.documents.find((x: any) => x.type === t);

  async function send(type: string, content: string, fileName?: string) {
    await api("/driver/documents", { type, content, ...(fileName ? { fileName } : {}), ...(VEHICLE_TYPES.has(type) && vehicle ? { vehicleId: vehicle.id } : {}) });
    notify(`${DOC_LABEL[type]} envoyé : la tour va le vérifier`, "ok");
  }
  async function photo(type: string) {
    setBusy(type);
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) { notify("L'accès à l'appareil photo est nécessaire"); return; }
      // Qualité moyenne : texte lisible, fichier léger (envoi plus sûr avec un réseau faible).
      const r = await ImagePicker.launchCameraAsync({ quality: 0.5, base64: true, allowsEditing: false, mediaTypes: ["images"] });
      if (r.canceled || !r.assets?.[0]?.base64) return;
      await send(type, r.assets[0].base64);
    } catch (e) { notify(e instanceof ApiError ? e.message : "Envoi impossible : réessayez"); }
    finally { setBusy(null); q.reload(); }
  }
  async function file(type: string) {
    setBusy(type);
    try {
      const r = await DocumentPicker.getDocumentAsync({ type: ["image/jpeg", "image/png", "application/pdf"], copyToCacheDirectory: true, multiple: false });
      if (r.canceled || !r.assets?.[0]) return;
      const a = r.assets[0];
      if (a.size && a.size > d.maxKb * 1024) { notify(`Fichier trop lourd (${Math.round(a.size / 1024)} Ko, ${d.maxKb} Ko au plus) : prenez plutôt une photo`); return; }
      await send(type, await readBase64(a), a.name);
    } catch (e) { notify(e instanceof ApiError ? e.message : "Envoi impossible : réessayez"); }
    finally { setBusy(null); q.reload(); }
  }

  return (
    <Card color={d.missing.length ? c.yel : c.cream}>
      <Slab size={17} color={c.ink} shadow={null}>Mes documents</Slab>
      <Cond size={12} color={c.muted}>
        Pour chaque document : prenez-le en photo, ou chargez le fichier (photo ou PDF). La tour le vérifie, puis vous pouvez rouler.
        {vehicle ? ` Documents de la voiture : ${vehicle.make} ${vehicle.model} · ${vehicle.plate}.` : ""}
      </Cond>
      {types.map((t) => {
        const x = latest(t);
        const st = x ? STATUS[x.status] : null;
        const needed = d.required.includes(t);
        return (
          <View key={t} style={{ marginTop: 12, borderTopWidth: 2, borderColor: c.ink, paddingTop: 8 }} testID={`doc-${t}`}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
              <Cond size={14} color={c.ink}>{DOC_LABEL[t] ?? t}{needed ? "" : " (facultatif)"}</Cond>
              {st ? <Chip label={st.label} color={st.color} text={x.status === "PENDING" ? c.ink : c.cream} /> : needed ? <Chip label="À envoyer" color={c.red} text={c.cream} /> : null}
            </View>
            {x?.status === "REJECTED" && x.rejectReason && (
              <Cond size={12} color={c.red}>Motif : {x.rejectReason}. Envoyez un document valable ou une photo plus nette.</Cond>
            )}
            {x?.uploadedBy === "COMPANY" && <Cond size={11} color={c.muted}>Déposé par votre société</Cond>}
            {(!x || x.status === "REJECTED" || x.status === "EXPIRED" || x.status === "APPROVED") && (
              <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
                <View style={{ flex: 1 }}><Btn label={busy === t ? "Envoi…" : "📷 Prendre une photo"} color={c.blue} text={c.cream} disabled={!!busy} onPress={() => photo(t)} /></View>
                <View style={{ flex: 1 }}><Btn label="📄 Charger un fichier" color={c.cream} disabled={!!busy} onPress={() => file(t)} /></View>
              </View>
            )}
          </View>
        );
      })}
    </Card>
  );
}
