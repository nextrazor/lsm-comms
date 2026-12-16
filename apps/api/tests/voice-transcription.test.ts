import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessageDTO } from "@lsm/shared";
import type { attachments, messages } from "../src/db/schema.js";
import { HttpError } from "../src/lib/http.js";
import { toAttachmentDto } from "../src/lib/serializers.js";
import {
  MAX_VOICE_TRANSCRIPTION_BYTES,
  resetVoiceTranscriptionStateForTests,
  transcribeAudioAttachment,
  type VoiceSttResponse,
  type VoiceTranscriptionDeps,
} from "../src/routes/voice-transcription.js";

type AttachmentRow = typeof attachments.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

function makeAttachment(overrides: Partial<AttachmentRow> = {}): AttachmentRow {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    messageId: "22222222-2222-4222-8222-222222222222",
    conversationId: "33333333-3333-4333-8333-333333333333",
    s3Key: "attachments/conv/voice.webm",
    fileName: "voice.webm",
    mimeType: "audio/webm",
    sizeBytes: 4096,
    kind: "audio",
    durationSec: 7,
    waveform: [20, 40, 60, 80, 50, 30],
    transcript: null,
    transcriptStatus: null,
    transcriptError: null,
    transcriptUpdatedAt: null,
    createdAt: new Date("2026-12-14T10:00:00.000Z"),
    ...overrides,
  };
}

function makeMessage(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    conversationId: "33333333-3333-4333-8333-333333333333",
    senderId: "44444444-4444-4444-8444-444444444444",
    senderName: "Roman",
    senderRole: "employee",
    type: "voice",
    content: "Голосовое сообщение",
    replyToId: null,
    replyQuote: null,
    formatting: null,
    threadRootId: null,
    topicId: null,
    pinnedAt: null,
    editedAt: null,
    deletedAt: null,
    deletedById: null,
    forwardedFromMessageId: null,
    forwardedFromSenderName: null,
    forwardedFromChatTitle: null,
    linkPreviews: [],
    aiMeta: null,
    pollId: null,
    createdAt: new Date("2026-12-14T10:00:00.000Z"),
    ...overrides,
  };
}

function createHarness(opts: {
  attachment?: AttachmentRow;
  message?: MessageRow;
  audioBuf?: Buffer | null;
  sttFn?: (input: {
    audioBuf: Buffer;
    mimeType: string;
    language: string;
    conversationId: string;
  }) => Promise<VoiceSttResponse>;
}) {
  let currentAtt = opts.attachment ?? makeAttachment();
  const currentMsg = opts.message ?? makeMessage();
  const emitted: Array<{ conversationId: string; dto: ChatMessageDTO }> = [];
  const updates: Array<Partial<AttachmentRow>> = [];
  let sttCalls = 0;

  const deps: VoiceTranscriptionDeps = {
    loadAttachment: async (id) => (id === currentAtt.id ? currentAtt : null),
    loadMessage: async (id) => (id === currentMsg.id ? currentMsg : null),
    updateAttachmentTranscript: async (id, patch) => {
      if (id !== currentAtt.id) return null;
      currentAtt = { ...currentAtt, ...patch };
      updates.push(patch);
      return currentAtt;
    },
    hydrateMessage: async (msg, viewerId) => ({
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      senderName: msg.senderName,
      senderRole: msg.senderRole,
      type: msg.type,
      content: msg.content,
      replyToId: msg.replyToId,
      pinnedAt: null,
      personalPinnedAt: viewerId ? "2026-12-14T10:05:00.000Z" : null,
      createdAt: msg.createdAt.toISOString(),
      attachments: [toAttachmentDto(currentAtt)],
    }),
    emitMessageUpdated: (conversationId, dto) => {
      emitted.push({ conversationId, dto });
    },
    readAudioBuffer: async () =>
      opts.audioBuf === undefined ? Buffer.from("fake-audio-bytes") : opts.audioBuf,
    runServerStt: async (input) => {
      sttCalls += 1;
      if (opts.sttFn) return opts.sttFn(input);
      return {
        ok: true,
        text: "Привет, проверь релиз в пять вечера",
        engine: "gigaam_onnx",
        model: "gigaam-v3-e2e-ctc",
        latencyMs: 320,
      };
    },
    now: () => Date.parse("2026-12-14T12:00:00.000Z"),
  };

  return {
    deps,
    emitted,
    updates,
    getSttCalls: () => sttCalls,
    getAttachment: () => currentAtt,
  };
}

test("toAttachmentDto includes voice transcription metadata fields", () => {
  const dto = toAttachmentDto(
    makeAttachment({
      transcript: "Голосовой текст",
      transcriptStatus: "completed",
      transcriptError: null,
      transcriptUpdatedAt: new Date("2026-12-14T11:30:00.000Z"),
    }),
  );
  assert.equal(dto.transcript, "Голосовой текст");
  assert.equal(dto.transcriptStatus, "completed");
  assert.equal(dto.transcriptError, null);
  assert.equal(dto.transcriptUpdatedAt, "2026-12-14T11:30:00.000Z");
});

