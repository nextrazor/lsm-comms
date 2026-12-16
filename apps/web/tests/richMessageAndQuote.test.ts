import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compileRichEditorBlocks } from "../src/components/chat/RichMessageEditorTypes";
import { runSyncTextFormatAction } from "../src/components/chat/textFormattingActions";
import { loadCaptionPositionPref, saveCaptionPositionPref } from "../src/lib/captionPositionPref";
import { flushChatDraft, loadChatDraft, saveChatDraft } from "../src/lib/chatDrafts";

function fakeFile(name: string, type = "image/png"): File {
  return new File(["abc"], name, { type });
}

describe("Web Rich Text Editor compilation, formatting actions and quote drafts", () => {
  test("compiles text before + image into captionPosition above when no trailing text exists", () => {
    const file = fakeFile("chart.png");
    const res = compileRichEditorBlocks(
      [
        { id: "t1", kind: "text", content: "Смотрите отчёт:" },
        {
          id: "m1",
          kind: "media",
          layout: "auto",
          files: [
            { id: "f1", file, previewUrl: null, isImage: true, isVideo: false, compressible: true },
          ],
        },
        { id: "t2", kind: "text", content: "   " },
      ],
      "serif",
      "center",
    );

    assert.equal(res.content, "Смотрите отчёт:");
    assert.equal(res.flatFiles.length, 1);
    assert.deepEqual(res.formatting, {
      captionPosition: "above",
      font: "serif",
      align: "center",
    });
  });

  test("compiles text before + image + text after into interleaved rich blocks", () => {
    const f1 = fakeFile("a.png");
    const f2 = fakeFile("b.png");
    const res = compileRichEditorBlocks(
      [
        { id: "t1", kind: "text", content: "До картинки" },
        {
          id: "m1",
          kind: "media",
          layout: "grid",
          files: [
            {
              id: "i1",
              file: f1,
              previewUrl: null,
              isImage: true,
              isVideo: false,
              compressible: true,
            },
            {
              id: "i2",
              file: f2,
              previewUrl: null,
              isImage: true,
              isVideo: false,
              compressible: true,
            },
          ],
        },
        { id: "t2", kind: "text", content: "После картинки" },
      ],
      "rounded",
      "left",
    );

    assert.equal(res.content, "До картинки\n\nПосле картинки");
    assert.equal(res.flatFiles.length, 2);
    assert.deepEqual(res.formatting, {
      font: "rounded",
      blocks: [
        { type: "text", content: "До картинки" },
        { type: "media", attachmentIndices: [0, 1], layout: "grid" },
        { type: "text", content: "После картинки" },
      ],
    });
  });

  test("dispatches sync formatting actions and defers dialog actions", () => {
    assert.equal(runSyncTextFormatAction("bold", "текст", 0, 5)?.text, "**текст**");
    assert.equal(runSyncTextFormatAction("expandable_quote", "строка", 0, 6)?.text, ">> строка");
    assert.equal(runSyncTextFormatAction("heading", "заголовок", 0, 9)?.text, "## заголовок");
    assert.equal(runSyncTextFormatAction("bullet_list", "пункт", 0, 5)?.text, "- пункт");
    assert.equal(runSyncTextFormatAction("ordered_list", "пункт", 0, 5)?.text, "1. пункт");
    assert.equal(runSyncTextFormatAction("checklist", "задача", 0, 6)?.text, "- [ ] задача");
    assert.equal(runSyncTextFormatAction("link", "ссылка", 0, 6), null);
    assert.equal(runSyncTextFormatAction("date", "завтра", 0, 6), null);
  });

  test("preserves partial reply quoteText in chat drafts", () => {
    const convId = "conv-rich-quote-draft-test";
    saveChatDraft(convId, {
      text: "Мой ответ",
      replyTo: {
        id: "msg-1",
        senderName: "Алиса",
        content: "Длинное исходное сообщение с деталями",
        type: "text",
        quoteText: "исходное сообщение",
      },
    });
    flushChatDraft(convId);
    const loaded = loadChatDraft(convId);
    assert.equal(loaded.text, "Мой ответ");
    assert.equal(loaded.replyTo?.quoteText, "исходное сообщение");
    saveChatDraft(convId, { text: "", replyTo: null });
    flushChatDraft(convId);
  });

  test("remembers captionPosition preference (above vs below) across reloads", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };
    assert.equal(loadCaptionPositionPref(storage), "below");
    saveCaptionPositionPref("above", storage);
    assert.equal(loadCaptionPositionPref(storage), "above");
    saveCaptionPositionPref("below", storage);
    assert.equal(loadCaptionPositionPref(storage), "below");
    map.set("lsm_comms_caption_position_v1", "invalid");
    assert.equal(loadCaptionPositionPref(storage), "below");
  });
});
