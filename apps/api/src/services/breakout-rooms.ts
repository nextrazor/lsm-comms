import { randomBytes, randomUUID } from "node:crypto";
import type {
  AddBreakoutRoomInput,
  AssignBreakoutParticipantsInput,
  AutoAssignBreakoutInput,
  BreakoutBroadcastDTO,
  BreakoutHelpRequestDTO,
  BreakoutJoinTokenResponse,
  BreakoutParticipantDTO,
  BreakoutSessionPublicDTO,
  BreakoutSessionStateDTO,
  CloseBreakoutSessionInput,
  CreateBreakoutSessionInput,
  UpdateBreakoutOptionsInput,
  UserRole,
} from "@lsm/shared";
import { and, asc, desc, eq, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  breakoutAssignments,
  breakoutHelpRequests,
  breakoutRooms,
  breakoutSessions,
  callSessions,
  conversationMembers,
  meetingParticipants,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import { isValidUuid, pgErrorCode } from "../lib/http.js";
import { toIso, toIsoOrNull } from "../lib/serializers.js";
import { recordAuditLog } from "./audit.js";
import type { GuestTokenPayload, UserTokenPayload } from "./auth.js";
import {
  createLivekitParticipantToken,
  deleteLivekitRoom,
  type LivekitRoomParticipantDTO,
  listLivekitParticipantsStrict,
} from "./livekit.js";
import { emitToRooms } from "./meeting-ops.js";
import { extractUserIdFromIdentity, getCallModerationRights } from "./meeting-security.js";

const MAX_BREAKOUT_ROOMS = 20;
const WEBHOOK_DEBOUNCE_MS = 350;
const ROOM_TRANSITION_GRACE_MS = 5_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
export type CallSessionRow = typeof callSessions.$inferSelect;
type BreakoutSessionRow = typeof breakoutSessions.$inferSelect;
type BreakoutRoomRow = typeof breakoutRooms.$inferSelect;
type BreakoutAssignmentRow = typeof breakoutAssignments.$inferSelect;
type MoveItem = { targetIdentity: string; targetRoomId: string | null; targetRoomName: string };

export class BreakoutServiceError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "BreakoutServiceError";
  }
}

const autoCloseTimers = new Map<string, NodeJS.Timeout>();
const closingFinalizeTimers = new Map<string, NodeJS.Timeout>();
const webhookRefreshTimers = new Map<string, NodeJS.Timeout>();
let reaperTimer: NodeJS.Timeout | null = null;
let reaperScheduledDueMs: number | null = null;
let reaperRunning = false;
let reaperStopped = false;

function clearMapTimer(map: Map<string, NodeJS.Timeout>, key: string): void {
  const t = map.get(key);
  if (t) {
    clearTimeout(t);
    map.delete(key);
  }
}
const clearSessionTimers = (sid: string) => {
  clearMapTimer(autoCloseTimers, sid);
  clearMapTimer(closingFinalizeTimers, sid);
};
const emitRoomUpdated = (c: CallSessionRow, enabled: boolean) =>
  emitToRooms([`conversation:${c.conversationId}`, `meeting:${c.id}`], "meeting:room_updated", {
    meetingId: c.id,
    title: c.title,
    lobbyEnabled: c.lobbyEnabled,
    allowExternalGuests: c.allowExternalGuests,
    breakoutRoomsEnabled: enabled,
    status: c.status,
  });
const emitMoves = (
  c: CallSessionRow,
  moves: MoveItem[],
  autoMove: boolean,
  reason: "opened" | "reassigned" | "closed" | "room_deleted",
) => {
  if (moves.length > 0)
    emitToRooms([`conversation:${c.conversationId}`, `meeting:${c.id}`], "meeting:breakout_move", {
      meetingId: c.id,
      moves,
      autoMove,
      reason,
    });
};
const emitNullState = (c: CallSessionRow) =>
  emitToRooms(
    [`conversation:${c.conversationId}`, `meeting:${c.id}`, `meeting-host:${c.id}`],
    "meeting:breakout_state",
    { meetingId: c.id, breakoutRoomsEnabled: c.breakoutRoomsEnabled, session: null },
  );
const emitHelpResolved = (
  c: CallSessionRow,
  requestId: string,
  roomId: string,
  resolvedByName: string,
) =>
  emitToRooms(
    [`meeting-host:${c.id}`, `conversation:${c.conversationId}`, `meeting:${c.id}`],
    "meeting:breakout_help_resolved",
    { meetingId: c.id, requestId, roomId, resolvedByName },
  );

const getActorIdentity = (auth: UserTokenPayload | GuestTokenPayload) =>
  auth.kind === "guest" ? auth.sub : `user:${auth.sub}`;
const isNonAgent = (p: LivekitRoomParticipantDTO) =>
  !p.identity.startsWith("agent:") && !p.isAiAgent;
const genLkRoomName = (callId: string) =>
  `lsm-bo-${callId.slice(0, 8)}-${randomBytes(4).toString("hex")}`;

async function requireModeratorRights(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  verifiedModerator = false,
): Promise<UserTokenPayload> {
  if (auth.kind !== "user") {
    throw new BreakoutServiceError(
      403,
      "Управление сессионными залами доступно только организатору или модератору",
    );
  }
  if (!verifiedModerator && !(await getCallModerationRights(auth, callSession)).canModerate) {
    throw new BreakoutServiceError(
      403,
      "Управление сессионными залами доступно только организатору или модератору",
    );
  }
  return auth;
}

const findActiveBreakoutSession = (
  callSessionId: string,
  statuses: Array<"draft" | "open" | "closing"> = ["draft", "open", "closing"],
): Promise<BreakoutSessionRow | null> =>
  db
    .select()
    .from(breakoutSessions)
    .where(
      and(
        eq(breakoutSessions.callSessionId, callSessionId),
        inArray(breakoutSessions.status, statuses),
      ),
    )
    .orderBy(desc(breakoutSessions.createdAt))
    .limit(1)
    .then((r) => r[0] ?? null);

async function requireActiveSession(
  callSessionId: string,
  statuses?: Array<"draft" | "open" | "closing">,
  errStatus = 404,
  errMsg = "Активная сессия сессионных залов не найдена",
) {
  const s = await findActiveBreakoutSession(callSessionId, statuses);
  if (!s) throw new BreakoutServiceError(errStatus, errMsg);
  return s;
}

interface ParticipantMetadata {
  userId: string | null;
  displayName: string;
  avatarUrl: string | null;
  isExternal: boolean;
  isManager: boolean;
}

async function resolveParticipantsMetadata(
  callSession: CallSessionRow,
  identities: string[],
  liveById: Map<string, LivekitRoomParticipantDTO>,
  asgnById: Map<string, BreakoutAssignmentRow>,
): Promise<Map<string, ParticipantMetadata>> {
  const uniqueIds = Array.from(new Set(identities));
  const uids = Array.from(
    new Set(
      uniqueIds
        .map((id) => asgnById.get(id)?.userId ?? extractUserIdFromIdentity(id))
        .filter((u): u is string => Boolean(u && isValidUuid(u))),
    ),
  );
  const [userRows, mParts, cMembers] = await Promise.all([
    uids.length
      ? db
          .select({
            id: users.id,
            displayName: users.displayName,
            avatarUrl: users.avatarUrl,
            role: users.role,
          })
          .from(users)
          .where(inArray(users.id, uids))
      : Promise.resolve([]),
    uids.length
      ? db
          .select({ userId: meetingParticipants.userId, role: meetingParticipants.role })
          .from(meetingParticipants)
          .where(
            and(
              eq(meetingParticipants.callSessionId, callSession.id),
              inArray(meetingParticipants.userId, uids),
            ),
          )
      : Promise.resolve([]),
    callSession.kind === "direct_call" && uids.length
      ? db
          .select({ userId: conversationMembers.userId, role: conversationMembers.role })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, callSession.conversationId),
              inArray(conversationMembers.userId, uids),
            ),
          )
      : Promise.resolve([]),
  ]);
  const userById = new Map<
    string,
    { id: string; displayName: string; avatarUrl: string | null; role: UserRole }
  >(userRows.map((u) => [u.id, u]));
  const mRoleByU = new Map(mParts.map((r) => [r.userId, r.role]));
  const cRoleByU = new Map(cMembers.map((r) => [r.userId, r.role]));
  return new Map(
    uniqueIds.map((identity) => {
      const live = liveById.get(identity);
      const asgn = asgnById.get(identity);
      const uid = asgn?.userId ?? extractUserIdFromIdentity(identity);
      const uRow = uid ? userById.get(uid) : undefined;
      const isExternal =
        identity.startsWith("guest:") ||
        uRow?.role === "guest" ||
        Boolean(live?.isExternal) ||
        Boolean(asgn?.isExternal);
      const mRole = uid ? mRoleByU.get(uid) : undefined;
      const cRole = uid ? cRoleByU.get(uid) : undefined;
      const isManager = Boolean(
        uid &&
          !identity.startsWith("guest:") &&
          uRow?.role !== "guest" &&
          uRow?.role !== "ai_agent" &&
          (uRow?.role === "admin" ||
            callSession.createdById === uid ||
            mRole === "organizer" ||
            mRole === "moderator" ||
            (callSession.kind === "direct_call" &&
              ["owner", "admin", "moderator"].includes(cRole ?? ""))),
      );
      return [
        identity,
        {
          userId: uid ?? null,
          displayName: uRow?.displayName ?? live?.name ?? asgn?.displayName ?? identity,
          avatarUrl: uRow?.avatarUrl ?? null,
          isExternal,
          isManager,
        },
      ];
    }),
  );
}

