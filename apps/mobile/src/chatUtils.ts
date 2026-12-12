import {
  formatLastSeenLabel,
  formatMessagePreview,
  parseMediaContent,
  formatFileSize as sharedFileSize,
} from "@lsm/shared/client";
import { File, Paths } from "expo-file-system";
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
const draftMap = new Map<string, string>();
const draftListeners = new Set<() => void>();
let draftsHydrated = false;
let draftFlushTimer: ReturnType<typeof setTimeout> | null = null;
const getDraftsFile = () => {
  try {
    return new File(Paths.document, "lsm_comms_chat_drafts_v1.json");
  } catch {
    return null;
  }
};
function hydrateDraftsSync(): void {
  if (draftsHydrated) return;
  draftsHydrated = true;
  try {
    const file = getDraftsFile();
    if (!file?.exists) return;
    const parsed: unknown = JSON.parse(file.textSync() || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed))
        if (typeof v === "string" && v.length > 0) draftMap.set(k, v);
    }
  } catch {
    /* fallback to in-memory drafts */
  }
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
    file.write(JSON.stringify(Object.fromEntries(draftMap.entries())));
  } catch {
    /* non-fatal */
  }
}
export function getChatDraft(conversationId: string): string {
  hydrateDraftsSync();
  return draftMap.get(conversationId) ?? "";
}
export function setChatDraft(conversationId: string, value: string): void {
  hydrateDraftsSync();
  const prev = draftMap.get(conversationId) ?? "";
  if (value ? prev === value : !draftMap.has(conversationId)) return;
  if (value) draftMap.set(conversationId, value);
  else draftMap.delete(conversationId);
  if (draftFlushTimer) clearTimeout(draftFlushTimer);
  draftFlushTimer = setTimeout(() => {
    draftFlushTimer = null;
    flushChatDrafts();
  }, 250);
  draftListeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignore */
    }
  });
}
export function getChatDraftsSnapshot(): Record<string, string> {
  hydrateDraftsSync();
  return Object.fromEntries(draftMap.entries());
}
export function subscribeChatDrafts(listener: () => void): () => void {
  hydrateDraftsSync();
  draftListeners.add(listener);
  return () => {
    draftListeners.delete(listener);
  };
}
