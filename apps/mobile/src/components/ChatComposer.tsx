import Ionicons from "@expo/vector-icons/Ionicons";
import type { TextFormatAction } from "@lsm/shared/client";
import type { AudioRecorder } from "expo-audio";
import { memo, type RefObject, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  type TextStyle,
  View,
} from "react-native";
import { type MobileQueuedUploadMessage, mobileChatUploadQueue } from "../chatUploadQueue";
import { resolveComposerReadOnlyMessage } from "../lib/mobileChatTelegramHelpers";
import { useAppTheme } from "../theme";
import type { ChatMessageDTO, ConversationSummaryDTO } from "../types";
import { createThemedStyles } from "../ui";
import { ComposerReplyEditBanner } from "./ComposerBanners";
import { MobileUploadQueueBar } from "./chat/UploadingMessageRow";
import { MobileVoiceRecordingBar } from "./MobileVoiceRecordingBar";

const QUICK_FORMAT_ITEMS: ReadonlyArray<{
  action: Exclude<TextFormatAction, "link" | "date">;
  label: string;
  style?: TextStyle;
}> = [
  { action: "bold", label: "B", style: { fontWeight: "800" } },
  { action: "italic", label: "I", style: { fontStyle: "italic" } },
  { action: "underline", label: "U", style: { textDecorationLine: "underline" } },
  { action: "strikethrough", label: "S", style: { textDecorationLine: "line-through" } },
  { action: "spoiler", label: "Спойлер" },
  { action: "monospace", label: "Код" },
  { action: "quote", label: "Цитата" },
  { action: "expandable_quote", label: ">>" },
  { action: "clear", label: "Очистить" },
];

export interface ChatComposerProps {
  conversationId: string;
  allUploadJobs: MobileQueuedUploadMessage[];
  canPost: boolean;
  canSchedule?: boolean;
  scheduledCount?: number;
  isChatMuted: boolean;
  chatMuteBanner: string | null;
  isTopicClosed?: boolean;
  isThreadCommentsBlocked: boolean;
  myRole: ConversationSummaryDTO["myRole"];
  editingMessage: ChatMessageDTO | null;
  replyTo: ChatMessageDTO | null;
  replyQuote?: string | null;
  isThread: boolean;
  isPlushkinChat?: boolean;
  onOpenBotCommands?: () => void;
  recordingVoice: boolean;
  hasFailedVoice?: boolean;
  recorder: AudioRecorder;
  voiceStartMsRef: { current: number };
  voiceSamplesRef: { current: number[] };
  sending: boolean;
  text: string;
  hasTextSelection: boolean;
  forcedSelection?: { start: number; end: number };
  inputRef: RefObject<TextInput | null>;
  onCancelEdit: () => void;
  onClearReply: () => void;
  onCancelVoice: () => void;
  onSendVoice: () => void;
  onRetryFailedVoice?: () => void;
  onDiscardFailedVoice?: () => void;
  onApplyFormat: (action: Exclude<TextFormatAction, "link" | "date">) => void;
  onOpenFormatModal: (subView: "menu" | "link" | "date") => void;
  onOpenRichEditor?: () => void;
  onOpenEmojiSheet: () => void;
  onOpenSchedule?: () => void;
  onOpenScheduledDrawer?: () => void;
  onOpenAttach: () => void;
  onPickImage?: () => void;
  onChangeText: (next: string) => void;
  onSelectionChange: (sel: { start: number; end: number }) => void;
  onClearForcedSelection: () => void;
  onSend: () => void;
  onStartVoice: () => void;
}

