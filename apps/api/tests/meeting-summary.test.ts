import assert from "node:assert/strict";
import { after, describe, it, mock } from "node:test";
import { db, pool } from "../src/db/index.js";
import type { callSessions } from "../src/db/schema.js";
import {
  saveRecordingPostprocessSummary,
  splitTranscriptIntoChunks,
} from "../src/services/meeting-summary.js";

after(async () => {
  await pool.end().catch(() => {});
});

describe("splitTranscriptIntoChunks", () => {
  it("returns empty array for blank input", () => {
    assert.deepEqual(splitTranscriptIntoChunks("   \n\t  "), []);
  });

  it("keeps short transcript intact as a single chunk", () => {
    const text = "Обсудили релиз 0.2.7 и сроки интеграции.";
    assert.deepEqual(splitTranscriptIntoChunks(text, 4000), [text]);
  });

  it("splits long transcript on sentence boundaries without dropping content past 12k chars", () => {
    const sentence = "Участники согласовали план внедрения модуля аналитики. ";
    const full = sentence.repeat(320).trim();
    assert.ok(full.length > 15_000);

    const chunks = splitTranscriptIntoChunks(full, 4000, 200_000);
    assert.ok(chunks.length >= 4);
    for (const chunk of chunks) {
      assert.ok(chunk.length > 0 && chunk.length <= 4000);
    }
    const rejoined = chunks.join(" ").replace(/\s+/g, " ");
    assert.equal(rejoined, full.replace(/\s+/g, " "));
  });

  it("respects maxTotalLen ceiling", () => {
    const full = "Слово ".repeat(500);
    const chunks = splitTranscriptIntoChunks(full, 200, 600);
    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    assert.ok(totalLen <= 600);
  });
});

describe("saveRecordingPostprocessSummary", () => {
  it("soft-deletes prior ai_summary messages before inserting a fresh postprocess summary", async () => {
    const ops: string[] = [];
    const createdAt = new Date("2026-12-18T13:02:42.000Z");

    const deleteMock = mock.method(db, "delete", () => ({
      where: async () => {
        ops.push("delete_whisper_segments");
      },
    }));
    const updateMock = mock.method(db, "update", () => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          assert.ok(values.deletedAt instanceof Date);
          ops.push("soft_delete_prior_ai_summary");
        },
      }),
    }));
    const insertMock = mock.method(db, "insert", () => ({
      values: (rows: unknown) => {
        if (Array.isArray(rows)) {
          ops.push(`insert_segments:${rows.length}`);
          return Promise.resolve();
        }
        ops.push("insert_ai_summary");
        return {
          returning: async () => [
            {
              id: "new-summary-id",
              conversationId: "conv-1",
              senderId: null,
              senderName: "Плюшкин (ИИ-ассистент)",
              senderRole: "ai_agent",
              type: "ai_summary",
              content: "### Итоговое саммари",
              replyToId: null,
              pinnedAt: null,
              createdAt,
            },
          ],
        };
      },
    }));

    const meeting = {
      id: "048642b1-f755-4fcb-ab6c-9dd389393701",
      kind: "meeting",
      conversationId: "conv-1",
      createdById: "user-1",
      createdAt,
      sendSummaryByEmail: false,
    } as typeof callSessions.$inferSelect;

    try {
      const result = await saveRecordingPostprocessSummary({
        meeting,
        agentDisplayName: "Плюшкин (ИИ-ассистент)",
        content: "### Итоговое саммари",
        transcriptText: "[00:00] Обсудили пакетное предложение.",
      });

      assert.equal(result.message.id, "new-summary-id");
      assert.equal(result.transcriptChunksSaved, 1);
      assert.deepEqual(ops, [
        "delete_whisper_segments",
        "insert_segments:1",
        "soft_delete_prior_ai_summary",
        "insert_ai_summary",
      ]);
    } finally {
      deleteMock.mock.restore();
      updateMock.mock.restore();
      insertMock.mock.restore();
    }
  });
});
