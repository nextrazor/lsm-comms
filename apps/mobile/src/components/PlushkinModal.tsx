import Ionicons from "@expo/vector-icons/Ionicons";
import type { PlushkinResponseMode } from "@lsm/shared/client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Pressable, Share, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileApi } from "../api";
import type { MobileSocket } from "../socket";
import { useAppTheme } from "../theme";
import type {
  ActiveAgentSessionDTO,
  AgentHeartbeatEventDTO,
  AgentMode,
  AgentToolExecutionDTO,
  AgentToolProgressEventDTO,
  MeetingActionItemDTO,
  MeetingAiInsightsDTO,
  MeetingCatchUpResponseDTO,
  RegisteredAgentDTO,
  SpeakerTalkTimeDTO,
  TranscriptUtteranceDTO,
} from "../types";
import { copyText, createThemedStyles, ErrorBanner, KeyboardAvoidView, SegmentedTabs } from "../ui";
import { MobilePlushkinMeetingDialogue } from "./MobilePlushkinMeetingDialogue";
import { MobilePlushkinInsightsTab, MobilePlushkinTranscriptTab } from "./PlushkinMeetingTabs";
import { MobilePlushkinOverviewTab } from "./PlushkinOverviewTab";
import {
  buildSummaryText,
  computeLocalTalkTime,
  MobilePlushkinUnifiedDock,
  SOURCE_LABEL,
  STATUS_LABEL,
  submitPrivateMeetingQuestion,
  usePlushkinVoiceCapture,
} from "./plushkinModalHelpers";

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
type TabKey = "overview" | "dialogue" | "insights" | "transcript";

