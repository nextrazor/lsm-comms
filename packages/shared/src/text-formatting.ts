import { cleanMatchedUrl } from "./markdown.js";

export type TextFormatAction =
  | "clear"
  | "strikethrough"
  | "underline"
  | "spoiler"
  | "monospace"
  | "code_block"
  | "italic"
  | "bold"
  | "link"
  | "date"
  | "quote"
  | "expandable_quote"
  | "heading"
  | "bullet_list"
  | "ordered_list"
  | "checklist"
  | "uppercase"
  | "lowercase"
  | "capitalize";
export interface TextFormatResult {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}
export type InlineFormatDelimiter = "**" | "*" | "__" | "~~" | "||" | "`";
export interface FormattedDateDisplay {
  full: string;
  short: string;
  relative: string;
}

function clampSelection(text: string, start: number, end: number): [number, number] {
  const safeStart = Math.max(0, Math.min(start, text.length));
  return [safeStart, Math.max(safeStart, Math.min(end, text.length))];
}

function replaceRange(
  text: string,
  start: number,
  end: number,
  replacement: string,
  selStart = start + replacement.length,
  selEnd = selStart,
): TextFormatResult {
  return {
    text: `${text.slice(0, start)}${replacement}${text.slice(end)}`,
    selectionStart: selStart,
    selectionEnd: selEnd,
  };
}

function toggleFencedCodeBlock(text: string, safeStart: number, safeEnd: number): TextFormatResult {
  const before = text.slice(0, safeStart);
  const selected = text.slice(safeStart, safeEnd);
  const after = text.slice(safeEnd);
  if (
    (before.endsWith("```\n") || before.endsWith("```")) &&
    (after.startsWith("\n```") || after.startsWith("```"))
  ) {
    const openLen = before.endsWith("```\n") ? 4 : 3;
    const closeLen = after.startsWith("\n```") ? 4 : 3;
    const nextStart = safeStart - openLen;
    return {
      text: `${before.slice(0, -openLen)}${selected}${after.slice(closeLen)}`,
      selectionStart: nextStart,
      selectionEnd: nextStart + selected.length,
    };
  }
  if (selected.startsWith("```") && selected.endsWith("```") && selected.length >= 6) {
    let inner = selected.slice(3, -3);
    if (inner.startsWith("\n")) inner = inner.slice(1);
    if (inner.endsWith("\n")) inner = inner.slice(0, -1);
    return replaceRange(text, safeStart, safeEnd, inner, safeStart, safeStart + inner.length);
  }
  return replaceRange(
    text,
    safeStart,
    safeEnd,
    `\`\`\`\n${selected}\n\`\`\``,
    safeStart + 4,
    safeStart + 4 + selected.length,
  );
}

export function toggleInlineFormat(
  text: string,
  start: number,
  end: number,
  delimiter: InlineFormatDelimiter,
): TextFormatResult {
  const [safeStart, safeEnd] = clampSelection(text, start, end);
  const selected = text.slice(safeStart, safeEnd);
  if (delimiter === "`" && selected.includes("\n"))
    return toggleFencedCodeBlock(text, safeStart, safeEnd);

  const len = delimiter.length;
  const before = text.slice(0, safeStart);
  const after = text.slice(safeEnd);
  if (
    before.endsWith(delimiter) &&
    after.startsWith(delimiter) &&
    !(delimiter === "*" && (before.endsWith("**") || after.startsWith("**")))
  ) {
    const nextStart = safeStart - len;
    return {
      text: `${before.slice(0, -len)}${selected}${after.slice(len)}`,
      selectionStart: nextStart,
      selectionEnd: nextStart + selected.length,
    };
  }
  if (
    selected.length >= len * 2 &&
    selected.startsWith(delimiter) &&
    selected.endsWith(delimiter) &&
    !(delimiter === "*" && (selected.startsWith("**") || selected.endsWith("**")))
  ) {
    const inner = selected.slice(len, -len);
    return replaceRange(text, safeStart, safeEnd, inner, safeStart, safeStart + inner.length);
  }
  return replaceRange(
    text,
    safeStart,
    safeEnd,
    `${delimiter}${selected}${delimiter}`,
    safeStart + len,
    safeStart + len + selected.length,
  );
}

export function toggleCodeBlockFormat(text: string, start: number, end: number): TextFormatResult {
  const [safeStart, safeEnd] = clampSelection(text, start, end);
  return toggleFencedCodeBlock(text, safeStart, safeEnd);
}

