import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { createThemedStyles } from "../../ui";

export interface MultiCallBarProps {
  heldTitle: string;
  targetMergeTitle: string;
  mergeBusy?: boolean;
  onSwap: () => void;
  onMerge: () => void;
  onEndHeld: () => void;
}

export function MultiCallBar({
  heldTitle,
  targetMergeTitle,
  mergeBusy = false,
  onSwap,
  onMerge,
  onEndHeld,
}: MultiCallBarProps) {
  const insets = useSafeAreaInsets();
  const s = useStyles();
  return (
    <View testID="multi-call-held-bar" style={[s.wrap, { top: Math.max(8, insets.top + 8) }]}>
      <View style={s.card}>
        <View style={s.headerRow}>
          <View style={s.badgeIcon}>
            <Ionicons name="pause" size={14} color="#fcd34d" />
          </View>
          <View style={s.titleBox}>
            <Text style={s.kicker} numberOfLines={1}>
              На удержании · 2-я линия
            </Text>
            <Text style={s.title} numberOfLines={1}>
              {heldTitle}
            </Text>
          </View>
          <Pressable
            testID="multi-call-end-held-btn"
            disabled={mergeBusy}
            onPress={onEndHeld}
            style={[s.endBtn, mergeBusy && s.dimmed]}
            accessibilityLabel="Завершить удержанный звонок"
          >
            <Ionicons
              name="call"
              size={15}
              color="#fff"
              style={{ transform: [{ rotate: "135deg" }] }}
            />
          </Pressable>
        </View>
        <View style={s.btnRow}>
          <Pressable
            testID="multi-call-swap-btn"
            disabled={mergeBusy}
            onPress={onSwap}
            style={[s.btn, s.swapBtn, mergeBusy && s.dimmed]}
          >
            <Ionicons name="swap-horizontal" size={15} color="#bae6fd" />
            <Text style={s.swapText}>Переключиться</Text>
          </Pressable>
          <Pressable
            testID="multi-call-merge-btn"
            disabled={mergeBusy}
            onPress={onMerge}
            style={[s.btn, s.mergeBtn, mergeBusy && s.dimmed]}
          >
            {mergeBusy ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Ionicons name="git-merge" size={15} color="#fff" />
            )}
            <Text style={s.mergeText} numberOfLines={1}>
              Объединить в «{targetMergeTitle}»
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { position: "absolute", left: 10, right: 10, zIndex: 920, elevation: 14 },
  card: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: 10,
    gap: 8,
  },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  badgeIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(245, 158, 11, 0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  titleBox: { flex: 1, minWidth: 0 },
  kicker: { color: "#fcd34d", fontSize: 10, fontWeight: "700", textTransform: "uppercase" },
  title: { color: colors.text, fontSize: 13, fontWeight: "700" },
  endBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: colors.danger,
    alignItems: "center",
    justifyContent: "center",
  },
  btnRow: { flexDirection: "row", gap: 8 },
  btn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  swapBtn: {
    backgroundColor: "rgba(14, 165, 233, 0.22)",
    borderWidth: 1,
    borderColor: "rgba(56, 189, 248, 0.45)",
  },
  swapText: { color: "#e0f2fe", fontSize: 12, fontWeight: "700" },
  mergeBtn: { backgroundColor: colors.success, flex: 1.35 },
  mergeText: { color: "#fff", fontSize: 12, fontWeight: "700", flexShrink: 1 },
  dimmed: { opacity: 0.6 },
}));
