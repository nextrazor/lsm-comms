export type MarkdownInlineNode =
  | { type: "text"; text: string }
  | { type: "code"; code: string }
  | { type: "bold"; children: MarkdownInlineNode[] }
  | { type: "italic"; children: MarkdownInlineNode[] }
  | { type: "underline"; children: MarkdownInlineNode[] }
  | { type: "strike"; children: MarkdownInlineNode[] }
  | { type: "spoiler"; children: MarkdownInlineNode[] }
  | { type: "link"; url: string; label: string; children?: MarkdownInlineNode[] }
  | { type: "date"; iso: string; timestampMs: number; label: string }
  | { type: "custom_emoji"; id: string; fallback: string }
  | { type: "mention"; raw: string; target: string; isAll: boolean; isAi: boolean }
  | { type: "citation"; index: number }
  | { type: "math"; tex: string };

export interface MarkdownListItem {
  children: MarkdownInlineNode[];
  checked?: boolean;
}

export type MarkdownTableAlign = "left" | "center" | "right" | null;

export type MarkdownBlockNode =
  | { type: "paragraph"; children: MarkdownInlineNode[] }
  | { type: "heading"; level: 1 | 2 | 3 | 4; children: MarkdownInlineNode[] }
  | { type: "list"; ordered: boolean; items: MarkdownListItem[] }
  | {
      type: "table";
      headers: MarkdownInlineNode[][];
      alignments: MarkdownTableAlign[];
      rows: MarkdownInlineNode[][][];
    }
  | { type: "hr" }
  | { type: "code_block"; language: string | null; code: string }
  | { type: "math_block"; tex: string }
  | { type: "blockquote"; expandable?: boolean; children: MarkdownBlockNode[] };

