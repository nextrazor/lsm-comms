import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildContentFromRichBlocks,
  clearTextFormatting,
  extractQuotablePlainText,
  messageFormatSchema,
  normalizeMessageFormat,
  normalizeReplyQuote,
  parseMessageMarkdown,
  replyQuoteSchema,
  resolveRichMessageRenderPlan,
  sendMessageSchema,
  splitQuotableFragments,
  stripMarkdownForPreview,
  toggleCodeBlockFormat,
  toggleExpandableQuoteFormat,
  toggleHeadingFormat,
  toggleListFormat,
} from "../src/index.js";

describe("message-rich contracts and render plans", () => {
  test("normalizes captionPosition above, fonts, alignment and rich blocks", () => {
    assert.equal(
      normalizeMessageFormat({ captionPosition: "below", font: "default", align: "left" }),
      null,
    );

    const above = normalizeMessageFormat({
      captionPosition: "above",
      font: "serif",
      align: "center",
    });
    assert.deepEqual(above, { captionPosition: "above", font: "serif", align: "center" });

    const rich = normalizeMessageFormat({
      font: "rounded",
      blocks: [
        { type: "text", content: "  До картинки  " },
        { type: "text", content: "   " },
        { type: "media", attachmentIndices: [0, 0, 1], layout: "grid" },
        { type: "text", content: "После картинки", align: "right" },
      ],
    });
    assert.deepEqual(rich, {
      font: "rounded",
      blocks: [
        { type: "text", content: "До картинки" },
        { type: "media", attachmentIndices: [0, 1], layout: "grid" },
        { type: "text", content: "После картинки", align: "right" },
      ],
    });
  });

  test("resolves standard, caption-above and interleaved text-before/after-image render plans", () => {
    const atts = [
      { id: "a1", name: "one.png" },
      { id: "a2", name: "two.png" },
    ];

    const defaultPlan = resolveRichMessageRenderPlan({
      content: "Подпись снизу",
      attachments: atts,
    });
    assert.equal(defaultPlan.segments.length, 2);
    assert.equal(defaultPlan.segments[0]?.kind, "media");
    assert.equal(defaultPlan.segments[1]?.kind, "text");

    const abovePlan = resolveRichMessageRenderPlan({
      content: "Текст перед картинкой",
      attachments: atts,
      formatting: { captionPosition: "above", font: "serif" },
    });
    assert.equal(abovePlan.segments.length, 2);
    assert.equal(abovePlan.segments[0]?.kind, "text");
    assert.equal(abovePlan.segments[1]?.kind, "media");
    if (abovePlan.segments[0]?.kind === "text") {
      assert.equal(abovePlan.segments[0].font, "serif");
    }

    const interleaved = resolveRichMessageRenderPlan({
      content: "До\n\nПосле",
      attachments: atts,
      formatting: {
        font: "mono",
        align: "center",
        blocks: [
          { type: "text", content: "До картинки" },
          { type: "media", attachmentIndices: [0], layout: "stack" },
          { type: "text", content: "После картинки", align: "left" },
        ],
      },
    });
    // Leftover unreferenced attachment a2 is safely appended rather than dropped.
    assert.equal(interleaved.hasRichBlocks, true);
    assert.equal(interleaved.segments.length, 4);
    assert.equal(interleaved.segments[0]?.kind, "text");
    assert.equal(interleaved.segments[1]?.kind, "media");
    assert.equal(interleaved.segments[2]?.kind, "text");
    assert.equal(interleaved.segments[3]?.kind, "media");
    if (interleaved.segments[1]?.kind === "media") {
      assert.deepEqual(
        interleaved.segments[1].attachments.map((a) => a.id),
        ["a1"],
      );
      assert.equal(interleaved.segments[1].layout, "stack");
    }
    if (interleaved.segments[3]?.kind === "media") {
      assert.deepEqual(
        interleaved.segments[3].attachments.map((a) => a.id),
        ["a2"],
      );
    }
  });

  test("validates messageFormatSchema, sendMessageSchema and replyQuoteSchema boundaries", () => {
    assert.equal(
      messageFormatSchema.safeParse({
        captionPosition: "above",
        font: "serif",
        align: "center",
      }).success,
      true,
    );
    assert.equal(
      messageFormatSchema.safeParse({
        blocks: [
          { type: "text", content: "a".repeat(5000) },
          { type: "text", content: "b".repeat(4000) },
        ],
      }).success,
      false,
    );
    assert.equal(
      messageFormatSchema.safeParse({
        blocks: [{ type: "media", attachmentIndices: [12] }],
      }).success,
      false,
    );
    assert.equal(replyQuoteSchema.safeParse("Выделенный фрагмент").success, true);
    assert.equal(replyQuoteSchema.safeParse("   ").success, false);
    assert.equal(replyQuoteSchema.safeParse("x".repeat(1001)).success, false);

    const parsed = sendMessageSchema.safeParse({
      content: "Ответ с цитатой",
      replyToId: "11111111-1111-4111-8111-111111111111",
      replyQuote: "нужная фраза",
      formatting: { font: "rounded", align: "right" },
    });
    assert.equal(parsed.success, true);
  });

  test("extracts searchable content from rich blocks and normalizes partial quotes", () => {
    const content = buildContentFromRichBlocks(
      [
        { type: "text", content: "Введение" },
        { type: "media", attachmentIndices: [0] },
        { type: "text", content: "Выводы" },
      ],
      "fallback",
    );
    assert.equal(content, "Введение\n\nВыводы");
    assert.equal(
      buildContentFromRichBlocks([{ type: "media", attachmentIndices: [0] }], "img.png"),
      "img.png",
    );

    assert.equal(normalizeReplyQuote("  строка 1\r\n\r\n\r\nстрока 2  "), "строка 1\n\nстрока 2");
    assert.equal(normalizeReplyQuote("   "), null);

    const plain = extractQuotablePlainText(
      "## Заголовок\n**Жирный**, *курсив*, _подчёркнутый_, `code` и ||секрет||\n> Цитата\n>> Скрытая цитата",
    );
    assert.equal(
      plain,
      "Заголовок\nЖирный, курсив, подчёркнутый, code и секрет\nЦитата\nСкрытая цитата",
    );
    assert.deepEqual(splitQuotableFragments(plain), [
      "Заголовок",
      "Жирный, курсив, подчёркнутый, code и секрет",
      "Цитата",
      "Скрытая цитата",
    ]);
  });

  test("parses Telegram expandable quotes and toggles new block formatters", () => {
    const blocks = parseMessageMarkdown(">> Строка 1\n>> Строка 2\n\n> Обычная цитата");
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0]?.type, "blockquote");
    assert.equal(blocks[0]?.type === "blockquote" ? blocks[0].expandable : undefined, true);
    assert.equal(blocks[1]?.type, "blockquote");
    assert.equal(blocks[1]?.type === "blockquote" ? blocks[1].expandable : undefined, undefined);
    assert.equal(stripMarkdownForPreview(">> Свернутая цитата"), "Свернутая цитата");

    const q = toggleExpandableQuoteFormat("Привет\nМир", 0, 10);
    assert.equal(q.text, ">> Привет\n>> Мир");
    assert.equal(toggleExpandableQuoteFormat(q.text, 0, q.text.length).text, "Привет\nМир");

    const h = toggleHeadingFormat("Заголовок", 0, 9, 2);
    assert.equal(h.text, "## Заголовок");
    assert.equal(toggleHeadingFormat(h.text, 0, h.text.length, 2).text, "Заголовок");

    const cl = toggleListFormat("Первая\nВторая", 0, 13, "checklist");
    assert.equal(cl.text, "- [ ] Первая\n- [ ] Вторая");
    assert.equal(toggleListFormat(cl.text, 0, cl.text.length, "checklist").text, "Первая\nВторая");

    const cb = toggleCodeBlockFormat("const x = 1;", 0, 12);
    assert.equal(cb.text, "```\nconst x = 1;\n```");
    assert.equal(toggleCodeBlockFormat(cb.text, 0, cb.text.length).text, "const x = 1;");
  });

  test("clearTextFormatting strips empty inline wrappers while preserving math and identifiers", () => {
    for (const raw of ["Тест****", "Тест**", "Тест``", "Тест____", "Тест~~~~", "Тест||||"]) {
      assert.equal(clearTextFormatting(raw, 0, raw.length).text, "Тест");
      assert.equal(clearTextFormatting(raw, raw.length, raw.length).text, "Тест");
    }
    assert.equal(clearTextFormatting("**Тест****", 0, 0).text, "Тест");
    assert.equal(clearTextFormatting("2**3", 0, 4).text, "2**3");
    assert.equal(clearTextFormatting("snake_case_name", 0, 15).text, "snake_case_name");
  });
});