export const ChatComposer = memo(function ChatComposer(p: ChatComposerProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const showEv = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEv = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const s1 = Keyboard.addListener(showEv, () => setKeyboardOpen(true));
    const s2 = Keyboard.addListener(hideEv, () => setKeyboardOpen(false));
    return () => {
      s1.remove();
      s2.remove();
    };
  }, []);

  const canScheduleHere =
    Boolean(p.canSchedule && p.onOpenSchedule) &&
    !p.editingMessage &&
    !p.isPlushkinChat &&
    !p.isThread;

  const hasSendableText = Boolean(p.text.trim()) || Boolean(p.editingMessage);

  return (
    <>
      <MobileUploadQueueBar
        jobs={p.allUploadJobs}
        currentConversationId={p.conversationId}
        onCancelAll={() => mobileChatUploadQueue.cancelAll()}
      />

      {p.hasFailedVoice && !p.recordingVoice && p.onRetryFailedVoice && p.onDiscardFailedVoice ? (
        <View style={s.voiceRetryBar}>
          <Ionicons name="mic-off-outline" size={15} color={colors.danger} />
          <Text style={s.voiceRetryTxt} numberOfLines={1}>
            Не удалось отправить голосовое
          </Text>
          <Pressable onPress={p.onRetryFailedVoice} disabled={p.sending} style={s.voiceRetryBtn}>
            <Text style={s.voiceRetryBtnTxt}>Повторить</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Удалить неудачную запись"
            onPress={p.onDiscardFailedVoice}
            hitSlop={6}
          >
            <Ionicons name="close" size={16} color={colors.textMuted} />
          </Pressable>
        </View>
      ) : null}

      {!keyboardOpen && p.scheduledCount && p.scheduledCount > 0 && p.onOpenScheduledDrawer ? (
        <Pressable onPress={p.onOpenScheduledDrawer} style={s.scheduledBar}>
          <Ionicons name="time-outline" size={15} color={colors.primary} />
          <Text style={s.scheduledTxt}>Отложенные сообщения: {p.scheduledCount}</Text>
          <Ionicons name="chevron-forward" size={15} color={colors.primary} />
        </Pressable>
      ) : null}

      {!p.canPost || p.isChatMuted || p.isThreadCommentsBlocked ? (
        <View style={s.readOnlyBanner}>
          <Ionicons name="lock-closed-outline" size={16} color={colors.textMuted} />
          <Text style={s.readOnlyText}>
            {resolveComposerReadOnlyMessage({
              isChatMuted: p.isChatMuted,
              chatMuteBanner: p.chatMuteBanner,
              isThreadCommentsBlocked: p.isThreadCommentsBlocked,
              myRole: p.myRole,
              isTopicClosed: p.isTopicClosed,
            })}
          </Text>
        </View>
      ) : p.recordingVoice ? (
        <MobileVoiceRecordingBar
          recorder={p.recorder}
          voiceStartMsRef={p.voiceStartMsRef}
          voiceSamplesRef={p.voiceSamplesRef}
          sending={p.sending}
          onCancelVoice={p.onCancelVoice}
          onSendVoice={p.onSendVoice}
        />
      ) : (
        <View style={s.wrap}>
          <ComposerReplyEditBanner
            editingMessage={p.editingMessage}
            replyTo={p.replyTo}
            replyQuote={p.replyQuote}
            onCancelEdit={p.onCancelEdit}
            onClearReply={p.onClearReply}
          />

          {p.hasTextSelection ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              contentContainerStyle={s.quickBar}
            >
              {QUICK_FORMAT_ITEMS.map((item) => (
                <Pressable
                  key={item.action}
                  onPress={() => p.onApplyFormat(item.action)}
                  style={s.quickBtn}
                >
                  <Text style={[s.quickBtnTxt, item.style]}>{item.label}</Text>
                </Pressable>
              ))}
              <Pressable onPress={() => p.onOpenFormatModal("link")} style={s.quickBtn}>
                <Ionicons name="link-outline" size={14} color={colors.text} />
              </Pressable>
              <Pressable onPress={() => p.onOpenFormatModal("date")} style={s.quickBtn}>
                <Ionicons name="calendar-outline" size={14} color={colors.text} />
              </Pressable>
              <Pressable onPress={() => p.onOpenFormatModal("menu")} style={s.quickBtn}>
                <Text style={s.quickBtnTxt}>Ещё</Text>
              </Pressable>
              {p.onOpenRichEditor && !p.editingMessage ? (
                <Pressable onPress={p.onOpenRichEditor} style={s.quickBtn}>
                  <Text style={[s.quickBtnTxt, { color: colors.primary }]}>Rich</Text>
                </Pressable>
              ) : null}
            </ScrollView>
          ) : null}

          <View style={s.row}>
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Прикрепить или форматировать"
              onPress={p.onOpenAttach}
              style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.7 }]}
            >
              <Ionicons name="add-circle-outline" size={26} color={colors.textMuted} />
            </Pressable>

            <View style={s.inputShell}>
              <Pressable
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Эмодзи и стикеры"
                onPress={p.onOpenEmojiSheet}
                style={({ pressed }) => [s.insideLeftBtn, pressed && { opacity: 0.7 }]}
              >
                <Ionicons name="happy-outline" size={22} color={colors.textMuted} />
              </Pressable>

              <TextInput
                ref={p.inputRef}
                value={p.text}
                onChangeText={p.onChangeText}
                selection={p.forcedSelection}
                onSelectionChange={(e) => {
                  p.onSelectionChange(e.nativeEvent.selection);
                  if (p.forcedSelection) p.onClearForcedSelection();
                }}
                placeholder={p.isThread ? "Комментарий..." : "Сообщение..."}
                placeholderTextColor={colors.textMuted}
                multiline
                maxLength={8000}
                style={s.input}
              />

              {p.onOpenBotCommands && !p.text.trim() && !p.editingMessage ? (
                <Pressable
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Команды ботов"
                  onPress={p.onOpenBotCommands}
                  style={s.insideRightBtn}
                >
                  <View style={s.slashPill}>
                    <Text style={s.slashPillText}>/</Text>
                  </View>
                </Pressable>
              ) : null}

              {canScheduleHere && p.text.trim() ? (
                <Pressable
                  hitSlop={6}
                  onPress={p.onOpenSchedule}
                  style={s.insideRightBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Отложить сообщение"
                >
                  <Ionicons name="time-outline" size={19} color={colors.primary} />
                </Pressable>
              ) : null}
            </View>

            {hasSendableText ? (
              <Pressable
                disabled={p.sending || !p.text.trim()}
                onPress={p.onSend}
                onLongPress={canScheduleHere && p.text.trim() ? p.onOpenSchedule : undefined}
                style={({ pressed }) => [
                  s.sendBtn,
                  p.editingMessage && s.editSaveBtn,
                  (!p.text.trim() || p.sending) && s.sendBtnDisabled,
                  pressed && { opacity: 0.84 },
                ]}
                accessibilityRole="button"
                accessibilityLabel={
                  p.editingMessage ? "Сохранить изменение" : "Отправить сообщение"
                }
              >
                {p.sending ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Ionicons
                    name={p.editingMessage ? "checkmark" : "arrow-up"}
                    size={19}
                    color="#fff"
                  />
                )}
              </Pressable>
            ) : (
              <Pressable
                hitSlop={6}
                onPress={p.onStartVoice}
                style={({ pressed }) => [s.micBtn, pressed && { opacity: 0.76 }]}
                accessibilityRole="button"
                accessibilityLabel="Записать голосовое сообщение"
              >
                <Ionicons name="mic-outline" size={22} color={colors.primary} />
              </Pressable>
            )}
          </View>
        </View>
      )}
    </>
  );
});

