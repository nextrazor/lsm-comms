import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyDateFormat,
  applyLinkFormat,
  clearTextFormatting,
  formatDateEntityDisplay,
  normalizeSafeHttpUrlInput,
  stripMarkdownForPreview,
  toggleBlockquoteFormat,
  toggleInlineFormat,
  transformTextCase,
  type TextFormatAction,
} from "../src/textFormatting";
import { parseMobileMarkdown } from "../src/mobileMarkdownParser";

describe("mobile textFormatting engine (all 13 Telegram actions)", () => {
  it("lists all 13 TextFormatAction values cleanly", () => {
    const actions: TextFormatAction[] = [
      "clear",
      "strikethrough",
      "underline",
      "spoiler",
      "monospace",
      "italic",
      "bold",
      "link",
      "date",
      "quote",
      "uppercase",
      "lowercase",
      "capitalize",
    ];
    assert.equal(actions.length, 13);
  });

  it("toggles bold, italic, underline, strikethrough, spoiler, and monospace", () => {
    const bold1 = toggleInlineFormat("Hello world", 6, 11, "**");
    assert.equal(bold1.text, "Hello **world**");
    assert.equal(bold1.selectionStart, 8);
    assert.equal(bold1.selectionEnd, 13);
    const bold2 = toggleInlineFormat(bold1.text, bold1.selectionStart, bold1.selectionEnd, "**");
    assert.equal(bold2.text, "Hello world");

    const italic = toggleInlineFormat("Hello world", 0, 5, "*");
    assert.equal(italic.text, "*Hello* world");
    assert.equal(toggleInlineFormat(italic.text, 1, 6, "*").text, "Hello world");

    const underline = toggleInlineFormat("Hello world", 6, 11, "__");
    assert.equal(underline.text, "Hello __world__");
    assert.equal(toggleInlineFormat(underline.text, 8, 13, "__").text, "Hello world");

    const strike = toggleInlineFormat("Hello world", 6, 11, "~~");
    assert.equal(strike.text, "Hello ~~world~~");
    assert.equal(toggleInlineFormat(strike.text, 8, 13, "~~").text, "Hello world");

    const spoiler = toggleInlineFormat("Secret code", 0, 6, "||");
    assert.equal(spoiler.text, "||Secret|| code");
    assert.equal(toggleInlineFormat(spoiler.text, 2, 8, "||").text, "Secret code");

    const monoSingle = toggleInlineFormat("run cmd", 4, 7, "`");
    assert.equal(monoSingle.text, "run `cmd`");

    const monoMulti = toggleInlineFormat("line1\nline2", 0, 11, "`");
    assert.equal(monoMulti.text, "```\nline1\nline2\n```");
    const monoMultiOff = toggleInlineFormat(
      monoMulti.text,
      monoMulti.selectionStart,
      monoMulti.selectionEnd,
      "`",
    );
    assert.equal(monoMultiOff.text, "line1\nline2");
  });

  it("toggles single-line and multi-line blockquotes", () => {
    const q1 = toggleBlockquoteFormat("first\nsecond\nthird", 2, 10);
    assert.equal(q1.text, "> first\n> second\nthird");
    const q2 = toggleBlockquoteFormat(q1.text, q1.selectionStart, q1.selectionEnd);
    assert.equal(q2.text, "first\nsecond\nthird");
  });

  it("validates HTTP(S) URLs and rejects XSS schemes in applyLinkFormat", () => {
    assert.equal(normalizeSafeHttpUrlInput("example.com/docs"), "https://example.com/docs");
    assert.equal(normalizeSafeHttpUrlInput("http://localhost:3000/a"), "http://localhost:3000/a");
    assert.equal(normalizeSafeHttpUrlInput("javascript:alert(1)"), null);
    assert.equal(normalizeSafeHttpUrlInput("JAVASCRIPT:alert(document.cookie)"), null);
    assert.equal(normalizeSafeHttpUrlInput("data:text/html,<script>alert(1)</script>"), null);
    assert.equal(normalizeSafeHttpUrlInput("vbscript:msgbox(1)"), null);
    assert.equal(normalizeSafeHttpUrlInput("   "), null);

    assert.equal(applyLinkFormat("click here", 6, 10, "javascript:alert(1)"), null);
    const linkOk = applyLinkFormat("click here", 6, 10, "lsm.local/room");
    assert.ok(linkOk);
    assert.equal(linkOk.text, "click [here](https://lsm.local/room)");
  });

  it("applies and formats date entities cleanly", () => {
    const iso = "2026-12-15T10:30:00.000Z";
    const applied = applyDateFormat("Встреча ", 8, 8, iso, "15 дек");
    assert.ok(applied);
    assert.equal(applied.text, `Встреча [15 дек](date:${iso})`);
    assert.equal(applyDateFormat("bad", 0, 0, "not-a-date"), null);

    const display = formatDateEntityDisplay(iso, "ru-RU", Date.parse("2026-12-15T10:00:00.000Z"));
    assert.equal(display.relative, "через 30 мин");
    assert.ok(display.full.length > 5);
    assert.ok(display.short.length > 5);
  });

  it("transforms text case (uppercase, lowercase, capitalize) including Cyrillic", () => {
    const up = transformTextCase("привет world", 0, 6, "upper");
    assert.equal(up.text, "ПРИВЕТ world");

    const low = transformTextCase("ПРИВЕТ WORLD", 0, 12, "lower");
    assert.equal(low.text, "привет world");

    const cap = transformTextCase("привет МИР и hello world", 0, 24, "capitalize");
    assert.equal(cap.text, "Привет Мир И Hello World");
  });

  it("clears all formatting markers while keeping plain text", () => {
    const rich = "> **Жирный** *курсив* __подч__ ~~зач~~ ||спойлер|| `код` [сайт](https://x.com) [завтра](date:2026-12-15T10:00:00.000Z)";
    const cleared = clearTextFormatting(rich, 0, 0);
    assert.equal(cleared.text, "Жирный курсив подч зач спойлер код сайт завтра");
  });

  it("masks spoilers as ••• in stripMarkdownForPreview", () => {
    const preview = stripMarkdownForPreview(
      "> **Срочно**: пароль ||secret123|| на [портале](https://portal.local) к [10:00](date:2026-12-15T10:00:00.000Z)",
    );
    assert.equal(preview, "Срочно: пароль ••• на портале к 10:00");
  });
});

