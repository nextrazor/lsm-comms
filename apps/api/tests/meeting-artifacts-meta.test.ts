import assert from "node:assert/strict";
import test, { after, mock } from "node:test";
import { db, pool } from "../src/db/index.js";
import { parseBeforeCursor } from "../src/routes/conversation-calls.js";
import {
  formatInsightAsSummaryText,
  loadScopedMeetingTranscriptArtifacts,
  maskArtifactSummaryForViewer,
  resolveConversationCallOutcome,
} from "../src/services/meeting-artifacts-meta.js";

after(async () => {
  await pool.end().catch(() => {});
});

test("resolveConversationCallOutcome classifies active, ringing, missed, declined, cancelled and completed calls", () => {
  assert.equal(
    resolveConversationCallOutcome({
      status: "active",
      participantCount: 2,
      callLogText: null,
      durationSec: 120,
    }),
    "active",
  );
  assert.equal(
    resolveConversationCallOutcome({
      status: "ringing",
      participantCount: 1,
      callLogText: null,
      durationSec: null,
    }),
    "ringing",
  );
  assert.equal(
    resolveConversationCallOutcome({
      status: "ended",
      participantCount: 1,
      callLogText: "Пропущенный звонок от Алиса",
      durationSec: 40,
    }),
    "missed",
  );
  assert.equal(
    resolveConversationCallOutcome({
      status: "ended",
      participantCount: 1,
      callLogText: "Звонок отклонен (Боб)",
      durationSec: 5,
    }),
    "declined",
  );
  assert.equal(
    resolveConversationCallOutcome({
      status: "ended",
      participantCount: 1,
      callLogText: "Отмененный звонок",
      durationSec: 4,
    }),
    "cancelled",
  );
  assert.equal(
    resolveConversationCallOutcome({
      status: "ended",
      participantCount: 2,
      callLogText: "Звонок завершен (05:12)",
      durationSec: 312,
    }),
    "completed",
  );
  assert.equal(
    resolveConversationCallOutcome({
      status: "ended",
      participantCount: 1,
      callLogText: null,
      durationSec: 1,
    }),
    "missed",
  );
});

test("maskArtifactSummaryForViewer hides restricted recordings and transcripts and recomputes hasArtifacts", () => {
  const full = {
    recordingCount: 2,
    hasTranscript: true,
    transcriptCount: 1,
    whiteboardCount: 0,
    chatMessageCount: 0,
    hasArtifacts: true,
  };
  const restricted = maskArtifactSummaryForViewer(full, {
    canAccessRecordings: false,
    canAccessTranscript: false,
  });
  assert.deepEqual(restricted, {
    recordingCount: 0,
    hasTranscript: false,
    transcriptCount: 0,
    whiteboardCount: 0,
    chatMessageCount: 0,
    hasArtifacts: false,
  });

  const recOnly = maskArtifactSummaryForViewer(full, {
    canAccessRecordings: true,
    canAccessTranscript: false,
  });
  assert.equal(recOnly.recordingCount, 2);
  assert.equal(recOnly.hasTranscript, false);
  assert.equal(recOnly.hasArtifacts, true);
});

test("formatInsightAsSummaryText formats decisions, action items and open questions even when summary text is empty", () => {
  const formatted = formatInsightAsSummaryText({
    summary: "",
    decisions: ["Переходим на новый релиз"],
    actionItems: [
      {
        id: "a1",
        text: "Подготовить заметки",
        assigneeName: "Боб",
        dueDate: null,
        status: "open",
        jiraKey: null,
        jiraUrl: null,
      },
    ],
    openQuestions: ["Когда окно деплоя?"],
  });
  assert.ok(formatted?.includes("Переходим на новый релиз"));
  assert.ok(formatted?.includes("Подготовить заметки (@Боб)"));
  assert.ok(formatted?.includes("Когда окно деплоя?"));

  assert.equal(
    formatInsightAsSummaryText({
      summary: "   ",
      decisions: [],
      actionItems: [],
      openQuestions: [],
    }),
    null,
  );
});

test("resolveConversationCallOutcome downgrades stale un-ended past scheduled 1-1 meetings out of active", () => {
  const nowMs = Date.parse("2026-12-18T14:00:00.000Z");
  const yesterday = new Date("2026-12-17T10:00:00.000Z");
  // Stale scheduled meeting with artifacts or 2 participants -> completed
  assert.equal(
    resolveConversationCallOutcome({
      status: "active",
      kind: "meeting",
      scheduledAt: yesterday,
      durationMinutes: 30,
      nowMs,
      hasArtifacts: false,
      participantCount: 2,
      durationSec: null,
    }),
    "completed",
  );
  // Stale scheduled meeting with 1 participant and no artifacts -> missed
  assert.equal(
    resolveConversationCallOutcome({
      status: "active",
      kind: "meeting",
      scheduledAt: yesterday,
      durationMinutes: 30,
      nowMs,
      hasArtifacts: false,
      participantCount: 1,
      durationSec: null,
    }),
    "missed",
  );
  // Currently ongoing scheduled meeting -> remains active
  assert.equal(
    resolveConversationCallOutcome({
      status: "active",
      kind: "meeting",
      scheduledAt: new Date("2026-12-18T13:45:00.000Z"),
      durationMinutes: 60,
      nowMs,
      hasArtifacts: false,
      participantCount: 2,
      durationSec: null,
    }),
    "active",
  );
});

