import {
  formatLastSeenLabel,
  formatMessagePreview,
  parseMediaContent,
  formatFileSize as sharedFileSize,
} from "@lsm/shared/client";
import { File, Paths } from "expo-file-system";
import { useCallback, useSyncExternalStore } from "react";
import type { ConversationSummaryDTO, MessageType } from "./types";

export { formatLastSeenLabel, parseMediaContent };
export const formatFileSize = (bytes: number): string => sharedFileSize(bytes, "ru");
export const formatMobilePreview = (
  type: MessageType | string,
  content: string,
  deletedAt?: string | null,
): string => formatMessagePreview(type as MessageType, content, { deletedAt, compact: true });
export const isConversationMuted = (conv: Pick<ConversationSummaryDTO, "mutedUntil">): boolean =>
  Boolean(conv.mutedUntil && new Date(conv.mutedUntil).getTime() > Date.now());
export function formatDurationClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
export function downsampleWaveform(samples: number[], targetBars = 28): number[] {
  if (samples.length === 0)
    return Array.from({ length: targetBars }, (_, i) => 20 + ((i * 19) % 55));
  return Array.from({ length: targetBars }, (_, i) => {
    const start = Math.floor((i * samples.length) / targetBars);
    const end = Math.max(start + 1, Math.floor(((i + 1) * samples.length) / targetBars));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end && j < samples.length; j++) {
      sum += samples[j]!;
      count++;
    }
    return Math.max(12, Math.min(100, Math.round(count > 0 ? sum / count : 18)));
  });
}

// Persistent Drafts Store (expo-file-system JSON, avoids 2KB SecureStore limit)
export interface MobileDraftReplyPreview {
  id: string;
  senderName: string;
  preview: string;
  quoteText?: string;
}

export interface MobileChatDraftData {
  text: string;
  replyTo: MobileDraftReplyPreview | null;
}

export interface SetChatDraftOptions {
  isPlushkinBot?: boolean;
}

const EMPTY_DRAFT: MobileChatDraftData = { text: "", replyTo: null };
const EMPTY_DRAFTS_SNAPSHOT: Record<string, string> = {};

const draftMap = new Map<string, MobileChatDraftData>();
let draftsTextSnapshot: Record<string, string> = EMPTY_DRAFTS_SNAPSHOT;
const draftListeners = new Set<() => void>();
const convDraftListeners = new Map<string, Set<() => void>>();
let draftsHydrated = false;
let draftFlushTimer: ReturnType<typeof setTimeout> | null = null;

function rebuildDraftsTextSnapshot(): void {
  const out: Record<string, string> = {};
  let hasAny = false;
  for (const [k, v] of draftMap.entries()) {
    if (v.text.trim().length > 0) {
      out[k] = v.text;
      hasAny = true;
    }
  }
  draftsTextSnapshot = hasAny ? out : EMPTY_DRAFTS_SNAPSHOT;
}

const getDraftsFile = () => {
  try {
    return new File(Paths.document, "lsm_comms_chat_drafts_v1.json");
  } catch {
    return null;
  }
};

function isValidDraftReply(raw: unknown): raw is MobileDraftReplyPreview {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    obj.id.length > 0 &&
    typeof obj.senderName === "string" &&
    typeof obj.preview === "string"
  );
}

function hydrateDraftsSync(): void {
  if (draftsHydrated) return;
  draftsHydrated = true;
  try {
    const file = getDraftsFile();
    if (!file?.exists) return;
    const parsed: unknown = JSON.parse(file.textSync() || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v.trim().length > 0) {
          draftMap.set(k, { text: v, replyTo: null });
        } else if (v && typeof v === "object") {
          const obj = v as { text?: unknown; replyTo?: unknown };
          const rawText = typeof obj.text === "string" ? obj.text : "";
          const text = rawText.trim().length > 0 ? rawText : "";
          const replyTo = isValidDraftReply(obj.replyTo)
            ? (() => {
                const quoteText =
                  typeof obj.replyTo.quoteText === "string" && obj.replyTo.quoteText.trim()
                    ? obj.replyTo.quoteText.trim()
                    : undefined;
                return {
                  id: obj.replyTo.id,
                  senderName: obj.replyTo.senderName,
                  preview: obj.replyTo.preview,
                  ...(quoteText ? { quoteText } : {}),
                };
              })()
            : null;
          if (text.length > 0 || replyTo !== null) {
            draftMap.set(k, { text, replyTo });
          }
        }
      }
      rebuildDraftsTextSnapshot();
    }
  } catch {
    /* fallback to in-memory drafts */
  }
}

