import { ACCESS_POLICY_LABELS_RU, type ChatMessageDTO, type MeetingSummary } from "@lsm/shared";
import { Loader2, Lock, Sparkles } from "lucide-react";

export function MeetingTranscriptsTab({
  meeting,
  transcripts,
  transcriptsError,
  firstCompletedRecId,
  transcribingRecId,
  transcribeNotice,
  onTranscribeRecording,
}: {
  meeting: MeetingSummary;
  transcripts: ChatMessageDTO[];
  transcriptsError: string | null;
  firstCompletedRecId: string | null;
  transcribingRecId: string | null;
  transcribeNotice: { tone: "ok" | "err"; text: string } | null;
  onTranscribeRecording: (recordingId: string) => void;
}) {
  return (
    <div
      data-testid="transcripts-panel"
      className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-fg">Транскрибация и итоги ИИ: {meeting.title}</h2>
        <span className="text-xs text-fg-muted">
          Доступ: {ACCESS_POLICY_LABELS_RU[meeting.transcriptAccess]}
        </span>
      </div>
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
      ) : transcripts.length === 0 ? (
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
        <div className="space-y-3">
          {transcripts.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-violet-500/25 bg-surface p-4 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-violet-700 dark:text-violet-300">
                  {item.senderName}
                </span>
                <span className="text-fg-muted tabular-nums">
                  {new Date(item.createdAt).toLocaleString("ru-RU", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              <div className="text-xs leading-relaxed text-fg whitespace-pre-wrap">
                {item.content}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
