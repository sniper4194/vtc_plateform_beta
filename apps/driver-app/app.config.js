/**
 * Configuration Expo. La clé Google Maps n'est jamais écrite dans le dépôt :
 *   GOOGLE_MAPS_API_KEY=... npx expo run:android   (ou build EAS avec la variable d'environnement)
 * Sans clé, la carte native s'affiche vide/grise ; le reste de l'app fonctionne.
 */
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  // Notifications push (Firebase) : le fichier google-services.json est écrit par la CI depuis le secret GitHub
  // GOOGLE_SERVICES_JSON ; il n'est jamais dans le dépôt. Sans lui, l'APK fonctionne sans notifications push.
  const googleServices = fs.existsSync(path.join(__dirname, 'google-services.json')) ? './google-services.json' : undefined;
  const test = process.env.EXPO_PUBLIC_HOPCAB_TEST === '1';
  // APK « Visite » (provisoire, demande de l'utilisateur) : sans connexion, données fictives, installable à côté des autres.
  const visit = process.env.EXPO_PUBLIC_VISITE === '1';
  // Les APK production et préproduction utilisent chacun une clé injectée par la CI.
  // La restriction Android (nom de package + empreinte de signature) reste configurée côté Google Cloud.
  const key = process.env.GOOGLE_MAPS_API_KEY;
  // APK de test : autorise le HTTP simple (serveur d'un PC sur le même Wi-Fi). À ne PAS activer pour une version publiée.
  const cleartext = !test && process.env.ALLOW_CLEARTEXT === "1";
  return {
    ...config,
    ...(test ? { name: 'HopCab TEST', slug: 'hopcab-driver-test' } : {}),
    ...(visit ? { name: 'HopCab VISITE', slug: 'hopcab-driver-visite' } : {}),
    // Expo masque la valeur de la clé dans Constants.expoConfig. Cet indicateur non secret
    // permet seulement à l'interface de savoir si la carte a été incluse dans l'APK.
    extra: { ...(config.extra ?? {}), mapsEnabled: Boolean(key) },
    plugins: [
      ...(config.plugins ?? []),
      // Kotlin 1.9.25 : le compilateur Compose de expo-modules-core l'exige (Expo SDK 52 fournit 1.9.24 : « requires Kotlin version 1.9.25 »).
      ["expo-build-properties", { android: { kotlinVersion: "1.9.25", ...(cleartext ? { usesCleartextTraffic: true } : {}) } }],
    ],
    ios: { ...config.ios, ...(test ? {bundleIdentifier:'com.hopcab.driver.test'} : {}), ...(visit ? {bundleIdentifier:'com.hopcab.driver.visite'} : {}), config: { ...(config.ios?.config ?? {}), googleMapsApiKey: key } },
    android: { ...config.android, ...(googleServices ? { googleServicesFile: googleServices } : {}), ...(test ? {package:'com.hopcab.driver.test'} : {}), ...(visit ? {package:'com.hopcab.driver.visite'} : {}), config: { ...(config.android?.config ?? {}), googleMaps: { apiKey: key } } },
  };
};
