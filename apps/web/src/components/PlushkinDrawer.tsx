import {
  type AgentHeartbeatEventDTO,
  type AgentMode,
  type AgentSessionStatus,
  type AgentToolExecutionDTO,
  type AgentToolProgressEventDTO,
  type ClientSttMode,
  findTtsVoicePreset,
  type MeetingAiInsightsDTO,
  type MeetingCatchUpResponseDTO,
  type SpeakerTalkTimeDTO,
  type TranscriptExportFormat,
  type TranscriptUtteranceDTO,
  TTS_VOICE_CATALOG,
  type TtsEngine,
} from "@lsm/shared/client";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  HelpCircle,
  History,
  ListChecks,
  Loader2,
  Lock,
  Mic,
  MicOff,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { api, type RegisteredAgentDTO } from "../api";
import { isSafeHttpUrl } from "../lib/uiHelpers";
import { PlushkinLiveStore, usePlushkinLiveState } from "./meeting/usePlushkinSession";

type PlushkinDrawerTab = "overview" | "insights" | "transcript";

export interface PlushkinDrawerProps {
  open: boolean;
  onClose: () => void;
  meetingId: string;
  meetingTitle?: string;
  authToken: string;
  mutationToken?: string | null;
  canManageInsights?: boolean;
  isHost: boolean;
  canManageAgent?: boolean;
  agents: RegisteredAgentDTO[];
  agentsLoaded?: boolean;
  activeAgent: {
    sessionId: string;
    agentId: string;
    displayName: string;
    mode: AgentMode;
    status: AgentSessionStatus;
    detail?: string | null;
  } | null;
  agentBusy: boolean;
  agentError?: string | null;
  onClearAgentError?: () => void;
  onInviteAgent: (mode: AgentMode, agentId?: string) => void;
  onSwitchMode: (mode: AgentMode) => void;
  onDisconnectAgent: () => void;
  onStopSpeech: () => void;
  agentVoiceMuted: boolean;
  onToggleAgentVoiceMuted: () => void;
  isAgentPlayingAudio: boolean;
  sttMode: ClientSttMode;
  onChangeSttMode: (mode: ClientSttMode) => void;
  liveStore?: PlushkinLiveStore;
  sttStatus?: {
    state: "idle" | "loading_model" | "listening" | "error";
    engine: "server_vad" | "web_speech" | "off";
    detail?: string;
    progress?: number;
  };
  interimCaption?: string;
  interimWakeDetected?: boolean;
  segments?: TranscriptUtteranceDTO[];
  latestHeartbeat?: AgentHeartbeatEventDTO | null;
  toolLogs?: AgentToolExecutionDTO[];
  toolProgress?: AgentToolProgressEventDTO | null;
  insights?: MeetingAiInsightsDTO | null;
  talkTime?: SpeakerTalkTimeDTO[];
  onInsightsChange?: (next: MeetingAiInsightsDTO | null) => void;
  onRefreshInsights?: () => Promise<void> | void;
  onSendManualUtterance: (text: string, forceDirect: boolean) => Promise<void>;
  ttsEngine?: TtsEngine;
  ttsVoice?: string;
  canChangeVoice?: boolean;
  voiceChanging?: boolean;
  onChangeVoice?: (engine: TtsEngine, voice: string) => Promise<void>;
}

const STATUS_META: Record<AgentSessionStatus, { label: string; badgeClass: string }> = {
  requested: { label: "Подключается...", badgeClass: "bg-amber-500/15 text-amber-200" },
  joining: { label: "Входит...", badgeClass: "bg-amber-500/15 text-amber-200" },
  listening: { label: "Слушает", badgeClass: "bg-emerald-500/15 text-emerald-300" },
  thinking: { label: "Думает...", badgeClass: "bg-blue-500/15 text-blue-200" },
  waiting_for_silence: { label: "Ждёт паузу", badgeClass: "bg-white/10 text-zinc-200" },
  speaking: { label: "Говорит", badgeClass: "bg-blue-500/20 text-blue-200" },
  summarizing: { label: "Готовит итоги...", badgeClass: "bg-white/10 text-zinc-200" },
  disconnected: { label: "Не в звонке", badgeClass: "bg-white/[0.06] text-zinc-400" },
  error: { label: "Ошибка", badgeClass: "bg-rose-500/15 text-rose-200" },
};
const SOURCE_LABELS: Record<TranscriptUtteranceDTO["source"], string> = {
  server_stt: "Распознано",
  client_whisper: "Распознано",
  client_webspeech: "Браузер",
  client_mobile: "Мобильный",
  server_whisper: "Запись",
  manual: "Текст",
};
const PROVIDER_BADGE: Record<AgentToolExecutionDTO["provider"], string> = {
  jira: "bg-blue-500/20 text-blue-200 border-blue-400/25",
  confluence: "bg-cyan-500/20 text-cyan-200 border-cyan-400/25",
  comms: "bg-emerald-500/20 text-emerald-200 border-emerald-400/25",
  room: "bg-amber-500/20 text-amber-200 border-amber-400/25",
  web: "bg-sky-500/20 text-sky-200 border-sky-400/25",
};
const TALK_BAR_COLORS = [
  "bg-violet-400",
  "bg-sky-400",
  "bg-emerald-400",
  "bg-amber-400",
  "bg-fuchsia-400",
  "bg-cyan-400",
] as const;
const VOICE_GROUPS = [
  { label: "Студийный HD", filter: (e: TtsEngine) => e === "teratts_v2" },
  { label: "Быстрый нейронный", filter: (e: TtsEngine) => e === "silero_v5" },
  { label: "Дополнительные", filter: (e: TtsEngine) => e === "piper" || e === "edge_neural" },
] as const;

const formatHumanVoiceName = (shortLabel?: string | null) =>
  shortLabel
    ?.replace(/^[^·]+·\s*/u, "")
    .replace(/\s*\([^)]*\)\s*/g, "")
    .trim() || "Стандартный";

