import assert from "node:assert/strict";
import test from "node:test";
import {
  extensionForCodeLang,
  tokenizeCodeBlock,
  tokenizeCodeLine,
} from "../src/code-highlight.js";
import { parseMessageMarkdown } from "../src/markdown.js";
import {
  aiMessageVersionSchema,
  buildRefinementPrompt,
  isPlushkinBotConversation,
  PLUSHKIN_SLASH_COMMANDS,
  parsePlushkinDirective,
  parseStructuredAiOutput,
  pluralRu,
} from "../src/plushkin.js";
import {
  formatLatexToUnicode,
  generateProceduralSvgArt,
  renderMermaidToSvg,
} from "../src/rich-render.js";
import { stripMarkdownForPreview } from "../src/text-formatting.js";

test("parseMessageMarkdown parses headings, checklists, tables, hr, and inline citations", () => {
  const md = [
    "## Итоги сравнения",
    "",
    "| Платформа | Задержка | Итог |",
    "| :--- | :---: | ---: |",
    "| **LiveKit** | 120мс [1] | Рекомендуем |",
    "| Jitsi | 240мс [2] | Запасной |",
    "",
    "- [x] Поднять SFU",
    "- [ ] Настроить TURN",
    "",
    "---",
    "",
    "1. Проверить ICE",
    "2. Запустить E2E",
  ].join("\n");

  const blocks = parseMessageMarkdown(md);
  assert.equal(blocks[0]?.type, "heading");
  if (blocks[0]?.type === "heading") {
    assert.equal(blocks[0].level, 2);
    assert.equal(blocks[0].children[0]?.type, "text");
  }

  const tableBlock = blocks.find((b) => b.type === "table");
  assert.ok(tableBlock && tableBlock.type === "table");
  assert.deepEqual(tableBlock.alignments, ["left", "center", "right"]);
  assert.equal(tableBlock.headers.length, 3);
  assert.equal(tableBlock.rows.length, 2);
  const firstLatencyCell = tableBlock.rows[0]?.[1] ?? [];
  assert.ok(firstLatencyCell.some((n) => n.type === "citation" && n.index === 1));

  const checklist = blocks.find((b) => b.type === "list" && !b.ordered);
  assert.ok(checklist && checklist.type === "list");
  assert.equal(checklist.items.length, 2);
  assert.equal(checklist.items[0]?.checked, true);
  assert.equal(checklist.items[1]?.checked, false);

  assert.ok(blocks.some((b) => b.type === "hr"));

  const ordered = blocks.find((b) => b.type === "list" && b.ordered);
  assert.ok(ordered && ordered.type === "list");
  assert.equal(ordered.items.length, 2);
  assert.equal(ordered.items[0]?.checked, undefined);
});

test("parsePlushkinDirective resolves slash commands and mode overrides", () => {
  const compare = parsePlushkinDirective("/compare LiveKit vs Jitsi");
  assert.equal(compare.command, "/compare");
  assert.equal(compare.cleanedPrompt, "LiveKit vs Jitsi");
  assert.equal(compare.modeOverride, "thinking");

  const deep = parsePlushkinDirective("/search последние релизы PostgreSQL 17");
  assert.equal(deep.command, "/search");
  assert.equal(deep.modeOverride, "deep_search");
  assert.equal(deep.cleanedPrompt, "последние релизы PostgreSQL 17");

  const thinkExplicit = parsePlushkinDirective("/think проанализируй архитектуру");
  assert.equal(thinkExplicit.modeOverride, "thinking");
  assert.equal(thinkExplicit.cleanedPrompt, "проанализируй архитектуру");

  const fastOverride = parsePlushkinDirective("/fast короткий ответ");
  assert.equal(fastOverride.modeOverride, "fast");
  assert.equal(fastOverride.cleanedPrompt, "короткий ответ");

  const plain = parsePlushkinDirective("Привет, помоги составить план спринта");
  assert.equal(plain.command, null);
  assert.equal(plain.modeOverride, null);
  assert.equal(plain.cleanedPrompt, "Привет, помоги составить план спринта");

  assert.ok(PLUSHKIN_SLASH_COMMANDS.length >= 10);
});

