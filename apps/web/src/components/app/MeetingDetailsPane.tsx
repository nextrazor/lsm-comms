import {
  ACCESS_POLICY_LABELS_RU,
  formatCallDurationShort,
  formatDurationRu,
  formatRecurrenceSummary,
  formatZonedHM,
  getLocalTimezone,
  getMeetingJoinAvailability,
  getZonedDayOffset,
  type MeetingSummary,
  type MeetingTranscriptArtifactsDTO,
  type PublicUser,
  type RecordingDTO,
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
  MessageSquare,
  PenTool,
  Phone,
  PhoneOff,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Video,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";

const MeetingArtifactsWhiteboardsTab = lazy(() =>
  import("../whiteboard/MeetingArtifactsWhiteboardsTab").then((m) => ({
    default: m.MeetingArtifactsWhiteboardsTab,
  })),
);

import { api } from "../../api";
import { ChatPanel } from "../ChatPanel";
import { MeetingTranscriptsTab } from "./MeetingTranscriptsTab";

const formatDuration = (sec: number | null) =>
  sec === null || !Number.isFinite(sec) || sec < 0
    ? "—"
    : `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

export function MeetingDetailsPane(p: {
  token: string;
  user: PublicUser;
  meeting: MeetingSummary;
  copiedId: string | null;
  dashboardTab: "chat" | "recordings" | "transcripts" | "whiteboards";
  setDashboardTab: (t: "chat" | "recordings" | "transcripts" | "whiteboards") => void;
  recordings: RecordingDTO[];
  recordingsError: string | null;
  transcriptArtifacts: MeetingTranscriptArtifactsDTO;
  transcriptsError: string | null;
  callFullscreenOpen: boolean;
  usersById: Record<string, PublicUser>;
  onMobileBack: () => void;
  onOpenPreJoin: (m: MeetingSummary) => void;
  onCopyLink: (m: MeetingSummary) => void;
  onOpenEdit: (m: MeetingSummary) => void;
  onEndMeeting: (id: string) => void;
  onOpenUserProfile: (uid: string) => void;
  onOpenDirectChat?: (conversationId: string) => void;
}) {
  const {
    token,
    user,
    meeting,
    copiedId,
    dashboardTab,
    setDashboardTab,
    recordings,
    recordingsError,
    transcriptArtifacts,
    transcriptsError,
    callFullscreenOpen,
    usersById,
  } = p;
  const [transcribingRecId, setTranscribingRecId] = useState<string | null>(null);
  const [transcribeNotice, setTranscribeNotice] = useState<{
    tone: "ok" | "err";
    text: string;
  } | null>(null);

  const handleTranscribeRecording = async (recordingId: string) => {
    setTranscribingRecId(recordingId);
    setTranscribeNotice(null);
    try {
      await api.transcribeRecording(token, meeting.id, recordingId);
      setTranscribeNotice({
        tone: "ok",
        text: "Запись отправлена Плюшкину на транскрибацию и нейро-саммари. Результат появится во вкладке «Транскрибация» и в чате встречи.",
      });
    } catch (err) {
      setTranscribeNotice({
        tone: "err",
        text: err instanceof Error ? err.message : "Не удалось запустить транскрибацию записи",
      });
    } finally {
      setTranscribingRecId(null);
    }
  };
  const firstCompletedRec = recordings.find((r) => r.status === "completed") ?? null;
  const hasInsightsContent = Boolean(
    transcriptArtifacts.insights &&
      (transcriptArtifacts.insights.summary ||
        transcriptArtifacts.insights.decisions.length > 0 ||
        transcriptArtifacts.insights.actionItems.length > 0 ||
        transcriptArtifacts.insights.openQuestions.length > 0),
  );
  const transcriptTabCount =
    transcriptArtifacts.segments.length > 0
      ? transcriptArtifacts.segments.length
      : hasInsightsContent
        ? 1
        : transcriptArtifacts.transcripts.length;
  const canModerate = Boolean(
    meeting.canModerate ||
      meeting.isOrganizer ||
      meeting.isModerator ||
      user.role === "admin" ||
      meeting.participants.some(
        (pt) => pt.userId === user.id && (pt.role === "organizer" || pt.role === "moderator"),
      ),
  );
  const canEditMeeting =
    (meeting.isOrganizer || user.role === "admin") && meeting.callKind !== "direct_call";
  const localTz = getLocalTimezone();
  const joinAvailability = getMeetingJoinAvailability(meeting);
  const tabCls = (active: boolean) =>
    `inline-flex h-8 shrink-0 whitespace-nowrap cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
      active
        ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
        : "text-fg-muted hover:bg-tint hover:text-fg"
    }`;

  return (
    <>
      <div className="border-b border-line bg-surface-subtle px-3 sm:px-4 py-2.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <button
              type="button"
              data-testid="mobile-meeting-back-btn"
              onClick={p.onMobileBack}
              aria-label="Назад к списку встреч"
              className="md:hidden inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-fg-secondary hover:bg-tint-strong hover:text-fg transition cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <span className="truncate text-sm font-semibold text-fg">{meeting.title}</span>
            {meeting.callKind === "direct_call" && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                <Phone className="h-3 w-3" />
                Звонок 1-на-1
              </span>
            )}
            {joinAvailability.status === "ended" && (
              <span className="inline-flex shrink-0 items-center rounded-full border border-line bg-tint px-2 py-0.5 text-[11px] font-medium text-fg-muted">
                {meeting.callKind === "direct_call" ? "Звонок завершён" : "Встреча завершена"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {joinAvailability.status !== "ended" && (
              <button
                type="button"
                data-testid={`join-meeting-${meeting.id}`}
                onClick={() => p.onOpenPreJoin(meeting)}
                title={joinAvailability.message ?? undefined}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-accent-fill px-3 text-xs font-medium text-white hover:bg-accent-hover transition"
              >
                <Video className="h-3.5 w-3.5" />
                {joinAvailability.status === "too_early" ? "Проверить устройства" : "Войти в ВКС"}
              </button>
            )}
            {meeting.callKind === "direct_call" ? (
              p.onOpenDirectChat && (
                <button
                  type="button"
                  onClick={() => p.onOpenDirectChat?.(meeting.conversationId)}
                  title="Перейти в чат"
                  aria-label="Перейти в чат"
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line-strong bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-fg hover:bg-[var(--lsm-surface-hover)] transition"
                >
                  <MessageSquare className="h-3.5 w-3.5 text-fg-muted" />
                  <span className="hidden sm:inline">Перейти в чат</span>
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => p.onCopyLink(meeting)}
                title="Скопировать ссылку на встречу"
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line-strong bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-fg hover:bg-[var(--lsm-surface-hover)] transition"
              >
                {copiedId === meeting.id ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-fg-muted" />
                )}
                <span className="hidden sm:inline">
                  {copiedId === meeting.id ? "Скопировано" : "Ссылка"}
                </span>
              </button>
            )}
            {canEditMeeting && (
              <button
                type="button"
                data-testid="meeting-header-edit-btn"
                onClick={() => p.onOpenEdit(meeting)}
                title="Настройки встречи"
                aria-label="Настройки встречи"
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line-strong bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-fg hover:bg-[var(--lsm-surface-hover)] transition"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-fg-muted" />
                <span className="hidden sm:inline">Настройки</span>
              </button>
            )}
            {(meeting.isOrganizer || user.role === "admin") && meeting.status !== "ended" && (
              <button
                type="button"
                data-testid="meeting-header-end-btn"
                onClick={() => p.onEndMeeting(meeting.id)}
                title="Завершить встречу"
                aria-label="Завершить встречу"
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 transition"
              >
                <PhoneOff className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Завершить</span>
              </button>
            )}
          </div>
        </div>
        {meeting.description && (
          <p className="text-xs text-fg-muted line-clamp-2">{meeting.description}</p>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-fg-muted tabular-nums">
          {meeting.scheduledAt &&
            (() => {
              const startMs = Date.parse(meeting.scheduledAt);
              const endIso = new Date(startMs + meeting.durationMinutes * 60_000).toISOString();
              const dayOff = getZonedDayOffset(meeting.scheduledAt, endIso, localTz);
              return (
                <span
                  title={
                    meeting.timezone && meeting.timezone !== localTz
                      ? `Показано по локальному времени (${localTz}); часовой пояс встречи: ${meeting.timezone}`
                      : undefined
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-200 tabular-nums"
                >
                  <CalendarClock className="h-3 w-3" />
                  {new Date(meeting.scheduledAt).toLocaleDateString("ru-RU", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                    timeZone: localTz,
                  })}
                  , {formatZonedHM(meeting.scheduledAt, localTz)}–{formatZonedHM(endIso, localTz)}
                  {dayOff > 0 ? ` (+${dayOff} д.)` : ""} ·{" "}
                  {formatDurationRu(meeting.durationMinutes)}
                </span>
              );
            })()}
          {meeting.recurrence && meeting.recurrence.frequency !== "none" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2 py-0.5 text-[11px] text-indigo-700 dark:text-indigo-200">
              <Repeat className="h-3 w-3" />
              {formatRecurrenceSummary(meeting.recurrence, meeting.scheduledAt, localTz)}
            </span>
          )}
          <span>
            {Math.max(
              1,
              meeting.participants.length +
                (meeting.externalAttendeeEmails?.length ?? 0) +
                (meeting.optionalExternalAttendeeEmails?.length ?? 0),
            )}{" "}
            уч.
            {(() => {
              const optCnt =
                meeting.participants.filter((pt) => pt.isOptional).length +
                (meeting.optionalExternalAttendeeEmails?.length ?? 0);
              return optCnt > 0 ? ` (опц.: ${optCnt})` : "";
            })()}
          </span>
          {meeting.callKind !== "direct_call" && (
            <>
              <span className="opacity-40">·</span>
              <span>
                {meeting.allowExternalGuests
                  ? meeting.lobbyEnabled
                    ? "Внешний доступ с лобби"
                    : "Внешний доступ"
                  : "Только сотрудники"}
              </span>
            </>
          )}
          {meeting.callKind === "direct_call" && (
            <>
              <span className="opacity-40">·</span>
              <span>
                {new Date(meeting.createdAt).toLocaleString("ru-RU", {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
              {meeting.endedAt &&
                (() => {
                  const sec = Math.round(
                    (Date.parse(meeting.endedAt) - Date.parse(meeting.createdAt)) / 1000,
                  );
                  const dur = sec >= 5 ? formatCallDurationShort(sec) : "";
                  return dur ? (
                    <>
                      <span className="opacity-40">·</span>
                      <span>{dur}</span>
                    </>
                  ) : null;
                })()}
            </>
          )}
        </div>
      </div>

      <div className="lsm-scroll flex items-center gap-1 overflow-x-auto border-b border-line bg-[var(--lsm-surface)] px-4 py-1.5">
        <button
          type="button"
          onClick={() => setDashboardTab("chat")}
          className={tabCls(dashboardTab === "chat")}
        >
          <MessageSquare className="h-3.5 w-3.5" />
          Чат
        </button>
        <button
          type="button"
          data-testid="dashboard-recordings-tab"
          onClick={() => setDashboardTab("recordings")}
          className={tabCls(dashboardTab === "recordings")}
        >
          {meeting.canAccessRecordings ? (
            <Film className="h-3.5 w-3.5" />
          ) : (
            <Lock className="h-3.5 w-3.5 opacity-70" />
          )}
          <span className="tabular-nums">
            Записи ({meeting.canAccessRecordings ? recordings.length : "—"})
          </span>
        </button>
        <button
          type="button"
          data-testid="dashboard-transcripts-tab"
          onClick={() => setDashboardTab("transcripts")}
          className={tabCls(dashboardTab === "transcripts")}
        >
          {meeting.canAccessTranscript ? (
            <FileText className="h-3.5 w-3.5" />
          ) : (
            <Lock className="h-3.5 w-3.5 opacity-70" />
          )}
          <span className="tabular-nums">
            Транскрибация ({meeting.canAccessTranscript ? transcriptTabCount : "—"})
          </span>
        </button>
        <button
          type="button"
          data-testid="dashboard-whiteboards-tab"
          onClick={() => setDashboardTab("whiteboards")}
          className={tabCls(dashboardTab === "whiteboards")}
        >
          <PenTool className="h-3.5 w-3.5" />
          <span>Доски</span>
        </button>
      </div>

      {dashboardTab === "whiteboards" ? (
        <Suspense fallback={<div className="p-6 text-xs text-fg-muted">Загрузка досок…</div>}>
          <MeetingArtifactsWhiteboardsTab token={token} meetingId={meeting.id} />
        </Suspense>
      ) : dashboardTab === "recordings" ? (
        <div
          data-testid="recordings-panel"
          className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-fg">Записи встречи: {meeting.title}</h2>
            <span className="text-xs text-fg-muted">
              Доступ: {ACCESS_POLICY_LABELS_RU[meeting.recordingAccess]}
            </span>
          </div>
          {transcribeNotice && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                transcribeNotice.tone === "ok"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-200"
              }`}
            >
              {transcribeNotice.text}
            </div>
          )}
          {!meeting.canAccessRecordings || recordingsError ? (
            <div
              data-testid="recordings-access-denied"
              className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-center space-y-2"
            >
              <Lock className="mx-auto h-6 w-6 text-amber-600 dark:text-amber-400" />
              <div className="text-sm font-medium text-amber-800 dark:text-amber-200">
                Доступ к записям ограничен
              </div>
              <p className="text-xs text-fg-secondary">
                {recordingsError || "Организатор ограничил просмотр записей этой встречи."}
              </p>
            </div>
          ) : recordings.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface/70 p-6 text-center text-sm text-fg-muted">
              Записей пока нет. Во время встречи нажмите «Запись», чтобы сохранить аудио или видео.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {recordings.map((rec) => {
                const authStreamUrl = `${rec.streamUrl}?token=${encodeURIComponent(token)}`;
                const isAudioOnly =
                  rec.mode === "audio_only" ||
                  rec.s3Key.endsWith(".mp3") ||
                  rec.s3Key.endsWith(".ogg");
                const statusBadge =
                  rec.status === "completed"
                    ? ["bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", "Готово"]
                    : rec.status === "failed"
                      ? ["bg-rose-500/15 text-rose-700 dark:text-rose-300", "Ошибка"]
                      : [
                          "bg-amber-500/15 text-amber-800 dark:text-amber-300",
                          rec.status === "active" ? "Идет запись" : "Запуск...",
                        ];
                return (
                  <div
                    key={rec.id}
                    data-testid={`recording-item-${rec.mode}`}
                    className="rounded-xl border border-line bg-surface p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-fg">
                          {new Date(rec.createdAt).toLocaleString("ru-RU", {
                            day: "2-digit",
                            month: "2-digit",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${isAudioOnly ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-sky-500/15 text-sky-700 dark:text-sky-300"}`}
                        >
                          {isAudioOnly
                            ? "Только звук (MP3)"
                            : rec.layout === "speaker"
                              ? "Видео · Докладчик (MP4)"
                              : "Видео · Сетка + экран (MP4)"}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusBadge[0]}`}
                        >
                          {statusBadge[1]}
                        </span>
                        <span className="text-fg-muted">
                          Длительность: {formatDuration(rec.durationSec)}
                        </span>
                      </div>
                      {rec.status === "completed" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            data-testid="recording-transcribe-btn"
                            disabled={transcribingRecId === rec.id}
                            onClick={() => void handleTranscribeRecording(rec.id)}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/15 px-2.5 py-1 text-xs font-medium text-violet-700 dark:text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
                          >
                            {transcribingRecId === rec.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="h-3.5 w-3.5" />
                            )}
                            Транскрибировать и саммари
                          </button>
                          <a
                            href={`${authStreamUrl}&download=1`}
                            download
                            className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-surface-elevated px-2.5 py-1 text-xs font-medium text-fg hover:bg-surface-hover transition"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Скачать
                          </a>
                        </div>
                      )}
                    </div>
                    {rec.status === "completed" &&
                      (isAudioOnly ? (
                        <div className="rounded-lg border border-line bg-canvas p-3">
                          <audio
                            data-testid="recording-audio-player"
                            controls
                            preload="metadata"
                            src={authStreamUrl}
                            className="w-full"
                          />
                        </div>
                      ) : (
                        <video
                          data-testid="recording-video-player"
                          controls
                          preload="metadata"
                          src={authStreamUrl}
                          className="w-full max-h-[420px] rounded-lg border border-line bg-black"
                        />
                      ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : dashboardTab === "transcripts" ? (
        <MeetingTranscriptsTab
          token={token}
          meeting={meeting}
          transcriptArtifacts={transcriptArtifacts}
          transcriptsError={transcriptsError}
          firstCompletedRecId={firstCompletedRec?.id ?? null}
          transcribingRecId={transcribingRecId}
          transcribeNotice={transcribeNotice}
          onTranscribeRecording={(recId) => void handleTranscribeRecording(recId)}
        />
      ) : (
        <div className={callFullscreenOpen ? "hidden" : "flex-1 min-h-0"}>
          <ChatPanel
            key={meeting.conversationId}
            conversationId={meeting.conversationId}
            token={token}
            title={`Чат: ${meeting.title}`}
            conversationType="meeting"
            hideHeader
            isEmployee
            currentUserId={user.id}
            currentUserName={user.displayName}
            canModerate={canModerate}
            usersById={usersById}
            onOpenUserProfile={p.onOpenUserProfile}
          />
        </div>
      )}
    </>
  );
}
