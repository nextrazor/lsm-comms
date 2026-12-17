import { z } from "zod";
import type { PlushkinResponseMode } from "./plushkin.js";
import type { AttachmentDTO, MessageType } from "./types.js";

export interface SendMessageOptions {
  type?: MessageType;
  replyToId?: string;
  replyQuote?: string;
  threadRootId?: string;
  topicId?: string;
  aiMode?: PlushkinResponseMode;
  formatting?: MessageFormatDTO | null;
}

export interface SendMessagePayload extends SendMessageOptions {
  content: string;
}

export interface CommitStagedAttachmentsBody {
  stagedIds: string[];
  caption?: string;
  replyToId?: string;
  replyQuote?: string;
  threadRootId?: string;
  topicId?: string;
  formatting?: MessageFormatDTO | null;
}

export interface CreateScheduledMessagePayload {
  content: string;
  scheduledFor: string;
  type?: MessageType;
  replyToId?: string;
  replyQuote?: string;
  topicId?: string;
  formatting?: MessageFormatDTO | null;
}

export const MESSAGE_CAPTION_POSITIONS = ["below", "above"] as const;
export type MessageCaptionPosition = (typeof MESSAGE_CAPTION_POSITIONS)[number];

export const MESSAGE_FONT_FAMILIES = ["default", "serif", "mono", "rounded"] as const;
export type MessageFontFamily = (typeof MESSAGE_FONT_FAMILIES)[number];

export const MESSAGE_TEXT_ALIGNS = ["left", "center", "right"] as const;
export type MessageTextAlign = (typeof MESSAGE_TEXT_ALIGNS)[number];

export const MESSAGE_MEDIA_LAYOUTS = ["auto", "grid", "stack"] as const;
export type MessageMediaLayout = (typeof MESSAGE_MEDIA_LAYOUTS)[number];

export const MAX_REPLY_QUOTE_LENGTH = 1000;
export const MAX_RICH_MESSAGE_BLOCKS = 20;
export const MAX_MESSAGE_CONTENT_LENGTH = 8000;

export const MESSAGE_FONT_LABELS: Record<MessageFontFamily, string> = {
  default: "Стандартный",
  serif: "С засечками",
  mono: "Моноширинный",
  rounded: "Округлый",
};

export const MESSAGE_ALIGN_LABELS: Record<MessageTextAlign, string> = {
  left: "По левому краю",
  center: "По центру",
  right: "По правому краю",
};

export interface MessageRichTextBlockDTO {
  type: "text";
  content: string;
  font?: MessageFontFamily;
  align?: MessageTextAlign;
}

export interface MessageRichMediaBlockDTO {
  type: "media";
  attachmentIndices: number[];
  layout?: MessageMediaLayout;
}

export type MessageRichBlockDTO = MessageRichTextBlockDTO | MessageRichMediaBlockDTO;

export interface MessageFormatDTO {
  captionPosition?: MessageCaptionPosition;
  font?: MessageFontFamily;
  align?: MessageTextAlign;
  blocks?: MessageRichBlockDTO[];
}

export const messageCaptionPositionSchema = z.enum(MESSAGE_CAPTION_POSITIONS);
export const messageFontFamilySchema = z.enum(MESSAGE_FONT_FAMILIES);
export const messageTextAlignSchema = z.enum(MESSAGE_TEXT_ALIGNS);
export const messageMediaLayoutSchema = z.enum(MESSAGE_MEDIA_LAYOUTS);

export const messageRichTextBlockSchema = z.object({
  type: z.literal("text"),
  content: z.string().max(MAX_MESSAGE_CONTENT_LENGTH),
  font: messageFontFamilySchema.optional(),
  align: messageTextAlignSchema.optional(),
});

export const messageRichMediaBlockSchema = z.object({
  type: z.literal("media"),
  attachmentIndices: z.array(z.number().int().min(0).max(9)).min(1).max(10),
  layout: messageMediaLayoutSchema.optional(),
});

export const messageRichBlockSchema = z.discriminatedUnion("type", [
  messageRichTextBlockSchema,
  messageRichMediaBlockSchema,
]);

