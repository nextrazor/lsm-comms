import type { MessageType, ReplyPreviewDTO } from "@lsm/shared/client";
import { useSyncExternalStore } from "react";

const DRAFT_STORAGE_PREFIX = "lsm_chat_draft_v2:";
const DRAFT_DEBOUNCE_MS = 300;
const CHAT_DRAFT_CHANGED_EVENT = "lsm:chat-draft-changed";

export interface ChatDraftData {
  text: string;
  replyTo: ReplyPreviewDTO | null;
}

const draftMemoryCache = new Map<string, ChatDraftData>();
const draftSnippets = new Map<string, string>();
let snippetsInitialized = false;

interface PendingDraftWrite {
  normalized: ChatDraftData;
  hasContent: boolean;
  timer: ReturnType<typeof setTimeout>;
}

const pendingWrites = new Map<string, PendingDraftWrite>();
const snippetListeners = new Map<string, Set<() => void>>();
let flushListenersAttached = false;

function notifySnippetListeners(conversationId: string): void {
  const set = snippetListeners.get(conversationId);
  if (!set) return;
  for (const cb of set) cb();
}

function isValidReplyPreview(raw: unknown): raw is ReplyPreviewDTO {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    typeof obj.senderName === "string" &&
    typeof obj.content === "string" &&
    typeof obj.type === "string"
  );
}

export function loadChatDraft(conversationId: string): ChatDraftData {
  if (!conversationId) return { text: "", replyTo: null };
  const cached = draftMemoryCache.get(conversationId);
  if (cached) return cached;
  try {
    const raw = window.localStorage.getItem(`${DRAFT_STORAGE_PREFIX}${conversationId}`);
    if (!raw) return { text: "", replyTo: null };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "string") {
      const value: ChatDraftData = { text: parsed, replyTo: null };
      draftMemoryCache.set(conversationId, value);
      return value;
    }
    if (parsed && typeof parsed === "object") {
      const obj = parsed as { text?: unknown; replyTo?: unknown };
      const value: ChatDraftData = {
        text: typeof obj.text === "string" ? obj.text : "",
        replyTo: isValidReplyPreview(obj.replyTo) ? obj.replyTo : null,
      };
      draftMemoryCache.set(conversationId, value);
      return value;
    }
  } catch {
    // ignore invalid storage payload
  }
  return { text: "", replyTo: null };
}

function commitDraftWrite(
  conversationId: string,
  normalized: ChatDraftData,
  hasContent: boolean,
): void {
  if (typeof window !== "undefined") {
    try {
      if (hasContent) {
        window.localStorage.setItem(
          `${DRAFT_STORAGE_PREFIX}${conversationId}`,
          JSON.stringify(normalized),
        );
      } else {
        window.localStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${conversationId}`);
      }
    } catch {
      // ignore storage quota errors
    }
  }

  const trimmed = normalized.text.trim();
  const prevSnippet = draftSnippets.get(conversationId) ?? "";
  if (trimmed) draftSnippets.set(conversationId, trimmed);
  else draftSnippets.delete(conversationId);

  if (prevSnippet !== trimmed) notifySnippetListeners(conversationId);

  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(
      new CustomEvent(CHAT_DRAFT_CHANGED_EVENT, {
        detail: { conversationId, text: normalized.text, hasReply: normalized.replyTo !== null },
      }),
    );
  }
}

export function flushChatDraft(conversationId?: string): void {
  if (conversationId) {
    const entry = pendingWrites.get(conversationId);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingWrites.delete(conversationId);
    commitDraftWrite(conversationId, entry.normalized, entry.hasContent);
    return;
  }
  for (const [convId, entry] of Array.from(pendingWrites.entries())) {
    clearTimeout(entry.timer);
    pendingWrites.delete(convId);
    commitDraftWrite(convId, entry.normalized, entry.hasContent);
  }
}

function ensureFlushListeners(): void {
  if (
    flushListenersAttached ||
    typeof window === "undefined" ||
    typeof window.addEventListener !== "function"
  )
    return;
  flushListenersAttached = true;
  window.addEventListener("pagehide", () => flushChatDraft());
  window.addEventListener("beforeunload", () => flushChatDraft());
}

export function saveChatDraft(
  conversationId: string,
  draft: { text: string; replyTo?: ReplyPreviewDTO | null },
): void {
  if (!conversationId) return;
  ensureFlushListeners();
  const cleanText = draft.text;
  const cleanReply = draft.replyTo
    ? {
        id: draft.replyTo.id,
        senderName: draft.replyTo.senderName,
        content: draft.replyTo.content,
        type: draft.replyTo.type as MessageType,
        ...(draft.replyTo.quoteText ? { quoteText: draft.replyTo.quoteText } : {}),
      }
    : null;

  const hasContent = cleanText.trim().length > 0 || cleanReply !== null;
  const normalized: ChatDraftData = hasContent
    ? { text: cleanText, replyTo: cleanReply }
    : { text: "", replyTo: null };

  const prev = draftMemoryCache.get(conversationId);
  const unchanged =
    prev !== undefined &&
    prev.text === normalized.text &&
    (prev.replyTo?.id ?? null) === (normalized.replyTo?.id ?? null) &&
    (prev.replyTo?.quoteText ?? null) === (normalized.replyTo?.quoteText ?? null);

  if (hasContent) draftMemoryCache.set(conversationId, normalized);
  else draftMemoryCache.delete(conversationId);

  if (unchanged && !pendingWrites.has(conversationId)) return;

  const existing = pendingWrites.get(conversationId);
  if (existing) clearTimeout(existing.timer);

  const timer = setTimeout(() => {
    const current = pendingWrites.get(conversationId);
    if (!current) return;
    pendingWrites.delete(conversationId);
    commitDraftWrite(conversationId, current.normalized, current.hasContent);
  }, DRAFT_DEBOUNCE_MS);
  (timer as unknown as { unref?: () => void }).unref?.();
  pendingWrites.set(conversationId, { normalized, hasContent, timer });
}

function loadAllChatDraftSummaries(): Record<string, string> {
  const summaries: Record<string, string> = {};
  if (typeof window === "undefined") return summaries;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith(DRAFT_STORAGE_PREFIX)) continue;
      const convId = key.slice(DRAFT_STORAGE_PREFIX.length);
      if (!convId) continue;
      const draft = loadChatDraft(convId);
      const trimmed = draft.text.trim();
      if (trimmed) summaries[convId] = trimmed;
    }
  } catch {
    // ignore storage access errors
  }
  for (const [convId, cached] of draftMemoryCache) {
    const trimmed = cached.text.trim();
    if (trimmed) summaries[convId] = trimmed;
    else delete summaries[convId];
  }
  return summaries;
}

function ensureDraftSnippetsInitialized(): void {
  if (snippetsInitialized) return;
  snippetsInitialized = true;
  const all = loadAllChatDraftSummaries();
  for (const [convId, text] of Object.entries(all)) {
    draftSnippets.set(convId, text);
  }
}

export function useDraftSnippet(conversationId: string): string {
  return useSyncExternalStore(
    (cb) => {
      if (!conversationId) return () => {};
      let set = snippetListeners.get(conversationId);
      if (!set) {
        set = new Set();
        snippetListeners.set(conversationId, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) snippetListeners.delete(conversationId);
      };
    },
    () => {
      if (!conversationId) return "";
      ensureDraftSnippetsInitialized();
      return draftSnippets.get(conversationId) ?? "";
    },
  );
}
