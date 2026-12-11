import { UploadAbortedError } from "./api-client.js";
import type { ChatMessageDTO, StagedAttachmentDTO } from "./types.js";

export type UploadFileStatus = "queued" | "preparing" | "uploading" | "uploaded" | "error";
export type UploadJobStatus = "queued" | "uploading" | "committing" | "error";

export interface UploadFileDescriptor {
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  isImage?: boolean;
  isVideo?: boolean;
}

export interface QueuedUploadFile<TFile = unknown> {
  id: string;
  file: TFile;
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

export interface QueuedUploadMessage<TFile = unknown, TCtx = Record<string, unknown>> {
  id: string;
  conversationId: string;
  caption?: string;
  replyTo?: QueuedUploadReplyPreview | null;
  threadRootId?: string;
  ctx: TCtx;
  createdAt: string;
  status: UploadJobStatus;
  error: string | null;
  files: QueuedUploadFile<TFile>[];
}

export interface EnqueueUploadInput<TFile, TCtx> {
  ctx: TCtx;
  conversationId: string;
  files: TFile[];
  caption?: string;
  replyTo?: QueuedUploadReplyPreview | null;
  threadRootId?: string;
}

export interface CommittedUploadEvent {
  jobId: string;
  conversationId: string;
  message: ChatMessageDTO;
}

export interface ChatUploadQueueDeps<TFile, TCtx> {
  describeFile: (file: TFile) => UploadFileDescriptor;
  prepareFile?: (file: TFile, ctx: TCtx) => Promise<TFile>;
  stageFile: (
    ctx: TCtx,
    conversationId: string,
    file: TFile,
    options?: {
      onProgress?: (pct: number) => void;
      signal?: AbortSignal;
      threadRootId?: string;
    },
  ) => Promise<{ staged: StagedAttachmentDTO }>;
  cancelStaged: (ctx: TCtx, conversationId: string, stagedId: string) => Promise<unknown>;
  commitStaged: (
    ctx: TCtx,
    conversationId: string,
    body: {
      stagedIds: string[];
      caption?: string;
      replyToId?: string;
      threadRootId?: string;
    },
    signal?: AbortSignal,
  ) => Promise<{ message: ChatMessageDTO }>;
  createPreviewUrl?: (file: TFile) => string | null;
  revokePreviewUrl?: (url: string) => void;
  maxConcurrentFilesPerJob?: number;
  progressThrottleMs?: number;
}

interface InternalUploadFile<TFile> extends QueuedUploadFile<TFile> {
  abortController: AbortController | null;
  cancelled: boolean;
}

interface InternalUploadJob<TFile, TCtx> extends QueuedUploadMessage<TFile, TCtx> {
  files: InternalUploadFile<TFile>[];
  commitAbortController: AbortController | null;
  cancelled: boolean;
  running: boolean;
}

let fallbackSeq = 0;

function nextLocalId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) return randomUuid;
  fallbackSeq += 1;
  return `upload-${Date.now()}-${fallbackSeq}-${Math.random().toString(36).slice(2, 8)}`;
}

