import * as Location from "expo-location";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { c } from "./theme";

type Point = { latitude: number; longitude: number };
const SAINT_OUEN: Point = { latitude: 48.9117, longitude: 2.3340 };

function htmlFor(point: Point, dark: boolean) {
  const { latitude, longitude } = point;
  const mapBackground = dark ? "#172331" : "#e8ecef";
  const tileFilter = dark
    ? "grayscale(1) invert(.88) hue-rotate(175deg) brightness(.62) contrast(.9)"
    : "grayscale(.82) saturate(.35) brightness(1.08) contrast(.82)";
  return `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
html,body,#map{height:100%;margin:0;background:${mapBackground}}
.leaflet-tile-pane{filter:${tileFilter}}
.leaflet-control-attribution{font:9px system-ui!important;background:rgba(255,255,255,.72)!important;color:#425466!important}
.leaflet-control-attribution a{color:#174f82!important}
.driver-wrap{position:relative;width:42px;height:42px;display:grid;place-items:center}
.driver-pulse{position:absolute;width:38px;height:38px;border-radius:50%;background:rgba(247,179,10,.23);animation:pulse 1.8s ease-out infinite}
.driver-car{position:relative;width:20px;height:30px;border-radius:8px 8px 6px 6px;background:#f7b30a;border:3px solid #fff;box-shadow:0 1px 3px rgba(11,42,74,.28)}
.driver-car:before,.driver-car:after{content:'';position:absolute;left:3px;right:3px;height:5px;border-radius:3px;background:#0b2a4a}
.driver-car:before{top:5px}.driver-car:after{bottom:4px}
@keyframes pulse{0%{transform:scale(.6);opacity:.9}75%,100%{transform:scale(1.45);opacity:0}}
@media (prefers-reduced-motion:reduce){.driver-pulse{animation:none}}
</style></head><body><div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
const map=L.map('map',{zoomControl:false,attributionControl:true}).setView([${latitude},${longitude}],15);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(map);
const icon=L.divIcon({className:'',html:'<div class="driver-wrap"><div class="driver-pulse"></div><div class="driver-car"></div></div>',iconSize:[42,42],iconAnchor:[21,21]});
let driver=L.marker([${latitude},${longitude}],{icon,zIndexOffset:1000}).addTo(map);
window.hopcabCenter=(lat,lng)=>{driver.setLatLng([lat,lng]);map.setView([lat,lng],16,{animate:true});};
</script></body></html>`;
}

/** Carte de préproduction : OSM reste la source, avec une atténuation visuelle HopCab côté affichage. */
export function DriverHomeMap({ dark = false }: { dark?: boolean }) {
  const web = useRef<WebView>(null);
  const [point, setPoint] = useState<Point>(SAINT_OUEN);
  const [locating, setLocating] = useState(true);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const html = useMemo(() => htmlFor(point, dark), [dark]);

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
      key={dark ? "dark-map" : "light-map"}
      ref={web}
      source={{ html, baseUrl: "https://hopcab.fr" }}
      originWhitelist={["https://*"]}
      javaScriptEnabled
      domStorageEnabled
      cacheEnabled
      allowsBackForwardNavigationGestures={false}
      setSupportMultipleWindows={false}
      onLoadEnd={() => web.current?.injectJavaScript(`window.hopcabCenter&&window.hopcabCenter(${point.latitude},${point.longitude});true;`)}
      style={{ flex: 1, backgroundColor: dark ? "#172331" : "#e8ecef" }}
    />
    <Pressable accessibilityRole="button" accessibilityLabel="Recentrer la carte sur ma position" onPress={() => void center()} style={{ position: "absolute", right: 16, bottom: 82, width: 46, height: 46, borderRadius: 14, backgroundColor: c.cream, borderWidth: 1, borderColor: c.line, alignItems: "center", justifyContent: "center", shadowColor: "#0b2a4a", shadowOpacity: 0.08, shadowRadius: 3, elevation: 2 }}>
      {locating ? <ActivityIndicator color={c.ink} /> : <Text style={{ color: c.ink, fontSize: 23, fontWeight: "800" }}>◎</Text>}
    </Pressable>
    {permissionDenied && <View style={{ position: "absolute", left: 16, right: 74, bottom: 82, padding: 10, borderRadius: 12, backgroundColor: c.cream, borderWidth: 1, borderColor: c.line }}><Text style={{ color: c.ink, fontSize: 12 }}>Activez la localisation pour afficher votre position.</Text></View>}
  </View>;
}
