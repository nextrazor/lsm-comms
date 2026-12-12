import Ionicons from "@expo/vector-icons/Ionicons";
import type { TextFormatAction } from "@lsm/shared/client";
import { type AudioRecorder, useAudioRecorderState } from "expo-audio";
import { memo, type RefObject, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import {
  computeMobileQueueProgress,
  type MobileQueuedUploadMessage,
  mobileChatUploadQueue,
} from "../chatUploadQueue";
import { formatDurationClock, formatMobilePreview } from "../chatUtils";
import { useAppTheme } from "../theme";
import type { ChatMessageDTO, ConversationSummaryDTO } from "../types";
import { createThemedStyles } from "../ui";

const QUICK_FORMAT_ITEMS: ReadonlyArray<{
  action: Exclude<TextFormatAction, "link" | "date">;
  label: string;
  style?: object;
}> = [
  { action: "bold", label: "B", style: { fontWeight: "800" } },
  { action: "italic", label: "I", style: { fontStyle: "italic" } },
  { action: "underline", label: "U", style: { textDecorationLine: "underline" } },
  { action: "strikethrough", label: "S", style: { textDecorationLine: "line-through" } },
  { action: "spoiler", label: "Спойлер" },
  { action: "monospace", label: "Код" },
  { action: "quote", label: "Цитата" },
];

export interface ChatComposerProps {
  allUploadJobs: MobileQueuedUploadMessage[];
  canPost: boolean;
  isChatMuted: boolean;
  chatMuteBanner: string | null;
  isThreadCommentsBlocked: boolean;
  myRole: ConversationSummaryDTO["myRole"];
  editingMessage: ChatMessageDTO | null;
  replyTo: ChatMessageDTO | null;
  isThread: boolean;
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
  const recorderState = useAudioRecorderState(recorder, 120);
  const [elapsedSec, setElapsedSec] = useState(0);
  const nextBarIdRef = useRef(0);
  const [meterBars, setMeterBars] = useState<Array<{ id: number; level: number }>>([]);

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
    setMeterBars((p) => [...p.slice(-21), { id: barId, level: norm }]);
  }, [recorderState.durationMillis, recorderState.metering, voiceStartMsRef, voiceSamplesRef]);

  return (
    <View style={s.recRow}>
      <Pressable hitSlop={8} onPress={onCancelVoice} style={s.recCancel}>
        <Ionicons name="trash-outline" size={20} color={colors.danger} />
      </Pressable>
      <View style={s.recBox}>
        <View style={s.recDot} />
        <Text style={s.recTimer}>{formatDurationClock(elapsedSec)}</Text>
        <View style={s.waveRow}>
          {meterBars.map((bar) => (
            <View
              key={bar.id}
              style={[s.waveBar, { height: Math.max(4, (bar.level / 100) * 20) }]}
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
  const qPct = computeMobileQueueProgress(p.allUploadJobs);

  return (
    <>
      {p.allUploadJobs.length > 0 ? (
        <View style={s.uploadBar}>
          <View style={s.uploadTop}>
            <View style={s.rowGap}>
              <Ionicons name="cloud-upload-outline" size={16} color={colors.primary} />
              <Text style={s.uploadTitle} numberOfLines={1}>
                Очередь загрузки: {p.allUploadJobs.length} сообщ. ·{" "}
                {p.allUploadJobs.reduce((a, j) => a + j.files.length, 0)} файл. · {qPct}%
              </Text>
            </View>
            <Pressable
              hitSlop={8}
              onPress={() => mobileChatUploadQueue.cancelAll()}
              style={({ pressed }) => [s.cancelAllBtn, pressed && { opacity: 0.75 }]}
            >
              <Ionicons name="close" size={13} color="#fecaca" />
              <Text style={s.cancelAllText}>Отменить всё</Text>
            </Pressable>
          </View>
          <View style={s.track}>
            <View style={[s.fill, { width: `${Math.max(4, qPct)}%` }]} />
          </View>
        </View>
      ) : null}

      {p.canPost ? (
        <View style={s.wrap}>
          {p.editingMessage ? (
            <View style={s.replyBar}>
              <View style={{ flex: 1 }}>
                <Text style={s.replyTitle}>Редактирование сообщения</Text>
                <Text style={s.replyBody} numberOfLines={1}>
                  {p.editingMessage.content}
                </Text>
              </View>
              <Pressable hitSlop={8} onPress={p.onCancelEdit}>
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </Pressable>
            </View>
          ) : p.replyTo ? (
            <View style={s.replyBar}>
              <View style={{ flex: 1 }}>
                <Text style={s.replyTitle}>Ответ для {p.replyTo.senderName}</Text>
                <Text style={s.replyBody} numberOfLines={1}>
                  {formatMobilePreview(p.replyTo.type, p.replyTo.content, p.replyTo.deletedAt)}
                </Text>
              </View>
              <Pressable hitSlop={8} onPress={p.onClearReply}>
                <Ionicons name="close" size={18} color={colors.textMuted} />
              </Pressable>
            </View>
          ) : null}

          {p.recordingVoice ? (
            <VoiceRecordingBar
              recorder={p.recorder}
              voiceStartMsRef={p.voiceStartMsRef}
              voiceSamplesRef={p.voiceSamplesRef}
              sending={p.sending}
              onCancelVoice={p.onCancelVoice}
              onSendVoice={p.onSendVoice}
            />
          ) : (
            <>
              {p.hasTextSelection ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={s.fmtBar}
                  contentContainerStyle={s.fmtContent}
                  keyboardShouldPersistTaps="always"
                >
                  {QUICK_FORMAT_ITEMS.map((it) => (
                    <Pressable
                      key={it.action}
                      onPress={() => p.onApplyFormat(it.action)}
                      style={({ pressed }) => [s.fmtPill, pressed && { opacity: 0.72 }]}
                    >
                      <Text style={[s.fmtText, it.style]}>{it.label}</Text>
                    </Pressable>
                  ))}
                  <Pressable onPress={() => p.onOpenFormatModal("link")} style={s.fmtPill}>
                    <Text style={s.fmtText}>Ссылка</Text>
                  </Pressable>
                  <Pressable onPress={() => p.onOpenFormatModal("date")} style={s.fmtPill}>
                    <Text style={s.fmtText}>Дата</Text>
                  </Pressable>
                  <Pressable onPress={() => p.onOpenFormatModal("menu")} style={s.fmtPill}>
                    <Text style={s.fmtText}>Ещё…</Text>
                  </Pressable>
                </ScrollView>
              ) : null}

              <View style={s.row}>
                {!p.editingMessage ? (
                  <>
                    <Pressable
                      hitSlop={8}
                      disabled={p.sending}
                      onPress={p.onOpenAttach}
                      style={s.iconBtn}
                    >
                      <Ionicons name="add-circle-outline" size={23} color={colors.textMuted} />
                    </Pressable>
                    <Pressable
                      hitSlop={8}
                      disabled={p.sending}
                      onPress={p.onPickImage}
                      style={s.iconBtn}
                    >
                      <Ionicons name="image-outline" size={22} color={colors.textMuted} />
                    </Pressable>
                  </>
                ) : null}

                <TextInput
                  ref={p.inputRef}
                  testID="chat-message-input"
                  style={s.input}
                  placeholderTextColor={colors.textDim}
                  multiline
                  placeholder={
                    p.editingMessage
                      ? "Изменить сообщение..."
                      : p.isThread
                        ? "Написать комментарий..."
                        : "Сообщение..."
                  }
                  value={p.text}
                  selection={p.forcedSelection}
                  onChangeText={(next) => {
                    if (p.forcedSelection) p.onClearForcedSelection();
                    p.onChangeText(next);
                  }}
                  onSelectionChange={(e) => p.onSelectionChange(e.nativeEvent.selection)}
                />

                <Pressable
                  testID="chat-format-btn"
                  hitSlop={6}
                  disabled={p.sending}
                  onPress={() => p.onOpenFormatModal("menu")}
                  style={[s.fmtBtn, p.hasTextSelection && s.fmtBtnActive]}
                >
                  <Text style={[s.fmtBtnText, p.hasTextSelection && { color: colors.primary }]}>
                    Aa
                  </Text>
                </Pressable>

                {p.text.trim().length > 0 || p.editingMessage ? (
                  <Pressable
                    testID="chat-send-btn"
                    hitSlop={8}
                    disabled={!p.text.trim() || p.sending}
                    onPress={p.onSend}
                    style={[s.sendBtn, (!p.text.trim() || p.sending) && { opacity: 0.45 }]}
                  >
                    {p.sending ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Ionicons
                        name={p.editingMessage ? "checkmark" : "send"}
                        size={18}
                        color="#fff"
                      />
                    )}
                  </Pressable>
                ) : (
                  <Pressable
                    testID="chat-mic-btn"
                    hitSlop={8}
                    disabled={p.sending}
                    onPress={p.onStartVoice}
                    onLongPress={p.onStartVoice}
                    style={[s.micBtn, p.sending && { opacity: 0.45 }]}
                  >
                    {p.sending ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Ionicons name="mic" size={19} color="#fff" />
                    )}
                  </Pressable>
                )}
              </View>
            </>
          )}
        </View>
      ) : (
        <View style={[s.readOnlyBar, p.isChatMuted && s.muteBar]}>
          {p.isChatMuted ? (
            <View style={s.rowGap}>
              <Ionicons name="volume-mute-outline" size={16} color={colors.dangerText} />
              <Text style={s.muteText}>{p.chatMuteBanner}</Text>
            </View>
          ) : (
            <Text style={s.readOnlyText}>
              {p.isThreadCommentsBlocked
                ? "Комментарии под постами в этом канале отключены"
                : p.myRole === "readonly"
                  ? "Режим «Только чтение»"
                  : "Канал только для чтения"}
            </Text>
          )}
        </View>
      )}
    </>
  );
});