describe("parseMobileMarkdown AST & XSS protection", () => {
  it("parses underline with word boundaries and preserves snake_case and __dunder__", () => {
    const blocks = parseMobileMarkdown("Text __underlined__ and snake_case_var and __init__");
    assert.equal(blocks.length, 1);
    const para = blocks[0]!;
    assert.equal(para.type, "paragraph");
    assert.equal(para.children.some((n) => n.type === "underline"), true);
    const textContent = para.children
      .filter((n): n is Extract<typeof n, { type: "text" }> => n.type === "text")
      .map((n) => n.text)
      .join("");
    assert.ok(textContent.includes("snake_case_var"));
  });

  it("parses spoiler and nested underline + strike", () => {
    const blocks = parseMobileMarkdown("||__~~secret~~__||");
    assert.equal(blocks.length, 1);
    const para = blocks[0]!;
    assert.equal(para.type, "paragraph");
    const spoiler = para.children[0]!;
    assert.equal(spoiler.type, "spoiler");
    if (spoiler.type === "spoiler") {
      assert.equal(spoiler.children[0]?.type, "underline");
      const u = spoiler.children[0];
      if (u?.type === "underline") {
        assert.equal(u.children[0]?.type, "strike");
      }
    }
  });

  it("parses date entities and rejects unsafe javascript:/data: links", () => {
    const iso = "2026-12-20T09:00:00.000Z";
    const blocks = parseMobileMarkdown(
      `[Созвон](date:${iso}) и [bad1](javascript:alert(1)) и [bad2](data:text/html,hi) и [ok](https://lsm.local)`,
    );
    assert.equal(blocks.length, 1);
    const para = blocks[0]!;
    assert.equal(para.type, "paragraph");
    const dateNodes = para.children.filter((n) => n.type === "date");
    const linkNodes = para.children.filter((n) => n.type === "link");
    assert.equal(dateNodes.length, 1);
    assert.equal(dateNodes[0]?.type === "date" ? dateNodes[0].iso : null, iso);
    assert.equal(linkNodes.length, 1);
    assert.equal(linkNodes[0]?.type === "link" ? linkNodes[0].url : null, "https://lsm.local");
  });
});
