import {
  ACCESS_POLICY_LABELS_RU,
  type MeetingSummary,
  type MeetingTranscriptArtifactsDTO,
  type TranscriptExportFormat,
} from "@lsm/shared/client";
import { Check, Copy, Download, Loader2, Lock, Search, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { api } from "../../api";

const formatDuration = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

const formatDateTimeRu = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export function MeetingTranscriptsTab({
  token,
  meeting,
  transcriptArtifacts,
  transcriptsError,
  firstCompletedRecId,
  transcribingRecId,
  transcribeNotice,
  onTranscribeRecording,
}: {
  token: string;
  meeting: MeetingSummary;
  transcriptArtifacts: MeetingTranscriptArtifactsDTO;
  transcriptsError: string | null;
  firstCompletedRecId: string | null;
  transcribingRecId: string | null;
  transcribeNotice: { tone: "ok" | "err"; text: string } | null;
  onTranscribeRecording: (recordingId: string) => void;
}) {
  const { transcripts, insights, segments, talkTime } = transcriptArtifacts;
  const [exportingFmt, setExportingFmt] = useState<TranscriptExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  const hasInsights = Boolean(
    insights &&
      (insights.summary ||
        insights.decisions.length > 0 ||
        insights.actionItems.length > 0 ||
        insights.openQuestions.length > 0),
  );
  const hasAnyContent = hasInsights || transcripts.length > 0 || segments.length > 0;
  const canExport =
    meeting.canAccessTranscript && !transcriptsError && (segments.length > 0 || hasInsights);

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return segments;
    return segments.filter(
      (s) => s.text.toLowerCase().includes(q) || s.speakerName.toLowerCase().includes(q),
    );
  }, [segments, searchQuery]);

  const handleExport = async (fmt: TranscriptExportFormat) => {
    setExportingFmt(fmt);
    setExportError(null);
    try {
      const { blob, filename } = await api.downloadMeetingTranscriptExport(
        token,
        meeting.id,
        fmt,
        searchQuery.trim() || undefined,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Не удалось экспортировать транскрипт");
    } finally {
      setExportingFmt(null);
    }
  };

  const handleCopySegments = () => {
    if (filteredSegments.length === 0) return;
    const text = filteredSegments
      .map((s) => (s.speakerIdentity === "server:whisper" ? s.text : `${s.speakerName}: ${s.text}`))
      .join("\n\n");
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedTranscript(true);
    window.setTimeout(() => setCopiedTranscript(false), 1800);
  };

  return (
    <div
      data-testid="transcripts-panel"
      className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-fg">Транскрибация и итоги ИИ: {meeting.title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <div className="flex items-center gap-1" data-testid="transcripts-export-actions">
              {(["md", "txt", "srt"] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  data-testid={`transcripts-export-${fmt}-btn`}
                  disabled={exportingFmt !== null}
                  onClick={() => void handleExport(fmt)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface-elevated px-2 py-1 text-[11px] font-medium uppercase text-fg hover:bg-surface-hover disabled:opacity-50"
                >
                  <Download className="h-3 w-3" />
                  {exportingFmt === fmt ? "…" : fmt}
                </button>
              ))}
            </div>
          )}
          <span className="text-xs text-fg-muted">
            Доступ: {ACCESS_POLICY_LABELS_RU[meeting.transcriptAccess]}
          </span>
        </div>
      </div>

      {exportError && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
          {exportError}
        </div>
      )}

      {!meeting.canAccessTranscript || transcriptsError ? (
        <div
          data-testid="transcripts-access-denied"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-center space-y-2"
        >
          <Lock className="mx-auto h-6 w-6 text-amber-600 dark:text-amber-400" />
          <div className="text-sm font-medium text-amber-800 dark:text-amber-200">
            Доступ к транскрибации ограничен
          </div>
          <p className="text-xs text-fg-secondary">
            {transcriptsError ||
              "Организатор ограничил просмотр транскрибации и итогов этой встречи."}
          </p>
        </div>
      ) : !hasAnyContent ? (
        <div className="rounded-xl border border-line bg-surface/70 p-6 text-center text-sm text-fg-muted space-y-3">
          <p>
            Транскрибаций и нейро-саммари пока нет. Для новых записей (аудио и видео) Плюшкин
            формирует расшифровку и итоги автоматически после завершения записи.
          </p>
          {firstCompletedRecId && meeting.canAccessRecordings && (
            <button
              type="button"
              data-testid="transcripts-run-postprocess-btn"
              disabled={transcribingRecId === firstCompletedRecId}
              onClick={() => onTranscribeRecording(firstCompletedRecId)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-700 dark:text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
            >
              {transcribingRecId === firstCompletedRecId ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Транскрибировать запись и сделать саммари
            </button>
          )}
          {transcribeNotice && (
            <p
              className={`text-xs ${transcribeNotice.tone === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}
            >
              {transcribeNotice.text}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {hasInsights && insights && (
            <div
              data-testid="transcripts-insights-card"
              className="rounded-xl border border-violet-500/25 bg-surface p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-violet-700 dark:text-violet-300">
                  <Sparkles className="h-4 w-4" />
                  Итоги встречи (ИИ)
                </span>
                <span className="text-fg-muted tabular-nums">
                  {formatDateTimeRu(insights.updatedAt)}
                </span>
              </div>
              {insights.summary && (
                <p className="text-xs leading-relaxed text-fg whitespace-pre-wrap">
                  {insights.summary}
                </p>
              )}
              {insights.decisions.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
                    Принятые решения
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-fg">
                    {insights.decisions.map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                </div>
              )}
              {insights.actionItems.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
                    Задачи
                  </div>
                  <ul className="space-y-1 text-xs text-fg">
                    {insights.actionItems.map((item) => (
                      <li key={item.id} className="flex items-start gap-2">
                        <span className="text-violet-600 dark:text-violet-300">•</span>
                        <span>
                          {item.text}
                          {item.assigneeName ? ` — ${item.assigneeName}` : ""}
                          {item.dueDate ? ` (до ${item.dueDate})` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {insights.openQuestions.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
                    Открытые вопросы
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-fg">
                    {insights.openQuestions.map((q) => (
                      <li key={q}>{q}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {!hasInsights &&
            transcripts.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-violet-500/25 bg-surface p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-violet-700 dark:text-violet-300">
                    {item.senderName}
                  </span>
                  <span className="text-fg-muted tabular-nums">
                    {formatDateTimeRu(item.createdAt)}
                  </span>
                </div>
                <div className="text-xs leading-relaxed text-fg whitespace-pre-wrap">
                  {item.content}
                </div>
              </div>
            ))}

          {talkTime.length > 0 && (
            <div className="rounded-xl border border-line bg-surface p-4 space-y-2">
              <div className="text-xs font-semibold text-fg">Время речи участников</div>
              <div className="space-y-1.5">
                {talkTime.map((st) => (
                  <div
                    key={st.speakerIdentity}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="truncate text-fg">{st.speakerName}</span>
                    <span className="shrink-0 tabular-nums text-fg-muted">
                      {formatDuration(st.estimatedSeconds)} ({st.sharePct}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {segments.length > 0 ? (
            <div
              data-testid="transcripts-segments-card"
              className="rounded-xl border border-line bg-surface p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-fg">
                  Стенограмма ({filteredSegments.length}
                  {searchQuery.trim() ? ` из ${segments.length}` : ""})
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="relative inline-flex items-center">
                    <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fg-muted" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Поиск по тексту…"
                      data-testid="transcripts-search-input"
                      className="h-7 w-44 rounded-lg border border-line bg-canvas pl-7 pr-2 text-xs text-fg placeholder:text-fg-muted focus:border-accent focus:outline-none"
                    />
                  </label>
                  <button
                    type="button"
                    data-testid="transcripts-copy-btn"
                    onClick={handleCopySegments}
                    disabled={filteredSegments.length === 0}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface-elevated px-2.5 text-xs font-medium text-fg hover:bg-surface-hover disabled:opacity-50"
                  >
                    {copiedTranscript ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                        Скопировано
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Копировать
                      </>
                    )}
                  </button>
                </div>
              </div>
              {filteredSegments.length === 0 ? (
                <p className="text-xs text-fg-muted">По запросу совпадений не найдено.</p>
              ) : (
                <div className="space-y-3">
                  {filteredSegments.map((seg) => (
                    <div
                      key={seg.id}
                      className="border-t border-line/60 pt-2.5 first:border-t-0 first:pt-0 text-xs leading-relaxed"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sky-700 dark:text-sky-300">
                          {seg.speakerName}
                        </span>
                        <span className="text-[11px] tabular-nums text-fg-muted">
                          {formatDateTimeRu(seg.startedAt)}
                        </span>
                      </div>
                      <p className="mt-1 select-text text-fg whitespace-pre-wrap">{seg.text}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            firstCompletedRecId &&
            meeting.canAccessRecordings && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface/70 px-4 py-3 text-xs text-fg-muted">
                <span>Полная стенограмма записи ещё не сформирована.</span>
                <button
                  type="button"
                  data-testid="transcripts-run-postprocess-btn"
                  disabled={transcribingRecId === firstCompletedRecId}
                  onClick={() => onTranscribeRecording(firstCompletedRecId)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-700 dark:text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
                >
                  {transcribingRecId === firstCompletedRecId ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Транскрибировать запись
                </button>
              </div>
            )
          )}
          {transcribeNotice && (
            <p
              className={`text-xs ${transcribeNotice.tone === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}
            >
              {transcribeNotice.text}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
