import type { MessageCaptionPosition } from "@lsm/shared/client";
import * as SecureStore from "expo-secure-store";

const CAPTION_POSITION_KEY = "lsm_comms_caption_position_v1";

interface AsyncStoreLike {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
}

let cachedPosition: MessageCaptionPosition = "below";
let hydrated = false;

function parseCaptionPosition(raw: unknown): MessageCaptionPosition | null {
  return raw === "above" || raw === "below" ? raw : null;
}

export function getCachedCaptionPositionPref(): MessageCaptionPosition {
  return cachedPosition;
}

export async function loadCaptionPositionPref(
  store: AsyncStoreLike = SecureStore,
): Promise<MessageCaptionPosition> {
  if (hydrated && store === SecureStore) return cachedPosition;
  try {
    const parsed = parseCaptionPosition(await store.getItemAsync(CAPTION_POSITION_KEY));
    if (parsed) cachedPosition = parsed;
  } catch {
    // ignore SecureStore errors in tests or restricted environments
  }
  if (store === SecureStore) hydrated = true;
  return cachedPosition;
}

export function saveCaptionPositionPref(
  position: MessageCaptionPosition,
  store: AsyncStoreLike = SecureStore,
): Promise<MessageCaptionPosition> {
  const safe: MessageCaptionPosition = position === "above" ? "above" : "below";
  cachedPosition = safe;
  if (store === SecureStore) hydrated = true;
  return store
    .setItemAsync(CAPTION_POSITION_KEY, safe)
    .then(() => safe)
    .catch(() => safe);
}
