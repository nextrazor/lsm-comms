import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { eq, inArray } from "drizzle-orm";
import Fastify from "fastify";
import { ensureWhiteboardTables } from "../src/db/ensure-whiteboards.js";
import { db, pool } from "../src/db/index.js";
import { users, whiteboardFolders, whiteboards } from "../src/db/schema.js";
import { HttpError } from "../src/lib/http.js";
import { stopSocketTimers } from "../src/realtime/socket.js";
import { registerWhiteboardFolderRoutes } from "../src/routes/whiteboard-folders.js";
import { registerWhiteboardTrashRoutes } from "../src/routes/whiteboard-trash.js";
import { registerWhiteboardRoutes } from "../src/routes/whiteboards.js";
import { signUserToken, stopAuthCacheCleanup } from "../src/services/auth.js";
import { stopWhiteboardTimers } from "../src/services/whiteboard-state.js";
import {
  purgeExpiredTrashedWhiteboards,
  stopWhiteboardTrashReaper,
} from "../src/services/whiteboard-trash.js";

const requirePg = process.env.CI === "true" || process.env.REQUIRE_PG_TESTS === "1";
const pgUnavailable = await pool.query("select 1").then(
  () => null,
  (err: unknown) => {
    if (!requirePg && (err as { code?: string }).code === "ECONNREFUSED") return "ECONNREFUSED";
    throw err;
  },
);

const createdUserIds: string[] = [];
const createdBoardIds: string[] = [];
const createdFolderIds: string[] = [];

after(async () => {
  try {
    if (!pgUnavailable) {
      if (createdBoardIds.length > 0) {
        await db
          .delete(whiteboards)
          .where(inArray(whiteboards.id, createdBoardIds))
          .catch(() => undefined);
      }
      if (createdFolderIds.length > 0) {
        await db
          .delete(whiteboardFolders)
          .where(inArray(whiteboardFolders.id, createdFolderIds))
          .catch(() => undefined);
      }
      if (createdUserIds.length > 0) {
        await db
          .delete(users)
          .where(inArray(users.id, createdUserIds))
          .catch(() => undefined);
      }
    }
  } finally {
    stopWhiteboardTrashReaper();
    stopWhiteboardTimers();
    stopSocketTimers();
    stopAuthCacheCleanup();
    await pool.end().catch(() => undefined);
  }
});

