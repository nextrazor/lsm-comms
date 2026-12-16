import { UploadAbortedError } from "./api-client.js";
import type { CommitStagedAttachmentsBody, MessageFormatDTO } from "./message-rich.js";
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
  quoteText?: string | null;
}
export interface QueuedUploadMessage<TFile = unknown, TCtx = Record<string, unknown>> {
  id: string;
  conversationId: string;
  caption?: string;
  formatting?: MessageFormatDTO | null;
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
  formatting?: MessageFormatDTO | null;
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
    options?: { onProgress?: (pct: number) => void; signal?: AbortSignal; threadRootId?: string },
  ) => Promise<{ staged: StagedAttachmentDTO }>;
  cancelStaged: (ctx: TCtx, conversationId: string, stagedId: string) => Promise<unknown>;
  commitStaged: (
    ctx: TCtx,
    conversationId: string,
    body: CommitStagedAttachmentsBody,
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
const nextLocalId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `upload-${Date.now()}-${++fallbackSeq}-${Math.random().toString(36).slice(2, 8)}`;
const clampPct = (v: number) =>
  Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 0;
const errorMessage = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

function weightedFileProgress<TFile>(
  files: Array<Pick<QueuedUploadFile<TFile>, "sizeBytes" | "status" | "progress">>,
): number {
  let totalWeight = 0;
  let weightedSum = 0;
  for (const f of files) {
    const w = Math.max(1, Number.isFinite(f.sizeBytes) && f.sizeBytes > 0 ? f.sizeBytes : 1);
    const pct =
      f.status === "uploaded"
        ? 100
        : f.status === "error" || f.status === "queued"
          ? 0
          : clampPct(f.progress);
    totalWeight += w;
    weightedSum += w * pct;
  }
  return totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;
}

export function computeUploadJobProgress<TFile, TCtx>(
  job: Pick<QueuedUploadMessage<TFile, TCtx>, "files">,
): number {
  return job.files.length === 0 ? 0 : weightedFileProgress(job.files);
}
export function computeQueueOverallProgress<TFile, TCtx>(
  jobs: Array<Pick<QueuedUploadMessage<TFile, TCtx>, "files">>,
): number {
  return weightedFileProgress(jobs.flatMap((j) => j.files));
}

const optionalJobMeta = (src: {
  caption?: string;
  formatting?: MessageFormatDTO | null;
  replyTo?: QueuedUploadReplyPreview | null;
  threadRootId?: string;
}) => ({
  ...(src.caption !== undefined ? { caption: src.caption } : {}),
  ...(src.formatting !== undefined ? { formatting: src.formatting } : {}),
  ...(src.replyTo !== undefined ? { replyTo: src.replyTo } : {}),
  ...(src.threadRootId !== undefined ? { threadRootId: src.threadRootId } : {}),
});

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
    return conversationId
      ? this.cachedSnapshot.filter((j) => j.conversationId === conversationId)
      : this.cachedSnapshot;
  }
  enqueue(input: EnqueueUploadInput<TFile, TCtx>): string {
    const id = nextLocalId();
    const files: InternalUploadFile<TFile>[] = input.files.map((file) => {
      const d = this.deps.describeFile(file);
      const mimeType = d.mimeType || "application/octet-stream";
      return {
        id: nextLocalId(),
        file,
        fileName: d.fileName || "file",
        sizeBytes: Math.max(0, d.sizeBytes || 0),
        mimeType,
        isImage: d.isImage ?? mimeType.startsWith("image/"),
        isVideo: d.isVideo ?? mimeType.startsWith("video/"),
        previewUrl: this.deps.createPreviewUrl ? this.deps.createPreviewUrl(file) : null,
        status: "queued",
        progress: 0,
        error: null,
        stagedId: null,
        abortController: null,
        cancelled: false,
      };
    });
    if (files.length === 0) return id;
    const job: InternalUploadJob<TFile, TCtx> = {
      id,
      conversationId: input.conversationId,
      ctx: input.ctx,
      createdAt: new Date().toISOString(),
      status: "queued",
      error: null,
      files,
      commitAbortController: null,
      cancelled: false,
      running: false,
      ...optionalJobMeta(input),
    };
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
      job.commitAbortController?.abort();
      job.commitAbortController = null;
      job.status = "error";
      job.error = "Состав файлов изменён во время отправки";
    }
    this.emitImmediate();
  }
  cancelJob(jobId: string): void {
    const job = this.jobs.get(jobId);
    if (job) {
      this.teardownJob(job);
      this.jobs.delete(jobId);
      this.emitImmediate();
    }
  }
  cancelAll(conversationId?: string): void {
    for (const [id, job] of Array.from(this.jobs.entries()))
      if (!conversationId || job.conversationId === conversationId) {
        this.teardownJob(job);
        this.jobs.delete(id);
      }
    this.emitImmediate();
  }
  retryJob(jobId: string): void {
    const job = this.jobs.get(jobId);
    if (
      !job ||
      job.cancelled ||
      job.running ||
      job.status === "uploading" ||
      job.status === "committing"
    )
      return;
    job.status = "queued";
    job.error = null;
    for (const f of job.files) {
      if (f.status === "uploaded" && f.stagedId) continue;
      f.status = "queued";
      f.progress = 0;
      f.error = null;
      f.cancelled = false;
      f.abortController = null;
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
      const worker = async () => {
        while (!job.cancelled) {
          const f = job.files[cursor++];
          if (!f) return;
          if (!f.cancelled && !(f.status === "uploaded" && f.stagedId))
            await this.processFile(job, f);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(concurrency, Math.max(1, job.files.length)) }, worker),
      );
      if (job.cancelled || !this.jobs.has(job.id) || job.files.length === 0) return;
      const failed = job.files.find((f) => f.status === "error" || !f.stagedId);
      if (failed) {
        job.status = "error";
        job.error = failed.error ?? "Не удалось загрузить файл";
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
          ...(job.formatting ? { formatting: job.formatting } : {}),
          ...(job.replyTo?.id ? { replyToId: job.replyTo.id } : {}),
          ...(job.replyTo?.id && job.replyTo.quoteText
            ? { replyQuote: job.replyTo.quoteText }
            : {}),
          ...(job.threadRootId ? { threadRootId: job.threadRootId } : {}),
        },
        commitAbort.signal,
      );
      if (job.cancelled || commitAbort.signal.aborted || !this.jobs.has(job.id)) {
        for (const sid of stagedIds)
          void this.deps.cancelStaged(job.ctx, job.conversationId, sid).catch(() => undefined);
        return;
      }
      this.jobs.delete(job.id);
      for (const f of job.files)
        if (f.previewUrl && this.deps.revokePreviewUrl) this.deps.revokePreviewUrl(f.previewUrl);
      this.emitImmediate();
      for (const l of this.committedListeners)
        l({ jobId: job.id, conversationId: job.conversationId, message: result.message });
    } catch (err) {
      if (
        job.cancelled ||
        err instanceof UploadAbortedError ||
        job.commitAbortController?.signal.aborted
      )
        return;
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
  private async processFile(
    job: InternalUploadJob<TFile, TCtx>,
    file: InternalUploadFile<TFile>,
  ): Promise<void> {
    const abortController = new AbortController();
    file.abortController = abortController;
    try {
      let target = file.file;
      if (this.deps.prepareFile) {
        file.status = "preparing";
        file.error = null;
        this.emitImmediate();
        target = await this.deps.prepareFile(file.file, job.ctx);
        if (job.cancelled || file.cancelled || abortController.signal.aborted) return;
        const d = this.deps.describeFile(target);
        file.file = target;
        file.fileName = d.fileName || file.fileName;
        file.sizeBytes = Math.max(0, d.sizeBytes || file.sizeBytes);
        file.mimeType = d.mimeType || file.mimeType;
        if (d.isImage !== undefined) file.isImage = d.isImage;
        if (d.isVideo !== undefined) file.isVideo = d.isVideo;
      }
      if (job.cancelled || file.cancelled || abortController.signal.aborted) return;
      file.status = "uploading";
      file.progress = 0;
      file.error = null;
      this.emitImmediate();
      const { staged } = await this.deps.stageFile(job.ctx, job.conversationId, target, {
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
      if (
        job.cancelled ||
        file.cancelled ||
        abortController.signal.aborted ||
        err instanceof UploadAbortedError
      )
        return;
      file.status = "error";
      file.error = errorMessage(err, "Не удалось загрузить файл");
      this.emitImmediate();
    } finally {
      file.abortController = null;
    }
  }
  private cleanupSingleFile(
    job: InternalUploadJob<TFile, TCtx>,
    file: InternalUploadFile<TFile>,
  ): void {
    file.cancelled = true;
    file.abortController?.abort();
    file.abortController = null;
    if (file.stagedId) {
      const sid = file.stagedId;
      file.stagedId = null;
      void this.deps.cancelStaged(job.ctx, job.conversationId, sid).catch(() => undefined);
    }
    if (file.previewUrl && this.deps.revokePreviewUrl) this.deps.revokePreviewUrl(file.previewUrl);
  }
  private teardownJob(job: InternalUploadJob<TFile, TCtx>): void {
    job.cancelled = true;
    job.commitAbortController?.abort();
    job.commitAbortController = null;
    for (const f of job.files) this.cleanupSingleFile(job, f);
  }
  private buildSnapshot(): QueuedUploadMessage<TFile, TCtx>[] {
    return Array.from(this.jobs.values()).map((j) => ({
      id: j.id,
      conversationId: j.conversationId,
      ctx: j.ctx,
      createdAt: j.createdAt,
      status: j.status,
      error: j.error,
      ...optionalJobMeta(j),
      files: j.files.map(({ abortController: _a, cancelled: _c, ...pub }) => pub),
    }));
  }
  private emitImmediate(): void {
    if (this.progressTimer) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    this.lastEmitAt = Date.now();
    this.cachedSnapshot = this.buildSnapshot();
    for (const l of this.listeners) l(this.cachedSnapshot);
  }
  private scheduleProgressEmit(): void {
    const throttleMs = this.deps.progressThrottleMs ?? 150;
    const elapsed = Date.now() - this.lastEmitAt;
    if (elapsed >= throttleMs) {
      this.emitImmediate();
      return;
    }
    if (this.progressTimer) return;
    this.progressTimer = setTimeout(
      () => {
        this.progressTimer = null;
        this.emitImmediate();
      },
      Math.max(10, throttleMs - elapsed),
    );
    (this.progressTimer as { unref?: () => void }).unref?.();
  }
}
