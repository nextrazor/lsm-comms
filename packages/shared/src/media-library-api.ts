import type { MediaLibraryKind, UploadFilePart } from "./types.js";

export interface MediaLibraryItemDTO {
  id: string;
  kind: MediaLibraryKind;
  packName: string;
  title: string;
  url: string;
  mimeType: string;
  isBuiltIn: boolean;
  /** True when the item is in the current user's personal collection (always true in listMediaLibrary). */
  isSaved?: boolean;
  /** True when originally uploaded by the current user. */
  isOwner?: boolean;
  /** Display name of the original uploader (included in item metadata preview). */
  createdByName?: string;
}

const MEDIA_LIBRARY_URL_UUID_RE =
  /(?:^|\/)api\/v1\/media-library\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;

/**
 * Extracts the UUID of a user-uploaded media library item from its asset URL
 * (e.g. `/api/v1/media-library/<uuid>` or `https://host/api/v1/media-library/<uuid>?token=...`).
 * Returns `null` for built-in stickers/GIFs (`/stickers/...`, `/gifs/...`) or non-matching URLs.
 */
export function extractMediaLibraryItemId(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = MEDIA_LIBRARY_URL_UUID_RE.exec(url.trim());
  return match?.[1] ?? null;
}

export interface MediaLibraryApiTransport {
  get: <R>(path: string, token?: string | null) => Promise<R>;
  post: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  del: <R>(path: string, token?: string | null) => Promise<R>;
  postForm: <R>(
    path: string,
    form: FormData,
    token?: string | null,
    opts?: { timeoutMs?: number },
  ) => Promise<R>;
}

export function createMediaLibraryApiMethods(t: MediaLibraryApiTransport) {
  return {
    /** Returns personal uploaded/saved stickers & GIFs plus built-in defaults (no global catalog). */
    listMediaLibrary: (token: string) =>
      t.get<{ stickers: MediaLibraryItemDTO[]; gifs: MediaLibraryItemDTO[] }>(
        "/api/v1/media-library",
        token,
      ),

    uploadMediaLibraryItem: (
      token: string,
      kind: MediaLibraryKind,
      title: string,
      file: UploadFilePart,
      packName?: string,
    ) => {
      const form = new FormData();
      form.append("kind", kind);
      form.append("title", title);
      if (packName) form.append("packName", packName);
      form.append("file", file as unknown as Blob);
      return t.postForm<{ item: MediaLibraryItemDTO }>("/api/v1/media-library", form, token);
    },

    /** Resolves metadata and personal save state for a GIF/sticker seen in chat. */
    getMediaLibraryItemMeta: (token: string, itemId: string) =>
      t.get<{ item: MediaLibraryItemDTO }>(
        `/api/v1/media-library/${encodeURIComponent(itemId)}/meta`,
        token,
      ),

    /** Adds a GIF/sticker seen in chat to the current user's personal collection. */
    saveMediaLibraryItem: (token: string, itemId: string) =>
      t.post<{ item: MediaLibraryItemDTO }>(
        `/api/v1/media-library/${encodeURIComponent(itemId)}/save`,
        {},
        token,
      ),

    /** Removes a GIF/sticker from the current user's personal collection (keeps chat history intact). */
    unsaveMediaLibraryItem: (token: string, itemId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/media-library/${encodeURIComponent(itemId)}/save`, token),
  };
}
