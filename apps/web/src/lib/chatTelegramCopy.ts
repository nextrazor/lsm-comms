import { type ConversationTopicDTO, isSystemMessagePreview } from "@lsm/shared/client";
import { formatMessagePreview } from "../components/chat/chatUtils";

/** Topic last-message preview: system/call-log lines drop the "LSM.Comms:" sender prefix. */
export function formatTopicPreview(last: ConversationTopicDTO["lastMessage"]): string {
  if (!last) return "Сообщений пока нет";
  const body = formatMessagePreview(last.type, last.content);
  return isSystemMessagePreview(last.senderRole, last.type) ? body : `${last.senderName}: ${body}`;
}

/** Privacy polarity matches Mobile: switch ON = privacy mode = bot does NOT receive all messages. */
export function botPrivacyHint(privacyOn: boolean): string {
  return privacyOn ? "Видит только /команды и @упоминания" : "Получает все сообщения чата";
}
