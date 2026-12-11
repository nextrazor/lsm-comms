import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
  markNotificationsReadSchema,
  type NotificationsListResponseDTO,
  type UserNotificationItem,
  type UserNotificationType,
} from "@lsm/shared";
import { db } from "../db/index.js";
import { userNotifications } from "../db/schema.js";
import { getSocketServer, type AppSocketServer } from "../realtime/socket.js";
import { requireUser } from "./auth.js";

function toUserNotificationItem(row: typeof userNotifications.$inferSelect): UserNotificationItem {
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
    readAt: row.readAt instanceof Date ? row.readAt.toISOString() : row.readAt ? String(row.readAt) : null,
    createdAt:
      row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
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
      .values({
        userId: input.userId,
        type: input.type,
        title,
        body,
        payload,
      })
      .returning();

    if (!row) return null;

    const item = toUserNotificationItem(row);
    const targetIo = io === undefined ? getSocketServer() : io;
    targetIo?.to(`user:${input.userId}`).emit("user:notification", item);
    return item;
  } catch {
    return null;
  }
}

async function countUnreadNotifications(userId: string): Promise<number> {
  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(userNotifications)
    .where(and(eq(userNotifications.userId, userId), isNull(userNotifications.readAt)));
  return Number(countRow?.count ?? 0);
}

export async function registerNotificationRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/notifications", async (request, reply) => {
    const auth = await requireUser(request, reply);
    if (!auth) return;

    const [rows, unreadCount] = await Promise.all([
      db
        .select()
        .from(userNotifications)
        .where(eq(userNotifications.userId, auth.sub))
        .orderBy(desc(userNotifications.createdAt))
        .limit(50),
      countUnreadNotifications(auth.sub),
    ]);

    const response: NotificationsListResponseDTO = {
      items: rows.map(toUserNotificationItem),
      unreadCount,
    };
    return reply.send(response);
  });

  app.post("/api/v1/notifications/read", async (request, reply) => {
    const auth = await requireUser(request, reply);
    if (!auth) return;

    const parsed = markNotificationsReadSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: "Validation error", details: parsed.error.flatten() });
    }

    const now = new Date();
    if (parsed.data.all) {
      await db
        .update(userNotifications)
        .set({ readAt: now })
        .where(and(eq(userNotifications.userId, auth.sub), isNull(userNotifications.readAt)));
    } else if (parsed.data.ids && parsed.data.ids.length > 0) {
      await db
        .update(userNotifications)
        .set({ readAt: now })
        .where(
          and(
            eq(userNotifications.userId, auth.sub),
            inArray(userNotifications.id, parsed.data.ids),
            isNull(userNotifications.readAt),
          ),
        );
    }

    const unreadCount = await countUnreadNotifications(auth.sub);
    return reply.send({ ok: true, unreadCount });
  });
}

export const notificationRoutes = registerNotificationRoutes;
