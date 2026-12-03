import { beforeEach, describe, expect, it, vi } from "vitest";
import { getPushState, postDriverNotification, pushStateText, registerPushToken, requestDriverNotifications, unregisterPushToken } from "./driverNotifications";

const native = vi.hoisted(() => ({
  platform: { OS: "android", Version: 34 },
  setHandler: vi.fn(),
  createChannel: vi.fn(),
  getPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  schedule: vi.fn(),
  getSaved: vi.fn(),
  setSaved: vi.fn(),
  deleteSaved: vi.fn(),
  pushToken: vi.fn(),
}));

vi.mock("react-native", () => ({ Platform: native.platform }));
vi.mock("expo-secure-store", () => ({ getItemAsync: native.getSaved, setItemAsync: native.setSaved, deleteItemAsync: native.deleteSaved }));
vi.mock("expo-notifications", () => ({
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 0 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  setNotificationHandler: native.setHandler,
  setNotificationChannelAsync: native.createChannel,
  getPermissionsAsync: native.getPermissions,
  requestPermissionsAsync: native.requestPermissions,
  scheduleNotificationAsync: native.schedule,
  getDevicePushTokenAsync: native.pushToken,
  deleteNotificationChannelAsync: vi.fn().mockResolvedValue(undefined),
}));

beforeEach(() => {
  vi.resetAllMocks();
  native.platform.OS = "android";
  native.platform.Version = 34;
});

describe("notifications du chauffeur", () => {
  it("crée les canaux Android (dont ceux des notifications push) avant de demander l’autorisation au premier démarrage", async () => {
    native.getPermissions.mockResolvedValue({ status: "denied", granted: false, canAskAgain: true });
    await requestDriverNotifications();
    expect(native.createChannel.mock.calls.map(([id, channel]) => [id, channel.sound])).toEqual([
      ["driver-offers-2", "notification_course.wav"],
      ["driver-landings-2", "notification_atterrissage.wav"],
      ["driver-messages", undefined],
    ]);
    expect("sound" in native.createChannel.mock.calls[2][1]).toBe(false);
    expect(native.createChannel.mock.invocationCallOrder[1]).toBeLessThan(native.requestPermissions.mock.invocationCallOrder[0]);
    expect(native.requestPermissions).toHaveBeenCalledOnce();
    expect(native.setSaved).toHaveBeenCalledWith("driver_notification_permission_asked", "1");
  });

  it("respecte un refus sans relancer la demande et permet le repli dans l’application", async () => {
    native.getPermissions.mockResolvedValue({ status: "denied", granted: false, canAskAgain: true });
    native.getSaved.mockResolvedValue("1");
    await requestDriverNotifications();
    expect(native.requestPermissions).not.toHaveBeenCalled();
    expect(await postDriverNotification("offer", "Nouvelle course", "Offre disponible")).toBe(false);
    expect(native.schedule).not.toHaveBeenCalled();
  });

  it("utilise le canal Android et le son correspondant à l’événement", async () => {
    native.getPermissions.mockResolvedValue({ status: "granted", granted: true });
    expect(await postDriverNotification("landing", "Vol arrivé", "Le vol est posé")).toBe(true);
    expect(native.schedule).toHaveBeenCalledWith({
      content: { title: "Vol arrivé", body: "Le vol est posé", sound: "notification_atterrissage.wav" },
      trigger: { channelId: "driver-landings-2" },
    });
  });

  it("publie une notification immédiate sur iOS", async () => {
    native.platform.OS = "ios";
    native.getPermissions.mockResolvedValue({ status: "granted", granted: true });
    expect(await postDriverNotification("offer", "Nouvelle course", "Offre disponible")).toBe(true);
    expect(native.schedule).toHaveBeenCalledWith({
      content: { title: "Nouvelle course", body: "Offre disponible", sound: "notification_course.wav" },
      trigger: null,
    });
  });

  it("conserve les alertes intégrées sur le web et en cas d’échec natif", async () => {
    native.getPermissions.mockResolvedValue({ granted: true });
    native.schedule.mockRejectedValue(new Error("service indisponible"));
    expect(await postDriverNotification("offer", "Nouvelle course", "Offre disponible")).toBe(false);

    native.platform.OS = "web";
    native.getPermissions.mockClear();
    await requestDriverNotifications();
    expect(await postDriverNotification("offer", "Nouvelle course", "Offre disponible")).toBe(false);
    expect(native.getPermissions).not.toHaveBeenCalled();
  });
});

