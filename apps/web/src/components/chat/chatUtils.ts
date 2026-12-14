import {
  type ChatMessageDTO,
  type MessageType,
  stripMarkdownForPreview,
  type UserPresenceDTO,
} from "@lsm/shared/client";
import { isSameCalendarDay } from "../../lib/uiHelpers";

export function withAuthToken(url: string, token: string, download = false): string {
  return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}${download ? "&download=1" : ""}`;
}
export const resolveMediaSrc = (url: string, token: string): string =>
  url.startsWith("/api/") ? withAuthToken(url, token) : url;

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

export function parseMediaContent(content: string): { url: string; title?: string } {
  try {
    const p: unknown = JSON.parse(content);
    if (
      p &&
      typeof p === "object" &&
      "url" in p &&
      typeof (p as { url?: unknown }).url === "string"
    ) {
      const obj = p as { url: string; title?: unknown };
      return { url: obj.url, title: typeof obj.title === "string" ? obj.title : undefined };
    }
  } catch {
    /* fallback to plain URL */
  }
  return { url: content.trim() };
}

export function formatMessagePreview(type: MessageType, content: string): string {
  if (type === "voice") return "🎤 Голосовое сообщение";
  if (type === "sticker") {
    const { title } = parseMediaContent(content);
    return title ? `Стикер: ${title}` : "Стикер";
  }
  if (type === "gif") {
    const { title } = parseMediaContent(content);
    return title ? `GIF: ${title}` : "GIF";
  }
  if (type === "poll") {
    const clean = stripMarkdownForPreview(content);
    return clean ? `📊 ${clean}` : "📊 Опрос";
  }
  return stripMarkdownForPreview(content);
}

export const formatTimeHHMM = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const formatScheduledDateTime = (iso: string): string =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export function isSameMessageGroup(
  a: ChatMessageDTO | undefined,
  b: ChatMessageDTO | undefined,
): boolean {
  if (
    !a ||
    !b ||
    a.type === "system" ||
    a.type === "call_log" ||
    b.type === "system" ||
    b.type === "call_log"
  )
    return false;
  const aIsAi = a.senderRole === "ai_agent" || a.type === "ai_summary";
  const bIsAi = b.senderRole === "ai_agent" || b.type === "ai_summary";
  if (aIsAi !== bIsAi) return false;
  if (!(a.senderId && b.senderId ? a.senderId === b.senderId : a.senderName === b.senderName))
    return false;
  return (
    isSameCalendarDay(a.createdAt, b.createdAt) &&
    Math.abs(new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()) <= 180_000
  );
}

export function mergeMessagesChronological(
  existing: ChatMessageDTO[],
  incoming: ChatMessageDTO[],
): ChatMessageDTO[] {
  if (existing.length === 0) return incoming;
  if (incoming.length === 0) return existing;
  const byId = new Map<string, ChatMessageDTO>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return Array.from(byId.values()).sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function formatDiscussionCountLabel(count: number): string {
  if (count <= 0) return "Прокомментировать";
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod10 === 1 && mod100 !== 11) return `${count} комментарий`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${count} комментария`;
  return `${count} комментариев`;
}

export function sortPinnedMessages(list: ChatMessageDTO[]): ChatMessageDTO[] {
  return [...list].sort(
    (a, b) =>
      Math.max(
        b.pinnedAt ? Date.parse(b.pinnedAt) : 0,
        b.personalPinnedAt ? Date.parse(b.personalPinnedAt) : 0,
      ) -
      Math.max(
        a.pinnedAt ? Date.parse(a.pinnedAt) : 0,
        a.personalPinnedAt ? Date.parse(a.personalPinnedAt) : 0,
      ),
  );
}

export function formatTypingUsers(names: string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} печатает...`;
  if (names.length === 2) return `${names[0]}, ${names[1]} печатают...`;
  return `${names[0]} и ещё ${names.length - 1} печатают...`;
}

export function formatPresenceSubtitle(
  p: UserPresenceDTO | null | undefined,
  fallback?: string,
): string {
  if (!p) return fallback ?? "";
  if (p.status === "in_call") return "В звонке";
  if (p.status === "online") return "В сети";
  if (p.lastSeenAt) {
    const dt = new Date(p.lastSeenAt);
    if (!Number.isNaN(dt.getTime()))
      return `Был(а) в ${dt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
  }
  return fallback ?? "Не в сети";
}