test("parseStructuredAiOutput extracts thinking trace, clean answer, and follow-ups", () => {
  const raw = [
    "<thinking>",
    "1. Разбираю требования к SFU.",
    "2. Сравниваю задержку и лицензии.",
    "</thinking>",
    "",
    "### Вывод",
    "Выбираем **LiveKit** [1].",
    "",
    "<followups>",
    "- Составить чек-лист миграции",
    "- Посчитать ресурсы для 100 участников",
    "- Показать docker-compose конфиг",
    "</followups>",
  ].join("\n");

  const parsed = parseStructuredAiOutput(raw);
  assert.ok(parsed.thinking?.includes("Разбираю требования"));
  assert.equal(parsed.content, "### Вывод\nВыбираем **LiveKit** [1].");
  assert.deepEqual(parsed.followUps, [
    "Составить чек-лист миграции",
    "Посчитать ресурсы для 100 участников",
    "Показать docker-compose конфиг",
  ]);
});

test("buildRefinementPrompt and isPlushkinBotConversation behave consistently", () => {
  const shorter = buildRefinementPrompt("shorter", "Исходный запрос");
  assert.ok(shorter.prompt.includes("Исходный запрос"));
  assert.equal(shorter.mode, "fast");

  const table = buildRefinementPrompt("table", "Сравни Redis и Memcached");
  assert.ok(table.prompt.includes("Markdown-таблицы"));
  assert.equal(table.mode, "thinking");

  assert.equal(
    isPlushkinBotConversation({
      type: "dm",
      peerUser: { role: "ai_agent", email: "plushkin@ai.lsm.local" },
    }),
    true,
  );
  assert.equal(
    isPlushkinBotConversation({
      type: "dm",
      peerUser: { role: "user", email: "ivan@example.com" },
    }),
    false,
  );
  assert.equal(
    isPlushkinBotConversation({
      type: "group",
      peerUser: { role: "ai_agent", email: "plushkin@ai.lsm.local" },
    }),
    false,
  );
  assert.equal(
    isPlushkinBotConversation({
      type: "dm",
      peerUser: { role: "ai_agent", email: "bot.helper@bots.lsm.local" },
    }),
    false,
  );

  assert.equal(
    stripMarkdownForPreview("## Сравнительный анализ\n- [ ] Проверить **LiveKit**"),
    "Сравнительный анализ Проверить LiveKit",
  );
});

test("pluralRu handles Russian 1/2-4/5+ and 11-14 exceptions accurately", () => {
  assert.equal(pluralRu(1, "реплика", "реплики", "реплик"), "реплика");
  assert.equal(pluralRu(2, "реплика", "реплики", "реплик"), "реплики");
  assert.equal(pluralRu(4, "реплика", "реплики", "реплик"), "реплики");
  assert.equal(pluralRu(5, "реплика", "реплики", "реплик"), "реплик");
  assert.equal(pluralRu(11, "шаг", "шага", "шагов"), "шагов");
  assert.equal(pluralRu(12, "шаг", "шага", "шагов"), "шагов");
  assert.equal(pluralRu(21, "шаг", "шага", "шагов"), "шаг");
  assert.equal(pluralRu(22, "шаг", "шага", "шагов"), "шага");
  assert.equal(pluralRu(25, "шаг", "шага", "шагов"), "шагов");
});

