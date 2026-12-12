import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import type { ChatMessageDTO, StagedAttachmentDTO } from "@lsm/shared/client";
import { ApiError, buildAuthAssetUrl, mobileApi, resolveLivekitUrlForDevice } from "../src/api.ts";
import {
  computeMobileJobProgress,
  computeMobileQueueProgress,
  mobileChatUploadQueue,
} from "../src/chatUploadQueue.ts";

interface RecordedXhr {
  method: string;
  url: string;
  headers: Record<string, string>;
  aborted: boolean;
  timeout: number;
  emitProgress: (loaded: number, total: number, lengthComputable?: boolean) => void;
  respondJson: (status: number, body: unknown) => void;
  failNetwork: () => void;
}

interface XhrController {
  requests: RecordedXhr[];
  restore: () => void;
}

interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyText: string | null;
}

function makeFakeMessage(
  id: string,
  conversationId: string,
  attachmentCount: number,
): ChatMessageDTO {
  return {
    id,
    conversationId,
    senderId: "user-1",
    senderName: "Mobile Tester",
    senderRole: "employee",
    type: "file",
    content: `Files (${attachmentCount})`,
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
  };
}

function makeStaged(
  id: string,
  fileName: string,
  mimeType: string,
  sizeBytes: number,
): {
  staged: StagedAttachmentDTO;
} {
  return {
    staged: {
      id,
      fileName,
      mimeType,
      sizeBytes,
      kind: mimeType.startsWith("image/")
        ? "image"
        : mimeType.startsWith("video/")
          ? "video"
          : "file",
    },
  };
}

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 15));

function installFakeXhr(): XhrController {
  const prevXhr = (globalThis as Record<string, unknown>).XMLHttpRequest;
  const requests: RecordedXhr[] = [];

  class FakeXMLHttpRequest {
    public status = 0;
    public responseText = "";
    public timeout = 0;
    public onload: (() => void) | null = null;
    public onerror: (() => void) | null = null;
    public ontimeout: (() => void) | null = null;
    public onabort: (() => void) | null = null;
    public upload: {
      onprogress:
        | ((e: { lengthComputable: boolean; loaded: number; total: number }) => void)
        | null;
    } = { onprogress: null };

    private method = "";
    private url = "";
    private headers: Record<string, string> = {};
    private record: RecordedXhr | null = null;

    open(method: string, url: string): void {
      this.method = method;
      this.url = url;
    }

    setRequestHeader(name: string, value: string): void {
      this.headers[name] = value;
    }

    send(_body?: unknown): void {
      const rec: RecordedXhr = {
        method: this.method,
        url: this.url,
        headers: { ...this.headers },
        aborted: false,
        timeout: this.timeout,
        emitProgress: (loaded: number, total: number, lengthComputable = true) => {
          this.upload.onprogress?.({ lengthComputable, loaded, total });
        },
        respondJson: (status: number, body: unknown) => {
          this.status = status;
          this.responseText = JSON.stringify(body);
          this.onload?.();
        },
        failNetwork: () => {
          this.onerror?.();
        },
      };
      this.record = rec;
      requests.push(rec);
    }

    abort(): void {
      if (this.record) this.record.aborted = true;
      this.onabort?.();
    }
  }

  (globalThis as Record<string, unknown>).XMLHttpRequest = FakeXMLHttpRequest;
  return {
    requests,
    restore: () => {
      if (prevXhr === undefined) delete (globalThis as Record<string, unknown>).XMLHttpRequest;
      else (globalThis as Record<string, unknown>).XMLHttpRequest = prevXhr;
    },
  };
}

function installFakeFetch(handler: (call: FetchCall) => { status: number; body: unknown }): {
  calls: FetchCall[];
  restore: () => void;
} {
  const prevFetch = globalThis.fetch;
  const calls: FetchCall[] = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          headers[k.toLowerCase()] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) headers[k.toLowerCase()] = v;
      } else {
        for (const [k, v] of Object.entries(init.headers)) headers[k.toLowerCase()] = v;
      }
    }
    const bodyText = typeof init?.body === "string" ? init.body : null;
    const call: FetchCall = { url, method, headers, bodyText };
    calls.push(call);
    const { status, body } = handler(call);
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  return {
    calls,
    restore: () => {
      globalThis.fetch = prevFetch;
    },
  };
}

afterEach(() => {
  mobileChatUploadQueue.cancelAll();
});

