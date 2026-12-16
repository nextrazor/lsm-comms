import path from "node:path";
import {
  type AttachmentKind,
  type MessageFormatDTO,
  messageFormatSchema,
  normalizeMessageFormat,
  replyQuoteSchema,
} from "@lsm/shared";
import { z } from "zod";
import { uuidSchema } from "../lib/http.js";

export const commitStagedSchema = z.object({
  stagedIds: z.array(uuidSchema).min(1).max(10),
  caption: z.string().max(8000).optional(),
  replyToId: uuidSchema.optional().nullable(),
  replyQuote: replyQuoteSchema.optional().nullable(),
  formatting: messageFormatSchema.optional().nullable(),
  threadRootId: uuidSchema.optional().nullable(),
  topicId: uuidSchema.optional().nullable(),
});

export function parseFormattingField(raw?: string): MessageFormatDTO | null {
  if (!raw?.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const res = messageFormatSchema.safeParse(parsed);
    return res.success ? normalizeMessageFormat(res.data) : null;
  } catch {
    return null;
  }
}

const SAFE_IMAGES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const SAFE_AUDIO = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/aac",
  "audio/x-m4a",
  "audio/mp3",
]);

export const sanitizeDisplayName = (raw: string): string =>
  path
    .basename(raw || "file")
    .replace(/[\x00-\x1F\x7F]/g, "")
    .trim() || "file";

export const detectKind = (mimeType: string, isVoice = false): AttachmentKind => {
  const norm = mimeType.split(";")[0]!.trim().toLowerCase();
  return isVoice || SAFE_AUDIO.has(norm)
    ? "audio"
    : SAFE_IMAGES.has(norm)
      ? "image"
      : norm === "video/mp4" || norm === "video/webm" || norm === "video/quicktime"
        ? "video"
        : "file";
};

export function parseWaveform(raw?: string): number[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const out = parsed
      .slice(0, 64)
      .map((v) =>
        typeof v === "number" && Number.isFinite(v)
          ? Math.max(4, Math.min(100, Math.round(v)))
          : 15,
      );
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

export interface StagedRecord {
  id: string;
  conversationId: string;
  threadRootId: string | null;
  ownerKey: string;
  uploaderId: string | null;
  clientIp: string;
  isGuest: boolean;
  s3Key: string;
  displayFileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
  createdAtMs: number;
}

export interface PendingSlot {
  ownerKey: string;
  conversationId: string;
  clientIp: string;
  isGuest: boolean;
  estimatedBytes: number;
  quotaApproved: boolean;
  reservedAtMs: number;
}

export interface PreparedFile {
  displayFileName: string;
  mimeType: string;
  kind: AttachmentKind;
  s3Key: string;
  sizeBytes: number;
  durationSec?: number | null;
  waveform?: number[] | null;
}

export interface StreamedTempFile {
  tmpPath: string;
  sizeBytes: number;
  filename: string;
  mimetype: string;
}
