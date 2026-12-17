/** Pure event bus and context store for Mobile Fluent & Custom Emoji Packs (no DOM imports). */

export interface MobileOpenEmojiPackTarget {
  mode?: "view" | "create";
  slug?: string;
  itemId?: string;
}

let currentServerUrl = "";
let currentToken = "";

const openListeners = new Set<(target: MobileOpenEmojiPackTarget) => void>();
const changedListeners = new Set<() => void>();
let deferredOpenTimer: ReturnType<typeof setTimeout> | null = null;

export function setMobileEmojiContext(serverUrl: string, token: string): void {
  currentServerUrl = serverUrl.replace(/\/+$/, "");
  currentToken = token;
}

export function getMobileEmojiContext(): { serverUrl: string; token: string } {
  return { serverUrl: currentServerUrl, token: currentToken };
}

export function cancelDeferredOpenEmojiPack(): void {
  if (deferredOpenTimer) {
    clearTimeout(deferredOpenTimer);
    deferredOpenTimer = null;
  }
}

export function emitOpenEmojiPack(target: MobileOpenEmojiPackTarget): void {
  cancelDeferredOpenEmojiPack();
  if (target.mode !== "create" && !target.slug && !target.itemId) return;
  for (const fn of openListeners) fn(target);
}

/**
 * Schedules opening an emoji-pack modal outside the caller component lifecycle so closing a host
 * ModalSheet (which unmounts child tabs) does not cancel the pending open transition.
 */
export function emitOpenEmojiPackDeferred(target: MobileOpenEmojiPackTarget, delayMs = 180): void {
  cancelDeferredOpenEmojiPack();
  if (delayMs <= 0) {
    emitOpenEmojiPack(target);
    return;
  }
  deferredOpenTimer = setTimeout(() => {
    deferredOpenTimer = null;
    emitOpenEmojiPack(target);
  }, delayMs);
}

export function subscribeOpenEmojiPack(
  listener: (target: MobileOpenEmojiPackTarget) => void,
): () => void {
  openListeners.add(listener);
  return () => {
    openListeners.delete(listener);
  };
}

export function emitEmojiPacksChanged(): void {
  for (const fn of changedListeners) fn();
}

export function subscribeEmojiPacksChanged(listener: () => void): () => void {
  changedListeners.add(listener);
  return () => {
    changedListeners.delete(listener);
  };
}