test("api: mobileApi proxy normalizes trailing slashes, surfaces ApiError, and rejects unknown methods", async () => {
  const fetchMock = installFakeFetch((call) => {
    if (call.url.endsWith("/api/v1/auth/me")) {
      return {
        status: 200,
        body: {
          user: {
            id: "u-1",
            email: "a@b.test",
            displayName: "Alice",
            role: "employee",
          },
        },
      };
    }
    return { status: 403, body: { error: "Forbidden resource", code: "FORBIDDEN" } };
  });

  try {
    const res = await mobileApi.me("https://comms.example.test///", "tok-abc");
    assert.equal(res.user.displayName, "Alice");
    assert.equal(fetchMock.calls.length, 1);
    assert.equal(fetchMock.calls[0]?.url, "https://comms.example.test/api/v1/auth/me");
    assert.equal(fetchMock.calls[0]?.headers.authorization, "Bearer tok-abc");

    await assert.rejects(
      () => mobileApi.listConversations("https://comms.example.test/", "tok-abc"),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 403);
        assert.equal(err.message, "Forbidden resource");
        return true;
      },
    );

    const unknownProxy = mobileApi as unknown as Record<string, (baseUrl: string) => unknown>;
    assert.throws(
      () => unknownProxy.nonExistentEndpoint?.("https://comms.example.test"),
      new TypeError("mobileApi.nonExistentEndpoint is not a function"),
    );

    // URL helpers used across mobile screens
    assert.equal(
      buildAuthAssetUrl("https://comms.example.test///", "/api/v1/files/1", "t k", true),
      "https://comms.example.test/api/v1/files/1?token=t%20k&download=1",
    );
    assert.equal(
      buildAuthAssetUrl("https://comms.example.test", "/api/v1/files/1?v=2", "tok"),
      "https://comms.example.test/api/v1/files/1?v=2&token=tok",
    );
    assert.equal(
      resolveLivekitUrlForDevice("http://192.168.1.50:3001", "ws://localhost:7880"),
      "ws://192.168.1.50:7880",
    );
    assert.equal(
      resolveLivekitUrlForDevice("http://192.168.1.50:3001", "wss://lk.corp.example:7880"),
      "wss://lk.corp.example:7880",
    );
  } finally {
    fetchMock.restore();
  }
});

