import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { RADII, useAppTheme } from "../theme";
import { createThemedStyles } from "./styles";

interface ToastMessageActionsProps {
  actionLabel?: string;
  onAction?: () => void;
  onQuickReply?: (text: string) => Promise<void> | void;
  onMarkRead?: () => Promise<void> | void;
  accentBorder: string;
  accentBg: string;
  accentFg: string;
  onPauseTimer: () => void;
  onResumeTimer: () => void;
  onDismiss: () => void;
  onDismissGroup?: () => void;
}

/** Inline notification toast actions matching Web's Quick Reply / Mark Read / Open card controls. */
export function ToastMessageActions({
  actionLabel,
  onAction,
  onQuickReply,
  onMarkRead,
  accentBorder,
  accentBg,
  accentFg,
  onPauseTimer,
  onResumeTimer,
  onDismiss,
  onDismissGroup,
}: ToastMessageActionsProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);

  const [sendFailed, setSendFailed] = useState(false);
  const [markingRead, setMarkingRead] = useState(false);
  const [markReadFailed, setMarkReadFailed] = useState(false);

  const handleMarkRead = async () => {
    if (!onMarkRead || markingRead) return;
    onPauseTimer();
    setMarkingRead(true);
    setMarkReadFailed(false);
    try {
      await onMarkRead();
      (onDismissGroup ?? onDismiss)();
    } catch {
      setMarkReadFailed(true);
      onResumeTimer();
    } finally {
      setMarkingRead(false);
    }
  };

  const handleSubmit = async () => {
    const trimmed = replyText.trim();
    if (!trimmed || !onQuickReply || sending) return;
    setSending(true);
    setSendFailed(false);
    try {
      await onQuickReply(trimmed);
      setReplyText("");
      setReplyOpen(false);
      (onDismissGroup ?? onDismiss)();
    } catch {
      setSendFailed(true);
    } finally {
      setSending(false);
    }
  };

  if (replyOpen && onQuickReply) {
    return (
      <View style={s.replyRow}>
        <TextInput
          testID="message-toast-reply-input"
          value={replyText}
          onChangeText={(t) => {
            setReplyText(t);
            if (sendFailed) setSendFailed(false);
          }}
          onFocus={onPauseTimer}
          autoFocus
          editable={!sending}
          placeholder={sendFailed ? "Ошибка отправки — повторить..." : "Ответить..."}
          placeholderTextColor={sendFailed ? colors.danger : colors.textMuted}
          returnKeyType="send"
          onSubmitEditing={() => void handleSubmit()}
          style={[s.replyInput, sendFailed && { borderColor: colors.danger }]}
        />
        <Pressable
          testID="message-toast-reply-send"
          accessibilityRole="button"
          accessibilityLabel="Отправить быстрый ответ"
          disabled={!replyText.trim() || sending}
          onPress={() => void handleSubmit()}
          style={({ pressed }) => [
            s.sendBtn,
            (!replyText.trim() || sending) && s.sendBtnDisabled,
            pressed && { opacity: 0.8 },
          ]}
        >
          {sending ? (
            <ActivityIndicator size="small" color="#ffffff" />
          ) : (
            <Ionicons name="send" size={14} color="#ffffff" />
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Отменить быстрый ответ"
          onPress={() => {
            setReplyOpen(false);
            setReplyText("");
            onResumeTimer();
          }}
          style={s.cancelBtn}
        >
          <Ionicons name="close" size={16} color={colors.textMuted} />
        </Pressable>
      </View>
    );
  }

  if (!onQuickReply && !onMarkRead && !(actionLabel && onAction)) return null;

  return (
    <View style={s.actionsRow}>
      {onQuickReply ? (
        <Pressable
          testID="message-toast-reply-btn"
          hitSlop={4}
          onPress={() => {
            onPauseTimer();
            setReplyOpen(true);
          }}
          style={({ pressed }) => [
            s.actionPill,
            { borderColor: accentBorder, backgroundColor: accentBg },
            pressed && { opacity: 0.76 },
          ]}
        >
          <Ionicons name="return-up-back-outline" size={12} color={accentFg} />
          <Text style={[s.actionText, { color: accentFg }]}>Ответить</Text>
        </Pressable>
      ) : null}

      {onMarkRead ? (
        <Pressable
          testID="message-toast-read-btn"
          hitSlop={4}
          disabled={markingRead}
          onPress={() => void handleMarkRead()}
          style={({ pressed }) => [
            s.neutralPill,
            markReadFailed && { borderColor: colors.danger },
            markingRead && { opacity: 0.6 },
            pressed && { opacity: 0.76 },
          ]}
        >
          <Ionicons
            name="checkmark-done-outline"
            size={12}
            color={markReadFailed ? colors.danger : colors.textSecondary}
          />
          <Text style={[s.neutralText, markReadFailed && { color: colors.danger }]}>
            {markReadFailed ? "Повторить" : "Прочитано"}
          </Text>
        </Pressable>
      ) : null}

      {actionLabel && onAction ? (
        <Pressable
          testID="workspace-toast-action"
          hitSlop={4}
          onPress={() => {
            onDismiss();
            onAction();
          }}
          style={({ pressed }) => [s.neutralPill, pressed && { opacity: 0.76 }]}
        >
          <Text style={s.neutralText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 7,
  },
  actionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  actionText: {
    fontSize: 11.5,
    fontWeight: "700",
  },
  neutralPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.surfaceAlt,
    borderRadius: RADII.sm,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  neutralText: {
    color: colors.textSecondary,
    fontSize: 11.5,
    fontWeight: "600",
  },
  replyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
  },
  replyInput: {
    flex: 1,
    minWidth: 0,
    height: 36,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    paddingHorizontal: 10,
    paddingVertical: 0,
    textAlignVertical: "center",
    includeFontPadding: false,
    fontSize: 13,
    lineHeight: 18,
    color: colors.text,
  },
  sendBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnDisabled: { opacity: 0.45 },
  cancelBtn: { padding: 4 },
}));
