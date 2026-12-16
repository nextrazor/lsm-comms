import Ionicons from "@expo/vector-icons/Ionicons";
import type { TextFormatAction } from "@lsm/shared/client";
import { type AudioRecorder, useAudioRecorderState } from "expo-audio";
import { memo, type RefObject, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  type TextStyle,
  View,
} from "react-native";
import { type MobileQueuedUploadMessage, mobileChatUploadQueue } from "../chatUploadQueue";
import { formatDurationClock, formatMobilePreview } from "../chatUtils";
import { resolveComposerReadOnlyMessage } from "../lib/mobileChatTelegramHelpers";
import { extractReplyDeletedAt } from "../screens/chatDetailHelpers";
import { useAppTheme } from "../theme";
import type { ChatMessageDTO, ConversationSummaryDTO } from "../types";
import { canSubmitInputText, createThemedStyles } from "../ui";
import { MobileUploadQueueBar } from "./chat/UploadingMessageRow";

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
  onApplyFormat: (action: Exclude<TextFormatAction, "link" | "date">) => void;
  onOpenFormatModal: (subView: "menu" | "link" | "date") => void;
  onOpenRichEditor?: () => void;
  onOpenEmojiSheet: () => void;
  onOpenSchedule?: () => void;
  onOpenScheduledDrawer?: () => void;
  onOpenAttach: () => void;
  onPickImage: () => void;
  onChangeText: (next: string) => void;
  onSelectionChange: (sel: { start: number; end: number }) => void;
  onClearForcedSelection: () => void;
  onSend: () => void;
  onStartVoice: () => void;
}