const useStyles = createThemedStyles((c) => ({
  scheduledBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: c.primarySurface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
  },
  scheduledTxt: { flex: 1, fontSize: 13, fontWeight: "600", color: c.primary },
  voiceRetryBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: c.dangerSurface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
  },
  voiceRetryTxt: { flex: 1, fontSize: 12.5, fontWeight: "600", color: c.danger },
  voiceRetryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: c.surface,
  },
  voiceRetryBtnTxt: { fontSize: 12, fontWeight: "700", color: c.primary },
  readOnlyBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 13,
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
  },
  readOnlyText: { fontSize: 13, color: c.textMuted, textAlign: "center" },
  wrap: {
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 8,
    gap: 6,
  },
  quickBar: { gap: 6, paddingHorizontal: 4, paddingVertical: 2 },
  quickBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  quickBtnTxt: { fontSize: 12, fontWeight: "600", color: c.text },
  row: { flexDirection: "row", alignItems: "flex-end", gap: 6 },
  iconBtn: {
    width: 36,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  inputShell: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-end",
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.borderStrong,
    borderRadius: 22,
    paddingLeft: 6,
    paddingRight: 8,
    paddingVertical: 4,
    minHeight: 42,
    maxHeight: 136,
  },
  insideLeftBtn: {
    paddingHorizontal: 6,
    paddingVertical: 6,
    alignSelf: "flex-end",
  },
  insideRightBtn: {
    paddingHorizontal: 5,
    paddingVertical: 6,
    alignSelf: "flex-end",
  },
  input: {
    flex: 1,
    fontSize: 15.5,
    lineHeight: 20,
    color: c.text,
    maxHeight: 120,
    paddingTop: 5,
    paddingBottom: 5,
    paddingHorizontal: 4,
    textAlignVertical: "center",
    includeFontPadding: false,
  },
  slashPill: {
    minWidth: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: c.surfaceBorderStrong,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  slashPillText: { fontSize: 12, fontWeight: "700", color: c.textMuted },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: c.accentFill,
    alignItems: "center",
    justifyContent: "center",
  },
  editSaveBtn: { backgroundColor: c.warn },
  micBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnDisabled: { opacity: 0.45 },
}));