async function listLiveNonAgentParticipantsStrict(
  roomName: string,
): Promise<
  { ok: true; participants: LivekitRoomParticipantDTO[] } | { ok: false; participants: null }
> {
  try {
    const res = await listLivekitParticipantsStrict(roomName);
    return { ok: true, participants: res.exists ? res.participants.filter(isNonAgent) : [] };
  } catch (err) {
    console.warn(`[breakouts] Failed to list LiveKit participants for room ${roomName}:`, err);
    return { ok: false, participants: null };
  }
}
const listLiveNonAgentParticipants = (roomName: string) =>
  listLiveNonAgentParticipantsStrict(roomName).then((r) => (r.ok ? r.participants : []));

async function pollLiveMainAndRooms(
  callSession: CallSessionRow,
  session: BreakoutSessionRow,
  rooms: BreakoutRoomRow[],
) {
  const [mainLive, roomLiveLists] = await Promise.all([
    listLiveNonAgentParticipants(callSession.livekitRoomName),
    session.status === "open" || session.status === "closing"
      ? Promise.all(rooms.map((r) => listLiveNonAgentParticipants(r.livekitRoomName)))
      : Promise.resolve(rooms.map(() => [] as LivekitRoomParticipantDTO[])),
  ]);
  const liveByIdentity = new Map<string, LivekitRoomParticipantDTO>();
  const mainLiveSet = new Set<string>();
  for (const p of mainLive) {
    mainLiveSet.add(p.identity);
    liveByIdentity.set(p.identity, p);
  }
  for (const list of roomLiveLists) for (const p of list) liveByIdentity.set(p.identity, p);
  return { mainLiveSet, roomLiveLists, liveByIdentity };
}

const loadRoomsAndAssignments = (sessionId: string) =>
  Promise.all([
    db
      .select()
      .from(breakoutRooms)
      .where(eq(breakoutRooms.breakoutSessionId, sessionId))
      .orderBy(asc(breakoutRooms.sortOrder), asc(breakoutRooms.createdAt)),
    db
      .select()
      .from(breakoutAssignments)
      .where(eq(breakoutAssignments.breakoutSessionId, sessionId)),
  ]);
const clearSessionAssignmentsAndHelp = (sessionIds: string[], now: Date) => [
  db
    .update(breakoutAssignments)
    .set({ currentRoomId: null, updatedAt: now })
    .where(inArray(breakoutAssignments.breakoutSessionId, sessionIds)),
  db
    .update(breakoutHelpRequests)
    .set({ status: "resolved", resolvedAt: now })
    .where(
      and(
        inArray(breakoutHelpRequests.breakoutSessionId, sessionIds),
        eq(breakoutHelpRequests.status, "open"),
      ),
    ),
];

type PreloadedBreakoutState = {
  rooms?: BreakoutRoomRow[];
  assignments?: BreakoutAssignmentRow[];
  live?: {
    mainLiveSet: Set<string>;
    roomLiveLists: LivekitRoomParticipantDTO[][];
    liveByIdentity: Map<string, LivekitRoomParticipantDTO>;
  };
};

