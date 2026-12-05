import { StatusBar } from "expo-status-bar";
import { Pressable, SafeAreaView, ScrollView, Text, View } from "react-native";
import { HOPCAB_THEMES, sizing, spacing, typography, type HopCabThemeName } from "./designSystem";
import type { ThemeStyle } from "./theme";

const choices: HopCabThemeName[] = ["classic", "menthe"];

export function ThemeChoice({ selected, onSelect, onClose }: {
  selected: ThemeStyle | null;
  onSelect: (style: ThemeStyle) => void;
  onClose?: () => void;
}) {
  const active = selected === "menthe" ? "menthe" : "classic";
  const shell = HOPCAB_THEMES[active];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: shell.colors.brand }}>
      <StatusBar style="light" backgroundColor={shell.colors.brand} />
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          padding: spacing.lg,
        }}
      >
        <View
          style={{
            backgroundColor: shell.colors.surface,
            borderRadius: shell.radius.modal,
            padding: spacing.xl,
            gap: spacing.lg,
          }}
        >
          <View style={{ gap: spacing.xs }}>
            <Text
              accessibilityRole="header"
              style={{
                color: shell.colors.text,
                fontSize: typography.pageTitle.fontSize,
                lineHeight: typography.pageTitle.lineHeight,
                fontWeight: typography.pageTitle.fontWeight,
              }}
            >
              Apparence
            </Text>
            <Text
              style={{
                color: shell.colors.textMuted,
                fontSize: typography.body.fontSize,
                lineHeight: typography.body.lineHeight,
              }}
            >
              Deux ambiances HopCab, une navigation identique.
            </Text>
          </View>

          {choices.map((name) => {
            const theme = HOPCAB_THEMES[name];
            const isSelected = active === name;
            const label = name === "classic" ? "Classique" : "Menthe";
            const description = name === "classic"
              ? "Sobre, lumineux et professionnel"
              : "Doux, frais et apaisant";

            return (
              <Pressable
                key={name}
                accessibilityRole="radio"
                accessibilityLabel={`${label}. ${description}`}
                accessibilityState={{ selected: isSelected }}
                onPress={() => onSelect(name)}
                style={{
                  minHeight: sizing.touchTarget,
                  backgroundColor: theme.colors.background,
                  borderRadius: theme.radius.card,
                  borderWidth: isSelected ? 2 : 1,
                  borderColor: isSelected ? theme.colors.interactive : theme.colors.border,
                  padding: spacing.sm,
                }}
              >
                <View
                  style={{
                    minHeight: 72,
                    backgroundColor: theme.colors.surface,
                    borderRadius: theme.radius.control,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.sm,
                  }}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text
                      style={{
                        color: theme.colors.text,
                        fontSize: typography.sectionTitle.fontSize,
                        lineHeight: typography.sectionTitle.lineHeight,
                        fontWeight: typography.sectionTitle.fontWeight,
                      }}
                    >
                      {label}
                    </Text>
                    <Text
                      style={{
                        color: theme.colors.textMuted,
                        fontSize: typography.caption.fontSize,
                        lineHeight: typography.caption.lineHeight,
                      }}
                    >
                      {description}
                    </Text>
                  </View>

                  <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs }}>
                    <View style={{ backgroundColor: theme.colors.brand, width: 18, height: 18, borderRadius: 9 }} />
                    <View style={{ backgroundColor: theme.colors.accent, width: 18, height: 18, borderRadius: 9 }} />
                    {isSelected && (
                      <View
                        accessibilityLabel="Thème sélectionné"
                        style={{
                          marginLeft: spacing.xs,
                          width: 24,
                          height: 24,
                          borderRadius: 12,
                          backgroundColor: theme.colors.interactive,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ color: theme.colors.onInteractive, fontWeight: "700" }}>✓</Text>
                      </View>
                    )}
                  </View>
                </View>
              </Pressable>
            );
          })}

          {onClose && (
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              style={{
                minHeight: sizing.touchTarget,
                alignItems: "center",
                justifyContent: "center",
                paddingHorizontal: spacing.md,
              }}
            >
              <Text style={{ color: shell.colors.interactive, fontSize: 16, fontWeight: "700" }}>
                Fermer
              </Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
