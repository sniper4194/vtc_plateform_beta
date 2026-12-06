import Constants from "expo-constants";
import * as Location from "expo-location";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import MapView, { Marker, PROVIDER_GOOGLE, type MapStyleElement } from "react-native-maps";
import { c } from "./theme";

type Point = { latitude: number; longitude: number; heading?: number };
const SAINT_OUEN: Point = { latitude: 48.9117, longitude: 2.3340, heading: 0 };
const DELTA = { latitudeDelta: 0.018, longitudeDelta: 0.012 };

const LIGHT_MAP: MapStyleElement[] = [
  { elementType: "geometry", stylers: [{ color: "#edf0f2" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#596777" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#f7f8f8" }] },
  { featureType: "administrative", elementType: "geometry", stylers: [{ visibility: "off" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#d8dee3" }] },
  { featureType: "road", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "road.local", elementType: "labels", stylers: [{ visibility: "simplified" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#cbdce8" }] },
];

const DARK_MAP: MapStyleElement[] = [
  { elementType: "geometry", stylers: [{ color: "#172331" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#9bacbb" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#172331" }] },
  { featureType: "administrative", elementType: "geometry", stylers: [{ visibility: "off" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#2b3b4b" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#16212d" }] },
  { featureType: "road", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "road.local", elementType: "labels", stylers: [{ visibility: "simplified" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0d3048" }] },
];

function DriverMarker({ heading = 0 }: { heading?: number }) {
  return (
    <View style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
      <View style={{ position: "absolute", width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(247,179,10,.22)", borderWidth: 1, borderColor: "rgba(247,179,10,.45)" }} />
      <View style={{ width: 22, height: 32, borderRadius: 8, borderWidth: 3, borderColor: "#fff", backgroundColor: "#f7b30a", transform: [{ rotate: `${heading}deg` }], shadowColor: "#0b2a4a", shadowOpacity: 0.22, shadowRadius: 3, elevation: 3 }}>
        <View style={{ position: "absolute", top: 5, left: 3, right: 3, height: 5, borderRadius: 3, backgroundColor: "#0b2a4a" }} />
        <View style={{ position: "absolute", bottom: 4, left: 3, right: 3, height: 5, borderRadius: 3, backgroundColor: "#0b2a4a" }} />
      </View>
    </View>
  );
}

export function DriverHomeMap({ dark = false }: { dark?: boolean }) {
  const map = useRef<MapView>(null);
  const [point, setPoint] = useState<Point>(SAINT_OUEN);
  const [locating, setLocating] = useState(true);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const mapsEnabled = Boolean(Constants.expoConfig?.extra?.mapsEnabled);

  async function center(ask = true) {
    setLocating(true);
    try {
      const permission = ask ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
      if (permission.status !== "granted") { setPermissionDenied(true); return; }
      setPermissionDenied(false);
      const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const heading = location.coords.heading != null && location.coords.heading >= 0 ? location.coords.heading : point.heading;
      const next = { latitude: location.coords.latitude, longitude: location.coords.longitude, heading };
      setPoint(next);
      map.current?.animateToRegion({ ...next, ...DELTA }, 450);
    } catch { /* La dernière position reste affichée si le GPS est momentanément indisponible. */ }
    finally { setLocating(false); }
  }

  useEffect(() => { void center(false); }, []);

  if (!mapsEnabled) {
    return (
      <View style={{ flex: 1, backgroundColor: dark ? "#172331" : "#e8ecef", alignItems: "center", justifyContent: "center", padding: 28 }}>
        <Text style={{ color: dark ? "#f7f8f8" : "#13263b", fontSize: 17, fontWeight: "800", textAlign: "center" }}>Google Maps est prêt à être activé</Text>
        <Text style={{ color: dark ? "#aebac5" : "#596777", fontSize: 13, lineHeight: 19, textAlign: "center", marginTop: 7 }}>La clé cartographique doit être ajoutée à la compilation sécurisée.</Text>
      </View>
    );
  }

  return <View style={{ flex: 1 }}>
    <MapView
      ref={map}
      provider={PROVIDER_GOOGLE}
      style={{ flex: 1 }}
      initialRegion={{ ...point, ...DELTA }}
      customMapStyle={dark ? DARK_MAP : LIGHT_MAP}
      showsBuildings={false}
      showsIndoors={false}
      showsPointsOfInterest={false}
      showsTraffic={false}
      showsUserLocation={false}
      showsMyLocationButton={false}
      toolbarEnabled={false}
      mapPadding={{ top: 12, right: 12, bottom: 72, left: 12 }}
    >
      <Marker coordinate={point} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
        <DriverMarker heading={point.heading} />
      </Marker>
    </MapView>
    <Pressable accessibilityRole="button" accessibilityLabel="Recentrer la carte sur ma position" onPress={() => void center()} style={{ position: "absolute", right: 16, bottom: 82, width: 46, height: 46, borderRadius: 14, backgroundColor: c.cream, borderWidth: 1, borderColor: c.line, alignItems: "center", justifyContent: "center", shadowColor: "#0b2a4a", shadowOpacity: 0.08, shadowRadius: 3, elevation: 2 }}>
      {locating ? <ActivityIndicator color={c.ink} /> : <Text style={{ color: c.ink, fontSize: 23, fontWeight: "800" }}>◎</Text>}
    </Pressable>
    {permissionDenied && <View style={{ position: "absolute", left: 16, right: 74, bottom: 82, padding: 10, borderRadius: 12, backgroundColor: c.cream, borderWidth: 1, borderColor: c.line }}><Text style={{ color: c.ink, fontSize: 12 }}>Activez la localisation pour afficher votre position.</Text></View>}
  </View>;
}
