import Ionicons from "@expo/vector-icons/Ionicons";
import {
  PLUSHKIN_MEETING_QUICK_PROMPTS,
  PLUSHKIN_MODE_CATALOG,
  type PlushkinResponseMode,
} from "@lsm/shared/client";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useAppTheme } from "../theme";
import type { MeetingAiInsightsDTO, SpeakerTalkTimeDTO, TranscriptUtteranceDTO } from "../types";
import { canSubmitInputText, createThemedStyles } from "../ui";
import { MobilePlushkinSlashMenu } from "./MobilePlushkinSlashMenu";
import { submitPrivateMeetingQuestion, usePlushkinVoiceCapture } from "./plushkinMeetingUtils";

export { submitPrivateMeetingQuestion, usePlushkinVoiceCapture };

export const SOURCE_LABEL: Record<string, string> = {
  server_stt: "Сервер STT",
  client_whisper: "Whisper",
  client_webspeech: "Браузер STT",
  client_mobile: "Mobile",
  server_whisper: "Запись",
  manual: "Текст",
};

export const STATUS_LABEL: Record<string, string> = {
  requested: "Подключается...",
  joining: "Входит...",
  listening: "Слушает",
  thinking: "Думает...",
  waiting_for_silence: "Ждёт паузу",
  speaking: "Говорит",
  summarizing: "Саммари...",
  disconnected: "Отключён",
  error: "Ошибка",
};

export const HEARTBEAT_DECISION_META: Record<
  "silent" | "speak" | "act" | "speak_and_act",
  { label: string; tone: "neutral" | "violet" | "success" }
> = {
  silent: { label: "Молчу", tone: "neutral" },
  speak: { label: "Ответил голосом", tone: "violet" },
  act: { label: "Выполнил действие", tone: "success" },
  speak_and_act: { label: "Сказал и выполнил", tone: "success" },
};

export function keyedStrings(items: readonly string[]): Array<{ key: string; text: string }> {
  const counts = new Map<string, number>();
  return items.map((text) => {
    const count = (counts.get(text) ?? 0) + 1;
    counts.set(text, count);
    return { key: count === 1 ? text : `${text}#${count}`, text };
  });
}

