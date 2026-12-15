import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyDisconnectReason,
  createSingleFlightGuard,
  formatFileSize,
  formatLastSeenLabel,
  formatMessagePreview,
  isRedundantAttachmentCaption,
  LIVEKIT_DISCONNECT_REASON,
  parseMediaContent,
} from "../src/chat-utils.js";

test("parseMediaContent handles JSON payloads and plain URLs", () => {
  assert.deepEqual(parseMediaContent('{"url":"https://cdn/a.webp","title":"Cat"}'), {
    url: "https://cdn/a.webp",
    title: "Cat",
  });
  assert.deepEqual(parseMediaContent('{"url":"https://cdn/b.gif"}'), { url: "https://cdn/b.gif" });
  assert.deepEqual(parseMediaContent("  https://cdn/raw.png  "), { url: "https://cdn/raw.png" });
  assert.deepEqual(parseMediaContent("{broken"), { url: "{broken" });
});

test("formatFileSize formats EN and RU units and handles edge values", () => {
  assert.equal(formatFileSize(-1), "0 B");
  assert.equal(formatFileSize(NaN, "ru"), "0 Б");
  assert.equal(formatFileSize(512), "512 B");
  assert.equal(formatFileSize(1536, "ru"), "1.5 КБ");
  assert.equal(formatFileSize(2 * 1024 * 1024), "2.0 MB");
  assert.equal(formatFileSize(3 * 1024 * 1024 * 1024, "ru"), "3.0 ГБ");
});

test("formatMessagePreview covers deleted, voice, sticker, gif, poll, file and markdown text", () => {
  assert.equal(
    formatMessagePreview("text", "hi", { deletedAt: "2026-01-01T00:00:00Z" }),
    "Сообщение удалено",
  );
  assert.equal(formatMessagePreview("voice", ""), "🎤 Голосовое сообщение");
  assert.equal(formatMessagePreview("voice", "", { compact: true }), "Голосовое сообщение");
  assert.equal(formatMessagePreview("sticker", '{"url":"/s.webp","title":"Пёс"}'), "Стикер: Пёс");
  assert.equal(formatMessagePreview("gif", "{}"), "GIF");
  assert.equal(formatMessagePreview("poll", "**Обед?**"), "📊 Обед?");
  assert.equal(formatMessagePreview("poll", "", { compact: true }), "Опрос");
  assert.equal(formatMessagePreview("file", "", { compact: true }), "Файл");
  assert.equal(formatMessagePreview("text", "**Привет** ||секрет||"), "Привет •••");
});

test("formatLastSeenLabel renders online, in_call, relative timestamps, and dates", () => {
  const now = new Date("2026-06-15T12:00:00.000Z");
  assert.equal(formatLastSeenLabel("online", null, now), "В сети");
  assert.equal(formatLastSeenLabel("in_call", null, now), "На звонке");
  assert.equal(formatLastSeenLabel("offline", null, now), null);
  assert.equal(
    formatLastSeenLabel("offline", "2026-06-15T11:59:30.000Z", now),
    "Был(а) только что",
  );
  assert.equal(
    formatLastSeenLabel("offline", "2026-06-15T11:45:00.000Z", now),
    "Был(а) 15 мин. назад",
  );
  assert.equal(
    formatLastSeenLabel("offline", "2026-06-15T09:00:00.000Z", now),
    "Был(а) 3 ч. назад",
  );
  assert.equal(
    formatLastSeenLabel("offline", "2026-06-13T12:00:00.000Z", now),
    "Был(а) 2 дн. назад",
  );
  assert.equal(
    formatLastSeenLabel("offline", "2026-06-01T12:00:00.000Z", now),
    "Был(а) 01.06.2026",
  );
});

test("classifyDisconnectReason distinguishes intentional leave, fatal reasons, duplicate identity and transient drops", () => {
  assert.deepEqual(classifyDisconnectReason(LIVEKIT_DISCONNECT_REASON.ROOM_DELETED, true), {
    fatal: false,
    duplicateIdentity: false,
    userInitiated: true,
    message: null,
  });
  const dup = classifyDisconnectReason(LIVEKIT_DISCONNECT_REASON.DUPLICATE_IDENTITY, false, {
    duplicateMessage: "Duplicate session",
  });
  assert.equal(dup.fatal, true);
  assert.equal(dup.duplicateIdentity, true);
  assert.equal(dup.message, "Duplicate session");
  assert.equal(
    classifyDisconnectReason(LIVEKIT_DISCONNECT_REASON.PARTICIPANT_REMOVED, false).fatal,
    true,
  );

  const transient = classifyDisconnectReason(LIVEKIT_DISCONNECT_REASON.CONNECTION_TIMEOUT, false);
  assert.equal(transient.fatal, false);
  assert.match(transient.message ?? "", /переподключиться/i);

  const clientFatal = classifyDisconnectReason(LIVEKIT_DISCONNECT_REASON.CLIENT_INITIATED, false, {
    clientInitiatedIsFatal: true,
  });
  assert.equal(clientFatal.fatal, true);
  assert.equal(clientFatal.userInitiated, true);
});

test("isRedundantAttachmentCaption matches fallback filenames/batch/voice labels and preserves real captions", () => {
  assert.equal(
    isRedundantAttachmentCaption({
      type: "media",
      content: "peer-photo.png",
      attachments: [{ fileName: "peer-photo.png", kind: "image" }],
    }),
    true,
  );
  assert.equal(
    isRedundantAttachmentCaption({
      type: "file",
      content: "Файлы (2)",
      attachments: [
        { fileName: "a.txt", kind: "file" },
        { fileName: "b.txt", kind: "file" },
      ],
    }),
    true,
  );
  assert.equal(
    isRedundantAttachmentCaption({
      type: "voice",
      content: "Голосовое сообщение",
      attachments: [{ fileName: "voice.m4a", kind: "audio" }],
    }),
    true,
  );
  assert.equal(
    isRedundantAttachmentCaption({
      type: "media",
      content: "Фото-отчёт от Пира",
      attachments: [{ fileName: "peer-photo.png", kind: "image" }],
    }),
    false,
  );
  assert.equal(
    isRedundantAttachmentCaption({
      type: "text",
      content: "peer-photo.png",
      attachments: [],
    }),
    false,
  );
});

test("createSingleFlightGuard blocks concurrent duplicate runs and resets on resolve and reject", async () => {
  const guard = createSingleFlightGuard();
  assert.equal(guard.active, false);

  let releaseFirst: (val: string) => void = () => {};
  const firstPending = new Promise<string>((resolve) => {
    releaseFirst = resolve;
  });

  let invocations = 0;
  const p1 = guard.run(async () => {
    invocations += 1;
    return await firstPending;
  });
  assert.equal(guard.active, true);

  const p2 = guard.run(async () => {
    invocations += 1;
    return "duplicate";
  });

  assert.equal(await p2, undefined);
  assert.equal(invocations, 1);
  assert.equal(guard.active, true);

  releaseFirst("ok");
  assert.equal(await p1, "ok");
  assert.equal(guard.active, false);

  await assert.rejects(
    () =>
      guard.run(async () => {
        invocations += 1;
        throw new Error("boom");
      }),
    /boom/,
  );
  assert.equal(guard.active, false);

  const p3 = await guard.run(async () => {
    invocations += 1;
    return "recovered";
  });
  assert.equal(p3, "recovered");
  assert.equal(invocations, 3);
  assert.equal(guard.active, false);
});
