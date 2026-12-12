import Ionicons from "@expo/vector-icons/Ionicons";
import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppTheme } from "../theme";
import { createThemedStyles, type IoniconName } from "./styles";

export interface ActionSheetItem {
  key?: string;
  label: string;
  subtitle?: string;
  icon?: IoniconName;
  tone?: "default" | "primary" | "danger" | "accent";
  disabled?: boolean;
  testID?: string;
  onPress: () => void;
}

interface ActionSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  header?: ReactNode;
  items: readonly ActionSheetItem[];
  cancelLabel?: string;
  /** Default false: uses in-tree overlay safe inside nested RN Modals (iOS fix). Set true on screens with tab bars. */
  asModal?: boolean;
  testID?: string;
}

export function ActionSheet({
  visible,
  onClose,
  title,
  subtitle,
  header,
  items,
  cancelLabel = "Отмена",
  asModal = false,
  testID,
}: ActionSheetProps) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  if (!visible) return null;

  const toneColor = (t?: ActionSheetItem["tone"]) =>
    t === "danger"
      ? colors.dangerText
      : t === "primary"
        ? colors.primaryText
        : t === "accent"
          ? colors.violetText
          : colors.text;

  const content = (
    <View testID={testID} style={asModal ? styles.modalRoot : styles.inTreeRoot}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <View style={styles.grabber} />
        {(title || subtitle) && (
          <View style={styles.titleBlock}>
            {title ? (
              <Text style={styles.title} numberOfLines={2}>
                {title}
              </Text>
            ) : null}
            {subtitle ? (
              <Text style={styles.subtitle} numberOfLines={2}>
                {subtitle}
              </Text>
            ) : null}
          </View>
        )}
        {header}
        <ScrollView style={styles.list} bounces={false}>
          {items.map((it, idx) => (
            <Pressable
              key={it.key ?? `${it.label}-${idx}`}
              testID={it.testID}
              disabled={it.disabled}
              onPress={() => {
                onClose();
                it.onPress();
              }}
              style={({ pressed }) => [
                styles.row,
                idx > 0 && styles.rowSep,
                pressed && { backgroundColor: colors.surfaceHover },
                it.disabled && { opacity: 0.45 },
              ]}
            >
              {it.icon ? <Ionicons name={it.icon} size={19} color={toneColor(it.tone)} /> : null}
              <View style={styles.rowText}>
                <Text style={[styles.rowLabel, { color: toneColor(it.tone) }]} numberOfLines={1}>
                  {it.label}
                </Text>
                {it.subtitle ? (
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {it.subtitle}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ))}
        </ScrollView>
        <Pressable
          onPress={onClose}
          style={({ pressed }) => [styles.cancelBtn, pressed && { opacity: 0.72 }]}
        >
          <Text style={styles.cancelText}>{cancelLabel}</Text>
        </Pressable>
      </View>
    </View>
  );

  return asModal ? (
    <Modal visible transparent statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      {content}
    </Modal>
  ) : (
    content
  );
}

const useStyles = createThemedStyles((colors) => ({
  inTreeRoot: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.overlay,
    justifyContent: "flex-end",
    zIndex: 1000,
    elevation: 24,
  },
  modalRoot: { flex: 1, backgroundColor: colors.overlay, justifyContent: "flex-end" },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingBottom: 16,
    maxHeight: "82%",
  },
  grabber: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceBorderStrong,
    marginTop: 8,
    marginBottom: 6,
  },
  titleBlock: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
    gap: 2,
  },
  title: { color: colors.text, fontSize: 14, fontWeight: "700", textAlign: "center" },
  subtitle: { color: colors.textMuted, fontSize: 12, textAlign: "center" },
  list: { flexGrow: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 13,
  },
  rowSep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.surfaceBorder },
  rowText: { flex: 1, gap: 1 },
  rowLabel: { fontSize: 15, fontWeight: "500" },
  rowSub: { color: colors.textMuted, fontSize: 12 },
  cancelBtn: {
    marginHorizontal: 16,
    marginTop: 8,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
  },
  cancelText: { color: colors.text, fontSize: 15, fontWeight: "600" },
}));
