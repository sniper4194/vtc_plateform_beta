import * as Location from "expo-location";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { c } from "./theme";

type Point = { latitude: number; longitude: number };
const SAINT_OUEN: Point = { latitude: 48.9117, longitude: 2.3340 };

function htmlFor(point: Point) {
  const { latitude, longitude } = point;
  return `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
html,body,#map{height:100%;margin:0;background:#dfe8ee}.leaflet-control-attribution{font:10px system-ui!important}
.driver{width:26px;height:26px;border-radius:50%;background:#1677ef;border:4px solid white;box-shadow:0 2px 8px #0007;display:grid;place-items:center}
.driver:after{content:'';width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-bottom:15px solid white;transform:translateY(-1px)}
</style></head><body><div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
const map=L.map('map',{zoomControl:false,attributionControl:true}).setView([${latitude},${longitude}],15);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(map);
const icon=L.divIcon({className:'',html:'<div class="driver"></div>',iconSize:[34,34],iconAnchor:[17,17]});
let driver=L.marker([${latitude},${longitude}],{icon}).addTo(map);
window.hopcabCenter=(lat,lng)=>{driver.setLatLng([lat,lng]);map.setView([lat,lng],16,{animate:true});};
</script></body></html>`;
}

/** Carte gratuite de préproduction : rendu Leaflet et tuiles OpenStreetMap, sans compte de facturation. */
export function DriverHomeMap() {
  const web = useRef<WebView>(null);
  const [point, setPoint] = useState<Point>(SAINT_OUEN);
  const [locating, setLocating] = useState(true);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const html = useMemo(() => htmlFor(point), []);

  async function center(ask = true) {
    setLocating(true);
    try {
      const permission = ask ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
      if (permission.status !== "granted") { setPermissionDenied(true); return; }
      setPermissionDenied(false);
      const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const next = { latitude: location.coords.latitude, longitude: location.coords.longitude };
      setPoint(next);
      web.current?.injectJavaScript(`window.hopcabCenter&&window.hopcabCenter(${next.latitude},${next.longitude});true;`);
    } catch { /* La carte reste centrée sur Saint-Ouen si le GPS est momentanément indisponible. */ }
    finally { setLocating(false); }
  }

  useEffect(() => { void center(false); }, []);

  return <View style={{ flex: 1 }}>
    <WebView
      ref={web}
      source={{ html, baseUrl: "https://hopcab.fr" }}
      originWhitelist={["https://*"]}
      javaScriptEnabled
      domStorageEnabled
      cacheEnabled
      allowsBackForwardNavigationGestures={false}
      setSupportMultipleWindows={false}
      onLoadEnd={() => web.current?.injectJavaScript(`window.hopcabCenter&&window.hopcabCenter(${point.latitude},${point.longitude});true;`)}
      style={{ flex: 1, backgroundColor: "#dfe8ee" }}
    />
    <Pressable accessibilityRole="button" accessibilityLabel="Recentrer la carte sur ma position" onPress={() => void center()} style={{ position: "absolute", right: 16, bottom: 94, width: 54, height: 54, borderRadius: 27, backgroundColor: c.cream, borderWidth: 2, borderColor: c.ink, alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 5, elevation: 6 }}>
      {locating ? <ActivityIndicator color={c.ink} /> : <Text style={{ color: c.ink, fontSize: 26, fontWeight: "900" }}>◎</Text>}
    </Pressable>
    {permissionDenied && <View style={{ position: "absolute", left: 16, right: 82, bottom: 96, padding: 10, borderRadius: 12, backgroundColor: c.cream, borderWidth: 1, borderColor: c.ink }}><Text style={{ color: c.ink, fontSize: 12 }}>Activez la localisation pour afficher votre position.</Text></View>}
  </View>;
}
