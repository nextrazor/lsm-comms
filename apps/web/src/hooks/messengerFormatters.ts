import {
  type ConversationSummaryDTO,
  type MessageType,
  stripMarkdownForPreview,
} from "@lsm/shared/client";

export interface MessageNotificationToast {
  id: string;
  conversationId: string;
  conversationTitle: string;
  senderName: string;
  senderAvatarUrl?: string | null;
  messageType?: MessageType;
  mediaUrl?: string | null;
  mediaMimeType?: string | null;
  preview: string;
  createdAt: string;
}

export function isConversationMuted(conv: ConversationSummaryDTO | undefined | null): boolean {
  if (!conv?.mutedUntil) return false;
  const ts = Date.parse(conv.mutedUntil);
  return Number.isFinite(ts) && ts > Date.now();
}

export function formatLastMessageSnippet(
  conv: ConversationSummaryDTO,
  currentUserName?: string | null,
): string {
  const last = conv.lastMessage;
  if (!last) return "Нет сообщений";
  const clean = () => stripMarkdownForPreview(last.content);
  const isOwnMsg = Boolean(currentUserName) && last.senderName === currentUserName;
  const isPeerDm =
    conv.type === "dm" &&
    !isOwnMsg &&
    (last.senderName === conv.title ||
      Boolean(conv.peerUser?.displayName && last.senderName === conv.peerUser.displayName));
  const prefix = isPeerDm ? "" : isOwnMsg || conv.type === "dm" ? "Вы: " : `${last.senderName}: `;
  switch (last.type) {
    case "sticker":
      return `${prefix}Стикер`;
    case "gif":
      return `${prefix}GIF`;
    case "voice":
      return `${prefix}Голосовое сообщение`;
    case "poll":
      return `${prefix}${clean() ? `📊 ${clean()}` : "📊 Опрос"}`;
    case "media":
    case "file":
      return `${prefix}${clean() || "Файл"}`;
    case "call_log":
    case "system":
      return clean();
    default:
      return `${prefix}${clean()}`;
  }
}