async function buildBreakoutSessionPublicDTO(
  callSession: CallSessionRow,
  sessionRow: BreakoutSessionRow | null,
  preloaded?: PreloadedBreakoutState,
): Promise<BreakoutSessionPublicDTO | null> {
  if (!sessionRow) return null;
  const [rooms, assignments, helpRows] = await Promise.all([
    preloaded?.rooms
      ? Promise.resolve(preloaded.rooms)
      : db
          .select()
          .from(breakoutRooms)
          .where(eq(breakoutRooms.breakoutSessionId, sessionRow.id))
          .orderBy(asc(breakoutRooms.sortOrder), asc(breakoutRooms.createdAt)),
    preloaded?.assignments
      ? Promise.resolve(preloaded.assignments)
      : db
          .select()
          .from(breakoutAssignments)
          .where(eq(breakoutAssignments.breakoutSessionId, sessionRow.id)),
    db
      .select()
      .from(breakoutHelpRequests)
      .where(
        and(
          eq(breakoutHelpRequests.breakoutSessionId, sessionRow.id),
          eq(breakoutHelpRequests.status, "open"),
        ),
      )
      .orderBy(desc(breakoutHelpRequests.createdAt)),
  ]);
  const { mainLiveSet, roomLiveLists, liveByIdentity } =
    preloaded?.live ?? (await pollLiveMainAndRooms(callSession, sessionRow, rooms));
  const roomIdsSet = new Set(rooms.map((r) => r.id));
  const roomNameById = new Map(rooms.map((r) => [r.id, r.name]));
  const asgnById = new Map(assignments.map((a) => [a.participantIdentity, a]));
  const liveRoomsById = new Map<string, string[]>();
  const connectedByRoom = new Map<string, string[]>();
  rooms.forEach((room, i) => {
    const uniq: string[] = [];
    const seen = new Set<string>();
    for (const p of roomLiveLists[i] ?? []) {
      if (!seen.has(p.identity)) {
        seen.add(p.identity);
        uniq.push(p.identity);
      }
      const l = liveRoomsById.get(p.identity) ?? [];
      if (!l.includes(room.id)) {
        l.push(room.id);
        liveRoomsById.set(p.identity, l);
      }
    }
    connectedByRoom.set(room.id, uniq);
  });

  const tracked = new Set<string>(liveByIdentity.keys());
  for (const a of assignments)
    if (
      (a.breakoutRoomId && roomIdsSet.has(a.breakoutRoomId)) ||
      (a.currentRoomId && roomIdsSet.has(a.currentRoomId))
    )
      tracked.add(a.participantIdentity);
  const allIdentities = Array.from(tracked);
  const metaById = await resolveParticipantsMetadata(
    callSession,
    allIdentities,
    liveByIdentity,
    asgnById,
  );
  const nowMs = Date.now();

  const participants: BreakoutParticipantDTO[] = allIdentities
    .map((identity) => {
      const meta = metaById.get(identity)!;
      const a = asgnById.get(identity);
      const assignedRoomId =
        a?.breakoutRoomId && roomIdsSet.has(a.breakoutRoomId) ? a.breakoutRoomId : null;
      const persistedCur =
        a?.currentRoomId && roomIdsSet.has(a.currentRoomId) ? a.currentRoomId : null;
      const liveInMain = mainLiveSet.has(identity);
      const liveRooms = liveRoomsById.get(identity) ?? [];
      const isConn = liveInMain || liveRooms.length > 0;
      let currentRoomId: string | null = liveRooms[0] ?? null;
      if (a) {
        const grace = nowMs - a.updatedAt.getTime() < ROOM_TRANSITION_GRACE_MS;
        if (persistedCur !== null)
          currentRoomId =
            liveRooms.includes(persistedCur) || !isConn || grace
              ? persistedCur
              : (liveRooms[0] ?? null);
        else if (liveInMain) currentRoomId = null;
        else currentRoomId = liveRooms.length > 0 && !grace ? (liveRooms[0] ?? null) : null;
      }
      return {
        identity,
        userId: meta.userId,
        displayName: meta.displayName,
        avatarUrl: meta.avatarUrl,
        isExternal: meta.isExternal,
        isManager: meta.isManager,
        assignedRoomId,
        currentRoomId,
        isConnected: isConn,
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName, "ru"));

  const assignedByRoom = new Map<string, string[]>();
  const helpByRoom = new Map<string, number>();
  for (const a of assignments)
    if (a.breakoutRoomId && roomIdsSet.has(a.breakoutRoomId))
      (
        assignedByRoom.get(a.breakoutRoomId) ??
        assignedByRoom.set(a.breakoutRoomId, []).get(a.breakoutRoomId)!
      ).push(a.participantIdentity);
  for (const h of helpRows)
    helpByRoom.set(h.breakoutRoomId, (helpByRoom.get(h.breakoutRoomId) ?? 0) + 1);

  return {
    id: sessionRow.id,
    status: sessionRow.status,
    assignmentMode: sessionRow.assignmentMode,
    allowSelfSelect: sessionRow.allowSelfSelect,
    allowReturnToMain: sessionRow.allowReturnToMain,
    autoMoveParticipants: sessionRow.autoMoveParticipants,
    durationMinutes: sessionRow.durationMinutes,
    countdownSeconds: sessionRow.countdownSeconds,
    openedAt: toIsoOrNull(sessionRow.openedAt),
    autoCloseAt: toIsoOrNull(sessionRow.autoCloseAt),
    closingStartedAt: toIsoOrNull(sessionRow.closingStartedAt),
    closingEndsAt: toIsoOrNull(sessionRow.closingEndsAt),
    closedAt: toIsoOrNull(sessionRow.closedAt),
    lastBroadcast: sessionRow.lastBroadcast ?? null,
    rooms: rooms.map((r) => ({
      id: r.id,
      name: r.name,
      sortOrder: r.sortOrder,
      livekitRoomName: r.livekitRoomName,
      assignedIdentities: assignedByRoom.get(r.id) ?? [],
      connectedIdentities: connectedByRoom.get(r.id) ?? [],
      openHelpRequestCount: helpByRoom.get(r.id) ?? 0,
    })),
    participants,
    helpRequests: helpRows.map((h) => ({
      id: h.id,
      roomId: h.breakoutRoomId,
      roomName: roomNameById.get(h.breakoutRoomId) ?? "Зал",
      requesterIdentity: h.requesterIdentity,
      requesterName: h.requesterName,
      status: h.status,
      createdAt: toIso(h.createdAt),
    })),
  };
}

function buildStateDto(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  canManage: boolean,
  session: BreakoutSessionPublicDTO | null,
): BreakoutSessionStateDTO {
  const myIdentity = getActorIdentity(auth);
  const me = session?.participants.find((p) => p.identity === myIdentity);
  return {
    meetingId: callSession.id,
    breakoutRoomsEnabled: callSession.breakoutRoomsEnabled,
    canManage,
    myIdentity,
    myAssignedRoomId: me?.assignedRoomId ?? null,
    myCurrentRoomId: me?.currentRoomId ?? null,
    session,
  };
}

async function emitBreakoutState(
  callSession: CallSessionRow,
  sessionRow?: BreakoutSessionRow | null,
  preloaded?: PreloadedBreakoutState,
): Promise<BreakoutSessionPublicDTO | null> {
  const publicSession = await buildBreakoutSessionPublicDTO(
    callSession,
    sessionRow !== undefined ? sessionRow : await findActiveBreakoutSession(callSession.id),
    preloaded,
  );
  emitToRooms(
    [
      `conversation:${callSession.conversationId}`,
      `meeting:${callSession.id}`,
      `meeting-host:${callSession.id}`,
    ],
    "meeting:breakout_state",
    {
      meetingId: callSession.id,
      breakoutRoomsEnabled: callSession.breakoutRoomsEnabled,
      session: publicSession,
    },
  );
  return publicSession;
}

function scheduleAutoCloseTimer(session: BreakoutSessionRow, callSession: CallSessionRow): void {
  clearSessionTimers(session.id);
  if (session.status !== "open" || !session.autoCloseAt) return;
  nudgeBreakoutReaper(session.autoCloseAt);
  const t = setTimeout(
    () => {
      autoCloseTimers.delete(session.id);
      void (async () => {
        const [[fs], [fc]] = await Promise.all([
          db.select().from(breakoutSessions).where(eq(breakoutSessions.id, session.id)).limit(1),
          db.select().from(callSessions).where(eq(callSessions.id, callSession.id)).limit(1),
        ]);
        if (fs && fc && fs.status === "open")
          await closeBreakoutSessionInternal(fs, fc, {
            immediate: false,
            actorName: "Таймер",
            actorId: null,
            actorRole: "system",
          });
      })().catch((err) => console.error("[breakouts] Auto-close timer failed:", session.id, err));
    },
    Math.max(0, Math.min(session.autoCloseAt.getTime() - Date.now(), MAX_TIMEOUT_MS)),
  );
  t.unref?.();
  autoCloseTimers.set(session.id, t);
}

function scheduleClosingFinalizeTimer(sessionId: string, closingEndsAt: Date): void {
  clearMapTimer(closingFinalizeTimers, sessionId);
  nudgeBreakoutReaper(closingEndsAt);
  const t = setTimeout(
    () => {
      closingFinalizeTimers.delete(sessionId);
      void finalizeBreakoutSessionClose(sessionId).catch((err) =>
        console.error("[breakouts] Closing finalize timer failed:", sessionId, err),
      );
    },
    Math.max(0, Math.min(closingEndsAt.getTime() - Date.now(), MAX_TIMEOUT_MS)),
  );
  t.unref?.();
  closingFinalizeTimers.set(sessionId, t);
}

async function cleanupBreakoutLivekitRooms(roomNames: string[], timeoutMs = 4_000): Promise<void> {
  const uniq = Array.from(new Set(roomNames.filter(Boolean)));
  if (uniq.length === 0) return;
  let timer: NodeJS.Timeout | null = null;
  try {
    await Promise.race([
      Promise.allSettled(
        uniq.map((n) =>
          deleteLivekitRoom(n).catch((err) =>
            console.warn(`[breakouts] Failed to delete LiveKit room ${n}:`, err),
          ),
        ),
      ),
      new Promise<void>((r) => {
        timer = setTimeout(() => {
          console.warn(
            `[breakouts] Timed out after ${timeoutMs}ms cleaning up LiveKit rooms: ${uniq.join(", ")}`,
          );
          r();
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function finalizeBreakoutSessionClose(sessionId: string): Promise<BreakoutSessionRow | null> {
  clearSessionTimers(sessionId);
  const now = new Date();
  const [closed] = await db
    .update(breakoutSessions)
    .set({ status: "closed", closedAt: now, updatedAt: now })
    .where(
      and(
        eq(breakoutSessions.id, sessionId),
        inArray(breakoutSessions.status, ["open", "closing"]),
      ),
    )
    .returning();
  if (!closed) return null;
  const [[callSession], rooms, assignments] = await Promise.all([
    db.select().from(callSessions).where(eq(callSessions.id, closed.callSessionId)).limit(1),
    db.select().from(breakoutRooms).where(eq(breakoutRooms.breakoutSessionId, sessionId)),
    db
      .select()
      .from(breakoutAssignments)
      .where(eq(breakoutAssignments.breakoutSessionId, sessionId)),
  ]);
  const liveLists = await Promise.all(
    rooms.map((r) => listLiveNonAgentParticipants(r.livekitRoomName)),
  );
  const moveIds = new Set<string>(
    assignments.filter((a) => a.currentRoomId !== null).map((a) => a.participantIdentity),
  );
  for (const l of liveLists) for (const p of l) if (isNonAgent(p)) moveIds.add(p.identity);
  await Promise.all(clearSessionAssignmentsAndHelp([sessionId], now));
  if (callSession) {
    emitNullState(callSession);
    emitMoves(
      callSession,
      Array.from(moveIds).map((id) => ({
        targetIdentity: id,
        targetRoomId: null,
        targetRoomName: "Общий зал",
      })),
      true,
      "closed",
    );
  }
  await cleanupBreakoutLivekitRooms(rooms.map((r) => r.livekitRoomName));
  return closed;
}

async function closeBreakoutSessionInternal(
  session: BreakoutSessionRow,
  callSession: CallSessionRow,
  actor: { immediate: boolean; actorName: string; actorId: string | null; actorRole: string },
): Promise<BreakoutSessionPublicDTO | null> {
  if (session.status === "open" && !actor.immediate && session.countdownSeconds > 0) {
    const now = new Date();
    const closingEndsAt = new Date(now.getTime() + session.countdownSeconds * 1000);
    const [closing] = await db
      .update(breakoutSessions)
      .set({ status: "closing", closingStartedAt: now, closingEndsAt, updatedAt: now })
      .where(and(eq(breakoutSessions.id, session.id), eq(breakoutSessions.status, "open")))
      .returning();
    if (!closing) return emitBreakoutState(callSession);
    clearMapTimer(autoCloseTimers, session.id);
    scheduleClosingFinalizeTimer(closing.id, closingEndsAt);
    if (actor.actorRole === "system")
      void recordAuditLog({
        actorId: actor.actorId,
        actorName: actor.actorName,
        actorRole: actor.actorRole,
        action: "breakouts.auto_closing",
        targetType: callSession.kind === "meeting" ? "meeting" : "call",
        targetId: callSession.id,
        summary: `Истёк таймер сессионных залов в «${callSession.title}», запущен обратный отсчёт (${closing.countdownSeconds} сек)`,
        metadata: { breakoutSessionId: closing.id },
      });
    return emitBreakoutState(callSession, closing);
  }
  const closed = await finalizeBreakoutSessionClose(session.id);
  if (closed && actor.actorRole === "system")
    void recordAuditLog({
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: actor.actorRole,
      action: "breakouts.auto_closed",
      targetType: callSession.kind === "meeting" ? "meeting" : "call",
      targetId: callSession.id,
      summary: `Сессионные залы в «${callSession.title}» автоматически закрыты по таймеру`,
      metadata: { breakoutSessionId: closed.id },
    });
  return null;
}

export function computeAutoDistribution(
  participantIdentities: string[],
  roomIds: string[],
  existingCounts?: Map<string, number>,
): Array<{ identity: string; roomId: string }> {
  if (roomIds.length === 0 || participantIdentities.length === 0) return [];
  const counts = new Map<string, number>(
    roomIds.map((id) => [id, Math.max(0, existingCounts?.get(id) ?? 0)]),
  );
  return participantIdentities.map((identity) => {
    let target = roomIds[0]!;
    let min = counts.get(target) ?? 0;
    for (let i = 1; i < roomIds.length; i += 1) {
      const cid = roomIds[i]!;
      const c = counts.get(cid) ?? 0;
      if (c < min) {
        min = c;
        target = cid;
      }
    }
    counts.set(target, min + 1);
    return { identity, roomId: target };
  });
}

export const hasActiveBreakoutSession = (callSessionId: string): Promise<boolean> =>
  db
    .select({ id: breakoutSessions.id })
    .from(breakoutSessions)
    .where(
      and(
        eq(breakoutSessions.callSessionId, callSessionId),
        inArray(breakoutSessions.status, ["open", "closing"]),
      ),
    )
    .limit(1)
    .then((r) => Boolean(r[0]));

export async function cleanupBreakoutsForEndedMeeting(callSessionId: string): Promise<void> {
  clearMapTimer(webhookRefreshTimers, callSessionId);
  const active = await db
    .select()
    .from(breakoutSessions)
    .where(
      and(
        eq(breakoutSessions.callSessionId, callSessionId),
        inArray(breakoutSessions.status, ["draft", "open", "closing"]),
      ),
    );
  if (active.length === 0) return;
  const now = new Date();
  const sIds = active.map((s) => s.id);
  sIds.forEach(clearSessionTimers);
  const [rooms, [callSession]] = await Promise.all([
    db.select().from(breakoutRooms).where(inArray(breakoutRooms.breakoutSessionId, sIds)),
    db.select().from(callSessions).where(eq(callSessions.id, callSessionId)).limit(1),
  ]);
  await Promise.all([
    db
      .update(breakoutSessions)
      .set({ status: "closed", closedAt: now, updatedAt: now })
      .where(inArray(breakoutSessions.id, sIds)),
    ...clearSessionAssignmentsAndHelp(sIds, now),
  ]);
  if (callSession) emitNullState(callSession);
  await cleanupBreakoutLivekitRooms(rooms.map((r) => r.livekitRoomName));
}

export async function closeBreakoutsIfAllRoomsEmpty(
  callSessionId: string,
  finishedRoomName?: string,
): Promise<{
  hadActiveSession: boolean;
  closedSession: boolean;
  mainRoomEmpty: boolean;
  uncertain: boolean;
}> {
  const [[callSession], active] = await Promise.all([
    db.select().from(callSessions).where(eq(callSessions.id, callSessionId)).limit(1),
    findActiveBreakoutSession(callSessionId, ["open", "closing"]),
  ]);
  if (!callSession)
    return { hadActiveSession: false, closedSession: false, mainRoomEmpty: true, uncertain: false };
  const mainCheck =
    finishedRoomName === callSession.livekitRoomName
      ? { ok: true as const, participants: [] }
      : await listLiveNonAgentParticipantsStrict(callSession.livekitRoomName);
  if (!mainCheck.ok)
    return {
      hadActiveSession: Boolean(active),
      closedSession: false,
      mainRoomEmpty: false,
      uncertain: true,
    };
  const mainRoomEmpty = mainCheck.participants.length === 0;
  if (!active)
    return { hadActiveSession: false, closedSession: false, mainRoomEmpty, uncertain: false };
  const rooms = await db
    .select()
    .from(breakoutRooms)
    .where(eq(breakoutRooms.breakoutSessionId, active.id));
  const checks = await Promise.all(
    rooms.map((r) =>
      r.livekitRoomName === finishedRoomName
        ? Promise.resolve({ ok: true as const, participants: [] as LivekitRoomParticipantDTO[] })
        : listLiveNonAgentParticipantsStrict(r.livekitRoomName),
    ),
  );
  if (checks.some((c) => !c.ok))
    return { hadActiveSession: true, closedSession: false, mainRoomEmpty: false, uncertain: true };
  if (mainRoomEmpty && !checks.some((c) => c.ok && c.participants.length > 0)) {
    await finalizeBreakoutSessionClose(active.id);
    return { hadActiveSession: true, closedSession: true, mainRoomEmpty: true, uncertain: false };
  }
  return { hadActiveSession: true, closedSession: false, mainRoomEmpty, uncertain: false };
}

export async function handleBreakoutLivekitParticipantWebhook(
  livekitRoomName: string,
): Promise<void> {
  if (!livekitRoomName) return;
  let target: CallSessionRow | null = null;
  const [roomMatch] = await db
    .select({ callSession: callSessions })
    .from(breakoutRooms)
    .innerJoin(breakoutSessions, eq(breakoutRooms.breakoutSessionId, breakoutSessions.id))
    .innerJoin(callSessions, eq(breakoutRooms.callSessionId, callSessions.id))
    .where(
      and(
        eq(breakoutRooms.livekitRoomName, livekitRoomName),
        inArray(breakoutSessions.status, ["draft", "open", "closing"]),
        ne(callSessions.status, "ended"),
      ),
    )
    .limit(1);
  if (roomMatch) target = roomMatch.callSession;
  else {
    const [m] = await db
      .select()
      .from(callSessions)
      .where(
        and(eq(callSessions.livekitRoomName, livekitRoomName), ne(callSessions.status, "ended")),
      )
      .limit(1);
    if (m && (await findActiveBreakoutSession(m.id))) target = m;
  }
  if (!target) return;
  const callId = target.id;
  clearMapTimer(webhookRefreshTimers, callId);
  const t = setTimeout(() => {
    webhookRefreshTimers.delete(callId);
    void (async () => {
      const [fc] = await db.select().from(callSessions).where(eq(callSessions.id, callId)).limit(1);
      if (!fc || fc.status === "ended") return;
      const active = await findActiveBreakoutSession(fc.id);
      if (active) await emitBreakoutState(fc, active);
    })().catch((err) =>
      console.error("[breakouts] Debounced webhook refresh failed:", callId, err),
    );
  }, WEBHOOK_DEBOUNCE_MS);
  t.unref?.();
  webhookRefreshTimers.set(callId, t);
}

function armBreakoutReaperAt(dueMs: number): void {
  if (reaperStopped) return;
  if (reaperTimer && reaperScheduledDueMs !== null && reaperScheduledDueMs <= dueMs) return;
  if (reaperTimer) {
    clearTimeout(reaperTimer);
    reaperTimer = null;
  }
  reaperScheduledDueMs = dueMs;
  const delayMs = Math.max(0, Math.min(dueMs - Date.now() + 25, MAX_TIMEOUT_MS));
  reaperTimer = setTimeout(() => {
    reaperTimer = null;
    reaperScheduledDueMs = null;
    void runReaperTick();
  }, delayMs);
  reaperTimer.unref?.();
}

function nudgeBreakoutReaper(dueAt?: Date | null): void {
  if (reaperStopped) return;
  if (dueAt) armBreakoutReaperAt(dueAt.getTime());
  else void scheduleNextBreakoutReaper();
}

async function scheduleNextBreakoutReaper(): Promise<void> {
  if (reaperStopped) return;
  try {
    const res = await db.execute(
      sql`SELECT (SELECT min(auto_close_at) FROM breakout_sessions WHERE status = 'open' AND auto_close_at IS NOT NULL) AS next_auto, (SELECT min(closing_ends_at) FROM breakout_sessions WHERE status = 'closing' AND closing_ends_at IS NOT NULL) AS next_close`,
    );
    const row = (res.rows[0] ?? {}) as { next_auto?: unknown; next_close?: unknown };
    const times = [row.next_auto, row.next_close]
      .map((v) => (v ? new Date(String(v)).getTime() : NaN))
      .filter((ms) => Number.isFinite(ms));
    if (times.length === 0) return;
    armBreakoutReaperAt(Math.min(...times));
  } catch {
    /* ignore transient scheduling errors */
  }
}

async function runReaperTick(): Promise<void> {
  if (reaperRunning || reaperStopped) return;
  reaperRunning = true;
  try {
    const now = new Date();
    for (const row of await db
      .select({ session: breakoutSessions, callSession: callSessions })
      .from(breakoutSessions)
      .innerJoin(callSessions, eq(breakoutSessions.callSessionId, callSessions.id))
      .where(
        and(
          eq(breakoutSessions.status, "open"),
          isNotNull(breakoutSessions.autoCloseAt),
          lte(breakoutSessions.autoCloseAt, now),
        ),
      )) {
      await closeBreakoutSessionInternal(row.session, row.callSession, {
        immediate: false,
        actorName: "Таймер",
        actorId: null,
        actorRole: "system",
      }).catch((err) => console.error("[breakouts] Reaper auto-close error:", row.session.id, err));
    }
    for (const row of await db
      .select({ id: breakoutSessions.id })
      .from(breakoutSessions)
      .where(
        and(
          eq(breakoutSessions.status, "closing"),
          isNotNull(breakoutSessions.closingEndsAt),
          lte(breakoutSessions.closingEndsAt, now),
        ),
      )) {
      await finalizeBreakoutSessionClose(row.id).catch((err) =>
        console.error("[breakouts] Reaper finalize-close error:", row.id, err),
      );
    }
  } catch {
    /* ignore transient errors */
  } finally {
    reaperRunning = false;
    await scheduleNextBreakoutReaper();
  }
}

export function startBreakoutTimerReaper(): void {
  reaperStopped = false;
  void scheduleNextBreakoutReaper();
}
export function stopBreakoutTimerReaper(): void {
  reaperStopped = true;
  if (reaperTimer) {
    clearTimeout(reaperTimer);
    reaperTimer = null;
    reaperScheduledDueMs = null;
  }
  for (const map of [autoCloseTimers, closingFinalizeTimers, webhookRefreshTimers]) {
    for (const t of map.values()) clearTimeout(t);
    map.clear();
  }
}

export async function getBreakoutSessionState(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
): Promise<BreakoutSessionStateDTO> {
  const [canManage, active] = await Promise.all([
    auth.kind === "user"
      ? getCallModerationRights(auth, callSession).then((r) => r.canModerate)
      : Promise.resolve(false),
    findActiveBreakoutSession(callSession.id),
  ]);
  return buildStateDto(
    callSession,
    auth,
    canManage,
    await buildBreakoutSessionPublicDTO(callSession, active),
  );
}

export async function setBreakoutRoomsEnabled(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  enabled: boolean,
  opts?: { verifiedModerator?: boolean },
) {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  if (callSession.status === "ended") throw new BreakoutServiceError(409, "Встреча уже завершена");
  if (!enabled) {
    const running = await findActiveBreakoutSession(callSession.id, ["open", "closing"]);
    if (running) await finalizeBreakoutSessionClose(running.id);
  }
  const effectiveCall = (
    await db
      .update(callSessions)
      .set({ breakoutRoomsEnabled: enabled })
      .where(eq(callSessions.id, callSession.id))
      .returning()
  )[0] ?? { ...callSession, breakoutRoomsEnabled: enabled };
  emitRoomUpdated(effectiveCall, effectiveCall.breakoutRoomsEnabled);
  return {
    breakoutRoomsEnabled: effectiveCall.breakoutRoomsEnabled,
    state: buildStateDto(
      effectiveCall,
      userAuth,
      true,
      await emitBreakoutState(effectiveCall, await findActiveBreakoutSession(effectiveCall.id)),
    ),
  };
}

export async function createBreakoutSession(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: CreateBreakoutSessionInput,
  opts?: { verifiedModerator?: boolean },
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  if (callSession.status === "ended") throw new BreakoutServiceError(409, "Встреча уже завершена");
  let preAuto: {
    eligible: string[];
    metaById: Map<string, ParticipantMetadata>;
    liveMain: LivekitRoomParticipantDTO[];
  } | null = null;
  if (input.assignmentMode === "automatic") {
    const liveMain = await listLiveNonAgentParticipants(callSession.livekitRoomName);
    const metaById = await resolveParticipantsMetadata(
      callSession,
      liveMain.map((p) => p.identity),
      new Map(liveMain.map((p) => [p.identity, p])),
      new Map(),
    );
    preAuto = {
      eligible: liveMain
        .map((p) => p.identity)
        .filter((id) => input.includeManagersInAutoAssign || !metaById.get(id)?.isManager),
      metaById,
      liveMain,
    };
  }
  const allowSelfSelect = input.allowSelfSelect ?? input.assignmentMode === "self_select";
  let txRes: {
    effectiveCall: CallSessionRow;
    createdSession: BreakoutSessionRow;
    createdRooms: BreakoutRoomRow[];
    inserted: Array<{ participantIdentity: string; breakoutRoomId: string | null }>;
    insertedRows: BreakoutAssignmentRow[];
    toggledEnabled: boolean;
  };
  try {
    txRes = await db.transaction(async (tx) => {
      const [freshCall] = await tx
        .select()
        .from(callSessions)
        .where(eq(callSessions.id, callSession.id))
        .limit(1)
        .for("update");
      if (!freshCall) throw new BreakoutServiceError(404, "Встреча или звонок не найдены");
      if (freshCall.status === "ended")
        throw new BreakoutServiceError(409, "Встреча уже завершена");
      const existing = await tx
        .select()
        .from(breakoutSessions)
        .where(
          and(
            eq(breakoutSessions.callSessionId, freshCall.id),
            inArray(breakoutSessions.status, ["draft", "open", "closing"]),
          ),
        )
        .for("update");
      if (existing.some((r) => r.status === "open" || r.status === "closing"))
        throw new BreakoutServiceError(409, "Сессионные залы уже открыты");
      for (const draft of existing) {
        clearSessionTimers(draft.id);
        await tx.delete(breakoutSessions).where(eq(breakoutSessions.id, draft.id));
      }
      let effectiveCall = freshCall;
      let toggledEnabled = false;
      if (!freshCall.breakoutRoomsEnabled) {
        const [u] = await tx
          .update(callSessions)
          .set({ breakoutRoomsEnabled: true })
          .where(eq(callSessions.id, freshCall.id))
          .returning();
        if (u) {
          effectiveCall = u;
          toggledEnabled = true;
        }
      }
      const now = new Date();
      const autoCloseAt =
        input.openImmediately && input.durationMinutes
          ? new Date(now.getTime() + input.durationMinutes * 60_000)
          : null;
      const [createdSession] = await tx
        .insert(breakoutSessions)
        .values({
          callSessionId: effectiveCall.id,
          status: input.openImmediately ? "open" : "draft",
          assignmentMode: input.assignmentMode,
          allowSelfSelect,
          allowReturnToMain: input.allowReturnToMain,
          autoMoveParticipants: input.autoMoveParticipants,
          durationMinutes: input.durationMinutes ?? null,
          countdownSeconds: input.countdownSeconds,
          openedAt: input.openImmediately ? now : null,
          autoCloseAt,
          createdById: userAuth.sub,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const createdRooms = await tx
        .insert(breakoutRooms)
        .values(
          Array.from({ length: input.roomCount }, (_, idx) => ({
            breakoutSessionId: createdSession!.id,
            callSessionId: effectiveCall.id,
            name: input.roomNames?.[idx]?.trim() || `Зал ${idx + 1}`,
            sortOrder: idx,
            livekitRoomName: genLkRoomName(effectiveCall.id),
          })),
        )
        .returning();
      const inserted: Array<{ participantIdentity: string; breakoutRoomId: string | null }> = [];
      let insertedRows: BreakoutAssignmentRow[] = [];
      if (preAuto && preAuto.eligible.length > 0) {
        const rows = computeAutoDistribution(
          preAuto.eligible,
          createdRooms.map((r) => r.id),
        ).map(({ identity, roomId }) => {
          const m = preAuto!.metaById.get(identity);
          return {
            breakoutSessionId: createdSession!.id,
            breakoutRoomId: roomId,
            participantIdentity: identity,
            userId: m?.userId ?? null,
            displayName: m?.displayName ?? identity,
            isExternal: m?.isExternal ?? identity.startsWith("guest:"),
            currentRoomId: null,
          };
        });
        if (rows.length > 0) {
          insertedRows = await tx.insert(breakoutAssignments).values(rows).returning();
          rows.forEach((r) => {
            inserted.push({
              participantIdentity: r.participantIdentity,
              breakoutRoomId: r.breakoutRoomId,
            });
          });
        }
      }
      return {
        effectiveCall,
        createdSession: createdSession!,
        createdRooms,
        inserted,
        insertedRows,
        toggledEnabled,
      };
    });
  } catch (err) {
    if (err instanceof BreakoutServiceError) throw err;
    if (pgErrorCode(err) === "23505")
      throw new BreakoutServiceError(409, "Сессия сессионных залов уже существует");
    throw err;
  }
  const { effectiveCall, createdSession, createdRooms, inserted, insertedRows, toggledEnabled } =
    txRes;
  if (toggledEnabled) emitRoomUpdated(effectiveCall, true);
  if (input.openImmediately) scheduleAutoCloseTimer(createdSession, effectiveCall);
  const preloaded: PreloadedBreakoutState = {
    rooms: createdRooms,
    assignments: insertedRows,
    ...(preAuto
      ? {
          live: {
            mainLiveSet: new Set(preAuto.liveMain.map((p) => p.identity)),
            roomLiveLists: createdRooms.map(() => [] as LivekitRoomParticipantDTO[]),
            liveByIdentity: new Map(preAuto.liveMain.map((p) => [p.identity, p])),
          },
        }
      : {}),
  };
  const publicSession = await emitBreakoutState(effectiveCall, createdSession, preloaded);
  if (input.openImmediately) {
    const roomNameById = new Map(createdRooms.map((r) => [r.id, r.name]));
    emitMoves(
      effectiveCall,
      inserted
        .filter((a) => a.breakoutRoomId && roomNameById.has(a.breakoutRoomId))
        .map((a) => ({
          targetIdentity: a.participantIdentity,
          targetRoomId: a.breakoutRoomId,
          targetRoomName: roomNameById.get(a.breakoutRoomId!)!,
        })),
      createdSession.autoMoveParticipants,
      "opened",
    );
  }
  return buildStateDto(effectiveCall, userAuth, true, publicSession);
}

export async function updateBreakoutOptions(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: UpdateBreakoutOptionsInput,
  opts?: { verifiedModerator?: boolean },
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  const session = await requireActiveSession(callSession.id);
  const now = new Date();
  const updates: Partial<typeof breakoutSessions.$inferInsert> = {
    updatedAt: now,
    ...(input.assignmentMode !== undefined
      ? {
          assignmentMode: input.assignmentMode,
          ...(input.allowSelfSelect === undefined && input.assignmentMode === "self_select"
            ? { allowSelfSelect: true }
            : {}),
        }
      : {}),
    ...(input.allowSelfSelect !== undefined ? { allowSelfSelect: input.allowSelfSelect } : {}),
    ...(input.allowReturnToMain !== undefined
      ? { allowReturnToMain: input.allowReturnToMain }
      : {}),
    ...(input.autoMoveParticipants !== undefined
      ? { autoMoveParticipants: input.autoMoveParticipants }
      : {}),
    ...(input.countdownSeconds !== undefined ? { countdownSeconds: input.countdownSeconds } : {}),
    ...(input.durationMinutes !== undefined
      ? {
          durationMinutes: input.durationMinutes,
          ...(session.status === "open"
            ? {
                autoCloseAt:
                  input.durationMinutes === null
                    ? null
                    : new Date(
                        (session.openedAt ?? now).getTime() + input.durationMinutes * 60_000,
                      ),
              }
            : {}),
        }
      : {}),
  };
  const next =
    (
      await db
        .update(breakoutSessions)
        .set(updates)
        .where(eq(breakoutSessions.id, session.id))
        .returning()
    )[0] ?? session;
  if (input.durationMinutes !== undefined && next.status === "open")
    scheduleAutoCloseTimer(next, callSession);
  return buildStateDto(callSession, userAuth, true, await emitBreakoutState(callSession, next));
}

export async function addBreakoutRoom(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: AddBreakoutRoomInput,
  opts?: { verifiedModerator?: boolean },
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  const session = await requireActiveSession(callSession.id);
  const rooms = await db
    .select()
    .from(breakoutRooms)
    .where(eq(breakoutRooms.breakoutSessionId, session.id))
    .orderBy(asc(breakoutRooms.sortOrder), asc(breakoutRooms.createdAt));
  if (rooms.length >= MAX_BREAKOUT_ROOMS)
    throw new BreakoutServiceError(400, `Максимум ${MAX_BREAKOUT_ROOMS} сессионных залов`);
  const existing = new Set(rooms.map((r) => r.name.trim().toLowerCase()));
  let roomName = input.name?.trim();
  if (!roomName) {
    let n = rooms.length + 1;
    while (existing.has(`зал ${n}`)) n += 1;
    roomName = `Зал ${n}`;
  }
  const [insertedRoom] = await db
    .insert(breakoutRooms)
    .values({
      breakoutSessionId: session.id,
      callSessionId: callSession.id,
      name: roomName,
      sortOrder: rooms.reduce((m, r) => Math.max(m, r.sortOrder), -1) + 1,
      livekitRoomName: genLkRoomName(callSession.id),
    })
    .returning();
  return buildStateDto(
    callSession,
    userAuth,
    true,
    await emitBreakoutState(
      callSession,
      session,
      insertedRoom ? { rooms: [...rooms, insertedRoom] } : undefined,
    ),
  );
}

export async function renameBreakoutRoom(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  roomId: string,
  name: string,
  opts?: { verifiedModerator?: boolean },
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  if (!isValidUuid(roomId)) throw new BreakoutServiceError(404, "Сессионный зал не найден");
  const session = await requireActiveSession(callSession.id);
  if (
    !(
      await db
        .update(breakoutRooms)
        .set({ name: name.trim() })
        .where(and(eq(breakoutRooms.id, roomId), eq(breakoutRooms.breakoutSessionId, session.id)))
        .returning()
    )[0]
  )
    throw new BreakoutServiceError(404, "Сессионный зал не найден");
  return buildStateDto(callSession, userAuth, true, await emitBreakoutState(callSession, session));
}

export async function deleteBreakoutRoom(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  roomId: string,
  opts?: { verifiedModerator?: boolean },
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  if (!isValidUuid(roomId)) throw new BreakoutServiceError(404, "Сессионный зал не найден");
  const txRes = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(breakoutSessions)
      .where(
        and(
          eq(breakoutSessions.callSessionId, callSession.id),
          inArray(breakoutSessions.status, ["draft", "open", "closing"]),
        ),
      )
      .orderBy(desc(breakoutSessions.createdAt))
      .limit(1)
      .for("update");
    if (!locked) throw new BreakoutServiceError(404, "Активная сессия сессионных залов не найдена");
    const rooms = await tx
      .select()
      .from(breakoutRooms)
      .where(eq(breakoutRooms.breakoutSessionId, locked.id))
      .for("update");
    const targetRoom = rooms.find((r) => r.id === roomId);
    if (!targetRoom) throw new BreakoutServiceError(404, "Сессионный зал не найден");
    if (rooms.length <= 1)
      throw new BreakoutServiceError(400, "Должен остаться хотя бы один сессионный зал");
    const affected = await tx
      .select({ participantIdentity: breakoutAssignments.participantIdentity })
      .from(breakoutAssignments)
      .where(
        and(
          eq(breakoutAssignments.breakoutSessionId, locked.id),
          eq(breakoutAssignments.currentRoomId, roomId),
        ),
      );
    const now = new Date();
    await Promise.all([
      tx
        .update(breakoutAssignments)
        .set({ breakoutRoomId: null, updatedAt: now })
        .where(
          and(
            eq(breakoutAssignments.breakoutSessionId, locked.id),
            eq(breakoutAssignments.breakoutRoomId, roomId),
          ),
        ),
      tx
        .update(breakoutAssignments)
        .set({ currentRoomId: null, updatedAt: now })
        .where(
          and(
            eq(breakoutAssignments.breakoutSessionId, locked.id),
            eq(breakoutAssignments.currentRoomId, roomId),
          ),
        ),
    ]);
    await tx.delete(breakoutRooms).where(eq(breakoutRooms.id, roomId));
    return { session: locked, targetRoom, affectedIds: affected.map((r) => r.participantIdentity) };
  });
  if (txRes.session.status === "open" || txRes.session.status === "closing") {
    const live = await listLiveNonAgentParticipants(txRes.targetRoom.livekitRoomName);
    emitMoves(
      callSession,
      Array.from(new Set([...txRes.affectedIds, ...live.map((p) => p.identity)])).map((id) => ({
        targetIdentity: id,
        targetRoomId: null,
        targetRoomName: "Общий зал",
      })),
      true,
      "room_deleted",
    );
    await cleanupBreakoutLivekitRooms([txRes.targetRoom.livekitRoomName]);
  }
  return buildStateDto(
    callSession,
    userAuth,
    true,
    await emitBreakoutState(callSession, txRes.session),
  );
}

async function upsertAssignmentsBatchTx(
  sessionId: string,
  items: Array<{ identity: string; roomId: string | null }>,
  existingById: Map<string, BreakoutAssignmentRow>,
  metaById: Map<string, ParticipantMetadata>,
  now: Date,
): Promise<void> {
  if (items.length === 0) return;
  await db
    .insert(breakoutAssignments)
    .values(
      items.map(({ identity, roomId }) => {
        const ex = existingById.get(identity);
        const m = metaById.get(identity);
        return {
          breakoutSessionId: sessionId,
          breakoutRoomId: roomId,
          participantIdentity: identity,
          userId: m?.userId ?? ex?.userId ?? null,
          displayName: m?.displayName ?? ex?.displayName ?? identity,
          isExternal: m?.isExternal ?? ex?.isExternal ?? identity.startsWith("guest:"),
          currentRoomId: null,
          updatedAt: now,
        };
      }),
    )
    .onConflictDoUpdate({
      target: [breakoutAssignments.breakoutSessionId, breakoutAssignments.participantIdentity],
      set: {
        breakoutRoomId: sql`excluded.breakout_room_id`,
        userId: sql`excluded.user_id`,
        displayName: sql`excluded.display_name`,
        isExternal: sql`excluded.is_external`,
        updatedAt: now,
      },
    });
}

export async function assignBreakoutParticipants(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: AssignBreakoutParticipantsInput,
  opts?: { verifiedModerator?: boolean },
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  const session = await requireActiveSession(callSession.id);
  const [rooms, existing] = await loadRoomsAndAssignments(session.id);
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const deduped = new Map<string, string | null>();
  for (const item of input.assignments) {
    if (item.roomId !== null && !roomById.has(item.roomId))
      throw new BreakoutServiceError(400, "Указан несуществующий сессионный зал");
    deduped.set(item.identity, item.roomId);
  }
  const existingById = new Map(existing.map((a) => [a.participantIdentity, a]));
  const livePoll = await pollLiveMainAndRooms(callSession, session, rooms);
  const items = Array.from(deduped.entries()).map(([identity, roomId]) => ({ identity, roomId }));
  await upsertAssignmentsBatchTx(
    session.id,
    items,
    existingById,
    await resolveParticipantsMetadata(
      callSession,
      items.map((i) => i.identity),
      livePoll.liveByIdentity,
      existingById,
    ),
    new Date(),
  );
  const retMoves: MoveItem[] = [];
  const roomMoves: MoveItem[] = [];
  for (const { identity, roomId } of items) {
    if (
      session.status === "open" &&
      roomId !== (existingById.get(identity)?.currentRoomId ?? null)
    ) {
      (roomId === null ? retMoves : roomMoves).push({
        targetIdentity: identity,
        targetRoomId: roomId,
        targetRoomName: roomId === null ? "Общий зал" : (roomById.get(roomId)?.name ?? "Зал"),
      });
    }
  }
  const publicSession = await emitBreakoutState(callSession, session, { rooms, live: livePoll });
  if (retMoves.length && roomMoves.length && session.autoMoveParticipants)
    emitMoves(callSession, [...retMoves, ...roomMoves], true, "reassigned");
  else {
    emitMoves(callSession, retMoves, true, "reassigned");
    emitMoves(callSession, roomMoves, session.autoMoveParticipants, "reassigned");
  }
  return buildStateDto(callSession, userAuth, true, publicSession);
}

export async function autoAssignBreakoutParticipants(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: AutoAssignBreakoutInput,
  opts?: { verifiedModerator?: boolean },
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  const session = await requireActiveSession(callSession.id);
  const [rooms, existing] = await loadRoomsAndAssignments(session.id);
  if (rooms.length === 0) throw new BreakoutServiceError(400, "В сессии нет ни одного зала");
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const existingById = new Map(existing.map((a) => [a.participantIdentity, a]));
  const livePoll = await pollLiveMainAndRooms(callSession, session, rooms);
  const liveIds = Array.from(livePoll.liveByIdentity.keys());
  const metaById = await resolveParticipantsMetadata(
    callSession,
    liveIds,
    livePoll.liveByIdentity,
    existingById,
  );
  const candidates = liveIds.filter(
    (id) =>
      (input.includeManagers || !metaById.get(id)?.isManager) &&
      (!input.onlyUnassigned ||
        !(
          existingById.get(id)?.breakoutRoomId &&
          roomById.has(existingById.get(id)!.breakoutRoomId!)
        )),
  );
  const candSet = new Set(candidates);
  const counts = new Map<string, number>(rooms.map((r) => [r.id, 0]));
  for (const a of existing)
    if (a.breakoutRoomId && roomById.has(a.breakoutRoomId) && !candSet.has(a.participantIdentity))
      counts.set(a.breakoutRoomId, (counts.get(a.breakoutRoomId) ?? 0) + 1);
  const distributed = computeAutoDistribution(
    candidates,
    rooms.map((r) => r.id),
    counts,
  );
  await upsertAssignmentsBatchTx(session.id, distributed, existingById, metaById, new Date());
  const publicSession = await emitBreakoutState(callSession, session, { rooms, live: livePoll });
  emitMoves(
    callSession,
    distributed
      .filter(
        ({ identity, roomId }) =>
          session.status === "open" &&
          roomId !== (existingById.get(identity)?.currentRoomId ?? null),
      )
      .map(({ identity, roomId }) => ({
        targetIdentity: identity,
        targetRoomId: roomId,
        targetRoomName: roomById.get(roomId)?.name ?? "Зал",
      })),
    session.autoMoveParticipants,
    "reassigned",
  );
  return buildStateDto(callSession, userAuth, true, publicSession);
}

export async function openBreakoutSession(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  opts?: { verifiedModerator?: boolean },
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  const session = await requireActiveSession(
    callSession.id,
    undefined,
    404,
    "Черновик сессионных залов не найден",
  );
  if (session.status === "open" || session.status === "closing")
    throw new BreakoutServiceError(409, "Сессионные залы уже открыты");
  const now = new Date();
  const autoCloseAt = session.durationMinutes
    ? new Date(now.getTime() + session.durationMinutes * 60_000)
    : null;
  const [opened] = await db
    .update(breakoutSessions)
    .set({ status: "open", openedAt: now, autoCloseAt, updatedAt: now })
    .where(and(eq(breakoutSessions.id, session.id), eq(breakoutSessions.status, "draft")))
    .returning();
  if (!opened) throw new BreakoutServiceError(409, "Сессионные залы уже открыты или закрыты");
  scheduleAutoCloseTimer(opened, callSession);
  const [rooms, assignments] = await loadRoomsAndAssignments(opened.id);
  const nameById = new Map(rooms.map((r) => [r.id, r.name]));
  const publicSession = await emitBreakoutState(callSession, opened, { rooms, assignments });
  emitMoves(
    callSession,
    assignments
      .filter(
        (a) =>
          a.breakoutRoomId &&
          a.currentRoomId !== a.breakoutRoomId &&
          nameById.has(a.breakoutRoomId),
      )
      .map((a) => ({
        targetIdentity: a.participantIdentity,
        targetRoomId: a.breakoutRoomId,
        targetRoomName: nameById.get(a.breakoutRoomId!)!,
      })),
    opened.autoMoveParticipants,
    "opened",
  );
  return buildStateDto(callSession, userAuth, true, publicSession);
}

export async function closeBreakoutSession(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: CloseBreakoutSessionInput,
  opts?: { verifiedModerator?: boolean },
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  const session = await requireActiveSession(callSession.id);
  if (session.status === "draft")
    throw new BreakoutServiceError(409, "Сессионные залы ещё не открыты");
  return buildStateDto(
    callSession,
    userAuth,
    true,
    await closeBreakoutSessionInternal(session, callSession, {
      immediate: input.immediate,
      actorName: userAuth.displayName,
      actorId: userAuth.sub,
      actorRole: userAuth.role,
    }),
  );
}

export async function joinBreakoutRoom(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  roomId: string | null,
): Promise<BreakoutJoinTokenResponse> {
  if (callSession.status === "ended") throw new BreakoutServiceError(409, "Встреча уже завершена");
  const identity = getActorIdentity(auth);
  let displayName = auth.displayName;
  let avatarUrl: string | null = null;
  let isExternal = auth.kind === "guest";
  let canManage = false;
  if (auth.kind === "user") {
    const [rights, [u]] = await Promise.all([
      getCallModerationRights(auth, callSession),
      db
        .select({ displayName: users.displayName, avatarUrl: users.avatarUrl, role: users.role })
        .from(users)
        .where(eq(users.id, auth.sub))
        .limit(1),
    ]);
    canManage = rights.canModerate;
    if (u) {
      displayName = u.displayName;
      avatarUrl = u.avatarUrl ?? null;
      isExternal = u.role === "guest";
    }
  }
  const active = await findActiveBreakoutSession(callSession.id, ["open", "closing"]);
  const now = new Date();
  let targetLkRoom = callSession.livekitRoomName;
  let roomName = "Общий зал";
  let isMainRoom = true;
  if (roomId === null) {
    if (active) {
      const [my] = await db
        .select()
        .from(breakoutAssignments)
        .where(
          and(
            eq(breakoutAssignments.breakoutSessionId, active.id),
            eq(breakoutAssignments.participantIdentity, identity),
          ),
        )
        .limit(1);
      if (
        active.status === "open" &&
        !canManage &&
        !active.allowReturnToMain &&
        my?.currentRoomId != null
      )
        throw new BreakoutServiceError(
          403,
          "Возврат в общий зал отключён настройками организатора",
        );
      if (my)
        await db
          .update(breakoutAssignments)
          .set({ currentRoomId: null, updatedAt: now })
          .where(eq(breakoutAssignments.id, my.id));
    }
  } else {
    if (!active)
      throw (await findActiveBreakoutSession(callSession.id, ["draft"]))
        ? new BreakoutServiceError(409, "Сессионные залы ещё не открыты")
        : new BreakoutServiceError(404, "Нет открытых сессионных залов");
    const [[room], [my]] = await Promise.all([
      db
        .select()
        .from(breakoutRooms)
        .where(and(eq(breakoutRooms.id, roomId), eq(breakoutRooms.breakoutSessionId, active.id)))
        .limit(1),
      db
        .select()
        .from(breakoutAssignments)
        .where(
          and(
            eq(breakoutAssignments.breakoutSessionId, active.id),
            eq(breakoutAssignments.participantIdentity, identity),
          ),
        )
        .limit(1),
    ]);
    if (!room) throw new BreakoutServiceError(404, "Сессионный зал не найден");
    if (!canManage && !active.allowSelfSelect && my?.breakoutRoomId !== roomId)
      throw new BreakoutServiceError(403, "Нет доступа к этому залу");
    await db
      .insert(breakoutAssignments)
      .values({
        breakoutSessionId: active.id,
        breakoutRoomId: my?.breakoutRoomId ?? null,
        participantIdentity: identity,
        userId: auth.kind === "user" ? auth.sub : null,
        displayName,
        isExternal,
        currentRoomId: roomId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [breakoutAssignments.breakoutSessionId, breakoutAssignments.participantIdentity],
        set: { currentRoomId: roomId, displayName, isExternal, updatedAt: now },
      });
    if (canManage) {
      for (const hr of await db
        .update(breakoutHelpRequests)
        .set({
          status: "resolved",
          resolvedById: auth.kind === "user" ? auth.sub : null,
          resolvedAt: now,
        })
        .where(
          and(
            eq(breakoutHelpRequests.breakoutSessionId, active.id),
            eq(breakoutHelpRequests.breakoutRoomId, roomId),
            eq(breakoutHelpRequests.status, "open"),
          ),
        )
        .returning()) {
        emitHelpResolved(callSession, hr.id, roomId, displayName);
      }
    }
    targetLkRoom = room.livekitRoomName;
    roomName = room.name;
    isMainRoom = false;
  }
  const token = await createLivekitParticipantToken({
    roomName: targetLkRoom,
    identity,
    name: displayName,
    isExternal,
    avatarUrl,
  });
  if (active) void emitBreakoutState(callSession, active).catch(() => {});
  return {
    meetingId: callSession.id,
    roomId,
    roomName,
    isMainRoom,
    livekit: { url: env.LIVEKIT_PUBLIC_URL, roomName: targetLkRoom, token },
    participant: { identity, displayName, isExternal },
  };
}

export async function broadcastToBreakoutRooms(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  message: string,
  opts?: { verifiedModerator?: boolean },
): Promise<{ broadcast: BreakoutBroadcastDTO; state: BreakoutSessionStateDTO }> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  const session = await requireActiveSession(
    callSession.id,
    ["open", "closing"],
    409,
    "Нет открытых сессионных залов",
  );
  const now = new Date();
  const broadcast: BreakoutBroadcastDTO = {
    id: randomUUID(),
    message: message.trim(),
    senderName: userAuth.displayName,
    senderIdentity: getActorIdentity(userAuth),
    sentAt: now.toISOString(),
  };
  const [updated] = await db
    .update(breakoutSessions)
    .set({ lastBroadcast: broadcast, updatedAt: now })
    .where(eq(breakoutSessions.id, session.id))
    .returning();
  emitToRooms(
    [`conversation:${callSession.conversationId}`, `meeting:${callSession.id}`],
    "meeting:breakout_broadcast",
    { meetingId: callSession.id, broadcast },
  );
  return {
    broadcast,
    state: buildStateDto(
      callSession,
      userAuth,
      true,
      await emitBreakoutState(callSession, updated ?? session),
    ),
  };
}

export async function requestBreakoutHelp(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  roomId?: string,
): Promise<BreakoutHelpRequestDTO> {
  if (callSession.status === "ended") throw new BreakoutServiceError(409, "Встреча уже завершена");
  const session = await requireActiveSession(
    callSession.id,
    ["open", "closing"],
    409,
    "Нет открытых сессионных залов",
  );
  const identity = getActorIdentity(auth);
  const [rooms, [assignment]] = await Promise.all([
    db.select().from(breakoutRooms).where(eq(breakoutRooms.breakoutSessionId, session.id)),
    db
      .select()
      .from(breakoutAssignments)
      .where(
        and(
          eq(breakoutAssignments.breakoutSessionId, session.id),
          eq(breakoutAssignments.participantIdentity, identity),
        ),
      )
      .limit(1),
  ]);
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  let targetRoom: BreakoutRoomRow | undefined;
  if (roomId) {
    const req = roomById.get(roomId);
    if (!req) throw new BreakoutServiceError(404, "Сессионный зал не найден");
    if (
      assignment?.currentRoomId === roomId ||
      (await listLiveNonAgentParticipants(req.livekitRoomName)).some((p) => p.identity === identity)
    )
      targetRoom = req;
    else throw new BreakoutServiceError(400, "Вы не находитесь в этом сессионном зале");
  } else if (assignment?.currentRoomId && roomById.has(assignment.currentRoomId))
    targetRoom = roomById.get(assignment.currentRoomId);
  else {
    const idx = (
      await Promise.all(rooms.map((r) => listLiveNonAgentParticipants(r.livekitRoomName)))
    ).findIndex((l) => l.some((p) => p.identity === identity));
    if (idx >= 0) targetRoom = rooms[idx];
  }
  if (!targetRoom)
    throw new BreakoutServiceError(400, "Позвать организатора можно только из сессионного зала");
  const toHelp = (h: typeof breakoutHelpRequests.$inferSelect): BreakoutHelpRequestDTO => ({
    id: h.id,
    roomId: targetRoom!.id,
    roomName: targetRoom!.name,
    requesterIdentity: h.requesterIdentity,
    requesterName: h.requesterName,
    status: h.status,
    createdAt: toIso(h.createdAt),
  });
  const [existing] = await db
    .select()
    .from(breakoutHelpRequests)
    .where(
      and(
        eq(breakoutHelpRequests.breakoutSessionId, session.id),
        eq(breakoutHelpRequests.breakoutRoomId, targetRoom.id),
        eq(breakoutHelpRequests.status, "open"),
      ),
    )
    .limit(1);
  if (existing) return toHelp(existing);
  const [inserted] = await db
    .insert(breakoutHelpRequests)
    .values({
      breakoutSessionId: session.id,
      breakoutRoomId: targetRoom.id,
      requesterIdentity: identity,
      requesterName: auth.displayName,
      status: "open",
    })
    .returning();
  const dto = toHelp(inserted!);
  emitToRooms([`meeting-host:${callSession.id}`], "meeting:breakout_help_requested", {
    meetingId: callSession.id,
    request: dto,
  });
  await emitBreakoutState(callSession, session);
  return dto;
}

export async function resolveBreakoutHelp(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  requestId: string,
  opts?: { verifiedModerator?: boolean },
): Promise<{ ok: true; requestId: string; roomId: string }> {
  const userAuth = await requireModeratorRights(callSession, auth, opts?.verifiedModerator);
  if (!isValidUuid(requestId)) throw new BreakoutServiceError(404, "Запрос о помощи не найден");
  const [match] = await db
    .select({ help: breakoutHelpRequests })
    .from(breakoutHelpRequests)
    .innerJoin(breakoutSessions, eq(breakoutHelpRequests.breakoutSessionId, breakoutSessions.id))
    .where(
      and(
        eq(breakoutHelpRequests.id, requestId),
        eq(breakoutSessions.callSessionId, callSession.id),
      ),
    )
    .limit(1);
  if (!match) throw new BreakoutServiceError(404, "Запрос о помощи не найден");
  const [resolved] = await db
    .update(breakoutHelpRequests)
    .set({ status: "resolved", resolvedById: userAuth.sub, resolvedAt: new Date() })
    .where(and(eq(breakoutHelpRequests.id, requestId), eq(breakoutHelpRequests.status, "open")))
    .returning();
  if (resolved)
    emitHelpResolved(callSession, resolved.id, resolved.breakoutRoomId, userAuth.displayName);
  const active = await findActiveBreakoutSession(callSession.id);
  if (active) await emitBreakoutState(callSession, active);
  return { ok: true, requestId: match.help.id, roomId: match.help.breakoutRoomId };
}
