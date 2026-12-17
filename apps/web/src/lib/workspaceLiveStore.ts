import type { ConversationAiProgressEventDTO, UserPresenceDTO } from "@lsm/shared/client";
import { useSyncExternalStore } from "react";

export interface TypingUserEntry {
  userId: string;
  userName: string;
  expiresAt: number;
}

const EMPTY_TYPING: TypingUserEntry[] = [];
const EMPTY_PRESENCE_MAP: Record<string, UserPresenceDTO> = {};

let presenceMap: Record<string, UserPresenceDTO> = EMPTY_PRESENCE_MAP;
let typingByConv: Record<string, TypingUserEntry[]> = {};
let aiProgressByConv: Record<string, { event: ConversationAiProgressEventDTO; expiresAt: number }> =
  {};
let expiryTimer: ReturnType<typeof setInterval> | null = null;
let visibilityHooked = false;

const allPresenceListeners = new Set<() => void>();
const userPresenceListeners = new Map<string, Set<() => void>>();
const typingListeners = new Map<string, Set<() => void>>();
const aiProgressListeners = new Map<string, Set<() => void>>();

function subscribeKeyed(
  map: Map<string, Set<() => void>>,
  key: string,
  cb: () => void,
): () => void {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(cb);
  return () => {
    set!.delete(cb);
    if (set!.size === 0) map.delete(key);
  };
}

function notifyKeyed(map: Map<string, Set<() => void>>, key: string): void {
  const set = map.get(key);
  if (!set) return;
  for (const cb of set) cb();
}

function notifyAllPresences(): void {
  for (const cb of allPresenceListeners) cb();
}

function hasAnyActiveTypers(): boolean {
  for (const list of Object.values(typingByConv)) {
    if (list.length > 0) return true;
  }
  return Object.keys(aiProgressByConv).length > 0;
}

function pruneExpiredTypers(): void {
  const now = Date.now();
  const changedConvIds: string[] = [];
  let nextMap: Record<string, TypingUserEntry[]> | null = null;

  for (const [convId, list] of Object.entries(typingByConv)) {
    const active = list.filter((t) => t.expiresAt > now);
    if (active.length !== list.length) {
      changedConvIds.push(convId);
      if (!nextMap) nextMap = { ...typingByConv };
      if (active.length > 0) nextMap[convId] = active;
      else delete nextMap[convId];
    }
  }

  if (nextMap) {
    typingByConv = nextMap;
    for (const convId of changedConvIds) notifyKeyed(typingListeners, convId);
  }
  const expiredAi: string[] = [];
  for (const [convId, entry] of Object.entries(aiProgressByConv)) {
    if (entry.expiresAt <= now) expiredAi.push(convId);
  }
  if (expiredAi.length > 0) {
    const nextAi = { ...aiProgressByConv };
    for (const convId of expiredAi) delete nextAi[convId];
    aiProgressByConv = nextAi;
    for (const convId of expiredAi) notifyKeyed(aiProgressListeners, convId);
  }
  syncExpiryTimer();
}

function ensureVisibilityHook(): void {
  if (
    visibilityHooked ||
    typeof document === "undefined" ||
    typeof document.addEventListener !== "function"
  )
    return;
  visibilityHooked = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      if (expiryTimer !== null) {
        clearInterval(expiryTimer);
        expiryTimer = null;
      }
    } else {
      pruneExpiredTypers();
    }
  });
}

function syncExpiryTimer(): void {
  const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
  const shouldRun = !hidden && hasAnyActiveTypers();
  if (shouldRun && expiryTimer === null) {
    ensureVisibilityHook();
    expiryTimer = setInterval(pruneExpiredTypers, 1000);
    (expiryTimer as unknown as { unref?: () => void }).unref?.();
  } else if (!shouldRun && expiryTimer !== null) {
    clearInterval(expiryTimer);
    expiryTimer = null;
  }
}

export function setAllPresences(list: UserPresenceDTO[]): void {
  const prev = presenceMap;
  const next: Record<string, UserPresenceDTO> = {};
  const touched = new Set<string>(Object.keys(prev));
  for (const item of list) {
    next[item.userId] = item;
    touched.add(item.userId);
  }
  presenceMap = next;
  notifyAllPresences();
  for (const userId of touched) {
    const a = prev[userId];
    const b = next[userId];
    if (a !== b && (a?.status !== b?.status || a?.lastSeenAt !== b?.lastSeenAt)) {
      notifyKeyed(userPresenceListeners, userId);
    }
  }
}

export function upsertPresence(presence: UserPresenceDTO): void {
  const prev = presenceMap[presence.userId];
  if (prev && prev.status === presence.status && prev.lastSeenAt === presence.lastSeenAt) return;
  presenceMap = { ...presenceMap, [presence.userId]: presence };
  notifyKeyed(userPresenceListeners, presence.userId);
  notifyAllPresences();
}

