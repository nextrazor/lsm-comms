import type { ChatMessageDTO } from "@lsm/shared";
import { api, UploadAbortedError, type StagedAttachmentDTO } from "../api";
import { isPreviewableImage, prepareFileForUpload, type PhotoUploadQuality } from "./imageUpload";

export type UploadFileStatus = "queued" | "preparing" | "uploading" | "uploaded" | "error";
export type UploadJobStatus = "queued" | "uploading" | "committing" | "error";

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

export interface QueuedUploadReplyPreview {
  id: string;
  senderName: string;
  content: string;
  type: string;
}

export interface QueuedUploadMessage {
  id: string;
  conversationId: string;
  caption?: string;
  replyTo?: QueuedUploadReplyPreview | null;
  threadRootId?: string;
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
  replyTo?: QueuedUploadReplyPreview | null;
  threadRootId?: string;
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
    body: { stagedIds: string[]; caption?: string; replyToId?: string; threadRootId?: string },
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

type QueueListener = () => void;
type CommittedListener = (conversationId: string, message: ChatMessageDTO) => void;

let idSeq = 0;
function nextLocalId(prefix: string): string {
  idSeq += 1;
  return `${prefix}-${Date.now()}-${idSeq}`;
}

function isAbortLikeError(err: unknown): boolean {
  if (err instanceof UploadAbortedError) return true;
  if (err instanceof Error && err.name === "AbortError") return true;
  return false;
}

export function computeUploadJobProgress(job: QueuedUploadMessage): number {
  if (job.files.length === 0) return 0;
  let totalBytes = 0;
  let loadedBytes = 0;
  for (const f of job.files) {
    const weight = Math.max(1, f.sizeBytes);
    totalBytes += weight;
    const pct = f.status === "uploaded" ? 100 : f.status === "error" ? 0 : f.progress;
    loadedBytes += (weight * Math.max(0, Math.min(100, pct))) / 100;
  }
  if (totalBytes === 0) return 0;
  return Math.min(100, Math.round((loadedBytes / totalBytes) * 100));
}

export function computeQueueOverallProgress(jobs: QueuedUploadMessage[]): number {
  let totalBytes = 0;
  let loadedBytes = 0;
  for (const job of jobs) {
    for (const f of job.files) {
      const weight = Math.max(1, f.sizeBytes);
      totalBytes += weight;
      const pct = f.status === "uploaded" ? 100 : f.status === "error" ? 0 : f.progress;
      loadedBytes += (weight * Math.max(0, Math.min(100, pct))) / 100;
    }
  }
  if (totalBytes === 0) return 0;
  return Math.min(100, Math.round((loadedBytes / totalBytes) * 100));
}

export class ChatUploadQueueManager {
  private readonly deps: ChatUploadQueueDeps;
  private readonly maxConcurrentFiles: number;
  private jobs: InternalJob[] = [];
  private snapshot: QueuedUploadMessage[] = [];
  private listeners = new Set<QueueListener>();
  private committedListeners = new Set<CommittedListener>();
  private activeJobId: string | null = null;
  private processingLoopActive = false;

  constructor(deps: ChatUploadQueueDeps) {
    this.deps = deps;
    this.maxConcurrentFiles = Math.max(1, deps.maxConcurrentFilesPerJob ?? 2);
  }