function VoiceRecordingBar({
  recorder,
  voiceStartMsRef,
  voiceSamplesRef,
  sending,
  onCancelVoice,
  onSendVoice,
}: {
  recorder: AudioRecorder;
  voiceStartMsRef: { current: number };
  voiceSamplesRef: { current: number[] };
  sending: boolean;
  onCancelVoice: () => void;
  onSendVoice: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const recorderState = useAudioRecorderState(recorder, 100);
  const [elapsedSec, setElapsedSec] = useState(0);
  const nextBarIdRef = useRef(0);
  const [meterBars, setMeterBars] = useState<Array<{ id: number; level: number }>>([]);
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 0.35, duration: 550, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 550, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  useEffect(() => {
    setElapsedSec(
      Math.floor(
        Math.max(recorderState.durationMillis || 0, Date.now() - voiceStartMsRef.current) / 1000,
      ),
    );
    const db = typeof recorderState.metering === "number" ? recorderState.metering : -42;
    const norm = Math.max(10, Math.min(100, Math.round(((db + 55) / 55) * 100)));
    voiceSamplesRef.current.push(norm);
    nextBarIdRef.current += 1;
    const barId = nextBarIdRef.current;
    setMeterBars((p) => [...p.slice(-22), { id: barId, level: norm }]);
  }, [recorderState.durationMillis, recorderState.metering, voiceStartMsRef, voiceSamplesRef]);

  return (
    <View style={s.recRow}>
      <Pressable hitSlop={8} onPress={onCancelVoice} style={s.recCancel}>
        <Ionicons name="trash-outline" size={20} color={colors.danger} />
      </Pressable>
      <View style={s.recBox}>
        <Animated.View style={[s.recDot, { opacity: pulseAnim }]} />
        <Text style={s.recTimer}>{formatDurationClock(elapsedSec)}</Text>
        <View style={s.waveRow}>
          {meterBars.map((bar) => (
            <View
              key={bar.id}
              style={[s.waveBar, { height: Math.max(4, (bar.level / 100) * 22) }]}
            />
          ))}
        </View>
      </View>
      <Pressable hitSlop={8} disabled={sending} onPress={onSendVoice} style={s.sendBtn}>
        <Ionicons name="send" size={18} color="#fff" />
      </Pressable>
    </View>
  );
}

export const ChatComposer = memo(function ChatComposer(p: ChatComposerProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [formatBarOpen, setFormatBarOpen] = useState(false);

  const canScheduleHere =
    Boolean(p.canSchedule && p.onOpenSchedule) &&
    !p.editingMessage &&
    !p.isPlushkinChat &&
    !p.isThread;

  const hasSendableText = Boolean(p.text.trim()) || Boolean(p.editingMessage);
  const replyDel = p.replyTo ? extractReplyDeletedAt(p.replyTo) : null;

  return (
    <>
      <MobileUploadQueueBar
        jobs={p.allUploadJobs}
        currentConversationId={p.conversationId}
        onCancelAll={() => mobileChatUploadQueue.cancelAll()}
      />

      {p.scheduledCount && p.scheduledCount > 0 && p.onOpenScheduledDrawer ? (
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
        <VoiceRecordingBar
          recorder={p.recorder}
          voiceStartMsRef={p.voiceStartMsRef}
          voiceSamplesRef={p.voiceSamplesRef}
          sending={p.sending}
          onCancelVoice={p.onCancelVoice}
          onSendVoice={p.onSendVoice}
        />
      ) : (
        <View style={s.wrap}>
          {p.editingMessage ? (
            <View style={s.editBanner}>
              <Ionicons name="pencil-outline" size={16} color={colors.warn} />
              <View style={s.bannerTextWrap}>
                <Text style={s.editBannerTitle}>Редактирование сообщения</Text>
                <Text style={s.bannerSub} numberOfLines={1}>
                  {p.editingMessage.content}
                </Text>
              </View>
              <Pressable hitSlop={8} onPress={p.onCancelEdit}>
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </Pressable>
            </View>
          ) : p.replyTo ? (
            <View style={s.replyBanner}>
              <Ionicons
                name={p.replyQuote ? "chatbox-ellipses-outline" : "return-down-back-outline"}
                size={16}
                color={colors.primary}
              />
              <View style={s.bannerTextWrap}>
                <Text style={s.replyBannerTitle}>
                  {p.replyQuote
                    ? `Цитата · ${p.replyTo.senderName}`
                    : `Ответ: ${p.replyTo.senderName}`}
                </Text>
                <Text style={s.bannerSub} numberOfLines={p.replyQuote ? 2 : 1}>
                  {p.replyQuote
                    ? `«${p.replyQuote}»`
                    : formatMobilePreview(p.replyTo.type, p.replyTo.content, replyDel)}
                </Text>
              </View>
              <Pressable hitSlop={8} onPress={p.onClearReply}>
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </Pressable>
            </View>
          ) : null}

          {formatBarOpen || p.hasTextSelection ? (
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
            <Pressable hitSlop={6} onPress={p.onOpenAttach} style={s.iconBtn}>
              <Ionicons name="add-circle-outline" size={24} color={colors.textSecondary} />
            </Pressable>

            <View style={s.inputShell}>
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
                returnKeyType="send"
                submitBehavior="submit"
                enablesReturnKeyAutomatically
                onSubmitEditing={() => {
                  if (canSubmitInputText(p.text, p.sending)) p.onSend();
                }}
                style={s.input}
              />
              <Pressable hitSlop={6} onPress={p.onOpenEmojiSheet} style={s.insideBtn}>
                <Ionicons name="happy-outline" size={20} color={colors.textMuted} />
              </Pressable>
              {p.onOpenBotCommands && !p.text.trim() && !p.editingMessage ? (
                <Pressable
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Команды ботов"
                  onPress={p.onOpenBotCommands}
                  style={s.insideBtn}
                >
                  <View style={s.slashPill}>
                    <Text style={s.slashPillText}>/</Text>
                  </View>
                </Pressable>
              ) : null}
              <Pressable
                hitSlop={6}
                onPress={() => setFormatBarOpen((v) => !v)}
                style={s.insideBtn}
              >
                <Ionicons
                  name="text-outline"
                  size={19}
                  color={formatBarOpen ? colors.primary : colors.textMuted}
                />
              </Pressable>
            </View>

            {hasSendableText ? (
              <View style={s.sendGroup}>
                {canScheduleHere && p.text.trim() ? (
                  <Pressable
                    key="schedule-msg-btn"
                    hitSlop={6}
                    onPress={p.onOpenSchedule}
                    style={s.iconBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Отложить сообщение"
                  >
                    <Ionicons name="time-outline" size={20} color={colors.primary} />
                  </Pressable>
                ) : null}
                <Pressable
                  key="send-msg-btn"
                  disabled={p.sending || !p.text.trim()}
                  onPress={p.onSend}
                  onLongPress={canScheduleHere && p.text.trim() ? p.onOpenSchedule : undefined}
                  style={[s.sendBtn, (!p.text.trim() || p.sending) && s.sendBtnDisabled]}
                  accessibilityRole="button"
                  accessibilityLabel="Отправить сообщение"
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
              </View>
            ) : (
              <View style={s.sendGroup}>
                <Pressable
                  key="pick-image-btn"
                  disabled={false}
                  hitSlop={6}
                  onPress={p.onPickImage}
                  style={s.iconBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Прикрепить фото"
                >
                  <Ionicons name="image-outline" size={21} color={colors.textSecondary} />
                </Pressable>
                <Pressable
                  key="voice-mic-btn"
                  disabled={false}
                  hitSlop={6}
                  onPress={p.onStartVoice}
                  style={s.iconBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Записать голосовое сообщение"
                >
                  <Ionicons name="mic-outline" size={22} color={colors.primary} />
                </Pressable>
              </View>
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
  editBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: c.warnSurface,
    borderLeftWidth: 3,
    borderLeftColor: c.warn,
  },
  editBannerTitle: { fontSize: 12, fontWeight: "700", color: c.warnText },
  replyBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: c.primarySurface,
    borderLeftWidth: 3,
    borderLeftColor: c.primary,
  },
  replyBannerTitle: { fontSize: 12, fontWeight: "700", color: c.primary },
  bannerTextWrap: { flex: 1, minWidth: 0 },
  bannerSub: { fontSize: 12, color: c.textSecondary },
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
  row: { flexDirection: "row", alignItems: "flex-end", gap: 4 },
  iconBtn: {
    width: 34,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  inputShell: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-end",
    backgroundColor: c.inputBg,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 20,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 4,
    minHeight: 40,
    maxHeight: 132,
  },
  input: {
    flex: 1,
    fontSize: 15,
    color: c.text,
    maxHeight: 118,
    paddingVertical: 4,
  },
  insideBtn: { padding: 6, alignSelf: "flex-end" },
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
  sendGroup: { flexDirection: "row", alignItems: "center", gap: 2 },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: c.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnDisabled: { opacity: 0.45 },
  recRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
  },
  recCancel: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: c.dangerSurface,
    alignItems: "center",
    justifyContent: "center",
  },
  recBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    height: 40,
    borderRadius: 20,
    backgroundColor: c.surfaceAlt,
  },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: c.danger },
  recTimer: { fontSize: 13, fontWeight: "700", color: c.text, minWidth: 40 },
  waveRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 2.5,
  },
  waveBar: { width: 3, borderRadius: 2, backgroundColor: c.primary },
}));
