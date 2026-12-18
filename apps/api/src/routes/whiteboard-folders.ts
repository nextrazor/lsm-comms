import {
  createWhiteboardFolderSchema,
  moveWhiteboardToFolderSchema,
  updateWhiteboardFolderSchema,
  WHITEBOARD_MAX_FOLDERS_PER_USER,
} from "@lsm/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { whiteboardFolderItems, whiteboardFolders, whiteboards } from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireAnyAuth, requireEmployee } from "../lib/http.js";
import { resolveWhiteboardAccess } from "../services/whiteboard-access.js";
import { listWhiteboardFoldersForUser } from "../services/whiteboard-queries.js";
import { countTrashedWhiteboardsForUser } from "../services/whiteboard-trash.js";

export async function registerWhiteboardFolderRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/whiteboard-folders", async (request) => {
    const auth = await requireAnyAuth(request);
    if (auth.kind !== "user") {
      throw new HttpError(403, "Папки досок доступны авторизованным пользователям");
    }
    const [folders, trashCount] = await Promise.all([
      listWhiteboardFoldersForUser(auth.sub),
      countTrashedWhiteboardsForUser(auth),
    ]);
    return { folders, trashCount };
  });

  app.post("/api/v1/whiteboard-folders", async (request, reply) => {
    const auth = await requireEmployee(request);
    const data = parseBody(createWhiteboardFolderSchema, request.body);
    const existing = await db
      .select({ id: whiteboardFolders.id, sortOrder: whiteboardFolders.sortOrder })
      .from(whiteboardFolders)
      .where(eq(whiteboardFolders.userId, auth.sub));
    if (existing.length >= WHITEBOARD_MAX_FOLDERS_PER_USER) {
      throw new HttpError(400, `Максимум ${WHITEBOARD_MAX_FOLDERS_PER_USER} папок на пользователя`);
    }
    const nextOrder = existing.length > 0 ? Math.max(...existing.map((f) => f.sortOrder)) + 1 : 0;
    const [created] = await db
      .insert(whiteboardFolders)
      .values({
        userId: auth.sub,
        name: data.name,
        color: data.color ?? "sky",
        sortOrder: nextOrder,
      })
      .returning();
    if (!created) throw new HttpError(500, "Не удалось создать папку");
    const folders = await listWhiteboardFoldersForUser(auth.sub);
    const folder = folders.find((f) => f.id === created.id)!;
    return reply.code(201).send({ folder, folders });
  });

  app.patch<{ Params: { id: string } }>("/api/v1/whiteboard-folders/:id", async (request) => {
    const auth = await requireEmployee(request);
    const folderId = assertUuid(request.params.id, 404, "Папка не найдена");
    const data = parseBody(updateWhiteboardFolderSchema, request.body);
    const [existing] = await db
      .select()
      .from(whiteboardFolders)
      .where(and(eq(whiteboardFolders.id, folderId), eq(whiteboardFolders.userId, auth.sub)))
      .limit(1);
    if (!existing) throw new HttpError(404, "Папка не найдена");

    await db
      .update(whiteboardFolders)
      .set({
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.color !== undefined ? { color: data.color } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
        updatedAt: new Date(),
      })
      .where(eq(whiteboardFolders.id, existing.id));

    const folders = await listWhiteboardFoldersForUser(auth.sub);
    return { folder: folders.find((f) => f.id === existing.id) ?? null, folders };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/whiteboard-folders/:id", async (request) => {
    const auth = await requireEmployee(request);
    const folderId = assertUuid(request.params.id, 404, "Папка не найдена");
    const deleted = await db
      .delete(whiteboardFolders)
      .where(and(eq(whiteboardFolders.id, folderId), eq(whiteboardFolders.userId, auth.sub)))
      .returning({ id: whiteboardFolders.id });
    if (deleted.length === 0) throw new HttpError(404, "Папка не найдена");
    const folders = await listWhiteboardFoldersForUser(auth.sub);
    return { ok: true, id: folderId, folders };
  });

  app.put<{ Params: { id: string } }>("/api/v1/whiteboards/:id/folder", async (request) => {
    const auth = await requireEmployee(request);
    const boardId = assertUuid(request.params.id, 404, "Доска не найдена");
    const data = parseBody(moveWhiteboardToFolderSchema, request.body);
    const [board] = await db.select().from(whiteboards).where(eq(whiteboards.id, boardId)).limit(1);
    if (!board || board.deletedAt) throw new HttpError(404, "Доска не найдена");

    const { permissions } = await resolveWhiteboardAccess(auth, board);
    if (!permissions.canView) throw new HttpError(403, "Нет доступа к этой доске");

    if (data.folderId === null) {
      await db
        .delete(whiteboardFolderItems)
        .where(
          and(
            eq(whiteboardFolderItems.userId, auth.sub),
            eq(whiteboardFolderItems.whiteboardId, board.id),
          ),
        );
      return { ok: true, boardId: board.id, folderId: null };
    }

    const [folder] = await db
      .select({ id: whiteboardFolders.id })
      .from(whiteboardFolders)
      .where(and(eq(whiteboardFolders.id, data.folderId), eq(whiteboardFolders.userId, auth.sub)))
      .limit(1);
    if (!folder) throw new HttpError(404, "Папка не найдена");

    await db
      .insert(whiteboardFolderItems)
      .values({
        userId: auth.sub,
        whiteboardId: board.id,
        folderId: folder.id,
      })
      .onConflictDoUpdate({
        target: [whiteboardFolderItems.userId, whiteboardFolderItems.whiteboardId],
        set: { folderId: folder.id, addedAt: new Date() },
      });

    return { ok: true, boardId: board.id, folderId: folder.id };
  });
}