function withUniqueTextKeys(
  items: readonly string[],
  prefix: string,
): Array<{ key: string; text: string }> {
  const counts = new Map<string, number>();
  return items.map((text) => {
    const seen = (counts.get(text) ?? 0) + 1;
    counts.set(text, seen);
    return {
      key: seen === 1 ? `${prefix}:${text}` : `${prefix}:${text}#${seen}`,
      text,
    };
  });
}

function formatDurationShort(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m === 0 ? `${rem}с` : rem > 0 ? `${m}м ${rem}с` : `${m}м`;
}

function buildInsightsMarkdown(title: string | undefined, insights: MeetingAiInsightsDTO): string {
  const lines = [title ? `# Итоги встречи: ${title}` : "# Итоги встречи", ""];
  if (insights.summary?.trim()) lines.push("## Резюме", "", insights.summary.trim(), "");
  if (insights.decisions?.length)
    lines.push("## Решения", "", ...insights.decisions.map((d) => `- ${d}`), "");
  if (insights.actionItems?.length) {
    lines.push(
      "## Задачи",
      "",
      ...insights.actionItems.map((it) => {
        const meta = [
          it.assigneeName && `@${it.assigneeName}`,
          it.dueDate && `срок: ${it.dueDate}`,
          it.jiraKey,
        ]
          .filter(Boolean)
          .join(" · ");
        return `- [${it.status === "done" ? "x" : " "}] ${it.text}${meta ? ` (${meta})` : ""}`;
      }),
      "",
    );
  }
  if (insights.openQuestions?.length)
    lines.push("## Открытые вопросы", "", ...insights.openQuestions.map((q) => `- ${q}`), "");
  return lines.join("\n").trim();
}

