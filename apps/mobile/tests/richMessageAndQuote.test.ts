import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  applyMobileRichQuickFormat,
  compileMobileRichBlocks,
} from "../src/components/chat/mobileRichEditorHelpers";

describe("Mobile Rich Text Editor helpers", () => {
  test("compiles text before media into captionPosition above and interleaved blocks when text follows", () => {
    const mediaFile = {
      id: "s1",
      uri: "file:///photo.jpg",
      name: "photo.jpg",
      mimeType: "image/jpeg",
      kind: "image" as const,
      sizeBytes: 1024,
    };

    const above = compileMobileRichBlocks(
      [
        { id: "t1", kind: "text", content: "Текст сверху" },
        { id: "m1", kind: "media", files: [mediaFile], layout: "auto" },
      ],
      "mono",
      "right",
    );
    assert.equal(above.content, "Текст сверху");
    assert.deepEqual(above.formatting, {
      captionPosition: "above",
      font: "mono",
      align: "right",
    });

    const interleaved = compileMobileRichBlocks(
      [
        { id: "t1", kind: "text", content: "До фото" },
        { id: "m1", kind: "media", files: [mediaFile], layout: "stack" },
        { id: "t2", kind: "text", content: "После фото" },
      ],
      "serif",
      "center",
    );
    assert.equal(interleaved.content, "До фото\n\nПосле фото");
    assert.equal(interleaved.flatFiles.length, 1);
    assert.deepEqual(interleaved.formatting, {
      font: "serif",
      align: "center",
      blocks: [
        { type: "text", content: "До фото" },
        { type: "media", attachmentIndices: [0], layout: "stack" },
        { type: "text", content: "После фото" },
      ],
    });
  });

  test("applies Telegram formatting actions in mobile rich editor", () => {
    assert.equal(applyMobileRichQuickFormat("bold", "слово", 0, 5).text, "**слово**");
    assert.equal(applyMobileRichQuickFormat("expandable_quote", "цитата", 0, 6).text, ">> цитата");
    assert.equal(applyMobileRichQuickFormat("heading", "тема", 0, 4).text, "## тема");
    assert.equal(applyMobileRichQuickFormat("checklist", "шаг", 0, 3).text, "- [ ] шаг");
    assert.equal(applyMobileRichQuickFormat("clear", "**жирный**", 0, 10).text, "жирный");
  });
});
