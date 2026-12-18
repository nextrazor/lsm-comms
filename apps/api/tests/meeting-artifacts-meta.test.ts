import assert from "node:assert/strict";
import test from "node:test";
import { parseBeforeCursor } from "../src/routes/conversation-calls.js";
import {
  formatInsightAsSummaryText,
  maskArtifactSummaryForViewer,
  resolveConversationCallOutcome,
} from "../src/services/meeting-artifacts-meta.js";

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
