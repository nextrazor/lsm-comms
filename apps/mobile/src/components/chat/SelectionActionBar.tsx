import { Ionicons } from "@expo/vector-icons";
import { Alert, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";

export function SelectionActionBar({
  selectedCount,
  forwardCount,
  canForward,
  canDelete,
  onForward,
  onDelete,
  onCancel,
}: {
  selectedCount: number;
  forwardCount: number;
  canForward: boolean;
  canDelete: boolean;
  onForward: () => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();

  return (
    <View style={[s.bar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Отменить выбор (${selectedCount})`}
        onPress={onCancel}
        style={({ pressed }) => [s.cancelBtn, pressed && { opacity: 0.72 }]}
      >
        <Ionicons name="close" size={18} color={colors.textSecondary} />
        <Text style={[s.countTxt, TABULAR_NUMS]}>{selectedCount}</Text>
      </Pressable>

      <View style={s.actions}>
        <Pressable
          disabled={!canForward || forwardCount === 0}
          onPress={onForward}
          style={({ pressed }) => [
            s.actionBtn,
            (!canForward || forwardCount === 0) && s.disabled,
            pressed && { opacity: 0.76 },
          ]}
        >
          <Ionicons name="arrow-redo-outline" size={18} color={colors.primary} />
          <Text style={[s.actionTxt, { color: colors.primary }]}>
            Переслать{forwardCount > 0 ? ` (${forwardCount})` : ""}
          </Text>
        </Pressable>

        {canDelete ? (
          <Pressable
            onPress={() =>
              Alert.alert("Удалить выбранные?", `Будет удалено: ${selectedCount}`, [
                { text: "Отмена", style: "cancel" },
                { text: "Удалить", style: "destructive", onPress: onDelete },
              ])
            }
            style={({ pressed }) => [s.dangerBtn, pressed && { opacity: 0.76 }]}
          >
            <Ionicons name="trash-outline" size={18} color={colors.dangerText} />
            <Text style={[s.actionTxt, { color: colors.dangerText }]}>Удалить</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 10,
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
  },
  cancelBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: c.surfaceAlt,
  },
  countTxt: { fontSize: 13.5, fontWeight: "700", color: c.text },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 14,
    backgroundColor: c.primarySurface,
  },
  dangerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 14,
    backgroundColor: c.dangerSurface,
  },
  actionTxt: { fontSize: 13.5, fontWeight: "700" },
  disabled: { opacity: 0.45 },
}));
