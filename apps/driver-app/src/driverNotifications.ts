import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

export type DriverAlertKind = "offer" | "landing";

// Les identifiants des canaux sont aussi ceux qu'envoie le serveur dans les notifications push (apps/api/src/push.ts).
const channels = {
  // « -2 » : nouveau son de course fourni par l'utilisateur (Android garde le son d'un canal déjà créé).
  offer: { id: "driver-offers-2", name: "Nouvelles courses", sound: "notification_course.wav" },
  // « -2 » : Android garde le son d'un canal déjà créé ; un nouvel identifiant impose le nouveau son d'atterrissage (nov. 2026).
  landing: { id: "driver-landings-2", name: "Atterrissages", sound: "notification_atterrissage.wav" },
  // Sans « sound » : Android prend le son de notification du téléphone (un nom inconnu serait pris pour un fichier).
  message: { id: "driver-messages", name: "Messages de la tour", sound: undefined as string | undefined },
};
const supportsNotifications = () => Platform.OS === "android" || Platform.OS === "ios";
const androidPermissionAsked = "driver_notification_permission_asked";

export async function requestDriverNotifications() {
  if (!supportsNotifications()) return;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: true, shouldSetBadge: false }),
    });
    if (Platform.OS === "android") {
      // Ancien canal d'atterrissage (ancien son) : retiré pour ne pas laisser deux réglages « Atterrissages ».
      // Anciens canaux (anciens sons) : retirés pour ne pas laisser deux réglages du même nom.
      for (const old of ["driver-landings", "driver-offers"]) {
        try { await Notifications.deleteNotificationChannelAsync(old); } catch { /* absent ou déjà retiré */ }
      }
      // Android 13+ peut afficher la demande après la création d'un premier canal.
      for (const channel of Object.values(channels)) {
        await Notifications.setNotificationChannelAsync(channel.id, {
          name: channel.name,
          importance: Notifications.AndroidImportance.HIGH,
          ...(channel.sound ? { sound: channel.sound } : {}),
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
        });
      }
    }
    const settings = await Notifications.getPermissionsAsync();
    if (settings.granted || !settings.canAskAgain) return;
    if (Platform.OS === "android") {
      // Expo peut renvoyer « denied » avant la toute première demande sur Android 13+.
      if (Platform.Version < 33 || await SecureStore.getItemAsync(androidPermissionAsked)) return;
      await Notifications.requestPermissionsAsync();
      await SecureStore.setItemAsync(androidPermissionAsked, "1");
    } else if (settings.status === "undetermined") {
      await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true } });
    }
  } catch {
    // Les alertes dans l'application restent disponibles si le service natif échoue.
  }
}

export async function postDriverNotification(kind: DriverAlertKind, title: string, body: string): Promise<boolean> {
  if (!supportsNotifications()) return false;
  try {
    const settings = await Notifications.getPermissionsAsync();
    if (!settings.granted && settings.ios?.status !== Notifications.IosAuthorizationStatus.PROVISIONAL) return false;
    const channel = channels[kind];
    await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: channel.sound },
      trigger: Platform.OS === "android" ? { channelId: channel.id } : null,
    });
    return true;
  } catch {
    return false;
  }
}

const pushTokenKey = "driver_push_token";
type Send = (path: string, body: unknown) => Promise<unknown>;

/** État affiché dans « Cap » : le chauffeur voit si son téléphone sonnera, et pourquoi pas sinon. */
export type PushState =
  | { status: "ok" }
  | { status: "unsupported" }
  | { status: "denied"; canAskAgain: boolean }
  | { status: "no-firebase"; detail: string }
  | { status: "server"; detail: string }
  | { status: "pending" };

let lastPushState: PushState = { status: "pending" };
const listeners = new Set<(s: PushState) => void>();
const setPushState = (s: PushState) => { lastPushState = s; listeners.forEach((l) => l(s)); return s; };
export const getPushState = () => lastPushState;
export function onPushState(l: (s: PushState) => void) { listeners.add(l); return () => { listeners.delete(l); }; }

/** Texte du chauffeur pour chaque état (en français simple). */
export function pushStateText(s: PushState): { ok: boolean; text: string } {
  switch (s.status) {
    case "ok": return { ok: true, text: "Actives : ce téléphone sonne pour les nouvelles courses, même application fermée." };
    case "pending": return { ok: false, text: "Vérification en cours…" };
    case "unsupported": return { ok: false, text: "Pas de notifications dans la version web : utilisez l'application Android." };
    case "denied": return { ok: false, text: s.canAskAgain ? "Notifications refusées : appuyez sur « Réessayer » et acceptez." : "Notifications bloquées : ouvrez les réglages du téléphone et autorisez les notifications de l'application." };
    case "no-firebase": return { ok: false, text: `Cette version de l'application ne peut pas recevoir de notifications (${s.detail}). Installez la dernière version.` };
    case "server": return { ok: false, text: `Le serveur n'a pas enregistré ce téléphone (${s.detail}). Réessayez dans un moment.` };
  }
}

/**
 * Donne au serveur le jeton Firebase du téléphone : les offres et messages arrivent alors même application fermée.
 * askPermission : sur appui de « Réessayer », redemande l'autorisation si Android le permet encore.
 * Ne lève jamais ; le résultat est aussi affiché dans « Cap ».
 */
export async function registerPushToken(send: Send, askPermission = false): Promise<PushState> {
  if (!supportsNotifications()) return setPushState({ status: "unsupported" });
  let settings;
  try {
    settings = await Notifications.getPermissionsAsync();
    if (!settings.granted && askPermission && settings.canAskAgain) settings = await Notifications.requestPermissionsAsync();
  } catch (e: any) {
    return setPushState({ status: "no-firebase", detail: String(e?.message ?? e).slice(0, 120) });
  }
  if (!settings.granted && settings.ios?.status !== Notifications.IosAuthorizationStatus.PROVISIONAL) return setPushState({ status: "denied", canAskAgain: settings.canAskAgain !== false });
  let token = "";
  try {
    const device = await Notifications.getDevicePushTokenAsync();
    token = typeof device?.data === "string" ? device.data : "";
    if (!token) return setPushState({ status: "no-firebase", detail: "jeton vide" });
  } catch (e: any) {
    return setPushState({ status: "no-firebase", detail: String(e?.message ?? e).slice(0, 120) });
  }
  try {
    await send("/driver/push", { token, platform: Platform.OS === "ios" ? "ios" : "android" });
    await SecureStore.setItemAsync(pushTokenKey, token).catch(() => {});
    return setPushState({ status: "ok" });
  } catch (e: any) {
    return setPushState({ status: "server", detail: String(e?.status ?? e?.message ?? e).slice(0, 120) });
  }
}

/** À la déconnexion : le serveur oublie ce téléphone (plus d'offres pour le compte qui s'en va). */
export async function unregisterPushToken(send: Send): Promise<void> {
  if (!supportsNotifications()) return;
  try {
    const token = await SecureStore.getItemAsync(pushTokenKey);
    if (!token) return;
    await send("/driver/push/remove", { token });
    await SecureStore.deleteItemAsync(pushTokenKey);
  } catch {
    // La tour peut aussi révoquer les accès : le téléphone est alors oublié côté serveur.
  }
}
