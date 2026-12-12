import {
  type ChatFolderConversationType,
  type ChatFolderDTO,
  type ChatFolderIcon,
  createChatFolderSchema,
  setConversationFoldersSchema,
  updateChatFolderSchema,
} from "@lsm/shared";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { chatFolderItems, chatFolders, conversationMembers, conversations } from "../db/schema.js";
import { assertUuid, HttpError, parseBody, requireUser } from "../lib/http.js";
import { toIso } from "../lib/serializers.js";
import { getSocketServer } from "../realtime/socket.js";

const MAX_FOLDERS_PER_USER = 30;
type DbExec = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

const notifyFoldersUpdated = (userId: string) => {
  getSocketServer()?.to(`user:${userId}`).emit("folders:updated", {});
};
const normalizeTypes = (types: ChatFolderConversationType[], role: string) =>
  Array.from(new Set(role === "guest" ? types.filter((t) => t !== "channel") : types));

async function filterAccessibleConversationIds(
  userId: string,
  candidateIds: string[],
  exec: DbExec = db,
): Promise<string[]> {
  const uniqueIds = Array.from(new Set(candidateIds));
  if (uniqueIds.length === 0) return [];
  const rows = await exec
    .select({ conversationId: conversationMembers.conversationId })
    .from(conversationMembers)
    .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
    .where(
      and(
        eq(conversationMembers.userId, userId),
        inArray(conversationMembers.conversationId, uniqueIds),
        ne(conversations.type, "meeting"),
      ),
    );
  const allowed = new Set(rows.map((r) => r.conversationId));
  return uniqueIds.filter((id) => allowed.has(id));
}

async function listUserFoldersDto(userId: string): Promise<ChatFolderDTO[]> {
  const folderRows = await db
    .select()
    .from(chatFolders)
    .where(eq(chatFolders.userId, userId))
    .orderBy(asc(chatFolders.position), asc(chatFolders.createdAt));
  if (folderRows.length === 0) return [];
  const itemRows = await db
    .select({ folderId: chatFolderItems.folderId, conversationId: chatFolderItems.conversationId })
    .from(chatFolderItems)
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.conversationId, chatFolderItems.conversationId),
        eq(conversationMembers.userId, userId),
      ),
    )
    .innerJoin(conversations, eq(conversations.id, chatFolderItems.conversationId))
    .where(
      and(
        inArray(
          chatFolderItems.folderId,
          folderRows.map((f) => f.id),
        ),
        ne(conversations.type, "meeting"),
      ),
    )
    .orderBy(asc(chatFolderItems.addedAt));

  const byFolder = new Map<string, string[]>();
  for (const r of itemRows)
    (byFolder.get(r.folderId) ?? byFolder.set(r.folderId, []).get(r.folderId)!).push(
      r.conversationId,
    );
  return folderRows.map((f) => ({
    id: f.id,
    name: f.name,
    icon: (f.icon || "folder") as ChatFolderIcon,
    position: f.position,
    includeTypes: Array.isArray(f.includeTypes) ? f.includeTypes : [],
    conversationIds: byFolder.get(f.id) ?? [],
    createdAt: toIso(f.createdAt),
    updatedAt: toIso(f.updatedAt),
  }));
}

