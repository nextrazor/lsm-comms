import { stripMarkdownForPreview } from "./text-formatting.js";
import type { ConversationSummaryDTO } from "./types.js";

export type ComposerAutocompleteTrigger =
  | { kind: "mention"; query: string; startIndex: number; endIndex: number }
  | { kind: "slash"; query: string; startIndex: number; endIndex: number }
  | null;

export function formatConversationLastMessagePreview(
  conv: Pick<ConversationSummaryDTO, "type" | "title" | "peerUser" | "lastMessage">,
  currentUserId?: string | null,
  currentUserName?: string | null,
): string {
  const last = conv.lastMessage;
  if (!last) return "Нет сообщений";
  const clean = () => stripMarkdownForPreview(last.content);

  const isOwnMsg = Boolean(currentUserName && last.senderName === currentUserName);
  const isPeerDm =
    conv.type === "dm" &&
    !isOwnMsg &&
    (last.senderName === conv.title ||
      Boolean(
        conv.peerUser &&
          (last.senderName === conv.peerUser.displayName ||
            (currentUserId && conv.peerUser.id !== currentUserId && last.senderName !== "Вы")),
      ));

  const prefix =
    last.type === "system" || last.type === "call_log"
      ? ""
      : isPeerDm
        ? ""
        : isOwnMsg || conv.type === "dm"
          ? "Вы: "
          : `${last.senderName}: `;

  switch (last.type) {
    case "sticker":
      return `${prefix}Стикер`;
    case "gif":
      return `${prefix}GIF`;
    case "voice":
      return `${prefix}Голосовое сообщение`;
    case "poll": {
      const q = clean();
      return `${prefix}${q ? `📊 ${q}` : "📊 Опрос"}`;
    }
    case "media":
      return `${prefix}${clean() || "Медиа"}`;
    case "file":
      return `${prefix}${clean() || "Файл"}`;
    case "call_log":
    case "system":
      return clean() || "Системное сообщение";
    default:
      return `${prefix}${clean()}`;
  }
}

const WEEKDAYS_RU = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"] as const;

export function formatSmartConversationTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return "Вчера";
  }
  const startOfNowDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMsgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfNowDay - startOfMsgDay) / 86_400_000);
  if (diffDays > 0 && diffDays < 7) {
    return WEEKDAYS_RU[d.getDay()] ?? "";
  }
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  if (d.getFullYear() === now.getFullYear()) return `${dd}.${mm}`;
  return `${dd}.${mm}.${String(d.getFullYear()).slice(-2)}`;
}

export function formatRelativeTimeRu(iso: string, now = new Date()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffMs = Math.max(0, now.getTime() - ts);
  if (diffMs < 60_000) return "только что";
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)} мин`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)} ч`;
  const d = new Date(ts);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return "вчера";
  }
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function detectMentionOrSlashTrigger(
  text: string,
  cursorPos: number,
  isPlushkinDm: boolean,
): ComposerAutocompleteTrigger {
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  const before = text.slice(0, safeCursor);

  if (isPlushkinDm) {
    const dmSlash = /^\/([^\s]*)$/.exec(before.trimStart());
    if (dmSlash && !/\s/.test(before.trimStart())) {
      const startIndex = before.indexOf("/");
      return {
        kind: "slash",
        query: dmSlash[1] ?? "",
        startIndex,
        endIndex: safeCursor,
      };
    }
  }

  const plushkinSlash = /(?:^|\s)(@Плюшкин\s+\/([^\s]*))$/i.exec(before);
  if (plushkinSlash?.[1]) {
    const slashIdx = before.lastIndexOf("/");
    return {
      kind: "slash",
      query: plushkinSlash[2] ?? "",
      startIndex: slashIdx,
      endIndex: safeCursor,
    };
  }

  const mentionMatch = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (mentionMatch) {
    const atIndex = before.lastIndexOf("@");
    return {
      kind: "mention",
      query: mentionMatch[1] ?? "",
      startIndex: atIndex,
      endIndex: safeCursor,
    };
  }

  return null;
}