export function toggleExpandableQuoteFormat(
  text: string,
  start: number,
  end: number,
): TextFormatResult {
  const [safeStart, safeEnd] = clampSelection(text, start, end);
  const lineStart = text.lastIndexOf("\n", Math.max(0, safeStart - 1)) + 1;
  const lineEndSearch = text.indexOf("\n", safeEnd);
  const lineEnd = lineEndSearch === -1 ? text.length : lineEndSearch;
  const blockSlice = text.slice(lineStart, lineEnd);
  const lines = blockSlice.split("\n");
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const allQuoted =
    lines.length > 0 && (nonEmpty.length > 0 ? nonEmpty : lines).every((l) => /^\s*>>\s?/.test(l));
  const replacement = lines
    .map((l) =>
      allQuoted
        ? l.replace(/^(\s*)>>\s?/, "$1")
        : l.trim().length === 0 && lines.length > 1
          ? ">>"
          : `>> ${l.replace(/^\s*>\s?/, "")}`,
    )
    .join("\n");
  const nextText = `${text.slice(0, lineStart)}${replacement}${text.slice(lineEnd)}`;
  if (safeStart === safeEnd) {
    const nextCursor = Math.max(
      lineStart,
      Math.min(nextText.length, safeEnd + replacement.length - blockSlice.length),
    );
    return { text: nextText, selectionStart: nextCursor, selectionEnd: nextCursor };
  }
  return {
    text: nextText,
    selectionStart: lineStart,
    selectionEnd: lineStart + replacement.length,
  };
}

export function toggleHeadingFormat(
  text: string,
  start: number,
  end: number,
  level: 1 | 2 | 3 = 2,
): TextFormatResult {
  const [safeStart, safeEnd] = clampSelection(text, start, end);
  const lineStart = text.lastIndexOf("\n", Math.max(0, safeStart - 1)) + 1;
  const lineEndSearch = text.indexOf("\n", safeEnd);
  const lineEnd = lineEndSearch === -1 ? text.length : lineEndSearch;
  const blockSlice = text.slice(lineStart, lineEnd);
  const prefix = `${"#".repeat(level)} `;
  const lines = blockSlice.split("\n");
  const allSame = lines.every((l) => l.trim().length === 0 || l.startsWith(prefix));
  const replacement = lines
    .map((l) => {
      if (l.trim().length === 0 && lines.length > 1) return l;
      if (allSame) return l.replace(/^#{1,4}\s+/, "");
      return `${prefix}${l.replace(/^#{1,4}\s+/, "")}`;
    })
    .join("\n");
  const nextText = `${text.slice(0, lineStart)}${replacement}${text.slice(lineEnd)}`;
  if (safeStart === safeEnd) {
    const nextCursor = Math.max(
      lineStart,
      Math.min(nextText.length, safeEnd + replacement.length - blockSlice.length),
    );
    return { text: nextText, selectionStart: nextCursor, selectionEnd: nextCursor };
  }
  return {
    text: nextText,
    selectionStart: lineStart,
    selectionEnd: lineStart + replacement.length,
  };
}

export function toggleListFormat(
  text: string,
  start: number,
  end: number,
  kind: "bullet" | "ordered" | "checklist",
): TextFormatResult {
  const [safeStart, safeEnd] = clampSelection(text, start, end);
  const lineStart = text.lastIndexOf("\n", Math.max(0, safeStart - 1)) + 1;
  const lineEndSearch = text.indexOf("\n", safeEnd);
  const lineEnd = lineEndSearch === -1 ? text.length : lineEndSearch;
  const blockSlice = text.slice(lineStart, lineEnd);
  const lines = blockSlice.split("\n");
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const matcher =
    kind === "ordered"
      ? /^\s*\d+[.)]\s+/
      : kind === "checklist"
        ? /^\s*-\s+\[[ xX]\]\s+/
        : /^\s*[-*•]\s+(?!\[[ xX]\]\s)/;
  const allMatch =
    lines.length > 0 && (nonEmpty.length > 0 ? nonEmpty : lines).every((l) => matcher.test(l));
  let seq = 0;
  const replacement = lines
    .map((l) => {
      if (l.trim().length === 0 && lines.length > 1) return l;
      const stripped = l
        .replace(/^\s*-\s+\[[ xX]\]\s+/, "")
        .replace(/^\s*[-*•]\s+/, "")
        .replace(/^\s*\d+[.)]\s+/, "");
      if (allMatch) return stripped;
      seq += 1;
      if (kind === "ordered") return `${seq}. ${stripped}`;
      if (kind === "checklist") return `- [ ] ${stripped}`;
      return `- ${stripped}`;
    })
    .join("\n");
  const nextText = `${text.slice(0, lineStart)}${replacement}${text.slice(lineEnd)}`;
  if (safeStart === safeEnd) {
    const nextCursor = Math.max(
      lineStart,
      Math.min(nextText.length, safeEnd + replacement.length - blockSlice.length),
    );
    return { text: nextText, selectionStart: nextCursor, selectionEnd: nextCursor };
  }
  return {
    text: nextText,
    selectionStart: lineStart,
    selectionEnd: lineStart + replacement.length,
  };
}

