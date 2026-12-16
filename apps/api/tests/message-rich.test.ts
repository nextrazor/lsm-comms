import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { commitStagedSchema, parseFormattingField } from "../src/routes/attachments-types.js";

describe("API attachment rich formatting and partial quote validation", () => {
  test("validates commitStagedSchema with replyQuote and rich formatting blocks", () => {
    const ok = commitStagedSchema.safeParse({
      stagedIds: ["11111111-1111-4111-8111-111111111111"],
      caption: "Текст до\n\nТекст после",
      replyToId: "22222222-2222-4222-8222-222222222222",
      replyQuote: "цитируемая фраза",
      formatting: {
        font: "serif",
        align: "center",
        blocks: [
          { type: "text", content: "Текст до" },
          { type: "media", attachmentIndices: [0], layout: "stack" },
          { type: "text", content: "Текст после" },
        ],
      },
    });
    assert.equal(ok.success, true);

    const invalidQuote = commitStagedSchema.safeParse({
      stagedIds: ["11111111-1111-4111-8111-111111111111"],
      replyQuote: "x".repeat(1001),
    });
    assert.equal(invalidQuote.success, false);
  });

  test("parses multipart formatting JSON safely and rejects malformed payloads", () => {
    assert.deepEqual(
      parseFormattingField(JSON.stringify({ captionPosition: "above", font: "mono" })),
      { captionPosition: "above", font: "mono" },
    );
    assert.equal(parseFormattingField(JSON.stringify({ captionPosition: "below" })), null);
    assert.equal(parseFormattingField("{not-json"), null);
    assert.equal(parseFormattingField(JSON.stringify({ font: "comic-sans" })), null);
    assert.equal(parseFormattingField(undefined), null);
  });
});
