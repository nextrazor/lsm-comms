import type { WhiteboardElementRecord } from "./whiteboard-types.js";

/**
 * Excalidraw canonical Last-Write-Wins element ordering:
 * 1. Higher `version` always wins.
 * 2. On equal `version`, lower `versionNonce` deterministically breaks ties across peers.
 */
export function shouldIncomingElementWin(
  local: Pick<WhiteboardElementRecord, "version" | "versionNonce"> | undefined,
  incoming: Pick<WhiteboardElementRecord, "version" | "versionNonce">,
): boolean {
  if (!local) return true;
  if (incoming.version !== local.version) {
    return incoming.version > local.version;
  }
  return incoming.versionNonce < local.versionNonce;
}

/**
 * Merges incoming element updates into a canonical element list while preserving order
 * and tombstones (`isDeleted: true`) for concurrent edits.
 */
export function mergeWhiteboardElements(
  base: readonly WhiteboardElementRecord[],
  incoming: readonly WhiteboardElementRecord[],
): { merged: WhiteboardElementRecord[]; changed: WhiteboardElementRecord[] } {
  if (incoming.length === 0) {
    return { merged: [...base], changed: [] };
  }
  const result = [...base];
  const indexById = new Map<string, number>();
  for (let i = 0; i < result.length; i++) {
    const el = result[i];
    if (el) indexById.set(el.id, i);
  }
  const changed: WhiteboardElementRecord[] = [];
  for (const candidate of incoming) {
    if (!candidate || typeof candidate.id !== "string" || !candidate.id) continue;
    const idx = indexById.get(candidate.id);
    if (idx === undefined) {
      indexById.set(candidate.id, result.length);
      result.push(candidate);
      changed.push(candidate);
      continue;
    }
    const existing = result[idx];
    if (shouldIncomingElementWin(existing, candidate)) {
      result[idx] = candidate;
      changed.push(candidate);
    }
  }
  return { merged: result, changed };
}

export interface ElementVersionToken {
  version: number;
  versionNonce: number;
}

export function buildElementVersionMap(
  elements: readonly WhiteboardElementRecord[],
): Map<string, ElementVersionToken> {
  const map = new Map<string, ElementVersionToken>();
  for (const el of elements) {
    map.set(el.id, { version: el.version, versionNonce: el.versionNonce });
  }
  return map;
}

/**
 * Returns only elements whose `(version, versionNonce)` changed relative to `prevVersions`.
 */
export function diffChangedElements(
  prevVersions: ReadonlyMap<string, ElementVersionToken>,
  nextElements: readonly WhiteboardElementRecord[],
): WhiteboardElementRecord[] {
  const delta: WhiteboardElementRecord[] = [];
  for (const el of nextElements) {
    const prev = prevVersions.get(el.id);
    if (!prev || prev.version !== el.version || prev.versionNonce !== el.versionNonce) {
      delta.push(el);
    }
  }
  return delta;
}

export function countVisibleElements(elements: readonly WhiteboardElementRecord[]): number {
  let count = 0;
  for (const el of elements) {
    if (!el.isDeleted) count += 1;
  }
  return count;
}

/**
 * Prunes tombstones older than `maxAgeMs` so long-lived boards stay compact.
 */
export function compactDeletedElements(
  elements: readonly WhiteboardElementRecord[],
  nowMs: number,
  maxAgeMs = 24 * 60 * 60 * 1000,
): WhiteboardElementRecord[] {
  const cutoff = nowMs - maxAgeMs;
  return elements.filter((el) => {
    if (!el.isDeleted) return true;
    return typeof el.updated === "number" && el.updated >= cutoff;
  });
}