function deriveClientTalkTime(segments: TranscriptUtteranceDTO[]): SpeakerTalkTimeDTO[] {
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
  for (const seg of segments) {
    if (seg.isFinal === false || seg.speakerIdentity === "server:whisper") continue;
    const sMs = Date.parse(seg.startedAt ?? "");
    const eMs = Date.parse(seg.endedAt ?? "");
    const raw = Number.isFinite(sMs) && Number.isFinite(eMs) ? Math.max(0, (eMs - sMs) / 1000) : 0;
    const est =
      raw >= 0.8 && raw <= 180
        ? raw
        : Math.max(1, seg.text.trim().split(/\s+/).filter(Boolean).length * 0.45);
    const key = seg.speakerIdentity || seg.speakerName || "speaker";
    const cur = agg.get(key);
    if (cur) {
      cur.utteranceCount += 1;
      cur.rawSeconds += est;
    } else
      agg.set(key, {
        speakerIdentity: key,
        speakerName: seg.speakerName || "Участник",
        speakerTier: seg.speakerTier ?? "internal",
        utteranceCount: 1,
        rawSeconds: est,
      });
  }
  const list = Array.from(agg.values()).map((it) => ({
    ...it,
    estimatedSeconds: Math.max(1, Math.round(it.rawSeconds)),
  }));
  const total = list.reduce((s, it) => s + it.estimatedSeconds, 0);
  return list
    .map((it) => ({
      ...it,
      sharePct: total > 0 ? Math.round((it.estimatedSeconds / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.estimatedSeconds - a.estimatedSeconds || b.utteranceCount - a.utteranceCount);
}

function TranscriptSegmentRow({ seg }: { seg: TranscriptUtteranceDTO }) {
  return (
    <div
      className={`rounded-xl px-3 py-2 text-xs min-w-0 ${seg.wakeWordDetected ? "border border-violet-400/40 bg-violet-500/15" : "border border-white/[0.06] bg-white/[0.03]"}`}
    >
      <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400 min-w-0">
        <span className="truncate font-semibold text-zinc-200">{seg.speakerName}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          {seg.wakeWordDetected && (
            <span className="rounded bg-violet-500/35 px-1.5 py-0.5 text-[9px] font-semibold text-violet-100">
              ПЛЮШКИН
            </span>
          )}
          <span>{SOURCE_LABELS[seg.source] ?? seg.source}</span>
          <span className="font-mono">{(seg.startedAt ?? "").slice(11, 19)}</span>
        </div>
      </div>
      <p className="mt-1 break-words [overflow-wrap:anywhere] text-zinc-100 leading-snug">
        {seg.text}
      </p>
    </div>
  );
}

function DrawerErrorBanner({
  message,
  onDismiss,
  testId,
  ariaLabel,
  icon,
}: {
  message: string;
  onDismiss: () => void;
  testId?: string;
  ariaLabel?: string;
  icon?: boolean;
}) {
  return (
    <div
      role={testId ? "alert" : undefined}
      data-testid={testId}
      className="flex items-start justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200 min-w-0"
    >
      <span className="inline-flex items-start gap-2 min-w-0">
        {icon && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />}
        <span className="break-words [overflow-wrap:anywhere]">{message}</span>
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={ariaLabel}
        className="shrink-0 rounded p-0.5 text-rose-300 hover:bg-white/10 hover:text-white cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

const EMPTY_LIVE_STORE = new PlushkinLiveStore();

export function PlushkinDrawer(props: PlushkinDrawerProps) {
  const {
    open,
    onClose,
    meetingId,
    meetingTitle,
    authToken,
    mutationToken,
    canManageInsights = false,
    isHost,
    canManageAgent,
    agents,
    agentsLoaded = true,
    activeAgent,
    agentBusy,
    agentError = null,
    onClearAgentError,
    onInviteAgent,
    onSwitchMode,
    onDisconnectAgent,
    onStopSpeech,
    agentVoiceMuted,
    onToggleAgentVoiceMuted,
    isAgentPlayingAudio,
    sttMode,
    onChangeSttMode,
    liveStore,
    onInsightsChange,
    onRefreshInsights,
    onSendManualUtterance,
    ttsVoice,
    canChangeVoice = false,
    voiceChanging = false,
    onChangeVoice,
  } = props;
  const subscribed = usePlushkinLiveState(liveStore ?? EMPTY_LIVE_STORE);
  const sttStatus = liveStore
    ? subscribed.sttStatus
    : (props.sttStatus ?? { state: "idle", engine: "off" });
  const interimCaption = liveStore ? subscribed.interimCaption : (props.interimCaption ?? "");
  const interimWakeDetected = liveStore
    ? subscribed.interimWakeDetected
    : (props.interimWakeDetected ?? false);
  const segments = liveStore ? subscribed.transcriptSegments : (props.segments ?? []);
  const latestHeartbeat = liveStore ? subscribed.latestHeartbeat : (props.latestHeartbeat ?? null);
  const toolLogs = liveStore ? subscribed.toolLogs : (props.toolLogs ?? []);
  const toolProgress = liveStore ? subscribed.toolProgress : (props.toolProgress ?? null);
  const insights = liveStore ? subscribed.meetingInsights : (props.insights ?? null);
  const talkTime = liveStore ? subscribed.speakerTalkTime : (props.talkTime ?? []);

  useEffect(() => {
    if (open) void onRefreshInsights?.();
  }, [open, onRefreshInsights]);
  const [activeTab, setActiveTab] = useState<PlushkinDrawerTab>("overview");
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [commandInput, setCommandInput] = useState("");
  const [commandError, setCommandError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [heartbeatExpanded, setHeartbeatExpanded] = useState(false);
  const [catchUpLoading, setCatchUpLoading] = useState(false);
  const [catchUpData, setCatchUpData] = useState<MeetingCatchUpResponseDTO | null>(null);
  const [catchUpError, setCatchUpError] = useState<string | null>(null);
  const [togglingItemId, setTogglingItemId] = useState<string | null>(null);
  const [creatingJiraItemId, setCreatingJiraItemId] = useState<string | null>(null);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [copiedInsights, setCopiedInsights] = useState(false);
  const [refreshingInsights, setRefreshingInsights] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [exportingFormat, setExportingFormat] = useState<TranscriptExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const prevMeetingIdRef = useRef(meetingId);

  useEffect(() => {
    if (prevMeetingIdRef.current === meetingId) return;
    prevMeetingIdRef.current = meetingId;
    setCatchUpData(null);
    setCatchUpError(null);
    setInsightsError(null);
    setTranscriptQuery("");
    setExportError(null);
    setCommandError(null);
  }, [meetingId]);

  const effectiveTalkTime = useMemo(
    () => (talkTime.length > 0 ? talkTime : deriveClientTalkTime(segments)),
    [segments, talkTime],
  );
  const filteredSegments = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    return q
      ? segments.filter(
          (s) => s.text.toLowerCase().includes(q) || s.speakerName.toLowerCase().includes(q),
        )
      : segments;
  }, [segments, transcriptQuery]);

  if (!open) return null;

  const canControlAgent = canManageAgent ?? isHost;
  const displayedAgentError = agentError || commandError;
  const effectiveAgentId =
    selectedAgentId || (agents.find((a) => a.slug === "plushkin") ?? agents[0])?.id || "";
  const statusInfo = activeAgent
    ? (STATUS_META[activeAgent.status] ?? STATUS_META.listening)
    : STATUS_META.disconnected;
  const activeVoicePreset = findTtsVoicePreset(ttsVoice);
  const isHeartbeatLong = Boolean(latestHeartbeat && latestHeartbeat.summary.length > 180);
  const decisions = Array.isArray(insights?.decisions) ? insights.decisions : [];
  const actionItems = Array.isArray(insights?.actionItems) ? insights.actionItems : [];
  const openQuestions = Array.isArray(insights?.openQuestions) ? insights.openQuestions : [];
  const openActionItemsCount = actionItems.filter((i) => i.status !== "done").length;
  const hasAnyInsights = Boolean(
    insights &&
      (insights.summary?.trim() || decisions.length || actionItems.length || openQuestions.length),
  );

  const handleSelectTab = (tab: PlushkinDrawerTab) => {
    setActiveTab(tab);
    if ((tab === "insights" || tab === "transcript") && onRefreshInsights) void onRefreshInsights();
  };

  const handleSubmit = async (e: FormEvent, forceDirect: boolean) => {
    e.preventDefault();
    const text = commandInput.trim();
    if (!text || sending) return;
    setSending(true);
    setCommandError(null);
    try {
      await onSendManualUtterance(text, forceDirect);
      setCommandInput("");
    } catch (err) {
      setCommandError(err instanceof Error ? err.message : "Не удалось отправить команду Плюшкину");
    } finally {
      setSending(false);
    }
  };

  const handleCatchUp = async () => {
    if (!authToken || catchUpLoading) return;
    setCatchUpLoading(true);
    setCatchUpError(null);
    try {
      setCatchUpData(await api.requestPlushkinCatchUp(authToken, meetingId));
    } catch (err) {
      setCatchUpError(err instanceof Error ? err.message : "Не удалось получить приватную сводку");
    } finally {
      setCatchUpLoading(false);
    }
  };

  const mutateActionItem = async (
    itemId: string,
    setBusy: (id: string | null) => void,
    fn: (tok: string) => Promise<{ insights: MeetingAiInsightsDTO | null }>,
    fallbackErr: string,
  ) => {
    const tok = mutationToken || authToken;
    if (!canManageInsights || !tok) return;
    setInsightsError(null);
    setBusy(itemId);
    try {
      onInsightsChange?.((await fn(tok)).insights);
    } catch (err) {
      setInsightsError(err instanceof Error ? err.message : fallbackErr);
    } finally {
      setBusy(null);
    }
  };

  const handleCopyInsights = async () => {
    const text = insights ? buildInsightsMarkdown(meetingTitle, insights) : "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedInsights(true);
      window.setTimeout(() => setCopiedInsights(false), 2000);
    } catch {
      setInsightsError("Не удалось скопировать итоги в буфер обмена");
    }
  };

  const handleExportTranscript = async (format: TranscriptExportFormat) => {
    if (!authToken || exportingFormat) return;
    setExportError(null);
    setExportingFormat(format);
    try {
      const { blob, filename } = await api.downloadMeetingTranscriptExport(
        authToken,
        meetingId,
        format,
        transcriptQuery.trim() || undefined,
      );
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement("a"), { href: url, download: filename });
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Не удалось экспортировать транскрипт");
    } finally {
      setExportingFormat(null);
    }
  };

  return (
    <aside
      data-testid="plushkin-drawer"
      className="lsm-cinema-dark flex h-full w-full max-w-full sm:w-[368px] sm:shrink-0 min-w-0 flex-col overflow-hidden border-l border-white/[0.08] bg-surface-subtle text-zinc-100"
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3 shrink-0 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.05]">
            <Bot className="h-4 w-4 text-zinc-200" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="truncate text-sm font-semibold text-white">
                {activeAgent?.displayName || "Плюшкин"}
              </span>
              <span
                data-testid="plushkin-status-badge"
                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${statusInfo.badgeClass}`}
              >
                {statusInfo.label}
              </span>
            </div>
            <p className="truncate text-[11px] text-zinc-400">
              {activeAgent
                ? activeAgent.mode === "active_voice"
                  ? "Активный ассистент встречи"
                  : "Тихий протокол встречи"
                : "Ассистент и протокол встречи"}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть панель Плюшкина"
          className="shrink-0 rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="border-b border-white/[0.08] px-4 py-2 shrink-0 min-w-0">
        <div
          role="tablist"
          aria-label="Разделы Плюшкина"
          className="flex items-center gap-1 rounded-lg bg-white/[0.04] p-0.5 min-w-0"
        >
          {(
            [
              { id: "overview", label: "Обзор", testId: "plushkin-tab-overview" },
              {
                id: "insights",
                label: "Задачи и решения",
                testId: "plushkin-tab-insights",
                badge: openActionItemsCount,
                flex: true,
              },
              {
                id: "transcript",
                label: "Транскрипт",
                testId: "plushkin-tab-transcript",
                count: segments.length,
              },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              data-testid={t.testId}
              onClick={() => handleSelectTab(t.id)}
              className={`rounded-md px-2.5 py-1.5 text-[11px] font-medium transition cursor-pointer inline-flex items-center justify-center gap-1 ${"flex" in t ? "flex-1 min-w-0 px-2" : "shrink-0"} ${activeTab === t.id ? "bg-white/[0.12] text-white" : "text-zinc-400 hover:text-zinc-200"}`}
            >
              <span className={"flex" in t ? "truncate" : ""}>{t.label}</span>
              {"badge" in t && t.badge > 0 && (
                <span className="shrink-0 rounded bg-white/15 px-1.5 py-0.2 text-[10px] font-semibold text-white tabular-nums">
                  {t.badge}
                </span>
              )}
              {"count" in t && t.count > 0 && (
                <span className="text-[10px] text-zinc-400 tabular-nums">{t.count}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="lsm-scroll flex flex-1 flex-col overflow-y-auto px-4 py-3.5 space-y-4 min-w-0">
        {displayedAgentError && (
          <DrawerErrorBanner
            message={displayedAgentError}
            onDismiss={() => {
              setCommandError(null);
              onClearAgentError?.();
            }}
            testId="plushkin-agent-error"
            ariaLabel="Скрыть ошибку Плюшкина"
            icon
          />
        )}

        {activeTab === "overview" && (
          <>
            <div className="space-y-3 min-w-0">
              {canControlAgent && !activeAgent && (
                <div className="space-y-2.5 min-w-0">
                  {agents.length > 1 && (
                    <select
                      data-testid="plushkin-agent-select"
                      value={effectiveAgentId}
                      onChange={(e) => setSelectedAgentId(e.target.value)}
                      className="h-8 w-full min-w-0 rounded-lg border border-white/[0.09] bg-surface px-2.5 text-xs text-zinc-100"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id} data-slug={a.slug}>
                          {a.displayName}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      data-testid="invite-plushkin-active-btn"
                      disabled={agentBusy || !effectiveAgentId}
                      onClick={() => onInviteAgent("active_voice", effectiveAgentId)}
                      className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 transition cursor-pointer"
                    >
                      {agentBusy ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>
                        {agentBusy ? "Подключаем Плюшкина..." : "Подключить к встрече (Активный)"}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="invite-plushkin-post-btn"
                      disabled={agentBusy || !effectiveAgentId}
                      onClick={() => onInviteAgent("passive_notetaker", effectiveAgentId)}
                      className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.04] px-3 text-xs font-medium text-zinc-300 hover:bg-white/[0.08] hover:text-white disabled:opacity-50 transition cursor-pointer"
                    >
                      <Activity className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      <span>Только тихий протокол и итоги</span>
                    </button>
                    {!effectiveAgentId && (
                      <p className="text-[11px] leading-snug text-zinc-400">
                        {agentsLoaded
                          ? "Нет зарегистрированных ИИ-агентов. Проверьте, что сервис агента запущен."
                          : "Загрузка доступных ИИ-агентов..."}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {activeAgent && (
                <div className="space-y-2.5 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
                    {canControlAgent ? (
                      <div className="inline-flex rounded-lg bg-white/[0.05] p-0.5 text-[11px] min-w-0">
                        {(
                          [
                            ["active_voice", "Активный", "switch-mode-active-btn"],
                            ["passive_notetaker", "Тихий протокол", "switch-mode-post-btn"],
                          ] as const
                        ).map(([m, lbl, tid]) => (
                          <button
                            key={m}
                            type="button"
                            data-testid={tid}
                            disabled={agentBusy}
                            onClick={() => onSwitchMode(m)}
                            className={`rounded-md px-2.5 py-1 transition cursor-pointer disabled:opacity-50 ${activeAgent.mode === m ? "bg-white/[0.12] text-white font-medium" : "text-zinc-400 hover:text-zinc-200"}`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] text-zinc-400">
                        {activeAgent.mode === "active_voice"
                          ? "Активный ассистент"
                          : "Тихий протокол"}
                      </span>
                    )}
                    {canControlAgent && (
                      <button
                        type="button"
                        data-testid="disconnect-plushkin-btn"
                        disabled={agentBusy}
                        onClick={onDisconnectAgent}
                        className="shrink-0 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                      >
                        {agentBusy ? "Отключение..." : "Отключить"}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={onToggleAgentVoiceMuted}
                      title={
                        agentVoiceMuted ? "Включить голос Плюшкина" : "Выключить голос Плюшкина"
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition cursor-pointer ${agentVoiceMuted ? "border-rose-500/25 bg-rose-500/10 text-rose-300" : "border-white/[0.08] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"}`}
                    >
                      {agentVoiceMuted ? (
                        <VolumeX className="h-3.5 w-3.5" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                      <span>{agentVoiceMuted ? "Голос выкл" : "Голос вкл"}</span>
                    </button>
                    {(isAgentPlayingAudio || activeAgent.status === "speaking") && (
                      <button
                        type="button"
                        data-testid="stop-plushkin-speech-btn"
                        onClick={onStopSpeech}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 text-[11px] text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                      >
                        <Square className="h-3 w-3 fill-current" />
                        <span>Прервать речь</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="border-y border-white/[0.08] py-3 space-y-2.5 min-w-0">
                <div className="space-y-1.5 min-w-0">
                  <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 min-w-0 text-xs text-zinc-300">
                      {sttStatus.state === "listening" ? (
                        <Mic className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : (
                        <MicOff className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      )}
                      <span className="truncate">Распознавание</span>
                    </span>
                    <select
                      data-testid="client-stt-mode-select"
                      value={sttMode === "whisper_local" ? "server_vad" : sttMode}
                      onChange={(e) => onChangeSttMode(e.target.value as ClientSttMode)}
                      className="h-7 w-full min-w-0 rounded-md border border-white/[0.09] bg-surface px-2 text-[11px] text-zinc-100 focus:border-blue-500/60 focus:outline-none"
                    >
                      <option value="auto">Авто</option>
                      <option value="server_vad">Серверное</option>
                      <option value="web_speech">Браузер</option>
                      <option value="off">Выкл</option>
                    </select>
                  </div>
                  {interimCaption && (
                    <div
                      className={`rounded-lg px-2.5 py-1.5 text-[11px] break-words [overflow-wrap:anywhere] ${interimWakeDetected ? "bg-blue-500/15 text-blue-100 border border-blue-400/30" : "bg-white/[0.04] text-zinc-300"}`}
                    >
                      {interimWakeDetected && (
                        <span className="mr-1.5 font-semibold text-blue-300">[Плюшкин]</span>
                      )}
                      {interimCaption}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1.5 min-w-0 text-xs text-zinc-300">
                    <Volume2 className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    <span className="truncate">Голос</span>
                  </span>
                  {canChangeVoice && onChangeVoice ? (
                    <select
                      data-testid="plushkin-drawer-voice-select"
                      aria-label="Выбор голоса Плюшкина"
                      disabled={voiceChanging}
                      value={activeVoicePreset?.id ?? ""}
                      onChange={(e) => {
                        const p = findTtsVoicePreset(e.target.value);
                        if (p) void onChangeVoice(p.engine, p.id);
                      }}
                      className="h-7 w-full min-w-0 rounded-md border border-white/[0.09] bg-surface px-2 text-[11px] text-zinc-100 disabled:opacity-50 focus:border-blue-500/60 focus:outline-none"
                    >
                      {!activeVoicePreset && ttsVoice && <option value="">{ttsVoice}</option>}
                      {VOICE_GROUPS.map((g) => (
                        <optgroup key={g.label} label={g.label}>
                          {TTS_VOICE_CATALOG.filter((v) => g.filter(v.engine)).map((v) => (
                            <option key={v.id} value={v.id}>
                              {formatHumanVoiceName(v.shortLabel)}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  ) : (
                    <span
                      data-testid="plushkin-drawer-voice-badge"
                      className="truncate text-right text-xs text-zinc-300"
                    >
                      {formatHumanVoiceName(activeVoicePreset?.shortLabel)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {toolProgress && (
              <div
                data-testid="plushkin-tool-progress"
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs min-w-0 ${toolProgress.status === "error" ? "border-rose-400/30 bg-rose-500/10 text-rose-200" : toolProgress.status === "done" ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-200" : "border-white/[0.1] bg-white/[0.05] text-zinc-200"}`}
              >
                {toolProgress.status === "running" ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
                ) : toolProgress.status === "done" ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                )}
                <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase">
                  {toolProgress.provider}
                </span>
                <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                  {toolProgress.label}
                </span>
              </div>
            )}

            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <button
                  type="button"
                  data-testid="plushkin-catchup-btn"
                  disabled={!canManageInsights || catchUpLoading || !authToken}
                  title={!canManageInsights ? "Доступно только сотрудникам" : undefined}
                  onClick={() => void handleCatchUp()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 text-xs font-medium text-zinc-100 hover:bg-white/[0.1] disabled:opacity-50 transition cursor-pointer min-w-0"
                >
                  {catchUpLoading ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  ) : (
                    <History className="h-3.5 w-3.5 shrink-0 text-zinc-300" />
                  )}
                  <span className="truncate">
                    {catchUpLoading ? "Готовлю сводку..." : "Что я пропустил?"}
                  </span>
                </button>
                <span className="inline-flex items-center gap-1 shrink-0 text-[11px] text-zinc-500">
                  <Lock className="h-3 w-3" />
                  Только для вас
                </span>
              </div>
              {catchUpError && (
                <DrawerErrorBanner
                  message={catchUpError}
                  onDismiss={() => setCatchUpError(null)}
                  ariaLabel="Скрыть ошибку сводки"
                />
              )}
              {catchUpData && (
                <div
                  data-testid="plushkin-catchup-card"
                  className="rounded-xl border border-indigo-400/30 bg-indigo-500/[0.1] p-3 space-y-2 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-200 min-w-0">
                      <Lock className="h-3 w-3 shrink-0" />
                      <span className="truncate">Приватная сводка (только вам)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setCatchUpData(null)}
                      className="shrink-0 rounded p-0.5 text-zinc-400 hover:text-white cursor-pointer"
                      aria-label="Закрыть приватную сводку"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs leading-relaxed text-zinc-100">
                    {catchUpData.summary}
                  </p>
                  {(
                    [
                      {
                        id: "catchup-key-points",
                        title: "Ключевые тезисы",
                        tone: "text-indigo-200/80",
                        items: catchUpData.keyPoints ?? [],
                      },
                      {
                        id: "catchup-decisions",
                        title: "Решения",
                        tone: "text-emerald-300/90",
                        items: catchUpData.decisions ?? [],
                      },
                      {
                        id: "catchup-actions",
                        title: `Задачи (${catchUpData.actionItems?.length ?? 0})`,
                        tone: "text-violet-200/90",
                        items: (catchUpData.actionItems ?? []).map((it) => it.text),
                      },
                    ] as const
                  ).map(
                    (sec) =>
                      sec.items.length > 0 && (
                        <div key={sec.id} className="space-y-1 pt-1 border-t border-white/10">
                          <div
                            className={`text-[10px] font-semibold uppercase tracking-wider ${sec.tone}`}
                          >
                            {sec.title}
                          </div>
                          <ul className="space-y-0.5 text-[11px] text-zinc-200 list-disc pl-4">
                            {withUniqueTextKeys(sec.items, sec.id).map((entry) => (
                              <li key={entry.key} className="break-words [overflow-wrap:anywhere]">
                                {entry.text}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ),
                  )}
                </div>
              )}
            </div>

            {latestHeartbeat && (
              <div
                data-testid="plushkin-heartbeat-card"
                className="rounded-xl border border-violet-400/25 bg-violet-500/[0.08] p-3 min-w-0"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-violet-200 min-w-0">
                    <Activity className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">Текущая сводка</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-zinc-200">
                    {latestHeartbeat.decision === "silent"
                      ? "Молчу"
                      : latestHeartbeat.decision === "speak"
                        ? "Ответил голосом"
                        : "Выполнил действие"}{" "}
                    · {Math.round(latestHeartbeat.confidence * 100)}%
                  </span>
                </div>
                <p
                  className={`mt-1.5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs leading-relaxed text-zinc-200 ${isHeartbeatLong && !heartbeatExpanded ? "line-clamp-4" : ""}`}
                >
                  {latestHeartbeat.summary}
                </p>
                {isHeartbeatLong && (
                  <button
                    type="button"
                    onClick={() => setHeartbeatExpanded((p) => !p)}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-violet-300 hover:text-violet-200 cursor-pointer"
                  >
                    {heartbeatExpanded ? (
                      <>
                        <ChevronUp className="h-3 w-3" />
                        Свернуть
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-3 w-3" />
                        Показать полностью
                      </>
                    )}
                  </button>
                )}
                {latestHeartbeat.reason && (
                  <p className="mt-1 break-words text-[10px] text-zinc-400">
                    {latestHeartbeat.reason}
                  </p>
                )}
              </div>
            )}

            {toolLogs.length > 0 && (
              <div data-testid="plushkin-tools-feed" className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  <Wrench className="h-3 w-3 shrink-0" />
                  <span className="truncate">Действия (Jira / Confluence / Comms / Room)</span>
                </div>
                {toolLogs.slice(0, 6).map((log) => (
                  <div
                    key={log.id}
                    className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2 text-xs min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span
                        className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium uppercase ${PROVIDER_BADGE[log.provider]}`}
                      >
                        {log.provider}
                      </span>
                      <span
                        className={`truncate text-[10px] font-mono ${log.status === "ok" ? "text-emerald-300" : "text-rose-300"}`}
                      >
                        {log.toolName}
                      </span>
                    </div>
                    <p className="mt-1 break-words [overflow-wrap:anywhere] text-zinc-200">
                      {log.summary}
                    </p>
                    {isSafeHttpUrl(log.url) && (
                      <a
                        href={log.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-flex items-center gap-1 text-[11px] text-sky-300 hover:underline"
                      >
                        Открыть ссылку
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-1 flex-col space-y-2 min-w-0">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <span className="truncate">Транскрипт ({segments.length})</span>
                {segments.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => handleSelectTab("transcript")}
                    className="shrink-0 text-[10px] font-medium normal-case text-blue-400 hover:text-blue-300 cursor-pointer"
                  >
                    Весь и экспорт →
                  </button>
                ) : (
                  <span className="shrink-0 text-[10px] font-normal normal-case text-zinc-500">
                    Скажите «Плюшкин, ...»
                  </span>
                )}
              </div>
              {segments.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-lg bg-white/[0.02] px-5 py-10 text-center text-xs leading-relaxed text-zinc-500">
                  Реплики участников появятся здесь автоматически, как только начнётся обсуждение
                  или вы отправите команду ниже.
                </div>
              ) : (
                <div data-testid="plushkin-transcript-list" className="space-y-1.5 min-w-0">
                  {segments.slice(-15).map((seg) => (
                    <TranscriptSegmentRow key={seg.id} seg={seg} />
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === "insights" && (
          <div className="space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200 min-w-0">
                <ListChecks className="h-4 w-4 shrink-0 text-violet-300" />
                <span className="truncate">Итоги и задачи</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {onRefreshInsights && (
                  <button
                    type="button"
                    disabled={refreshingInsights}
                    onClick={async () => {
                      setRefreshingInsights(true);
                      try {
                        await onRefreshInsights();
                      } finally {
                        setRefreshingInsights(false);
                      }
                    }}
                    title="Обновить инсайты"
                    aria-label="Обновить инсайты"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${refreshingInsights ? "animate-spin" : ""}`}
                    />
                  </button>
                )}
                <button
                  type="button"
                  data-testid="plushkin-copy-insights-btn"
                  disabled={!hasAnyInsights}
                  onClick={() => void handleCopyInsights()}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-violet-400/35 bg-violet-500/20 px-2.5 text-[11px] font-medium text-violet-100 hover:bg-violet-500/30 disabled:opacity-40 cursor-pointer"
                >
                  {copiedInsights ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-300" />
                      <span>Скопировано</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Копировать итоги</span>
                    </>
                  )}
                </button>
              </div>
            </div>
            {insightsError && (
              <DrawerErrorBanner message={insightsError} onDismiss={() => setInsightsError(null)} />
            )}
            {!hasAnyInsights ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-lg bg-white/[0.02] px-5 py-10 text-center space-y-2 text-xs text-zinc-400">
                <Sparkles className="h-5 w-5 mx-auto text-zinc-400" />
                <p className="leading-relaxed">
                  Здесь появятся принятые решения, список задач и открытые вопросы после анализа
                  встречи.
                </p>
              </div>
            ) : (
              <>
                {insights?.summary?.trim() && (
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-1 min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      Текущее резюме
                    </div>
                    <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs leading-relaxed text-zinc-200">
                      {insights.summary}
                    </p>
                  </div>
                )}
                {decisions.length > 0 && (
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300/90">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Решения ({decisions.length})</span>
                    </div>
                    <div className="space-y-1.5">
                      {withUniqueTextKeys(decisions, "decision").map((entry) => (
                        <div
                          key={entry.key}
                          className="flex items-start gap-2 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.06] px-3 py-2 text-xs text-zinc-100 min-w-0"
                        >
                          <Check className="h-3.5 w-3.5 mt-0.5 shrink-0 text-emerald-400" />
                          <span className="break-words [overflow-wrap:anywhere] leading-snug">
                            {entry.text}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-violet-300/90">
                    <CheckSquare className="h-3.5 w-3.5 shrink-0" />
                    <span>Задачи ({actionItems.length})</span>
                  </div>
                  {actionItems.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-white/10 p-3 text-center text-xs text-zinc-400">
                      Поручения и задачи пока не выделены.
                    </div>
                  ) : (
                    <div className="space-y-2 min-w-0">
                      {actionItems.map((item) => {
                        const isDone = item.status === "done";
                        const isToggling = togglingItemId === item.id;
                        const isCreatingJira = creatingJiraItemId === item.id;
                        return (
                          <div
                            key={item.id}
                            data-testid={`plushkin-action-item-${item.id}`}
                            className={`rounded-xl border p-2.5 space-y-2 min-w-0 transition ${isDone ? "border-white/[0.06] bg-white/[0.02] opacity-80" : "border-white/12 bg-white/[0.04]"}`}
                          >
                            <div className="flex items-start gap-2 min-w-0">
                              <button
                                type="button"
                                data-testid={`plushkin-action-toggle-${item.id}`}
                                disabled={!canManageInsights || isToggling}
                                onClick={() =>
                                  !togglingItemId &&
                                  void mutateActionItem(
                                    item.id,
                                    setTogglingItemId,
                                    (t) =>
                                      api.toggleMeetingActionItem(
                                        t,
                                        meetingId,
                                        item.id,
                                        isDone ? "open" : "done",
                                      ),
                                    "Не удалось обновить статус задачи",
                                  )
                                }
                                title={
                                  canManageInsights
                                    ? isDone
                                      ? "Вернуть в работу"
                                      : "Отметить выполненной"
                                    : "Доступно только сотрудникам"
                                }
                                aria-label={isDone ? "Отметить открытой" : "Отметить выполненной"}
                                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition cursor-pointer disabled:opacity-50 ${isDone ? "border-emerald-400 bg-emerald-500/30 text-emerald-200" : "border-white/30 bg-black/30 text-transparent hover:border-violet-400"}`}
                              >
                                {isToggling ? (
                                  <Loader2 className="h-3 w-3 animate-spin text-violet-300" />
                                ) : (
                                  <Check className="h-3 w-3" />
                                )}
                              </button>
                              <p
                                className={`flex-1 min-w-0 text-xs leading-snug break-words [overflow-wrap:anywhere] ${isDone ? "line-through text-zinc-400" : "text-zinc-100"}`}
                              >
                                {item.text}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-1.5 pl-6 min-w-0">
                              <div className="flex flex-wrap items-center gap-1 min-w-0">
                                {item.assigneeName && (
                                  <span className="max-w-full truncate rounded-md bg-white/[0.07] px-1.5 py-0.5 text-[10px] text-zinc-300">
                                    @{item.assigneeName}
                                  </span>
                                )}
                                {item.dueDate && (
                                  <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-200">
                                    {item.dueDate}
                                  </span>
                                )}
                              </div>
                              {item.jiraKey ? (
                                isSafeHttpUrl(item.jiraUrl) ? (
                                  <a
                                    data-testid={`plushkin-action-jira-badge-${item.id}`}
                                    href={item.jiraUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-blue-400/35 bg-blue-500/20 px-2 py-0.5 text-[10px] font-semibold text-blue-200 hover:bg-blue-500/30"
                                  >
                                    <span>{item.jiraKey}</span>
                                    <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                ) : (
                                  <span
                                    data-testid={`plushkin-action-jira-badge-${item.id}`}
                                    className="inline-flex shrink-0 items-center rounded-md border border-blue-400/35 bg-blue-500/20 px-2 py-0.5 text-[10px] font-semibold text-blue-200"
                                  >
                                    {item.jiraKey}
                                  </span>
                                )
                              ) : (
                                canManageInsights && (
                                  <button
                                    type="button"
                                    data-testid={`plushkin-action-jira-btn-${item.id}`}
                                    disabled={isCreatingJira || Boolean(creatingJiraItemId)}
                                    onClick={() =>
                                      !creatingJiraItemId &&
                                      void mutateActionItem(
                                        item.id,
                                        setCreatingJiraItemId,
                                        (t) => api.createJiraFromActionItem(t, meetingId, item.id),
                                        "Не удалось создать задачу в Jira",
                                      )
                                    }
                                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-blue-400/35 bg-blue-500/15 px-2 text-[10px] font-medium text-blue-100 hover:bg-blue-500/25 disabled:opacity-50 transition cursor-pointer"
                                  >
                                    {isCreatingJira ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <ExternalLink className="h-3 w-3" />
                                    )}
                                    <span>{isCreatingJira ? "Создаю..." : "В Jira"}</span>
                                  </button>
                                )
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                {openQuestions.length > 0 && (
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300/90">
                      <HelpCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>Открытые вопросы ({openQuestions.length})</span>
                    </div>
                    <div className="space-y-1.5">
                      {withUniqueTextKeys(openQuestions, "question").map((entry) => (
                        <div
                          key={entry.key}
                          className="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-500/[0.06] px-3 py-2 text-xs text-zinc-100 min-w-0"
                        >
                          <HelpCircle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-300" />
                          <span className="break-words [overflow-wrap:anywhere] leading-snug">
                            {entry.text}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === "transcript" && (
          <div className="space-y-3 min-w-0">
            {effectiveTalkTime.length > 0 && (
              <div
                data-testid="plushkin-talk-time"
                className="rounded-xl border border-white/10 bg-black/25 p-3 space-y-2.5 min-w-0"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <BarChart3 className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                    <span className="truncate">Время речи спикеров</span>
                  </span>
                  <span className="shrink-0 text-[10px] font-normal normal-case text-zinc-500">
                    {effectiveTalkTime.length} уч.
                  </span>
                </div>
                <div className="space-y-2 min-w-0">
                  {effectiveTalkTime.map((sp, idx) => (
                    <div key={sp.speakerIdentity} className="space-y-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 text-[11px] min-w-0">
                        <span className="truncate font-medium text-zinc-200">{sp.speakerName}</span>
                        <span className="shrink-0 tabular-nums text-[10px] text-zinc-400">
                          {formatDurationShort(sp.estimatedSeconds)} · {sp.sharePct}% (
                          {sp.utteranceCount})
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className={`h-full rounded-full transition-all ${TALK_BAR_COLORS[idx % TALK_BAR_COLORS.length]}`}
                          style={{ width: `${Math.max(4, Math.min(100, sp.sharePct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2 min-w-0">
              <div className="relative flex items-center min-w-0">
                <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-400" />
                <input
                  type="text"
                  data-testid="plushkin-transcript-search"
                  value={transcriptQuery}
                  onChange={(e) => setTranscriptQuery(e.target.value)}
                  placeholder="Поиск по спикеру или фразе..."
                  className="h-8 w-full min-w-0 rounded-xl border border-white/10 bg-surface-elevated/70 pl-8 pr-7 text-xs text-slate-100 placeholder:text-slate-400 focus:border-violet-400/50 focus:outline-none"
                />
                {transcriptQuery && (
                  <button
                    type="button"
                    onClick={() => setTranscriptQuery("")}
                    aria-label="Очистить поиск"
                    className="absolute right-2 rounded p-0.5 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                  <FileText className="h-3.5 w-3.5 shrink-0" />
                  <span>Экспорт:</span>
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {(["md", "txt", "srt"] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      data-testid={`plushkin-export-${fmt}`}
                      disabled={!canManageInsights || Boolean(exportingFormat) || !authToken}
                      title={!canManageInsights ? "Доступно только сотрудникам" : undefined}
                      onClick={() => void handleExportTranscript(fmt)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/12 bg-white/[0.05] px-2.5 text-[11px] font-mono text-zinc-200 hover:bg-white/10 disabled:opacity-45 transition cursor-pointer"
                    >
                      {exportingFormat === fmt ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Download className="h-3 w-3" />
                      )}
                      <span>.{fmt}</span>
                    </button>
                  ))}
                </div>
              </div>
              {exportError && (
                <div className="rounded-lg border border-rose-400/30 bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-200 break-words [overflow-wrap:anywhere]">
                  {exportError}
                </div>
              )}
            </div>

            {filteredSegments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/10 p-4 text-center text-xs text-zinc-400">
                {segments.length === 0
                  ? "Реплики участников появятся здесь автоматически при распознавании речи или отправке команды ниже."
                  : "По вашему запросу реплик не найдено."}
              </div>
            ) : (
              <div data-testid="plushkin-transcript-list" className="space-y-1.5 min-w-0">
                {filteredSegments.slice(-200).map((seg) => (
                  <TranscriptSegmentRow key={seg.id} seg={seg} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e, true)}
        className="border-t border-white/[0.08] p-3 bg-surface-subtle shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <input
            type="text"
            data-testid="plushkin-command-input"
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            placeholder="Спросите Плюшкина или дайте команду..."
            className="h-9 flex-1 min-w-0 rounded-lg border border-white/[0.09] bg-surface px-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-blue-500/60 focus:outline-none"
          />
          <button
            type="submit"
            data-testid="plushkin-command-send"
            disabled={sending || !commandInput.trim()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer transition"
            title="Отправить Плюшкину"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </aside>
  );
}
