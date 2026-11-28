import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

export type DriverAlertKind = "offer" | "landing";

// Les identifiants des canaux sont aussi ceux qu'envoie le serveur dans les notifications push (apps/api/src/push.ts).
const channels = {
  offer: { id: "driver-offers", name: "Nouvelles courses", sound: "notification_course.wav" },
  landing: { id: "driver-landings", name: "Atterrissages", sound: "notification_atterrissage.wav" },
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

/**
 * Donne au serveur le jeton Firebase du téléphone : les offres et messages arrivent alors même application fermée.
 * Sans autorisation, ou dans un APK fabriqué sans fichier Firebase, rien ne se passe : l'application continue
 * de vérifier les offres toutes les 10 secondes quand elle est ouverte. Ne lève jamais.
 */
export async function registerPushToken(send: Send): Promise<boolean> {
  if (!supportsNotifications()) return false;
  try {
    const settings = await Notifications.getPermissionsAsync();
    if (!settings.granted && settings.ios?.status !== Notifications.IosAuthorizationStatus.PROVISIONAL) return false;
    const device = await Notifications.getDevicePushTokenAsync();
    const token = typeof device?.data === "string" ? device.data : "";
    if (!token) return false;
    await send("/driver/push", { token, platform: Platform.OS === "ios" ? "ios" : "android" });
    await SecureStore.setItemAsync(pushTokenKey, token);
    return true;
  } catch {
    return false;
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