const useStyles = createThemedStyles((colors) => ({
  uploadBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    gap: 6,
  },
  uploadTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  uploadTitle: { color: colors.text, fontSize: 12, fontWeight: "600", flex: 1 },
  cancelAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: colors.danger,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  cancelAllText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.inputBg, overflow: "hidden" },
  fill: { height: "100%", backgroundColor: colors.primary },
  wrap: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  replyBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.inputBg,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  replyTitle: { color: colors.primaryText, fontSize: 11.5, fontWeight: "700" },
  replyBody: { color: colors.textMuted, fontSize: 12 },
  recRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  recCancel: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.dangerSurface,
    alignItems: "center",
    justifyContent: "center",
  },
  recBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.inputBg,
    borderRadius: 20,
    paddingHorizontal: 12,
    height: 40,
  },
  recDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.danger },
  recTimer: { color: colors.text, fontSize: 13, fontWeight: "700", minWidth: 38 },
  waveRow: { flex: 1, flexDirection: "row", alignItems: "center", gap: 2, height: 24 },
  waveBar: { flex: 1, borderRadius: 2, backgroundColor: colors.primary },
  fmtBar: { maxHeight: 34 },
  fmtContent: { gap: 6, paddingVertical: 2 },
  fmtPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  fmtText: { color: colors.text, fontSize: 12, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "flex-end", gap: 6 },
  iconBtn: { width: 34, height: 38, alignItems: "center", justifyContent: "center" },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 110,
    backgroundColor: colors.inputBg,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    color: colors.text,
    paddingHorizontal: 14,
    paddingVertical: 8,
    fontSize: 14,
  },
  fmtBtn: {
    width: 34,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  fmtBtnActive: { backgroundColor: colors.primarySurface },
  fmtBtnText: { color: colors.textMuted, fontSize: 13.5, fontWeight: "700" },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  micBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  readOnlyBar: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    padding: 12,
    alignItems: "center",
  },
  muteBar: { backgroundColor: colors.dangerSurface },
  readOnlyText: { color: colors.textMuted, fontSize: 12.5, fontWeight: "600" },
  muteText: { color: colors.dangerText, fontSize: 12.5, fontWeight: "600", flex: 1 },
}));