test("tokenizeCodeLine handles language-aware comments and private JS fields", () => {
  const jsTokens = tokenizeCodeLine("const val = this.#secret + 42; // ok", "typescript");
  assert.ok(jsTokens.some((t) => t.kind === "keyword" && t.text === "const"));
  assert.ok(jsTokens.some((t) => t.kind === "number" && t.text === "42"));
  assert.ok(jsTokens.some((t) => t.kind === "comment" && t.text === "// ok"));
  assert.ok(!jsTokens.some((t) => t.kind === "comment" && t.text.includes("#secret")));

  const pyTokens = tokenizeCodeLine("def run(): # python note", "python");
  assert.ok(pyTokens.some((t) => t.kind === "keyword" && t.text === "def"));
  assert.ok(pyTokens.some((t) => t.kind === "comment" && t.text === "# python note"));

  assert.equal(extensionForCodeLang("typescript"), "ts");
  assert.equal(extensionForCodeLang("python"), "py");
  assert.equal(extensionForCodeLang(null), "txt");

  const multiLineTs = tokenizeCodeBlock(
    "/* start\n still comment */\nconst x = `line1\nline2`;",
    "ts",
  );
  assert.equal(multiLineTs.length, 4);
  assert.equal(multiLineTs[0]?.[0]?.kind, "comment");
  assert.equal(multiLineTs[1]?.[0]?.kind, "comment");
  assert.ok(multiLineTs[3]?.some((t) => t.kind === "string" && t.text.includes("line2")));

  const pyDoc = tokenizeCodeBlock('"""\ndocstring body\n"""\nx = 1', "python");
  assert.equal(pyDoc[1]?.[0]?.kind, "string");
});

test("LaTeX math parsing and self-hosted Mermaid SVG renderer work cleanly", () => {
  const md =
    "Формула $E = mc^2$ и цена $100 не ломаются.\n\n$$\n\\sum_{i=1}^n x_i \\le \\infty\n$$";
  const blocks = parseMessageMarkdown(md);
  const para = blocks.find((b) => b.type === "paragraph");
  assert.ok(para && para.type === "paragraph");
  assert.ok(para.children.some((n) => n.type === "math" && n.tex === "E = mc^2"));
  assert.ok(!para.children.some((n) => n.type === "math" && n.tex.includes("100")));
  const mathBlock = blocks.find((b) => b.type === "math_block");
  assert.ok(mathBlock && mathBlock.type === "math_block");
  assert.ok(formatLatexToUnicode(mathBlock.tex).includes("∑"));
  assert.ok(formatLatexToUnicode(mathBlock.tex).includes("≤"));

  const flowSvg = renderMermaidToSvg(
    "flowchart LR\n  A[Client] --> B[LiveKit SFU]\n  B --> C[Plushkin AI]",
  );
  assert.ok(flowSvg?.startsWith("<svg"));
  assert.ok(flowSvg?.includes("LiveKit SFU"));

  const seqSvg = renderMermaidToSvg(
    "sequenceDiagram\n  User->>Plushkin: /compare\n  alt cached\n  Plushkin-->>User: Markdown\n  end",
    "light",
  );
  assert.ok(seqSvg?.startsWith("<svg"));
  assert.ok(seqSvg?.includes("Plushkin"));
  assert.ok(seqSvg?.includes("#f8fafc"));
  assert.ok(seqSvg?.includes("ALT"));

  assert.equal(formatLatexToUnicode("\\frac{a + b}{c}"), "(a + b) / (c)");
  assert.ok(
    formatLatexToUnicode("\\begin{pmatrix}1 & 2\\\\3 & 4\\end{pmatrix}").includes("1, 2 ; 3, 4"),
  );

  const artSvg = generateProceduralSvgArt("Нейросеть Плюшкина", "dark");
  assert.ok(artSvg.startsWith("<svg") && artSvg.includes("Нейросеть Плюшкина"));

  assert.equal(parsePlushkinDirective("/remember Наш стек TS").command, "/remember");
  assert.equal(parsePlushkinDirective("/imagine Архитектура").command, "/imagine");
  const longVer = aiMessageVersionSchema.safeParse({
    content: "A".repeat(12_000),
    mode: "thinking",
    createdAt: new Date().toISOString(),
  });
  assert.equal(longVer.success, true);
});
