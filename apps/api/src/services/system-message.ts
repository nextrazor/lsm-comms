import type {
  ChatMessageDTO,
  MessageType,
  UserNotificationItem,
  UserNotificationType,
} from "@lsm/shared";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { conversationMembers, messages, userNotifications } from "../db/schema.js";
import { toIso, toIsoOrNull, toSimpleMessageDto } from "../lib/serializers.js";
import { getSocketServer, type AppSocketServer } from "../realtime/socket.js";

/**
 * Persists a system or call_log message in a conversation and broadcasts `message:new` via Socket.IO.
 */
export async function postSystemMessage(
  conversationId: string,
  content: string,
  options?: {
    senderName?: string;
    type?: Extract<MessageType, "system" | "call_log">;
    emitSocket?: boolean;
    notifyMembers?: boolean;
  },
): Promise<ChatMessageDTO> {
  const [inserted] = await db
    .insert(messages)
    .values({
      conversationId,
      senderId: null,
      senderName: options?.senderName ?? "LSM.Comms",
      senderRole: "admin",
      type: options?.type ?? "system",
      content,
    })
    .returning();

  const dto = toSimpleMessageDto(inserted!);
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
  if (!input.userId) return null;

  try {
    const title = input.title.trim().slice(0, 200) || "Уведомление";
    const body = input.body.trim().slice(0, 1000);
    const payload = input.payload ?? {};

    const [row] = await db
      .insert(userNotifications)
      .values({ userId: input.userId, type: input.type, title, body, payload })
      .returning();

    if (!row) return null;

    const item = toUserNotificationItem(row);
    io?.to(`user:${input.userId}`).emit("user:notification", item);
    return item;
  } catch {
    return null;
  }
}
