import type { ActiveGroupVideoChatDTO, GroupVideoChatParticipantDTO } from "@lsm/shared";
import { and, asc, desc, eq, gt, inArray, lt, or } from "drizzle-orm";
import { db } from "../db/index.js";
import { callSessions, conversationMembers, users } from "../db/schema.js";
import { conversationVideoChats } from "../db/schema-chat-telegram.js";
import { toIso } from "../lib/serializers.js";
import { getActiveCallParticipantIds, getSocketServer } from "../realtime/socket.js";
import { listLivekitParticipantsStrict } from "./livekit.js";
import { emitToRooms, endMeetingLifecycle } from "./meeting-ops.js";
import { postSystemMessage } from "./system-message.js";
import { ensureSignedAvatarUrl } from "./user-profile.js";

type VideoChatRow = typeof conversationVideoChats.$inferSelect;
type CallRow = typeof callSessions.$inferSelect;

const MAX_LISTED_PARTICIPANTS = 8;
/** A freshly issued LiveKit token counts as "joined" until the webhook/socket confirms it. */
export const RECENT_PARTICIPANT_GRACE_MS = 30_000;
const recentParticipants = new Map<string, Map<string, number>>();

/** Formats the elapsed time between two instants as `MM:SS` (minutes may exceed 59). */
export function formatVideoChatDuration(startedAt: Date, endedAt: Date): string {
  const totalSeconds = Math.max(0, Math.round((endedAt.getTime() - startedAt.getTime()) / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

export const videoChatEndedMessage = (startedAt: Date, endedAt = new Date()): string =>
  `Видеочат завершён (${formatVideoChatDuration(startedAt, endedAt)})`;

/** Remembers that `userId` was just handed a join token for `callId` (30s grace window). */
export function markRecentVideoChatParticipant(
  callId: string,
  userId: string,
  nowMs = Date.now(),
): void {
  const byUser = recentParticipants.get(callId) ?? new Map<string, number>();
  byUser.set(userId, nowMs + RECENT_PARTICIPANT_GRACE_MS);
  recentParticipants.set(callId, byUser);
}

/** Drops grace entries for one user (leave) or the whole call (end). */
export function clearRecentVideoChatParticipant(callId: string, userId?: string): void {
  if (!userId) {
    recentParticipants.delete(callId);
    return;
  }
  const byUser = recentParticipants.get(callId);
  byUser?.delete(userId);
  if (byUser?.size === 0) recentParticipants.delete(callId);
}

/** Live participants = socket/LiveKit presence ∪ users still inside their join grace window. */
export function getLiveVideoChatParticipantIds(callId: string, nowMs = Date.now()): Set<string> {
  const ids = getActiveCallParticipantIds(callId);
  const byUser = recentParticipants.get(callId);
  if (byUser) {
    for (const [uid, expiresAt] of byUser) {
      if (expiresAt > nowMs) ids.add(uid);
      else byUser.delete(uid);
    }
    if (byUser.size === 0) recentParticipants.delete(callId);
  }
  return ids;
}

/** Builds the public DTO; `participantCount` counts everyone live, `participants` is capped for avatars. */
export function toActiveVideoChatDTO(
  row: VideoChatRow,
  participants: GroupVideoChatParticipantDTO[],
): ActiveGroupVideoChatDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    callSessionId: row.callSessionId,
    title: row.title,
    startedById: row.startedById,
    startedByName: row.startedByName,
    withVideo: row.withVideo,
    status: row.status,
    participantCount: participants.length,
    participants: participants.slice(0, MAX_LISTED_PARTICIPANTS),
    startedAt: toIso(row.startedAt),
  };
}

/** Loads active group video chats (live call session) for many conversations in batched queries. */
export async function getActiveVideoChatsBatch(
  conversationIds: string[],
): Promise<Map<string, ActiveGroupVideoChatDTO>> {
  const result = new Map<string, ActiveGroupVideoChatDTO>();
  const ids = Array.from(new Set(conversationIds));
  if (ids.length === 0) return result;
  const rows = await db
    .select({ chat: conversationVideoChats })
    .from(conversationVideoChats)
    .innerJoin(callSessions, eq(callSessions.id, conversationVideoChats.callSessionId))
    .where(
      and(
        inArray(conversationVideoChats.conversationId, ids),
        eq(conversationVideoChats.status, "active"),
        inArray(callSessions.status, ["ringing", "active"]),
      ),
    )
    .orderBy(desc(conversationVideoChats.startedAt));
  const latestByConversation = new Map<string, VideoChatRow>();
  for (const { chat } of rows) {
    if (!latestByConversation.has(chat.conversationId))
      latestByConversation.set(chat.conversationId, chat);
  }
  if (latestByConversation.size === 0) return result;

  const liveIdsByCall = new Map<string, string[]>();
  for (const chat of latestByConversation.values()) {
    liveIdsByCall.set(
      chat.callSessionId,
      Array.from(getLiveVideoChatParticipantIds(chat.callSessionId)),
    );
  }
  const allUserIds = Array.from(new Set(Array.from(liveIdsByCall.values()).flat()));
  const userRows =
    allUserIds.length > 0
      ? await db
          .select({ id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl })
          .from(users)
          .where(inArray(users.id, allUserIds))
      : [];
  const userById = new Map(userRows.map((u) => [u.id, u]));

  for (const [conversationId, chat] of latestByConversation) {
    const participants: GroupVideoChatParticipantDTO[] = [];
    for (const uid of liveIdsByCall.get(chat.callSessionId) ?? []) {
      const u = userById.get(uid);
      if (u)
        participants.push({
          userId: u.id,
          displayName: u.displayName,
          avatarUrl: ensureSignedAvatarUrl("user", u.id, u.avatarUrl),
        });
    }
    result.set(conversationId, toActiveVideoChatDTO(chat, participants));
  }
  return result;
}

const loadMemberIds = async (conversationId: string): Promise<string[]> =>
  (
    await db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, conversationId))
  ).map((r) => r.userId);

