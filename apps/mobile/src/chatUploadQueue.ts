import { mobileApi, MobileUploadAbortedError, type MobileStagedAttachmentDTO } from "./api";
import type { ChatMessageDTO } from "./types";

export type MobileUploadFileStatus = "queued" | "uploading" | "uploaded" | "error";
export type MobileUploadJobStatus = "queued" | "uploading" | "committing" | "error";

export interface MobilePickedFileInput {
  uri: string;
  name: string;
  type: string;
  sizeBytes?: number;
}

export interface MobileQueuedUploadFile {
  id: string;
  uri: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  isVideo: boolean;
  status: MobileUploadFileStatus;
  progress: number;
  error: string | null;
  stagedId: string | null;
}

export interface MobileQueuedReplyPreview {
  id: string;
  senderName: string;
  content: string;
  type: string;
}

export interface MobileQueuedUploadMessage {
  id: string;
  conversationId: string;
  threadRootId?: string;
  caption?: string;
  replyTo?: MobileQueuedReplyPreview | null;
  createdAt: string;
  status: MobileUploadJobStatus;
  error: string | null;
  files: MobileQueuedUploadFile[];
}

export interface MobileEnqueueUploadInput {
  serverUrl: string;
  token: string;
  conversationId: string;
  threadRootId?: string;
  files: MobilePickedFileInput[];
  caption?: string;
  replyTo?: MobileQueuedReplyPreview | null;
}

interface MobileUploadQueueDeps {
  stageFile: (
    baseUrl: string,
    token: string,
    conversationId: string,
    file: { uri: string; name: string; type: string },
    options?: { onProgress?: (pct: number) => void; signal?: AbortSignal; threadRootId?: string },
  ) => Promise<{ staged: MobileStagedAttachmentDTO }>;
  cancelStaged: (
    baseUrl: string,
    token: string,
    conversationId: string,
    stagedId: string,
  ) => Promise<unknown>;
  commitStaged: (
    baseUrl: string,
    token: string,
    conversationId: string,
    body: { stagedIds: string[]; caption?: string; replyToId?: string; threadRootId?: string },
    signal?: AbortSignal,
  ) => Promise<{ message: ChatMessageDTO }>;
  maxConcurrentFilesPerJob?: number;
}

interface InternalMobileJob extends MobileQueuedUploadMessage {
  serverUrl: string;
  token: string;
  fileControllers: Map<string, AbortController>;
  commitController: AbortController | null;
  cancelled: boolean;
  failedAtCommit: boolean;
}

type QueueListener = () => void;
type CommittedListener = (conversationId: string, message: ChatMessageDTO) => void;

