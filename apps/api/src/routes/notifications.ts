import { markNotificationsReadSchema, type NotificationsListResponseDTO } from "@lsm/shared";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { userNotifications } from "../db/schema.js";
import { parseBody, requireUser } from "../lib/http.js";
import { toUserNotificationItem } from "../services/system-message.js";

async function countUnreadNotifications(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(userNotifications)
    .where(and(eq(userNotifications.userId, userId), isNull(userNotifications.readAt)));
  return Number(row?.count ?? 0);
}

export async function registerNotificationRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/notifications", async (request) => {
    const auth = await requireUser(request);
    const [rows, unreadCount] = await Promise.all([
      db
        .select()
        .from(userNotifications)
        .where(eq(userNotifications.userId, auth.sub))
        .orderBy(desc(userNotifications.createdAt))
        .limit(50),
      countUnreadNotifications(auth.sub),
    ]);
    const res: NotificationsListResponseDTO = {
      items: rows.map(toUserNotificationItem),
      unreadCount,
    };
    return res;
  });

  app.post("/api/v1/notifications/read", async (request) => {
    const auth = await requireUser(request);
    const data = parseBody(markNotificationsReadSchema, request.body ?? {});
    const now = new Date();
    if (data.all) {
      await db
        .update(userNotifications)
        .set({ readAt: now })
        .where(and(eq(userNotifications.userId, auth.sub), isNull(userNotifications.readAt)));
    } else if (data.ids?.length) {
      await db
        .update(userNotifications)
        .set({ readAt: now })
        .where(
          and(
            eq(userNotifications.userId, auth.sub),
            inArray(userNotifications.id, data.ids),
            isNull(userNotifications.readAt),
          ),
        );
    }
    return { ok: true, unreadCount: await countUnreadNotifications(auth.sub) };
  });
}
