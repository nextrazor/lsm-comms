import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitTranscriptIntoChunks } from "../src/services/meeting-summary.js";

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
