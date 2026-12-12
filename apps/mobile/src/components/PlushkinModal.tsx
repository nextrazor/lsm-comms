import Ionicons from "@expo/vector-icons/Ionicons";
import { RecordingPresets, requestRecordingPermissionsAsync, useAudioRecorder } from "expo-audio";
import { File } from "expo-file-system";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Clipboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppTheme } from "../theme";
import {
  type ActiveAgentSessionDTO,
  type AgentHeartbeatEventDTO,
  type AgentMode,
  type AgentToolExecutionDTO,
  type AgentToolProgressEventDTO,
  findMobileTtsVoicePreset,
  type MeetingActionItemDTO,
  type MeetingAiInsightsDTO,
  type MeetingCatchUpResponseDTO,
  type RegisteredAgentDTO,
  type SpeakerTalkTimeDTO,
  type TranscriptUtteranceDTO,
  type TtsEngine,
} from "../types";
import {
  Btn,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  SearchBar,
  SegmentedTabs,
  TtsVoicePicker,
} from "../ui";

export interface MobileAudioChunkInput {
  audioBase64: string;
  mimeType: string;
  startedAt: string;
  endedAt: string;
}
interface MobileAudioChunkResult {
  utterance: TranscriptUtteranceDTO | null;
  ignored?: boolean;
  engine?: string;
  latencyMs?: number;
}
type TabKey = "overview" | "insights" | "transcript";

function keyedStrings(items: readonly string[]): Array<{ key: string; text: string }> {
  const counts = new Map<string, number>();
  return items.map((text) => {
    const count = (counts.get(text) ?? 0) + 1;
    counts.set(text, count);
    return { key: count === 1 ? text : `${text}#${count}`, text };
  });
}

interface PlushkinModalProps {
  visible: boolean;
  onClose: () => void;
  meetingTitle?: string;
  isHost: boolean;
  canManageInsights?: boolean;
  agents: RegisteredAgentDTO[];
  activeAgent: ActiveAgentSessionDTO | null;
  busy: boolean;
  onInvite: (mode: AgentMode, agentId?: string) => void;
  onSwitchMode: (mode: AgentMode) => void;
  onDisconnect: () => void;
  onStopSpeech: () => void;
  voiceMuted?: boolean;
  onToggleVoiceMuted?: () => void;
  serverSttAvailable?: boolean;
  segments: TranscriptUtteranceDTO[];
  latestHeartbeat: AgentHeartbeatEventDTO | null;
  toolLogs: AgentToolExecutionDTO[];
  toolProgress?: AgentToolProgressEventDTO | null;
  insights?: MeetingAiInsightsDTO | null;
  talkTime?: SpeakerTalkTimeDTO[];
  insightsLoading?: boolean;
  onRefreshInsights?: () => void;
  catchUp?: MeetingCatchUpResponseDTO | null;
  catchUpLoading?: boolean;
  catchUpError?: string | null;
  onRequestCatchUp?: (sinceMinutes?: number) => void;
  onToggleActionItem?: (item: MeetingActionItemDTO) => void;
  onCreateJiraFromActionItem?: (item: MeetingActionItemDTO) => void;
  togglingActionItemId?: string | null;
  creatingJiraItemId?: string | null;
  insightsActionError?: string | null;
  onSendUtterance: (text: string) => Promise<void>;
  onSendAudioChunk?: (chunk: MobileAudioChunkInput) => Promise<MobileAudioChunkResult>;
  ttsEngine?: string;
  ttsVoice?: string;
  canChangeVoice?: boolean;
  voiceChanging?: boolean;
  onChangeVoice?: (engine: string, voice: string) => Promise<void>;
}

