import { z } from "zod";

export interface EmojiPackItemDTO {
  id: string;
  packId: string;
  shortcode: string;
  fallbackEmoji: string;
  mimeType: string;
  isAnimated: boolean;
  sortOrder: number;
  url: string;
  createdAt: string;
}

export interface EmojiPackDTO {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  createdById: string;
  createdByName: string;
  isInstalled: boolean;
  isOwner: boolean;
  itemCount: number;
  items: EmojiPackItemDTO[];
  createdAt: string;
  updatedAt: string;
}

export const EMOJI_PACK_MAX_ITEMS = 120;
export const EMOJI_PACK_MAX_ITEM_BYTES = 2 * 1024 * 1024; // 2 MB per custom emoji

export const createEmojiPackSchema = z.object({
  title: z.string().trim().min(1, "Укажите название пака").max(60, "Название до 60 символов"),
  description: z.string().trim().max(240, "Описание до 240 символов").optional(),
});

export type CreateEmojiPackInput = z.infer<typeof createEmojiPackSchema>;

export const updateEmojiPackSchema = z.object({
  title: z.string().trim().min(1).max(60).optional(),
  description: z.string().trim().max(240).nullable().optional(),
});

export type UpdateEmojiPackInput = z.infer<typeof updateEmojiPackSchema>;
