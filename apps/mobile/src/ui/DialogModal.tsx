import React, { type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { createThemedStyles } from "./styles";
import { Btn } from "./Controls";

interface DialogModalProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm?: () => void;
  confirmTone?: "primary" | "danger";
  confirmDisabled?: boolean;
  confirmLoading?: boolean;
  testID?: string;
  confirmTestID?: string;
  cancelTestID?: string;
}

export function DialogModal({
  visible, onClose, title, description, children, confirmLabel, cancelLabel = "Отмена",
  onConfirm, confirmTone = "primary", confirmDisabled, confirmLoading, testID, confirmTestID, cancelTestID,
}: DialogModalProps) {
  const styles = useStyles();
  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.center}>
          <View testID={testID} style={styles.card}>
            <Text style={styles.title}>{title}</Text>
            {description ? <Text style={styles.desc}>{description}</Text> : null}
            {children}
            <View style={styles.actions}>
              <Btn testID={cancelTestID} label={cancelLabel} variant="secondary" onPress={onClose} style={styles.btn} />
              {onConfirm && confirmLabel ? (
                <Btn
                  testID={confirmTestID} label={confirmLabel} variant={confirmTone === "danger" ? "danger" : "primary"}
                  disabled={confirmDisabled} loading={confirmLoading} onPress={onConfirm} style={styles.btn}
                />
              ) : null}
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: "center", paddingHorizontal: 20 },
  center: { width: "100%", alignItems: "center" },
  card: {
    width: "100%", maxWidth: 420, backgroundColor: colors.surface, borderRadius: 18,
    borderWidth: 1, borderColor: colors.surfaceBorderStrong, padding: 18, gap: 12,
  },
  title: { color: colors.text, fontSize: 16, fontWeight: "700" },
  desc: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: "row", gap: 10, marginTop: 4 },
  btn: { flex: 1 },
}));