describe("notifications push", () => {
  const TOKEN = "fcm-jeton-0123456789-abcdefghij";

  it("donne le jeton du téléphone au serveur une fois l'autorisation accordée", async () => {
    native.getPermissions.mockResolvedValue({ status: "granted", granted: true });
    native.pushToken.mockResolvedValue({ type: "android", data: TOKEN });
    native.setSaved.mockResolvedValue(undefined);
    const send = vi.fn().mockResolvedValue({ ok: true });
    expect(await registerPushToken(send)).toEqual({ status: "ok" });
    expect(send).toHaveBeenCalledWith("/driver/push", { token: TOKEN, platform: "android" });
    expect(native.setSaved).toHaveBeenCalledWith("driver_push_token", TOKEN);
    expect(getPushState()).toEqual({ status: "ok" });
    expect(pushStateText(getPushState()).ok).toBe(true);
  });

  it("dit pourquoi le téléphone ne sonnera pas : refus, APK sans Firebase, serveur, web", async () => {
    const send = vi.fn();
    native.getPermissions.mockResolvedValue({ status: "denied", granted: false, canAskAgain: false });
    expect(await registerPushToken(send)).toEqual({ status: "denied", canAskAgain: false });
    expect(pushStateText(getPushState()).text).toMatch(/réglages du téléphone/);

    native.getPermissions.mockResolvedValue({ status: "granted", granted: true });
    native.pushToken.mockRejectedValue(new Error("Default FirebaseApp is not initialized"));
    const r = await registerPushToken(send);
    expect(r).toMatchObject({ status: "no-firebase", detail: "Default FirebaseApp is not initialized" });
    expect(pushStateText(r).text).toMatch(/Installez la dernière version/);
    expect(send).not.toHaveBeenCalled();

    native.pushToken.mockResolvedValue({ type: "android", data: TOKEN });
    const failing = vi.fn().mockRejectedValue(Object.assign(new Error("Introuvable"), { status: 404 }));
    expect(await registerPushToken(failing)).toEqual({ status: "server", detail: "404" });

    native.platform.OS = "web";
    expect(await registerPushToken(send)).toEqual({ status: "unsupported" });
  });

  it("« Réessayer » redemande l'autorisation si Android le permet encore", async () => {
    native.getPermissions.mockResolvedValue({ status: "denied", granted: false, canAskAgain: true });
    native.requestPermissions.mockResolvedValue({ status: "granted", granted: true });
    native.pushToken.mockResolvedValue({ type: "android", data: TOKEN });
    native.setSaved.mockResolvedValue(undefined);
    const send = vi.fn().mockResolvedValue({});
    expect(await registerPushToken(send)).toEqual({ status: "denied", canAskAgain: true });
    expect(native.requestPermissions).not.toHaveBeenCalled();
    expect(await registerPushToken(send, true)).toEqual({ status: "ok" });
    expect(native.requestPermissions).toHaveBeenCalledOnce();
  });

  it("à la déconnexion, le serveur oublie ce téléphone", async () => {
    native.getSaved.mockResolvedValue(TOKEN);
    const send = vi.fn().mockResolvedValue({ ok: true });
    await unregisterPushToken(send);
    expect(send).toHaveBeenCalledWith("/driver/push/remove", { token: TOKEN });
    expect(native.deleteSaved).toHaveBeenCalledWith("driver_push_token");
  });

  it("déconnexion sans réseau : n'empêche pas de quitter", async () => {
    native.getSaved.mockResolvedValue(TOKEN);
    await expect(unregisterPushToken(vi.fn().mockRejectedValue(new Error("hors ligne")))).resolves.toBeUndefined();
  });
});