const PROVIDER_COLOR: Record<AgentToolExecutionDTO["provider"], string> = {
  jira: "#60a5fa",
  confluence: "#34d399",
  comms: "#c084fc",
  room: "#fbbf24",
  web: "#38bdf8",
};
const SOURCE_LABEL: Record<string, string> = {
  server_stt: "Сервер STT",
  client_whisper: "Whisper",
  client_webspeech: "Браузер STT",
  client_mobile: "Mobile",
  server_whisper: "Запись",
  manual: "Текст",
};
const STATUS_LABEL: Record<string, string> = {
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
const PALETTE = ["#8b5cf6", "#38bdf8", "#10b981", "#f59e0b", "#ec4899", "#6366f1"];
const isSafeHttp = (url?: string | null): url is string =>
  Boolean(url && /^https?:\/\//i.test(url));

const fmtTime = (iso: string) => {
  try {
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
  } catch {
    /* fallback */
  }
  return iso.length >= 19 ? iso.slice(11, 19) : iso;
};
const fmtDur = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return s < 60
    ? `${s}с`
    : s % 60 > 0
      ? `${Math.floor(s / 60)}м ${s % 60}с`
      : `${Math.floor(s / 60)}м`;
};

function computeLocalTalkTime(segments: TranscriptUtteranceDTO[]): SpeakerTalkTimeDTO[] {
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
    } else
      agg.set(key, {
        speakerIdentity: key,
        speakerName: seg.speakerName,
        speakerTier: seg.speakerTier ?? "internal",
        utteranceCount: 1,
        rawSeconds: est,
      });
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

function buildSummaryText(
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

export function PlushkinModal({
  visible,
  onClose,
  meetingTitle,
  isHost,
  canManageInsights = true,
  agents,
  activeAgent,
  busy,
  onInvite,
  onSwitchMode,
  onDisconnect,
  onStopSpeech,
  voiceMuted = false,
  onToggleVoiceMuted,
  serverSttAvailable = true,
  segments,
  latestHeartbeat,
  toolLogs,
  toolProgress = null,
  insights = null,
  talkTime = [],
  insightsLoading = false,
  onRefreshInsights,
  catchUp = null,
  catchUpLoading = false,
  catchUpError = null,
  onRequestCatchUp,
  onToggleActionItem,
  onCreateJiraFromActionItem,
  togglingActionItemId = null,
  creatingJiraItemId = null,
  insightsActionError = null,
  onSendUtterance,
  onSendAudioChunk,
  ttsEngine,
  ttsVoice,
  canChangeVoice = false,
  voiceChanging = false,
  onChangeVoice,
}: PlushkinModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const s = useStyles();
  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [inputText, setInputText] = useState("");
  const [sending, setSending] = useState(false);
  const [heartbeatExpanded, setHeartbeatExpanded] = useState(false);
  const [catchUpCollapsed, setCatchUpCollapsed] = useState(false);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [sttStatusText, setSttStatusText] = useState(() =>
    serverSttAvailable
      ? "Серверный STT готов — нажмите микрофон для голосовой реплики"
      : "Серверный STT отключён администратором",
  );

  const recorder = useAudioRecorder(RecordingPresets.LOW_QUALITY);
  const startedAtRef = useRef<string | null>(null);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const effectiveAgentId =
    selectedAgentId || (agents.find((a) => a.slug === "plushkin") ?? agents[0])?.id || "";

  useEffect(() => {
    if (!recordingVoice && !transcribingVoice) {
      setSttStatusText(
        serverSttAvailable
          ? "Серверный STT готов — нажмите микрофон для голосовой реплики"
          : "Серверный STT отключён администратором",
      );
    }
  }, [recordingVoice, serverSttAvailable, transcribingVoice]);
  useEffect(() => {
    if (catchUp) setCatchUpCollapsed(false);
  }, [catchUp]);

  const stopAndTranscribe = useCallback(async () => {
    if (autoStopRef.current) {
      clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    setRecordingVoice(false);
    if (!onSendAudioChunk) return;
    const startedAt = startedAtRef.current ?? new Date().toISOString();
    startedAtRef.current = null;
    const endedAt = new Date().toISOString();
    setTranscribingVoice(true);
    setSttStatusText("Распознавание речи на сервере...");
    let uri: string | null = null;
    try {
      await recorder.stop();
      uri = recorder.uri ?? null;
      if (!uri) return setSttStatusText("Не удалось получить аудиофайл записи");
      const file = new File(uri);
      const audioBase64 = await file.base64();
      try {
        if (file.exists) file.delete();
      } catch {
        /* ignore */
      }
      if (!audioBase64 || audioBase64.length < 100)
        return setSttStatusText("Фраза слишком короткая — попробуйте ещё раз");
      const res = await onSendAudioChunk({
        audioBase64,
        mimeType: "audio/m4a",
        startedAt,
        endedAt,
      });
      setSttStatusText(
        res.ignored || !res.utterance
          ? "Речь не обнаружена (тишина или шум)"
          : `Распознано (${res.engine || "server_stt"}${typeof res.latencyMs === "number" ? ` · ${res.latencyMs} мс` : ""})`,
      );
    } catch (e) {
      if (uri)
        try {
          const f = new File(uri);
          if (f.exists) f.delete();
        } catch {
          /* ignore */
        }
      setSttStatusText(
        e instanceof Error ? `Ошибка STT: ${e.message}` : "Ошибка распознавания на сервере",
      );
    } finally {
      setTranscribingVoice(false);
    }
  }, [onSendAudioChunk, recorder]);

  const toggleVoiceCapture = useCallback(async () => {
    if (transcribingVoice || !onSendAudioChunk || !serverSttAvailable) return;
    if (recordingVoice) return void stopAndTranscribe();
    try {
      if (!(await requestRecordingPermissionsAsync()).granted)
        return setSttStatusText("Нет доступа к микрофону для записи реплики");
      await recorder.prepareToRecordAsync();
      startedAtRef.current = new Date().toISOString();
      recorder.record();
      setRecordingVoice(true);
      setSttStatusText("Запись фразы (нажмите стоп, автостоп 10 с)...");
      if (autoStopRef.current) clearTimeout(autoStopRef.current);
      autoStopRef.current = setTimeout(() => {
        autoStopRef.current = null;
        void stopAndTranscribe();
      }, 10_000);
    } catch (e) {
      setRecordingVoice(false);
      setSttStatusText(
        e instanceof Error
          ? `Не удалось начать запись: ${e.message}`
          : "Не удалось захватить микрофон",
      );
    }
  }, [
    onSendAudioChunk,
    recorder,
    recordingVoice,
    serverSttAvailable,
    stopAndTranscribe,
    transcribingVoice,
  ]);

  useEffect(() => {
    if (!visible && recordingVoice) void stopAndTranscribe();
  }, [recordingVoice, stopAndTranscribe, visible]);
  useEffect(
    () => () => {
      if (autoStopRef.current) clearTimeout(autoStopRef.current);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      try {
        if (recorder.isRecording) void recorder.stop();
      } catch {
        /* ignore */
      }
    },
    [recorder],
  );

  const handleSend = async () => {
    const t = inputText.trim();
    if (!t || sending) return;
    setSending(true);
    try {
      await onSendUtterance(t);
      setInputText("");
    } catch {
      /* handled upstream */
    } finally {
      setSending(false);
    }
  };

  const summaryText = useMemo(
    () => buildSummaryText(meetingTitle, insights),
    [insights, meetingTitle],
  );
  const shareSummary = () =>
    summaryText
      ? void Share.share({
          title: meetingTitle ? `Итоги: ${meetingTitle}` : "Итоги встречи",
          message: summaryText,
        }).catch(() => {})
      : undefined;
  const copySummary = () => {
    if (!summaryText) return;
    try {
      if (typeof Clipboard?.setString === "function") {
        Clipboard.setString(summaryText);
        setCopiedSummary(true);
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = setTimeout(() => setCopiedSummary(false), 2400);
        return;
      }
    } catch {
      /* fallback to Share */
    }
    shareSummary();
  };

  const effectiveTalkTime = useMemo(
    () => (talkTime.length > 0 ? talkTime : computeLocalTalkTime(segments)),
    [segments, talkTime],
  );
  const filteredSegments = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    return q
      ? segments.filter(
          (seg) =>
            seg.text.toLowerCase().includes(q) ||
            seg.speakerName.toLowerCase().includes(q) ||
            (SOURCE_LABEL[seg.source] ?? seg.source).toLowerCase().includes(q),
        )
      : segments.slice(-80);
  }, [segments, transcriptQuery]);

  const actionItems = insights?.actionItems ?? [];
  const decisions = insights?.decisions ?? [];
  const openQuestions = insights?.openQuestions ?? [];
  const openActions = actionItems.filter((i) => i.status !== "done").length;
  const hasInsights = Boolean(
    insights &&
      (insights.summary.trim() || decisions.length || actionItems.length || openQuestions.length),
  );
  const insightsBadge = openActions > 0 ? openActions : decisions.length + openQuestions.length;

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={s.container}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={[s.header, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
          <View style={s.headerLeft}>
            <View style={s.headerIcon}>
              <Ionicons name="sparkles" size={18} color={colors.violetText} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={s.rowGap}>
                <Text style={s.title} numberOfLines={1}>
                  {activeAgent?.displayName || "Плюшкин (ИИ-агент)"}
                </Text>
                {activeAgent ? (
                  <View style={s.statusPill}>
                    <Text style={s.statusPillText}>
                      {STATUS_LABEL[activeAgent.status] || activeAgent.status}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text style={s.subtitle} numberOfLines={1}>
                {activeAgent
                  ? activeAgent.detail ||
                    (activeAgent.mode === "active_voice"
                      ? "Активный ассистент встречи"
                      : "Постобработка (запись → саммари)")
                  : "Постобработка и активный ассистент"}
              </Text>
            </View>
          </View>
          <Pressable
            hitSlop={8}
            onPress={onClose}
            accessibilityLabel="Закрыть панель Плюшкина"
            style={({ pressed }) => [s.closeBtn, pressed && { opacity: 0.72 }]}
          >
            <Ionicons name="close" size={20} color={colors.text} />
          </Pressable>
        </View>

        <View style={s.tabBarWrap}>
          <SegmentedTabs
            value={activeTab}
            onChange={(t) => {
              setActiveTab(t);
              if (t !== "overview") onRefreshInsights?.();
            }}
            options={[
              { id: "overview", label: "Обзор", testID: "plushkin-tab-overview" },
              {
                id: "insights",
                label: "Задачи и решения",
                badge: insightsBadge,
                testID: "plushkin-tab-insights",
              },
              {
                id: "transcript",
                label: "Транскрипт",
                badge: segments.length,
                testID: "plushkin-tab-transcript",
              },
            ]}
          />
        </View>

        {activeTab === "overview" ? (
          <>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={s.body}
              keyboardShouldPersistTaps="handled"
            >
              <View style={s.card}>
                {!isHost && !activeAgent ? (
                  <Text style={s.muted}>
                    Подключать и настраивать ИИ-агента может организатор встречи или участники
                    личного звонка.
                  </Text>
                ) : null}
                {isHost && !activeAgent ? (
                  <View style={{ gap: 8 }}>
                    {agents.length > 1 ? (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={{ gap: 6 }}
                      >
                        {agents.map((a) => (
                          <Pressable
                            key={a.id}
                            hitSlop={8}
                            onPress={() => setSelectedAgentId(a.id)}
                            style={[s.chip, a.id === effectiveAgentId && s.chipActive]}
                          >
                            <Text
                              style={[s.chipText, a.id === effectiveAgentId && s.chipTextActive]}
                            >
                              {a.displayName}
                            </Text>
                          </Pressable>
                        ))}
                      </ScrollView>
                    ) : null}
                    <View style={s.rowGap}>
                      <Pressable
                        disabled={busy || !effectiveAgentId}
                        onPress={() => onInvite("active_voice", effectiveAgentId)}
                        style={({ pressed }) => [
                          s.modeBtn,
                          s.modeBtnPrimary,
                          pressed && { opacity: 0.72 },
                        ]}
                      >
                        <Text style={s.modeTitle}>Активный Плюшкин</Text>
                        <Text style={s.modeDesc}>Голосовые ответы и команды во встрече</Text>
                      </Pressable>
                      <Pressable
                        disabled={busy || !effectiveAgentId}
                        onPress={() => onInvite("passive_notetaker", effectiveAgentId)}
                        style={({ pressed }) => [s.modeBtn, pressed && { opacity: 0.72 }]}
                      >
                        <Text style={s.modeTitle}>Постобработка</Text>
                        <Text style={s.modeDesc}>Запись → Саммари</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
                {activeAgent ? (
                  <View style={s.wrap}>
                    {isHost ? (
                      <>
                        <Pressable
                          hitSlop={8}
                          disabled={busy}
                          onPress={() => onSwitchMode("active_voice")}
                          style={[s.chip, activeAgent.mode === "active_voice" && s.chipActive]}
                        >
                          <Text
                            style={[
                              s.chipText,
                              activeAgent.mode === "active_voice" && s.chipTextActive,
                            ]}
                          >
                            Активный
                          </Text>
                        </Pressable>
                        <Pressable
                          hitSlop={8}
                          disabled={busy}
                          onPress={() => onSwitchMode("passive_notetaker")}
                          style={[s.chip, activeAgent.mode === "passive_notetaker" && s.chipActive]}
                        >
                          <Text
                            style={[
                              s.chipText,
                              activeAgent.mode === "passive_notetaker" && s.chipTextActive,
                            ]}
                          >
                            Постобработка
                          </Text>
                        </Pressable>
                      </>
                    ) : null}
                    {activeAgent.status === "speaking" ? (
                      <Pressable hitSlop={8} onPress={onStopSpeech} style={s.warnChip}>
                        <Text style={s.chipTextActive}>Прервать</Text>
                      </Pressable>
                    ) : null}
                    {onToggleVoiceMuted ? (
                      <Pressable
                        hitSlop={8}
                        onPress={onToggleVoiceMuted}
                        style={[s.chip, voiceMuted && s.warnChip]}
                      >
                        <Text style={[s.chipText, voiceMuted && s.chipTextActive]}>
                          {voiceMuted ? "Без звука" : "Голос вкл"}
                        </Text>
                      </Pressable>
                    ) : null}
                    {isHost ? (
                      <Pressable
                        hitSlop={8}
                        disabled={busy}
                        onPress={onDisconnect}
                        style={s.dangerChip}
                      >
                        <Text style={s.chipTextActive}>Отключить</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}

                <View style={s.sttBanner}>
                  <Ionicons
                    name={recordingVoice ? "radio-button-on" : "mic-outline"}
                    size={15}
                    color={
                      recordingVoice
                        ? colors.danger
                        : serverSttAvailable
                          ? colors.success
                          : colors.textMuted
                    }
                  />
                  <Text style={s.sttText} numberOfLines={2}>
                    {sttStatusText}
                  </Text>
                </View>

                <View style={s.voiceBox}>
                  <View style={s.rowBetween}>
                    <View style={s.rowGap}>
                      <Ionicons name="volume-medium-outline" size={15} color={colors.violetText} />
                      <Text style={s.sttText} numberOfLines={1}>
                        Голос:{" "}
                        {findMobileTtsVoicePreset(ttsVoice)?.shortLabel ||
                          ttsVoice ||
                          ttsEngine ||
                          "Авто"}
                      </Text>
                    </View>
                    {canChangeVoice && onChangeVoice ? (
                      <Pressable
                        hitSlop={8}
                        disabled={voiceChanging}
                        onPress={() => setVoicePickerOpen((p) => !p)}
                        style={s.chip}
                      >
                        <Text style={s.chipText}>
                          {voiceChanging ? "Сохраняю..." : voicePickerOpen ? "Скрыть" : "Сменить"}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {voicePickerOpen && canChangeVoice && onChangeVoice ? (
                    <TtsVoicePicker
                      engine={(ttsEngine as TtsEngine) || "auto"}
                      voice={ttsVoice || ""}
                      showEngineTabs={false}
                      compact
                      disabled={voiceChanging}
                      onSelect={(eng, v) => {
                        void onChangeVoice(eng, v).then(() => setVoicePickerOpen(false));
                      }}
                    />
                  ) : null}
                </View>
              </View>

              {toolProgress ? (
                <View
                  style={[
                    s.card,
                    toolProgress.status === "done" && { borderColor: colors.success },
                    toolProgress.status === "error" && { borderColor: colors.danger },
                  ]}
                >
                  <View style={s.rowGap}>
                    {toolProgress.status === "running" ? (
                      <ActivityIndicator size="small" color={colors.violetText} />
                    ) : (
                      <Ionicons
                        name={toolProgress.status === "done" ? "checkmark-circle" : "alert-circle"}
                        size={18}
                        color={toolProgress.status === "done" ? colors.success : colors.danger}
                      />
                    )}
                    <View style={{ flex: 1 }}>
                      <View style={s.rowBetween}>
                        <Text style={s.toolProv}>
                          {toolProgress.provider.toUpperCase()} · {toolProgress.toolName}
                        </Text>
                        <Text style={s.muted}>
                          {toolProgress.status === "running"
                            ? "Выполняется..."
                            : toolProgress.status === "done"
                              ? "Готово"
                              : "Ошибка"}
                        </Text>
                      </View>
                      <Text style={s.cardText}>{toolProgress.label}</Text>
                    </View>
                  </View>
                </View>
              ) : null}

              {onRequestCatchUp ? (
                <View style={s.card}>
                  <View style={s.rowGap}>
                    <Btn
                      testID="plushkin-catchup-btn"
                      label="Что я пропустил?"
                      icon="time-outline"
                      loading={catchUpLoading}
                      disabled={!canManageInsights}
                      onPress={() => onRequestCatchUp()}
                      style={{ flex: 1 }}
                    />
                    <Btn
                      label="10 мин"
                      variant="secondary"
                      disabled={!canManageInsights || catchUpLoading}
                      onPress={() => onRequestCatchUp(10)}
                    />
                  </View>
                  <Text style={s.muted}>Приватная сводка — видна только вам</Text>
                  <ErrorBanner message={catchUpError} />
                  {catchUp ? (
                    <View style={s.catchUpCard}>
                      <View style={s.rowBetween}>
                        <View style={s.rowGap}>
                          <Ionicons name="eye-off-outline" size={14} color={colors.infoText} />
                          <Text style={s.catchUpTitle}>
                            Личная сводка · {fmtTime(catchUp.generatedAt)}
                          </Text>
                        </View>
                        <Pressable hitSlop={8} onPress={() => setCatchUpCollapsed((p) => !p)}>
                          <Text style={s.linkText}>
                            {catchUpCollapsed ? "Развернуть" : "Свернуть"}
                          </Text>
                        </Pressable>
                      </View>
                      {!catchUpCollapsed ? (
                        <View style={{ gap: 6, marginTop: 4 }}>
                          <Text style={s.cardText}>{catchUp.summary}</Text>
                          {catchUp.keyPoints.length > 0 ? (
                            <>
                              <Text style={s.subHead}>Ключевые реплики:</Text>
                              {keyedStrings(catchUp.keyPoints).map((pt) => (
                                <Text key={pt.key} style={s.muted}>
                                  • {pt.text}
                                </Text>
                              ))}
                            </>
                          ) : null}
                          {catchUp.decisions.length > 0 ? (
                            <>
                              <Text style={s.subHead}>Решения:</Text>
                              {keyedStrings(catchUp.decisions).map((d) => (
                                <Text key={d.key} style={s.muted}>
                                  ✓ {d.text}
                                </Text>
                              ))}
                            </>
                          ) : null}
                          {catchUp.actionItems.length > 0 ? (
                            <>
                              <Text style={s.subHead}>Задачи:</Text>
                              {catchUp.actionItems.map((ai) => (
                                <Text key={ai.id} style={s.muted}>
                                  {ai.status === "done" ? "☑" : "☐"} {ai.text}
                                  {ai.assigneeName ? ` (@${ai.assigneeName})` : ""}
                                </Text>
                              ))}
                            </>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : null}

              {latestHeartbeat ? (
                <View style={s.card}>
                  <View style={s.rowBetween}>
                    <Text style={s.secTitle}>
                      Текущая сводка • {Math.round(latestHeartbeat.confidence * 100)}%
                    </Text>
                    {latestHeartbeat.summary.length > 180 ? (
                      <Pressable hitSlop={8} onPress={() => setHeartbeatExpanded((p) => !p)}>
                        <Text style={s.linkText}>
                          {heartbeatExpanded ? "Свернуть" : "Развернуть"}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <Text
                    style={s.cardText}
                    numberOfLines={
                      latestHeartbeat.summary.length > 180 && !heartbeatExpanded ? 4 : undefined
                    }
                  >
                    {latestHeartbeat.summary}
                  </Text>
                  {latestHeartbeat.reason ? (
                    <Text style={s.muted}>{latestHeartbeat.reason}</Text>
                  ) : null}
                </View>
              ) : null}

              {toolLogs.length > 0 ? (
                <View style={s.card}>
                  <Text style={s.secTitle}>Действия (Jira / Confluence / Comms / Room)</Text>
                  {toolLogs.slice(0, 8).map((log) => (
                    <View key={log.id} style={s.toolItem}>
                      <View style={s.rowBetween}>
                        <Text
                          style={[
                            s.toolProv,
                            { color: PROVIDER_COLOR[log.provider] ?? colors.primary },
                          ]}
                        >
                          {log.provider.toUpperCase()} • {log.toolName}
                        </Text>
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: "700",
                            color: log.status === "ok" ? colors.successText : colors.dangerText,
                          }}
                        >
                          {log.status === "ok" ? "OK" : "ERR"}
                        </Text>
                      </View>
                      <Text style={s.cardText}>{log.summary}</Text>
                      {isSafeHttp(log.url) ? (
                        <Pressable hitSlop={8} onPress={() => void Linking.openURL(log.url!)}>
                          <Text style={s.linkText}>Открыть ссылку</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ))}
                </View>
              ) : null}

              {!latestHeartbeat && toolLogs.length === 0 && !toolProgress ? (
                <EmptyState
                  icon="sparkles-outline"
                  title="Пока нет событий"
                  subtitle="Отправьте голосовую или текстовую команду Плюшкину ниже — здесь появятся живой прогресс, текущая сводка и журнал действий."
                />
              ) : null}
            </ScrollView>

            <View style={[s.inputRow, { paddingBottom: Math.max(insets.bottom, 12) + 6 }]}>
              {onSendAudioChunk ? (
                <Pressable
                  hitSlop={8}
                  disabled={!serverSttAvailable || transcribingVoice}
                  onPress={() => void toggleVoiceCapture()}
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
                onChangeText={setInputText}
                placeholder="Плюшкин, запусти запись / поставь задачу..."
                placeholderTextColor={colors.textDim}
                multiline
                maxLength={500}
                style={s.textInput}
                onSubmitEditing={() => void handleSend()}
              />
              <Pressable
                testID="plushkin-command-send"
                hitSlop={8}
                disabled={!inputText.trim() || sending}
                onPress={() => void handleSend()}
                style={[s.sendBtn, (!inputText.trim() || sending) && { opacity: 0.45 }]}
              >
                <Ionicons name="send" size={18} color="#fff" />
              </Pressable>
            </View>
          </>
        ) : activeTab === "insights" ? (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={[s.body, { paddingBottom: Math.max(insets.bottom + 20, 28) }]}
          >
            <View style={s.rowGap}>
              {onRefreshInsights ? (
                <Btn
                  label="Обновить"
                  icon="refresh"
                  size="sm"
                  variant="secondary"
                  loading={insightsLoading}
                  onPress={onRefreshInsights}
                />
              ) : null}
              <View style={{ flex: 1 }} />
              <Btn
                testID="plushkin-copy-summary-btn"
                label={copiedSummary ? "Скопировано" : "Копировать"}
                icon={copiedSummary ? "checkmark" : "copy-outline"}
                size="sm"
                variant="secondary"
                disabled={!summaryText}
                onPress={copySummary}
              />
              <Btn
                testID="plushkin-share-summary-btn"
                label="Поделиться"
                icon="share-outline"
                size="sm"
                variant="secondary"
                disabled={!summaryText}
                onPress={shareSummary}
              />
            </View>
            <ErrorBanner message={insightsActionError} />
            {insightsLoading && !hasInsights ? (
              <View style={{ paddingVertical: 40, alignItems: "center", gap: 10 }}>
                <ActivityIndicator color={colors.violetText} />
                <Text style={s.muted}>Загрузка итогов встречи...</Text>
              </View>
            ) : !hasInsights ? (
              <EmptyState
                icon="document-text-outline"
                title="Решения и задачи пока не сформированы"
                subtitle="Плюшкин автоматически выделяет ключевые решения, поручения и открытые вопросы по ходу встречи или после постобработки."
              />
            ) : (
              <>
                {insights?.summary.trim() ? (
                  <View style={s.card}>
                    <Text style={s.secTitle}>Резюме встречи</Text>
                    <Text style={s.cardText}>{insights.summary.trim()}</Text>
                  </View>
                ) : null}
                <View style={s.card}>
                  <View style={s.rowBetween}>
                    <Text style={s.secTitle}>Задачи ({actionItems.length})</Text>
                    {actionItems.length > 0 ? (
                      <Text style={s.muted}>Открытых: {openActions}</Text>
                    ) : null}
                  </View>
                  {actionItems.length === 0 ? (
                    <Text style={s.muted}>Пункты действий пока не зафиксированы.</Text>
                  ) : (
                    actionItems.map((item) => {
                      const done = item.status === "done";
                      const tog = togglingActionItemId === item.id;
                      const jira = creatingJiraItemId === item.id;
                      return (
                        <View key={item.id} style={[s.actionItem, done && { opacity: 0.7 }]}>
                          <Pressable
                            hitSlop={8}
                            disabled={!canManageInsights || tog || !onToggleActionItem}
                            onPress={() => onToggleActionItem?.(item)}
                            accessibilityLabel={
                              done ? "Отметить задачу открытой" : "Отметить задачу выполненной"
                            }
                            style={[
                              s.checkBtn,
                              done && {
                                backgroundColor: colors.success,
                                borderColor: colors.success,
                              },
                            ]}
                          >
                            {tog ? (
                              <ActivityIndicator size="small" color={colors.violetText} />
                            ) : (
                              <Ionicons
                                name={done ? "checkmark" : "ellipse-outline"}
                                size={14}
                                color={done ? "#fff" : colors.textDim}
                              />
                            )}
                          </Pressable>
                          <View style={{ flex: 1, gap: 5, minWidth: 0 }}>
                            <Text
                              style={[s.cardText, done && { textDecorationLine: "line-through" }]}
                            >
                              {item.text}
                            </Text>
                            <View style={s.wrap}>
                              {item.assigneeName ? (
                                <View style={s.metaChip}>
                                  <Ionicons
                                    name="person-outline"
                                    size={11}
                                    color={colors.textMuted}
                                  />
                                  <Text style={s.metaText}>{item.assigneeName}</Text>
                                </View>
                              ) : null}
                              {item.dueDate ? (
                                <View style={s.metaChip}>
                                  <Ionicons
                                    name="calendar-outline"
                                    size={11}
                                    color={colors.textMuted}
                                  />
                                  <Text style={s.metaText}>{item.dueDate}</Text>
                                </View>
                              ) : null}
                              {item.jiraKey ? (
                                <Pressable
                                  hitSlop={8}
                                  disabled={!isSafeHttp(item.jiraUrl)}
                                  onPress={() => {
                                    if (isSafeHttp(item.jiraUrl))
                                      void Linking.openURL(item.jiraUrl);
                                  }}
                                  style={s.jiraBadge}
                                >
                                  <Ionicons name="pricetag" size={11} color={colors.infoText} />
                                  <Text style={s.jiraText}>{item.jiraKey}</Text>
                                  {isSafeHttp(item.jiraUrl) ? (
                                    <Ionicons
                                      name="open-outline"
                                      size={11}
                                      color={colors.infoText}
                                    />
                                  ) : null}
                                </Pressable>
                              ) : canManageInsights && onCreateJiraFromActionItem ? (
                                <Pressable
                                  hitSlop={8}
                                  disabled={jira}
                                  onPress={() => onCreateJiraFromActionItem(item)}
                                  style={s.jiraBadge}
                                >
                                  {jira ? (
                                    <ActivityIndicator size="small" color={colors.infoText} />
                                  ) : (
                                    <Ionicons
                                      name="add-circle-outline"
                                      size={13}
                                      color={colors.infoText}
                                    />
                                  )}
                                  <Text style={s.jiraText}>{jira ? "Создаю..." : "В Jira"}</Text>
                                </Pressable>
                              ) : null}
                            </View>
                          </View>
                        </View>
                      );
                    })
                  )}
                </View>
                <View style={s.card}>
                  <Text style={s.secTitle}>Решения ({decisions.length})</Text>
                  {decisions.length === 0 ? (
                    <Text style={s.muted}>Принятых решений пока нет.</Text>
                  ) : (
                    keyedStrings(decisions).map((d) => (
                      <View key={d.key} style={s.rowGap}>
                        <Ionicons name="checkmark-circle" size={16} color={colors.successText} />
                        <Text style={[s.cardText, { flex: 1 }]}>{d.text}</Text>
                      </View>
                    ))
                  )}
                </View>
                <View style={s.card}>
                  <Text style={s.secTitle}>Открытые вопросы ({openQuestions.length})</Text>
                  {openQuestions.length === 0 ? (
                    <Text style={s.muted}>Открытых вопросов нет.</Text>
                  ) : (
                    keyedStrings(openQuestions).map((q) => (
                      <View key={q.key} style={s.rowGap}>
                        <Ionicons name="help-circle" size={16} color={colors.warningText} />
                        <Text style={[s.cardText, { flex: 1 }]}>{q.text}</Text>
                      </View>
                    ))
                  )}
                </View>
              </>
            )}
          </ScrollView>
        ) : (
          <View style={{ flex: 1 }}>
            <View style={s.searchWrap}>
              <SearchBar
                testID="plushkin-transcript-search-input"
                value={transcriptQuery}
                onChangeText={setTranscriptQuery}
                placeholder="Фильтр по ключевому слову или спикеру..."
              />
            </View>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={[s.body, { paddingBottom: Math.max(insets.bottom + 20, 28) }]}
              keyboardShouldPersistTaps="handled"
            >
              {effectiveTalkTime.length > 0 ? (
                <View style={s.card}>
                  <View style={s.rowBetween}>
                    <Text style={s.secTitle}>Время речи спикеров</Text>
                    {onRefreshInsights ? (
                      <Pressable hitSlop={8} onPress={onRefreshInsights}>
                        <Ionicons name="refresh" size={14} color={colors.violetText} />
                      </Pressable>
                    ) : null}
                  </View>
                  {effectiveTalkTime.map((sp, i) => (
                    <View key={sp.speakerIdentity} style={{ gap: 4 }}>
                      <View style={s.rowBetween}>
                        <Text style={s.talkName} numberOfLines={1}>
                          {sp.speakerName}
                        </Text>
                        <Text style={s.muted}>
                          {fmtDur(sp.estimatedSeconds)} · {sp.utteranceCount} репл. · {sp.sharePct}%
                        </Text>
                      </View>
                      <View style={s.track}>
                        <View
                          style={[
                            s.fill,
                            {
                              width: `${Math.max(4, Math.min(100, sp.sharePct))}%`,
                              backgroundColor: PALETTE[i % PALETTE.length]!,
                            },
                          ]}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}
              <View style={s.card}>
                <View style={s.rowBetween}>
                  <Text style={s.secTitle}>
                    Реплики ({filteredSegments.length}
                    {transcriptQuery.trim() ? ` из ${segments.length}` : ""})
                  </Text>
                  <Text style={s.muted}>Скажите «Плюшкин, ...»</Text>
                </View>
                {segments.length === 0 ? (
                  <Text style={s.muted}>
                    Реплики участников появятся здесь. Перейдите во вкладку «Обзор», чтобы записать
                    голосовую фразу или отправить команду текстом.
                  </Text>
                ) : filteredSegments.length === 0 ? (
                  <Text style={s.muted}>
                    По запросу «{transcriptQuery.trim()}» реплик не найдено.
                  </Text>
                ) : (
                  filteredSegments.map((seg) => (
                    <View
                      key={seg.id}
                      style={[
                        s.segItem,
                        seg.wakeWordDetected && {
                          borderColor: colors.violetBorder,
                          backgroundColor: colors.violetSurface,
                        },
                      ]}
                    >
                      <View style={s.rowBetween}>
                        <Text style={s.segSpeaker} numberOfLines={1}>
                          {seg.speakerName}
                        </Text>
                        <Text style={s.segMeta}>
                          {SOURCE_LABEL[seg.source] ?? seg.source} • {fmtTime(seg.startedAt)}
                          {seg.wakeWordDetected ? " • ПЛЮШКИН" : ""}
                        </Text>
                      </View>
                      <Text style={s.cardText}>{seg.text}</Text>
                    </View>
                  ))
                )}
              </View>
            </ScrollView>
          </View>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 },
  headerIcon: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: colors.violetSurface,
    borderWidth: 1,
    borderColor: colors.violetBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: colors.text, fontSize: 16, fontWeight: "700", flexShrink: 1 },
  subtitle: { color: colors.textMuted, fontSize: 12 },
  statusPill: {
    backgroundColor: colors.violetSurface,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  statusPillText: { color: colors.violetText, fontSize: 10.5, fontWeight: "700" },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceHover,
    alignItems: "center",
    justifyContent: "center",
  },
  tabBarWrap: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  searchWrap: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 4 },
  body: { padding: 14, gap: 12 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 12,
    gap: 9,
  },
  secTitle: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  cardText: { color: colors.text, fontSize: 13, lineHeight: 19 },
  muted: { color: colors.textMuted, fontSize: 12 },
  linkText: { color: colors.primaryText, fontSize: 12, fontWeight: "600" },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  chipActive: { backgroundColor: colors.violetSurface, borderColor: colors.violet },
  warnChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: colors.warning,
  },
  dangerChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: colors.danger,
  },
  chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  chipTextActive: { color: "#fff", fontSize: 12, fontWeight: "700" },
  modeBtn: {
    flex: 1,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.inputBg,
    gap: 2,
  },
  modeBtnPrimary: { backgroundColor: colors.violetSurface, borderColor: colors.violetBorder },
  modeTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  modeDesc: { color: colors.textMuted, fontSize: 11 },
  sttBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.inputBg,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  sttText: { flex: 1, color: colors.textMuted, fontSize: 12 },
  voiceBox: { gap: 4, backgroundColor: colors.inputBg, borderRadius: 10, padding: 9 },
  catchUpCard: { backgroundColor: colors.infoSurface, borderRadius: 11, padding: 10, gap: 4 },
  catchUpTitle: { color: colors.infoText, fontSize: 12, fontWeight: "700" },
  subHead: { color: colors.text, fontSize: 12, fontWeight: "700", marginTop: 2 },
  toolProv: { fontSize: 11, fontWeight: "700", color: colors.violetText },
  toolItem: { gap: 3, paddingTop: 6, borderTopWidth: 0.5, borderTopColor: colors.surfaceBorder },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
  },
  voiceBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.violet,
    alignItems: "center",
    justifyContent: "center",
  },
  textInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 96,
    backgroundColor: colors.inputBg,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    color: colors.text,
    paddingHorizontal: 14,
    paddingVertical: 9,
    fontSize: 14,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  actionItem: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
    paddingTop: 8,
    borderTopWidth: 0.5,
    borderTopColor: colors.surfaceBorder,
  },
  checkBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: colors.surfaceBorderStrong,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  metaChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: colors.inputBg,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  metaText: { color: colors.textMuted, fontSize: 11 },
  jiraBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.infoSurface,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  jiraText: { color: colors.infoText, fontSize: 11, fontWeight: "700" },
  talkName: { color: colors.text, fontSize: 12.5, fontWeight: "600", flex: 1 },
  track: { height: 7, borderRadius: 4, backgroundColor: colors.inputBg, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4 },
  segItem: {
    gap: 4,
    padding: 9,
    borderRadius: 10,
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  segSpeaker: { color: colors.text, fontSize: 12.5, fontWeight: "700", flex: 1 },
  segMeta: { color: colors.textDim, fontSize: 10.5 },
}));