export async function registerFolderRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/chat-folders", async (request) => {
    const user = await requireUser(request);
    return { folders: await listUserFoldersDto(user.sub) };
  });

  app.post("/api/v1/chat-folders", async (request, reply) => {
    const user = await requireUser(request);
    const data = parseBody(createChatFolderSchema, request.body);
    const existing = await db
      .select({ id: chatFolders.id, position: chatFolders.position })
      .from(chatFolders)
      .where(eq(chatFolders.userId, user.sub));
    if (existing.length >= MAX_FOLDERS_PER_USER)
      throw new HttpError(400, `Максимум ${MAX_FOLDERS_PER_USER} папок на пользователя`);

    const nextPosition = existing.length > 0 ? Math.max(...existing.map((f) => f.position)) + 1 : 0;
    const includeTypes = normalizeTypes(data.includeTypes, user.role);
    const created = await db.transaction(async (tx) => {
      const allowedIds = await filterAccessibleConversationIds(user.sub, data.conversationIds, tx);
      const [row] = await tx
        .insert(chatFolders)
        .values({
          userId: user.sub,
          name: data.name,
          icon: data.icon,
          position: nextPosition,
          includeTypes,
        })
        .returning();
      if (!row) throw new HttpError(500, "Не удалось создать папку");
      if (allowedIds.length > 0) {
        await tx
          .insert(chatFolderItems)
          .values(allowedIds.map((conversationId) => ({ folderId: row.id, conversationId })))
          .onConflictDoNothing();
      }
      return { row, allowedIds };
    });

    notifyFoldersUpdated(user.sub);
    const folders = await listUserFoldersDto(user.sub);
    const folder = folders.find((f) => f.id === created.row.id) ?? {
      id: created.row.id,
      name: created.row.name,
      icon: created.row.icon,
      position: created.row.position,
      includeTypes: created.row.includeTypes,
      conversationIds: created.allowedIds,
      createdAt: toIso(created.row.createdAt),
      updatedAt: toIso(created.row.updatedAt),
    };
    return reply.code(201).send({ folder, folders });
  });

  app.patch<{ Params: { id: string } }>("/api/v1/chat-folders/:id", async (request) => {
    const user = await requireUser(request);
    const folderId = assertUuid(request.params.id, 404, "Папка не найдена");
    const data = parseBody(updateChatFolderSchema, request.body);
    const [folder] = await db
      .select()
      .from(chatFolders)
      .where(and(eq(chatFolders.id, folderId), eq(chatFolders.userId, user.sub)))
      .limit(1);
    if (!folder) throw new HttpError(404, "Папка не найдена");

    const updates: Partial<typeof chatFolders.$inferInsert> = {
      updatedAt: new Date(),
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.icon !== undefined ? { icon: data.icon } : {}),
      ...(data.position !== undefined ? { position: data.position } : {}),
      ...(data.includeTypes !== undefined
        ? { includeTypes: normalizeTypes(data.includeTypes, user.role) }
        : {}),
    };

    await db.transaction(async (tx) => {
      await tx.update(chatFolders).set(updates).where(eq(chatFolders.id, folder.id));
      if (data.conversationIds !== undefined) {
        const allowedIds = await filterAccessibleConversationIds(
          user.sub,
          data.conversationIds,
          tx,
        );
        await tx.delete(chatFolderItems).where(eq(chatFolderItems.folderId, folder.id));
        if (allowedIds.length > 0) {
          await tx
            .insert(chatFolderItems)
            .values(allowedIds.map((conversationId) => ({ folderId: folder.id, conversationId })))
            .onConflictDoNothing();
        }
      }
    });

    notifyFoldersUpdated(user.sub);
    const folders = await listUserFoldersDto(user.sub);
    return { folder: folders.find((f) => f.id === folder.id) ?? null, folders };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/chat-folders/:id", async (request) => {
    const user = await requireUser(request);
    const folderId = assertUuid(request.params.id, 404, "Папка не найдена");
    const deleted = await db
      .delete(chatFolders)
      .where(and(eq(chatFolders.id, folderId), eq(chatFolders.userId, user.sub)))
      .returning({ id: chatFolders.id });
    if (deleted.length === 0) throw new HttpError(404, "Папка не найдена");
    notifyFoldersUpdated(user.sub);
    return { ok: true, id: folderId, folders: await listUserFoldersDto(user.sub) };
  });

  app.put<{ Params: { id: string } }>("/api/v1/conversations/:id/folders", async (request) => {
    const user = await requireUser(request);
    const conversationId = assertUuid(request.params.id, 404, "Чат не найден");
    const data = parseBody(setConversationFoldersSchema, request.body);
    if ((await filterAccessibleConversationIds(user.sub, [conversationId])).length === 0)
      throw new HttpError(403, "Нет доступа к этому чату");

    const userFolders = await db
      .select({ id: chatFolders.id })
      .from(chatFolders)
      .where(eq(chatFolders.userId, user.sub));
    const userFolderIds = userFolders.map((f) => f.id);
    const idSet = new Set(userFolderIds);
    const targetFolderIds = Array.from(new Set(data.folderIds.filter((id) => idSet.has(id))));

    await db.transaction(async (tx) => {
      if (userFolderIds.length > 0) {
        await tx
          .delete(chatFolderItems)
          .where(
            and(
              eq(chatFolderItems.conversationId, conversationId),
              inArray(chatFolderItems.folderId, userFolderIds),
            ),
          );
      }
      if (targetFolderIds.length > 0) {
        await tx
          .insert(chatFolderItems)
          .values(targetFolderIds.map((folderId) => ({ folderId, conversationId })))
          .onConflictDoNothing();
      }
    });

    notifyFoldersUpdated(user.sub);
    return { ok: true, folders: await listUserFoldersDto(user.sub) };
  });
}