/** Broadcasts the current active video chat (or `null`) to the conversation room and every member. */
export async function emitGroupVideoChatUpdated(conversationId: string): Promise<void> {
  const [videoChats, memberIds] = await Promise.all([
    getActiveVideoChatsBatch([conversationId]),
    loadMemberIds(conversationId),
  ]);
  emitToRooms(
    [`conversation:${conversationId}`, ...memberIds.map((uid) => `user:${uid}`)],
    "group_video_chat:updated",
    { conversationId, videoChat: videoChats.get(conversationId) ?? null },
  );
}

export async function hasActiveGroupVideoChat(callSessionId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: conversationVideoChats.id })
    .from(conversationVideoChats)
    .where(
      and(
        eq(conversationVideoChats.callSessionId, callSessionId),
        eq(conversationVideoChats.status, "active"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Marks the video chat bound to a finished call as ended and notifies clients.
 * Pass `postLog: false` when the caller's lifecycle already posted its own call log message.
 */
export async function syncGroupVideoChatOnCallEnded(
  callSessionId: string,
  options?: { postLog?: boolean },
): Promise<void> {
  const endedAt = new Date();
  clearRecentVideoChatParticipant(callSessionId);
  const [ended] = await db
    .update(conversationVideoChats)
    .set({ status: "ended", endedAt })
    .where(
      and(
        eq(conversationVideoChats.callSessionId, callSessionId),
        eq(conversationVideoChats.status, "active"),
      ),
    )
    .returning();
  if (!ended) return;
  if (options?.postLog !== false) {
    await postSystemMessage(ended.conversationId, videoChatEndedMessage(ended.startedAt, endedAt), {
      type: "call_log",
      notifyMembers: true,
    });
  }
  await emitGroupVideoChatUpdated(ended.conversationId);
}

/** Ends the call behind a group video chat (organizer action or abandonment reaper). */
export async function endGroupVideoChatCall(p: {
  chat: VideoChatRow;
  call: CallRow;
  actor?: { id: string; name: string; role: string };
}): Promise<void> {
  const memberIds = await loadMemberIds(p.chat.conversationId);
  await endMeetingLifecycle({
    session: p.call,
    reason: "call_ended",
    mode: "end",
    actor: p.actor ?? { id: null, name: "LSM", role: "system" },
    systemMessage: videoChatEndedMessage(p.chat.startedAt),
    systemMessageType: "call_log",
    emitCallEndedToMembers: memberIds,
    skipOfflineCallEndedPush: true,
    directCallReason: "ended",
    deleteRoom: true,
    asyncTeardown: true,
  });
  getSocketServer()
    ?.to(`call:${p.call.id}`)
    .emit("call:ended", { callId: p.call.id, reason: "ended" });
  await syncGroupVideoChatOnCallEnded(p.call.id, { postLog: false });
}

const isHumanIdentity = (identity: string) =>
  !identity.startsWith("agent:") && !identity.startsWith("ai:");

const REAPER_PAGE_SIZE = 50;

/**
 * Ends active group video chats started before `cutoff` that nobody is attending anymore
 * (0 LiveKit humans, 0 socket participants, no join grace). LiveKit errors skip the chat.
 * Pages oldest-first by `(started_at, id)` so long-lived busy calls never starve the rest.
 */
export async function reapAbandonedGroupVideoChats(cutoff: Date): Promise<number> {
  let ended = 0;
  let cursor: { startedAt: Date; id: string } | null = null;
  for (;;) {
    const rows: Array<{ chat: VideoChatRow; call: CallRow }> = await db
      .select({ chat: conversationVideoChats, call: callSessions })
      .from(conversationVideoChats)
      .innerJoin(callSessions, eq(callSessions.id, conversationVideoChats.callSessionId))
      .where(
        and(
          eq(conversationVideoChats.status, "active"),
          lt(conversationVideoChats.startedAt, cutoff),
          cursor
            ? or(
                gt(conversationVideoChats.startedAt, cursor.startedAt),
                and(
                  eq(conversationVideoChats.startedAt, cursor.startedAt),
                  gt(conversationVideoChats.id, cursor.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(asc(conversationVideoChats.startedAt), asc(conversationVideoChats.id))
      .limit(REAPER_PAGE_SIZE);
    for (const { chat, call } of rows) {
      if (await reapOne(chat, call)) ended += 1;
    }
    const last = rows.at(-1);
    if (!last || rows.length < REAPER_PAGE_SIZE) break;
    cursor = { startedAt: last.chat.startedAt, id: last.chat.id };
  }
  return ended;
}

async function reapOne(chat: VideoChatRow, call: CallRow): Promise<boolean> {
  if (call.status === "ended") {
    await syncGroupVideoChatOnCallEnded(call.id);
    return true;
  }
  if (getLiveVideoChatParticipantIds(call.id).size > 0) return false;
  const lk = await listLivekitParticipantsStrict(call.livekitRoomName).catch(() => null);
  if (!lk || lk.participants.some((p) => isHumanIdentity(p.identity))) return false;
  await endGroupVideoChatCall({ chat, call });
  return true;
}
