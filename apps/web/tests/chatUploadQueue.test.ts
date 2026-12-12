import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessageDTO } from "@lsm/shared/client";
import { UploadAbortedError } from "../src/api.ts";
import {
  ChatUploadQueueManager,
  computeQueueOverallProgress,
  computeUploadJobProgress,
} from "../src/lib/chatUploadQueue.ts";

const makeFakeFile = (name: string, sizeBytes: number, type = "application/pdf") =>
  new File([new Uint8Array(sizeBytes)], name, { type });
function makeDeferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (r?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const makeFakeMessage = (
  id: string,
  conversationId: string,
  fileCount: number,
): ChatMessageDTO => ({
  id,
  conversationId,
  senderId: "user-1",
  senderName: "Tester",
  senderRole: "employee",
  type: "file",
  content: `Files (${fileCount})`,
  replyToId: null,
  replyTo: null,
  forwardedFrom: null,
  editedAt: null,
  deletedAt: null,
  createdAt: new Date().toISOString(),
  attachments: [],
  reactions: [],
  pinnedAt: null,
  personalPinnedAt: null,
  linkPreviews: [],
  poll: null,
});
const flushMicrotasks = () => new Promise<void>((r) => setTimeout(r, 10));
type Staged = {
  staged: { id: string; fileName: string; mimeType: string; sizeBytes: number; kind: "file" };
};

test("ChatUploadQueueManager: uploads multiple files with per-file progress and commits once", async () => {
  const stageCalls: Array<{
    fileName: string;
    onProgress?: (pct: number) => void;
    deferred: ReturnType<typeof makeDeferred<Staged>>;
  }> = [];
  const committedPayloads: Array<{ stagedIds: string[]; caption?: string }> = [];
  const committedEvents: Array<{ conversationId: string; messageId: string }> = [];
  const queue = new ChatUploadQueueManager({
    maxConcurrentFilesPerJob: 2,
    prepareFile: async (f) => f,
    createPreviewUrl: () => null,
    revokePreviewUrl: () => {},
    cancelStaged: async () => ({ ok: true }),
    stageFile: async (_t, _c, file, opts) => {
      const d = makeDeferred<Staged>();
      stageCalls.push({ fileName: file.name, onProgress: opts?.onProgress, deferred: d });
      return d.promise;
    },
    commitStaged: async (_t, convId, body) => {
      committedPayloads.push({ stagedIds: body.stagedIds, caption: body.caption });
      return { message: makeFakeMessage("msg-1", convId, body.stagedIds.length) };
    },
  });
  queue.subscribeCommitted((convId, msg) =>
    committedEvents.push({ conversationId: convId, messageId: msg.id }),
  );
  const jobId = queue.enqueue({
    token: "tok",
    conversationId: "conv-1",
    files: [makeFakeFile("a.pdf", 1000), makeFakeFile("b.pdf", 1000)],
    caption: "Two docs",
    photoQuality: "fast",
  });
  assert.ok(jobId);
  await flushMicrotasks();
  assert.equal(stageCalls.length, 2);
  stageCalls[0]!.onProgress?.(50);
  stageCalls[1]!.onProgress?.(20);
  const snapMid = queue.getSnapshot();
  assert.equal(snapMid.length, 1);
  assert.equal(snapMid[0]!.files[0]!.progress, 50);
  assert.equal(snapMid[0]!.files[1]!.progress, 20);
  assert.equal(computeUploadJobProgress(snapMid[0]!), 35);
  assert.equal(computeQueueOverallProgress(snapMid), 35);
  stageCalls[0]!.deferred.resolve({
    staged: {
      id: "staged-a",
      fileName: "a.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1000,
      kind: "file",
    },
  });
  stageCalls[1]!.deferred.resolve({
    staged: {
      id: "staged-b",
      fileName: "b.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1000,
      kind: "file",
    },
  });
  await flushMicrotasks();
  assert.equal(queue.getSnapshot().length, 0);
  assert.deepEqual(committedPayloads, [
    { stagedIds: ["staged-a", "staged-b"], caption: "Two docs" },
  ]);
  assert.deepEqual(committedEvents, [{ conversationId: "conv-1", messageId: "msg-1" }]);
});

test("ChatUploadQueueManager: cancelling one file aborts only that file and commits remaining files", async () => {
  const stageCalls: Array<{
    fileName: string;
    signal?: AbortSignal;
    deferred: ReturnType<typeof makeDeferred<Staged>>;
  }> = [];
  const cancelledStagedIds: string[] = [];
  const committedPayloads: string[][] = [];
  const queue = new ChatUploadQueueManager({
    maxConcurrentFilesPerJob: 2,
    prepareFile: async (f) => f,
    createPreviewUrl: () => null,
    revokePreviewUrl: () => {},
    stageFile: async (_t, _c, file, opts) => {
      const d = makeDeferred<Staged>();
      opts?.signal?.addEventListener("abort", () => d.reject(new UploadAbortedError()));
      stageCalls.push({ fileName: file.name, signal: opts?.signal, deferred: d });
      return d.promise;
    },
    cancelStaged: async (_t, _c, id) => {
      cancelledStagedIds.push(id);
      return { ok: true };
    },
    commitStaged: async (_t, convId, body) => {
      committedPayloads.push(body.stagedIds);
      return { message: makeFakeMessage("msg-partial", convId, body.stagedIds.length) };
    },
  });
  const jobId = queue.enqueue({
    token: "tok",
    conversationId: "conv-1",
    files: [
      makeFakeFile("keep1.pdf", 500),
      makeFakeFile("drop.pdf", 500),
      makeFakeFile("keep2.pdf", 500),
    ],
    photoQuality: "fast",
  })!;
  await flushMicrotasks();
  assert.equal(stageCalls.length, 2);
  stageCalls[0]!.deferred.resolve({
    staged: {
      id: "staged-keep1",
      fileName: "keep1.pdf",
      mimeType: "application/pdf",
      sizeBytes: 500,
      kind: "file",
    },
  });
  await flushMicrotasks();
  queue.cancelFile(jobId, queue.getSnapshot()[0]!.files.find((f) => f.fileName === "drop.pdf")!.id);
  assert.equal(stageCalls[1]!.signal?.aborted, true);
  await flushMicrotasks();
  const keep2Call = stageCalls.find((c) => c.fileName === "keep2.pdf");
  assert.ok(keep2Call);
  keep2Call.deferred.resolve({
    staged: {
      id: "staged-keep2",
      fileName: "keep2.pdf",
      mimeType: "application/pdf",
      sizeBytes: 500,
      kind: "file",
    },
  });
  await flushMicrotasks();
  assert.equal(queue.getSnapshot().length, 0);
  assert.deepEqual(committedPayloads, [["staged-keep1", "staged-keep2"]]);
  assert.deepEqual(cancelledStagedIds, []);
});

test("ChatUploadQueueManager: cancelAll aborts active uploads, cleans up staged files, and clears queued messages", async () => {
  const stageCalls: Array<{
    fileName: string;
    signal?: AbortSignal;
    deferred: ReturnType<typeof makeDeferred<Staged>>;
  }> = [];
  const cancelledStagedIds: string[] = [];
  let commitCount = 0;
  const queue = new ChatUploadQueueManager({
    maxConcurrentFilesPerJob: 2,
    prepareFile: async (f) => f,
    createPreviewUrl: () => null,
    revokePreviewUrl: () => {},
    stageFile: async (_t, _c, file, opts) => {
      const d = makeDeferred<Staged>();
      opts?.signal?.addEventListener("abort", () => d.reject(new UploadAbortedError()));
      stageCalls.push({ fileName: file.name, signal: opts?.signal, deferred: d });
      return d.promise;
    },
    cancelStaged: async (_t, _c, id) => {
      cancelledStagedIds.push(id);
      return { ok: true };
    },
    commitStaged: async (_t, convId, body) => {
      commitCount += 1;
      return { message: makeFakeMessage("never", convId, body.stagedIds.length) };
    },
  });
  queue.enqueue({
    token: "tok",
    conversationId: "conv-1",
    files: [makeFakeFile("m1-f1.pdf", 500), makeFakeFile("m1-f2.pdf", 500)],
    photoQuality: "fast",
  });
  queue.enqueue({
    token: "tok",
    conversationId: "conv-1",
    files: [makeFakeFile("m2-f1.pdf", 500)],
    photoQuality: "fast",
  });
  await flushMicrotasks();
  assert.equal(queue.getSnapshot().length, 2);
  assert.equal(queue.getSnapshot()[0]!.status, "uploading");
  assert.equal(queue.getSnapshot()[1]!.status, "queued");
  stageCalls[0]!.deferred.resolve({
    staged: {
      id: "staged-m1-f1",
      fileName: "m1-f1.pdf",
      mimeType: "application/pdf",
      sizeBytes: 500,
      kind: "file",
    },
  });
  await flushMicrotasks();
  queue.cancelAll();
  await flushMicrotasks();
  assert.equal(queue.getSnapshot().length, 0);
  assert.equal(stageCalls[1]!.signal?.aborted, true);
  assert.deepEqual(cancelledStagedIds, ["staged-m1-f1"]);
  assert.equal(commitCount, 0);
});

test("ChatUploadQueueManager: cancelling a failed file auto-commits remaining already-staged files", async () => {
  const committedPayloads: string[][] = [];
  const queue = new ChatUploadQueueManager({
    maxConcurrentFilesPerJob: 2,
    prepareFile: async (f) => f,
    createPreviewUrl: () => null,
    revokePreviewUrl: () => {},
    cancelStaged: async () => ({ ok: true }),
    stageFile: async (_t, _c, file) => {
      if (file.name === "bad.pdf") throw new Error("File too large");
      return {
        staged: {
          id: "staged-good",
          fileName: file.name,
          mimeType: "application/pdf",
          sizeBytes: 500,
          kind: "file",
        },
      };
    },
    commitStaged: async (_t, convId, body) => {
      committedPayloads.push(body.stagedIds);
      return { message: makeFakeMessage("msg-recovered", convId, body.stagedIds.length) };
    },
  });
  const jobId = queue.enqueue({
    token: "tok",
    conversationId: "conv-1",
    files: [makeFakeFile("good.pdf", 500), makeFakeFile("bad.pdf", 500)],
    photoQuality: "fast",
  })!;
  await flushMicrotasks();
  const snapErr = queue.getSnapshot();
  assert.equal(snapErr.length, 1);
  assert.equal(snapErr[0]!.status, "error");
  assert.equal(snapErr[0]!.files[0]!.status, "uploaded");
  assert.equal(snapErr[0]!.files[1]!.status, "error");
  queue.cancelFile(jobId, snapErr[0]!.files[1]!.id);
  await flushMicrotasks();
  assert.equal(queue.getSnapshot().length, 0);
  assert.deepEqual(committedPayloads, [["staged-good"]]);
});

test("ChatUploadQueueManager: retryJob after commit failure cancels stale staged items, resets to queued, and re-uploads cleanly", async () => {
  let stageAttempt = 0;
  const stageHistory: string[] = [];
  const cancelledStagedIds: string[] = [];
  const committedPayloads: string[][] = [];
  const committedEvents: string[] = [];
  const sawQueuedResetOnRetry: Array<{
    status: string;
    progress: number;
    stagedId: string | null;
  }> = [];
  const queue = new ChatUploadQueueManager({
    maxConcurrentFilesPerJob: 2,
    prepareFile: async (f) => f,
    createPreviewUrl: () => null,
    revokePreviewUrl: () => {},
    stageFile: async (_t, _c, file) => {
      stageAttempt += 1;
      stageHistory.push(file.name);
      return {
        staged: {
          id: `staged-${file.name}-${stageAttempt}`,
          fileName: file.name,
          mimeType: "application/pdf",
          sizeBytes: file.size,
          kind: "file",
        },
      };
    },
    cancelStaged: async (_t, _c, id) => {
      cancelledStagedIds.push(id);
      return { ok: true };
    },
    commitStaged: async (_t, convId, body) => {
      committedPayloads.push([...body.stagedIds]);
      if (committedPayloads.length === 1) throw new Error("Staged attachment expired");
      return { message: makeFakeMessage("msg-retried", convId, body.stagedIds.length) };
    },
  });
  queue.subscribeCommitted((_c, msg) => committedEvents.push(msg.id));
  const jobId = queue.enqueue({
    token: "tok",
    conversationId: "conv-1",
    files: [makeFakeFile("a.pdf", 400), makeFakeFile("b.pdf", 400)],
    photoQuality: "fast",
  })!;
  await flushMicrotasks();
  const snapErr = queue.getSnapshot();
  assert.equal(snapErr.length, 1);
  assert.equal(snapErr[0]!.status, "error");
  assert.equal(snapErr[0]!.error, "Staged attachment expired");
  assert.equal(snapErr[0]!.files[0]!.status, "uploaded");
  assert.equal(snapErr[0]!.files[1]!.status, "uploaded");
  assert.ok(snapErr[0]!.files[0]!.stagedId);
  assert.ok(snapErr[0]!.files[1]!.stagedId);
  const staleStagedIds = snapErr[0]!.files.map((f) => f.stagedId!);
  let captureNextEmit = true;
  const unsub = queue.subscribe(() => {
    if (!captureNextEmit) return;
    captureNextEmit = false;
    for (const f of queue.getSnapshot()[0]?.files ?? [])
      sawQueuedResetOnRetry.push({ status: f.status, progress: f.progress, stagedId: f.stagedId });
  });
  queue.retryJob(jobId);
  unsub();
  assert.deepEqual(sawQueuedResetOnRetry, [
    { status: "queued", progress: 0, stagedId: null },
    { status: "queued", progress: 0, stagedId: null },
  ]);
  assert.deepEqual(cancelledStagedIds, staleStagedIds);
  await flushMicrotasks();
  assert.equal(queue.getSnapshot().length, 0);
  assert.equal(stageHistory.length, 4);
  assert.equal(committedPayloads.length, 2);
  assert.notDeepEqual(committedPayloads[1], committedPayloads[0]);
  assert.deepEqual(committedEvents, ["msg-retried"]);
});

test("ChatUploadQueueManager: cancelFile after commit failure cancels remaining stale staged items and re-uploads cleanly", async () => {
  let stageAttempt = 0;
  const cancelledStagedIds: string[] = [];
  const committedPayloads: string[][] = [];
  const queue = new ChatUploadQueueManager({
    maxConcurrentFilesPerJob: 2,
    prepareFile: async (f) => f,
    createPreviewUrl: () => null,
    revokePreviewUrl: () => {},
    stageFile: async (_t, _c, file) => {
      stageAttempt += 1;
      return {
        staged: {
          id: `staged-${file.name}-${stageAttempt}`,
          fileName: file.name,
          mimeType: "application/pdf",
          sizeBytes: file.size,
          kind: "file",
        },
      };
    },
    cancelStaged: async (_t, _c, id) => {
      cancelledStagedIds.push(id);
      return { ok: true };
    },
    commitStaged: async (_t, convId, body) => {
      committedPayloads.push([...body.stagedIds]);
      if (committedPayloads.length === 1) throw new Error("Staged attachment expired");
      return { message: makeFakeMessage("msg-recovered-commit", convId, body.stagedIds.length) };
    },
  });
  const jobId = queue.enqueue({
    token: "tok",
    conversationId: "conv-1",
    files: [makeFakeFile("keep.pdf", 400), makeFakeFile("drop.pdf", 400)],
    photoQuality: "fast",
  })!;
  await flushMicrotasks();
  const snapErr = queue.getSnapshot();
  assert.equal(snapErr.length, 1);
  assert.equal(snapErr[0]!.status, "error");
  const keepStaleId = snapErr[0]!.files[0]!.stagedId!;
  const dropFile = snapErr[0]!.files[1]!;
  queue.cancelFile(jobId, dropFile.id);
  await flushMicrotasks();
  assert.deepEqual(cancelledStagedIds, [dropFile.stagedId!, keepStaleId]);
  assert.equal(queue.getSnapshot().length, 0);
  assert.equal(committedPayloads.length, 2);
  assert.equal(committedPayloads[1]!.length, 1);
  assert.notEqual(committedPayloads[1]![0], keepStaleId);
});

test("ChatUploadQueueManager: retryJob after stage failure keeps already-uploaded files cached", async () => {
  const stageHistory: string[] = [];
  const cancelledStagedIds: string[] = [];
  const committedPayloads: string[][] = [];
  let failFlaky = true;
  const queue = new ChatUploadQueueManager({
    maxConcurrentFilesPerJob: 2,
    prepareFile: async (f) => f,
    createPreviewUrl: () => null,
    revokePreviewUrl: () => {},
    stageFile: async (_t, _c, file) => {
      stageHistory.push(file.name);
      if (file.name === "flaky.pdf" && failFlaky) throw new Error("Transient upload error");
      return {
        staged: {
          id: `staged-${file.name}`,
          fileName: file.name,
          mimeType: "application/pdf",
          sizeBytes: file.size,
          kind: "file",
        },
      };
    },
    cancelStaged: async (_t, _c, id) => {
      cancelledStagedIds.push(id);
      return { ok: true };
    },
    commitStaged: async (_t, convId, body) => {
      committedPayloads.push([...body.stagedIds]);
      return { message: makeFakeMessage("msg-partial-retry", convId, body.stagedIds.length) };
    },
  });
  const jobId = queue.enqueue({
    token: "tok",
    conversationId: "conv-1",
    files: [makeFakeFile("ok.pdf", 400), makeFakeFile("flaky.pdf", 400)],
    photoQuality: "fast",
  })!;
  await flushMicrotasks();
  const snapErr = queue.getSnapshot();
  assert.equal(snapErr[0]!.status, "error");
  assert.equal(snapErr[0]!.files[0]!.status, "uploaded");
  assert.equal(snapErr[0]!.files[1]!.status, "error");
  failFlaky = false;
  queue.retryJob(jobId);
  await flushMicrotasks();
  assert.equal(queue.getSnapshot().length, 0);
  assert.deepEqual(cancelledStagedIds, []);
  assert.deepEqual(stageHistory, ["ok.pdf", "flaky.pdf", "flaky.pdf"]);
  assert.deepEqual(committedPayloads, [["staged-ok.pdf", "staged-flaky.pdf"]]);
});
