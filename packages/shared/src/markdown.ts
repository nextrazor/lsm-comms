/**
 * Zero-XSS structured Markdown parser for chat messages.
 * Produces a typed AST (blocks + inline nodes) and never emits raw HTML strings.
 */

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
  | {
      type: "mention";
      raw: string;
      target: string;
      isAll: boolean;
      isAi: boolean;
    };

export type MarkdownBlockNode =
  | { type: "paragraph"; children: MarkdownInlineNode[] }
  | { type: "code_block"; language: string | null; code: string }
  | { type: "blockquote"; children: MarkdownBlockNode[] };

const TRAILING_PUNCTUATION_RE = /[.,;:!?'"\u00BB\u201D\u2019\u2026<>]+$/;
const URL_START_RE = /^https?:\/\/[^\s<>"'`]+/i;
const MENTION_BODY_RE = /^@([\p{L}\p{N}_-]{1,64})/u;
const WORD_OR_EMAIL_PREFIX_RE = /[\p{L}\p{N}._%+-]/u;
const WORD_OR_UNDERSCORE_RE = /[\p{L}\p{N}_]/u;
const DELIMITER_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
];

/**
 * Strips unbalanced closing delimiters and trailing sentence punctuation from a candidate URL.
 * Validates that the resulting URL parses cleanly as HTTP or HTTPS with a non-empty hostname.
 */
export function cleanMatchedUrl(rawCandidate: string): { url: string; trailing: string } | null {
  let candidate = rawCandidate;

  while (candidate.length > 0) {
    const prev = candidate;
    candidate = candidate.replace(TRAILING_PUNCTUATION_RE, "");

    for (const [open, close] of DELIMITER_PAIRS) {
      while (candidate.endsWith(close)) {
        let openCount = 0;
        let closeCount = 0;
        for (let i = 0; i < candidate.length; i += 1) {
          if (candidate[i] === open) openCount += 1;
          else if (candidate[i] === close) closeCount += 1;
        }
        if (closeCount > openCount) candidate = candidate.slice(0, -1);
        else break;
      }
    }

    if (candidate === prev) break;
  }

  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
      return null;
    }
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

  let depthParen = 1;
  let j = closeBracket + 2;
  while (j < text.length && depthParen > 0) {
    const c = text[j]!;
    if (c === "\n") break;
    if (c === "(") depthParen += 1;
    else if (c === ")") depthParen -= 1;
    if (depthParen === 0) break;
    j += 1;
  }
  if (depthParen !== 0) return null;
  return { label, target: text.slice(closeBracket + 2, j).trim(), nextIndex: j + 1 };
}

function matchRawUrlAt(text: string, index: number): string | null {
  const ch = text[index];
  if (ch !== "h" && ch !== "H") return null;
  const lower7 = text.slice(index, index + 8).toLowerCase();
  if (!lower7.startsWith("http://") && !lower7.startsWith("https://")) return null;
  const prevChar = index > 0 ? text[index - 1]! : "";
  if (prevChar && /[\p{L}\p{N}]/u.test(prevChar)) return null;
  return URL_START_RE.exec(text.slice(index))?.[0] ?? null;
}

/**
 * Extracts clean unique HTTP/HTTPS URLs from message text in order of appearance.
 * Supports both raw URLs and markdown `[label](url)` links without trailing `)`.
 */
