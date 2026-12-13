import type { AttachmentKind } from "@lsm/shared";
import { z } from "zod";
import { uuidSchema } from "../lib/http.js";

export const commitStagedSchema = z.object({
  stagedIds: z.array(uuidSchema).min(1).max(10),
  caption: z.string().max(8000).optional(),
  replyToId: uuidSchema.optional().nullable(),
  threadRootId: uuidSchema.optional().nullable(),
});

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
