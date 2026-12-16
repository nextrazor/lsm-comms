import { useCallback, useSyncExternalStore } from "react";
import type { OpenForumTopic } from "./lib/mobileChatTelegramHelpers";
import type { ConversationAiProgressEventDTO, UserPresenceDTO } from "./types";

const EMPTY_TYPING: Record<string, string> = {};
const EMPTY_PRESENCE_MAP: Record<string, UserPresenceDTO> = {};
const DEFAULT_TYPING_TTL_MS = 6_500;
const AI_PROGRESS_TTL_MS = 45_000;

function createKeyedStore<V>(fallback: V) {
  const map = new Map<string, V>();
  const listeners = new Map<string, Set<() => void>>();
  const emit = (k: string) => {
    listeners.get(k)?.forEach((fn) => {
      fn();
    });
  };

  return {
    get: (k?: string | null): V => (k ? (map.get(k) ?? fallback) : fallback),
    subscribe: (k: string | null | undefined, fn: () => void) => {
      if (!k) return () => {};
      let set = listeners.get(k);
      if (!set) {
        set = new Set();
        listeners.set(k, set);
      }
      set.add(fn);
      return () => {
        set!.delete(fn);
        if (set!.size === 0) listeners.delete(k);
      };
    },
    set: (k: string, v: V) => {
      map.set(k, v);
      emit(k);
    },
    delete: (k: string) => {
      if (map.delete(k)) emit(k);
    },
    clear: () => {
      const keys = Array.from(map.keys());
      map.clear();
      keys.forEach(emit);
    },
  };
}

const pStore = createKeyedStore<UserPresenceDTO | undefined>(undefined);
const tStore = createKeyedStore<Record<string, string>>(EMPTY_TYPING);
const aiStore = createKeyedStore<ConversationAiProgressEventDTO | null>(null);

let allPresencesSnapshot: Record<string, UserPresenceDTO> = EMPTY_PRESENCE_MAP;
const allPresenceListeners = new Set<() => void>();

function notifyAllPresences(): void {
  for (const cb of allPresenceListeners) cb();
}

const typingExpiries = new Map<string, Map<string, number>>();
const aiExpiries = new Map<string, number>();
let expiryTimer: ReturnType<typeof setInterval> | null = null;

function pruneExpiredEntries(): void {
  const now = Date.now();

  for (const [convId, userMap] of Array.from(typingExpiries.entries())) {
    const expiredIds: string[] = [];
    for (const [uid, expiresAt] of userMap.entries()) {
      if (expiresAt <= now) expiredIds.push(uid);
    }
    if (expiredIds.length === 0) continue;
    for (const uid of expiredIds) userMap.delete(uid);
    if (userMap.size === 0) typingExpiries.delete(convId);

    const cur = tStore.get(convId);
    let changed = false;
    const next = { ...cur };
    for (const uid of expiredIds) {
      if (uid in next) {
        delete next[uid];
        changed = true;
      }
    }
    if (changed) {
      if (Object.keys(next).length === 0) tStore.delete(convId);
      else tStore.set(convId, next);
    }
  }

  for (const [convId, expiresAt] of Array.from(aiExpiries.entries())) {
    if (expiresAt <= now) {
      aiExpiries.delete(convId);
      aiStore.delete(convId);
    }
  }

  syncExpiryTimer();
}

function syncExpiryTimer(): void {
  const hasEntries = typingExpiries.size > 0 || aiExpiries.size > 0;
  if (hasEntries && expiryTimer === null) {
    expiryTimer = setInterval(pruneExpiredEntries, 1000);
    (expiryTimer as unknown as { unref?: () => void }).unref?.();
  } else if (!hasEntries && expiryTimer !== null) {
    clearInterval(expiryTimer);
    expiryTimer = null;
  }
}

export const presenceStore = {
  set: (p: UserPresenceDTO) => {
    const prev = pStore.get(p.userId);
    if (prev && prev.status === p.status && prev.lastSeenAt === p.lastSeenAt) return;
    allPresencesSnapshot = { ...allPresencesSnapshot, [p.userId]: p };
    pStore.set(p.userId, p);
    notifyAllPresences();
  },
  setMany: (list: UserPresenceDTO[]) => {
    let anyChanged = false;
    const nextAll = { ...allPresencesSnapshot };
    const changedItems: UserPresenceDTO[] = [];
    for (const p of list) {
      const prev = pStore.get(p.userId);
      if (prev && prev.status === p.status && prev.lastSeenAt === p.lastSeenAt) continue;
      nextAll[p.userId] = p;
      changedItems.push(p);
      anyChanged = true;
    }
    if (!anyChanged) return;
    allPresencesSnapshot = nextAll;
    for (const p of changedItems) pStore.set(p.userId, p);
    notifyAllPresences();
  },
  clear: () => {
    allPresencesSnapshot = EMPTY_PRESENCE_MAP;
    pStore.clear();
    notifyAllPresences();
  },
};