test("PostgreSQL + Fastify: whiteboard folders, soft-delete trash, restore/undo, permanent delete, empty trash, and 30-day auto-purge", async () => {
  if (pgUnavailable) return;

  await ensureWhiteboardTables();
  const app = Fastify({ logger: false });
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.message });
    }
    return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
  });
  await registerWhiteboardTrashRoutes(app);
  await registerWhiteboardRoutes(app);
  await registerWhiteboardFolderRoutes(app);

  const tag = randomUUID().slice(0, 8);
  const [owner] = await db
    .insert(users)
    .values({
      email: `wb-folder-${tag}@test.local`,
      passwordHash: "hash",
      displayName: "Владелец Досок",
      role: "employee",
    })
    .returning();
  assert.ok(owner);
  createdUserIds.push(owner.id);

  const token = await signUserToken({
    id: owner.id,
    role: owner.role,
    displayName: owner.displayName,
  });
  const authHeader = { authorization: `Bearer ${token}` };

  // 1. Create folder
  const fCreate = await app.inject({
    method: "POST",
    url: "/api/v1/whiteboard-folders",
    headers: authHeader,
    payload: { name: "Архитектура", color: "emerald" },
  });
  assert.equal(fCreate.statusCode, 201);
  const folder = fCreate.json().folder as {
    id: string;
    name: string;
    color: string;
    boardCount: number;
  };
  createdFolderIds.push(folder.id);
  assert.equal(folder.name, "Архитектура");
  assert.equal(folder.color, "emerald");
  assert.equal(folder.boardCount, 0);

  // 2. Create two boards: one inside folder, one unfiled
  const b1Res = await app.inject({
    method: "POST",
    url: "/api/v1/whiteboards",
    headers: authHeader,
    payload: { title: "Схема API", folderId: folder.id },
  });
  assert.equal(b1Res.statusCode, 201);
  const b1 = b1Res.json().whiteboard as { id: string; slug: string; folderId: string | null };
  createdBoardIds.push(b1.id);
  assert.equal(b1.folderId, folder.id);

  const b2Res = await app.inject({
    method: "POST",
    url: "/api/v1/whiteboards",
    headers: authHeader,
    payload: { title: "Свободная доска" },
  });
  assert.equal(b2Res.statusCode, 201);
  const b2 = b2Res.json().whiteboard as { id: string; slug: string };
  createdBoardIds.push(b2.id);

  // Filter by folderId and by unfiled
  const inFolderRes = await app.inject({
    method: "GET",
    url: `/api/v1/whiteboards?folderId=${folder.id}`,
    headers: authHeader,
  });
  assert.equal(inFolderRes.statusCode, 200);
  assert.deepEqual(
    (inFolderRes.json().whiteboards as Array<{ id: string }>).map((b) => b.id),
    [b1.id],
  );

  const unfiledRes = await app.inject({
    method: "GET",
    url: "/api/v1/whiteboards?folderId=unfiled",
    headers: authHeader,
  });
  assert.equal(unfiledRes.statusCode, 200);
  const unfiledIds = (unfiledRes.json().whiteboards as Array<{ id: string }>).map((b) => b.id);
  assert.ok(unfiledIds.includes(b2.id) && !unfiledIds.includes(b1.id));

  // Permanent delete must be rejected if board is not yet in trash
  const earlyPermRes = await app.inject({
    method: "DELETE",
    url: `/api/v1/whiteboards/${b1.id}/permanent`,
    headers: authHeader,
  });
  assert.equal(earlyPermRes.statusCode, 400);

  // 3. Soft delete b1 -> moves to trash, hidden from active GET/list, visible in trash with 30-day countdown
  const delRes = await app.inject({
    method: "DELETE",
    url: `/api/v1/whiteboards/${b1.id}`,
    headers: authHeader,
  });
  assert.equal(delRes.statusCode, 200);
  assert.equal(delRes.json().ok, true);
  assert.equal(delRes.json().whiteboard.daysUntilPurge, 30);

  const getTrashedDirect = await app.inject({
    method: "GET",
    url: `/api/v1/whiteboards/${b1.id}`,
    headers: authHeader,
  });
  assert.equal(getTrashedDirect.statusCode, 404);

  const trashListRes = await app.inject({
    method: "GET",
    url: "/api/v1/whiteboards?scope=trash",
    headers: authHeader,
  });
  assert.equal(trashListRes.statusCode, 200);
  assert.equal(trashListRes.json().trashCount, 1);
  assert.equal(trashListRes.json().whiteboards.length, 1);
  assert.equal(trashListRes.json().whiteboards[0].id, b1.id);

  // Folder boardCount drops to 0 while b1 is trashed
  const foldersWhileTrashed = await app.inject({
    method: "GET",
    url: "/api/v1/whiteboard-folders",
    headers: authHeader,
  });
  assert.equal(foldersWhileTrashed.json().folders[0].boardCount, 0);
  assert.equal(foldersWhileTrashed.json().trashCount, 1);

  // 4. Undo / Restore b1 -> returns to active list AND keeps folder assignment
  const restoreRes = await app.inject({
    method: "POST",
    url: `/api/v1/whiteboards/${b1.id}/restore`,
    headers: authHeader,
  });
  assert.equal(restoreRes.statusCode, 200);
  assert.equal(restoreRes.json().whiteboard.deletedAt, null);

  const afterRestoreFolder = await app.inject({
    method: "GET",
    url: `/api/v1/whiteboards?folderId=${folder.id}`,
    headers: authHeader,
  });
  assert.deepEqual(
    (afterRestoreFolder.json().whiteboards as Array<{ id: string }>).map((b) => b.id),
    [b1.id],
  );
  assert.equal(afterRestoreFolder.json().trashCount, 0);

  // 5. Move b2 into folder, then delete folder -> boards remain accessible
  const moveRes = await app.inject({
    method: "PUT",
    url: `/api/v1/whiteboards/${b2.id}/folder`,
    headers: authHeader,
    payload: { folderId: folder.id },
  });
  assert.equal(moveRes.statusCode, 200);
  assert.equal(moveRes.json().folderId, folder.id);

  const delFolderRes = await app.inject({
    method: "DELETE",
    url: `/api/v1/whiteboard-folders/${folder.id}`,
    headers: authHeader,
  });
  assert.equal(delFolderRes.statusCode, 200);
  assert.equal(delFolderRes.json().folders.length, 0);

  const b1StillAlive = await app.inject({
    method: "GET",
    url: `/api/v1/whiteboards/${b1.id}`,
    headers: authHeader,
  });
  assert.equal(b1StillAlive.statusCode, 200);

  // 6. Soft delete b1 and permanently delete now
  await app.inject({ method: "DELETE", url: `/api/v1/whiteboards/${b1.id}`, headers: authHeader });
  const permRes = await app.inject({
    method: "DELETE",
    url: `/api/v1/whiteboards/${b1.id}/permanent`,
    headers: authHeader,
  });
  assert.equal(permRes.statusCode, 200);
  const restoreAfterPerm = await app.inject({
    method: "POST",
    url: `/api/v1/whiteboards/${b1.id}/restore`,
    headers: authHeader,
  });
  assert.equal(restoreAfterPerm.statusCode, 404);

  // 7. 30-day automatic purge removes expired trashed boards and keeps fresher ones
  const b3Res = await app.inject({
    method: "POST",
    url: "/api/v1/whiteboards",
    headers: authHeader,
    payload: { title: "Старая удалённая" },
  });
  const b3 = b3Res.json().whiteboard as { id: string };
  createdBoardIds.push(b3.id);

  const now = new Date("2026-12-31T12:00:00.000Z");
  await db
    .update(whiteboards)
    .set({ deletedAt: new Date("2026-11-30T11:59:59.000Z"), deletedById: owner.id })
    .where(eq(whiteboards.id, b3.id));
  await db
    .update(whiteboards)
    .set({ deletedAt: new Date("2026-12-02T12:00:00.000Z"), deletedById: owner.id })
    .where(eq(whiteboards.id, b2.id));

  const purged = await purgeExpiredTrashedWhiteboards(now);
  assert.ok(purged >= 1);

  const [b3Row] = await db.select().from(whiteboards).where(eq(whiteboards.id, b3.id)).limit(1);
  const [b2Row] = await db.select().from(whiteboards).where(eq(whiteboards.id, b2.id)).limit(1);
  assert.equal(b3Row, undefined, "31-day-old trashed board must be purged");
  assert.ok(b2Row, "29-day-old trashed board must remain in trash");

  // 8. Empty Trash deletes remaining b2
  const emptyRes = await app.inject({
    method: "DELETE",
    url: "/api/v1/whiteboards/trash",
    headers: authHeader,
  });
  assert.equal(emptyRes.statusCode, 200);
  assert.equal(emptyRes.json().deletedCount, 1);

  const [b2AfterEmpty] = await db
    .select()
    .from(whiteboards)
    .where(eq(whiteboards.id, b2.id))
    .limit(1);
  assert.equal(b2AfterEmpty, undefined);

  await app.close();
});