  subscribe = (listener: QueueListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  subscribeCommitted = (listener: CommittedListener): (() => void) => {
    this.committedListeners.add(listener);
    return () => {
      this.committedListeners.delete(listener);
    };
  };

  getSnapshot = (): QueuedUploadMessage[] => {
    return this.snapshot;
  };

  private emit(): void {
    this.snapshot = this.jobs.map((job) => ({
      id: job.id,
      conversationId: job.conversationId,
      caption: job.caption,
      replyTo: job.replyTo,
      ...(job.threadRootId ? { threadRootId: job.threadRootId } : {}),
      photoQuality: job.photoQuality,
      createdAt: job.createdAt,
      status: job.status,
      error: job.error,
      files: job.files.map((f) => ({ ...f })),
    }));
    for (const listener of this.listeners) {
      listener();
    }
  }

  private emitCommitted(conversationId: string, message: ChatMessageDTO): void {
    for (const listener of this.committedListeners) {
      listener(conversationId, message);
    }
  }

  private revokeFilePreview(file: QueuedUploadFile): void {
    if (file.previewUrl) {
      try {
        this.deps.revokePreviewUrl(file.previewUrl);
      } catch {
        // ignore
      }
      file.previewUrl = null;
    }
  }

  enqueue(input: EnqueueUploadInput): string | null {
    const cleanFiles = input.files.slice(0, 10);
    if (cleanFiles.length === 0) return null;

    const jobId = nextLocalId("upload-msg");
    const queuedFiles: QueuedUploadFile[] = cleanFiles.map((file) => {
      const isImg = isPreviewableImage(file);
      const isVid = file.type.startsWith("video/");
      return {
        id: nextLocalId("upload-file"),
        file,
        fileName: file.name || "file",
        sizeBytes: file.size,
        mimeType: file.type || "application/octet-stream",
        isImage: isImg,
        isVideo: isVid,
        previewUrl: isImg ? this.deps.createPreviewUrl(file) : null,
        status: "queued",
        progress: 0,
        error: null,
        stagedId: null,
      };
    });

    const job: InternalJob = {
      id: jobId,
      token: input.token,
      conversationId: input.conversationId,
      caption: input.caption?.trim() || undefined,
      replyTo: input.replyTo ?? null,
      ...(input.threadRootId ? { threadRootId: input.threadRootId } : {}),
      photoQuality: input.photoQuality,
      createdAt: new Date().toISOString(),
      status: "queued",
      error: null,
      files: queuedFiles,
      fileControllers: new Map(),
      commitController: null,
      cancelled: false,
      failedDuringCommit: false,
    };

    this.jobs.push(job);
    this.emit();
    this.kickProcessor();
    return jobId;
  }

  cancelFile(jobId: string, fileId: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || job.cancelled) return;

    const idx = job.files.findIndex((f) => f.id === fileId);
    if (idx === -1) return;

    const [removed] = job.files.splice(idx, 1);
    if (!removed) return;

    const ctrl = job.fileControllers.get(fileId);
    if (ctrl) {
      job.fileControllers.delete(fileId);
      ctrl.abort();
    }

    if (removed.stagedId) {
      const stagedId = removed.stagedId;
      void this.deps.cancelStaged(job.token, job.conversationId, stagedId).catch(() => {});
    }
    this.revokeFilePreview(removed);

    if (job.files.length === 0) {
      this.removeJobInternal(job);
      this.emit();
      this.kickProcessor();
      return;
    }

    // If the job had failed only because of this removed file, resume/commit it automatically.
    // If the failure happened during commit, reset staged items so remaining files re-upload cleanly.
    if (job.status === "error" && job.files.every((f) => f.status !== "error")) {
      if (job.failedDuringCommit) {
        for (const file of job.files) {
          if (file.status === "uploaded") {
            this.resetFileForReupload(job, file);
          }
        }
        job.failedDuringCommit = false;
      }
      job.status = "queued";
      job.error = null;
      this.emit();
      this.kickProcessor();
      return;
    }

    this.emit();
  }

  cancelJob(jobId: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return;
    this.removeJobInternal(job);
    this.emit();
    this.kickProcessor();
  }

  cancelAll(conversationId?: string): void {
    const targets = conversationId
      ? this.jobs.filter((j) => j.conversationId === conversationId)
      : [...this.jobs];
    if (targets.length === 0) return;

    for (const job of targets) {
      this.removeJobInternal(job);
    }
    this.emit();
    this.kickProcessor();
  }

  retryJob(jobId: string): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job || job.cancelled || job.status === "uploading" || job.status === "committing") {
      return;
    }

    const resetUploadedAfterCommitError =
      job.failedDuringCommit ||
      (job.status === "error" &&
        job.files.length > 0 &&
        job.files.every((f) => f.status === "uploaded"));

