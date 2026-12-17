import {
  type ChatMessageDTO,
  type ConversationSummaryDTO,
  type ConversationType,
  parseMediaContent,
} from "@lsm/shared";
import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  conversationMembers,
  conversations,
  conversationTopicPreferences,
  conversationTopics,
} from "../db/schema.js";
import { fireAndForget } from "../lib/async-helpers.js";
import { hasFocusedSocketViewingConversation } from "../realtime/client-focus.js";
import { getSocketServer } from "../realtime/socket.js";
import { activeMuteDate } from "./conversation-access.js";
import { sendNewMessagePush } from "./web-push.js";

function inferImageMimeType(url: string, fallback: string): string {
  const clean = url.split(/[?#]/, 1)[0]?.toLowerCase() ?? "";
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".gif")) return "image/gif";
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "image/jpeg";
  if (clean.endsWith(".png")) return "image/png";
  return fallback;
}

export function extractNotificationMedia(
  msg: Pick<ChatMessageDTO, "type" | "content" | "attachments">,
): { mediaUrl: string; mediaMimeType: string } | null {
  if (msg.type === "sticker" || msg.type === "gif") {
    const { url } = parseMediaContent(msg.content ?? "");
    const trimmed = url.trim();
    if (!trimmed) return null;
    const fallback = msg.type === "gif" ? "image/gif" : "image/png";
    return { mediaUrl: trimmed, mediaMimeType: inferImageMimeType(trimmed, fallback) };
  }
  if (msg.type === "media" && msg.attachments?.length) {
    const img = msg.attachments.find(
      (a) => a.kind === "image" || a.mimeType.toLowerCase().startsWith("image/"),
    );
    if (img?.url) {
      return {
        mediaUrl: img.url,
        mediaMimeType: img.mimeType || inferImageMimeType(img.url, "image/jpeg"),
      };
    }
  }
  return null;
}

function formatMsgPreview(msg: ChatMessageDTO): string {
  if (msg.type === "sticker") return "Стикер";
  if (msg.type === "gif") return "GIF";
  if (msg.type === "voice") return "Голосовое сообщение";
  if (msg.type === "poll")
    return (
      msg.poll?.question
        ? `Опрос: ${msg.poll.question}`
        : msg.content?.trim()
          ? `Опрос: ${msg.content.trim()}`
          : "Опрос"
    ).slice(0, 140);
  if (msg.type === "media" || msg.type === "file")
    return msg.content?.trim() ? msg.content.slice(0, 120) : "Файл";
  return (msg.content || "").slice(0, 140);
}

export const defaultRoomTitle = (t: ConversationType) =>
  t === "channel" ? "Канал" : t === "group" ? "Группа" : "Встреча";

type ConvUpdatedHint = {
  conversationId: string;
  reason?: "message" | "read" | "pin" | "members" | "created" | "updated";
  lastMessage?: ConversationSummaryDTO["lastMessage"];
  senderId?: string | null;
  unreadCount?: number;
  isPinned?: boolean;
  pinOrder?: number | null;
};
export const emitConvUpdated = (
  io: NonNullable<ReturnType<typeof getSocketServer>>,
  uid: string,
  p: ConvUpdatedHint,
) => io.to(`user:${uid}`).emit("conversation:updated", p);
const emitMembersEvt = (
  io: NonNullable<ReturnType<typeof getSocketServer>>,
  room: string,
  p: {
    conversationId: string;
    action?: "added" | "removed" | "role_changed" | "joined" | "mute_changed";
    userIds?: string[];
  },
) =>
  (io.to(room) as unknown as { emit: (e: string, d: typeof p) => void }).emit(
    "conversation:members_updated",
    p,
  );

/** True when either the conversation or the message's topic is actively muted for this member. */
export function isMemberNotificationMuted(
  conversationMutedUntil: Date | null | undefined,
  topicMutedUntil: Date | null | undefined,
  nowMs = Date.now(),
): boolean {
  return Boolean(
    activeMuteDate(conversationMutedUntil, nowMs) || activeMuteDate(topicMutedUntil, nowMs),
  );
}

