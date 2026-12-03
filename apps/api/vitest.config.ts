import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://vtc:vtc@localhost:5432/vtc_test?schema=public",
      ADMIN_TOKEN: "test-admin-token-test-admin-token",
      TOKEN_SECRET: "test-token-secret-test-token-secret",
      DISABLE_WORKERS: "1",
      OTP_IP_PER_MIN: "100000", LOGIN_IP_PER_MIN: "100000", // les limites par IP sont testées explicitement
      IDENTITY_CHECKS: "0", // les tests de parcours se mettent en ligne sans selfie ; le contrôle est testé explicitement
      GEOCODER: "0", // aucun appel au service d'adresses pendant les tests ; aéroports et gares restent reconnus
      AIRPORT_BADGE_ENABLED: "0", // les tests de parcours partent de CDG sans badge ; la règle du badge aéroport est testée explicitement
      VEHICLE_RULES: "0", // les tests de parcours créent des véhicules sans caractéristiques ; le contrôle est testé explicitement
      PRICE_LADDER: "0", // les tests de parcours supposent un prix stable ; l'échelle est testée explicitement
      RESCUE_WAVE_SEC: "0", // les tests d'appel à tous supposent une diffusion simultanée ; les vagues par proximité sont testées explicitement
      APPLY_IP_PER_HOUR: "100000", // la limite des dépôts de candidature est testée explicitement
      TRACK_IP_PER_MIN: "100000", // la limite par IP des liens de suivi est testée explicitement
      // Gel HopCab Trip : les tests de parcours couvrent tous les services ; le gel est testé explicitement (services.test.ts).
      SERVICE_HOPCAB_TRIP_ENABLED: "true", SERVICE_B2C_ENABLED: "true", SERVICE_MARKETPLACE_ENABLED: "true", SERVICE_DRIVER_OPEN_SIGNUP_ENABLED: "true",
      SERVICE_LOYALTY_ENABLED: "true", SERVICE_CRM_ENABLED: "true", SERVICE_CARBON_ENABLED: "true",
      DRIVER_DEV_OTP: "000000", // les tests de parcours se connectent avec le code de dév ; les tests OTP le retirent
    },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
