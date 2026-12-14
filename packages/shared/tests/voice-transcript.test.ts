import assert from "node:assert/strict";
import test from "node:test";
import { createLsmApi } from "../src/api-client.js";
import {
  resolveVoiceTranscribeClick,
  resolveVoiceTranscriptState,
} from "../src/voice-transcript.js";
import { transcribeAttachmentSchema } from "../src/voice-transcript-schema.js";

test("transcribeAttachmentSchema validates optional force and language fields", () => {
  assert.deepEqual(transcribeAttachmentSchema.parse({}), {});
  assert.deepEqual(transcribeAttachmentSchema.parse({ force: true, language: "ru" }), {
    force: true,
    language: "ru",
  });
  assert.equal(transcribeAttachmentSchema.safeParse({ language: "x" }).success, false);
  assert.equal(transcribeAttachmentSchema.safeParse({ force: "yes" }).success, false);
});

test("resolveVoiceTranscriptState merges prop and local snapshots by updatedAt", () => {
  assert.deepEqual(resolveVoiceTranscriptState({}, null, false), {
    phase: "idle",
    text: null,
    error: null,
    hasCachedResult: false,
    canRetry: false,
  });

  assert.deepEqual(
    resolveVoiceTranscriptState({ status: "completed", text: "Привет" }, null, true),
    {
      phase: "loading",
      text: null,
      error: null,
      hasCachedResult: false,
      canRetry: false,
    },
  );

  const retrySuccessBeforeSocket = resolveVoiceTranscriptState(
    {
      status: "failed",
      error: "old error",
      updatedAt: "2026-12-14T10:00:00.000Z",
    },
    {
      status: "completed",
      text: "  Готово  ",
      updatedAt: "2026-12-14T10:01:00.000Z",
    },
    false,
  );
  assert.deepEqual(retrySuccessBeforeSocket, {
    phase: "completed",
    text: "Готово",
    error: null,
    hasCachedResult: true,
    canRetry: false,
  });

  const newerServerUpdateWins = resolveVoiceTranscriptState(
    {
      status: "completed",
      text: "Свежий текст с сервера",
      updatedAt: "2026-12-14T10:02:00.000Z",
    },
    {
      status: "failed",
      error: "stale local error",
      updatedAt: "2026-12-14T10:01:00.000Z",
    },
    false,
  );
  assert.equal(newerServerUpdateWins.phase, "completed");
  assert.equal(newerServerUpdateWins.text, "Свежий текст с сервера");

  const emptyCompleted = resolveVoiceTranscriptState(
    { status: "completed", text: "   " },
    null,
    false,
  );
  assert.deepEqual(emptyCompleted, {
    phase: "empty",
    text: "",
    error: null,
    hasCachedResult: true,
    canRetry: true,
  });

  const failedDefaultMsg = resolveVoiceTranscriptState(
    { status: "failed", error: "" },
    null,
    false,
  );
  assert.equal(failedDefaultMsg.phase, "failed");
  assert.equal(failedDefaultMsg.canRetry, true);
  assert.ok(failedDefaultMsg.error && failedDefaultMsg.error.length > 0);
});

test("resolveVoiceTranscribeClick handles idle, cached, loading, and failed states", () => {
  const idle = resolveVoiceTranscriptState({}, null, false);
  assert.deepEqual(resolveVoiceTranscribeClick(idle, false), {
    nextExpanded: true,
    shouldFetch: true,
    forceRetry: false,
  });

  const cached = resolveVoiceTranscriptState(
    { status: "completed", text: "Созвон в 15:00" },
    null,
    false,
  );
  assert.deepEqual(resolveVoiceTranscribeClick(cached, false), {
    nextExpanded: true,
    shouldFetch: false,
    forceRetry: false,
  });
  assert.deepEqual(resolveVoiceTranscribeClick(cached, true), {
    nextExpanded: false,
    shouldFetch: false,
    forceRetry: false,
  });

  const loading = resolveVoiceTranscriptState({ status: "pending" }, null, false);
  assert.deepEqual(resolveVoiceTranscribeClick(loading, true), {
    nextExpanded: false,
    shouldFetch: false,
    forceRetry: false,
  });

  const failed = resolveVoiceTranscriptState({ status: "failed", error: "STT down" }, null, false);
  assert.deepEqual(resolveVoiceTranscribeClick(failed, false), {
    nextExpanded: true,
    shouldFetch: true,
    forceRetry: true,
  });
});

test("createLsmApi().transcribeAttachment posts to /api/v1/attachments/:id/transcribe", async () => {
  const prevFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedInit: Parameters<typeof fetch>[1];
  globalThis.fetch = (async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(
      JSON.stringify({
        cached: false,
        attachment: {
          id: "att-1",
          messageId: "msg-1",
          fileName: "voice.webm",
          mimeType: "audio/webm",
          sizeBytes: 1234,
          kind: "audio",
          url: "/api/v1/attachments/att-1",
          transcript: "Тестовая расшифровка",
          transcriptStatus: "completed",
          transcriptError: null,
          transcriptUpdatedAt: "2026-12-14T12:00:00.000Z",
        },
        message: {
          id: "msg-1",
          conversationId: "conv-1",
          senderId: "u-1",
          senderName: "Alice",
          senderRole: "employee",
          type: "voice",
          content: "Голосовое сообщение",
          replyToId: null,
          pinnedAt: null,
          createdAt: "2026-12-14T12:00:00.000Z",
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const api = createLsmApi(() => "https://comms.local");
    const res = await api.transcribeAttachment("tok-123", "att-1", { force: true, language: "ru" });
    assert.equal(capturedUrl, "https://comms.local/api/v1/attachments/att-1/transcribe");
    assert.equal(capturedInit?.method, "POST");
    assert.deepEqual(JSON.parse(String(capturedInit?.body ?? "{}")), {
      force: true,
      language: "ru",
    });
    assert.equal(res.cached, false);
    assert.equal(res.attachment.transcript, "Тестовая расшифровка");
  } finally {
    globalThis.fetch = prevFetch;
  }
});