const TRAILING_PUNCT_RE = /[.,;:!?'"\u00BB\u201D\u2019\u2026<>]+$/;
const URL_START_RE = /^https?:\/\/[^\s<>"'`]+/i;
const MENTION_BODY_RE = /^@([\p{L}\p{N}_-]{1,64})/u;
const WORD_OR_EMAIL_PREFIX_RE = /[\p{L}\p{N}._%+-]/u;
const WORD_OR_UNDERSCORE_RE = /[\p{L}\p{N}_]/u;
const DELIMITER_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
];
const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,})([^`]*)$/;
const EXPANDABLE_QUOTE_LINE_RE = /^[ \t]{0,3}>> ?(.*)$/;
const BLOCKQUOTE_LINE_RE = /^[ \t]{0,3}> ?(.*)$/;
const HEADING_LINE_RE = /^[ \t]{0,3}(#{1,4})[ \t]+(.+?)[ \t]*#*$/;
const HR_LINE_RE = /^[ \t]{0,3}(?:[-*_][ \t]*){3,}$/;
const UL_ITEM_RE = /^[ \t]{0,3}[-*•][ \t]+(.*)$/;
const OL_ITEM_RE = /^[ \t]{0,3}\d+[.)][ \t]+(.*)$/;
const TASK_PREFIX_RE = /^\[( |x|X)\][ \t]+(.*)$/;
const TABLE_SEP_RE = /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/;
const CITATION_RE = /^\[(\d{1,2})\](?!\()/;

export function cleanMatchedUrl(rawCandidate: string): { url: string; trailing: string } | null {
  let candidate = rawCandidate;
  while (candidate.length > 0) {
    const prev = candidate;
    candidate = candidate.replace(TRAILING_PUNCT_RE, "");
    for (const [open, close] of DELIMITER_PAIRS) {
      while (candidate.endsWith(close)) {
        let openC = 0;
        let closeC = 0;
        for (let i = 0; i < candidate.length; i += 1) {
          if (candidate[i] === open) openC += 1;
          else if (candidate[i] === close) closeC += 1;
        }
        if (closeC > openC) candidate = candidate.slice(0, -1);
        else break;
      }
    }
    if (candidate === prev) break;
  }
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname)
      return null;
  } catch {
    return null;
  }
  return { url: candidate, trailing: rawCandidate.slice(candidate.length) };
}

function matchBracketLink(
  text: string,
  start: number,
): { label: string; target: string; nextIndex: number } | null {
  if (text[start] !== "[") return null;
  const closeBracket = text.indexOf("]", start + 1);
  if (closeBracket <= start + 1 || text[closeBracket + 1] !== "(") return null;
  const label = text.slice(start + 1, closeBracket);
  if (label.includes("\n") || label.includes("[")) return null;
  let depth = 1;
  let j = closeBracket + 2;
  while (j < text.length && depth > 0) {
    const c = text[j]!;
    if (c === "\n") break;
    if (c === "(") depth += 1;
    else if (c === ")") depth -= 1;
    if (depth === 0) break;
    j += 1;
  }
  return depth === 0
    ? { label, target: text.slice(closeBracket + 2, j).trim(), nextIndex: j + 1 }
    : null;
}

function matchRawUrlAt(text: string, index: number): string | null {
  const ch = text[index];
  if (ch !== "h" && ch !== "H") return null;
  const lower8 = text.slice(index, index + 8).toLowerCase();
  if (!lower8.startsWith("http://") && !lower8.startsWith("https://")) return null;
  const prevChar = index > 0 ? text[index - 1]! : "";
  return prevChar && /[\p{L}\p{N}]/u.test(prevChar)
    ? null
    : (URL_START_RE.exec(text.slice(index))?.[0] ?? null);
}

export function extractUrlsFromText(text: string): string[] {
  if (!text) return [];
  const urls: string[] = [];
  const seen = new Set<string>();
  const addUrl = (raw: string) => {
    const c = cleanMatchedUrl(raw);
    if (c && !seen.has(c.url)) {
      seen.add(c.url);
      urls.push(c.url);
    }
  };
  for (let i = 0; i < text.length; ) {
    const bl = matchBracketLink(text, i);
    if (bl && /^https?:\/\//i.test(bl.target)) {
      addUrl(bl.target);
      i = bl.nextIndex;
      continue;
    }
    const rawUrl = matchRawUrlAt(text, i);
    if (rawUrl) {
      addUrl(rawUrl);
      i += rawUrl.length;
      continue;
    }
    i += 1;
  }
  return urls;
}

function pushText(nodes: MarkdownInlineNode[], value: string): void {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last?.type === "text") last.text += value;
  else nodes.push({ type: "text", text: value });
}

function findInlineDelimiterClose(input: string, fromIndex: number, delimiter: string): number {
  for (let idx = fromIndex; idx < input.length; ) {
    const found = input.indexOf(delimiter, idx);
    if (found === -1) return -1;
    if (
      delimiter === "**" &&
      input[found + 2] === "*" &&
      input[found + 3] !== "*" &&
      input[found] &&
      !/\s/.test(input[found - 1] ?? "")
    )
      return found + 1;
    const before = input[found - 1];
    if (before && !/\s/.test(before)) {
      if (delimiter === "*" && input[found + 1] === "*") {
        if (input[found + 2] === "*") return found;
        idx = found + 2;
        continue;
      }
      return found;
    }
    idx = found + delimiter.length;
  }
  return -1;
}

function trySymmetricInline(
  text: string,
  i: number,
  delimiter: "**" | "~~" | "||",
  type: "bold" | "strike" | "spoiler",
  depth: number,
): { node: MarkdownInlineNode; nextIndex: number } | null {
  const ch = delimiter[0]!;
  if (text[i] !== ch || text[i + 1] !== ch) return null;
  const nextChar = text[i + 2];
  const isTriple =
    delimiter === "**" &&
    nextChar === "*" &&
    Boolean(text[i + 3]) &&
    !/\s/.test(text[i + 3]!) &&
    text[i + 3] !== "*";
  if (!nextChar || /\s/.test(nextChar) || (nextChar === ch && !isTriple)) return null;
  const closeIdx = findInlineDelimiterClose(text, i + 2, delimiter);
  return closeIdx > i + 2
    ? {
        node: { type, children: parseInlineNodes(text.slice(i + 2, closeIdx), depth + 1) },
        nextIndex: closeIdx + 2,
      }
    : null;
}

function parseInlineNodes(text: string, depth = 0): MarkdownInlineNode[] {
  if (!text) return [];
  if (depth > 8) return [{ type: "text", text }];
  const nodes: MarkdownInlineNode[] = [];
  for (let i = 0; i < text.length; ) {
    const ch = text[i]!;
    if (ch === "`") {
      let ticks = 1;
      while (text[i + ticks] === "`") ticks += 1;
      const fence = "`".repeat(ticks);
      const start = i + ticks;
      let closeIdx = text.indexOf(fence, start);
      while (closeIdx !== -1 && (text[closeIdx - 1] === "`" || text[closeIdx + ticks] === "`"))
        closeIdx = text.indexOf(fence, closeIdx + 1);
      if (closeIdx !== -1) {
        let code = text.slice(start, closeIdx);
        if (code.length >= 2 && code.startsWith(" ") && code.endsWith(" ") && /[^ ]/.test(code))
          code = code.slice(1, -1);
        if (code.length > 0 && !code.includes("\n")) {
          nodes.push({ type: "code", code });
          i = closeIdx + ticks;
          continue;
        }
      }
      pushText(nodes, text.slice(i, i + ticks));
      i += ticks;
      continue;
    }
    if (ch === "[") {
      const cit = CITATION_RE.exec(text.slice(i));
      if (cit) {
        const idxNum = Number(cit[1]);
        if (idxNum >= 1 && idxNum <= 30) {
          nodes.push({ type: "citation", index: idxNum });
          i += cit[0].length;
          continue;
        }
      }
      const bl = matchBracketLink(text, i);
      if (bl?.target.toLowerCase().startsWith("date:")) {
        const isoRaw = bl.target.slice(5).trim();
        const ts = Date.parse(isoRaw);
        if (isoRaw && Number.isFinite(ts)) {
          nodes.push({
            type: "date",
            iso: new Date(ts).toISOString(),
            timestampMs: ts,
            label: bl.label,
          });
          i = bl.nextIndex;
          continue;
        }
      } else if (bl?.target.toLowerCase().startsWith("emoji:")) {
        const emojiId = bl.target.slice(6).trim();
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(emojiId)) {
          nodes.push({
            type: "custom_emoji",
            id: emojiId.toLowerCase(),
            fallback: bl.label.trim() || "🙂",
          });
          i = bl.nextIndex;
          continue;
        }
      } else if (bl) {
        const cleaned = cleanMatchedUrl(bl.target);
        if (cleaned && cleaned.trailing === "") {
          nodes.push({
            type: "link",
            url: cleaned.url,
            label: bl.label,
            children: parseInlineNodes(bl.label, depth + 1),
          });
          i = bl.nextIndex;
          continue;
        }
      }
    }
    const rawUrl = matchRawUrlAt(text, i);
    if (rawUrl) {
      const cleaned = cleanMatchedUrl(rawUrl);
      if (cleaned) {
        nodes.push({ type: "link", url: cleaned.url, label: cleaned.url });
        i += cleaned.url.length;
        continue;
      }
    }
    const sym =
      trySymmetricInline(text, i, "**", "bold", depth) ??
      trySymmetricInline(text, i, "~~", "strike", depth) ??
      trySymmetricInline(text, i, "||", "spoiler", depth);
    if (sym) {
      nodes.push(sym.node);
      i = sym.nextIndex;
      continue;
    }
    if (ch === "*" && text[i + 1] !== "*" && text[i + 1] && !/\s/.test(text[i + 1]!)) {
      const closeIdx = findInlineDelimiterClose(text, i + 1, "*");
      if (closeIdx > i + 1) {
        nodes.push({
          type: "italic",
          children: parseInlineNodes(text.slice(i + 1, closeIdx), depth + 1),
        });
        i = closeIdx + 1;
        continue;
      }
    }
    if (ch === "_" && text[i + 1] === "_") {
      const prevChar = i > 0 ? text[i - 1]! : "";
      const nextChar = text[i + 2];
      if (
        (!prevChar || !WORD_OR_UNDERSCORE_RE.test(prevChar)) &&
        nextChar &&
        !/\s/.test(nextChar) &&
        nextChar !== "_"
      ) {
        let searchFrom = i + 2;
        let matchedEnd = -1;
        while (searchFrom < text.length) {
          const closeIdx = findInlineDelimiterClose(text, searchFrom, "__");
          if (closeIdx <= i + 2) break;
          if (!text[closeIdx + 2] || !WORD_OR_UNDERSCORE_RE.test(text[closeIdx + 2]!)) {
            nodes.push({
              type: "underline",
              children: parseInlineNodes(text.slice(i + 2, closeIdx), depth + 1),
            });
            matchedEnd = closeIdx + 2;
            break;
          }
          searchFrom = closeIdx + 2;
        }
        if (matchedEnd !== -1) {
          i = matchedEnd;
          continue;
        }
      }
    }
    if (ch === "@" && (!i || !WORD_OR_EMAIL_PREFIX_RE.test(text[i - 1]!))) {
      const m = MENTION_BODY_RE.exec(text.slice(i));
      if (m) {
        const raw = m[0];
        const target = m[1]!;
        const lower = target.toLowerCase();
        nodes.push({
          type: "mention",
          raw,
          target,
          isAll: lower === "all" || lower === "все",
          isAi: lower === "плюшкин" || lower === "plushkin",
        });
        i += raw.length;
        continue;
      }
    }
    if (ch === "$" && text[i + 1] !== "$" && text[i + 1] && !/\s/.test(text[i + 1]!)) {
      const closeIdx = text.indexOf("$", i + 1);
      if (closeIdx > i + 1 && !/\s/.test(text[closeIdx - 1]!)) {
        const inner = text.slice(i + 1, closeIdx);
        if (inner.length <= 160 && !inner.includes("\n") && /[A-Za-z\\^_=+\-*/]/.test(inner)) {
          nodes.push({ type: "math", tex: inner });
          i = closeIdx + 1;
          continue;
        }
      }
    }
    let nextSpecial = i + 1;
    while (nextSpecial < text.length && !"`[*~_|@hH$".includes(text[nextSpecial]!))
      nextSpecial += 1;
    pushText(nodes, text.slice(i, nextSpecial));
    i = nextSpecial;
  }
  return nodes;
}

