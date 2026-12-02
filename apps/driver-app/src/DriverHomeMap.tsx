import { Text, View } from "react-native";
import { c } from "./theme";

/** Repli web : la vraie carte est fournie par DriverHomeMap.native.tsx dans l'APK. */
export function DriverHomeMap() {
  return <View style={{ flex: 1, backgroundColor: "#dfe8ee", alignItems: "center", justifyContent: "center", padding: 24 }}>
    <Text style={{ color: c.ink, fontWeight: "800", fontSize: 18 }}>Carte chauffeur</Text>
    <Text style={{ color: c.muted, marginTop: 6, textAlign: "center" }}>La position et la carte complète s’affichent dans l’application mobile.</Text>
  </View>;
}