export interface PlushkinModalProps {
  visible: boolean;
  onClose: () => void;
  meetingTitle?: string;
  socket?: MobileSocket | null;
  meetingCtx?: {
    title?: string;
    serverUrl: string;
    token: string | null;
    meetingId: string | null;
    conversationId?: string | null;
  };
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

export function PlushkinModal({
  visible,
  onClose,
  meetingTitle,
  socket = null,
  meetingCtx,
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
  const [aiMode, setAiMode] = useState<PlushkinResponseMode>("fast");
  const [privateMode, setPrivateMode] = useState(true);
  const [slashOpen, setSlashOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [heartbeatExpanded, setHeartbeatExpanded] = useState(false);
  const [catchUpCollapsed, setCatchUpCollapsed] = useState(false);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [copiedSummary, setCopiedSummary] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { recordingVoice, transcribingVoice, sttStatusText, toggleVoiceCapture } =
    usePlushkinVoiceCapture({
      visible,
      serverSttAvailable,
      onSendAudioChunk,
      onError: setModalError,
    });

  const effectiveAgentId =
    selectedAgentId || (agents.find((a) => a.slug === "plushkin") ?? agents[0])?.id || "";
  const canAskPrivate = Boolean(
    meetingCtx?.serverUrl && meetingCtx.token && meetingCtx.meetingId && canManageInsights,
  );
  const canUseMeetingChat = Boolean(
    meetingCtx?.serverUrl && meetingCtx.token && meetingCtx.conversationId && canManageInsights,
  );

  useEffect(() => {
    if (catchUp) setCatchUpCollapsed(false);
  }, [catchUp]);
  const segLen = segments.length;
  useEffect(() => {
    if (!visible || activeTab !== "insights" || !onRefreshInsights || segLen === 0) return;
    const t = setTimeout(() => onRefreshInsights(), 1500);
    return () => clearTimeout(t);
  }, [visible, activeTab, segLen, onRefreshInsights]);
  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  const handleUnifiedSend = async (rawText?: string) => {
    const t = (rawText ?? inputText).trim();
    if (!t || sending) return;
    setSending(true);
    setModalError(null);
    setSlashOpen(false);
    if (!rawText) setInputText("");
    try {
      if (
        privateMode &&
        canAskPrivate &&
        meetingCtx?.serverUrl &&
        meetingCtx.token &&
        meetingCtx.meetingId
      ) {
        setActiveTab("dialogue");
        await submitPrivateMeetingQuestion({
          serverUrl: meetingCtx.serverUrl,
          token: meetingCtx.token,
          meetingId: meetingCtx.meetingId,
          prompt: t,
          mode: aiMode,
        });
      } else if (
        activeTab === "dialogue" &&
        canUseMeetingChat &&
        meetingCtx?.serverUrl &&
        meetingCtx.token &&
        meetingCtx.conversationId
      ) {
        const mention = /@(плюшкин|plushkin)/i.test(t) ? t : `@Плюшкин ${t}`;
        await mobileApi.sendMessage(
          meetingCtx.serverUrl,
          meetingCtx.token,
          meetingCtx.conversationId,
          mention,
          { aiMode },
        );
      } else {
        await onSendUtterance(t);
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "Не удалось отправить запрос Плюшкину");
    } finally {
      setSending(false);
    }
  };

  const resolvedTitle = meetingTitle ?? meetingCtx?.title;
  const summaryText = useMemo(
    () => buildSummaryText(resolvedTitle, insights),
    [insights, resolvedTitle],
  );
  const shareSummary = () => {
    if (!summaryText) return;
    void Share.share({
      title: resolvedTitle ? `Итоги: ${resolvedTitle}` : "Итоги встречи",
      message: summaryText,
    }).catch(() => {});
  };
  const copySummary = () => {
    if (!summaryText) return;
    void copyText(summaryText).then((ok) => {
      if (!ok) return shareSummary();
      setCopiedSummary(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopiedSummary(false), 2400);
    });
  };

  const effectiveTalkTime = useMemo(
    () => (talkTime.length > 0 ? talkTime : computeLocalTalkTime(segments)),
    [segments, talkTime],
  );
  const filteredSegments = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    return q
      ? segments
          .filter(
            (seg) =>
              seg.text.toLowerCase().includes(q) ||
              seg.speakerName.toLowerCase().includes(q) ||
              (SOURCE_LABEL[seg.source] ?? seg.source).toLowerCase().includes(q),
          )
          .slice(-200)
      : segments.slice(-200);
  }, [segments, transcriptQuery]);

  const openActions = (insights?.actionItems ?? []).filter((i) => i.status !== "done").length;
  const insightsBadge =
    openActions > 0
      ? openActions
      : (insights?.decisions.length ?? 0) + (insights?.openQuestions.length ?? 0);

  const [keyboardVisible, setKeyboardVisible] = useState(false);

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidView style={s.container} onKeyboardVisibilityChange={setKeyboardVisible}>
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
              { id: "dialogue", label: "Диалог", testID: "plushkin-tab-dialogue" },
              {
                id: "insights",
                label: "Задачи",
                badge: insightsBadge,
                testID: "plushkin-tab-insights",
              },
              {
                id: "transcript",
                label: "Текст",
                badge: segments.length,
                testID: "plushkin-tab-transcript",
              },
            ]}
          />
        </View>

        {modalError ? (
          <View style={s.errWrap}>
            <ErrorBanner message={modalError} onDismiss={() => setModalError(null)} />
          </View>
        ) : null}

        <View style={{ flex: 1 }}>
          {activeTab === "overview" ? (
            <MobilePlushkinOverviewTab
              isHost={isHost}
              canManageInsights={canManageInsights}
              agents={agents}
              effectiveAgentId={effectiveAgentId}
              onSelectAgentId={setSelectedAgentId}
              activeAgent={activeAgent}
              busy={busy}
              onInvite={onInvite}
              onSwitchMode={onSwitchMode}
              onDisconnect={onDisconnect}
              onStopSpeech={onStopSpeech}
              voiceMuted={voiceMuted}
              onToggleVoiceMuted={onToggleVoiceMuted}
              recordingVoice={recordingVoice}
              serverSttAvailable={serverSttAvailable}
              sttStatusText={sttStatusText}
              ttsEngine={ttsEngine}
              ttsVoice={ttsVoice}
              canChangeVoice={canChangeVoice}
              voiceChanging={voiceChanging}
              voicePickerOpen={voicePickerOpen}
              onToggleVoicePicker={() => setVoicePickerOpen((p) => !p)}
              onChangeVoice={onChangeVoice}
              toolProgress={toolProgress}
              catchUp={catchUp}
              catchUpLoading={catchUpLoading}
              catchUpError={catchUpError}
              catchUpCollapsed={catchUpCollapsed}
              onToggleCatchUpCollapsed={() => setCatchUpCollapsed((p) => !p)}
              onRequestCatchUp={onRequestCatchUp}
              latestHeartbeat={latestHeartbeat}
              heartbeatExpanded={heartbeatExpanded}
              onToggleHeartbeatExpanded={() => setHeartbeatExpanded((p) => !p)}
              segments={segments}
              onOpenTranscript={() => setActiveTab("transcript")}
              toolLogs={toolLogs}
            />
          ) : activeTab === "dialogue" ? (
            <MobilePlushkinMeetingDialogue
              hideComposer
              socket={socket}
              serverUrl={meetingCtx?.serverUrl}
              token={meetingCtx?.token}
              meetingId={meetingCtx?.meetingId}
              conversationId={meetingCtx?.conversationId}
              canManageInsights={Boolean(canManageInsights)}
              onSendPublicUtterance={onSendUtterance}
              onError={setModalError}
              onRequestCatchUp={
                onRequestCatchUp
                  ? () => {
                      setActiveTab("overview");
                      onRequestCatchUp();
                    }
                  : undefined
              }
            />
          ) : activeTab === "insights" ? (
            <MobilePlushkinInsightsTab
              insights={insights}
              insightsLoading={insightsLoading}
              summaryText={summaryText}
              copiedSummary={copiedSummary}
              hasSegments={segments.length > 0}
              canManageInsights={canManageInsights}
              insightsActionError={insightsActionError}
              togglingActionItemId={togglingActionItemId}
              creatingJiraItemId={creatingJiraItemId}
              onRefreshInsights={onRefreshInsights}
              onGenerateInsights={() => {
                if (onRefreshInsights) onRefreshInsights();
                else void handleUnifiedSend("/summary");
              }}
              onCopySummary={copySummary}
              onShareSummary={shareSummary}
              onToggleActionItem={onToggleActionItem}
              onCreateJiraFromActionItem={onCreateJiraFromActionItem}
            />
          ) : (
            <MobilePlushkinTranscriptTab
              meetingTitle={resolvedTitle}
              segments={segments}
              filteredSegments={filteredSegments}
              transcriptQuery={transcriptQuery}
              effectiveTalkTime={effectiveTalkTime}
              onChangeQuery={setTranscriptQuery}
              onRefreshInsights={onRefreshInsights}
            />
          )}
        </View>

        <MobilePlushkinUnifiedDock
          bottomInset={keyboardVisible ? 0 : insets.bottom}
          aiMode={aiMode}
          onChangeAiMode={setAiMode}
          privateMode={privateMode}
          onTogglePrivateMode={() => setPrivateMode((p) => !p)}
          canAskPrivate={canAskPrivate}
          slashOpen={slashOpen}
          onToggleSlash={() => setSlashOpen((v) => !v)}
          onDismissSlash={() => setSlashOpen(false)}
          inputText={inputText}
          onChangeInputText={setInputText}
          sending={sending}
          onSend={() => {
            void handleUnifiedSend();
          }}
          hasAudioChunk={Boolean(onSendAudioChunk)}
          serverSttAvailable={serverSttAvailable}
          recordingVoice={recordingVoice}
          transcribingVoice={transcribingVoice}
          onToggleVoice={() => {
            void toggleVoiceCapture();
          }}
        />
      </KeyboardAvoidView>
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
  rowGap: { flexDirection: "row", alignItems: "center", gap: 8 },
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
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  errWrap: { paddingHorizontal: 14, paddingTop: 8 },
}));
