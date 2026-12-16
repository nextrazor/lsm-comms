import {
  type ChatMessageDTO,
  type CommitStagedAttachmentsBody,
  computeQueueOverallProgress,
  computeUploadJobProgress,
  type MessageFormatDTO,
  type QueuedUploadReplyPreview,
  type UploadFileStatus,
  type UploadJobStatus,
} from "@lsm/shared/client";
import { api, type StagedAttachmentDTO, UploadAbortedError } from "../api";
import { isPreviewableImage, type PhotoUploadQuality, prepareFileForUpload } from "./imageUpload";

export { computeQueueOverallProgress, computeUploadJobProgress };

export interface QueuedUploadFile {
  id: string;
  file: File;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  isImage: boolean;
  isVideo: boolean;
  previewUrl: string | null;
  status: UploadFileStatus;
  progress: number;
  error: string | null;
  stagedId: string | null;
}
export interface QueuedUploadMessage {
  id: string;
  conversationId: string;
  caption?: string;
  formatting?: MessageFormatDTO | null;
  replyTo?: QueuedUploadReplyPreview | null;
  threadRootId?: string;
  topicId?: string;
  photoQuality: PhotoUploadQuality;
  createdAt: string;
  status: UploadJobStatus;
  error: string | null;
  files: QueuedUploadFile[];
}
export interface EnqueueUploadInput {
  token: string;
  conversationId: string;
  files: File[];
  caption?: string;
  formatting?: MessageFormatDTO | null;
  replyTo?: QueuedUploadReplyPreview | null;
  threadRootId?: string;
  topicId?: string;
  photoQuality: PhotoUploadQuality;
}
export interface ChatUploadQueueDeps {
  prepareFile: (file: File, quality: PhotoUploadQuality) => Promise<File>;
  stageFile: (
    token: string,
    conversationId: string,
    file: File,
    options?: { onProgress?: (pct: number) => void; signal?: AbortSignal; threadRootId?: string },
  ) => Promise<{ staged: StagedAttachmentDTO }>;
  cancelStaged: (token: string, conversationId: string, stagedId: string) => Promise<unknown>;
  commitStaged: (
    token: string,
    conversationId: string,
    body: CommitStagedAttachmentsBody,
    signal?: AbortSignal,
  ) => Promise<{ message: ChatMessageDTO }>;
  createPreviewUrl: (file: File) => string | null;
  revokePreviewUrl: (url: string) => void;
  maxConcurrentFilesPerJob?: number;
}
interface InternalJob extends QueuedUploadMessage {
  token: string;
  fileControllers: Map<string, AbortController>;
  commitController: AbortController | null;
  cancelled: boolean;
  failedDuringCommit: boolean;
}

