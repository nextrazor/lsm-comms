/**
 * Pure-JS safe HTML Email Block Parser (no DOM / browser globals required).
 * Converts email HTML into structured blocks & inline runs safe for React Native rendering.
 */

export type EmailInlineRun =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "italic"; text: string }
  | { kind: "underline"; text: string }
  | { kind: "strike"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string; url: string };

export type EmailHtmlBlock =
  | { id: string; kind: "heading"; level: 1 | 2 | 3; runs: EmailInlineRun[] }
  | { id: string; kind: "paragraph"; runs: EmailInlineRun[] }
  | { id: string; kind: "list"; ordered: boolean; items: EmailInlineRun[][] }
  | { id: string; kind: "quote"; runs: EmailInlineRun[] }
  | { id: string; kind: "code"; text: string }
  | { id: string; kind: "hr" }
  | { id: string; kind: "table"; headers: string[]; rows: string[][] }
  | {
      id: string;
      kind: "image";
      src: string;
      alt: string;
      isCid: boolean;
      isExternal: boolean;
      blocked: boolean;
    }
  | { id: string; kind: "collapsedQuote"; blocks: EmailHtmlBlock[]; rawText: string };

export interface ParsedEmailHtmlResult {
  blocks: EmailHtmlBlock[];
  blockedExternalImages: number;
  hasQuotedBlock: boolean;
}