export function getPresenceSnapshot(userId?: string | null): UserPresenceDTO | undefined {
  return pStore.get(userId);
}

export const typingStore = {
  setEntry: (
    convId: string,
    userId: string,
    displayName: string,
    ttlMs = DEFAULT_TYPING_TTL_MS,
  ) => {
    let userMap = typingExpiries.get(convId);
    if (!userMap) {
      userMap = new Map<string, number>();
      typingExpiries.set(convId, userMap);
    }
    userMap.set(userId, Date.now() + ttlMs);
    syncExpiryTimer();

    const cur = tStore.get(convId);
    if (cur[userId] === displayName) return;
    tStore.set(convId, { ...cur, [userId]: displayName });
  },
  deleteEntry: (convId: string, userId: string) => {
    const userMap = typingExpiries.get(convId);
    if (userMap) {
      userMap.delete(userId);
      if (userMap.size === 0) typingExpiries.delete(convId);
      syncExpiryTimer();
    }

    const cur = tStore.get(convId);
    if (!(userId in cur)) return;
    const next = { ...cur };
    delete next[userId];
    if (Object.keys(next).length === 0) tStore.delete(convId);
    else tStore.set(convId, next);
  },
  clear: () => {
    typingExpiries.clear();
    tStore.clear();
    syncExpiryTimer();
  },
};

export const aiProgressStore = {
  upsert: (event: ConversationAiProgressEventDTO) => {
    if (event.stage === "done" || event.stage === "error") {
      aiProgressStore.clearConversation(event.conversationId);
      return;
    }
    const existing = aiStore.get(event.conversationId);
    if (
      existing &&
      existing.requestId === event.requestId &&
      typeof existing.seq === "number" &&
      typeof event.seq === "number" &&
      event.seq < existing.seq
    ) {
      return;
    }
    aiExpiries.set(event.conversationId, Date.now() + AI_PROGRESS_TTL_MS);
    aiStore.set(event.conversationId, event);
    syncExpiryTimer();
  },
  clearConversation: (conversationId: string) => {
    aiExpiries.delete(conversationId);
    aiStore.delete(conversationId);
    syncExpiryTimer();
  },
  clear: () => {
    aiExpiries.clear();
    aiStore.clear();
    syncExpiryTimer();
  },
  get: (conversationId?: string | null): ConversationAiProgressEventDTO | null =>
    aiStore.get(conversationId),
};

let openForumTopicState: OpenForumTopic | null = null;

/** Tracks the currently open forum conversation/topic so socket handlers keep unread counts in sync. */
export const openForumTopicStore = {
  get: (): OpenForumTopic | null => openForumTopicState,
  set: (next: OpenForumTopic | null) => {
    openForumTopicState = next;
  },
  clear: (conversationId?: string) => {
    if (!conversationId || openForumTopicState?.conversationId === conversationId) {
      openForumTopicState = null;
    }
  },
};

export function usePresence(userId?: string | null): UserPresenceDTO | undefined {
  return useSyncExternalStore(
    useCallback((cb) => pStore.subscribe(userId, cb), [userId]),
    () => pStore.get(userId),
  );
}

export function useAllPresences(): Record<string, UserPresenceDTO> {
  return useSyncExternalStore(
    useCallback((cb) => {
      allPresenceListeners.add(cb);
      return () => {
        allPresenceListeners.delete(cb);
      };
    }, []),
    () => allPresencesSnapshot,
  );
}

export function useTypingUsers(convId?: string | null): Record<string, string> {
  return useSyncExternalStore(
    useCallback((cb) => tStore.subscribe(convId, cb), [convId]),
    () => tStore.get(convId),
  );
}

export function useConversationAiProgress(
  conversationId?: string | null,
): ConversationAiProgressEventDTO | null {
  return useSyncExternalStore(
    useCallback((cb) => aiStore.subscribe(conversationId, cb), [conversationId]),
    () => aiStore.get(conversationId),
  );
}
