import { stripMarkdownForPreview } from "./text-formatting.js";
import type { MessageType, PresenceStatus } from "./types.js";

export interface ParsedMediaContent {
  url: string;
  title?: string;
}

export function parseMediaContent(content: string): ParsedMediaContent {
  const trimmed = content.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { url?: unknown; title?: unknown };
      if (typeof parsed?.url === "string") {
        return typeof parsed.title === "string" && parsed.title.length > 0
          ? { url: parsed.url, title: parsed.title }
          : { url: parsed.url };
      }
    } catch {
      // Fallback to raw URL string
    }
  }
  return { url: trimmed };
}

export function formatFileSize(bytes: number, locale: "en" | "ru" = "en"): string {
  const units = locale === "ru" ? ["Б", "КБ", "МБ", "ГБ"] : ["B", "KB", "MB", "GB"];
  if (!Number.isFinite(bytes) || bytes < 0) return `0 ${units[0]}`;
  if (bytes < 1024) return `${Math.round(bytes)} ${units[0]}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${units[1]}`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} ${units[2]}`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} ${units[3]}`;
}

export function formatMessagePreview(
  type: MessageType,
  content: string,
  options?: { deletedAt?: string | null; compact?: boolean },
): string {
  if (options?.deletedAt) return "Сообщение удалено";
  const compact = options?.compact ?? false;
  switch (type) {
    case "voice":
      return compact ? "Голосовое сообщение" : "🎤 Голосовое сообщение";
    case "sticker": {
      const { title } = parseMediaContent(content ?? "");
      return title ? `Стикер: ${title}` : "Стикер";
    }
    case "gif": {
      const { title } = parseMediaContent(content ?? "");
      return title ? `GIF: ${title}` : "GIF";
    }
    case "poll": {
      const clean = stripMarkdownForPreview(content ?? "");
      if (compact) return clean ? `Опрос: ${clean}` : "Опрос";
      return clean ? `📊 ${clean}` : "📊 Опрос";
    }
    case "media":
    case "file": {
      const clean = stripMarkdownForPreview(content ?? "");
      return compact ? clean || "Файл" : clean;
    }
    default:
      return stripMarkdownForPreview(content ?? "");
  }
}

export function formatLastSeenLabel(
  status: PresenceStatus | undefined,
  lastSeenAt: string | null | undefined,
  now = new Date(),
): string | null {
  if (status === "online") return "В сети";
  if (status === "in_call") return "На звонке";
  if (!lastSeenAt) return null;
  const seenMs = Date.parse(lastSeenAt);
  if (!Number.isFinite(seenMs)) return null;
  const diffMs = Math.max(0, now.getTime() - seenMs);
  if (diffMs < 60_000) return "Был(а) только что";
  if (diffMs < 3_600_000) return `Был(а) ${Math.floor(diffMs / 60_000)} мин. назад`;
  if (diffMs < 86_400_000) return `Был(а) ${Math.floor(diffMs / 3_600_000)} ч. назад`;
  if (diffMs < 7 * 86_400_000) return `Был(а) ${Math.floor(diffMs / 86_400_000)} дн. назад`;
  const d = new Date(seenMs);
  return `Был(а) ${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}

export const LIVEKIT_DISCONNECT_REASON = {
  UNKNOWN_REASON: 0,
  CLIENT_INITIATED: 1,
  DUPLICATE_IDENTITY: 2,
  SERVER_SHUTDOWN: 3,
  PARTICIPANT_REMOVED: 4,
  ROOM_DELETED: 5,
  STATE_MISMATCH: 6,
  JOIN_FAILURE: 7,
  MIGRATION: 8,
  SIGNAL_CLOSE: 9,
  ROOM_CLOSED: 10,
  CONNECTION_TIMEOUT: 14,
  MEDIA_FAILURE: 15,
} as const;

export interface DisconnectClassification {
  fatal: boolean;
  duplicateIdentity: boolean;
  userInitiated: boolean;
  message: string | null;
}

export function classifyDisconnectReason(
  reason: number | undefined,
  wasIntentionalLeave: boolean,
  options?: { clientInitiatedIsFatal?: boolean; duplicateMessage?: string },
): DisconnectClassification {
  if (wasIntentionalLeave) {
    return { fatal: false, duplicateIdentity: false, userInitiated: true, message: null };
  }
  if (reason === LIVEKIT_DISCONNECT_REASON.DUPLICATE_IDENTITY) {
    return {
      fatal: true,
      duplicateIdentity: true,
      userInitiated: false,
      message: options?.duplicateMessage ?? "Подключена другая сессия с тем же аккаунтом.",
    };
  }
  if (reason === LIVEKIT_DISCONNECT_REASON.PARTICIPANT_REMOVED) {
    return {
      fatal: true,
      duplicateIdentity: false,
      userInitiated: false,
      message: "Вас удалили из встречи.",
    };
  }
  if (
    reason === LIVEKIT_DISCONNECT_REASON.ROOM_DELETED ||
    reason === LIVEKIT_DISCONNECT_REASON.ROOM_CLOSED
  ) {
    return {
      fatal: true,
      duplicateIdentity: false,
      userInitiated: false,
      message: "Встреча завершена.",
    };
  }
  if (reason === LIVEKIT_DISCONNECT_REASON.CLIENT_INITIATED) {
    return {
      fatal: Boolean(options?.clientInitiatedIsFatal),
      duplicateIdentity: false,
      userInitiated: true,
      message: null,
    };
  }
  if (
    reason === LIVEKIT_DISCONNECT_REASON.JOIN_FAILURE ||
    reason === LIVEKIT_DISCONNECT_REASON.MEDIA_FAILURE ||
    reason === LIVEKIT_DISCONNECT_REASON.CONNECTION_TIMEOUT
  ) {
    return {
      fatal: false,
      duplicateIdentity: false,
      userInitiated: false,
      message: "Соединение потеряно. Пробуем переподключиться...",
    };
  }
  return {
    fatal: false,
    duplicateIdentity: false,
    userInitiated: false,
    message: null,
  };
}
