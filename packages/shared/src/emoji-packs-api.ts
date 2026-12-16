import type {
  CreateEmojiPackInput,
  EmojiPackDTO,
  EmojiPackItemDTO,
  UpdateEmojiPackInput,
} from "./emoji-packs-types.js";
import type { UploadFilePart } from "./types.js";

export interface EmojiPacksApiTransport {
  get: <R>(path: string, token?: string | null) => Promise<R>;
  post: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  patch: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  del: <R>(path: string, token?: string | null) => Promise<R>;
  postForm: <R>(
    path: string,
    form: FormData,
    token?: string | null,
    opts?: { timeoutMs?: number },
  ) => Promise<R>;
}

export interface UploadEmojiPackItemInput {
  file: UploadFilePart;
  shortcode?: string;
  fallbackEmoji?: string;
}

export function createEmojiPacksApiMethods(t: EmojiPacksApiTransport) {
  return {
    /** Returns ONLY packs created or installed by the current user (no global public list). */
    listMyEmojiPacks: (token: string) =>
      t.get<{ packs: EmojiPackDTO[] }>("/api/v1/emoji-packs", token),

    /** Resolves a pack by its share slug (for opt-in preview & install). */
    getEmojiPackBySlug: (token: string, slug: string) =>
      t.get<{ pack: EmojiPackDTO }>(
        `/api/v1/emoji-packs/by-slug/${encodeURIComponent(slug)}`,
        token,
      ),

    /** Resolves the pack containing a specific custom emoji item (click-on-emoji in chat). */
    getEmojiPackByItem: (token: string, itemId: string) =>
      t.get<{ pack: EmojiPackDTO }>(
        `/api/v1/emoji-packs/by-item/${encodeURIComponent(itemId)}`,
        token,
      ),

    createEmojiPack: (token: string, input: CreateEmojiPackInput) =>
      t.post<{ pack: EmojiPackDTO }>("/api/v1/emoji-packs", input, token),

    updateEmojiPack: (token: string, packId: string, input: UpdateEmojiPackInput) =>
      t.patch<{ pack: EmojiPackDTO }>(
        `/api/v1/emoji-packs/${encodeURIComponent(packId)}`,
        input,
        token,
      ),

    deleteEmojiPack: (token: string, packId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/emoji-packs/${encodeURIComponent(packId)}`, token),

    uploadEmojiPackItems: (token: string, packId: string, items: UploadEmojiPackItemInput[]) => {
      const form = new FormData();
      const meta: Array<{ shortcode?: string; fallbackEmoji?: string }> = [];
      for (const entry of items) {
        meta.push({
          ...(entry.shortcode ? { shortcode: entry.shortcode } : {}),
          ...(entry.fallbackEmoji ? { fallbackEmoji: entry.fallbackEmoji } : {}),
        });
        form.append("file", entry.file as unknown as Blob);
      }
      form.append("meta", JSON.stringify(meta));
      return t.postForm<{ items: EmojiPackItemDTO[]; pack: EmojiPackDTO }>(
        `/api/v1/emoji-packs/${encodeURIComponent(packId)}/items`,
        form,
        token,
        { timeoutMs: 120_000 },
      );
    },

    deleteEmojiPackItem: (token: string, packId: string, itemId: string) =>
      t.del<{ ok: boolean }>(
        `/api/v1/emoji-packs/${encodeURIComponent(packId)}/items/${encodeURIComponent(itemId)}`,
        token,
      ),

    installEmojiPack: (token: string, packId: string) =>
      t.post<{ pack: EmojiPackDTO }>(
        `/api/v1/emoji-packs/${encodeURIComponent(packId)}/install`,
        {},
        token,
      ),

    uninstallEmojiPack: (token: string, packId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/emoji-packs/${encodeURIComponent(packId)}/install`, token),
  };
}