export function toggleBlockquoteFormat(text: string, start: number, end: number): TextFormatResult {
  const [safeStart, safeEnd] = clampSelection(text, start, end);
  const lineStart = text.lastIndexOf("\n", Math.max(0, safeStart - 1)) + 1;
  const lineEndSearch = text.indexOf("\n", safeEnd);
  const lineEnd = lineEndSearch === -1 ? text.length : lineEndSearch;
  const blockSlice = text.slice(lineStart, lineEnd);
  const lines = blockSlice.split("\n");
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const allQuoted =
    lines.length > 0 && (nonEmpty.length > 0 ? nonEmpty : lines).every((l) => /^\s*>\s?/.test(l));
  const replacement = lines
    .map((l) =>
      allQuoted
        ? l.replace(/^(\s*)>\s?/, "$1")
        : l.trim().length === 0 && lines.length > 1
          ? ">"
          : `> ${l}`,
    )
    .join("\n");
  const nextText = `${text.slice(0, lineStart)}${replacement}${text.slice(lineEnd)}`;
  if (safeStart === safeEnd) {
    const nextCursor = Math.max(
      lineStart,
      Math.min(nextText.length, safeEnd + replacement.length - blockSlice.length),
    );
    return { text: nextText, selectionStart: nextCursor, selectionEnd: nextCursor };
  }
  return {
    text: nextText,
    selectionStart: lineStart,
    selectionEnd: lineStart + replacement.length,
  };
}

export function normalizeSafeHttpUrlInput(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)))
    return null;
  const cleaned = cleanMatchedUrl(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  return cleaned && cleaned.trailing === "" ? cleaned.url : null;
}

export function applyLinkFormat(
  text: string,
  start: number,
  end: number,
  rawUrl: string,
  labelOverride?: string,
): TextFormatResult | null {
  const safeUrl = normalizeSafeHttpUrlInput(rawUrl);
  if (!safeUrl) return null;
  const [s, e] = clampSelection(text, start, end);
  const cleanLabel =
    (labelOverride ?? text.slice(s, e)).replace(/[\r\n[\]]+/g, " ").trim() || safeUrl;
  return replaceRange(text, s, e, `[${cleanLabel}](${safeUrl})`);
}

export function applyDateFormat(
  text: string,
  start: number,
  end: number,
  isoOrTimestamp: string | number | Date,
  labelOverride?: string,
  locale = "ru-RU",
): TextFormatResult | null {
  const dt = isoOrTimestamp instanceof Date ? isoOrTimestamp : new Date(isoOrTimestamp);
  if (Number.isNaN(dt.getTime())) return null;
  const [s, e] = clampSelection(text, start, end);
  const autoLabel = dt.toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const label = (labelOverride?.trim() || text.slice(s, e).trim() || autoLabel).replace(
    /[\r\n[\]]+/g,
    " ",
  );
  return replaceRange(text, s, e, `[${label}](date:${dt.toISOString()})`);
}

