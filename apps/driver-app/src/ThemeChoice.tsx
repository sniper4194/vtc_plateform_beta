import { StatusBar } from "expo-status-bar";
import { Pressable, SafeAreaView, ScrollView, Text, View } from "react-native";
import type { ThemeStyle } from "./theme";

const styles = [
  { id: "hopcab", label: "Bleu nuit", background: "#0f172a", surface: "#1e293b", ink: "#f8fafc", blue: "#f4b301", yellow: "#f4b301", weight: "700" },
  { id: "classic", label: "Classique", background: "#f4f3ef", surface: "#ffffff", ink: "#13263b", blue: "#0b2a4a", yellow: "#f7b30a", weight: "700" },
  { id: "menthe", label: "Menthe", background: "#f0fbf5", surface: "#ffffff", ink: "#13244f", blue: "#13244f", yellow: "#82e4b6", weight: "700" },
  { id: "signature", label: "Signature", background: "#0b2a4a", surface: "#fffaf0", ink: "#0b2a4a", blue: "#b52216", yellow: "#ee2a14", weight: "700" },
  { id: "prestige", label: "Prestige", background: "#0d0b08", surface: "#211a0d", ink: "#fff5d8", blue: "#e1b54a", yellow: "#f4cd67", weight: "700" },
] as const;

export function ThemeChoice({ selected, onSelect, onClose }: {
  selected: ThemeStyle | null;
  onSelect: (style: ThemeStyle) => void;
  onClose?: () => void;
}) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#0b2a4a" }}>
      <StatusBar style="light" backgroundColor="#0b2a4a" />
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 12 }}>
        <View style={{ backgroundColor: "#ffffff", borderRadius: 26, padding: 24, gap: 18 }}>
          <Text accessibilityRole="header" style={{ color: "#13263b", fontSize: 26, fontWeight: "700" }}>Choisir un thème</Text>
          {styles.map((style) => (
            <Pressable key={style.id} accessibilityRole="button" accessibilityLabel={style.label} accessibilityState={{ selected: selected === style.id }}
              onPress={() => onSelect(style.id)}
              style={{ backgroundColor: style.background, borderRadius: 16, borderWidth: selected === style.id ? 3 : 1, borderColor: selected === style.id ? style.blue : "#a5a9b0", padding: 7 }}>
              <View style={{ backgroundColor: style.surface, borderRadius: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 14 }}>
                <Text style={{ fontSize: 18, color: style.ink, fontWeight: style.weight }}>{style.label}</Text>
                <View style={{ flexDirection: "row", gap: 7 }}>
                  <View style={{ backgroundColor: style.blue, width: 16, height: 16, borderRadius: 8 }} />
                  <View style={{ backgroundColor: style.yellow, width: 16, height: 16, borderRadius: 8 }} />
                </View>
              </View>
            </Pressable>
          ))}
          {onClose && (
            <Pressable onPress={onClose} accessibilityRole="button" style={{ alignSelf: "center", padding: 12 }}>
              <Text style={{ color: "#1552a0", fontWeight: "700" }}>Fermer</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