function fileWeight(sizeBytes: number): number {
  return Math.max(1, Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 1);
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function computeUploadJobProgress<TFile, TCtx>(
  job: Pick<QueuedUploadMessage<TFile, TCtx>, "files">,
): number {
  if (job.files.length === 0) return 0;
  let totalWeight = 0;
  let weightedSum = 0;
  for (const file of job.files) {
    const w = fileWeight(file.sizeBytes);
    const pct = file.status === "uploaded" ? 100 : file.status === "error" || file.status === "queued" ? 0 : clampPct(file.progress);
    totalWeight += w;
    weightedSum += w * pct;
  }
  return totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;
}

export function computeQueueOverallProgress<TFile, TCtx>(
  jobs: Array<Pick<QueuedUploadMessage<TFile, TCtx>, "files">>,
): number {
  let totalWeight = 0;
  let weightedSum = 0;
  for (const job of jobs) {
    for (const file of job.files) {
      const w = fileWeight(file.sizeBytes);
      const pct = file.status === "uploaded" ? 100 : file.status === "error" || file.status === "queued" ? 0 : clampPct(file.progress);
      totalWeight += w;
      weightedSum += w * pct;
    }
  }
  return totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;
}

export class ChatUploadQueueManager<TFile = unknown, TCtx = Record<string, unknown>> {
  private readonly deps: ChatUploadQueueDeps<TFile, TCtx>;
  private readonly jobs = new Map<string, InternalUploadJob<TFile, TCtx>>();
  private readonly listeners = new Set<(jobs: QueuedUploadMessage<TFile, TCtx>[]) => void>();
  private readonly committedListeners = new Set<(event: CommittedUploadEvent) => void>();
  private cachedSnapshot: QueuedUploadMessage<TFile, TCtx>[] = [];
  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEmitAt = 0;

  constructor(deps: ChatUploadQueueDeps<TFile, TCtx>) {
    this.deps = deps;
  }

  subscribe(listener: (jobs: QueuedUploadMessage<TFile, TCtx>[]) => void): () => void {
    this.listeners.add(listener);
    listener(this.cachedSnapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeCommitted(listener: (event: CommittedUploadEvent) => void): () => void {
    this.committedListeners.add(listener);
    return () => {
      this.committedListeners.delete(listener);
    };
  }

  getSnapshot(conversationId?: string): QueuedUploadMessage<TFile, TCtx>[] {
    if (!conversationId) return this.cachedSnapshot;
    return this.cachedSnapshot.filter((job) => job.conversationId === conversationId);
  }

  enqueue(input: EnqueueUploadInput<TFile, TCtx>): string {
    const id = nextLocalId();
    const files: InternalUploadFile<TFile>[] = input.files.map((file) => {
      const desc = this.deps.describeFile(file);
      const mimeType = desc.mimeType || "application/octet-stream";
      return {
        id: nextLocalId(),
        file,
        fileName: desc.fileName || "file",
        sizeBytes: Math.max(0, desc.sizeBytes || 0),
        mimeType,
        isImage: desc.isImage ?? mimeType.startsWith("image/"),
        isVideo: desc.isVideo ?? mimeType.startsWith("video/"),
        previewUrl: this.deps.createPreviewUrl ? this.deps.createPreviewUrl(file) : null,
        status: "queued",
        progress: 0,
        error: null,
        stagedId: null,
        abortController: null,
        cancelled: false,
      };
    });

    const job: InternalUploadJob<TFile, TCtx> = {
      id,
      conversationId: input.conversationId,
      ...(input.caption !== undefined ? { caption: input.caption } : {}),
      ...(input.replyTo !== undefined ? { replyTo: input.replyTo } : {}),
      ...(input.threadRootId !== undefined ? { threadRootId: input.threadRootId } : {}),
      ctx: input.ctx,
      createdAt: new Date().toISOString(),
      status: "queued",
      error: null,
      files,
      commitAbortController: null,
      cancelled: false,
      running: false,
    };

    if (files.length === 0) return id;

    this.jobs.set(id, job);
    this.emitImmediate();
    void this.runJob(job);
    return id;
  }

  cancelFile(jobId: string, fileId: string): void {
    const job = this.jobs.get(jobId);
    if (!job || job.cancelled) return;
    const idx = job.files.findIndex((f) => f.id === fileId);
    if (idx < 0) return;
    const [file] = job.files.splice(idx, 1);
    if (!file) return;

    this.cleanupSingleFile(job, file);

    if (job.files.length === 0) {
      job.cancelled = true;
      job.commitAbortController?.abort();
      this.jobs.delete(job.id);
    } else if (job.status === "committing") {
      // Abort commit and let the user retry remaining files cleanly if needed
      job.commitAbortController?.abort();
      job.commitAbortController = null;
      job.status = "error";
      job.error = "Состав файлов изменён во время отправки";
    }
    this.emitImmediate();
  }

  cancelJob(jobId: string): void {
    const job = this.jobs.get(jobId);
    if (!job) return;
    this.teardownJob(job);
    this.jobs.delete(jobId);
    this.emitImmediate();
  }

  cancelAll(conversationId?: string): void {
    for (const [jobId, job] of Array.from(this.jobs.entries())) {
      if (conversationId && job.conversationId !== conversationId) continue;
      this.teardownJob(job);
      this.jobs.delete(jobId);
    }
    this.emitImmediate();
  }

  retryJob(jobId: string): void {
    const job = this.jobs.get(jobId);
    if (!job || job.cancelled || job.running || job.status === "uploading" || job.status === "committing") {
      return;
    }

    job.status = "queued";
    job.error = null;
    for (const file of job.files) {
      if (file.status === "uploaded" && file.stagedId) continue;
      file.status = "queued";
      file.progress = 0;
      file.error = null;
      file.cancelled = false;
      file.abortController = null;
    }

    this.emitImmediate();
    void this.runJob(job);
  }

  private async runJob(job: InternalUploadJob<TFile, TCtx>): Promise<void> {
    if (job.cancelled || job.running) return;
    job.running = true;
    job.status = "uploading";
    job.error = null;
    this.emitImmediate();

    try {
      const concurrency = Math.max(1, this.deps.maxConcurrentFilesPerJob ?? 3);
      let cursor = 0;
      const worker = async (): Promise<void> => {
        while (!job.cancelled) {
          const index = cursor;
          cursor += 1;
          const file = job.files[index];
          if (!file) return;
          if (file.cancelled || (file.status === "uploaded" && file.stagedId)) continue;
          await this.processFile(job, file);
        }
      };

      const workerCount = Math.min(concurrency, Math.max(1, job.files.length));
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      if (job.cancelled || !this.jobs.has(job.id) || job.files.length === 0) {
        return;
      }

      const failedFile = job.files.find((f) => f.status === "error" || !f.stagedId);
      if (failedFile) {
        job.status = "error";
        job.error = failedFile.error ?? "Не удалось загрузить файл";
        this.emitImmediate();
        return;
      }

      job.status = "committing";
      job.error = null;
      const commitAbort = new AbortController();
      job.commitAbortController = commitAbort;
      this.emitImmediate();

      const stagedIds = job.files.map((f) => f.stagedId).filter((id): id is string => Boolean(id));
      const result = await this.deps.commitStaged(
        job.ctx,
        job.conversationId,
        {
          stagedIds,
          ...(job.caption ? { caption: job.caption } : {}),
          ...(job.replyTo?.id ? { replyToId: job.replyTo.id } : {}),
          ...(job.threadRootId ? { threadRootId: job.threadRootId } : {}),
        },
        commitAbort.signal,
      );

      if (job.cancelled || commitAbort.signal.aborted || !this.jobs.has(job.id)) {
        for (const stagedId of stagedIds) {
          void this.deps.cancelStaged(job.ctx, job.conversationId, stagedId).catch(() => undefined);
        }
        return;
      }

      this.jobs.delete(job.id);
      for (const file of job.files) {
        if (file.previewUrl && this.deps.revokePreviewUrl) {
          this.deps.revokePreviewUrl(file.previewUrl);
        }
      }
      this.emitImmediate();
      for (const listener of this.committedListeners) {
        listener({
          jobId: job.id,
          conversationId: job.conversationId,
          message: result.message,
        });
      }
    } catch (err) {
      if (job.cancelled || err instanceof UploadAbortedError || job.commitAbortController?.signal.aborted) {
        return;
      }
      if (this.jobs.has(job.id)) {
        job.status = "error";
        job.error = errorMessage(err, "Не удалось отправить вложения");
        this.emitImmediate();
      }
    } finally {
      job.commitAbortController = null;
      job.running = false;
    }
  }

  private async processFile(job: InternalUploadJob<TFile, TCtx>, file: InternalUploadFile<TFile>): Promise<void> {
    const abortController = new AbortController();
    file.abortController = abortController;

    try {
      let uploadTarget = file.file;
      if (this.deps.prepareFile) {
        file.status = "preparing";
        file.error = null;
        this.emitImmediate();
        uploadTarget = await this.deps.prepareFile(file.file, job.ctx);
        if (job.cancelled || file.cancelled || abortController.signal.aborted) return;
        const updatedDesc = this.deps.describeFile(uploadTarget);
        file.file = uploadTarget;
        file.fileName = updatedDesc.fileName || file.fileName;
        file.sizeBytes = Math.max(0, updatedDesc.sizeBytes || file.sizeBytes);
        file.mimeType = updatedDesc.mimeType || file.mimeType;
        if (updatedDesc.isImage !== undefined) file.isImage = updatedDesc.isImage;
        if (updatedDesc.isVideo !== undefined) file.isVideo = updatedDesc.isVideo;
      }

      if (job.cancelled || file.cancelled || abortController.signal.aborted) return;

      file.status = "uploading";
      file.progress = 0;
      file.error = null;
      this.emitImmediate();

      const { staged } = await this.deps.stageFile(job.ctx, job.conversationId, uploadTarget, {
        signal: abortController.signal,
        ...(job.threadRootId !== undefined ? { threadRootId: job.threadRootId } : {}),
        onProgress: (pct) => {
          if (job.cancelled || file.cancelled || abortController.signal.aborted) return;
          const next = clampPct(pct);
          if (next !== file.progress) {
            file.progress = next;
            this.scheduleProgressEmit();
          }
        },
      });

      if (job.cancelled || file.cancelled || abortController.signal.aborted) {
        void this.deps.cancelStaged(job.ctx, job.conversationId, staged.id).catch(() => undefined);
        return;
      }

      file.status = "uploaded";
      file.progress = 100;
      file.stagedId = staged.id;
      file.error = null;
      this.emitImmediate();
    } catch (err) {
      if (job.cancelled || file.cancelled || abortController.signal.aborted || err instanceof UploadAbortedError) {
        return;
      }
      file.status = "error";
      file.error = errorMessage(err, "Не удалось загрузить файл");
      this.emitImmediate();
    } finally {
      file.abortController = null;
    }
  }

  private cleanupSingleFile(job: InternalUploadJob<TFile, TCtx>, file: InternalUploadFile<TFile>): void {
    file.cancelled = true;
    file.abortController?.abort();
    file.abortController = null;
    if (file.stagedId) {
      const stagedId = file.stagedId;
      file.stagedId = null;
      void this.deps.cancelStaged(job.ctx, job.conversationId, stagedId).catch(() => undefined);
    }
    if (file.previewUrl && this.deps.revokePreviewUrl) {
      this.deps.revokePreviewUrl(file.previewUrl);
    }
  }

  private teardownJob(job: InternalUploadJob<TFile, TCtx>): void {
    job.cancelled = true;
    job.commitAbortController?.abort();
    job.commitAbortController = null;
    for (const file of job.files) {
      this.cleanupSingleFile(job, file);
    }
  }

  private buildSnapshot(): QueuedUploadMessage<TFile, TCtx>[] {
    return Array.from(this.jobs.values()).map((job) => ({
      id: job.id,
      conversationId: job.conversationId,
      ...(job.caption !== undefined ? { caption: job.caption } : {}),
      ...(job.replyTo !== undefined ? { replyTo: job.replyTo } : {}),
      ...(job.threadRootId !== undefined ? { threadRootId: job.threadRootId } : {}),
      ctx: job.ctx,
      createdAt: job.createdAt,
      status: job.status,
      error: job.error,
      files: job.files.map((f) => ({
        id: f.id,
        file: f.file,
        fileName: f.fileName,
        sizeBytes: f.sizeBytes,
        mimeType: f.mimeType,
        isImage: f.isImage,
        isVideo: f.isVideo,
        previewUrl: f.previewUrl,
        status: f.status,
        progress: f.progress,
        error: f.error,
        stagedId: f.stagedId,
      })),
    }));
  }

  private emitImmediate(): void {
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    this.lastEmitAt = Date.now();
    this.cachedSnapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener(this.cachedSnapshot);
    }
  }

  private scheduleProgressEmit(): void {
    const throttleMs = this.deps.progressThrottleMs ?? 150;
    const elapsed = Date.now() - this.lastEmitAt;
    if (elapsed >= throttleMs) {
      this.emitImmediate();
      return;
    }
    if (this.progressTimer) return;
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      this.emitImmediate();
    }, Math.max(10, throttleMs - elapsed));
    (this.progressTimer as { unref?: () => void }).unref?.();
  }
}
