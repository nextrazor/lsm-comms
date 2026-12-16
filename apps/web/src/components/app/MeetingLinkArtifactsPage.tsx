import {
  ACCESS_POLICY_LABELS_RU,
  type MeetingLinkArtifactsDTO,
  type PublicUser,
  type TranscriptExportFormat,
} from "@lsm/shared/client";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Copy,
  Download,
  FileText,
  Film,
  Loader2,
  Lock,
  LogIn,
  MessageSquare,
  Sparkles,
  Video,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { ChatPanel } from "../ChatPanel";

const formatDuration = (sec: number | null) =>
  sec === null || !Number.isFinite(sec) || sec < 0
    ? "—"
    : `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

const formatDateTimeRu = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export interface MeetingLinkArtifactsPageProps {
  slug: string;
  token: string | null;
  user: PublicUser | null;
  onBack: () => void;
  onSwitchEmployeeLogin?: () => void;
}

export function MeetingLinkArtifactsPage({
  slug,
  token,
  user,
  onBack,
  onSwitchEmployeeLogin,
}: MeetingLinkArtifactsPageProps) {
  const [data, setData] = useState<MeetingLinkArtifactsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"chat" | "recordings" | "transcripts">("chat");
  const [copied, setCopied] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<TranscriptExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getMeetingLinkArtifacts(slug, token);
      setData(res);
      if (!res.canAccessChat) {
        if (res.canAccessRecordings) setTab("recordings");
        else if (res.canAccessTranscript) setTab("transcripts");
      }
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : "Не удалось загрузить материалы встречи");
    } finally {
      setLoading(false);
    }
  }, [slug, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const effectiveToken = data?.accessToken ?? token ?? "";

  const handleCopyLink = () => {
    const url = `${window.location.origin}/m/${encodeURIComponent(slug)}`;
    void navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleExport = async (fmt: TranscriptExportFormat) => {
    if (!data || !effectiveToken) return;
    setExportingFmt(fmt);
    setExportError(null);
    try {
      const { blob, filename } = await api.downloadMeetingTranscriptExport(
        effectiveToken,
        data.meeting.id,
        fmt,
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

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas p-4 text-slate-300">
        <div className="inline-flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-surface px-5 py-4 text-sm">
          <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
          Загрузка материалов встречи...
        </div>
      </div>
    );
  }

  if (!data || error) {
    return (
      <div
        data-testid="meeting-link-artifacts-error"
        className="flex min-h-screen items-center justify-center bg-canvas p-4 text-slate-100"
      >
        <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-surface p-7 text-center shadow-2xl space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/15 text-amber-400">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-semibold text-white">Материалы встречи недоступны</h1>
          <p className="text-sm text-rose-300">{error || "Не удалось открыть материалы встречи"}</p>
          <div className="flex flex-col gap-2 pt-1">
            {!user && onSwitchEmployeeLogin && (
              <button
                type="button"
                data-testid="artifacts-switch-employee-login-btn"
                onClick={onSwitchEmployeeLogin}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover transition cursor-pointer"
              >
                <LogIn className="h-4 w-4" />
                Войти как сотрудник
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className="w-full rounded-xl border border-white/10 bg-surface-elevated px-4 py-2 text-sm font-medium text-slate-200 hover:bg-surface-hover transition cursor-pointer"
            >
              {user ? "Вернуться к встречам" : "На главную"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { meeting, recordings, transcripts, insights, talkTime, segments } = data;
  const transcriptCount = transcripts.length + (insights ? 1 : 0);
  const tabCls = (active: boolean) =>
    `inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition cursor-pointer ${
      active
        ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
        : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"
    }`;

  return (
    <div
      data-testid="meeting-link-artifacts-page"
      className="flex h-dvh flex-col overflow-hidden bg-canvas text-slate-100"
    >
      <header className="shrink-0 border-b border-white/[0.07] bg-surface-subtle px-4 py-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <button
              type="button"
              data-testid="meeting-link-artifacts-back-btn"
              onClick={onBack}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-surface-elevated px-2.5 text-xs font-medium text-slate-200 hover:bg-surface-hover transition cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {user ? "К встречам" : "Назад"}
            </button>
            {!user && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400">
                <Video className="h-4 w-4" />
                LSM.Comms
              </span>
            )}
            <h1 className="truncate text-sm sm:text-base font-semibold text-white">
              {meeting.title}
            </h1>
            <span
              data-testid="meeting-link-ended-badge"
              className="inline-flex items-center rounded-full border border-white/[0.12] bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-slate-300"
            >
              Встреча завершена
            </span>
            {meeting.scheduledAt && (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-200">
                <CalendarClock className="h-3 w-3" />
                {formatDateTimeRu(meeting.scheduledAt)} ({meeting.durationMinutes} мин)
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-surface-elevated px-2.5 text-xs font-medium text-slate-200 hover:bg-surface-hover transition cursor-pointer"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span className="hidden sm:inline">{copied ? "Скопировано" : "Ссылка"}</span>
            </button>
            {!user && onSwitchEmployeeLogin && (
              <button
                type="button"
                data-testid="artifacts-header-login-btn"
                onClick={onSwitchEmployeeLogin}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover transition cursor-pointer"
              >
                <LogIn className="h-3.5 w-3.5" />
                Войти как сотрудник
              </button>
            )}
          </div>
        </div>
        {meeting.description && (
          <p className="text-xs text-slate-400 line-clamp-2">{meeting.description}</p>
        )}
      </header>

      <nav className="flex shrink-0 items-center gap-1 border-b border-white/[0.07] bg-surface px-4 py-1.5">
        <button
          type="button"
          data-testid="artifacts-tab-chat"
          onClick={() => setTab("chat")}
          className={tabCls(tab === "chat")}
        >
          {data.canAccessChat ? (
            <MessageSquare className="h-3.5 w-3.5" />
          ) : (
            <Lock className="h-3.5 w-3.5 opacity-70" />
          )}
          Чат
        </button>
        <button
          type="button"
          data-testid="artifacts-tab-recordings"
          onClick={() => setTab("recordings")}
          className={tabCls(tab === "recordings")}
        >
          {data.canAccessRecordings ? (
            <Film className="h-3.5 w-3.5" />
          ) : (
            <Lock className="h-3.5 w-3.5 opacity-70" />
          )}
          <span className="tabular-nums">
            Записи ({data.canAccessRecordings ? recordings.length : "—"})
          </span>
        </button>
        <button
          type="button"
          data-testid="artifacts-tab-transcripts"
          onClick={() => setTab("transcripts")}
          className={tabCls(tab === "transcripts")}
        >
          {data.canAccessTranscript ? (
            <FileText className="h-3.5 w-3.5" />
          ) : (
            <Lock className="h-3.5 w-3.5 opacity-70" />
          )}
          <span className="tabular-nums">
            Транскрибация и итоги ({data.canAccessTranscript ? transcriptCount : "—"})
          </span>
        </button>
      </nav>

      {tab === "chat" ? (
        !data.canAccessChat || !effectiveToken ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="max-w-md rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-center space-y-2">
              <Lock className="mx-auto h-6 w-6 text-amber-400" />
              <div className="text-sm font-medium text-amber-200">Доступ к чату ограничен</div>
              <p className="text-xs text-slate-300">
                История чата этой встречи доступна только её участникам.
              </p>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0">
            <ChatPanel
              key={`${meeting.conversationId}:${data.isReadOnlyChat ? "ro" : "rw"}`}
              conversationId={meeting.conversationId}
              token={effectiveToken}
              title={`Чат: ${meeting.title}`}
              conversationType="meeting"
              hideHeader
              isEmployee={Boolean(user) && !data.isReadOnlyChat}
              currentUserId={user?.id}
              currentUserName={user?.displayName}
              canPost={!data.isReadOnlyChat}
              readOnlyReason={
                data.isReadOnlyChat
                  ? "Чат завершённой встречи доступен только для чтения"
                  : undefined
              }
            />
          </div>
        )
      ) : tab === "recordings" ? (
        <div
          data-testid="artifacts-recordings-panel"
          className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4 max-w-4xl w-full mx-auto"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-100">Записи встречи</h2>
            <span className="text-xs text-slate-400">
              Доступ: {ACCESS_POLICY_LABELS_RU[meeting.recordingAccess]}
            </span>
          </div>
          {!data.canAccessRecordings ? (
            <div
              data-testid="artifacts-recordings-denied"
              className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-center space-y-2"
            >
              <Lock className="mx-auto h-6 w-6 text-amber-400" />
              <div className="text-sm font-medium text-amber-200">Доступ к записям ограничен</div>
              <p className="text-xs text-slate-300">
                Организатор ограничил просмотр записей этой встречи.
              </p>
            </div>
          ) : recordings.length === 0 ? (
            <div className="rounded-xl border border-white/[0.06] bg-surface/70 p-6 text-center text-sm text-slate-400">
              Записей этой встречи нет.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {recordings.map((rec) => {
                const authStreamUrl = `${rec.streamUrl}?token=${encodeURIComponent(effectiveToken)}`;
                const isAudioOnly =
                  rec.mode === "audio_only" ||
                  rec.s3Key.endsWith(".mp3") ||
                  rec.s3Key.endsWith(".ogg");
                const statusBadge =
                  rec.status === "completed"
                    ? ["bg-emerald-500/15 text-emerald-300", "Готово"]
                    : rec.status === "failed"
                      ? ["bg-red-500/15 text-red-300", "Ошибка"]
                      : ["bg-amber-500/15 text-amber-300", "Обработка..."];
                return (
                  <div
                    key={rec.id}
                    data-testid={`artifact-recording-${rec.mode}`}
                    className="rounded-xl border border-white/[0.06] bg-surface p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-200">
                          {formatDateTimeRu(rec.createdAt)}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            isAudioOnly
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-sky-500/15 text-sky-300"
                          }`}
                        >
                          {isAudioOnly
                            ? "Только звук (MP3)"
                            : rec.layout === "speaker"
                              ? "Видео • Докладчик (MP4)"
                              : "Видео • Сетка + экран (MP4)"}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusBadge[0]}`}
                        >
                          {statusBadge[1]}
                        </span>
                        <span className="text-slate-400">
                          Длительность: {formatDuration(rec.durationSec)}
                        </span>
                      </div>
                      {rec.status === "completed" && (
                        <a
                          href={`${authStreamUrl}&download=1`}
                          download
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-surface-hover"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Скачать
                        </a>
                      )}
                    </div>
                    {rec.status === "completed" &&
                      (isAudioOnly ? (
                        <div className="rounded-lg border border-white/[0.08] bg-canvas p-3">
                          <audio
                            controls
                            preload="metadata"
                            src={authStreamUrl}
                            className="w-full"
                          />
                        </div>
                      ) : (
                        <video
                          controls
                          preload="metadata"
                          src={authStreamUrl}
                          className="w-full max-h-[420px] rounded-lg border border-white/[0.08] bg-black"
                        />
                      ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div
          data-testid="artifacts-transcripts-panel"
          className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4 max-w-4xl w-full mx-auto"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-100">Транскрибация и итоги ИИ</h2>
            <div className="flex flex-wrap items-center gap-2">
              {data.canAccessTranscript && (segments.length > 0 || insights) && (
                <div className="flex items-center gap-1">
                  {(["md", "txt", "srt"] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      disabled={exportingFmt !== null}
                      onClick={() => void handleExport(fmt)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2 py-1 text-[11px] font-medium uppercase text-slate-200 hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
                    >
                      <Download className="h-3 w-3" />
                      {exportingFmt === fmt ? "..." : fmt}
                    </button>
                  ))}
                </div>
              )}
              <span className="text-xs text-slate-400">
                Доступ: {ACCESS_POLICY_LABELS_RU[meeting.transcriptAccess]}
              </span>
            </div>
          </div>

          {exportError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {exportError}
            </div>
          )}

          {!data.canAccessTranscript ? (
            <div
              data-testid="artifacts-transcripts-denied"
              className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-center space-y-2"
            >
              <Lock className="mx-auto h-6 w-6 text-amber-400" />
              <div className="text-sm font-medium text-amber-200">
                Доступ к транскрибации ограничен
              </div>
              <p className="text-xs text-slate-300">
                Организатор ограничил просмотр транскрибации и итогов этой встречи.
              </p>
            </div>
          ) : !insights && transcripts.length === 0 && segments.length === 0 ? (
            <div className="rounded-xl border border-white/[0.06] bg-surface/70 p-6 text-center text-sm text-slate-400">
              Транскрибаций и нейро-саммари по этой встрече пока нет.
            </div>
          ) : (
            <div className="space-y-4">
              {insights && (
                <div className="rounded-xl border border-violet-500/25 bg-surface p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-violet-300">
                    <Sparkles className="h-4 w-4" />
                    Итоги встречи (ИИ)
                  </div>
                  {insights.summary && (
                    <p className="text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                      {insights.summary}
                    </p>
                  )}
                  {insights.decisions.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Решения
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-slate-200">
                        {insights.decisions.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {insights.actionItems.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Задачи
                      </div>
                      <ul className="space-y-1 text-xs text-slate-200">
                        {insights.actionItems.map((item) => (
                          <li key={item.id} className="flex items-start gap-2">
                            <span className="text-violet-300">•</span>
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
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Открытые вопросы
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-slate-200">
                        {insights.openQuestions.map((q) => (
                          <li key={q}>{q}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {talkTime.length > 0 && (
                <div className="rounded-xl border border-white/[0.06] bg-surface p-4 space-y-2">
                  <div className="text-xs font-semibold text-slate-200">Время речи участников</div>
                  <div className="space-y-1.5">
                    {talkTime.map((st) => (
                      <div
                        key={st.speakerIdentity}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="truncate text-slate-200">{st.speakerName}</span>
                        <span className="shrink-0 tabular-nums text-slate-400">
                          {formatDuration(st.estimatedSeconds)} ({st.sharePct}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {transcripts.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-violet-500/25 bg-surface p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-violet-300">{item.senderName}</span>
                    <span className="text-slate-400">{formatDateTimeRu(item.createdAt)}</span>
                  </div>
                  <div className="text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                    {item.content}
                  </div>
                </div>
              ))}

              {segments.length > 0 && (
                <div className="rounded-xl border border-white/[0.06] bg-surface p-4 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-200">
                    Стенограмма ({segments.length})
                  </div>
                  <div className="space-y-2">
                    {segments.map((seg) => (
                      <div key={seg.id} className="text-xs leading-relaxed">
                        <span className="font-semibold text-sky-300">{seg.speakerName}</span>
                        <span className="ml-2 text-[11px] text-slate-500">
                          {formatDateTimeRu(seg.createdAt)}
                        </span>
                        <p className="mt-0.5 text-slate-200 whitespace-pre-wrap">{seg.text}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