let seq = 0;
function nextMobileId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now()}-${seq}`;
}

function isAbortLikeError(err: unknown): boolean {
  if (err instanceof MobileUploadAbortedError) return true;
  if (err instanceof Error && err.name === "AbortError") return true;
  return false;
}

export function computeMobileJobProgress(job: MobileQueuedUploadMessage): number {
  if (job.files.length === 0) return 0;
  let totalWeight = 0;
  let loadedWeight = 0;
  for (const f of job.files) {
    const weight = Math.max(1, f.sizeBytes || 1);
    totalWeight += weight;
    const pct = f.status === "uploaded" ? 100 : f.status === "error" ? 0 : f.progress;
    loadedWeight += (weight * Math.max(0, Math.min(100, pct))) / 100;
  }
  if (totalWeight === 0) return 0;
  return Math.min(100, Math.round((loadedWeight / totalWeight) * 100));
}

export function computeMobileQueueProgress(jobs: MobileQueuedUploadMessage[]): number {
  let totalWeight = 0;
  let loadedWeight = 0;
  for (const job of jobs) {
    for (const f of job.files) {
      const weight = Math.max(1, f.sizeBytes || 1);
      totalWeight += weight;
      const pct = f.status === "uploaded" ? 100 : f.status === "error" ? 0 : f.progress;
      loadedWeight += (weight * Math.max(0, Math.min(100, pct))) / 100;
    }
  }
  if (totalWeight === 0) return 0;
  return Math.min(100, Math.round((loadedWeight / totalWeight) * 100));
}

export class MobileChatUploadQueueManager {
  private readonly deps: MobileUploadQueueDeps;
  private readonly maxConcurrentFiles: number;
  private jobs: InternalMobileJob[] = [];
  private snapshot: MobileQueuedUploadMessage[] = [];
  private listeners = new Set<QueueListener>();
  private committedListeners = new Set<CommittedListener>();
  private processingLoopActive = false;

  constructor(deps: MobileUploadQueueDeps) {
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

  getSnapshot = (): MobileQueuedUploadMessage[] => {
    return this.snapshot;
  };

  private emit(): void {
    this.snapshot = this.jobs.map((job) => ({
      id: job.id,
      conversationId: job.conversationId,
      threadRootId: job.threadRootId,
      caption: job.caption,
      replyTo: job.replyTo,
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

  enqueue(input: MobileEnqueueUploadInput): string | null {
    const cleanFiles = input.files.slice(0, 10);
    if (cleanFiles.length === 0) return null;

    const jobId = nextMobileId("m-upload-msg");
    const queuedFiles: MobileQueuedUploadFile[] = cleanFiles.map((file) => {
      const mime = (file.type || "application/octet-stream").toLowerCase();
      return {
        id: nextMobileId("m-upload-file"),
        uri: file.uri,
        fileName: file.name || "file",
        mimeType: mime,
        sizeBytes: file.sizeBytes ?? 0,
        isImage: mime.startsWith("image/"),
        isVideo: mime.startsWith("video/"),
        status: "queued",
        progress: 0,
        error: null,
        stagedId: null,
      };
    });

    const job: InternalMobileJob = {
      id: jobId,
      serverUrl: input.serverUrl,
      token: input.token,
      conversationId: input.conversationId,
      threadRootId: input.threadRootId,
      caption: input.caption?.trim() || undefined,
      replyTo: input.replyTo ?? null,
      createdAt: new Date().toISOString(),
      status: "queued",
      error: null,
      files: queuedFiles,
      fileControllers: new Map(),
      commitController: null,
      cancelled: false,
      failedAtCommit: false,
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
      void this.deps
        .cancelStaged(job.serverUrl, job.token, job.conversationId, stagedId)
        .catch(() => {});
    }

    if (job.files.length === 0) {
      this.removeJobInternal(job);
      this.emit();
      this.kickProcessor();
      return;
    }

    if (job.status === "error" && job.files.every((f) => f.status !== "error")) {
      if (job.failedAtCommit) {
        for (const file of job.files) {
          if (file.status === "uploaded") {
            if (file.stagedId) {
              const deadStagedId = file.stagedId;
              void this.deps
                .cancelStaged(job.serverUrl, job.token, job.conversationId, deadStagedId)
                .catch(() => {});
            }
            file.status = "queued";
            file.progress = 0;
            file.error = null;
            file.stagedId = null;
          }
        }
        job.failedAtCommit = false;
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
    if (!job || job.cancelled) return;

    const resetUploadedForReupload =
      job.failedAtCommit ||
      (job.status === "error" && job.files.every((f) => f.status !== "error"));

    for (const file of job.files) {
      if (file.status === "error" || (resetUploadedForReupload && file.status === "uploaded")) {
        if (resetUploadedForReupload && file.stagedId) {
          const deadStagedId = file.stagedId;
          void this.deps
            .cancelStaged(job.serverUrl, job.token, job.conversationId, deadStagedId)
            .catch(() => {});
        }
        file.status = "queued";
        file.progress = 0;
        file.error = null;
        file.stagedId = null;
      }
    }
    job.failedAtCommit = false;
    job.status = "queued";
    job.error = null;
    this.emit();
    this.kickProcessor();
  }

  private removeJobInternal(job: InternalMobileJob): void {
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
        void this.deps
          .cancelStaged(job.serverUrl, job.token, job.conversationId, stagedId)
          .catch(() => {});
        file.stagedId = null;
      }
    }
    this.jobs = this.jobs.filter((j) => j.id !== job.id);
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
      if (!nextJob) return;
      await this.runJob(nextJob);
    }
  }

  private async runJob(job: InternalMobileJob): Promise<void> {
    if (job.cancelled || job.files.length === 0) return;

    job.failedAtCommit = false;
    job.status = "uploading";
    job.error = null;
    this.emit();

    const uploadSingleFile = async (fileItem: MobileQueuedUploadFile): Promise<void> => {
      if (job.cancelled || !job.files.includes(fileItem)) return;
      if (fileItem.status === "uploaded" && fileItem.stagedId) return;

      const controller = new AbortController();
      job.fileControllers.set(fileItem.id, controller);

      try {
        fileItem.status = "uploading";
        fileItem.progress = 0;
        fileItem.error = null;
        this.emit();

        let lastProgress = -1;
        const { staged } = await this.deps.stageFile(
          job.serverUrl,
          job.token,
          job.conversationId,
          { uri: fileItem.uri, name: fileItem.fileName, type: fileItem.mimeType },
          {
            signal: controller.signal,
            threadRootId: job.threadRootId,
            onProgress: (pct) => {
              if (controller.signal.aborted || job.cancelled) return;
              const clamped = Math.max(0, Math.min(99, Math.round(pct)));
              if (clamped !== lastProgress) {
                lastProgress = clamped;
                fileItem.progress = clamped;
                this.emit();
              }
            },
          },
        );

        if (controller.signal.aborted || job.cancelled || !job.files.includes(fileItem)) {
          void this.deps
            .cancelStaged(job.serverUrl, job.token, job.conversationId, staged.id)
            .catch(() => {});
          return;
        }

        fileItem.stagedId = staged.id;
        fileItem.sizeBytes = staged.sizeBytes || fileItem.sizeBytes;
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

    const worker = async (): Promise<void> => {
      while (!job.cancelled) {
        const nextFile = job.files.find((f) => f.status === "queued");
        if (!nextFile) return;
        nextFile.status = "uploading";
        await uploadSingleFile(nextFile);
      }
    };

    const workerCount = Math.min(this.maxConcurrentFiles, Math.max(1, job.files.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    if (job.cancelled || job.files.length === 0) return;

    const failedFile = job.files.find((f) => f.status === "error");
    if (failedFile) {
      job.status = "error";
      job.error = failedFile.error || "Не удалось загрузить файл";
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
        job.serverUrl,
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

      for (const file of job.files) {
        file.stagedId = null;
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
      job.failedAtCommit = true;
      job.status = "error";
      job.error = err instanceof Error ? err.message : "Не удалось завершить отправку файлов";
      this.emit();
    }
  }
}

export const mobileChatUploadQueue = new MobileChatUploadQueueManager({
  stageFile: (baseUrl, token, conversationId, file, options) =>
    mobileApi.stageAttachment(baseUrl, token, conversationId, file, options),
  cancelStaged: (baseUrl, token, conversationId, stagedId) =>
    mobileApi.cancelStagedAttachment(baseUrl, token, conversationId, stagedId),
  commitStaged: (baseUrl, token, conversationId, body, signal) =>
    mobileApi.commitStagedAttachments(baseUrl, token, conversationId, body, signal),
});
