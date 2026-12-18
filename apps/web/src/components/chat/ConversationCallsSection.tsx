import {
  type ConversationCallHistoryItemDTO,
  formatCallDurationShort,
  formatMeetingRelativeDay,
  formatMeetingTimeHM,
  getLocalTimezone,
} from "@lsm/shared/client";
import {
  ArrowUpRight,
  FileText,
  Film,
  Loader2,
  MessageSquare,
  PenTool,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  Video,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";

export type CallArtifactTargetTab = "recordings" | "transcripts" | "whiteboards" | "chat";

function getCallMeta(item: ConversationCallHistoryItemDTO) {
  if (item.outcome === "missed") {
    return {
      label: item.direction === "incoming" ? "Пропущенный звонок" : "Нет ответа",
      toneCls: "text-rose-700 dark:text-rose-400 bg-rose-500/10 border-rose-500/25",
      icon: <PhoneMissed className="h-3.5 w-3.5" />,
    };
  }
  if (item.outcome === "declined") {
    return {
      label: "Звонок отклонён",
      toneCls: "text-rose-700 dark:text-rose-400 bg-rose-500/10 border-rose-500/25",
      icon: <PhoneOff className="h-3.5 w-3.5" />,
    };
  }
  if (item.outcome === "cancelled") {
    return {
      label: "Отменённый звонок",
      toneCls: "text-fg-muted bg-tint border-line",
      icon: <PhoneOff className="h-3.5 w-3.5" />,
    };
  }
  if (item.outcome === "active" || item.outcome === "ringing") {
    return {
      label: item.outcome === "ringing" ? "Вызов..." : "Идёт звонок",
      toneCls: "text-emerald-700 dark:text-emerald-400 bg-emerald-500/15 border-emerald-500/30",
      icon: item.withVideo ? <Video className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" />,
    };
  }
  if (item.callKind === "meeting") {
    return {
      label: item.title,
      toneCls: "text-sky-700 dark:text-sky-400 bg-sky-500/10 border-sky-500/25",
      icon: <Video className="h-3.5 w-3.5" />,
    };
  }
  return item.direction === "outgoing"
    ? {
        label: "Исходящий звонок",
        toneCls: "text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25",
        icon: <PhoneOutgoing className="h-3.5 w-3.5" />,
      }
    : {
        label: "Входящий звонок",
        toneCls: "text-sky-700 dark:text-sky-400 bg-sky-500/10 border-sky-500/25",
        icon: <PhoneIncoming className="h-3.5 w-3.5" />,
      };
}

function getDefaultArtifactTab(item: ConversationCallHistoryItemDTO): CallArtifactTargetTab {
  if (item.artifactSummary.recordingCount > 0) return "recordings";
  if (item.artifactSummary.hasTranscript) return "transcripts";
  if (item.artifactSummary.whiteboardCount > 0) return "whiteboards";
  return "chat";
}

export function ConversationCallsSection({
  conversationId,
  conversationType,
  token,
  onOpenCallArtifacts,
  onStartCall,
}: {
  conversationId: string;
  conversationType?: "dm" | "group" | "channel" | "meeting";
  token: string;
  onOpenCallArtifacts?: (callId: string, tab: CallArtifactTargetTab) => void;
  onStartCall?: () => void;
}) {
  const [calls, setCalls] = useState<ConversationCallHistoryItemDTO[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const timezone = useMemo(() => getLocalTimezone(), []);

  const loadCalls = useCallback(
    async (before?: string) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const seq = ++reqSeqRef.current;

      if (before) {
        setLoadingMore(true);
        setLoadMoreError(null);
      } else {
        setLoading(true);
        setError(null);
        setLoadMoreError(null);
      }
      try {
        const res = await api.listConversationCalls(token, conversationId, {
          limit: 30,
          before,
          signal: ctrl.signal,
        });
        if (reqSeqRef.current !== seq) return;
        setCalls((prev) => {
          if (!before) return res.calls;
          const seen = new Set(prev.map((c) => c.id));
          return [...prev, ...res.calls.filter((c) => !seen.has(c.id))];
        });
        setHasMore(res.hasMore);
      } catch (err) {
        if (reqSeqRef.current !== seq || ctrl.signal.aborted) return;
        const msg = err instanceof Error ? err.message : "Не удалось загрузить историю звонков";
        if (before) setLoadMoreError(msg);
        else setError(msg);
      } finally {
        if (reqSeqRef.current === seq) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [conversationId, token],
  );

  useEffect(() => {
    setCalls([]);
    setHasMore(false);
    setError(null);
    setLoadMoreError(null);
    void loadCalls();
    return () => {
      reqSeqRef.current += 1;
      abortRef.current?.abort();
    };
  }, [loadCalls]);

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center gap-2 text-xs text-fg-muted">
        <Loader2 className="h-4 w-4 animate-spin text-accent" />
        <span>Загрузка истории звонков…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
        {error}
      </div>
    );
  }

  const isGroup = conversationType === "group";

  if (calls.length === 0) {
    return (
      <div className="py-10 text-center space-y-3">
        <Phone className="mx-auto h-6 w-6 text-fg-dim" />
        <div className="space-y-1">
          <div className="text-xs font-medium text-fg-secondary">Звонков пока не было</div>
          <p className="text-[11px] text-fg-dim px-4">
            {isGroup
              ? "Здесь будет храниться история звонков этой группы. Если на звонке появится запись, итоги или доска — он также появится в истории встреч."
              : "Здесь будет храниться история 1-на-1 звонков. Если на звонке появится запись, итоги или доска — он также появится в истории встреч."}
          </p>
        </div>
        {onStartCall && (
          <button
            type="button"
            onClick={onStartCall}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent-fill px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover transition cursor-pointer"
          >
            <Phone className="h-3.5 w-3.5" />
            Позвонить
          </button>
        )}
      </div>
    );
  }

  const nowMs = Date.now();
  return (
    <div data-testid="conversation-calls-list" className="space-y-2">
      {calls.map((item) => {
        const meta = getCallMeta(item);
        const displayAt = item.scheduledAt ?? item.createdAt;
        const day = formatMeetingRelativeDay(displayAt, nowMs, timezone);
        const hm = formatMeetingTimeHM(displayAt, timezone);
        const dur = formatCallDurationShort(item.durationSec);
        const art = item.artifactSummary;
        const subtitleParts = [
          `${day}, ${hm}`,
          dur || null,
          isGroup && item.callerName ? item.callerName : null,
        ].filter(Boolean);
        return (
          <div
            key={item.id}
            data-testid={`conversation-call-item-${item.id}`}
            className="rounded-xl border border-line bg-canvas p-2.5 space-y-2 transition-colors hover:border-line-strong"
          >
            <div className="flex items-start gap-2.5">
              <div
                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${meta.toneCls}`}
              >
                {meta.icon}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-fg">{meta.label}</div>
                <div className="mt-0.5 truncate text-[11px] text-fg-muted tabular-nums">
                  {subtitleParts.join(" · ")}
                </div>
              </div>
              {art.hasArtifacts && onOpenCallArtifacts && (
                <button
                  type="button"
                  data-testid={`open-call-artifacts-${item.id}`}
                  onClick={() => onOpenCallArtifacts(item.id, getDefaultArtifactTab(item))}
                  title="Открыть артефакты во встречах"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-line bg-tint px-2 py-1 text-[11px] font-medium text-accent-hover dark:text-sky-300 hover:bg-accent-soft transition"
                >
                  <span>Артефакты</span>
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              )}
            </div>

            {art.hasArtifacts && (
              <div className="flex flex-wrap items-center gap-1 pl-9">
                {art.recordingCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenCallArtifacts?.(item.id, "recordings")}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition"
                  >
                    <Film className="h-2.5 w-2.5" />
                    <span>{art.recordingCount > 1 ? `${art.recordingCount} зап.` : "Запись"}</span>
                  </button>
                )}
                {art.hasTranscript && (
                  <button
                    type="button"
                    onClick={() => onOpenCallArtifacts?.(item.id, "transcripts")}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300 hover:bg-violet-500/20 transition"
                  >
                    <FileText className="h-2.5 w-2.5" />
                    <span>Итоги</span>
                  </button>
                )}
                {art.whiteboardCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenCallArtifacts?.(item.id, "whiteboards")}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition"
                  >
                    <PenTool className="h-2.5 w-2.5" />
                    <span>
                      {art.whiteboardCount > 1 ? `${art.whiteboardCount} доски` : "Доска"}
                    </span>
                  </button>
                )}
                {art.chatMessageCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenCallArtifacts?.(item.id, "chat")}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-line bg-tint px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary hover:bg-surface-hover transition"
                  >
                    <MessageSquare className="h-2.5 w-2.5" />
                    <span>Чат ({art.chatMessageCount})</span>
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {loadMoreError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
          {loadMoreError}
        </div>
      )}
      {hasMore && (
        <div className="pt-1 flex justify-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => {
              const last = calls[calls.length - 1];
              if (last) void loadCalls(`${last.createdAt}|${last.id}`);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1 text-xs font-medium text-accent hover:bg-surface-hover disabled:opacity-50"
          >
            {loadingMore && <Loader2 className="h-3 w-3 animate-spin" />}
            Загрузить ещё
          </button>
        </div>
      )}
    </div>
  );
}