function stripMarkdown(input: string, mode: "clear" | "preview"): string {
  if (mode === "preview" && !input) return "";
  let out = input.replace(/\r\n?/g, "\n");
  out =
    mode === "preview"
      ? out.replace(/```[^\n]*\n?([\s\S]*?)```/g, "$1")
      : out.replace(/```[^\n]*\n([\s\S]*?)```/g, "$1").replace(/```([\s\S]*?)```/g, "$1");
  out = out.replace(/^[ \t]{0,3}>{1,2}\s?/gm, "");
  if (mode === "preview") {
    out = out
      .replace(/^[ \t]{0,3}#{1,6}\s+/gm, "")
      .replace(/^[ \t]*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/gm, "")
      .replace(/^[ \t]*(?:[-*_]\s*){3,}$/gm, "")
      .replace(/^[ \t]*[-*+]\s+\[[ xX]\]\s+/gm, "")
      .replace(/^[ \t]*[-*+]\s+/gm, "")
      .replace(/\|\|([^\s|](?:[\s\S]*?[^\s|])?)\|\|/g, "•••");
  }
  out = out
    .replace(/\[([^\]\n]+)\]\((?:date:[^)\n]+|emoji:[^)\n]+|https?:\/\/[^)\n]+)\)/gi, "$1")
    .replace(/`([^`\n]+)`/g, "$1");
  for (let pass = 0, passes = mode === "clear" ? 4 : 3; pass < passes; pass += 1) {
    const prev = out;
    out = out
      .replace(/\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g, "$1")
      .replace(/~~([^\s~](?:[\s\S]*?[^\s~])?)~~/g, "$1")
      .replace(/(^|[^\p{L}\p{N}_])__([^\s_](?:[\s\S]*?[^\s_])?)__(?=$|[^\p{L}\p{N}_])/gu, "$1$2")
      .replace(/\*([^\s*](?:[\s\S]*?[^\s*])?)\*/g, "$1")
      .replace(/(^|[^\p{L}\p{N}_])_([^\s_](?:[\s\S]*?[^\s_])?)_(?=$|[^\p{L}\p{N}_])/gu, "$1$2");
    if (mode === "clear") out = out.replace(/\|\|([^\s|](?:[\s\S]*?[^\s|])?)\|\|/g, "$1");
    if (out === prev) break;
  }
  if (mode === "clear") {
    out = out
      .replace(/\*\*\*\*/g, "")
      .replace(/____/g, "")
      .replace(/~~~~/g, "")
      .replace(/\|\|\|\|/g, "")
      .replace(/``/g, "")
      .replace(/(^|[^\p{L}\p{N}])\*\*(?=$|[^\p{L}\p{N}])|\*\*(?=$|\s)/gu, "$1");
  }
  return mode === "preview" ? out.replace(/\s+/g, " ").trim() : out;
}

export function clearTextFormatting(text: string, start: number, end: number): TextFormatResult {
  const [s, e] = clampSelection(text, start, end);
  if (s === e) {
    const cleared = stripMarkdown(text, "clear");
    const cursor = Math.min(s, cleared.length);
    return { text: cleared, selectionStart: cursor, selectionEnd: cursor };
  }
  const cleared = stripMarkdown(text.slice(s, e), "clear");
  return replaceRange(text, s, e, cleared, s, s + cleared.length);
}

export function transformTextCase(
  text: string,
  start: number,
  end: number,
  mode: "upper" | "lower" | "capitalize",
  locale = "ru-RU",
): TextFormatResult {
  const [s, e] = clampSelection(text, start, end);
  const apply = (v: string) =>
    mode === "upper"
      ? v.toLocaleUpperCase(locale)
      : mode === "lower"
        ? v.toLocaleLowerCase(locale)
        : v
            .toLocaleLowerCase(locale)
            .replace(
              /(^|[^\p{L}\p{N}_'])(\p{L})/gu,
              (_m, p: string, f: string) => `${p}${f.toLocaleUpperCase(locale)}`,
            );
  if (s === e) return { text: apply(text), selectionStart: s, selectionEnd: e };
  const transformed = apply(text.slice(s, e));
  return replaceRange(text, s, e, transformed, s, s + transformed.length);
}

export function stripMarkdownForPreview(text: string): string {
  return stripMarkdown(text, "preview");
}

export function formatDateEntityDisplay(
  iso: string,
  locale = "ru-RU",
  nowMs = Date.now(),
): FormattedDateDisplay {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return { full: iso, short: iso, relative: "" };
  const full = dt.toLocaleString(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const short = dt.toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const diffMin = Math.round((dt.getTime() - nowMs) / 60_000);
  const absMin = Math.abs(diffMin);
  let relative = "прямо сейчас";
  if (absMin >= 1 && absMin < 60)
    relative = diffMin > 0 ? `через ${absMin} мин` : `${absMin} мин назад`;
  else if (absMin >= 60 && absMin < 1440) {
    const hrs = Math.round(absMin / 60);
    relative = diffMin > 0 ? `через ${hrs} ч` : `${hrs} ч назад`;
  } else if (absMin >= 1440) {
    const days = Math.round(absMin / 1440);
    relative = diffMin > 0 ? `через ${days} дн` : `${days} дн назад`;
  }
  return { full, short, relative };
}
