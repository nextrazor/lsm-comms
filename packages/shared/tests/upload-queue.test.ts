import assert from "node:assert/strict";
import test from "node:test";
import { UploadAbortedError } from "../src/api-client.js";
import type { ChatMessageDTO, StagedAttachmentDTO } from "../src/types.js";
import {
  ChatUploadQueueManager,
  computeQueueOverallProgress,
  computeUploadJobProgress,
  type QueuedUploadMessage,
} from "../src/upload-queue.js";

interface TestFile {
  name: string;
  size: number;
  type: string;
}
interface TestCtx {
  token: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const describeFile = (f: TestFile) => ({ fileName: f.name, sizeBytes: f.size, mimeType: f.type });
const makeMessage = (id: string, conversationId: string): ChatMessageDTO => ({
  id,
  conversationId,
  senderId: "u1",
  senderName: "Alice",
  senderRole: "employee",
  senderAvatarUrl: null,
  type: "file",
  content: "",
  replyToId: null,
  replyTo: null,
  threadRootId: null,
  reactions: [],
  poll: null,
  pinnedAt: null,
  personalPinnedAt: null,
  editedAt: null,
  deletedAt: null,
  forwardedFrom: null,
  attachments: [],
  createdAt: new Date().toISOString(),
});
const makeStaged = (id: string, file: TestFile): StagedAttachmentDTO => ({
  id,
  kind: file.type.startsWith("image/") ? "image" : "file",
  fileName: file.name,
  mimeType: file.type,
  sizeBytes: file.size,
});

test("computeUploadJobProgress & computeQueueOverallProgress weight by file sizeBytes", () => {
  const job = {
    files: [
      { status: "uploaded" as const, progress: 100, sizeBytes: 100 },
      { status: "uploading" as const, progress: 50, sizeBytes: 300 },
    ],
  } as unknown as QueuedUploadMessage<TestFile, TestCtx>;
  assert.equal(computeUploadJobProgress(job), 63);
  assert.equal(computeQueueOverallProgress([job]), 63);
  assert.equal(computeUploadJobProgress({ files: [] }), 0);
});

test("ChatUploadQueueManager completes prepare -> stage -> commit pipeline and emits committed event", async () => {
  const revoked: string[] = [];
  const preparedCalls: string[] = [];
  const committed: Array<{ jobId: string; messageId: string }> = [];
  const manager = new ChatUploadQueueManager<TestFile, TestCtx>({
    describeFile,
    prepareFile: async (f) => {
      preparedCalls.push(f.name);
      return f;
    },
    createPreviewUrl: (f) => `blob://${f.name}`,
    revokePreviewUrl: (url) => {
      revoked.push(url);
    },
    stageFile: async (_ctx, _convId, file, opts) => {
      opts?.onProgress?.(50);
      opts?.onProgress?.(100);
      return { staged: makeStaged(`staged-${file.name}`, file) };
    },
    cancelStaged: async () => undefined,
    commitStaged: async (_ctx, convId, body) => {
      assert.deepEqual(body.stagedIds, ["staged-a.png", "staged-b.pdf"]);
      assert.equal(body.caption, "Docs");
      return { message: makeMessage("msg-1", convId) };
    },
  });
  manager.subscribeCommitted((evt) => {
    committed.push({ jobId: evt.jobId, messageId: evt.message.id });
  });

  const jobId = manager.enqueue({
    ctx: { token: "t1" },
    conversationId: "conv-1",
    caption: "Docs",
    files: [
      { name: "a.png", size: 1000, type: "image/png" },
      { name: "b.pdf", size: 2000, type: "application/pdf" },
    ],
  });
  await sleep(30);
  assert.deepEqual(preparedCalls.sort(), ["a.png", "b.pdf"]);
  assert.deepEqual(committed, [{ jobId, messageId: "msg-1" }]);
  assert.equal(manager.getSnapshot().length, 0);
  assert.deepEqual(revoked.sort(), ["blob://a.png", "blob://b.pdf"]);
});

test("ChatUploadQueueManager preserves staged files on partial failure and guards retryJob against double-run", async () => {
  let failSecond = true;
  let commitCalls = 0;
  const stageCounts: Record<string, number> = {};
  let commitResolver: ((res: { message: ChatMessageDTO }) => void) | null = null;

  const manager = new ChatUploadQueueManager<TestFile, TestCtx>({
    describeFile,
    stageFile: async (_ctx, _convId, file) => {
      stageCounts[file.name] = (stageCounts[file.name] ?? 0) + 1;
      if (file.name === "fail.txt" && failSecond) throw new Error("Network hiccup");
      return { staged: makeStaged(`st-${file.name}`, file) };
    },
    cancelStaged: async () => undefined,
    commitStaged: async () => {
      commitCalls += 1;
      return new Promise((r) => {
        commitResolver = r;
      });
    },
  });

  const jobId = manager.enqueue({
    ctx: { token: "t1" },
    conversationId: "conv-1",
    files: [
      { name: "ok.txt", size: 100, type: "text/plain" },
      { name: "fail.txt", size: 200, type: "text/plain" },
    ],
  });
  await sleep(30);
  const failedSnap = manager.getSnapshot()[0]!;
  assert.equal(failedSnap.status, "error");
  assert.equal(failedSnap.files[0]?.status, "uploaded");
  assert.equal(failedSnap.files[0]?.stagedId, "st-ok.txt");
  assert.equal(failedSnap.files[1]?.status, "error");

  failSecond = false;
  manager.retryJob(jobId);
  manager.retryJob(jobId);
  await sleep(30);
  assert.equal(manager.getSnapshot()[0]?.status, "committing");
  manager.retryJob(jobId);
  assert.equal(commitCalls, 1);
  assert.equal(stageCounts["ok.txt"], 1);
  assert.equal(stageCounts["fail.txt"], 2);

  commitResolver!({ message: makeMessage("msg-2", "conv-1") });
  await sleep(20);
  assert.equal(manager.getSnapshot().length, 0);
});

test("ChatUploadQueueManager cancelFile & cancelJob abort in-flight requests and delete staged attachments", async () => {
  const cancelledStaged: string[] = [];
  const manager = new ChatUploadQueueManager<TestFile, TestCtx>({
    describeFile,
    stageFile: async (_ctx, _convId, file, opts) =>
      file.name === "fast.txt"
        ? { staged: makeStaged("st-fast", file) }
        : new Promise((_, reject) => {
            opts?.signal?.addEventListener("abort", () => reject(new UploadAbortedError()));
          }),
    cancelStaged: async (_ctx, _convId, stagedId) => {
      cancelledStaged.push(stagedId);
    },
    commitStaged: async (_ctx, convId) => ({ message: makeMessage("m", convId) }),
  });
  const jobId = manager.enqueue({
    ctx: { token: "t1" },
    conversationId: "conv-1",
    files: [
      { name: "fast.txt", size: 50, type: "text/plain" },
      { name: "slow.txt", size: 500, type: "text/plain" },
    ],
  });
  await sleep(20);
  manager.cancelJob(jobId);
  await sleep(20);
  assert.equal(manager.getSnapshot().length, 0);
  assert.deepEqual(cancelledStaged, ["st-fast"]);
});