test("transcribeAudioAttachment runs STT, caches in DB, and broadcasts viewer-neutral message:updated", async () => {
  resetVoiceTranscriptionStateForTests();
  const h = createHarness({});

  const first = await transcribeAudioAttachment(
    {
      attachmentId: h.getAttachment().id,
      actorKey: "user:u1",
      viewerUserId: "u1",
    },
    h.deps,
  );

  assert.equal(first.cached, false);
  assert.equal(first.engine, "gigaam_onnx");
  assert.equal(first.attachment.transcriptStatus, "completed");
  assert.equal(first.attachment.transcript, "Привет, проверь релиз в пять вечера");
  assert.equal(h.getSttCalls(), 1);
  assert.equal(h.updates.length, 2);
  assert.equal(h.updates[0]?.transcriptStatus, "pending");
  assert.equal(h.updates[1]?.transcriptStatus, "completed");
  assert.equal(h.emitted.length, 2);
  assert.equal(h.emitted[1]?.dto.personalPinnedAt, null);

  const second = await transcribeAudioAttachment(
    {
      attachmentId: h.getAttachment().id,
      actorKey: "user:u2",
      viewerUserId: "u2",
    },
    h.deps,
  );
  assert.equal(second.cached, true);
  assert.equal(second.attachment.transcript, "Привет, проверь релиз в пять вечера");
  assert.equal(h.getSttCalls(), 1);

  const forced = await transcribeAudioAttachment(
    {
      attachmentId: h.getAttachment().id,
      actorKey: "user:u2",
      viewerUserId: "u2",
      force: true,
    },
    h.deps,
  );
  assert.equal(forced.cached, false);
  assert.equal(h.getSttCalls(), 2);
});

test("transcribeAudioAttachment deduplicates concurrent single-flight requests", async () => {
  resetVoiceTranscriptionStateForTests();
  let releaseStt!: () => void;
  const sttGate = new Promise<void>((resolve) => {
    releaseStt = resolve;
  });

  const h = createHarness({
    sttFn: async () => {
      await sttGate;
      return { ok: true, text: "Общий результат", engine: "gigaam_onnx", latencyMs: 120 };
    },
  });

  const p1 = transcribeAudioAttachment(
    { attachmentId: h.getAttachment().id, actorKey: "user:a", viewerUserId: "a" },
    h.deps,
  );
  const p2 = transcribeAudioAttachment(
    { attachmentId: h.getAttachment().id, actorKey: "user:b", viewerUserId: "b" },
    h.deps,
  );
  releaseStt();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(h.getSttCalls(), 1);
  assert.equal(r1.attachment.transcript, "Общий результат");
  assert.equal(r2.attachment.transcript, "Общий результат");
});

test("transcribeAudioAttachment validates kind, deleted message, size cap, and failure persistence", async () => {
  resetVoiceTranscriptionStateForTests();

  const imgHarness = createHarness({ attachment: makeAttachment({ kind: "image" }) });
  await assert.rejects(
    () =>
      transcribeAudioAttachment(
        { attachmentId: imgHarness.getAttachment().id, actorKey: "user:u1", viewerUserId: "u1" },
        imgHarness.deps,
      ),
    (err: unknown) => err instanceof HttpError && err.statusCode === 400,
  );

  const deletedHarness = createHarness({
    message: makeMessage({ deletedAt: new Date("2026-12-14T11:00:00.000Z") }),
  });
  await assert.rejects(
    () =>
      transcribeAudioAttachment(
        {
          attachmentId: deletedHarness.getAttachment().id,
          actorKey: "user:u1",
          viewerUserId: "u1",
        },
        deletedHarness.deps,
      ),
    (err: unknown) => err instanceof HttpError && err.statusCode === 404,
  );

  const bigHarness = createHarness({
    attachment: makeAttachment({ sizeBytes: MAX_VOICE_TRANSCRIPTION_BYTES + 10 }),
  });
  await assert.rejects(
    () =>
      transcribeAudioAttachment(
        { attachmentId: bigHarness.getAttachment().id, actorKey: "user:u1", viewerUserId: "u1" },
        bigHarness.deps,
      ),
    (err: unknown) => err instanceof HttpError && err.statusCode === 413,
  );

  const disabledHarness = createHarness({
    sttFn: async () => ({
      ok: false,
      text: null,
      engine: "disabled",
      error: "Серверный STT отключён",
    }),
  });
  await assert.rejects(
    () =>
      transcribeAudioAttachment(
        {
          attachmentId: disabledHarness.getAttachment().id,
          actorKey: "user:u1",
          viewerUserId: "u1",
        },
        disabledHarness.deps,
      ),
    (err: unknown) => err instanceof HttpError && err.statusCode === 503,
  );
  assert.equal(disabledHarness.getAttachment().transcriptStatus, "failed");
  assert.equal(disabledHarness.getAttachment().transcriptError, "Серверный STT отключён");
});

test("transcribeAudioAttachment enforces per-actor rate limit on uncached requests", async () => {
  resetVoiceTranscriptionStateForTests();
  const h = createHarness({});
  for (let i = 0; i < 15; i += 1) {
    await transcribeAudioAttachment(
      {
        attachmentId: h.getAttachment().id,
        actorKey: "user:rate-test",
        viewerUserId: "rate-test",
        force: true,
      },
      h.deps,
    );
  }
  await assert.rejects(
    () =>
      transcribeAudioAttachment(
        {
          attachmentId: h.getAttachment().id,
          actorKey: "user:rate-test",
          viewerUserId: "rate-test",
          force: true,
        },
        h.deps,
      ),
    (err: unknown) =>
      err instanceof HttpError &&
      err.statusCode === 429 &&
      typeof err.extra?.retryAfterSec === "number",
  );
});
