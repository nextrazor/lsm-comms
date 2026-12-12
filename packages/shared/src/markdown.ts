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
  | { type: "mention"; raw: string; target: string; isAll: boolean; isAi: boolean };

export type MarkdownBlockNode =
  | { type: "paragraph"; children: MarkdownInlineNode[] }
  | { type: "code_block"; language: string | null; code: string }
  | { type: "blockquote"; children: MarkdownBlockNode[] };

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
const BLOCKQUOTE_LINE_RE = /^[ \t]{0,3}> ?(.*)$/;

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
    let nextSpecial = i + 1;
    while (nextSpecial < text.length && !"`[*~_|@hH".includes(text[nextSpecial]!)) nextSpecial += 1;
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

function parseBlockLines(lines: string[], depth = 0): MarkdownBlockNode[] {
  const blocks: MarkdownBlockNode[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    if (line.trim() === "") {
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
    if (depth < 8 && BLOCKQUOTE_LINE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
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
      if (paraLines.length > 0) {
        if (depth < 8 && BLOCKQUOTE_LINE_RE.test(cur)) break;
        const nextFence = FENCE_OPEN_RE.exec(cur);
        if (nextFence && findClosingFenceLine(lines, i, nextFence[1]!.length) !== -1) break;
      }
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