test("chatUploadQueue: subscribe suppresses initial sync emit, normalizes mobile file descriptors, enforces 3-way concurrency, and commits in order", async () => {
  const xhrMock = installFakeXhr();
  const fetchMock = installFakeFetch((call) => {
    assert.equal(call.method, "POST");
    assert.equal(call.url, "https://comms.test/api/v1/conversations/conv-42/attachments/commit");
    assert.equal(call.headers.authorization, "Bearer tok-mobile");
    const parsed = JSON.parse(call.bodyText ?? "{}") as {
      stagedIds: string[];
      caption?: string;
      replyToId?: string;
      threadRootId?: string;
    };
    return {
      status: 200,
      body: { message: makeFakeMessage("msg-committed", "conv-42", parsed.stagedIds.length) },
    };
  });

  const appendedDescriptors: Array<{ field: string; value: unknown }> = [];
  const origAppend = FormData.prototype.append as (
    this: FormData,
    name: string,
    value: string | Blob,
    fileName?: string,
  ) => void;
  FormData.prototype.append = function patchedAppend(
    this: FormData,
    name: string,
    value: string | Blob,
    fileName?: string,
  ): void {
    appendedDescriptors.push({ field: name, value });
    if (fileName !== undefined) {
      origAppend.call(this, name, value, fileName);
      return;
    }
    origAppend.call(this, name, value);
  };

  let notifications = 0;
  const unsub = mobileChatUploadQueue.subscribe(() => {
    notifications += 1;
  });
  const committed: Array<{ conversationId: string; messageId: string }> = [];
  const unsubCommitted = mobileChatUploadQueue.subscribeCommitted((conversationId, message) => {
    committed.push({ conversationId, messageId: message.id });
  });

  try {
    // Critical mobile invariant: subscribe() must NOT invoke listener synchronously on mount
    assert.equal(notifications, 0);

    const jobId = mobileChatUploadQueue.enqueue({
      serverUrl: "https://comms.test///",
      token: "tok-mobile",
      conversationId: "conv-42",
      caption: "Field photos",
      replyTo: { id: "reply-9", senderName: "Bob", content: "Send files", type: "text" },
      threadRootId: "thread-7",
      files: [
        { uri: "file:///cam/1.jpg", name: "photo.jpg", size: 2000, mimeType: "image/jpeg" },
        { uri: "file:///cam/2.mp4", name: "clip.mp4", size: 1000, mimeType: "video/mp4" },
        { uri: "file:///doc/raw", name: "", size: -50, mimeType: null },
        { uri: "file:///doc/4.pdf", name: "spec.pdf", size: 1000, mimeType: "application/pdf" },
      ],
    });

    assert.ok(jobId);
    assert.ok(notifications > 0);
    await flushAsync();

    // Verify describeFile & createPreviewUrl normalization on snapshot
    const snapStart = mobileChatUploadQueue.getSnapshot();
    assert.equal(snapStart.length, 1);
    const job = snapStart[0];
    assert.ok(job);
    assert.equal(job.files.length, 4);
    assert.equal(job.files[0]?.isImage, true);
    assert.equal(job.files[0]?.isVideo, false);
    assert.equal(job.files[0]?.previewUrl, "file:///cam/1.jpg");
    assert.equal(job.files[1]?.isImage, false);
    assert.equal(job.files[1]?.isVideo, true);
    assert.equal(job.files[2]?.fileName, "file");
    assert.equal(job.files[2]?.sizeBytes, 0);
    assert.equal(job.files[2]?.mimeType, "application/octet-stream");
    assert.equal(job.files[2]?.isImage, false);

    // Concurrency cap: maxConcurrentFilesPerJob is 3, so 4th file waits until a slot opens
    assert.equal(xhrMock.requests.length, 3);
    const fileEntries = appendedDescriptors.filter((d) => d.field === "file");
    assert.deepEqual(fileEntries[2]?.value, {
      uri: "file:///doc/raw",
      name: "",
      type: "application/octet-stream",
    });

    // Emit byte-weighted upload progress on active XHRs
    xhrMock.requests[0]?.emitProgress(1000, 2000); // 50% of 2000B
    xhrMock.requests[1]?.emitProgress(500, 1000); // 50% of 1000B
    await new Promise<void>((resolve) => setTimeout(resolve, 170));

    const snapMid = mobileChatUploadQueue.getSnapshot();
    const jobMid = snapMid[0];
    assert.ok(jobMid);
    assert.equal(jobMid.files[0]?.progress, 50);
    assert.equal(jobMid.files[1]?.progress, 50);
    // Weighted progress: (2000*50 + 1000*50 + 1*0 + 1000*0) / 4001 = 37.49 -> 37
    assert.equal(computeMobileJobProgress(jobMid), 37);
    assert.equal(computeMobileQueueProgress(snapMid), 37);

    // Complete first 3 out-of-order (file 2 first) -> triggers 4th file upload
    xhrMock.requests[1]?.respondJson(200, makeStaged("stg-2", "clip.mp4", "video/mp4", 1000));
    await flushAsync();
    assert.equal(xhrMock.requests.length, 4);

    xhrMock.requests[0]?.respondJson(200, makeStaged("stg-1", "photo.jpg", "image/jpeg", 2000));
    xhrMock.requests[2]?.respondJson(
      200,
      makeStaged("stg-3", "file", "application/octet-stream", 0),
    );
    xhrMock.requests[3]?.respondJson(200, makeStaged("stg-4", "spec.pdf", "application/pdf", 1000));
    await flushAsync();

    // Queue clears and commit preserves original file order + metadata
    assert.equal(mobileChatUploadQueue.getSnapshot().length, 0);
    assert.equal(fetchMock.calls.length, 1);
    const commitBody = JSON.parse(fetchMock.calls[0]?.bodyText ?? "{}") as Record<string, unknown>;
    assert.deepEqual(commitBody, {
      stagedIds: ["stg-1", "stg-2", "stg-3", "stg-4"],
      caption: "Field photos",
      replyToId: "reply-9",
      threadRootId: "thread-7",
    });
    assert.deepEqual(committed, [{ conversationId: "conv-42", messageId: "msg-committed" }]);

    // After unsubscribe, no more notifications fire
    const countBeforeUnsub = notifications;
    unsub();
    unsubCommitted();
    mobileChatUploadQueue.cancelAll();
    assert.equal(notifications, countBeforeUnsub);
  } finally {
    unsub();
    unsubCommitted();
    FormData.prototype.append = origAppend;
    xhrMock.restore();
    fetchMock.restore();
  }
});