    for (const file of job.files) {
      if (
        file.status === "error" ||
        (resetUploadedAfterCommitError && file.status === "uploaded")
      ) {
        this.resetFileForReupload(job, file);
      }
    }
    job.failedDuringCommit = false;
    job.status = "queued";
    job.error = null;
    this.emit();
    this.kickProcessor();
  }

  private resetFileForReupload(job: InternalJob, file: QueuedUploadFile): void {
    const stagedId = file.stagedId;
    if (stagedId) {
      void this.deps.cancelStaged(job.token, job.conversationId, stagedId).catch(() => {});
    }
    file.status = "queued";
    file.progress = 0;
    file.error = null;
    file.stagedId = null;
  }

  private removeJobInternal(job: InternalJob): void {
    job.cancelled = true;
    for (const ctrl of job.fileControllers.values()) {
      ctrl.abort();
    }
    job.fileControllers.clear();
    if (job.commitController) {
      job.commitController.abort();
      job.commitController = null;
    }
    for (const file of job.files) {
      if (file.stagedId) {
        const stagedId = file.stagedId;
        void this.deps.cancelStaged(job.token, job.conversationId, stagedId).catch(() => {});
        file.stagedId = null;
      }
      this.revokeFilePreview(file);
    }
    this.jobs = this.jobs.filter((j) => j.id !== job.id);
    if (this.activeJobId === job.id) {
      this.activeJobId = null;
    }
  }

  private kickProcessor(): void {
    if (this.processingLoopActive) return;
    this.processingLoopActive = true;
    void this.processQueue().finally(() => {
      this.processingLoopActive = false;
      if (this.jobs.some((j) => j.status === "queued")) {
        this.kickProcessor();
      }
    });
  }

  private async processQueue(): Promise<void> {
    while (true) {
      const nextJob = this.jobs.find((j) => !j.cancelled && j.status === "queued");
      if (!nextJob) {
        this.activeJobId = null;
        return;
      }
      this.activeJobId = nextJob.id;
      await this.runJob(nextJob);
      if (this.activeJobId === nextJob.id) {
        this.activeJobId = null;
      }
    }
  }

  private async runJob(job: InternalJob): Promise<void> {
    if (job.cancelled || job.files.length === 0) return;

    job.status = "uploading";
    job.error = null;
    job.failedDuringCommit = false;
    this.emit();

    const uploadSingleFile = async (fileItem: QueuedUploadFile): Promise<void> => {
      if (job.cancelled || !job.files.includes(fileItem)) return;
      if (fileItem.status === "uploaded" && fileItem.stagedId) return;

      const controller = new AbortController();
      job.fileControllers.set(fileItem.id, controller);

      try {
        fileItem.status = "preparing";
        fileItem.progress = 0;
        fileItem.error = null;
        this.emit();

        const prepared = await this.deps.prepareFile(fileItem.file, job.photoQuality);
        if (controller.signal.aborted || job.cancelled || !job.files.includes(fileItem)) {
          return;
        }

        fileItem.status = "uploading";
        fileItem.sizeBytes = prepared.size;
        fileItem.mimeType = prepared.type || fileItem.mimeType;
        this.emit();

        let lastProgress = -1;
        const { staged } = await this.deps.stageFile(job.token, job.conversationId, prepared, {
          signal: controller.signal,
          ...(job.threadRootId ? { threadRootId: job.threadRootId } : {}),
          onProgress: (pct) => {
            if (controller.signal.aborted || job.cancelled) return;
            const clamped = Math.max(0, Math.min(99, Math.round(pct)));
            if (clamped !== lastProgress) {
              lastProgress = clamped;
              fileItem.progress = clamped;
              this.emit();
            }
          },
        });

        if (controller.signal.aborted || job.cancelled || !job.files.includes(fileItem)) {
          void this.deps.cancelStaged(job.token, job.conversationId, staged.id).catch(() => {});
          return;
        }

        fileItem.stagedId = staged.id;
        fileItem.status = "uploaded";
        fileItem.progress = 100;
        fileItem.error = null;
        this.emit();
      } catch (err) {
        if (
          controller.signal.aborted ||
          job.cancelled ||
          !job.files.includes(fileItem) ||
          isAbortLikeError(err)
        ) {
          return;
        }
        fileItem.status = "error";
        fileItem.error = err instanceof Error ? err.message : "Не удалось загрузить файл";
        this.emit();
      } finally {
        job.fileControllers.delete(fileItem.id);
      }
    };

    // Process files in this job with bounded concurrency
    const worker = async (): Promise<void> => {
      while (!job.cancelled) {
        const nextFile = job.files.find((f) => f.status === "queued");
        if (!nextFile) return;
        // Mark as preparing synchronously before awaiting so no other worker picks it
        nextFile.status = "preparing";
        await uploadSingleFile(nextFile);
      }
    };

    const workerCount = Math.min(this.maxConcurrentFiles, Math.max(1, job.files.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    if (job.cancelled || job.files.length === 0) {
      return;
    }

    const failedFile = job.files.find((f) => f.status === "error");
    if (failedFile) {
      job.failedDuringCommit = false;
      job.status = "error";
      job.error = failedFile.error || "Не удалось загрузить один или несколько файлов";
      this.emit();
      return;
    }

    const stagedIds = job.files
      .map((f) => f.stagedId)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    if (stagedIds.length === 0) {
      this.removeJobInternal(job);
      this.emit();
      return;
    }

    job.status = "committing";
    job.error = null;
    const commitController = new AbortController();
    job.commitController = commitController;
    this.emit();

    try {
      const res = await this.deps.commitStaged(
        job.token,
        job.conversationId,
        {
          stagedIds,
          caption: job.caption,
          replyToId: job.replyTo?.id,
          ...(job.threadRootId ? { threadRootId: job.threadRootId } : {}),
        },
        commitController.signal,
      );

      if (job.cancelled) return;

      // Clear stagedIds so removeJobInternal does not delete committed attachments
      for (const file of job.files) {
        file.stagedId = null;
        this.revokeFilePreview(file);
      }
      this.jobs = this.jobs.filter((j) => j.id !== job.id);
      job.commitController = null;
      this.emit();
      this.emitCommitted(job.conversationId, res.message);
    } catch (err) {
      job.commitController = null;
      if (job.cancelled || commitController.signal.aborted || isAbortLikeError(err)) {
        return;
      }
      job.failedDuringCommit = true;
      job.status = "error";
      job.error = err instanceof Error ? err.message : "Не удалось завершить отправку файлов";
      this.emit();
    }
  }
}

export const chatUploadQueue = new ChatUploadQueueManager({
  prepareFile: (file, quality) => prepareFileForUpload(file, quality),
  stageFile: (token, conversationId, file, options) =>
    api.stageMessageAttachment(token, conversationId, file, options),
  cancelStaged: (token, conversationId, stagedId) =>
    api.cancelStagedAttachment(token, conversationId, stagedId),
  commitStaged: (token, conversationId, body, signal) =>
    api.commitStagedAttachments(token, conversationId, body, signal),
  createPreviewUrl: (file) =>
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
      ? URL.createObjectURL(file)
      : null,
  revokePreviewUrl: (url) => {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(url);
    }
  },
});