export async function markSenderReadAndNotifyNewMessage(
  conversationId: string,
  message: ChatMessageDTO,
): Promise<void> {
  if (message.senderId) {
    await db
      .update(conversationMembers)
      .set({ lastReadAt: new Date(message.createdAt), markedUnread: false })
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, message.senderId),
        ),
      );
  }
  const io = getSocketServer();
  const [conv] = await db
    .select({
      id: conversations.id,
      type: conversations.type,
      title: conversations.title,
      topicsEnabled: conversations.topicsEnabled,
    })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  if (!conv) return;
  const memberRows = await db
    .select({ userId: conversationMembers.userId, mutedUntil: conversationMembers.mutedUntil })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  let effectiveTopicId: string | null = null;
  if (conv.type === "group" && conv.topicsEnabled) {
    if (message.topicId) {
      effectiveTopicId = message.topicId;
    } else {
      const [general] = await db
        .select({ id: conversationTopics.id })
        .from(conversationTopics)
        .where(
          and(
            eq(conversationTopics.conversationId, conversationId),
            eq(conversationTopics.isGeneral, true),
          ),
        )
        .limit(1);
      effectiveTopicId = general?.id ?? null;
    }
  }
  const topicMuteByUserId = new Map<string, Date | null>();
  if (effectiveTopicId) {
    const prefRows = await db
      .select({
        userId: conversationTopicPreferences.userId,
        mutedUntil: conversationTopicPreferences.mutedUntil,
      })
      .from(conversationTopicPreferences)
      .where(eq(conversationTopicPreferences.topicId, effectiveTopicId));
    for (const pref of prefRows) topicMuteByUserId.set(pref.userId, pref.mutedUntil);
  }
  const preview = formatMsgPreview(message);
  const media = extractNotificationMedia(message);
  const conversationTitle =
    conv.type === "dm" ? message.senderName : conv.title || defaultRoomTitle(conv.type);
  const lastMessage: ConversationSummaryDTO["lastMessage"] = {
    id: message.id,
    senderName: message.senderName,
    content: message.content,
    type: message.type,
    createdAt: message.createdAt,
  };
  const nowMs = Date.now();
  const pushRecipients: string[] = [];
  for (const row of memberRows) {
    if (io)
      emitConvUpdated(io, row.userId, {
        conversationId,
        reason: "message",
        lastMessage,
        senderId: message.senderId,
      });
    if (
      conv.type !== "meeting" &&
      row.userId !== message.senderId &&
      !isMemberNotificationMuted(row.mutedUntil, topicMuteByUserId.get(row.userId), nowMs)
    ) {
      const viewedElsewhere = hasFocusedSocketViewingConversation(row.userId, conversationId);
      if (!viewedElsewhere) pushRecipients.push(row.userId);
      io?.to(`user:${row.userId}`).emit("conversation:message_notify", {
        conversationId,
        ...(effectiveTopicId ? { topicId: effectiveTopicId } : {}),
        conversationTitle,
        conversationType: conv.type,
        messageId: message.id,
        messageType: message.type,
        senderId: message.senderId,
        senderName: message.senderName,
        senderAvatarUrl: message.senderAvatarUrl ?? null,
        preview,
        mediaUrl: media?.mediaUrl ?? null,
        mediaMimeType: media?.mediaMimeType ?? null,
        createdAt: message.createdAt,
        ...(viewedElsewhere ? { viewedElsewhere: true } : {}),
      });
    }
  }
  if (pushRecipients.length > 0)
    fireAndForget(
      sendNewMessagePush({
        recipientUserIds: pushRecipients,
        conversationId,
        conversationTitle,
        conversationType: conv.type,
        messageId: message.id,
        senderId: message.senderId,
        senderName: message.senderName,
        senderAvatarUrl: message.senderAvatarUrl ?? null,
        messageType: message.type,
        content: preview,
        mediaUrl: media?.mediaUrl ?? null,
        mediaMimeType: media?.mediaMimeType ?? null,
      }),
      undefined,
      "sendNewMessagePush",
      { conversationId },
    );
}

export async function notifyConversationMembers(
  conversationId: string,
  options?: {
    membersUpdated?: boolean;
    action?: "added" | "removed" | "role_changed" | "joined" | "mute_changed";
    userIds?: string[];
    extraUserIds?: string[];
  },
): Promise<void> {
  const io = getSocketServer();
  if (!io) return;
  const rows = await db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const targets = new Set([...rows.map((r) => r.userId), ...(options?.extraUserIds ?? [])]);
  const upd: ConvUpdatedHint = {
    conversationId,
    ...(options?.membersUpdated ? { reason: "members" } : {}),
  };
  const mem = options?.membersUpdated
    ? {
        conversationId,
        ...(options.action ? { action: options.action } : {}),
        ...(options.userIds ? { userIds: options.userIds } : {}),
      }
    : null;
  for (const uid of targets) {
    emitConvUpdated(io, uid, upd);
    if (mem) emitMembersEvt(io, `user:${uid}`, mem);
  }
  if (mem) emitMembersEvt(io, `conversation:${conversationId}`, mem);
}