function findClosingFenceLine(lines: string[], openIdx: number, fenceLen: number): number {
  const re = new RegExp(`^[ \\t]{0,3}\`{${fenceLen},}[ \\t]*$`);
  for (let j = openIdx + 1; j < lines.length; j += 1) if (re.test(lines[j]!)) return j;
  return -1;
}

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (ch === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i += 1;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableAlignments(sepLine: string): MarkdownTableAlign[] {
  return splitTableCells(sepLine).map((cell) => {
    const t = cell.trim();
    const left = t.startsWith(":");
    const right = t.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return null;
  });
}

function isBlockStartLine(lines: string[], idx: number, depth: number): boolean {
  const line = lines[idx]!;
  if (HEADING_LINE_RE.test(line) || HR_LINE_RE.test(line)) return true;
  if (UL_ITEM_RE.test(line) || OL_ITEM_RE.test(line)) return true;
  if (depth < 8 && BLOCKQUOTE_LINE_RE.test(line)) return true;
  const nextFence = FENCE_OPEN_RE.exec(line);
  if (nextFence && findClosingFenceLine(lines, idx, nextFence[1]!.length) !== -1) return true;
  if (idx + 1 < lines.length && line.includes("|") && TABLE_SEP_RE.test(lines[idx + 1]!))
    return true;
  return false;
}

function parseBlockLines(lines: string[], depth = 0): MarkdownBlockNode[] {
  const blocks: MarkdownBlockNode[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    if (line.trim() === "$$") {
      let closeMath = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (lines[j]!.trim() === "$$") {
          closeMath = j;
          break;
        }
      }
      if (closeMath !== -1) {
        blocks.push({
          type: "math_block",
          tex: lines
            .slice(i + 1, closeMath)
            .join("\n")
            .trim(),
        });
        i = closeMath + 1;
        continue;
      }
    }
    const singleMath = /^\$\$(.+?)\$\$$/.exec(line.trim());
    if (singleMath) {
      blocks.push({ type: "math_block", tex: singleMath[1]!.trim() });
      i += 1;
      continue;
    }
    const fence = FENCE_OPEN_RE.exec(line);
    if (fence) {
      const closeIdx = findClosingFenceLine(lines, i, fence[1]!.length);
      if (closeIdx !== -1) {
        blocks.push({
          type: "code_block",
          language: fence[2]!.trim() || null,
          code: lines.slice(i + 1, closeIdx).join("\n"),
        });
        i = closeIdx + 1;
        continue;
      }
    }
    const heading = HEADING_LINE_RE.exec(line);
    if (heading) {
      const level = Math.min(4, Math.max(1, heading[1]!.length)) as 1 | 2 | 3 | 4;
      blocks.push({ type: "heading", level, children: parseInlineNodes(heading[2]!.trim()) });
      i += 1;
      continue;
    }
    if (HR_LINE_RE.test(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }
    if (i + 1 < lines.length && line.includes("|") && TABLE_SEP_RE.test(lines[i + 1]!)) {
      const rawHeaders = splitTableCells(line);
      const alignments = parseTableAlignments(lines[i + 1]!);
      if (rawHeaders.length >= 2) {
        i += 2;
        const rows: MarkdownInlineNode[][][] = [];
        while (i < lines.length) {
          const rowLine = lines[i]!;
          if (rowLine.trim() === "" || !rowLine.includes("|")) break;
          const cells = splitTableCells(rowLine);
          const padded = rawHeaders.map((_, colIdx) => parseInlineNodes(cells[colIdx] ?? ""));
          rows.push(padded);
          i += 1;
        }
        blocks.push({
          type: "table",
          headers: rawHeaders.map((h) => parseInlineNodes(h)),
          alignments,
          rows,
        });
        continue;
      }
    }
    if (UL_ITEM_RE.test(line) || OL_ITEM_RE.test(line)) {
      const ordered = OL_ITEM_RE.test(line) && !UL_ITEM_RE.test(line);
      const itemRe = ordered ? OL_ITEM_RE : UL_ITEM_RE;
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const m = itemRe.exec(lines[i]!);
        if (!m) break;
        const body = m[1]!.trim();
        const task = !ordered ? TASK_PREFIX_RE.exec(body) : null;
        if (task) {
          items.push({
            checked: task[1]!.toLowerCase() === "x",
            children: parseInlineNodes(task[2]!.trim()),
          });
        } else {
          items.push({ children: parseInlineNodes(body) });
        }
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({ type: "list", ordered, items });
        continue;
      }
    }
    if (depth < 8 && EXPANDABLE_QUOTE_LINE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const q = EXPANDABLE_QUOTE_LINE_RE.exec(lines[i]!);
        if (!q) break;
        quoteLines.push(q[1]!);
        i += 1;
      }
      blocks.push({
        type: "blockquote",
        expandable: true,
        children: parseBlockLines(quoteLines, depth + 1),
      });
      continue;
    }
    if (depth < 8 && BLOCKQUOTE_LINE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        if (EXPANDABLE_QUOTE_LINE_RE.test(lines[i]!)) break;
        const q = BLOCKQUOTE_LINE_RE.exec(lines[i]!);
        if (!q) break;
        quoteLines.push(q[1]!);
        i += 1;
      }
      blocks.push({ type: "blockquote", children: parseBlockLines(quoteLines, depth + 1) });
      continue;
    }
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i]!;
      if (cur.trim() === "") break;
      if (paraLines.length > 0 && isBlockStartLine(lines, i, depth)) break;
      paraLines.push(cur);
      i += 1;
    }
    if (paraLines.length > 0)
      blocks.push({ type: "paragraph", children: parseInlineNodes(paraLines.join("\n")) });
  }
  return blocks;
}

export function parseMessageMarkdown(text: string): MarkdownBlockNode[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n?/g, "\n");
  return normalized.trim() ? parseBlockLines(normalized.split("\n")) : [];
}
