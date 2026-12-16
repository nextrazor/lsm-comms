import { FLUENT_ANIMATED_CODEPOINTS, FLUENT_STATIC_CODEPOINTS } from "./fluent-emoji-manifest.js";

/** Standard inline emoji size inside chat messages (2× of ~14px body text). */
export const CHAT_INLINE_EMOJI_PX = 28;

/**
 * Progressive sizes (px) for frameless emoji-only messages (1..7 emojis),
 * matching Telegram's jumbo scaling; 8+ emojis fall back to standard inline size.
 */
export const JUMBO_EMOJI_SIZES_PX: readonly number[] = [112, 88, 72, 60, 52, 44, 36];

/** Max emoji count that gets jumbo frameless sizing (after 7 -> standard size). */
export const MAX_JUMBO_EMOJI_COUNT = 7;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Matches a single Unicode emoji sequence (RGI / Extended_Pictographic with optional
 * VS16, skin tone modifiers, ZWJ sequences, keycaps, and regional indicator flags).
 */
const UNICODE_EMOJI_SEQ_SOURCE =
  "(?:[#*0-9]\\uFE0F?\\u20E3" +
  "|\\p{Regional_Indicator}{2}" +
  "|\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?(?:\\u200D\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?)*)";

const UNICODE_EMOJI_GLOBAL_RE = new RegExp(UNICODE_EMOJI_SEQ_SOURCE, "gu");

const CUSTOM_EMOJI_TOKEN_GLOBAL_RE =
  /\[([^\]\n]{1,32})\]\(emoji:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

export type EmojiToken =
  | { kind: "unicode"; emoji: string }
  | { kind: "custom"; id: string; fallback: string };

export type EmojiTextSegment = { kind: "text"; text: string } | { kind: "unicode"; emoji: string };

export interface EmojiOnlyAnalysis {
  /** True when the message contains only emojis (unicode and/or custom) and whitespace. */
  isEmojiOnly: boolean;
  /** True when frameless jumbo rendering applies (1..7 emojis). */
  isJumbo: boolean;
  /** Total number of emojis in the message (when isEmojiOnly is true). */
  count: number;
  /** Pixel size for each emoji in this message. */
  sizePx: number;
  /** Ordered emoji tokens (when isEmojiOnly is true). */
  tokens: EmojiToken[];
}

export function isValidCustomEmojiId(id: string): boolean {
  return UUID_RE.test(id);
}

/** Extracts the first custom emoji item UUID from message markdown `[fallback](emoji:<uuid>)`, if any. */
export function extractFirstCustomEmojiId(content: string | null | undefined): string | null {
  if (!content) return null;
  CUSTOM_EMOJI_TOKEN_GLOBAL_RE.lastIndex = 0;
  const match = CUSTOM_EMOJI_TOKEN_GLOBAL_RE.exec(content);
  return match?.[2] ?? null;
}

/** Encodes a custom emoji reference into the canonical message markdown token `[fallback](emoji:<uuid>)`. */
export function formatCustomEmojiToken(id: string, fallback = "🙂"): string {
  const cleanFallback = fallback.replace(/[\r\n[\]()]+/g, "").trim() || "🙂";
  return `[${cleanFallback}](emoji:${id})`;
}

/**
 * Normalizes a Unicode emoji string into lowercase hyphen-separated hex codepoints.
 * Strips FE0F variation selector when `stripFe0f` is true (common in asset filenames).
 */
export function emojiToCodepoint(emoji: string, stripFe0f = true, pad4 = false): string {
  const parts: string[] = [];
  for (const ch of emoji) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (stripFe0f && cp === 0xfe0f) continue;
    const hex = cp.toString(16);
    parts.push(pad4 ? hex.padStart(4, "0") : hex);
  }
  return parts.join("-");
}

/**
 * Resolves the canonical Fluent asset codepoint if present in static or animated manifest.
 * Checks stripped-FE0F (unpadded & 4-hex padded for keycaps/©/®), then full codepoint sequence.
 */
export function resolveFluentEmojiCodepoint(
  emoji: string,
  preferAnimated: boolean,
): { codepoint: string; animated: boolean } | null {
  const stripped = emojiToCodepoint(emoji, true, false);
  if (!stripped) return null;
  const candidates = [stripped];
  const padded = emojiToCodepoint(emoji, true, true);
  if (padded !== stripped) candidates.push(padded);
  const full = emojiToCodepoint(emoji, false, false);
  if (full !== stripped) candidates.push(full);
  const fullPadded = emojiToCodepoint(emoji, false, true);
  if (fullPadded !== full && fullPadded !== padded) candidates.push(fullPadded);

  if (preferAnimated) {
    for (const cp of candidates) {
      if (FLUENT_ANIMATED_CODEPOINTS.has(cp)) return { codepoint: cp, animated: true };
    }
  }
  for (const cp of candidates) {
    if (FLUENT_STATIC_CODEPOINTS.has(cp)) return { codepoint: cp, animated: false };
  }
  for (const cp of candidates) {
    if (FLUENT_ANIMATED_CODEPOINTS.has(cp)) return { codepoint: cp, animated: true };
  }
  return null;
}

