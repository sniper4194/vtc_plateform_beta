import Constants from "expo-constants";
import * as Location from "expo-location";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import MapView, { PROVIDER_GOOGLE, type Region } from "react-native-maps";
import { c } from "./theme";

const PARIS: Region = { latitude: 48.8566, longitude: 2.3522, latitudeDelta: 0.09, longitudeDelta: 0.09 };
const hasKey = () => Boolean((Constants.expoConfig as any)?.extra?.mapsEnabled);

export function DriverHomeMap() {
  const map = useRef<MapView>(null);
  const [region, setRegion] = useState<Region>(PARIS);
  const [locating, setLocating] = useState(true);
  const [permissionDenied, setPermissionDenied] = useState(false);

  async function center(ask = true) {
    setLocating(true);
    try {
      const permission = ask ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
      if (permission.status !== "granted") { setPermissionDenied(true); return; }
      setPermissionDenied(false);
      const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const next = { latitude: location.coords.latitude, longitude: location.coords.longitude, latitudeDelta: 0.035, longitudeDelta: 0.035 };
      setRegion(next);
      map.current?.animateToRegion(next, 450);
    } catch { /* La carte reste utilisable même sans position instantanée. */ }
    finally { setLocating(false); }
  }

  useEffect(() => { void center(false); }, []);

  if (!hasKey()) {
    return <View style={{ flex: 1, backgroundColor: "#dfe8ee", alignItems: "center", justifyContent: "center", padding: 28 }}>
      <Text style={{ color: c.ink, fontWeight: "800", fontSize: 18, textAlign: "center" }}>Carte indisponible dans cette version</Text>
      <Text style={{ color: c.muted, marginTop: 8, textAlign: "center" }}>La clé Google Maps doit être ajoutée lors de la compilation de l’APK.</Text>
    </View>;
  }

  return <View style={{ flex: 1 }}>
    <MapView ref={map} provider={PROVIDER_GOOGLE} style={{ flex: 1 }} initialRegion={region} showsUserLocation showsMyLocationButton={false} toolbarEnabled={false} rotateEnabled={false} />
    <Pressable accessibilityRole="button" accessibilityLabel="Recentrer la carte sur ma position" onPress={() => void center()} style={{ position: "absolute", right: 16, bottom: 18, width: 52, height: 52, borderRadius: 26, backgroundColor: c.cream, borderWidth: 2, borderColor: c.ink, alignItems: "center", justifyContent: "center" }}>
      {locating ? <ActivityIndicator color={c.ink} /> : <Text style={{ color: c.ink, fontSize: 25, fontWeight: "900" }}>◎</Text>}
    </Pressable>
    {permissionDenied && <View style={{ position: "absolute", left: 16, right: 80, bottom: 18, padding: 10, borderRadius: 12, backgroundColor: c.cream, borderWidth: 1, borderColor: c.ink }}><Text style={{ color: c.ink, fontSize: 12 }}>Activez la localisation pour voir votre position.</Text></View>}
  </View>;
}