test("maskArtifactSummaryForViewer respects allowChatArtifacts=false and preserves whiteboardCount", () => {
  const masked = maskArtifactSummaryForViewer(
    {
      recordingCount: 1,
      hasTranscript: true,
      transcriptCount: 1,
      whiteboardCount: 2,
      chatMessageCount: 5,
      hasArtifacts: true,
    },
    {
      canAccessRecordings: false,
      canAccessTranscript: false,
      allowChatArtifacts: false,
    },
  );
  assert.deepEqual(masked, {
    recordingCount: 0,
    hasTranscript: false,
    transcriptCount: 0,
    whiteboardCount: 2,
    chatMessageCount: 0,
    hasArtifacts: true,
  });
});

test("parseBeforeCursor validates ISO date, optional UUID tie-breaker, non-string params, and extra segments", () => {
  assert.equal(parseBeforeCursor(undefined), null);
  assert.equal(parseBeforeCursor("   "), null);

  const isoOnly = parseBeforeCursor("2026-12-18T10:00:00.123Z");
  assert.deepEqual(isoOnly, { tsIso: "2026-12-18T10:00:00.123Z", id: null });

  const composite = parseBeforeCursor(
    "2026-12-18T10:00:00.123Z|11111111-2222-3333-4444-555555555555",
  );
  assert.deepEqual(composite, {
    tsIso: "2026-12-18T10:00:00.123Z",
    id: "11111111-2222-3333-4444-555555555555",
  });

  assert.throws(() => parseBeforeCursor(["2026-12-18T10:00:00.000Z", "dup"]), /курсор/i);
  assert.throws(() => parseBeforeCursor("not-a-date"), /курсор/i);
  assert.throws(() => parseBeforeCursor("2026-12-18T10:00:00.000Z|bad-uuid"), /идентификатор/i);
  assert.throws(
    () => parseBeforeCursor("2026-12-18T10:00:00.000Z|11111111-2222-3333-4444-555555555555|extra"),
    /курсор/i,
  );
});

test("loadScopedMeetingTranscriptArtifacts returns segments, insights, talkTime alongside ai_summary transcripts", async () => {
  const createdAt = new Date("2026-12-18T13:02:42.000Z");
  const updatedAt = new Date("2026-12-21T11:04:28.000Z");
  const selectResults: unknown[] = [
    [
      {
        callSessionId: "048642b1-f755-4fcb-ab6c-9dd389393701",
        summary: "Команда согласовала базовый пакет PLM.",
        decisions: ["Включить КД в базовый пакет"],
        actionItems: [],
        openQuestions: ["Какую ставку применять?"],
        updatedAt,
      },
    ],
    [
      {
        id: "seg-1",
        callSessionId: "048642b1-f755-4fcb-ab6c-9dd389393701",
        speakerUserId: null,
        speakerIdentity: "server:whisper",
        speakerName: "Транскрипт записи (часть 1/2)",
        text: "[00:00] Начало обсуждения базового пакета.",
        source: "server_whisper",
        language: "ru",
        confidence: null,
        isFinal: true,
        wakeWordDetected: false,
        startedAt: new Date("2026-12-18T13:02:42.000Z"),
        endedAt: null,
        createdAt: updatedAt,
      },
      {
        id: "seg-2",
        callSessionId: "048642b1-f755-4fcb-ab6c-9dd389393701",
        speakerUserId: null,
        speakerIdentity: "server:whisper",
        speakerName: "Транскрипт записи (часть 2/2)",
        text: "[06:00] Продолжение обсуждения стоимости.",
        source: "server_whisper",
        language: "ru",
        confidence: null,
        isFinal: true,
        wakeWordDetected: false,
        startedAt: new Date("2026-12-18T13:02:43.000Z"),
        endedAt: null,
        createdAt: updatedAt,
      },
    ],
    [
      {
        id: "msg-sum-1",
        conversationId: "conv-1",
        senderId: null,
        senderName: "Плюшкин (ИИ-ассистент)",
        senderRole: "ai_agent",
        type: "ai_summary",
        content: "### Итоговое саммари",
        replyToId: null,
        pinnedAt: null,
        createdAt: updatedAt,
      },
    ],
  ];

  let idx = 0;
  const selectMock = mock.method(db, "select", () => {
    const rows = (selectResults[idx++] ?? []) as unknown[];
    const chain = {
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: async () => rows,
      then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(rows).then(resolve),
    };
    return chain as unknown as ReturnType<typeof db.select>;
  });
  const poolMock = mock.method(pool, "query", async () => ({ rows: [] }));

  try {
    const res = await loadScopedMeetingTranscriptArtifacts({
      id: "048642b1-f755-4fcb-ab6c-9dd389393701",
      kind: "meeting",
      conversationId: "conv-1",
      createdById: "user-1",
      createdAt,
      endedAt: new Date("2026-12-18T15:16:54.000Z"),
    });

    assert.equal(res.transcripts.length, 1);
    assert.equal(res.transcripts[0]?.id, "msg-sum-1");
    assert.equal(res.insights?.summary, "Команда согласовала базовый пакет PLM.");
    assert.deepEqual(res.insights?.decisions, ["Включить КД в базовый пакет"]);
    assert.equal(res.segments.length, 2);
    assert.equal(res.segments[0]?.id, "seg-1");
    assert.equal(res.segments[1]?.id, "seg-2");
    assert.equal(res.segments[0]?.conversationId, "conv-1");
    assert.deepEqual(res.talkTime, []);
  } finally {
    selectMock.mock.restore();
    poolMock.mock.restore();
  }
});