const ENTITY_MAP: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  laquo: "«",
  raquo: "»",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (full, ent: string) => {
    const low = ent.toLowerCase();
    if (low.startsWith("#x")) {
      const code = Number.parseInt(low.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    if (low.startsWith("#")) {
      const code = Number.parseInt(low.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    return ENTITY_MAP[low] ?? full;
  });
}

function getAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const m = re.exec(attrs);
  return m ? decodeHtmlEntities((m[1] ?? m[2] ?? m[3] ?? "").trim()) : null;
}

function isSafeLinkHref(url: string): boolean {
  const cleaned = url.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  return /^(?:https?:|mailto:|tel:)/i.test(cleaned);
}

function isSafeImageSrc(src: string): "cid" | "data" | "external" | "unsafe" {
  const trimmed = src.trim();
  const compact = trimmed.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (compact.startsWith("cid:")) return "cid";
  if (/^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,/i.test(compact)) return "data";
  if (/^(?:https?:)?\/\//i.test(compact)) return "external";
  return "unsafe";
}

function parseTinyAttrPx(raw: string | null): number | null {
  if (!raw) return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(raw);
  return m?.[1] ? Number(m[1]) : null;
}

function isTrackingPixelAttrs(attrs: string): boolean {
  const w = parseTinyAttrPx(getAttr(attrs, "width"));
  const h = parseTinyAttrPx(getAttr(attrs, "height"));
  if ((w !== null && w <= 2) || (h !== null && h <= 2)) return true;
  const style = (getAttr(attrs, "style") || "").toLowerCase();
  if (!style) return false;
  if (/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/.test(style)) return true;
  const sw = /(?:^|;)\s*width\s*:\s*(\d+(?:\.\d+)?)px\b/.exec(style);
  const sh = /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px\b/.exec(style);
  return Boolean((sw?.[1] && Number(sw[1]) <= 2) || (sh?.[1] && Number(sh[1]) <= 2));
}

function stripDangerousTags(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<(script|style|iframe|object|embed|applet|form|noscript|svg|math|head)\b[^>]*>[\s\S]*?<\/\1>/gi,
      "",
    )
    .replace(/<(meta|link|base)\b[^>]*\/?>/gi, "");
}

function stripTagsToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseInlineRuns(fragment: string): EmailInlineRun[] {
  const runs: EmailInlineRun[] = [];
  const normalized = fragment.replace(/<br\s*\/?>/gi, "\n").replace(/\r\n?/g, "\n");
  const tokenRe =
    /<(strong|b|em|i|u|s|strike|del|code)\b[^>]*>([\s\S]*?)<\/\1>|<a\b([^>]*)>([\s\S]*?)<\/a>|<[^>]+>/gi;
  let lastIdx = 0;
  let match: RegExpExecArray | null = tokenRe.exec(normalized);

  const pushText = (raw: string) => {
    const clean = decodeHtmlEntities(raw).replace(/[ \t]{2,}/g, " ");
    if (!clean) return;
    const prev = runs[runs.length - 1];
    if (prev && prev.kind === "text") prev.text += clean;
    else runs.push({ kind: "text", text: clean });
  };

  while (match !== null) {
    if (match.index > lastIdx) {
      pushText(normalized.slice(lastIdx, match.index));
    }
    if (match[1] !== undefined) {
      const tag = match[1].toLowerCase();
      const inner = stripTagsToText(match[2] ?? "");
      if (inner) {
        if (tag === "strong" || tag === "b") runs.push({ kind: "bold", text: inner });
        else if (tag === "em" || tag === "i") runs.push({ kind: "italic", text: inner });
        else if (tag === "u") runs.push({ kind: "underline", text: inner });
        else if (tag === "code") runs.push({ kind: "code", text: inner });
        else runs.push({ kind: "strike", text: inner });
      }
    } else if (match[3] !== undefined) {
      const href = getAttr(match[3], "href") ?? "";
      const inner = stripTagsToText(match[4] ?? "") || href;
      if (inner) {
        if (href && isSafeLinkHref(href)) runs.push({ kind: "link", text: inner, url: href });
        else pushText(inner);
      }
    }
    lastIdx = tokenRe.lastIndex;
    match = tokenRe.exec(normalized);
  }
  if (lastIdx < normalized.length) {
    pushText(normalized.slice(lastIdx));
  }
  return runs.filter((r) => r.text.length > 0);
}

function parseTableBlock(tableHtml: string, id: string): EmailHtmlBlock | null {
  const rows: string[][] = [];
  const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let headers: string[] = [];
  let trMatch = trRe.exec(tableHtml);
  while (trMatch !== null) {
    const rowHtml = trMatch[1] ?? "";
    const cells: string[] = [];
    let isHeaderRow = false;
    const cellRe = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let cMatch = cellRe.exec(rowHtml);
    while (cMatch !== null) {
      if ((cMatch[1] ?? "").toLowerCase() === "th") isHeaderRow = true;
      cells.push(stripTagsToText(cMatch[2] ?? "").replace(/\n+/g, " "));
      cMatch = cellRe.exec(rowHtml);
    }
    if (cells.some((c) => c.length > 0)) {
      if (isHeaderRow && headers.length === 0) headers = cells;
      else rows.push(cells);
    }
    trMatch = trRe.exec(tableHtml);
  }
  if (headers.length === 0 && rows.length === 0) return null;
  if (headers.length === 0 && rows.length > 1) {
    const first = rows.shift();
    if (first) headers = first;
  }
  return { id, kind: "table", headers, rows };
}

function parseListBlock(listHtml: string, ordered: boolean, id: string): EmailHtmlBlock | null {
  const items: EmailInlineRun[][] = [];
  const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  let m = liRe.exec(listHtml);
  while (m !== null) {
    const runs = parseInlineRuns(m[1] ?? "");
    if (runs.length > 0) items.push(runs);
    m = liRe.exec(listHtml);
  }
  return items.length > 0 ? { id, kind: "list", ordered, items } : null;
}

function splitHtmlQuoteMarker(html: string): { mainHtml: string; quotedHtml: string | null } {
  const markers = [
    /<div\b[^>]*(?:id=["'](?:divRplyFwdMsg|appendonsend)["']|class=["'][^"']*(?:gmail_quote|yahoo_quoted|OutlookMessageHeader)[^"']*["'])[^>]*>/i,
    /<blockquote\b[^>]*type=["']cite["'][^>]*>/i,
    /<div\b[^>]*style=["'][^"']*border-top\s*:[^"']*["'][^>]*>\s*(?:<[^>]+>\s*)*(?:от|from)\s*:/i,
  ];
  let earliest = -1;
  for (const re of markers) {
    const m = re.exec(html);
    if (m && m.index > 0 && (earliest === -1 || m.index < earliest)) {
      earliest = m.index;
    }
  }
  if (earliest <= 0) return { mainHtml: html, quotedHtml: null };
  return { mainHtml: html.slice(0, earliest), quotedHtml: html.slice(earliest) };
}

function parseBodyBlocks(
  html: string,
  allowExternalImages: boolean,
  prefix: string,
): { blocks: EmailHtmlBlock[]; blockedExternalImages: number } {
  const blocks: EmailHtmlBlock[] = [];
  let blockedExternalImages = 0;
  let idx = 0;
  const nextId = () => {
    idx += 1;
    return `${prefix}-${idx}`;
  };

  const blockRe =
    /<hr\b[^>]*\/?>|<img\b([^>]*)\/?>|<(h[1-6])\b[^>]*>([\s\S]*?)<\/\2>|<pre\b[^>]*>([\s\S]*?)<\/pre>|<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>|<(ul|ol)\b[^>]*>([\s\S]*?)<\/\6>|<table\b[^>]*>([\s\S]*?)<\/table>|<(p|div)\b[^>]*>([\s\S]*?)<\/\9>/gi;

  let cursor = 0;
  let m = blockRe.exec(html);

  const pushLooseFragment = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    // Handle nested images inside loose fragments
    const imgRe = /<img\b([^>]*)\/?>/gi;
    if (imgRe.test(trimmed)) {
      const sub = parseBodyBlocks(trimmed, allowExternalImages, `${prefix}-s${idx}`);
      blockedExternalImages += sub.blockedExternalImages;
      blocks.push(...sub.blocks);
      return;
    }
    const runs = parseInlineRuns(trimmed);
    if (runs.some((r) => r.text.trim().length > 0)) {
      blocks.push({ id: nextId(), kind: "paragraph", runs });
    }
  };

  while (m !== null) {
    if (m.index > cursor) {
      pushLooseFragment(html.slice(cursor, m.index));
    }
    const full = m[0];
    if (/^<hr\b/i.test(full)) {
      blocks.push({ id: nextId(), kind: "hr" });
    } else if (m[1] !== undefined) {
      const attrs = m[1];
      const src = getAttr(attrs, "src") ?? "";
      const alt = (getAttr(attrs, "alt") ?? "").trim() || "Изображение";
      if (src && !isTrackingPixelAttrs(attrs)) {
        const kind = isSafeImageSrc(src);
        if (kind === "external" && !allowExternalImages) {
          blockedExternalImages += 1;
          blocks.push({
            id: nextId(),
            kind: "image",
            src,
            alt,
            isCid: false,
            isExternal: true,
            blocked: true,
          });
        } else if (kind !== "unsafe") {
          blocks.push({
            id: nextId(),
            kind: "image",
            src,
            alt,
            isCid: kind === "cid",
            isExternal: kind === "external",
            blocked: false,
          });
        }
      }
    } else if (m[2] !== undefined) {
      const lvlRaw = Number(m[2].slice(1));
      const level: 1 | 2 | 3 = lvlRaw <= 1 ? 1 : lvlRaw === 2 ? 2 : 3;
      const runs = parseInlineRuns(m[3] ?? "");
      if (runs.length > 0) blocks.push({ id: nextId(), kind: "heading", level, runs });
    } else if (m[4] !== undefined) {
      const text = stripTagsToText(m[4]);
      if (text) blocks.push({ id: nextId(), kind: "code", text });
    } else if (m[5] !== undefined) {
      const runs = parseInlineRuns(m[5]);
      if (runs.length > 0) blocks.push({ id: nextId(), kind: "quote", runs });
    } else if (m[6] !== undefined) {
      const list = parseListBlock(m[7] ?? "", m[6].toLowerCase() === "ol", nextId());
      if (list) blocks.push(list);
    } else if (m[8] !== undefined) {
      const inner = m[8];
      if (/<table\b/i.test(inner) || !/<td\b/i.test(inner)) {
        const sub = parseBodyBlocks(inner, allowExternalImages, `${prefix}-t${idx}`);
        blockedExternalImages += sub.blockedExternalImages;
        blocks.push(...sub.blocks);
      } else {
        const tbl = parseTableBlock(full, nextId());
        if (tbl) blocks.push(tbl);
      }
    } else if (m[9] !== undefined) {
      const inner = m[10] ?? "";
      if (/<(?:p|div|table|ul|ol|blockquote|h[1-6]|pre|img)\b/i.test(inner)) {
        const sub = parseBodyBlocks(inner, allowExternalImages, `${prefix}-d${idx}`);
        blockedExternalImages += sub.blockedExternalImages;
        blocks.push(...sub.blocks);
      } else {
        const runs = parseInlineRuns(inner);
        if (runs.some((r) => r.text.trim().length > 0)) {
          blocks.push({ id: nextId(), kind: "paragraph", runs });
        }
      }
    }
    cursor = blockRe.lastIndex;
    m = blockRe.exec(html);
  }
  if (cursor < html.length) {
    pushLooseFragment(html.slice(cursor));
  }
  return { blocks, blockedExternalImages };
}

export function parseEmailHtmlToBlocks(
  rawHtml: string,
  options?: { allowExternalImages?: boolean; collapseQuotes?: boolean },
): ParsedEmailHtmlResult {
  const allowExternalImages = options?.allowExternalImages ?? false;
  const collapseQuotes = options?.collapseQuotes ?? true;
  const safe = stripDangerousTags(rawHtml);
  const { mainHtml, quotedHtml } = splitHtmlQuoteMarker(safe);
  const mainParsed = parseBodyBlocks(mainHtml, allowExternalImages, "blk");

  if (!quotedHtml) {
    return {
      blocks: mainParsed.blocks,
      blockedExternalImages: mainParsed.blockedExternalImages,
      hasQuotedBlock: false,
    };
  }

  const quoteParsed = parseBodyBlocks(quotedHtml, allowExternalImages, "qblk");
  const totalBlocked = mainParsed.blockedExternalImages + quoteParsed.blockedExternalImages;
  if (collapseQuotes) {
    return {
      blocks: [
        ...mainParsed.blocks,
        {
          id: "collapsed-quote",
          kind: "collapsedQuote",
          blocks: quoteParsed.blocks,
          rawText: stripTagsToText(quotedHtml),
        },
      ],
      blockedExternalImages: totalBlocked,
      hasQuotedBlock: true,
    };
  }
  return {
    blocks: [...mainParsed.blocks, ...quoteParsed.blocks],
    blockedExternalImages: totalBlocked,
    hasQuotedBlock: true,
  };
}
