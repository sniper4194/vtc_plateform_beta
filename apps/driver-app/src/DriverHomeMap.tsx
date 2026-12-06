import { Text, View } from "react-native";

/** Repli web : la vraie carte est fournie par DriverHomeMap.native.tsx dans l'APK. */
export function DriverHomeMap({ dark = false }: { dark?: boolean }) {
  return <View style={{ flex: 1, backgroundColor: dark ? "#172331" : "#e8ecef", alignItems: "center", justifyContent: "center", padding: 24 }}>
    <Text style={{ color: "#13263b", fontWeight: "800", fontSize: 18 }}>Carte chauffeur</Text>
    <Text style={{ color: "#505d6c", marginTop: 6, textAlign: "center" }}>La position et la carte complète s’affichent dans l’application mobile.</Text>
  </View>;
}
