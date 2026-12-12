import Ionicons from "@expo/vector-icons/Ionicons";
import { Animated, Pressable, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";

export type ToastKind = "info" | "success" | "warning" | "error";

export interface InAppToastState {
  id: string;
  title: string;
  body?: string;
  kind: ToastKind;
  actionLabel?: string;
  onAction?: () => void;
}

export function ToastBanner({
  toast,
  anim,
  onDismiss,
}: {
  toast: InAppToastState | null;
  anim: Animated.Value;
  onDismiss: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  if (!toast) return null;

  const accent =
    toast.kind === "success"
      ? colors.success
      : toast.kind === "warning"
        ? colors.warning
        : toast.kind === "error"
          ? colors.danger
          : colors.primary;

  return (
    <Animated.View
      testID="mobile-inapp-toast"
      style={[
        s.container,
        {
          opacity: anim,
          transform: [
            { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-70, 0] }) },
          ],
        },
      ]}
    >
      <View style={[s.accent, { backgroundColor: accent }]} />
      <View style={s.bodyWrap}>
        <Text style={s.title} numberOfLines={1}>
          {toast.title}
        </Text>
        {Boolean(toast.body) && (
          <Text style={s.body} numberOfLines={2}>
            {toast.body}
          </Text>
        )}
      </View>
      {toast.actionLabel && toast.onAction && (
        <Pressable
          hitSlop={6}
          style={({ pressed }) => [s.actionBtn, pressed && { opacity: 0.75 }]}
          onPress={() => {
            const fn = toast.onAction;
            onDismiss();
            fn?.();
          }}
        >
          <Text style={s.actionTxt}>{toast.actionLabel}</Text>
        </Pressable>
      )}
      <Pressable hitSlop={8} onPress={onDismiss} style={s.closeBtn}>
        <Ionicons name="close" size={16} color={colors.textMuted} />
      </Pressable>
    </Animated.View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: {
    position: "absolute",
    top: 8,
    left: 12,
    right: 12,
    zIndex: 9999,
    elevation: 28,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surfaceElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  accent: { width: 4, alignSelf: "stretch" },
  bodyWrap: { flex: 1, paddingHorizontal: 11, paddingVertical: 10, gap: 2, minWidth: 0 },
  title: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  body: { color: colors.textMuted, fontSize: 12, lineHeight: 16 },
  actionBtn: {
    backgroundColor: colors.primarySurface,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 4,
  },
  actionTxt: { color: colors.primary, fontSize: 12, fontWeight: "700" },
  closeBtn: { paddingHorizontal: 10, paddingVertical: 12 },
}));