export const messageFormatSchema = z
  .object({
    captionPosition: messageCaptionPositionSchema.optional(),
    font: messageFontFamilySchema.optional(),
    align: messageTextAlignSchema.optional(),
    blocks: z.array(messageRichBlockSchema).max(MAX_RICH_MESSAGE_BLOCKS).optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.blocks) return;
    let totalTextLen = 0;
    for (const block of val.blocks) {
      if (block.type === "text") totalTextLen += block.content.length;
    }
    if (totalTextLen > MAX_MESSAGE_CONTENT_LENGTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Суммарная длина текста в блоках не может превышать ${MAX_MESSAGE_CONTENT_LENGTH} символов`,
      });
    }
  });

export const replyQuoteSchema = z.string().trim().min(1).max(MAX_REPLY_QUOTE_LENGTH);

/** Normalizes a partial-quote excerpt (trims edges, collapses excess blank lines, caps length). */
export function normalizeReplyQuote(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const normalized = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!normalized) return null;
  return normalized.length > MAX_REPLY_QUOTE_LENGTH
    ? normalized.slice(0, MAX_REPLY_QUOTE_LENGTH).trimEnd()
    : normalized;
}

/** Strips empty/default values from formatting metadata; returns null if nothing non-default remains. */
export function normalizeMessageFormat(
  raw: MessageFormatDTO | null | undefined,
): MessageFormatDTO | null {
  if (!raw || typeof raw !== "object") return null;
  const out: MessageFormatDTO = {};
  if (raw.captionPosition && raw.captionPosition !== "below") {
    out.captionPosition = raw.captionPosition;
  }
  if (raw.font && raw.font !== "default") {
    out.font = raw.font;
  }
  if (raw.align && raw.align !== "left") {
    out.align = raw.align;
  }
  if (Array.isArray(raw.blocks) && raw.blocks.length > 0) {
    const cleaned: MessageRichBlockDTO[] = [];
    for (const block of raw.blocks) {
      if (block.type === "text") {
        const trimmed = block.content.replace(/\r\n?/g, "\n").trim();
        if (!trimmed) continue;
        cleaned.push({
          type: "text",
          content: trimmed,
          ...(block.font && block.font !== "default" ? { font: block.font } : {}),
          ...(block.align && block.align !== "left" ? { align: block.align } : {}),
        });
      } else if (block.type === "media") {
        const uniqueIndices = Array.from(
          new Set(block.attachmentIndices.filter((i) => Number.isInteger(i) && i >= 0 && i <= 9)),
        );
        if (uniqueIndices.length === 0) continue;
        cleaned.push({
          type: "media",
          attachmentIndices: uniqueIndices,
          ...(block.layout && block.layout !== "auto" ? { layout: block.layout } : {}),
        });
      }
    }
    if (cleaned.length > 0) {
      out.blocks = cleaned.slice(0, MAX_RICH_MESSAGE_BLOCKS);
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Joins text blocks from Rich Text Editor into a single searchable / previewable markdown string. */
export function buildContentFromRichBlocks(
  blocks: readonly MessageRichBlockDTO[],
  fallback = "",
): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === "text") {
      const trimmed = block.content.replace(/\r\n?/g, "\n").trim();
      if (trimmed) parts.push(trimmed);
    }
  }
  const joined = parts.join("\n\n").trim();
  if (!joined) return fallback;
  return joined.length > MAX_MESSAGE_CONTENT_LENGTH
    ? joined.slice(0, MAX_MESSAGE_CONTENT_LENGTH)
    : joined;
}

export type RichMessageRenderSegment<TAtt = AttachmentDTO> =
  | {
      key: string;
      kind: "text";
      content: string;
      font: MessageFontFamily;
      align: MessageTextAlign;
    }
  | {
      key: string;
      kind: "media";
      attachments: TAtt[];
      layout: MessageMediaLayout;
    };

export interface RichMessageRenderPlan<TAtt = AttachmentDTO> {
  font: MessageFontFamily;
  align: MessageTextAlign;
  captionPosition: MessageCaptionPosition;
  hasRichBlocks: boolean;
  segments: RichMessageRenderSegment<TAtt>[];
}

/**
 * Single source of truth for ordering text and media segments inside a message bubble across
 * Web, Desktop and Mobile. Guarantees unreferenced attachments are never silently dropped.
 */
export function resolveRichMessageRenderPlan<TAtt = AttachmentDTO>(input: {
  content: string;
  attachments: readonly TAtt[];
  formatting?: MessageFormatDTO | null;
  hideRedundantText?: boolean;
}): RichMessageRenderPlan<TAtt> {
  const font: MessageFontFamily = input.formatting?.font ?? "default";
  const align: MessageTextAlign = input.formatting?.align ?? "left";
  const captionPosition: MessageCaptionPosition = input.formatting?.captionPosition ?? "below";
  const blocks = input.formatting?.blocks;

  if (Array.isArray(blocks) && blocks.length > 0) {
    const segments: RichMessageRenderSegment<TAtt>[] = [];
    const usedIndices = new Set<number>();
    let seq = 0;

    for (const block of blocks) {
      if (block.type === "text") {
        const text = block.content.trim();
        if (text) {
          seq += 1;
          segments.push({
            key: `text-${seq}-${text.slice(0, 16)}`,
            kind: "text",
            content: block.content,
            font: block.font ?? font,
            align: block.align ?? align,
          });
        }
      } else if (block.type === "media") {
        const matched: TAtt[] = [];
        for (const idx of block.attachmentIndices) {
          if (idx >= 0 && idx < input.attachments.length && !usedIndices.has(idx)) {
            usedIndices.add(idx);
            matched.push(input.attachments[idx]!);
          }
        }
        if (matched.length > 0) {
          seq += 1;
          segments.push({
            key: `media-${seq}-${block.attachmentIndices.join("_")}`,
            kind: "media",
            attachments: matched,
            layout: block.layout ?? "auto",
          });
        }
      }
    }

    const leftover: TAtt[] = [];
    for (let i = 0; i < input.attachments.length; i += 1) {
      if (!usedIndices.has(i)) leftover.push(input.attachments[i]!);
    }
    if (leftover.length > 0) {
      seq += 1;
      segments.push({
        key: `media-rest-${seq}`,
        kind: "media",
        attachments: leftover,
        layout: "auto",
      });
    }

    if (segments.length > 0) {
      return { font, align, captionPosition, hasRichBlocks: true, segments };
    }
  }

  const segments: RichMessageRenderSegment<TAtt>[] = [];
  const hasAttachments = input.attachments.length > 0;
  const hasText = !input.hideRedundantText && Boolean(input.content.trim());

  if (captionPosition === "above") {
    if (hasText)
      segments.push({ key: "text-above", kind: "text", content: input.content, font, align });
    if (hasAttachments) {
      segments.push({
        key: "media-below",
        kind: "media",
        attachments: [...input.attachments],
        layout: "auto",
      });
    }
  } else {
    if (hasAttachments) {
      segments.push({
        key: "media-above",
        kind: "media",
        attachments: [...input.attachments],
        layout: "auto",
      });
    }
    if (hasText)
      segments.push({ key: "text-below", kind: "text", content: input.content, font, align });
  }

  return { font, align, captionPosition, hasRichBlocks: false, segments };
}

/** Strips markdown delimiters while keeping line breaks so users can pick clean partial quotes. */
export function extractQuotablePlainText(content: string): string {
  if (!content) return "";
  let out = content.replace(/\r\n?/g, "\n");
  out = out
    .replace(/```[^\n]*\n([\s\S]*?)```/g, "$1")
    .replace(/```([\s\S]*?)```/g, "$1")
    .replace(/^[ \t]{0,3}>{1,2}\s?/gm, "")
    .replace(/^[ \t]{0,3}#{1,6}\s+/gm, "")
    .replace(/\[([^\]\n]+)\]\((?:date:[^)\n]+|https?:\/\/[^)\n]+)\)/gi, "$1")
    .replace(/`([^`\n]+)`/g, "$1");
  for (let pass = 0; pass < 3; pass += 1) {
    const prev = out;
    out = out
      .replace(/\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g, "$1")
      .replace(/~~([^\s~](?:[\s\S]*?[^\s~])?)~~/g, "$1")
      .replace(/(^|[^\p{L}\p{N}_])__([^\s_](?:[\s\S]*?[^\s_])?)__(?=$|[^\p{L}\p{N}_])/gu, "$1$2")
      .replace(/\*([^\s*](?:[\s\S]*?[^\s*])?)\*/g, "$1")
      .replace(/(^|[^\p{L}\p{N}_])_([^\s_](?:[\s\S]*?[^\s_])?)_(?=$|[^\p{L}\p{N}_])/gu, "$1$2")
      .replace(/\|\|([^\s|](?:[\s\S]*?[^\s|])?)\|\|/g, "$1");
    if (out === prev) break;
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/** Splits message text into clean selectable lines/sentences for quick partial-quote selection. */
export function splitQuotableFragments(content: string): string[] {
  const plain = extractQuotablePlainText(content);
  if (!plain) return [];
  const fragments: string[] = [];
  for (const rawLine of plain.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.length <= 120) {
      fragments.push(line);
    } else {
      const sentences = line
        .split(/(?<=[.!?…])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (sentences.length > 1) fragments.push(...sentences);
      else fragments.push(line);
    }
  }
  return fragments.slice(0, 30);
}
