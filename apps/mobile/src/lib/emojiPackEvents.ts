/** Pure event bus and context store for Mobile Fluent & Custom Emoji Packs (no DOM imports). */

export interface MobileOpenEmojiPackTarget {
  slug?: string;
  itemId?: string;
}

let currentServerUrl = "";
let currentToken = "";

const openListeners = new Set<(target: MobileOpenEmojiPackTarget) => void>();
const changedListeners = new Set<() => void>();

export function setMobileEmojiContext(serverUrl: string, token: string): void {
  currentServerUrl = serverUrl.replace(/\/+$/, "");
  currentToken = token;
}

export function getMobileEmojiContext(): { serverUrl: string; token: string } {
  return { serverUrl: currentServerUrl, token: currentToken };
}

export function emitOpenEmojiPack(target: MobileOpenEmojiPackTarget): void {
  if (!target.slug && !target.itemId) return;
  for (const fn of openListeners) fn(target);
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
