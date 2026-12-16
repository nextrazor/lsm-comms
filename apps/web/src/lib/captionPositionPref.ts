import type { MessageCaptionPosition } from "@lsm/shared/client";

const CAPTION_POSITION_STORAGE_KEY = "lsm_comms_caption_position_v1";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

let cachedPosition: MessageCaptionPosition | null = null;

function parseCaptionPosition(raw: unknown): MessageCaptionPosition | null {
  return raw === "above" || raw === "below" ? raw : null;
}

function resolveStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadCaptionPositionPref(storage?: StorageLike | null): MessageCaptionPosition {
  const store = resolveStorage(storage);
  if (store) {
    try {
      const parsed = parseCaptionPosition(store.getItem(CAPTION_POSITION_STORAGE_KEY));
      if (parsed) {
        cachedPosition = parsed;
        return parsed;
      }
    } catch {
      // ignore storage read errors (e.g. private browsing restrictions)
    }
  }
  return cachedPosition ?? "below";
}

export function saveCaptionPositionPref(
  position: MessageCaptionPosition,
  storage?: StorageLike | null,
): MessageCaptionPosition {
  const safe: MessageCaptionPosition = position === "above" ? "above" : "below";
  cachedPosition = safe;
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(CAPTION_POSITION_STORAGE_KEY, safe);
    } catch {
      // ignore storage write errors
    }
  }
  return safe;
}