export function computeLocalTalkTime(segments: TranscriptUtteranceDTO[]): SpeakerTalkTimeDTO[] {
  const elig = segments.filter(
    (seg) => seg.speakerIdentity !== "server:whisper" && seg.text.trim().length > 0,
  );
  if (elig.length === 0) return [];
  const agg = new Map<
    string,
    {
      speakerIdentity: string;
      speakerName: string;
      speakerTier: string;
      utteranceCount: number;
      rawSeconds: number;
    }
  >();
  for (const seg of elig) {
    const key = seg.speakerIdentity || seg.speakerName;
    let est = 0;
    if (seg.endedAt) {
      const diff = (Date.parse(seg.endedAt) - Date.parse(seg.startedAt)) / 1000;
      if (Number.isFinite(diff) && diff >= 0.8 && diff <= 180) est = diff;
    }
    if (est <= 0) est = Math.max(1, seg.text.trim().split(/\s+/).filter(Boolean).length * 0.45);
    const cur = agg.get(key);
    if (cur) {
      cur.utteranceCount += 1;
      cur.rawSeconds += est;
    } else {
      agg.set(key, {
        speakerIdentity: key,
        speakerName: seg.speakerName,
        speakerTier: seg.speakerTier ?? "internal",
        utteranceCount: 1,
        rawSeconds: est,
      });
    }
  }
  const list = Array.from(agg.values()).map((x) => ({
    speakerIdentity: x.speakerIdentity,
    speakerName: x.speakerName,
    speakerTier: x.speakerTier,
    utteranceCount: x.utteranceCount,
    estimatedSeconds: Math.max(1, Math.round(x.rawSeconds)),
  }));
  const total = list.reduce((a, b) => a + b.estimatedSeconds, 0);
  return list
    .map((i) => ({
      ...i,
      sharePct: total > 0 ? Math.round((i.estimatedSeconds / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.estimatedSeconds - a.estimatedSeconds || b.utteranceCount - a.utteranceCount);
}

export function buildSummaryText(
  title: string | undefined,
  insights: MeetingAiInsightsDTO | null | undefined,
): string {
  if (!insights) return "";
  const lines: string[] = [];
  if (title?.trim()) lines.push(`Итоги встречи: ${title.trim()}`, "");
  if (insights.summary.trim()) lines.push("Резюме:", insights.summary.trim(), "");
  if (insights.decisions.length > 0)
    lines.push("Решения:", ...insights.decisions.map((d) => `• ${d}`), "");
  if (insights.actionItems.length > 0) {
    lines.push(
      "Задачи (Action Items):",
      ...insights.actionItems.map((i) => {
        const meta = [
          i.assigneeName ? `@${i.assigneeName}` : null,
          i.dueDate ? `до ${i.dueDate}` : null,
          i.jiraKey || null,
        ]
          .filter(Boolean)
          .join(" · ");
        return `${i.status === "done" ? "[x]" : "[ ]"} ${i.text}${meta ? ` (${meta})` : ""}`;
      }),
      "",
    );
  }
  if (insights.openQuestions.length > 0)
    lines.push("Открытые вопросы:", ...insights.openQuestions.map((q) => `? ${q}`), "");
  return lines.join("\n").trim();
}

function MobilePlushkinQuickPrompts({
  disabled,
  onPick,
}: {
  disabled?: boolean;
  onPick: (prompt: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={s.quickWrap}
      contentContainerStyle={s.quickRow}
    >
      {PLUSHKIN_MEETING_QUICK_PROMPTS.map((q) => (
        <Pressable
          key={q.id}
          hitSlop={6}
          disabled={disabled}
          onPress={() => onPick(q.prompt)}
          style={({ pressed }) => [s.chip, pressed && { opacity: 0.72 }]}
        >
          <Ionicons name="flash-outline" size={12} color={colors.violetText} />
          <Text style={s.chipText}>{q.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

export function MobilePlushkinUnifiedDock({
  bottomInset,
  aiMode,
  onChangeAiMode,
  privateMode,
  onTogglePrivateMode,
  canAskPrivate,
  slashOpen,
  onToggleSlash,
  onDismissSlash,
  inputText,
  onChangeInputText,
  sending,
  onSend,
  hasAudioChunk,
  serverSttAvailable,
  recordingVoice,
  transcribingVoice,
  onToggleVoice,
}: {
  bottomInset: number;
  aiMode: PlushkinResponseMode;
  onChangeAiMode: (m: PlushkinResponseMode) => void;
  privateMode: boolean;
  onTogglePrivateMode: () => void;
  canAskPrivate: boolean;
  slashOpen: boolean;
  onToggleSlash: () => void;
  onDismissSlash: () => void;
  inputText: string;
  onChangeInputText: (t: string) => void;
  sending: boolean;
  onSend: () => void;
  hasAudioChunk: boolean;
  serverSttAvailable: boolean;
  recordingVoice: boolean;
  transcribingVoice: boolean;
  onToggleVoice: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const showSlash = slashOpen || /^\/[\p{L}\p{N}_-]*$/u.test(inputText.trim());
  return (
    <>
      {showSlash ? (
        <MobilePlushkinSlashMenu
          query={inputText.trim()}
          includeMeeting
          onDismiss={onDismissSlash}
          onSelect={(cmd) => {
            if (cmd.mode) onChangeAiMode(cmd.mode);
            onChangeInputText(`${cmd.command} `);
            onDismissSlash();
          }}
        />
      ) : null}
      <MobilePlushkinQuickPrompts disabled={sending} onPick={onChangeInputText} />
      <View style={[s.commandDock, { paddingBottom: Math.max(bottomInset, 10) + 4 }]}>
        <View style={s.modeRow}>
          {PLUSHKIN_MODE_CATALOG.map((m) => (
            <Pressable
              key={m.id}
              onPress={() => onChangeAiMode(m.id)}
              style={[s.modePill, aiMode === m.id && s.modePillActive]}
            >
              <Text style={[s.modeTxt, aiMode === m.id && s.modeTxtActive]}>{m.shortLabel}</Text>
            </Pressable>
          ))}
          <Pressable onPress={onToggleSlash} style={[s.modePill, slashOpen && s.modePillActive]}>
            <Text style={[s.modeTxt, slashOpen && s.modeTxtActive]}>/</Text>
          </Pressable>
          {canAskPrivate ? (
            <Pressable
              onPress={onTogglePrivateMode}
              style={[s.privPill, privateMode && s.privPillActive]}
            >
              <Ionicons
                name={privateMode ? "lock-closed" : "chatbubble-ellipses-outline"}
                size={11}
                color={privateMode ? colors.violetText : colors.textMuted}
              />
              <Text style={[s.privTxt, privateMode && s.privTxtActive]}>
                {privateMode ? "Приватно" : "В чат"}
              </Text>
            </Pressable>
          ) : null}
        </View>
        <View style={s.inputRow}>
          {hasAudioChunk ? (
            <Pressable
              disabled={!serverSttAvailable || transcribingVoice}
              onPress={onToggleVoice}
              accessibilityLabel={
                recordingVoice ? "Остановить запись фразы" : "Сказать фразу через серверный STT"
              }
              style={[
                s.voiceBtn,
                recordingVoice && { backgroundColor: colors.danger },
                (!serverSttAvailable || transcribingVoice) && { opacity: 0.45 },
              ]}
            >
              {transcribingVoice ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Ionicons name={recordingVoice ? "stop" : "mic"} size={18} color="#fff" />
              )}
            </Pressable>
          ) : null}
          <TextInput
            testID="plushkin-command-input"
            value={inputText}
            onChangeText={onChangeInputText}
            placeholder={
              privateMode && canAskPrivate
                ? "Спросить Плюшкина приватно или /команда..."
                : "Плюшкин, запусти запись / поставь задачу..."
            }
            placeholderTextColor={colors.textDim}
            multiline
            maxLength={600}
            returnKeyType="send"
            submitBehavior="submit"
            enablesReturnKeyAutomatically
            onSubmitEditing={() => {
              if (canSubmitInputText(inputText, sending)) onSend();
            }}
            style={s.textInput}
          />
          <Pressable
            testID="plushkin-command-send"
            disabled={!inputText.trim() || sending}
            onPress={onSend}
            style={[s.sendBtn, (!inputText.trim() || sending) && { opacity: 0.45 }]}
          >
            <Ionicons name="send" size={18} color="#fff" />
          </Pressable>
        </View>
      </View>
    </>
  );
}

const useStyles = createThemedStyles((colors) => ({
  quickWrap: { maxHeight: 42, borderTopWidth: 1, borderTopColor: colors.surfaceBorder },
  quickRow: { paddingHorizontal: 14, paddingVertical: 6, gap: 8, alignItems: "center" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.surfaceBorderStrong,
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  chipText: { color: colors.text, fontSize: 12, fontWeight: "600" },
  commandDock: {
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingTop: 8,
    gap: 8,
  },
  modeRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  modePill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.chipBg,
  },
  modePillActive: { borderColor: colors.primary, backgroundColor: colors.primarySurface },
  modeTxt: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  modeTxtActive: { color: colors.primary },
  privPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginLeft: "auto",
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.chipBg,
  },
  privPillActive: { borderColor: colors.violetBorder, backgroundColor: colors.violetSurface },
  privTxt: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  privTxtActive: { color: colors.violetText },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  voiceBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.violetText,
    alignItems: "center",
    justifyContent: "center",
  },
  textInput: {
    flex: 1,
    minHeight: 38,
    maxHeight: 92,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.inputBg,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: colors.text,
    fontSize: 13.5,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
}));