/** Asset cache-bust version for self-hosted Microsoft Fluent Emoji WebP files. */
export const FLUENT_EMOJI_ASSET_VERSION = "2";

/** Returns relative or absolute URL for a self-hosted Microsoft Fluent Emoji WebP asset. */
export function getFluentEmojiAssetUrl(
  emoji: string,
  options?: { animated?: boolean; baseUrl?: string },
): { url: string; animated: boolean } | null {
  const resolved = resolveFluentEmojiCodepoint(emoji, options?.animated ?? false);
  if (!resolved) return null;
  const base = (options?.baseUrl ?? "").replace(/\/+$/, "");
  const folder = resolved.animated ? "animated" : "static";
  return {
    url: `${base}/emojis/fluent/${folder}/${resolved.codepoint}.webp?v=${FLUENT_EMOJI_ASSET_VERSION}`,
    animated: resolved.animated,
  };
}

/** Returns the authenticated API asset path for a custom emoji item. */
export function getCustomEmojiAssetPath(itemId: string): string {
  return `/api/v1/emoji-packs/items/${itemId}/asset`;
}

/** Splits a plain text string into alternating text and Unicode emoji segments. */
export function splitTextWithEmojis(text: string): EmojiTextSegment[] {
  if (!text) return [];
  UNICODE_EMOJI_GLOBAL_RE.lastIndex = 0;
  const out: EmojiTextSegment[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null = UNICODE_EMOJI_GLOBAL_RE.exec(text);
  while (match !== null) {
    const idx = match.index;
    if (idx > cursor) {
      out.push({ kind: "text", text: text.slice(cursor, idx) });
    }
    out.push({ kind: "unicode", emoji: match[0] });
    cursor = idx + match[0].length;
    match = UNICODE_EMOJI_GLOBAL_RE.exec(text);
  }
  if (cursor < text.length) {
    out.push({ kind: "text", text: text.slice(cursor) });
  }
  return out;
}

/** Computes Telegram-style size (px) for an emoji-only message based on emoji count. */
export function getJumboEmojiSizePx(count: number): number {
  if (count >= 1 && count <= MAX_JUMBO_EMOJI_COUNT) {
    return JUMBO_EMOJI_SIZES_PX[count - 1] ?? CHAT_INLINE_EMOJI_PX;
  }
  return CHAT_INLINE_EMOJI_PX;
}

/**
 * Analyzes message content to determine if it consists solely of Unicode and/or custom emojis
 * (plus optional whitespace), returning Telegram-style jumbo sizing for 1..7 emojis and standard
 * 2× chat emoji size for 8+ emojis.
 */
export function analyzeEmojiOnlyMessage(content: string): EmojiOnlyAnalysis {
  const trimmed = content.trim();
  if (!trimmed) {
    return {
      isEmojiOnly: false,
      isJumbo: false,
      count: 0,
      sizePx: CHAT_INLINE_EMOJI_PX,
      tokens: [],
    };
  }

  const tokens: EmojiToken[] = [];
  CUSTOM_EMOJI_TOKEN_GLOBAL_RE.lastIndex = 0;
  let cursor = 0;

  const consumePlainChunk = (chunk: string): boolean => {
    if (!chunk) return true;
    const segments = splitTextWithEmojis(chunk);
    for (const seg of segments) {
      if (seg.kind === "unicode") {
        tokens.push({ kind: "unicode", emoji: seg.emoji });
      } else if (seg.text.trim().length > 0) {
        return false;
      }
    }
    return true;
  };

  let match: RegExpExecArray | null = CUSTOM_EMOJI_TOKEN_GLOBAL_RE.exec(trimmed);
  while (match !== null) {
    if (!consumePlainChunk(trimmed.slice(cursor, match.index))) {
      return {
        isEmojiOnly: false,
        isJumbo: false,
        count: 0,
        sizePx: CHAT_INLINE_EMOJI_PX,
        tokens: [],
      };
    }
    const fallback = match[1] ?? "🙂";
    const id = match[2] ?? "";
    tokens.push({ kind: "custom", id, fallback });
    cursor = match.index + match[0].length;
    match = CUSTOM_EMOJI_TOKEN_GLOBAL_RE.exec(trimmed);
  }

  if (!consumePlainChunk(trimmed.slice(cursor)) || tokens.length === 0) {
    return {
      isEmojiOnly: false,
      isJumbo: false,
      count: 0,
      sizePx: CHAT_INLINE_EMOJI_PX,
      tokens: [],
    };
  }

  const count = tokens.length;
  const isJumbo = count <= MAX_JUMBO_EMOJI_COUNT;
  return {
    isEmojiOnly: true,
    isJumbo,
    count,
    sizePx: getJumboEmojiSizePx(count),
    tokens,
  };
}
