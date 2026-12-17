import {
  countVisibleElements,
  mergeWhiteboardElements,
  WHITEBOARD_COLLABORATOR_COLORS,
  type WhiteboardAppStateSnapshot,
  type WhiteboardCollaboratorDTO,
  type WhiteboardElementRecord,
  type WhiteboardFollowStateDTO,
  type WhiteboardViewport,
} from "@lsm/shared";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { whiteboards } from "../db/schema.js";
import type { WhiteboardRow } from "./whiteboard-access.js";

const DEBOUNCE_PERSIST_MS = 1_500;
const MAX_PERSIST_WAIT_MS = 10_000;
const EMPTY_FOLLOW_STATE: WhiteboardFollowStateDTO = {
  active: false,
  leaderSocketId: null,
  leaderUserId: null,
  leaderName: null,
  viewport: null,
};

interface WhiteboardRuntime {
  boardId: string;
  elements: WhiteboardElementRecord[];
  appState: WhiteboardAppStateSnapshot;
  revision: number;
  lastEditedById: string | null;
  lastEditedByName: string | null;
  lastEditedAt: Date | null;
  collaborators: Map<string, WhiteboardCollaboratorDTO>;
  followState: WhiteboardFollowStateDTO;
  dirty: boolean;
  firstDirtyAt: number | null;
  flushTimer: ReturnType<typeof setTimeout> | null;
  flushingPromise: Promise<void> | null;
}

const runtimes = new Map<string, WhiteboardRuntime>();

function pickCollaboratorColor(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  return WHITEBOARD_COLLABORATOR_COLORS[hash % WHITEBOARD_COLLABORATOR_COLORS.length]!;
}

export function getOrCreateWhiteboardRuntime(row: WhiteboardRow): WhiteboardRuntime {
  const existing = runtimes.get(row.id);
  if (existing) return existing;
  const created: WhiteboardRuntime = {
    boardId: row.id,
    elements: Array.isArray(row.elementsJson) ? [...row.elementsJson] : [],
    appState: row.appStateJson ? { ...row.appStateJson } : {},
    revision: row.revision,
    lastEditedById: row.lastEditedById ?? null,
    lastEditedByName: row.lastEditedByName ?? null,
    lastEditedAt: row.lastEditedAt ?? null,
    collaborators: new Map(),
    followState: { ...EMPTY_FOLLOW_STATE },
    dirty: false,
    firstDirtyAt: null,
    flushTimer: null,
    flushingPromise: null,
  };
  runtimes.set(row.id, created);
  return created;
}

export function getLiveWhiteboardSnapshot(boardId: string): {
  elements: WhiteboardElementRecord[];
  appState: WhiteboardAppStateSnapshot;
  revision: number;
} | null {
  const rt = runtimes.get(boardId);
  if (!rt) return null;
  return { elements: rt.elements, appState: rt.appState, revision: rt.revision };
}

export function listWhiteboardCollaborators(boardId: string): WhiteboardCollaboratorDTO[] {
  const rt = runtimes.get(boardId);
  return rt ? Array.from(rt.collaborators.values()) : [];
}

export function getWhiteboardFollowState(boardId: string): WhiteboardFollowStateDTO {
  const rt = runtimes.get(boardId);
  return rt ? rt.followState : { ...EMPTY_FOLLOW_STATE };
}

export function addWhiteboardCollaborator(
  row: WhiteboardRow,
  collab: Omit<WhiteboardCollaboratorDTO, "color">,
): {
  runtime: WhiteboardRuntime;
  collaborators: WhiteboardCollaboratorDTO[];
  followState: WhiteboardFollowStateDTO;
} {
  const rt = getOrCreateWhiteboardRuntime(row);
  rt.collaborators.set(collab.socketId, {
    ...collab,
    color: pickCollaboratorColor(collab.userId || collab.socketId),
  });
  return {
    runtime: rt,
    collaborators: Array.from(rt.collaborators.values()),
    followState: rt.followState,
  };
}

export function removeWhiteboardCollaborator(
  boardId: string,
  socketId: string,
): {
  removed: boolean;
  collaborators: WhiteboardCollaboratorDTO[];
  followCleared: boolean;
  followState: WhiteboardFollowStateDTO;
  shouldFlush: boolean;
} {
  const rt = runtimes.get(boardId);
  if (!rt) {
    return {
      removed: false,
      collaborators: [],
      followCleared: false,
      followState: { ...EMPTY_FOLLOW_STATE },
      shouldFlush: false,
    };
  }
  const removed = rt.collaborators.delete(socketId);
  let followCleared = false;
  if (rt.followState.active && rt.followState.leaderSocketId === socketId) {
    rt.followState = { ...EMPTY_FOLLOW_STATE };
    followCleared = true;
  }
  return {
    removed,
    collaborators: Array.from(rt.collaborators.values()),
    followCleared,
    followState: rt.followState,
    shouldFlush: rt.collaborators.size === 0 && rt.dirty,
  };
}

