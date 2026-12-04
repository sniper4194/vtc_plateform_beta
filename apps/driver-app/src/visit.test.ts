import { afterEach, describe, expect, it, vi } from "vitest";
import { visitCsv, visitGet, visitSilent } from "./visit";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-secure-store", () => ({ canUseBiometricAuthentication: vi.fn(), getItemAsync: vi.fn(), setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));

const NOW = new Date("2026-12-04T20:00:00Z").getTime();
// Toutes les lectures faites par les écrans de l'application (voir useFetch / api dans src/ et App.tsx).
const READS = [
  "/driver/auth/session", "/public/services", "/driver/me", "/driver/home", "/driver/deadlines", "/driver/documents", "/driver/identity",
  "/driver/incidents", "/driver/lost-items", "/driver/notifications", "/driver/open-rides", "/driver/referral", "/driver/rescue/incoming",
  "/driver/rescue/status", "/driver/swaps", "/driver/evaluations", "/driver/intent", "/driver/loop", "/driver/offers", "/driver/payments",
  "/driver/queue", "/driver/rides?scope=upcoming", "/driver/rides?scope=history", "/driver/rescue/rescuers?rideId=visite-1",
  ...["day", "week", "fortnight", "month"].map((p) => `/driver/earnings?period=${p}`),
];

describe("mode Visite : données fictives", () => {
  it("a une réponse pour chaque écran", () => {
    for (const p of READS) expect(visitGet(p, NOW), p).not.toBeUndefined();
  });

  it("l'Agenda a des missions à venir, le Radar des courses, et chaque course a son détail", () => {
    const upcoming = visitGet("/driver/rides?scope=upcoming", NOW) as any[];
    const history = visitGet("/driver/rides?scope=history", NOW) as any[];
    expect(upcoming.length).toBeGreaterThan(0);
    expect(upcoming.every((r) => new Date(r.pickupAt).getTime() > NOW)).toBe(true);
    expect(history.every((r) => r.status === "COMPLETED")).toBe(true);
    for (const r of [...upcoming, ...history]) {
      expect((visitGet(`/driver/rides/${r.rideId}`, NOW) as any).reference).toBe(r.reference);
      expect(visitGet(`/driver/rides/${r.rideId}/proofs`, NOW)).toEqual([]);
      expect(visitGet(`/driver/rides/${r.rideId}/justificatif`, NOW)).toBeTruthy();
    }
    expect((visitGet("/driver/open-rides", NOW) as any).rides.length).toBeGreaterThan(0);
  });

  it("les gains additionnent les courses terminées de la période", () => {
    const week = visitGet("/driver/earnings?period=week", NOW) as any;
    expect(week.totals.netCents).toBe(week.rides.reduce((a: number, r: any) => a + r.netCents, 0));
    expect(week.totals.rides).toBeGreaterThan(0);
    expect(visitCsv("/driver/earnings/csv?period=week", NOW)).toContain("données fictives");
  });

  it("aucune adresse e-mail et un seul numéro, factice (que des zéros)", () => {
    const text = JSON.stringify(READS.map((p) => visitGet(p, NOW)));
    expect(text).not.toMatch(/@[\w-]+\.\w/);
    expect(new Set(text.match(/\+33[\d ]+/g))).toEqual(new Set(["+33 6 00 00 00 00"]));
  });

  it("les envois techniques sont ignorés en silence", () => {
    expect(visitSilent("/driver/location")).toBe(true);
    expect(visitSilent("/driver/push")).toBe(true);
    expect(visitSilent("/driver/open-rides/x/take")).toBe(false);
  });
});

describe("mode Visite : rien n'est envoyé", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

  it("lectures servies sans réseau, actions refusées, aucun appel fetch", async () => {
    vi.stubEnv("EXPO_PUBLIC_VISITE", "1");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();
    const { api, apiText, verifySession } = await vi.importActual<typeof import("./api")>("./api");
    expect((await api<any>("/driver/me")).firstName).toBe("Camille");
    await verifySession();
    await expect(api("/driver/open-rides/visite-radar-1/take", {})).rejects.toMatchObject({ code: "VISIT" });
    await expect(api("/driver/intent", undefined, "DELETE")).rejects.toMatchObject({ code: "VISIT" });
    await expect(api("/driver/location", { lat: 1, lng: 2 })).resolves.toEqual({});
    expect(await apiText("/driver/earnings/csv?period=week")).toContain("montant_eur");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sans le drapeau, l'application normale appelle bien le serveur", async () => {
    // Le workflow de l'APK Visite active le drapeau pour toute la machine : on le retire explicitement ici.
    vi.stubEnv("EXPO_PUBLIC_VISITE", "");
    const fetchMock = vi.fn(async () => new Response('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();
    const { api } = await vi.importActual<typeof import("./api")>("./api");
    await api("/driver/me");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
