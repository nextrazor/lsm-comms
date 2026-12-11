import { cleanMatchedUrl } from "./markdown.js";

export type TextFormatAction =
  | "clear"
  | "strikethrough"
  | "underline"
  | "spoiler"
  | "monospace"
  | "italic"
  | "bold"
  | "link"
  | "date"
  | "quote"
  | "uppercase"
  | "lowercase"
  | "capitalize";

export interface TextFormatResult {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

export type InlineFormatDelimiter = "**" | "*" | "__" | "~~" | "||" | "`";

function clampSelection(text: string, start: number, end: number): [number, number] {
  const safeStart = Math.max(0, Math.min(start, text.length));
  const safeEnd = Math.max(safeStart, Math.min(end, text.length));
  return [safeStart, safeEnd];
}

function toggleFencedCodeBlock(
  text: string,
  safeStart: number,
  safeEnd: number,
): TextFormatResult {
  const before = text.slice(0, safeStart);
  const selected = text.slice(safeStart, safeEnd);
  const after = text.slice(safeEnd);

  // Unwrap if surrounding fences exist
  if (
    (before.endsWith("```\n") || before.endsWith("```")) &&
    (after.startsWith("\n```") || after.startsWith("```"))
  ) {
    const openLen = before.endsWith("```\n") ? 4 : 3;
    const closeLen = after.startsWith("\n```") ? 4 : 3;
    const nextText = `${before.slice(0, -openLen)}${selected}${after.slice(closeLen)}`;
    const nextStart = safeStart - openLen;
    return {
      text: nextText,
      selectionStart: nextStart,
      selectionEnd: nextStart + selected.length,
    };
  }

  // Unwrap if selected itself is fenced
  if (selected.startsWith("```") && selected.endsWith("```") && selected.length >= 6) {
    let inner = selected.slice(3, -3);
    if (inner.startsWith("\n")) inner = inner.slice(1);
    if (inner.endsWith("\n")) inner = inner.slice(0, -1);
    const nextText = `${before}${inner}${after}`;
    return {
      text: nextText,
      selectionStart: safeStart,
      selectionEnd: safeStart + inner.length,
    };
  }

  const openFence = "```\n";
  const closeFence = "\n```";
  const nextText = `${before}${openFence}${selected}${closeFence}${after}`;
  const nextStart = safeStart + openFence.length;
  return {
    text: nextText,
    selectionStart: nextStart,
    selectionEnd: nextStart + selected.length,
  };
}

/**
 * Toggles an inline Markdown delimiter (`**`, `*`, `__`, `~~`, `||`, `` ` ``)
 * on the selected range, or inserts delimiters at cursor when selection is empty.
 * Multi-line monospace selections automatically toggle fenced ``` blocks.
 */
export function toggleInlineFormat(
  text: string,
  start: number,
  end: number,
  delimiter: InlineFormatDelimiter,
): TextFormatResult {
  const [safeStart, safeEnd] = clampSelection(text, start, end);
  const selected = text.slice(safeStart, safeEnd);

  if (delimiter === "`" && selected.includes("\n")) {
    return toggleFencedCodeBlock(text, safeStart, safeEnd);
  }

  const len = delimiter.length;
  const before = text.slice(0, safeStart);
  const after = text.slice(safeEnd);

  // Case 1: Selection is immediately surrounded by the same delimiter
  const surroundedExact =
    before.endsWith(delimiter) &&
    after.startsWith(delimiter) &&
    // Avoid mistaking ** for *
    !(delimiter === "*" && (before.endsWith("**") || after.startsWith("**")));

  if (surroundedExact) {
    const nextText = `${before.slice(0, -len)}${selected}${after.slice(len)}`;
    const nextStart = safeStart - len;
    return {
      text: nextText,
      selectionStart: nextStart,
      selectionEnd: nextStart + selected.length,
    };
  }

  // Case 2: Selection itself begins and ends with the delimiter
  const innerWrapped =
    selected.length >= len * 2 &&
    selected.startsWith(delimiter) &&
    selected.endsWith(delimiter) &&
    !(
      delimiter === "*" &&
      (selected.startsWith("**") || selected.endsWith("**"))
    );

  if (innerWrapped) {
    const inner = selected.slice(len, -len);
    const nextText = `${before}${inner}${after}`;
    return {
      text: nextText,
      selectionStart: safeStart,
      selectionEnd: safeStart + inner.length,
    };
  }

  // Wrap selection (or place cursor between delimiters if empty)
  const nextText = `${before}${delimiter}${selected}${delimiter}${after}`;
  const nextStart = safeStart + len;
  return {
    text: nextText,
    selectionStart: nextStart,
    selectionEnd: nextStart + selected.length,
  };
}

/**
 * Toggles `> ` blockquote prefixes across all lines intersecting `[start, end]`.
 */
export function toggleBlockquoteFormat(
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
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
  const allQuoted =
    lines.length > 0 &&
    (nonEmptyLines.length > 0 ? nonEmptyLines : lines).every((l) => /^\s*>\s?/.test(l));

  const transformedLines = lines.map((line) => {
    if (allQuoted) {
      return line.replace(/^(\s*)>\s?/, "$1");
    }
    if (line.trim().length === 0 && lines.length > 1) {
      return ">";
    }
    return `> ${line}`;
  });

  const replacement = transformedLines.join("\n");
  const nextText = `${text.slice(0, lineStart)}${replacement}${text.slice(lineEnd)}`;

  if (safeStart === safeEnd) {
    const delta = replacement.length - blockSlice.length;
    const nextCursor = Math.max(lineStart, Math.min(nextText.length, safeEnd + delta));
    return {
      text: nextText,
      selectionStart: nextCursor,
      selectionEnd: nextCursor,
    };
  }

  return {
    text: nextText,
    selectionStart: lineStart,
    selectionEnd: lineStart + replacement.length,
  };
}

/**
 * Normalizes and validates an HTTP/HTTPS URL, returning null if unsafe or invalid.
 */
export function normalizeSafeHttpUrlInput(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const cleaned = cleanMatchedUrl(withScheme);
  if (!cleaned || cleaned.trailing !== "") return null;
  return cleaned.url;
}

/**
 * Inserts or wraps `[label](https://...)` at `[start, end]`.
 * Returns null if `rawUrl` is invalid or uses a non-HTTP(S) scheme.
 */
export function applyLinkFormat(
  text: string,
  start: number,
  end: number,
  rawUrl: string,
  labelOverride?: string,
): TextFormatResult | null {
  const safeUrl = normalizeSafeHttpUrlInput(rawUrl);
  if (!safeUrl) return null;

  const [safeStart, safeEnd] = clampSelection(text, start, end);
  const selected = text.slice(safeStart, safeEnd);
  const cleanLabel = (labelOverride ?? selected)
    .replace(/[\r\n[\]]+/g, " ")
    .trim() || safeUrl;
  const formatted = `[${cleanLabel}](${safeUrl})`;
  const nextText = `${text.slice(0, safeStart)}${formatted}${text.slice(safeEnd)}`;
  const nextEnd = safeStart + formatted.length;
  return {
    text: nextText,
    selectionStart: nextEnd,
    selectionEnd: nextEnd,
  };
}

/**
 * Inserts `[label](date:ISO_UTC)` at `[start, end]`.
 */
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