function serializeDrafts(): Record<string, string | MobileChatDraftData> {
  const out: Record<string, string | MobileChatDraftData> = {};
  for (const [id, data] of draftMap.entries()) {
    if (data.replyTo === null && data.text.trim().length > 0) {
      out[id] = data.text;
    } else if (data.text.trim().length > 0 || data.replyTo !== null) {
      out[id] = data;
    }
  }
  return out;
}

export function flushChatDrafts(): void {
  if (draftFlushTimer) {
    clearTimeout(draftFlushTimer);
    draftFlushTimer = null;
  }
  try {
    const file = getDraftsFile();
    if (!file) return;
    if (draftMap.size === 0) {
      if (file.exists) file.delete();
      return;
    }
    file.create({ intermediates: true, overwrite: true });
    file.write(JSON.stringify(serializeDrafts()));
  } catch {
    /* non-fatal */
  }
}

function notifyDraftListeners(conversationId: string): void {
  draftListeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignore */
    }
  });
  convDraftListeners.get(conversationId)?.forEach((l) => {
    try {
      l();
    } catch {
      /* ignore */
    }
  });
}

export function getChatDraftData(conversationId: string): MobileChatDraftData {
  hydrateDraftsSync();
  return draftMap.get(conversationId) ?? EMPTY_DRAFT;
}

export function setChatDraftData(
  conversationId: string,
  data: { text: string; replyTo?: MobileDraftReplyPreview | null },
  opts?: SetChatDraftOptions,
): void {
  if (!conversationId) return;
  hydrateDraftsSync();

  const quoteText = data.replyTo?.quoteText?.trim() || undefined;
  const rawReply = data.replyTo
    ? {
        id: data.replyTo.id,
        senderName: data.replyTo.senderName,
        preview: data.replyTo.preview,
        ...(quoteText ? { quoteText } : {}),
      }
    : null;
  const cleanText = data.text.trim().length > 0 ? data.text : "";
  const skipBareSlash = Boolean(opts?.isPlushkinBot && cleanText.trim() === "/" && !rawReply);
  if (skipBareSlash) return;

  const hasContent = cleanText.length > 0 || rawReply !== null;
  const prev = draftMap.get(conversationId);
  const unchanged = hasContent
    ? prev !== undefined &&
      prev.text === cleanText &&
      (prev.replyTo?.id ?? null) === (rawReply?.id ?? null) &&
      (prev.replyTo?.senderName ?? null) === (rawReply?.senderName ?? null) &&
      (prev.replyTo?.preview ?? null) === (rawReply?.preview ?? null) &&
      (prev.replyTo?.quoteText ?? null) === (rawReply?.quoteText ?? null)
    : prev === undefined;

  if (unchanged) return;

  if (hasContent) draftMap.set(conversationId, { text: cleanText, replyTo: rawReply });
  else draftMap.delete(conversationId);

  rebuildDraftsTextSnapshot();

  if (draftFlushTimer) clearTimeout(draftFlushTimer);
  draftFlushTimer = setTimeout(() => {
    draftFlushTimer = null;
    flushChatDrafts();
  }, 250);
  (draftFlushTimer as unknown as { unref?: () => void }).unref?.();

  notifyDraftListeners(conversationId);
}

export function getChatDraft(conversationId: string): string {
  return getChatDraftData(conversationId).text;
}

export function setChatDraft(
  conversationId: string,
  value: string,
  opts?: SetChatDraftOptions,
): void {
  hydrateDraftsSync();
  const prevReply = draftMap.get(conversationId)?.replyTo ?? null;
  setChatDraftData(conversationId, { text: value, replyTo: prevReply }, opts);
}

export function getChatDraftsSnapshot(): Record<string, string> {
  hydrateDraftsSync();
  return draftsTextSnapshot;
}

export function subscribeChatDrafts(listener: () => void): () => void {
  hydrateDraftsSync();
  draftListeners.add(listener);
  return () => {
    draftListeners.delete(listener);
  };
}

export function useConversationDraft(conversationId?: string | null): MobileChatDraftData {
  return useSyncExternalStore(
    useCallback(
      (cb) => {
        if (!conversationId) return () => {};
        hydrateDraftsSync();
        let set = convDraftListeners.get(conversationId);
        if (!set) {
          set = new Set();
          convDraftListeners.set(conversationId, set);
        }
        set.add(cb);
        return () => {
          set!.delete(cb);
          if (set!.size === 0) convDraftListeners.delete(conversationId);
        };
      },
      [conversationId],
    ),
    () => (conversationId ? getChatDraftData(conversationId) : EMPTY_DRAFT),
  );
}