export function extractUrlsFromText(text: string): string[] {
  if (!text) return [];
  const urls: string[] = [];
  const seen = new Set<string>();
  const addUrl = (rawCandidate: string) => {
    const cleaned = cleanMatchedUrl(rawCandidate);
    if (cleaned && !seen.has(cleaned.url)) {
      seen.add(cleaned.url);
      urls.push(cleaned.url);
    }
  };

  let i = 0;
  while (i < text.length) {
    const bracketLink = matchBracketLink(text, i);
    if (bracketLink && /^https?:\/\//i.test(bracketLink.target)) {
      addUrl(bracketLink.target);
      i = bracketLink.nextIndex;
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
  if (last && last.type === "text") {
    last.text += value;
  } else {
    nodes.push({ type: "text", text: value });
  }
}

function findInlineDelimiterClose(
  input: string,
  fromIndex: number,
  delimiter: string,
): number {
  let idx = fromIndex;
  while (idx < input.length) {
    const found = input.indexOf(delimiter, idx);
    if (found === -1) return -1;

    if (
      delimiter === "**" &&
      input[found + 2] === "*" &&
      input[found + 3] !== "*" &&
      input[found] &&
      !/\s/.test(input[found - 1] ?? "")
    ) {
      return found + 1;
    }

    const charBefore = input[found - 1];
    if (charBefore && !/\s/.test(charBefore)) {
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

type SymmetricInlineType = "bold" | "strike" | "spoiler";

function trySymmetricInline(
  text: string,
  i: number,
  delimiter: "**" | "~~" | "||",
  type: SymmetricInlineType,
  depth: number,
): { node: MarkdownInlineNode; nextIndex: number } | null {
  const ch = delimiter[0]!;
  if (text[i] !== ch || text[i + 1] !== ch) return null;
  const nextChar = text[i + 2];
  const isTripleBold =
    delimiter === "**" &&
    nextChar === "*" &&
    Boolean(text[i + 3]) &&
    !/\s/.test(text[i + 3]!) &&
    text[i + 3] !== "*";
  if (!nextChar || /\s/.test(nextChar) || (nextChar === ch && !isTripleBold)) {
    return null;
  }
  const closeIdx = findInlineDelimiterClose(text, i + 2, delimiter);
  if (closeIdx <= i + 2) return null;
  return {
    node: { type, children: parseInlineNodes(text.slice(i + 2, closeIdx), depth + 1) },
    nextIndex: closeIdx + 2,
  };
}

function parseInlineNodes(text: string, depth = 0): MarkdownInlineNode[] {
  if (!text) return [];
  if (depth > 8) return [{ type: "text", text }];

  const nodes: MarkdownInlineNode[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;

    // 1. Inline code (`...` or ``...``)
    if (ch === "`") {
      let tickCount = 1;
      while (text[i + tickCount] === "`") tickCount += 1;
      const closingFence = "`".repeat(tickCount);
      const searchStart = i + tickCount;
      let closeIdx = text.indexOf(closingFence, searchStart);
      while (closeIdx !== -1) {
        if (text[closeIdx - 1] !== "`" && text[closeIdx + tickCount] !== "`") break;
        closeIdx = text.indexOf(closingFence, closeIdx + 1);
      }
      if (closeIdx !== -1) {
        let code = text.slice(searchStart, closeIdx);
        if (code.length >= 2 && code.startsWith(" ") && code.endsWith(" ") && /[^ ]/.test(code)) {
          code = code.slice(1, -1);
        }
        if (code.length > 0 && !code.includes("\n")) {
          nodes.push({ type: "code", code });
          i = closeIdx + tickCount;
          continue;
        }
      }
      pushText(nodes, text.slice(i, i + tickCount));
      i += tickCount;
      continue;
    }

    // 1b. Markdown links & Date entities: [label](https://...) or [label](date:ISO)
    if (ch === "[") {
      const bracketLink = matchBracketLink(text, i);
      if (bracketLink) {
        const { label, target, nextIndex } = bracketLink;
        if (target.toLowerCase().startsWith("date:")) {
          const isoRaw = target.slice(5).trim();
          const timestampMs = Date.parse(isoRaw);
          if (isoRaw && Number.isFinite(timestampMs)) {
            nodes.push({ type: "date", iso: new Date(timestampMs).toISOString(), timestampMs, label });
            i = nextIndex;
            continue;
          }
        } else {
          const cleaned = cleanMatchedUrl(target);
          if (cleaned && cleaned.trailing === "") {
            nodes.push({
              type: "link",
              url: cleaned.url,
              label,
              children: parseInlineNodes(label, depth + 1),
            });
            i = nextIndex;
            continue;
          }
        }
      }
    }

    // 2. Auto-linked HTTP/HTTPS URL (matched BEFORE formatting/mentions)
    const rawUrl = matchRawUrlAt(text, i);
    if (rawUrl) {
      const cleaned = cleanMatchedUrl(rawUrl);
      if (cleaned) {
        nodes.push({ type: "link", url: cleaned.url, label: cleaned.url });
        i += cleaned.url.length;
        continue;
      }
    }

    // 3. Symmetric formatting (**bold**, ~~strike~~, ||spoiler||)
    const sym =
      trySymmetricInline(text, i, "**", "bold", depth) ??
      trySymmetricInline(text, i, "~~", "strike", depth) ??
      trySymmetricInline(text, i, "||", "spoiler", depth);
    if (sym) {
      nodes.push(sym.node);
      i = sym.nextIndex;
      continue;
    }

    // 4. Italic (*...*) — intentionally does NOT use `_` so snake_case stays untouched
    if (ch === "*" && text[i + 1] !== "*" && text[i + 1] && !/\s/.test(text[i + 1]!)) {
      const closeIdx = findInlineDelimiterClose(text, i + 1, "*");
      if (closeIdx > i + 1) {
        nodes.push({ type: "italic", children: parseInlineNodes(text.slice(i + 1, closeIdx), depth + 1) });
        i = closeIdx + 1;
        continue;
      }
    }

    // 5. Underline (__...__) with word-boundary guards so snake_case / __dunder__ stay untouched
    if (ch === "_" && text[i + 1] === "_") {
      const prevChar = i > 0 ? text[i - 1]! : "";
      const nextChar = text[i + 2];
      if ((!prevChar || !WORD_OR_UNDERSCORE_RE.test(prevChar)) && nextChar && !/\s/.test(nextChar) && nextChar !== "_") {
        let searchFrom = i + 2;
        let matchedEnd = -1;
        while (searchFrom < text.length) {
          const closeIdx = findInlineDelimiterClose(text, searchFrom, "__");
          if (closeIdx <= i + 2) break;
          const afterChar = text[closeIdx + 2] ?? "";
          if (!afterChar || !WORD_OR_UNDERSCORE_RE.test(afterChar)) {
            nodes.push({ type: "underline", children: parseInlineNodes(text.slice(i + 2, closeIdx), depth + 1) });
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

    // 6. @mentions (@all, @Плюшкин, @Name) — avoid matching emails
    if (ch === "@") {
      const prevChar = i > 0 ? text[i - 1]! : "";
      if (!prevChar || !WORD_OR_EMAIL_PREFIX_RE.test(prevChar)) {
        const mentionMatch = MENTION_BODY_RE.exec(text.slice(i));
        if (mentionMatch) {
          const raw = mentionMatch[0];
          const target = mentionMatch[1]!;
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
    }

    let nextSpecial = i + 1;
    while (nextSpecial < text.length && !"`[*~_|@hH".includes(text[nextSpecial]!)) {
      nextSpecial += 1;
    }
    pushText(nodes, text.slice(i, nextSpecial));
    i = nextSpecial;
  }

  return nodes;
}

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,})([^`]*)$/;
const BLOCKQUOTE_LINE_RE = /^[ \t]{0,3}> ?(.*)$/;

function findClosingFenceLine(lines: string[], openIdx: number, fenceLen: number): number {
  const closeFenceRe = new RegExp(`^[ \\t]{0,3}\`{${fenceLen},}[ \\t]*$`);
  for (let j = openIdx + 1; j < lines.length; j += 1) {
    if (closeFenceRe.test(lines[j]!)) return j;
  }
  return -1;
}

function parseBlockLines(lines: string[], depth = 0): MarkdownBlockNode[] {
  const blocks: MarkdownBlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const closeLineIdx = findClosingFenceLine(lines, i, fenceMatch[1]!.length);
      if (closeLineIdx !== -1) {
        blocks.push({
          type: "code_block",
          language: fenceMatch[2]!.trim() || null,
          code: lines.slice(i + 1, closeLineIdx).join("\n"),
        });
        i = closeLineIdx + 1;
        continue;
      }
    }

    if (depth < 8 && BLOCKQUOTE_LINE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qMatch = BLOCKQUOTE_LINE_RE.exec(lines[i]!);
        if (!qMatch) break;
        quoteLines.push(qMatch[1]!);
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

    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", children: parseInlineNodes(paraLines.join("\n")) });
    }
  }

  return blocks;
}

/**
 * Parses a chat message string into a zero-XSS structured Markdown AST.
 */
export function parseMessageMarkdown(text: string): MarkdownBlockNode[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return [];
  return parseBlockLines(normalized.split("\n"));
}