  const [safeStart, safeEnd] = clampSelection(text, start, end);
  const selected = text.slice(safeStart, safeEnd).trim();
  const autoLabel = dt.toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const label = (labelOverride?.trim() || selected || autoLabel).replace(/[\r\n[\]]+/g, " ");
  const formatted = `[${label}](date:${dt.toISOString()})`;
  const nextText = `${text.slice(0, safeStart)}${formatted}${text.slice(safeEnd)}`;
  const nextEnd = safeStart + formatted.length;
  return {
    text: nextText,
    selectionStart: nextEnd,
    selectionEnd: nextEnd,
  };
}

function stripAllFormattingMarkers(input: string): string {
  let out = input.replace(/\r\n?/g, "\n");
  // Fenced code blocks -> inner code
  out = out.replace(/```[^\n]*\n([\s\S]*?)```/g, "$1");
  out = out.replace(/```([\s\S]*?)```/g, "$1");
  // Blockquotes
  out = out.replace(/^[ \t]{0,3}>\s?/gm, "");
  // Date entities and markdown links -> label
  out = out.replace(/\[([^\]\n]+)\]\(date:[^)\n]+\)/gi, "$1");
  out = out.replace(/\[([^\]\n]+)\]\(https?:\/\/[^)\n]+\)/gi, "$1");
  // Inline code
  out = out.replace(/`([^`\n]+)`/g, "$1");

  // Repeat to unwrap nested bold/italic/underline/strike/spoiler
  for (let pass = 0; pass < 4; pass += 1) {
    const prev = out;
    out = out
      .replace(/\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g, "$1")
      .replace(/~~([^\s~](?:[\s\S]*?[^\s~])?)~~/g, "$1")
      .replace(/\|\|([^\s|](?:[\s\S]*?[^\s|])?)\|\|/g, "$1")
      .replace(/(^|[^\p{L}\p{N}_])__([^\s_](?:[\s\S]*?[^\s_])?)__(?=$|[^\p{L}\p{N}_])/gu, "$1$2")
      .replace(/\*([^\s*](?:[\s\S]*?[^\s*])?)\*/g, "$1");
    if (out === prev) break;
  }
  return out;
}

/**
 * Clears all supported Markdown formatting markers from `[start, end]`,
 * or from the entire text if the selection is empty.
 */
export function clearTextFormatting(
  text: string,
  start: number,
  end: number,
): TextFormatResult {
  const [safeStart, safeEnd] = clampSelection(text, start, end);
  if (safeStart === safeEnd) {
    const cleared = stripAllFormattingMarkers(text);
    const cursor = Math.min(safeStart, cleared.length);
    return { text: cleared, selectionStart: cursor, selectionEnd: cursor };
  }

  const target = text.slice(safeStart, safeEnd);
  const cleared = stripAllFormattingMarkers(target);
  const nextText = `${text.slice(0, safeStart)}${cleared}${text.slice(safeEnd)}`;
  return {
    text: nextText,
    selectionStart: safeStart,
    selectionEnd: safeStart + cleared.length,
  };
}

/**
 * Transforms text casing (`upper`, `lower`, `capitalize`) on `[start, end]`,
 * or on the entire text if the selection is empty.
 */
export function transformTextCase(
  text: string,
  start: number,
  end: number,
  mode: "upper" | "lower" | "capitalize",
  locale = "ru-RU",
): TextFormatResult {
  const [safeStart, safeEnd] = clampSelection(text, start, end);
  const applyTo = (value: string): string => {
    if (mode === "upper") return value.toLocaleUpperCase(locale);
    if (mode === "lower") return value.toLocaleLowerCase(locale);
    // Capitalize each word safely across Cyrillic and Latin letters
    const lower = value.toLocaleLowerCase(locale);
    return lower.replace(
      /(^|[^\p{L}\p{N}_'])(\p{L})/gu,
      (_m, prefix: string, first: string) => `${prefix}${first.toLocaleUpperCase(locale)}`,
    );
  };

  if (safeStart === safeEnd) {
    const nextText = applyTo(text);
    return { text: nextText, selectionStart: safeStart, selectionEnd: safeEnd };
  }

  const target = text.slice(safeStart, safeEnd);
  const transformed = applyTo(target);
  const nextText = `${text.slice(0, safeStart)}${transformed}${text.slice(safeEnd)}`;
  return {
    text: nextText,
    selectionStart: safeStart,
    selectionEnd: safeStart + transformed.length,
  };
}

/**
 * Formats chat message text cleanly for single-line previews (chat list, reply quote, notifications):
 * masks `||spoilers||` as `•••` and strips formatting tokens without leaking raw syntax.
 */
export function stripMarkdownForPreview(text: string): string {
  if (!text) return "";
  let out = text.replace(/\r\n?/g, "\n");
  out = out.replace(/```[^\n]*\n?([\s\S]*?)```/g, "$1");
  out = out.replace(/^[ \t]{0,3}>\s?/gm, "");
  out = out.replace(/\|\|([^\s|](?:[\s\S]*?[^\s|])?)\|\|/g, "•••");
  out = out.replace(/\[([^\]\n]+)\]\(date:[^)\n]+\)/gi, "$1");
  out = out.replace(/\[([^\]\n]+)\]\(https?:\/\/[^)\n]+\)/gi, "$1");
  out = out.replace(/`([^`\n]+)`/g, "$1");
  for (let pass = 0; pass < 3; pass += 1) {
    const prev = out;
    out = out
      .replace(/\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g, "$1")
      .replace(/~~([^\s~](?:[\s\S]*?[^\s~])?)~~/g, "$1")
      .replace(/(^|[^\p{L}\p{N}_])__([^\s_](?:[\s\S]*?[^\s_])?)__(?=$|[^\p{L}\p{N}_])/gu, "$1$2")
      .replace(/\*([^\s*](?:[\s\S]*?[^\s*])?)\*/g, "$1");
    if (out === prev) break;
  }
  return out.replace(/\s+/g, " ").trim();
}

export interface FormattedDateDisplay {
  full: string;
  short: string;
  relative: string;
}

/**
 * Formats a parsed date entity into localized full, short, and relative strings.
 */
export function formatDateEntityDisplay(
  iso: string,
  locale = "ru-RU",
  nowMs = Date.now(),
): FormattedDateDisplay {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return { full: iso, short: iso, relative: "" };
  }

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
  let relative = "";
  if (absMin < 1) {
    relative = "прямо сейчас";
  } else if (absMin < 60) {
    relative = diffMin > 0 ? `через ${absMin} мин` : `${absMin} мин назад`;
  } else if (absMin < 24 * 60) {
    const hrs = Math.round(absMin / 60);
    relative = diffMin > 0 ? `через ${hrs} ч` : `${hrs} ч назад`;
  } else {
    const days = Math.round(absMin / (24 * 60));
    relative = diffMin > 0 ? `через ${days} дн` : `${days} дн назад`;
  }

  return { full, short, relative };
}