export function upsertConversationTyping(
  conversationId: string,
  userId: string,
  userName: string,
  isTyping: boolean,
  ttlMs = 4500,
): void {
  const now = Date.now();
  const current = (typingByConv[conversationId] ?? EMPTY_TYPING).filter(
    (t) => t.expiresAt > now && t.userId !== userId,
  );
  const nextList = isTyping ? [...current, { userId, userName, expiresAt: now + ttlMs }] : current;
  const prevLen = (typingByConv[conversationId] ?? EMPTY_TYPING).length;
  if (nextList.length === 0 && prevLen === 0) return;
  if (nextList.length > 0) {
    typingByConv = { ...typingByConv, [conversationId]: nextList };
  } else {
    const copy = { ...typingByConv };
    delete copy[conversationId];
    typingByConv = copy;
  }
  notifyKeyed(typingListeners, conversationId);
  syncExpiryTimer();
}

export function removeConversationTypingUser(conversationId: string, userId: string): void {
  const current = typingByConv[conversationId];
  if (!current?.some((t) => t.userId === userId)) return;
  const filtered = current.filter((t) => t.userId !== userId);
  if (filtered.length > 0) {
    typingByConv = { ...typingByConv, [conversationId]: filtered };
  } else {
    const copy = { ...typingByConv };
    delete copy[conversationId];
    typingByConv = copy;
  }
  notifyKeyed(typingListeners, conversationId);
  syncExpiryTimer();
}

export function upsertConversationAiProgress(event: ConversationAiProgressEventDTO): void {
  if (event.stage === "done" || event.stage === "error") {
    clearConversationAiProgress(event.conversationId);
    return;
  }
  const existing = aiProgressByConv[event.conversationId]?.event;
  if (
    existing &&
    existing.requestId === event.requestId &&
    typeof existing.seq === "number" &&
    typeof event.seq === "number" &&
    event.seq < existing.seq
  ) {
    return;
  }
  aiProgressByConv = {
    ...aiProgressByConv,
    [event.conversationId]: { event, expiresAt: Date.now() + 45_000 },
  };
  notifyKeyed(aiProgressListeners, event.conversationId);
  syncExpiryTimer();
}

export function clearConversationAiProgress(conversationId: string): void {
  if (!aiProgressByConv[conversationId]) return;
  const copy = { ...aiProgressByConv };
  delete copy[conversationId];
  aiProgressByConv = copy;
  notifyKeyed(aiProgressListeners, conversationId);
  syncExpiryTimer();
}

export function clearWorkspaceLiveStore(): void {
  const oldUserIds = Object.keys(presenceMap);
  const oldConvIds = Object.keys(typingByConv);
  const oldAiIds = Object.keys(aiProgressByConv);
  presenceMap = EMPTY_PRESENCE_MAP;
  typingByConv = {};
  aiProgressByConv = {};
  if (expiryTimer !== null) {
    clearInterval(expiryTimer);
    expiryTimer = null;
  }
  notifyAllPresences();
  for (const userId of oldUserIds) notifyKeyed(userPresenceListeners, userId);
  for (const convId of oldConvIds) notifyKeyed(typingListeners, convId);
  for (const convId of oldAiIds) notifyKeyed(aiProgressListeners, convId);
}

export function getPresenceSnapshot(
  userId: string | null | undefined,
): UserPresenceDTO | undefined {
  return userId ? presenceMap[userId] : undefined;
}

export function useUserPresence(userId: string | null | undefined): UserPresenceDTO | undefined {
  const getSnapshot = () => (userId ? presenceMap[userId] : undefined);
  return useSyncExternalStore(
    (cb) => (userId ? subscribeKeyed(userPresenceListeners, userId, cb) : () => {}),
    getSnapshot,
    getSnapshot,
  );
}

export function useAllPresences(): Record<string, UserPresenceDTO> {
  return useSyncExternalStore(
    (cb) => {
      allPresenceListeners.add(cb);
      return () => {
        allPresenceListeners.delete(cb);
      };
    },
    () => presenceMap,
  );
}

export function useConversationTyping(
  conversationId: string | null | undefined,
): TypingUserEntry[] {
  return useSyncExternalStore(
    (cb) => (conversationId ? subscribeKeyed(typingListeners, conversationId, cb) : () => {}),
    () => (conversationId ? (typingByConv[conversationId] ?? EMPTY_TYPING) : EMPTY_TYPING),
  );
}

export function useConversationAiProgress(
  conversationId: string | null | undefined,
): ConversationAiProgressEventDTO | null {
  return useSyncExternalStore(
    (cb) => (conversationId ? subscribeKeyed(aiProgressListeners, conversationId, cb) : () => {}),
    () => (conversationId ? (aiProgressByConv[conversationId]?.event ?? null) : null),
  );
}
