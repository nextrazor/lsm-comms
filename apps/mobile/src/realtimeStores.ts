import { useCallback, useSyncExternalStore } from "react";
import type { UserPresenceDTO } from "./types";

const EMPTY_TYPING: Record<string, string> = {};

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

export const presenceStore = {
  set: (p: UserPresenceDTO) => {
    const prev = pStore.get(p.userId);
    if (prev && prev.status === p.status && prev.lastSeenAt === p.lastSeenAt) return;
    pStore.set(p.userId, p);
  },
  setMany: (list: UserPresenceDTO[]) => {
    for (const p of list) presenceStore.set(p);
  },
  clear: pStore.clear,
};

export const typingStore = {
  setEntry: (convId: string, userId: string, displayName: string) => {
    const cur = tStore.get(convId);
    if (cur[userId] === displayName) return;
    tStore.set(convId, { ...cur, [userId]: displayName });
  },
  deleteEntry: (convId: string, userId: string) => {
    const cur = tStore.get(convId);
    if (!(userId in cur)) return;
    const next = { ...cur };
    delete next[userId];
    if (Object.keys(next).length === 0) tStore.delete(convId);
    else tStore.set(convId, next);
  },
  clear: tStore.clear,
};

export function usePresence(userId?: string | null): UserPresenceDTO | undefined {
  return useSyncExternalStore(
    useCallback((cb) => pStore.subscribe(userId, cb), [userId]),
    () => pStore.get(userId),
  );
}

export function useTypingUsers(convId?: string | null): Record<string, string> {
  return useSyncExternalStore(
    useCallback((cb) => tStore.subscribe(convId, cb), [convId]),
    () => tStore.get(convId),
  );
}
