import type {
  ChatMessageDTO,
  MessageType,
  UserNotificationItem,
  UserNotificationType,
} from "@lsm/shared";
import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  conversationMembers,
  conversations,
  conversationTopics,
  messages,
  userNotifications,
} from "../db/schema.js";
import { toIso, toIsoOrNull, toSimpleMessageDto } from "../lib/serializers.js";
import { type AppSocketServer, getSocketServer } from "../realtime/socket.js";
import { touchTopicLastMessage } from "./chat-topics.js";

/**
 * Persists a system or call_log message in a conversation and broadcasts `message:new` via Socket.IO.
 */
export async function postSystemMessage(
  conversationId: string,
  content: string,
  options?: {
    senderName?: string;
    senderRole?: typeof messages.$inferInsert.senderRole;
    type?: Extract<MessageType, "system" | "call_log">;
    topicId?: string | null;
    emitSocket?: boolean;
    notifyMembers?: boolean;
  },
): Promise<ChatMessageDTO> {
  const inserted = await db.transaction(async (tx) => {
    let topicId: string | null = options?.topicId ?? null;
    const [conv] = await tx
      .select({ topicsEnabled: conversations.topicsEnabled })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    if (!conv?.topicsEnabled) {
      topicId = null;
    } else if (!topicId) {
      const [general] = await tx
        .select({ id: conversationTopics.id })
        .from(conversationTopics)
        .where(
          and(
            eq(conversationTopics.conversationId, conversationId),
            eq(conversationTopics.isGeneral, true),
          ),
        )
        .limit(1);
      topicId = general?.id ?? null;
    }
    const [row] = await tx
      .insert(messages)
      .values({
        conversationId,
        senderId: null,
        senderName: options?.senderName ?? "LSM.Comms",
        senderRole: options?.senderRole ?? "admin",
        type: options?.type ?? "system",
        content,
        topicId,
      })
      .returning();
    if (topicId) await touchTopicLastMessage(topicId, row!.createdAt, row!.id, tx);
    return row!;
  });

  const dto = toSimpleMessageDto(inserted);
  if (options?.emitSocket !== false) {
    const io = getSocketServer();
    io?.to(`conversation:${conversationId}`).emit("message:new", dto);
    if (io && options?.notifyMembers) {
      const members = await db
        .select({ userId: conversationMembers.userId })
        .from(conversationMembers)
        .where(eq(conversationMembers.conversationId, conversationId));
      for (const m of members) {
        io.to(`user:${m.userId}`).emit("conversation:updated", { conversationId });
      }
    }
  }
  return dto;
}

export function toUserNotificationItem(
  row: typeof userNotifications.$inferSelect,
): UserNotificationItem {
  return {
    id: row.id,
    userId: row.userId,
    type: row.type as UserNotificationType,
    title: row.title,
    body: row.body,
    payload:
      row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
        ? (row.payload as Record<string, unknown>)
        : {},
    readAt: toIsoOrNull(row.readAt),
    createdAt: toIso(row.createdAt),
  };
}

/**
 * Persists user notifications in PostgreSQL in a single batch and emits `user:notification` per recipient.
 */
export async function createAndEmitUserNotificationsBatch(
  io: AppSocketServer | null | undefined,
  inputs: Array<{
    userId: string;
    type: UserNotificationType;
    title: string;
    body: string;
    payload?: Record<string, unknown>;
  }>,
): Promise<UserNotificationItem[]> {
  const clean = inputs.filter((i) => Boolean(i.userId));
  if (clean.length === 0) return [];
  try {
    const rows = await db
      .insert(userNotifications)
      .values(
        clean.map((input) => ({
          userId: input.userId,
          type: input.type,
          title: input.title.trim().slice(0, 200) || "Уведомление",
          body: input.body.trim().slice(0, 1000),
          payload: input.payload ?? {},
        })),
      )
      .returning();
    return rows.map((row) => {
      const item = toUserNotificationItem(row);
      io?.to(`user:${item.userId}`).emit("user:notification", item);
      return item;
    });
  } catch {
    return [];
  }
}

/**
 * Persists a user notification in PostgreSQL and emits `user:notification` to the recipient's room.
 * Best-effort: returns null on transient storage errors so primary flows are not interrupted.
 */
export async function createAndEmitUserNotification(
  io: AppSocketServer | null | undefined,
  input: {
    userId: string;
    type: UserNotificationType;
    title: string;
    body: string;
    payload?: Record<string, unknown>;
  },
): Promise<UserNotificationItem | null> {
  const [item] = await createAndEmitUserNotificationsBatch(io, [input]);
  return item ?? null;
}
