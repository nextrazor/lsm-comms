/** Pure event bus for Mobile personal GIF / Sticker opt-in saving (no DOM/RN imports). */
import type { MediaLibraryKind } from "@lsm/shared/client";

export interface MobileOpenMediaLibraryItemTarget {
  itemId: string;
  kind?: MediaLibraryKind;
  url?: string;
  title?: string;
}

let mediaLibraryVersion = 0;

const openListeners = new Set<(target: MobileOpenMediaLibraryItemTarget) => void>();
const changedListeners = new Set<() => void>();

export function getMediaLibraryVersion(): number {
  return mediaLibraryVersion;
}

export function emitOpenMediaLibraryItem(target: MobileOpenMediaLibraryItemTarget): void {
  if (!target.itemId) return;
  for (const fn of openListeners) fn(target);
}

export function subscribeOpenMediaLibraryItem(
  listener: (target: MobileOpenMediaLibraryItemTarget) => void,
): () => void {
  openListeners.add(listener);
  return () => {
    openListeners.delete(listener);
  };
}

export function emitMediaLibraryChanged(): void {
  mediaLibraryVersion += 1;
  for (const fn of changedListeners) fn();
}

export function subscribeMediaLibraryChanged(listener: () => void): () => void {
  changedListeners.add(listener);
  return () => {
    changedListeners.delete(listener);
  };
}
