import { z } from "zod";

export const transcribeAttachmentSchema = z.object({
  force: z.boolean().optional(),
  language: z.string().trim().min(2).max(16).optional(),
});

export type TranscribeAttachmentInput = z.infer<typeof transcribeAttachmentSchema>;
