import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  Film,
  Loader2,
  RotateCcw,
  UploadCloud,
  X,
} from "lucide-react";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  chatUploadQueue,
  computeQueueOverallProgress,
  computeUploadJobProgress,
  type QueuedUploadFile,
  type QueuedUploadMessage,
} from "../../lib/chatUploadQueue";
import { formatFileSize, formatTimeHHMM } from "./chatUtils";

function pluralizeRu(count: number, one: string, few: string, many: string): string {
  const m10 = count % 10;
  const m100 = count % 100;
  return `${count} ${m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many}`;
}

function fileStatusLabel(file: QueuedUploadFile): string {
  return file.status === "queued"
    ? "В очереди"
    : file.status === "preparing"
      ? "Подготовка..."
      : file.status === "uploading"
        ? `${file.progress}%`
        : file.status === "uploaded"
          ? "Загружен"
          : file.error || "Ошибка";
}

function UploadingMessageRow({
  job,
  onCancelFile,
  onCancelJob,
  onRetryJob,
}: {
  job: QueuedUploadMessage;
  onCancelFile: (jobId: string, fileId: string) => void;
  onCancelJob: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
}) {
  const overallProgress = computeUploadJobProgress(job);
  const isError = job.status === "error";
  const isQueued = job.status === "queued";
  const statusText = isError
    ? "Ошибка отправки"
    : isQueued
      ? "В очереди отправки"
      : job.status === "committing"
        ? "Завершение отправки..."
        : `Отправка · ${overallProgress}%`;

  return (
    <div
      data-testid="upload-message-bubble"
      data-upload-job-id={job.id}
      data-upload-status={job.status}
      className="flex justify-end py-1"
    >
      <div
        className={`relative w-full max-w-[min(86%,430px)] rounded-2xl rounded-br-md border px-3 py-2.5 text-slate-100 shadow-sm transition-colors ${isError ? "border-red-400/40 bg-[#3a222b]/95" : "border-sky-300/25 bg-selection/90"}`}
      >
        <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-sky-100/95">
            {isError ? (
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-300" />
            ) : isQueued ? (
              <Clock className="h-3.5 w-3.5 shrink-0 text-sky-200/80" />
            ) : (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-200" />
            )}
            <span className="truncate">{statusText}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {isError && (
              <button
                type="button"
                data-testid="upload-job-retry-btn"
                onClick={() => onRetryJob(job.id)}
                title="Повторить отправку"
                className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white transition-colors hover:bg-white/20"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Повторить</span>
              </button>
            )}
            <button
              type="button"
              data-testid="upload-job-cancel-btn"
              onClick={() => onCancelJob(job.id)}
              title="Отменить отправку сообщения"
              aria-label="Отменить отправку сообщения"
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-sky-100/80 transition-colors hover:bg-red-500/25 hover:text-red-100"
            >
              <X className="h-3.5 w-3.5" />
              {job.files.length > 1 && <span>Отменить</span>}
            </button>
          </div>
        </div>
        {job.replyTo && (
          <div className="mb-2 rounded-lg border-l-2 border-sky-300 bg-black/20 px-2.5 py-1 text-[11px]">
            <div className="truncate font-semibold text-sky-200">{job.replyTo.senderName}</div>
            <div className="truncate text-slate-200/85">{job.replyTo.content}</div>
          </div>
        )}
        <div className="space-y-1.5">
          {job.files.map((file) => {
            const barWidth =
              file.status === "uploaded"
                ? 100
                : file.status === "uploading"
                  ? Math.max(4, Math.min(100, file.progress))
                  : file.status === "preparing"
                    ? 8
                    : 0;
            return (
              <div
                key={file.id}
                data-testid="upload-file-row"
                data-upload-file-id={file.id}
                data-upload-file-name={file.fileName}
                data-upload-file-status={file.status}
                className="rounded-xl border border-white/10 bg-black/20 p-2"
              >
                <div className="flex items-center gap-2.5">
                  <div className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/10">
                    {file.isImage && file.previewUrl ? (
                      <img
                        src={file.previewUrl}
                        alt={file.fileName}
                        className="h-full w-full object-cover opacity-85"
                      />
                    ) : file.isVideo ? (
                      <Film className="h-4 w-4 text-sky-200" />
                    ) : (
                      <FileText className="h-4 w-4 text-sky-200" />
                    )}
                    {file.status === "uploaded" && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/35">
                        <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-white">
                        {file.fileName}
                      </span>
                      <span
                        data-testid="upload-file-status-text"
                        className={`shrink-0 font-mono text-[10px] tabular-nums ${file.status === "error" ? "text-red-300" : file.status === "uploaded" ? "text-emerald-300" : "text-sky-200/90"}`}
                      >
                        {fileStatusLabel(file)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-300/80">
                      {formatFileSize(file.sizeBytes)}
                    </div>
                    <div
                      data-testid="upload-file-progress"
                      aria-valuenow={file.progress}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      role="progressbar"
                      className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/15"
                    >
                      <div
                        style={{ width: `${barWidth}%` }}
                        className={`h-full rounded-full transition-all duration-150 ${file.status === "error" ? "bg-red-400" : file.status === "uploaded" ? "bg-emerald-400" : "bg-sky-300"}`}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="upload-file-cancel-btn"
                    onClick={() => onCancelFile(job.id, file.id)}
                    title={`Отменить файл «${file.fileName}»`}
                    aria-label={`Отменить файл ${file.fileName}`}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-slate-200 transition-colors hover:bg-red-500/30 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {job.caption && (
          <div className="mt-2 whitespace-pre-wrap break-words text-[13.5px] leading-snug text-white/95">
            {job.caption}
          </div>
        )}
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-sky-100/75">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/15">
            <div
              style={{ width: `${Math.max(4, overallProgress)}%` }}
              className={`h-full rounded-full transition-all duration-150 ${isError ? "bg-red-400" : "bg-sky-200"}`}
            />
          </div>
          <span className="shrink-0 tabular-nums">
            {formatTimeHHMM(new Date(job.createdAt).toISOString())}
          </span>
        </div>
      </div>
    </div>
  );
}

function UploadQueueBar({
  allJobs,
  currentConversationId,
  onCancelAll,
}: {
  allJobs: QueuedUploadMessage[];
  currentConversationId: string;
  onCancelAll: () => void;
}) {
  if (allJobs.length === 0) return null;
  const totalFiles = allJobs.reduce((acc, j) => acc + j.files.length, 0);
  const otherChatJobs = allJobs.filter((j) => j.conversationId !== currentConversationId).length;
  const overallProgress = computeQueueOverallProgress(allJobs);
  const hasErrors = allJobs.some((j) => j.status === "error");

  return (
    <div
      data-testid="upload-queue-bar"
      className="border-t border-line bg-surface px-4 py-2 text-xs text-fg-secondary"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {hasErrors ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
          ) : (
            <UploadCloud className="h-4 w-4 shrink-0 text-sky-400" />
          )}
          <span className="truncate font-medium text-sky-100">
            Очередь загрузки: {pluralizeRu(allJobs.length, "сообщение", "сообщения", "сообщений")} ·{" "}
            {pluralizeRu(totalFiles, "файл", "файла", "файлов")}
            {otherChatJobs > 0 ? ` (в т.ч. ${otherChatJobs} в др. чатах)` : ""}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <span
            data-testid="upload-queue-progress-pct"
            className="font-mono text-[11px] font-semibold tabular-nums text-sky-300"
          >
            {overallProgress}%
          </span>
          <button
            type="button"
            data-testid="upload-queue-cancel-all-btn"
            onClick={onCancelAll}
            className="inline-flex items-center gap-1 rounded-lg border border-red-400/30 bg-red-500/15 px-2.5 py-1 text-[11px] font-medium text-red-200 transition-colors hover:bg-red-500/25 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
            <span>Отменить всё</span>
          </button>
        </div>
      </div>
      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/10">
        <div
          style={{ width: `${Math.max(4, overallProgress)}%` }}
          className={`h-full rounded-full transition-all duration-150 ${hasErrors ? "bg-amber-400" : "bg-sky-400"}`}
        />
      </div>
    </div>
  );
}

const matchesScope = (j: QueuedUploadMessage, conversationId: string, threadRootId?: string) =>
  j.conversationId === conversationId &&
  (threadRootId ? j.threadRootId === threadRootId : !j.threadRootId);

export function useHasConversationUploads(conversationId: string, threadRootId?: string): boolean {
  return useSyncExternalStore(chatUploadQueue.subscribe, () =>
    chatUploadQueue.getSnapshot().some((j) => matchesScope(j, conversationId, threadRootId)),
  );
}

const handleCancelUploadFile = (jobId: string, fileId: string) =>
  chatUploadQueue.cancelFile(jobId, fileId);
const handleCancelUploadJob = (jobId: string) => chatUploadQueue.cancelJob(jobId);
const handleRetryUploadJob = (jobId: string) => chatUploadQueue.retryJob(jobId);
const handleCancelAllUploads = () => chatUploadQueue.cancelAll();

export function ConversationUploadRows({
  conversationId,
  threadRootId,
  hidden = false,
  onCountChange,
}: {
  conversationId: string;
  threadRootId?: string;
  hidden?: boolean;
  onCountChange?: (count: number) => void;
}) {
  const allUploads = useSyncExternalStore(chatUploadQueue.subscribe, chatUploadQueue.getSnapshot);
  const jobs = useMemo(
    () => (hidden ? [] : allUploads.filter((j) => matchesScope(j, conversationId, threadRootId))),
    [allUploads, conversationId, threadRootId, hidden],
  );
  useEffect(() => {
    onCountChange?.(jobs.length);
  }, [jobs.length, onCountChange]);
  if (jobs.length === 0) return null;
  return (
    <>
      {jobs.map((job) => (
        <UploadingMessageRow
          key={job.id}
          job={job}
          onCancelFile={handleCancelUploadFile}
          onCancelJob={handleCancelUploadJob}
          onRetryJob={handleRetryUploadJob}
        />
      ))}
    </>
  );
}

export function ConversationUploadQueueBar({
  currentConversationId,
}: {
  currentConversationId: string;
}) {
  const allJobs = useSyncExternalStore(chatUploadQueue.subscribe, chatUploadQueue.getSnapshot);
  return (
    <UploadQueueBar
      allJobs={allJobs}
      currentConversationId={currentConversationId}
      onCancelAll={handleCancelAllUploads}
    />
  );
}
