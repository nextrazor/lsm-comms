import { WHITEBOARD_TRASH_RETENTION_MS } from "@lsm/shared";
import { and, eq, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { whiteboardFiles, whiteboards } from "../db/schema.js";
import type { UserTokenPayload } from "./auth.js";
import { deleteObjectFromS3 } from "./s3.js";
import { evictWhiteboardCache } from "./whiteboard-state.js";

const REAPER_INITIAL_DELAY_MS = 30_000;
const REAPER_INTERVAL_MS = 6 * 60 * 60 * 1000;
const PURGE_BATCH_LIMIT = 200;

let initialTimer: ReturnType<typeof setTimeout> | null = null;
let intervalTimer: ReturnType<typeof setInterval> | null = null;
let purgingNow = false;

/** Computes the UTC cutoff timestamp before which trashed boards are eligible for auto-purge. */
export function computeWhiteboardTrashCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - WHITEBOARD_TRASH_RETENTION_MS);
}

/** Permanently deletes a whiteboard row and cleans up its S3 files and runtime cache. */
export async function permanentlyDeleteWhiteboardRow(boardId: string): Promise<boolean> {
  const files = await db
    .select({ s3Key: whiteboardFiles.s3Key })
    .from(whiteboardFiles)
    .where(eq(whiteboardFiles.whiteboardId, boardId));

  evictWhiteboardCache(boardId);
  const deleted = await db
    .delete(whiteboards)
    .where(eq(whiteboards.id, boardId))
    .returning({ id: whiteboards.id });
  if (deleted.length === 0) return false;

  for (const f of files) {
    void deleteObjectFromS3(f.s3Key).catch(() => {});
  }
  return true;
}

/** Permanently deletes all trashed whiteboards older than 30 days. */
export async function purgeExpiredTrashedWhiteboards(now: Date = new Date()): Promise<number> {
  if (purgingNow) return 0;
  purgingNow = true;
  try {
    const cutoff = computeWhiteboardTrashCutoff(now);
    const expiredRows = await db
      .select({ id: whiteboards.id })
      .from(whiteboards)
      .where(and(isNotNull(whiteboards.deletedAt), lte(whiteboards.deletedAt, cutoff)))
      .limit(PURGE_BATCH_LIMIT);
    let purged = 0;
    for (const row of expiredRows) {
      if (await permanentlyDeleteWhiteboardRow(row.id)) {
        purged += 1;
      }
    }
    return purged;
  } finally {
    purgingNow = false;
  }
}

/** Counts trashed whiteboards visible in the user's Trash view. */
export async function countTrashedWhiteboardsForUser(auth: UserTokenPayload): Promise<number> {
  const scopeCond = inArray(whiteboards.scope, ["standalone", "meeting"]);
  const ownershipCond =
    auth.role === "admin"
      ? scopeCond
      : or(eq(whiteboards.ownerId, auth.sub), eq(whiteboards.deletedById, auth.sub));
  const [row] = await db
    .select({ cnt: sql<number>`count(*)::int` })
    .from(whiteboards)
    .where(and(scopeCond, isNotNull(whiteboards.deletedAt), ownershipCond));
  return row?.cnt ?? 0;
}

/** Permanently deletes all trashed whiteboards visible in the user's Trash view. */
export async function emptyWhiteboardTrashForUser(auth: UserTokenPayload): Promise<number> {
  const scopeCond = inArray(whiteboards.scope, ["standalone", "meeting"]);
  const ownershipCond =
    auth.role === "admin"
      ? scopeCond
      : or(eq(whiteboards.ownerId, auth.sub), eq(whiteboards.deletedById, auth.sub));
  const rows = await db
    .select({ id: whiteboards.id })
    .from(whiteboards)
    .where(and(scopeCond, isNotNull(whiteboards.deletedAt), ownershipCond));
  let deletedCount = 0;
  for (const r of rows) {
    if (await permanentlyDeleteWhiteboardRow(r.id)) {
      deletedCount += 1;
    }
  }
  return deletedCount;
}

export function startWhiteboardTrashReaper(): void {
  if (initialTimer || intervalTimer) return;
  const run = () => {
    void purgeExpiredTrashedWhiteboards().catch(() => {});
  };
  initialTimer = setTimeout(() => {
    initialTimer = null;
    run();
  }, REAPER_INITIAL_DELAY_MS);
  initialTimer.unref?.();
  intervalTimer = setInterval(run, REAPER_INTERVAL_MS);
  intervalTimer.unref?.();
}

export function stopWhiteboardTrashReaper(): void {
  if (initialTimer) {
    clearTimeout(initialTimer);
    initialTimer = null;
  }
  if (intervalTimer) {
    clearInterval(intervalTimer);
    intervalTimer = null;
  }
}