let idSeq = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now()}-${++idSeq}`;
const isAbortLike = (err: unknown) =>
  err instanceof UploadAbortedError || (err instanceof Error && err.name === "AbortError");
const errText = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

export class ChatUploadQueueManager {
  private readonly deps: ChatUploadQueueDeps;
  private jobs: InternalJob[] = [];
  private snapshot: QueuedUploadMessage[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly committedListeners = new Set<
    (conversationId: string, message: ChatMessageDTO) => void
  >();
  private loopActive = false;

  constructor(deps: ChatUploadQueueDeps) {
    this.deps = deps;
  }
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  subscribeCommitted = (
    fn: (conversationId: string, message: ChatMessageDTO) => void,
  ): (() => void) => {
    this.committedListeners.add(fn);
    return () => this.committedListeners.delete(fn);
  };
  getSnapshot = (): QueuedUploadMessage[] => this.snapshot;

  private emit(): void {
    this.snapshot = this.jobs.map(
      ({
        token: _t,
        fileControllers: _fc,
        commitController: _cc,
        cancelled: _c,
        failedDuringCommit: _fdc,
        ...rest
      }) => ({
        ...rest,
        files: rest.files.map((f) => ({ ...f })),
      }),
    );
    for (const fn of this.listeners) fn();
  }

  private revokePreview(file: QueuedUploadFile): void {
    if (!file.previewUrl) return;
    try {
      this.deps.revokePreviewUrl(file.previewUrl);
    } catch {
      /* ignore */
    }
    file.previewUrl = null;
  }

  private resetFile(job: InternalJob, file: QueuedUploadFile): void {
    if (file.stagedId)
      void this.deps.cancelStaged(job.token, job.conversationId, file.stagedId).catch(() => {});
    file.status = "queued";
    file.progress = 0;
    file.error = null;
    file.stagedId = null;
  }

  private teardownJob(job: InternalJob): void {
    job.cancelled = true;
    for (const ctrl of job.fileControllers.values()) ctrl.abort();
    job.fileControllers.clear();
    job.commitController?.abort();
    job.commitController = null;
    for (const file of job.files) {
      if (file.stagedId) {
        void this.deps.cancelStaged(job.token, job.conversationId, file.stagedId).catch(() => {});
        file.stagedId = null;
      }
      this.revokePreview(file);
    }
    this.jobs = this.jobs.filter((j) => j.id !== job.id);
  }

  enqueue(input: EnqueueUploadInput): string | null {
    const clean = input.files.slice(0, 10);
    if (clean.length === 0) return null;
    const jobId = nextId("upload-msg");
    this.jobs.push({
      id: jobId,
      token: input.token,
      conversationId: input.conversationId,
      caption: input.caption?.trim() || undefined,
      ...(input.formatting ? { formatting: input.formatting } : {}),
      replyTo: input.replyTo ?? null,
      ...(input.threadRootId ? { threadRootId: input.threadRootId } : {}),
      ...(input.topicId ? { topicId: input.topicId } : {}),
      photoQuality: input.photoQuality,
      createdAt: new Date().toISOString(),
      status: "queued",
      error: null,
      files: clean.map((file) => {
        const isImage = isPreviewableImage(file);
        return {
          id: nextId("upload-file"),
          file,
          fileName: file.name || "file",
          sizeBytes: file.size,
          mimeType: file.type || "application/octet-stream",
          isImage,
          isVideo: file.type.startsWith("video/"),
          previewUrl: isImage ? this.deps.createPreviewUrl(file) : null,
          status: "queued",
          progress: 0,
          error: null,
          stagedId: null,
        };
      }),
      fileControllers: new Map(),
      commitController: null,
      cancelled: false,
      failedDuringCommit: false,
    });
    this.emit();
    this.kick();
    return jobId;
  }

  cancelFile(jobId: string, fileId: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || job.cancelled) return;
    const idx = job.files.findIndex((f) => f.id === fileId);
    const [removed] = idx === -1 ? [] : job.files.splice(idx, 1);
    if (!removed) return;
    job.fileControllers.get(fileId)?.abort();
    job.fileControllers.delete(fileId);
    if (removed.stagedId)
      void this.deps.cancelStaged(job.token, job.conversationId, removed.stagedId).catch(() => {});
    this.revokePreview(removed);
    if (job.files.length === 0) {
      this.teardownJob(job);
      this.emit();
      this.kick();
      return;
    }
    if (job.status === "error" && job.files.every((f) => f.status !== "error")) {
      if (job.failedDuringCommit) {
        for (const f of job.files) if (f.status === "uploaded") this.resetFile(job, f);
        job.failedDuringCommit = false;
      }
      job.status = "queued";
      job.error = null;
      this.emit();
      this.kick();
      return;
    }
    this.emit();
  }

  cancelJob(jobId: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (job) {
      this.teardownJob(job);
      this.emit();
      this.kick();
    }
  }
  cancelAll(conversationId?: string): void {
    const targets = conversationId
      ? this.jobs.filter((j) => j.conversationId === conversationId)
      : [...this.jobs];
    if (targets.length === 0) return;
    for (const job of targets) this.teardownJob(job);
    this.emit();
    this.kick();
  }

  retryJob(jobId: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || job.cancelled || job.status === "uploading" || job.status === "committing") return;
    const resetUploaded =
      job.failedDuringCommit ||
      (job.status === "error" &&
        job.files.length > 0 &&
        job.files.every((f) => f.status === "uploaded"));
    for (const f of job.files)
      if (f.status === "error" || (resetUploaded && f.status === "uploaded"))
        this.resetFile(job, f);
    job.failedDuringCommit = false;
    job.status = "queued";
    job.error = null;
    this.emit();
    this.kick();
  }

  private kick(): void {
    if (this.loopActive) return;
    this.loopActive = true;
    void (async () => {
      while (true) {
        const next = this.jobs.find((j) => j.status === "queued" && !j.cancelled);
        if (!next) break;
        await this.runJob(next);
      }
    })().finally(() => {
      this.loopActive = false;
      if (this.jobs.some((j) => j.status === "queued" && !j.cancelled)) this.kick();
    });
  }

  private async runJob(job: InternalJob): Promise<void> {
    if (job.cancelled || job.files.length === 0) return;
    job.status = "uploading";
    job.error = null;
    this.emit();
    const concurrency = Math.max(1, this.deps.maxConcurrentFilesPerJob ?? 3);
    const runNext = async (): Promise<void> => {
      while (!job.cancelled) {
        const file = job.files.find((f) => f.status === "queued");
        if (!file) return;
        await this.uploadSingleFile(job, file);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, job.files.length) }, runNext));
    if (job.cancelled || job.files.length === 0) return;
    const failed = job.files.find((f) => f.status === "error" || !f.stagedId);
    if (failed) {
      job.status = "error";
      job.error = failed.error || "Ошибка загрузки файла";
      this.emit();
      return;
    }

    job.status = "committing";
    job.error = null;
    const commitCtrl = new AbortController();
    job.commitController = commitCtrl;
    this.emit();
    try {
      const stagedIds = job.files.map((f) => f.stagedId!).filter(Boolean);
      const { message } = await this.deps.commitStaged(
        job.token,
        job.conversationId,
        {
          stagedIds,
          caption: job.caption,
          ...(job.formatting ? { formatting: job.formatting } : {}),
          replyToId: job.replyTo?.id,
          ...(job.replyTo?.id && job.replyTo.quoteText
            ? { replyQuote: job.replyTo.quoteText }
            : {}),
          threadRootId: job.threadRootId,
          topicId: job.topicId,
        },
        commitCtrl.signal,
      );
      if (job.cancelled) return;
      this.jobs = this.jobs.filter((j) => j.id !== job.id);
      for (const f of job.files) this.revokePreview(f);
      this.emit();
      for (const fn of this.committedListeners) fn(job.conversationId, message);
    } catch (err) {
      if (job.cancelled || isAbortLike(err)) return;
      job.commitController = null;
      job.failedDuringCommit = true;
      job.status = "error";
      job.error = errText(err, "Не удалось отправить сообщение");
      this.emit();
    }
  }

  private async uploadSingleFile(job: InternalJob, file: QueuedUploadFile): Promise<void> {
    const ctrl = new AbortController();
    job.fileControllers.set(file.id, ctrl);
    try {
      file.status = file.isImage ? "preparing" : "uploading";
      file.error = null;
      this.emit();
      const prepared = await this.deps.prepareFile(file.file, job.photoQuality);
      if (job.cancelled || ctrl.signal.aborted || !job.files.some((f) => f.id === file.id)) return;
      if (prepared !== file.file) {
        file.file = prepared;
        file.fileName = prepared.name || file.fileName;
        file.sizeBytes = prepared.size;
        file.mimeType = prepared.type || file.mimeType;
      }
      file.status = "uploading";
      this.emit();
      const { staged } = await this.deps.stageFile(job.token, job.conversationId, prepared, {
        signal: ctrl.signal,
        threadRootId: job.threadRootId,
        onProgress: (pct) => {
          if (job.cancelled || ctrl.signal.aborted) return;
          const next = Math.max(0, Math.min(100, Math.round(pct)));
          if (next !== file.progress) {
            file.progress = next;
            this.emit();
          }
        },
      });
      if (job.cancelled || ctrl.signal.aborted || !job.files.some((f) => f.id === file.id)) {
        void this.deps.cancelStaged(job.token, job.conversationId, staged.id).catch(() => {});
        return;
      }
      file.stagedId = staged.id;
      file.status = "uploaded";
      file.progress = 100;
      file.error = null;
      this.emit();
    } catch (err) {
      if (
        job.cancelled ||
        ctrl.signal.aborted ||
        isAbortLike(err) ||
        !job.files.some((f) => f.id === file.id)
      )
        return;
      file.status = "error";
      file.error = errText(err, "Ошибка загрузки файла");
      this.emit();
    } finally {
      job.fileControllers.delete(file.id);
    }
  }
}

export const chatUploadQueue = new ChatUploadQueueManager({
  prepareFile: (file, quality) => prepareFileForUpload(file, quality),
  stageFile: (token, convId, file, opts) => api.stageMessageAttachment(token, convId, file, opts),
  cancelStaged: (token, convId, stagedId) => api.cancelStagedAttachment(token, convId, stagedId),
  commitStaged: (token, convId, body, signal) =>
    api.commitStagedAttachments(token, convId, body, signal),
  createPreviewUrl: (file) => (typeof URL !== "undefined" ? URL.createObjectURL(file) : null),
  revokePreviewUrl: (url) => {
    if (typeof URL !== "undefined") URL.revokeObjectURL(url);
  },
  maxConcurrentFilesPerJob: 3,
});