test("chatUploadQueue: cancelFile aborts active XHR, deletes server staged file, and retryJob preserves cached staged files", async () => {
  const xhrMock = installFakeXhr();
  const deletedStagedPaths: string[] = [];
  const committedStagedIds: string[][] = [];

  const fetchMock = installFakeFetch((call) => {
    if (call.method === "DELETE") {
      deletedStagedPaths.push(call.url);
      return { status: 200, body: { ok: true, deleted: true } };
    }
    const body = JSON.parse(call.bodyText ?? "{}") as { stagedIds: string[] };
    committedStagedIds.push(body.stagedIds);
    return {
      status: 200,
      body: { message: makeFakeMessage("msg-retried", "conv-a", body.stagedIds.length) },
    };
  });

  try {
    // Enqueue jobs in two different conversations to verify scoped cancelAll(conversationId)
    const jobA = mobileChatUploadQueue.enqueue({
      serverUrl: "https://comms.test",
      token: "tok",
      conversationId: "conv-a",
      files: [
        { uri: "file:///a1.pdf", name: "keep.pdf", size: 500, mimeType: "application/pdf" },
        { uri: "file:///a2.pdf", name: "drop.pdf", size: 500, mimeType: "application/pdf" },
        { uri: "file:///a3.pdf", name: "flaky.pdf", size: 500, mimeType: "application/pdf" },
      ],
    });
    mobileChatUploadQueue.enqueue({
      serverUrl: "https://comms.test",
      token: "tok",
      conversationId: "conv-b",
      files: [{ uri: "file:///b1.pdf", name: "other.pdf", size: 300, mimeType: "application/pdf" }],
    });
    await flushAsync();

    // Cancel conv-b only: conv-a must remain untouched
    assert.equal(mobileChatUploadQueue.getSnapshot().length, 2);
    mobileChatUploadQueue.cancelAll("conv-b");
    assert.equal(mobileChatUploadQueue.getSnapshot().length, 1);
    assert.equal(mobileChatUploadQueue.getSnapshot()[0]?.conversationId, "conv-a");
    assert.equal(xhrMock.requests[3]?.aborted, true);

    // keep.pdf succeeds, drop.pdf stays in-flight, flaky.pdf fails with network error
    xhrMock.requests[0]?.respondJson(
      200,
      makeStaged("stg-keep", "keep.pdf", "application/pdf", 500),
    );
    xhrMock.requests[2]?.failNetwork();
    await flushAsync();

    // Cancel in-flight drop.pdf -> aborts XHR[1], leaving job in error state because flaky.pdf failed
    const dropFileId = mobileChatUploadQueue
      .getSnapshot()[0]
      ?.files.find((f) => f.fileName === "drop.pdf")?.id;
    assert.ok(dropFileId);
    mobileChatUploadQueue.cancelFile(jobA, dropFileId);
    await flushAsync();

    assert.equal(xhrMock.requests[1]?.aborted, true);
    const snapErr = mobileChatUploadQueue.getSnapshot();
    assert.equal(snapErr.length, 1);
    assert.equal(snapErr[0]?.status, "error");
    assert.equal(snapErr[0]?.files.length, 2);
    assert.equal(snapErr[0]?.files[0]?.stagedId, "stg-keep");
    assert.equal(snapErr[0]?.files[1]?.status, "error");

    // Retry jobA: must NOT re-upload keep.pdf, only retries flaky.pdf (XHR index 4)
    const xhrCountBeforeRetry = xhrMock.requests.length;
    mobileChatUploadQueue.retryJob(jobA);
    await flushAsync();
    assert.equal(xhrMock.requests.length, xhrCountBeforeRetry + 1);

    xhrMock.requests[xhrCountBeforeRetry]?.respondJson(
      200,
      makeStaged("stg-flaky", "flaky.pdf", "application/pdf", 500),
    );
    await flushAsync();

    assert.equal(mobileChatUploadQueue.getSnapshot().length, 0);
    assert.deepEqual(committedStagedIds, [["stg-keep", "stg-flaky"]]);

    // Cancelling an already-staged file triggers server-side cleanup DELETE
    const jobCleanup = mobileChatUploadQueue.enqueue({
      serverUrl: "https://comms.test",
      token: "tok",
      conversationId: "conv-a",
      files: [
        {
          uri: "file:///c1.pdf",
          name: "staged-then-removed.pdf",
          size: 200,
          mimeType: "application/pdf",
        },
        { uri: "file:///c2.pdf", name: "waiting.pdf", size: 200, mimeType: "application/pdf" },
      ],
    });
    await flushAsync();
    const baseIdx = xhrMock.requests.length - 2;
    xhrMock.requests[baseIdx]?.respondJson(
      200,
      makeStaged("stg-cleanup-me", "staged-then-removed.pdf", "application/pdf", 200),
    );
    await flushAsync();
    const stagedFileId = mobileChatUploadQueue.getSnapshot()[0]?.files[0]?.id;
    assert.ok(stagedFileId);
    mobileChatUploadQueue.cancelFile(jobCleanup, stagedFileId);
    await flushAsync();

    assert.deepEqual(deletedStagedPaths, [
      "https://comms.test/api/v1/conversations/conv-a/attachments/stage/stg-cleanup-me",
    ]);
    mobileChatUploadQueue.cancelJob(jobCleanup);
    assert.equal(mobileChatUploadQueue.getSnapshot().length, 0);
  } finally {
    xhrMock.restore();
    fetchMock.restore();
  }
});