export function applyWhiteboardDelta(
  row: WhiteboardRow,
  input: {
    actorUserId: string | null;
    actorName: string;
    elements: WhiteboardElementRecord[];
    appState?: WhiteboardAppStateSnapshot;
  },
): {
  changedElements: WhiteboardElementRecord[];
  appStateChanged: boolean;
  revision: number;
  mergedElements: WhiteboardElementRecord[];
  appState: WhiteboardAppStateSnapshot;
} {
  const rt = getOrCreateWhiteboardRuntime(row);
  const { merged, changed } = mergeWhiteboardElements(rt.elements, input.elements);
  let appStateChanged = false;
  if (input.appState) {
    for (const [k, v] of Object.entries(input.appState)) {
      if (v !== undefined && (rt.appState as Record<string, unknown>)[k] !== v) {
        (rt.appState as Record<string, unknown>)[k] = v;
        appStateChanged = true;
      }
    }
  }
  if (changed.length > 0 || appStateChanged) {
    rt.elements = merged;
    rt.revision += 1;
    rt.lastEditedById = input.actorUserId;
    rt.lastEditedByName = input.actorName;
    rt.lastEditedAt = new Date();
    scheduleFlush(rt);
  }
  return {
    changedElements: changed,
    appStateChanged,
    revision: rt.revision,
    mergedElements: rt.elements,
    appState: rt.appState,
  };
}

export function setWhiteboardFollowState(
  boardId: string,
  next: {
    active: boolean;
    socketId: string;
    userId: string;
    displayName: string;
    viewport?: WhiteboardViewport | null;
  },
): WhiteboardFollowStateDTO {
  const rt = runtimes.get(boardId);
  const nextState: WhiteboardFollowStateDTO = next.active
    ? {
        active: true,
        leaderSocketId: next.socketId,
        leaderUserId: next.userId,
        leaderName: next.displayName,
        viewport: next.viewport ?? rt?.followState.viewport ?? null,
      }
    : { ...EMPTY_FOLLOW_STATE };
  if (rt) rt.followState = nextState;
  return nextState;
}

export function updateWhiteboardFollowViewport(
  boardId: string,
  socketId: string,
  viewport: WhiteboardViewport,
): WhiteboardFollowStateDTO | null {
  const rt = runtimes.get(boardId);
  if (!rt?.followState.active || rt.followState.leaderSocketId !== socketId) return null;
  rt.followState = { ...rt.followState, viewport };
  return rt.followState;
}

function scheduleFlush(rt: WhiteboardRuntime): void {
  const now = Date.now();
  rt.dirty = true;
  if (rt.firstDirtyAt === null) rt.firstDirtyAt = now;
  const elapsed = now - rt.firstDirtyAt;
  if (elapsed >= MAX_PERSIST_WAIT_MS) {
    if (rt.flushTimer) {
      clearTimeout(rt.flushTimer);
      rt.flushTimer = null;
    }
    void flushWhiteboardNow(rt.boardId);
    return;
  }
  if (rt.flushTimer) clearTimeout(rt.flushTimer);
  const delay = Math.min(DEBOUNCE_PERSIST_MS, Math.max(50, MAX_PERSIST_WAIT_MS - elapsed));
  rt.flushTimer = setTimeout(() => {
    rt.flushTimer = null;
    void flushWhiteboardNow(rt.boardId);
  }, delay);
  rt.flushTimer.unref?.();
}

export async function flushWhiteboardNow(boardId: string): Promise<void> {
  const rt = runtimes.get(boardId);
  if (!rt) return;
  if (rt.flushTimer) {
    clearTimeout(rt.flushTimer);
    rt.flushTimer = null;
  }
  if (rt.flushingPromise !== null) {
    await rt.flushingPromise;
    if (!rt.dirty) return;
  }
  if (!rt.dirty) return;
  const run = (async () => {
    while (rt.dirty) {
      rt.dirty = false;
      rt.firstDirtyAt = null;
      const snapshotElements = [...rt.elements];
      const snapshotAppState = { ...rt.appState };
      const snapshotRevision = rt.revision;
      const visibleCount = countVisibleElements(snapshotElements);
      const now = new Date();
      try {
        await db
          .update(whiteboards)
          .set({
            elementsJson: snapshotElements,
            appStateJson: snapshotAppState,
            revision: snapshotRevision,
            elementCount: visibleCount,
            lastEditedById: rt.lastEditedById,
            lastEditedByName: rt.lastEditedByName,
            lastEditedAt: rt.lastEditedAt ?? now,
            updatedAt: now,
          })
          .where(eq(whiteboards.id, boardId));
      } catch {
        // Restore dirty flag only if the board wasn't deleted while flushing
        if (runtimes.has(boardId)) {
          rt.dirty = true;
        }
        break;
      }
    }
  })();
  rt.flushingPromise = run;
  try {
    await run;
  } finally {
    if (rt.flushingPromise === run) rt.flushingPromise = null;
  }
}

export async function flushAllDirtyWhiteboards(): Promise<void> {
  await Promise.allSettled(Array.from(runtimes.keys()).map((id) => flushWhiteboardNow(id)));
}

export function stopWhiteboardTimers(): void {
  for (const rt of runtimes.values()) {
    if (rt.flushTimer) {
      clearTimeout(rt.flushTimer);
      rt.flushTimer = null;
    }
  }
}

export function evictWhiteboardCache(boardId: string): void {
  const rt = runtimes.get(boardId);
  if (rt?.flushTimer) {
    clearTimeout(rt.flushTimer);
    rt.flushTimer = null;
  }
  runtimes.delete(boardId);
}

export function refreshCollaboratorEditRights(
  boardId: string,
  canEditForCollab: (c: WhiteboardCollaboratorDTO) => boolean,
): WhiteboardCollaboratorDTO[] {
  const rt = runtimes.get(boardId);
  if (!rt) return [];
  for (const [sid, collab] of rt.collaborators) {
    rt.collaborators.set(sid, { ...collab, canEdit: canEditForCollab(collab) });
  }
  return Array.from(rt.collaborators.values());
}

export function clearWhiteboardRuntimeForTest(): void {
  stopWhiteboardTimers();
  runtimes.clear();
}
