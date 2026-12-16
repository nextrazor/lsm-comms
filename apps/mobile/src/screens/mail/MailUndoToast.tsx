import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { MailUndoToastState } from "../../hooks/useMailDomain";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";

export interface MailUndoToastProps {
  toast: MailUndoToastState | null;
  onDismiss: () => void;
}

export function MailUndoToast({ toast, onDismiss }: MailUndoToastProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const toastKey = toast ? `${toast.label}:${toast.expiresAt ?? 0}` : null;
  const [collapsedKey, setCollapsedKey] = useState<string | null>(null);
  const collapsed = Boolean(toastKey && collapsedKey === toastKey);

  useEffect(() => {
    setBusy(false);
    if (!toast?.expiresAt) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      const rem = Math.max(0, Math.ceil((toast.expiresAt ?? 0) - Date.now()) / 1000);
      setSecondsLeft(Math.ceil(rem));
    };
    update();
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, [toast?.expiresAt]);

  if (!toast) return null;

  return (
    <View style={s.container} testID="mail-undo-toast">
      <View style={[s.pill, collapsed && s.pillCollapsed]}>
        <Ionicons name="checkmark-circle" size={18} color={colors.accent} />
        <Pressable
          style={s.labelTouch}
          onPress={collapsed ? () => setCollapsedKey(null) : undefined}
        >
          <Text style={s.label} numberOfLines={collapsed ? 1 : 2}>
            {toast.label}
            {toast.expiresAt && secondsLeft > 0 ? ` (${secondsLeft}с)` : ""}
          </Text>
        </Pressable>
        {!collapsed && toast.undo ? (
          <Pressable
            disabled={busy}
            onPress={() => {
              if (!toast.undo || busy) return;
              setBusy(true);
              void toast
                .undo()
                .catch(() => {})
                .finally(() => {
                  setBusy(false);
                  onDismiss();
                });
            }}
            style={s.undoBtn}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Text style={[s.undoText, TABULAR_NUMS]}>Отменить</Text>
            )}
          </Pressable>
        ) : null}
        <Pressable
          testID="mail-undo-toast-collapse"
          onPress={() => setCollapsedKey((prev) => (prev === toastKey ? null : toastKey))}
          hitSlop={8}
          accessibilityLabel={collapsed ? "Развернуть уведомление" : "Свернуть уведомление"}
        >
          <Ionicons
            name={collapsed ? "chevron-down" : "chevron-up"}
            size={16}
            color={colors.textDim}
          />
        </Pressable>
        <Pressable
          testID="mail-undo-toast-dismiss"
          onPress={onDismiss}
          hitSlop={8}
          accessibilityLabel="Закрыть уведомление"
        >
          <Ionicons name="close" size={16} color={colors.textDim} />
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 16,
    zIndex: 40,
    alignItems: "center",
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    width: "100%",
    maxWidth: 480,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    paddingHorizontal: 12,
    paddingVertical: 10,
    shadowColor: "#000000",
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  pillCollapsed: { paddingVertical: 7 },
  labelTouch: { flex: 1, minWidth: 0 },
  label: { color: colors.text, fontSize: 13, fontWeight: "600" },
  undoBtn: {
    borderRadius: 8,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  undoText: { color: colors.accent, fontSize: 12.5, fontWeight: "800" },
}));
