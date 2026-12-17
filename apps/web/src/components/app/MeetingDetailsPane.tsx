import {
  ACCESS_POLICY_LABELS_RU,
  type ChatMessageDTO,
  formatDurationRu,
  formatRecurrenceSummary,
  formatZonedHM,
  getMeetingJoinAvailability,
  getZonedDayOffset,
  type MeetingSummary,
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
  transcripts: ChatMessageDTO[];
  transcriptsError: string | null;
  callFullscreenOpen: boolean;
  usersById: Record<string, PublicUser>;
  onMobileBack: () => void;
  onOpenPreJoin: (m: MeetingSummary) => void;
  onCopyLink: (m: MeetingSummary) => void;
  onOpenEdit: (m: MeetingSummary) => void;
  onEndMeeting: (id: string) => void;
  onOpenUserProfile: (uid: string) => void;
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
    transcripts,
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
  const canModerate = Boolean(
    meeting.canModerate ||
      meeting.isOrganizer ||
      meeting.isModerator ||
      user.role === "admin" ||
      meeting.participants.some(
        (pt) => pt.userId === user.id && (pt.role === "organizer" || pt.role === "moderator"),
      ),
  );
  const joinAvailability = getMeetingJoinAvailability(meeting);
  const tabCls = (active: boolean) =>
    `inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${active ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"}`;

  return (
    <>
      <div className="border-b border-white/[0.06] bg-surface-subtle px-3 sm:px-4 py-2.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <button
              type="button"
              data-testid="mobile-meeting-back-btn"
              onClick={p.onMobileBack}
              aria-label="Назад к списку встреч"
              className="md:hidden inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-white/[0.08] hover:text-white transition"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <span className="truncate text-sm font-semibold text-white">{meeting.title}</span>
            {meeting.scheduledAt &&
              (() => {
                const startMs = Date.parse(meeting.scheduledAt);
                const endIso = new Date(startMs + meeting.durationMinutes * 60_000).toISOString();
                const dayOff = getZonedDayOffset(meeting.scheduledAt, endIso, meeting.timezone);
                return (
                  <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-200 tabular-nums">
                    <CalendarClock className="h-3 w-3" />
                    {new Date(meeting.scheduledAt).toLocaleDateString("ru-RU", {
                      day: "2-digit",
                      month: "2-digit",
                      year: "numeric",
                      timeZone: meeting.timezone,
                    })}
                    , {formatZonedHM(meeting.scheduledAt, meeting.timezone)}–
                    {formatZonedHM(endIso, meeting.timezone)}
                    {dayOff > 0 ? ` (+${dayOff} д.)` : ""} ·{" "}
                    {formatDurationRu(meeting.durationMinutes)}
                  </span>
                );
              })()}
            {meeting.recurrence && meeting.recurrence.frequency !== "none" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2 py-0.5 text-[11px] text-indigo-200">
                <Repeat className="h-3 w-3" />
                {formatRecurrenceSummary(meeting.recurrence, meeting.scheduledAt, meeting.timezone)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {joinAvailability.status === "ended" ? (
              <span className="inline-flex h-8 items-center rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 text-xs font-medium text-slate-400">
                Встреча завершена
              </span>
            ) : (
              <button
                type="button"
                data-testid={`join-meeting-${meeting.id}`}
                onClick={() => p.onOpenPreJoin(meeting)}
                title={joinAvailability.message ?? undefined}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--lsm-accent)] px-3 text-xs font-medium text-white hover:bg-[var(--lsm-accent-hover)] transition"
              >
                <Video className="h-3.5 w-3.5" />
                {joinAvailability.status === "too_early" ? "Проверить устройства" : "Войти в ВКС"}
              </button>
            )}
            <button
              type="button"
              onClick={() => p.onCopyLink(meeting)}
              title="Скопировать ссылку на встречу"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-slate-200 hover:bg-[var(--lsm-surface-hover)] transition"
            >
              {copiedId === meeting.id ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span className="hidden sm:inline">
                {copiedId === meeting.id ? "Скопировано" : "Ссылка"}
              </span>
            </button>
            {meeting.isOrganizer && (
              <button
                type="button"
                data-testid="meeting-header-edit-btn"
                onClick={() => p.onOpenEdit(meeting)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-slate-200 hover:bg-[var(--lsm-surface-hover)] transition"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" />
                <span className="hidden sm:inline">Настройки</span>
              </button>
            )}
            {(meeting.isOrganizer || user.role === "admin") && meeting.status !== "ended" && (
              <button
                type="button"
                data-testid="meeting-header-end-btn"
                onClick={() => p.onEndMeeting(meeting.id)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition"
              >
                <PhoneOff className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Завершить</span>
              </button>
            )}
          </div>
        </div>
        {meeting.description && (
          <p className="text-xs text-slate-400 line-clamp-2">{meeting.description}</p>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400 tabular-nums">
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
          <span className="opacity-40">·</span>
          <span>
            {meeting.allowExternalGuests
              ? meeting.lobbyEnabled
                ? "Внешний доступ с лобби"
                : "Внешний доступ"
              : "Только сотрудники"}
          </span>
          <span className="opacity-40">·</span>
          <span>Запись и транскрибация</span>
        </div>
      </div>

      <div className="flex items-center gap-1 border-b border-white/[0.07] bg-[var(--lsm-surface)] px-4 py-1.5">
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
            Транскрибация ({meeting.canAccessTranscript ? transcripts.length : "—"})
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
        <Suspense fallback={<div className="p-6 text-xs text-slate-400">Загрузка досок…</div>}>
          <MeetingArtifactsWhiteboardsTab token={token} meetingId={meeting.id} />
        </Suspense>
      ) : dashboardTab === "recordings" ? (
        <div
          data-testid="recordings-panel"
          className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">
              Записи встречи: {meeting.title}
            </h2>
            <span className="text-xs text-slate-400">
              Доступ: {ACCESS_POLICY_LABELS_RU[meeting.recordingAccess]}
            </span>
          </div>
          {transcribeNotice && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                transcribeNotice.tone === "ok"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-200"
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
              <Lock className="mx-auto h-6 w-6 text-amber-400" />
              <div className="text-sm font-medium text-amber-200">Доступ к записям ограничен</div>
              <p className="text-xs text-slate-300">
                {recordingsError || "Организатор ограничил просмотр записей этой встречи."}
              </p>
            </div>
          ) : recordings.length === 0 ? (
            <div className="rounded-xl border border-white/[0.06] bg-surface/70 p-6 text-center text-sm text-slate-400">
              Записей пока нет. Во время встречи нажмите «Запись» (требуется профиль LiveKit Egress:{" "}
              <code className="text-slate-200">pnpm infra:up:recording</code>).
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
                    ? ["bg-emerald-500/15 text-emerald-300", "Готово"]
                    : rec.status === "failed"
                      ? ["bg-red-500/15 text-red-300", "Ошибка"]
                      : [
                          "bg-amber-500/15 text-amber-300",
                          rec.status === "active" ? "Идет запись" : "Запуск...",
                        ];
                return (
                  <div
                    key={rec.id}
                    data-testid={`recording-item-${rec.mode}`}
                    className="rounded-xl border border-white/[0.06] bg-surface p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-200">
                          {new Date(rec.createdAt).toLocaleString([], {
                            day: "2-digit",
                            month: "2-digit",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${isAudioOnly ? "bg-emerald-500/15 text-emerald-300" : "bg-sky-500/15 text-sky-300"}`}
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
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            data-testid="recording-transcribe-btn"
                            disabled={transcribingRecId === rec.id}
                            onClick={() => void handleTranscribeRecording(rec.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/15 px-2.5 py-1 text-xs font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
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
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-surface-elevated"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Скачать
                          </a>
                        </div>
                      )}
                    </div>
                    {rec.status === "completed" &&
                      (isAudioOnly ? (
                        <div className="rounded-lg border border-white/[0.08] bg-canvas p-3">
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
                          className="w-full max-h-[420px] rounded-lg border border-white/[0.08] bg-black"
                        />
                      ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : dashboardTab === "transcripts" ? (
        <div
          data-testid="transcripts-panel"
          className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">
              Транскрибация и итоги ИИ: {meeting.title}
            </h2>
            <span className="text-xs text-slate-400">
              Доступ: {ACCESS_POLICY_LABELS_RU[meeting.transcriptAccess]}
            </span>
          </div>
          {!meeting.canAccessTranscript || transcriptsError ? (
            <div
              data-testid="transcripts-access-denied"
              className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-center space-y-2"
            >
              <Lock className="mx-auto h-6 w-6 text-amber-400" />
              <div className="text-sm font-medium text-amber-200">
                Доступ к транскрибации ограничен
              </div>
              <p className="text-xs text-slate-300">
                {transcriptsError ||
                  "Организатор ограничил просмотр транскрибации и итогов этой встречи."}
              </p>
            </div>
          ) : transcripts.length === 0 ? (
            <div className="rounded-xl border border-white/[0.06] bg-surface/70 p-6 text-center text-sm text-slate-400 space-y-3">
              <p>
                Транскрибаций и нейро-саммари пока нет. Для новых записей (аудио и видео) Плюшкин
                формирует расшифровку и итоги автоматически после завершения записи.
              </p>
              {firstCompletedRec && meeting.canAccessRecordings && (
                <button
                  type="button"
                  data-testid="transcripts-run-postprocess-btn"
                  disabled={transcribingRecId === firstCompletedRec.id}
                  onClick={() => void handleTranscribeRecording(firstCompletedRec.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
                >
                  {transcribingRecId === firstCompletedRec.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Транскрибировать запись и сделать саммари
                </button>
              )}
              {transcribeNotice && (
                <p
                  className={`text-xs ${transcribeNotice.tone === "ok" ? "text-emerald-300" : "text-rose-300"}`}
                >
                  {transcribeNotice.text}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {transcripts.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-violet-500/25 bg-surface p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-violet-300">{item.senderName}</span>
                    <span className="text-slate-400">
                      {new Date(item.createdAt).toLocaleString("ru-RU", {
                        day: "2-digit",
                        month: "2-digit",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <div className="text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                    {item.content}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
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
