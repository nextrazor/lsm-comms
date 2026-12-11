import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, lte, ne } from "drizzle-orm";
import type {
  AddBreakoutRoomInput,
  AssignBreakoutParticipantsInput,
  AutoAssignBreakoutInput,
  BreakoutBroadcastDTO,
  BreakoutHelpRequestDTO,
  BreakoutJoinTokenResponse,
  BreakoutParticipantDTO,
  BreakoutRoomDTO,
  BreakoutSessionPublicDTO,
  BreakoutSessionStateDTO,
  CloseBreakoutSessionInput,
  CreateBreakoutSessionInput,
  ServerToClientEvents,
  UpdateBreakoutOptionsInput,
  UserRole,
} from "@lsm/shared";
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
import { getSocketServer } from "../realtime/socket.js";
import { recordAuditLog } from "./audit.js";
import type { GuestTokenPayload, UserTokenPayload } from "./auth.js";
import {
  createLivekitParticipantToken,
  deleteLivekitRoom,
  listLivekitParticipantsStrict,
  type LivekitRoomParticipantDTO,
} from "./livekit.js";
import { extractUserIdFromIdentity, getCallModerationRights } from "./meeting-security.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BREAKOUT_ROOMS = 20;
const REAPER_INTERVAL_MS = 5_000;
const WEBHOOK_DEBOUNCE_MS = 350;
const ROOM_TRANSITION_GRACE_MS = 5_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

export type CallSessionRow = typeof callSessions.$inferSelect;
type BreakoutSessionRow = typeof breakoutSessions.$inferSelect;
type BreakoutRoomRow = typeof breakoutRooms.$inferSelect;
type BreakoutAssignmentRow = typeof breakoutAssignments.$inferSelect;

export class BreakoutServiceError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "BreakoutServiceError";
    this.statusCode = statusCode;
  }
}

const autoCloseTimers = new Map<string, NodeJS.Timeout>();
const closingFinalizeTimers = new Map<string, NodeJS.Timeout>();
const webhookRefreshTimers = new Map<string, NodeJS.Timeout>();
let reaperTimer: NodeJS.Timeout | null = null;
let reaperRunning = false;

function clearSessionTimers(sessionId: string): void {
  const autoTimer = autoCloseTimers.get(sessionId);
  if (autoTimer) {
    clearTimeout(autoTimer);
    autoCloseTimers.delete(sessionId);
  }
  const closingTimer = closingFinalizeTimers.get(sessionId);
  if (closingTimer) {
    clearTimeout(closingTimer);
    closingFinalizeTimers.delete(sessionId);
  }
}

function clearWebhookRefreshTimer(callSessionId: string): void {
  const timer = webhookRefreshTimers.get(callSessionId);
  if (timer) {
    clearTimeout(timer);
    webhookRefreshTimers.delete(callSessionId);
  }
}

function emitToRooms<E extends keyof ServerToClientEvents>(
  rooms: string[],
  event: E,
  ...args: Parameters<ServerToClientEvents[E]>
): void {
  const io = getSocketServer();
  if (!io || rooms.length === 0) return;

  let broadcaster = io.to(rooms[0]!);
  for (let i = 1; i < rooms.length; i += 1) {
    broadcaster = broadcaster.to(rooms[i]!);
  }
  broadcaster.emit(event, ...args);
}

function getActorIdentity(auth: UserTokenPayload | GuestTokenPayload): string {
  return auth.kind === "guest" ? auth.sub : `user:${auth.sub}`;
}

function isNonAgentParticipant(participant: LivekitRoomParticipantDTO): boolean {
  return !participant.identity.startsWith("agent:") && !participant.isAiAgent;
}

function generateLivekitBreakoutRoomName(callSessionId: string): string {
  return `lsm-bo-${callSessionId.slice(0, 8)}-${randomBytes(4).toString("hex")}`;
}

async function requireModeratorRights(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
): Promise<UserTokenPayload> {
  if (auth.kind !== "user") {
    throw new BreakoutServiceError(403, "Управление сессионными залами доступно только организатору или модератору");
  }
  const rights = await getCallModerationRights(auth, callSession);
  if (!rights.canModerate) {
    throw new BreakoutServiceError(403, "Управление сессионными залами доступно только организатору или модератору");
  }
  return auth;
}

async function findActiveBreakoutSession(
  callSessionId: string,
  statuses: Array<"draft" | "open" | "closing"> = ["draft", "open", "closing"],
): Promise<BreakoutSessionRow | null> {
  const [row] = await db
    .select()
    .from(breakoutSessions)
    .where(
      and(
        eq(breakoutSessions.callSessionId, callSessionId),
        inArray(breakoutSessions.status, statuses),
      ),
    )
    .orderBy(desc(breakoutSessions.createdAt))
    .limit(1);
  return row ?? null;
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
  liveByIdentity: Map<string, LivekitRoomParticipantDTO>,
  assignmentByIdentity: Map<string, BreakoutAssignmentRow>,
): Promise<Map<string, ParticipantMetadata>> {
  const uniqueIdentities = Array.from(new Set(identities));
  const userIds = new Set<string>();

  for (const identity of uniqueIdentities) {
    const uid =
      assignmentByIdentity.get(identity)?.userId ?? extractUserIdFromIdentity(identity);
    if (uid && UUID_REGEX.test(uid)) {
      userIds.add(uid);
    }
  }

  const userIdList = Array.from(userIds);
  const [userRows, meetingPartRows, convMemberRows] = await Promise.all([
    userIdList.length > 0
      ? db
          .select({
            id: users.id,
            displayName: users.displayName,
            avatarUrl: users.avatarUrl,
            role: users.role,
          })
          .from(users)
          .where(inArray(users.id, userIdList))
      : Promise.resolve([]),
    userIdList.length > 0
      ? db
          .select({
            userId: meetingParticipants.userId,
            role: meetingParticipants.role,
          })
          .from(meetingParticipants)
          .where(
            and(
              eq(meetingParticipants.callSessionId, callSession.id),
              inArray(meetingParticipants.userId, userIdList),
            ),
          )
      : Promise.resolve([]),
    callSession.kind === "direct_call" && userIdList.length > 0
      ? db
          .select({
            userId: conversationMembers.userId,
            role: conversationMembers.role,
          })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, callSession.conversationId),
              inArray(conversationMembers.userId, userIdList),
            ),
          )
      : Promise.resolve([]),
  ]);

  const userById = new Map<
    string,
    { id: string; displayName: string; avatarUrl: string | null; role: UserRole }
  >(userRows.map((u) => [u.id, u]));
  const meetingRoleByUserId = new Map(meetingPartRows.map((r) => [r.userId, r.role]));
  const convRoleByUserId = new Map(convMemberRows.map((r) => [r.userId, r.role]));

  const result = new Map<string, ParticipantMetadata>();
  for (const identity of uniqueIdentities) {
    const live = liveByIdentity.get(identity);
    const assignment = assignmentByIdentity.get(identity);
    const userId = assignment?.userId ?? extractUserIdFromIdentity(identity);
    const userRow = userId ? userById.get(userId) : undefined;

    const isExternal =
      identity.startsWith("guest:") ||
      userRow?.role === "guest" ||
      Boolean(live?.isExternal) ||
      Boolean(assignment?.isExternal);

    let isManager = false;
    if (userId && !identity.startsWith("guest:")) {
      const mRole = meetingRoleByUserId.get(userId);
      const cRole = convRoleByUserId.get(userId);
      if (userRow?.role === "guest" || userRow?.role === "ai_agent") {
        isManager = false;
      } else if (
        userRow?.role === "admin" ||
        (Boolean(callSession.createdById) && callSession.createdById === userId) ||
        mRole === "organizer" ||
        mRole === "moderator" ||
        (callSession.kind === "direct_call" &&
          (cRole === "owner" || cRole === "admin" || cRole === "moderator"))
      ) {
        isManager = true;
      }
    }

    result.set(identity, {
      userId: userId ?? null,
      displayName: userRow?.displayName ?? live?.name ?? assignment?.displayName ?? identity,
      avatarUrl: userRow?.avatarUrl ?? null,
      isExternal,
      isManager,
    });
  }

  return result;
}

export async function listLiveNonAgentParticipantsStrict(
  roomName: string,
): Promise<
  { ok: true; participants: LivekitRoomParticipantDTO[] } | { ok: false; participants: null }
> {
  try {
    const res = await listLivekitParticipantsStrict(roomName);
    if (!res.exists) {
      return { ok: true, participants: [] };
    }
    return { ok: true, participants: res.participants.filter(isNonAgentParticipant) };
  } catch (err) {
    console.warn(`[breakouts] Failed to list LiveKit participants for room ${roomName}:`, err);
    return { ok: false, participants: null };
  }
}

async function listLiveNonAgentParticipants(
  roomName: string,
): Promise<LivekitRoomParticipantDTO[]> {
  const res = await listLiveNonAgentParticipantsStrict(roomName);
  return res.ok ? res.participants : [];
}

async function buildBreakoutSessionPublicDTO(
  callSession: CallSessionRow,
  sessionRow: BreakoutSessionRow | null,
): Promise<BreakoutSessionPublicDTO | null> {
  if (!sessionRow) {
    return null;
  }

  const [rooms, assignments, helpRows] = await Promise.all([
    db
      .select()
      .from(breakoutRooms)
      .where(eq(breakoutRooms.breakoutSessionId, sessionRow.id))
      .orderBy(asc(breakoutRooms.sortOrder), asc(breakoutRooms.createdAt)),
    db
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

  const shouldPollRooms = sessionRow.status === "open" || sessionRow.status === "closing";
  const [mainLive, roomLiveLists] = await Promise.all([
    listLiveNonAgentParticipants(callSession.livekitRoomName),
    shouldPollRooms
      ? Promise.all(rooms.map((room) => listLiveNonAgentParticipants(room.livekitRoomName)))
      : Promise.resolve(rooms.map(() => [] as LivekitRoomParticipantDTO[])),
  ]);

  const roomIdsSet = new Set(rooms.map((r) => r.id));
  const roomNameById = new Map(rooms.map((r) => [r.id, r.name]));
  const assignmentByIdentity = new Map(assignments.map((a) => [a.participantIdentity, a]));
  const liveByIdentity = new Map<string, LivekitRoomParticipantDTO>();
  const mainLiveSet = new Set<string>();
  const liveRoomIdsByIdentity = new Map<string, string[]>();
  const connectedIdentitiesByRoom = new Map<string, string[]>();

  for (const p of mainLive) {
    mainLiveSet.add(p.identity);
    liveByIdentity.set(p.identity, p);
  }

  rooms.forEach((room, index) => {
    const liveInRoom = roomLiveLists[index] ?? [];
    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const p of liveInRoom) {
      if (!seen.has(p.identity)) {
        seen.add(p.identity);
        uniqueIds.push(p.identity);
      }
      liveByIdentity.set(p.identity, p);
      const list = liveRoomIdsByIdentity.get(p.identity) ?? [];
      if (!list.includes(room.id)) {
        list.push(room.id);
        liveRoomIdsByIdentity.set(p.identity, list);
      }
    }
    connectedIdentitiesByRoom.set(room.id, uniqueIds);
  });

  const trackedIdentities = new Set<string>(liveByIdentity.keys());
  for (const a of assignments) {
    if (
      (a.breakoutRoomId && roomIdsSet.has(a.breakoutRoomId)) ||
      (a.currentRoomId && roomIdsSet.has(a.currentRoomId))
    ) {
      trackedIdentities.add(a.participantIdentity);
    }
  }

  const allIdentities = Array.from(trackedIdentities);
  const metadataByIdentity = await resolveParticipantsMetadata(
    callSession,
    allIdentities,
    liveByIdentity,
    assignmentByIdentity,
  );

  const nowMs = Date.now();
  const participants: BreakoutParticipantDTO[] = allIdentities.map((identity) => {
    const meta = metadataByIdentity.get(identity)!;
    const assignment = assignmentByIdentity.get(identity);
    const assignedRoomId =
      assignment?.breakoutRoomId && roomIdsSet.has(assignment.breakoutRoomId)
        ? assignment.breakoutRoomId
        : null;
    const persistedCurrentRoomId =
      assignment?.currentRoomId && roomIdsSet.has(assignment.currentRoomId)
        ? assignment.currentRoomId
        : null;

    const liveInMain = mainLiveSet.has(identity);
    const liveRooms = liveRoomIdsByIdentity.get(identity) ?? [];
    const isConnected = liveInMain || liveRooms.length > 0;

    let currentRoomId: string | null = null;
    if (assignment) {
      const withinTransitionGrace =
        nowMs - assignment.updatedAt.getTime() < ROOM_TRANSITION_GRACE_MS;

      if (persistedCurrentRoomId !== null) {
        if (liveRooms.includes(persistedCurrentRoomId)) {
          currentRoomId = persistedCurrentRoomId;
        } else if (!isConnected || withinTransitionGrace) {
          currentRoomId = persistedCurrentRoomId;
        } else {
          currentRoomId = liveRooms[0] ?? null;
        }
      } else if (liveInMain) {
        currentRoomId = null;
      } else if (liveRooms.length > 0) {
        currentRoomId = withinTransitionGrace ? null : (liveRooms[0] ?? null);
      } else {
        currentRoomId = null;
      }
    } else {
      currentRoomId = liveRooms[0] ?? null;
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
      isConnected,
    };
  });

  participants.sort((a, b) => a.displayName.localeCompare(b.displayName, "ru"));

  const assignedIdentitiesByRoom = new Map<string, string[]>();
  for (const a of assignments) {
    if (a.breakoutRoomId && roomIdsSet.has(a.breakoutRoomId)) {
      const list = assignedIdentitiesByRoom.get(a.breakoutRoomId) ?? [];
      list.push(a.participantIdentity);
      assignedIdentitiesByRoom.set(a.breakoutRoomId, list);
    }
  }

  const openHelpCountByRoom = new Map<string, number>();
  for (const h of helpRows) {
    openHelpCountByRoom.set(
      h.breakoutRoomId,
      (openHelpCountByRoom.get(h.breakoutRoomId) ?? 0) + 1,
    );
  }

  const roomDtos: BreakoutRoomDTO[] = rooms.map((room) => ({
    id: room.id,
    name: room.name,
    sortOrder: room.sortOrder,
    livekitRoomName: room.livekitRoomName,
    assignedIdentities: assignedIdentitiesByRoom.get(room.id) ?? [],
    connectedIdentities: connectedIdentitiesByRoom.get(room.id) ?? [],
    openHelpRequestCount: openHelpCountByRoom.get(room.id) ?? 0,
  }));

  const helpDtos: BreakoutHelpRequestDTO[] = helpRows.map((h) => ({
    id: h.id,
    roomId: h.breakoutRoomId,
    roomName: roomNameById.get(h.breakoutRoomId) ?? "Зал",
    requesterIdentity: h.requesterIdentity,
    requesterName: h.requesterName,
    status: h.status,
    createdAt: h.createdAt.toISOString(),
  }));

  return {
    id: sessionRow.id,
    status: sessionRow.status,
    assignmentMode: sessionRow.assignmentMode,
    allowSelfSelect: sessionRow.allowSelfSelect,
    allowReturnToMain: sessionRow.allowReturnToMain,
    autoMoveParticipants: sessionRow.autoMoveParticipants,
    durationMinutes: sessionRow.durationMinutes,
    countdownSeconds: sessionRow.countdownSeconds,
    openedAt: sessionRow.openedAt ? sessionRow.openedAt.toISOString() : null,
    autoCloseAt: sessionRow.autoCloseAt ? sessionRow.autoCloseAt.toISOString() : null,
    closingStartedAt: sessionRow.closingStartedAt
      ? sessionRow.closingStartedAt.toISOString()
      : null,
    closingEndsAt: sessionRow.closingEndsAt ? sessionRow.closingEndsAt.toISOString() : null,
    closedAt: sessionRow.closedAt ? sessionRow.closedAt.toISOString() : null,
    lastBroadcast: sessionRow.lastBroadcast ?? null,
    rooms: roomDtos,
    participants,
    helpRequests: helpDtos,
  };
}

function buildStateFromPublicDto(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  canManage: boolean,
  publicSession: BreakoutSessionPublicDTO | null,
): BreakoutSessionStateDTO {
  const myIdentity = getActorIdentity(auth);
  const me = publicSession?.participants.find((p) => p.identity === myIdentity);
  return {
    meetingId: callSession.id,
    breakoutRoomsEnabled: callSession.breakoutRoomsEnabled,
    canManage,
    myIdentity,
    myAssignedRoomId: me?.assignedRoomId ?? null,
    myCurrentRoomId: me?.currentRoomId ?? null,
    session: publicSession,
  };
}

async function emitBreakoutState(
  callSession: CallSessionRow,
  sessionRow?: BreakoutSessionRow | null,
): Promise<BreakoutSessionPublicDTO | null> {
  const activeSession =
    sessionRow !== undefined ? sessionRow : await findActiveBreakoutSession(callSession.id);
  const publicSession = await buildBreakoutSessionPublicDTO(callSession, activeSession);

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

function scheduleAutoCloseTimer(
  session: BreakoutSessionRow,
  callSession: CallSessionRow,
): void {
  clearSessionTimers(session.id);
  if (session.status !== "open" || !session.autoCloseAt) {
    return;
  }

  const delayMs = Math.max(0, Math.min(session.autoCloseAt.getTime() - Date.now(), MAX_TIMEOUT_MS));
  const timer = setTimeout(() => {
    autoCloseTimers.delete(session.id);
    void (async () => {
      const [freshSession] = await db
        .select()
        .from(breakoutSessions)
        .where(eq(breakoutSessions.id, session.id))
        .limit(1);
      const [freshCall] = await db
        .select()
        .from(callSessions)
        .where(eq(callSessions.id, callSession.id))
        .limit(1);
      if (!freshSession || !freshCall || freshSession.status !== "open") return;
      await closeBreakoutSessionInternal(freshSession, freshCall, {
        immediate: false,
        actorName: "Таймер",
        actorId: null,
        actorRole: "system",
      });
    })().catch((err) => {
      console.error("[breakouts] Auto-close timer failed:", session.id, err);
    });
  }, delayMs);
  timer.unref?.();
  autoCloseTimers.set(session.id, timer);
}

function scheduleClosingFinalizeTimer(sessionId: string, closingEndsAt: Date): void {
  const existing = closingFinalizeTimers.get(sessionId);
  if (existing) {
    clearTimeout(existing);
    closingFinalizeTimers.delete(sessionId);
  }

  const delayMs = Math.max(0, Math.min(closingEndsAt.getTime() - Date.now(), MAX_TIMEOUT_MS));
  const timer = setTimeout(() => {
    closingFinalizeTimers.delete(sessionId);
    void finalizeBreakoutSessionClose(sessionId, "closed").catch((err) => {
      console.error("[breakouts] Closing finalize timer failed:", sessionId, err);
    });
  }, delayMs);
  timer.unref?.();
  closingFinalizeTimers.set(sessionId, timer);
}

async function openBreakoutSessionInternal(
  session: BreakoutSessionRow,
  callSession: CallSessionRow,
): Promise<BreakoutSessionPublicDTO | null> {
  const now = new Date();
  const autoCloseAt = session.durationMinutes
    ? new Date(now.getTime() + session.durationMinutes * 60_000)
    : null;

  const [opened] = await db
    .update(breakoutSessions)
    .set({
      status: "open",
      openedAt: now,
      autoCloseAt,
      updatedAt: now,
    })
    .where(and(eq(breakoutSessions.id, session.id), eq(breakoutSessions.status, "draft")))
    .returning();

  if (!opened) {
    throw new BreakoutServiceError(409, "Сессионные залы уже открыты или закрыты");
  }

  scheduleAutoCloseTimer(opened, callSession);

  const [rooms, assignments] = await Promise.all([
    db
      .select()
      .from(breakoutRooms)
      .where(eq(breakoutRooms.breakoutSessionId, opened.id))
      .orderBy(asc(breakoutRooms.sortOrder), asc(breakoutRooms.createdAt)),
    db
      .select()
      .from(breakoutAssignments)
      .where(eq(breakoutAssignments.breakoutSessionId, opened.id)),
  ]);

  const roomNameById = new Map(rooms.map((r) => [r.id, r.name]));
  const moves: Array<{
    targetIdentity: string;
    targetRoomId: string | null;
    targetRoomName: string;
  }> = [];

  for (const a of assignments) {
    if (a.breakoutRoomId && a.currentRoomId !== a.breakoutRoomId && roomNameById.has(a.breakoutRoomId)) {
      moves.push({
        targetIdentity: a.participantIdentity,
        targetRoomId: a.breakoutRoomId,
        targetRoomName: roomNameById.get(a.breakoutRoomId)!,
      });
    }
  }

  const publicSession = await emitBreakoutState(callSession, opened);

  if (moves.length > 0) {
    emitToRooms(
      [`conversation:${callSession.conversationId}`, `meeting:${callSession.id}`],
      "meeting:breakout_move",
      {
        meetingId: callSession.id,
        moves,
        autoMove: opened.autoMoveParticipants,
        reason: "opened",
      },
    );
  }

  return publicSession;
}

async function cleanupBreakoutLivekitRooms(
  roomNames: string[],
  timeoutMs = 4_000,
): Promise<void> {
  const uniqueNames = Array.from(new Set(roomNames.filter(Boolean)));
  if (uniqueNames.length === 0) return;

  const cleanupPromise = Promise.allSettled(
    uniqueNames.map(async (roomName) => {
      try {
        await deleteLivekitRoom(roomName);
      } catch (err) {
        console.warn(`[breakouts] Failed to delete LiveKit room ${roomName}:`, err);
      }
    }),
  );

  let timer: NodeJS.Timeout | null = null;
  try {
    await Promise.race([
      cleanupPromise,
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          console.warn(
            `[breakouts] Timed out after ${timeoutMs}ms cleaning up LiveKit rooms: ${uniqueNames.join(", ")}`,
          );
          resolve();
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function finalizeBreakoutSessionClose(
  sessionId: string,
  _targetStatus: "closed" = "closed",
): Promise<BreakoutSessionRow | null> {
  clearSessionTimers(sessionId);
  const now = new Date();

  const [closedSession] = await db
    .update(breakoutSessions)
    .set({
      status: "closed",
      closedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(breakoutSessions.id, sessionId),
        inArray(breakoutSessions.status, ["open", "closing"]),
      ),
    )
    .returning();

  if (!closedSession) {
    return null;
  }

  const [[callSession], rooms, assignments] = await Promise.all([
    db
      .select()
      .from(callSessions)
      .where(eq(callSessions.id, closedSession.callSessionId))
      .limit(1),
    db
      .select()
      .from(breakoutRooms)
      .where(eq(breakoutRooms.breakoutSessionId, sessionId)),
    db
      .select()
      .from(breakoutAssignments)
      .where(eq(breakoutAssignments.breakoutSessionId, sessionId)),
  ]);

  const liveRoomLists = await Promise.all(
    rooms.map((room) => listLiveNonAgentParticipants(room.livekitRoomName)),
  );

  const moveIdentitySet = new Set<string>();
  for (const a of assignments) {
    if (a.currentRoomId !== null) {
      moveIdentitySet.add(a.participantIdentity);
    }
  }
  for (const list of liveRoomLists) {
    for (const p of list) {
      if (isNonAgentParticipant(p)) {
        moveIdentitySet.add(p.identity);
      }
    }
  }

  await Promise.all([
    db
      .update(breakoutAssignments)
      .set({ currentRoomId: null, updatedAt: now })
      .where(eq(breakoutAssignments.breakoutSessionId, sessionId)),
    db
      .update(breakoutHelpRequests)
      .set({ status: "resolved", resolvedAt: now })
      .where(
        and(
          eq(breakoutHelpRequests.breakoutSessionId, sessionId),
          eq(breakoutHelpRequests.status, "open"),
        ),
      ),
  ]);

  if (callSession) {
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
        session: null,
      },
    );

    const moveIdentities = Array.from(moveIdentitySet);
    if (moveIdentities.length > 0) {
      emitToRooms(
        [`conversation:${callSession.conversationId}`, `meeting:${callSession.id}`],
        "meeting:breakout_move",
        {
          meetingId: callSession.id,
          moves: moveIdentities.map((targetIdentity) => ({
            targetIdentity,
            targetRoomId: null,
            targetRoomName: "Общий зал",
          })),
          autoMove: true,
          reason: "closed",
        },
      );
    }
  }

  if (rooms.length > 0) {
    await cleanupBreakoutLivekitRooms(rooms.map((r) => r.livekitRoomName));
  }

  return closedSession;
}

async function closeBreakoutSessionInternal(
  session: BreakoutSessionRow,
  callSession: CallSessionRow,
  actor: {
    immediate: boolean;
    actorName: string;
    actorId: string | null;
    actorRole: string;
  },
): Promise<BreakoutSessionPublicDTO | null> {
  if (session.status === "open" && !actor.immediate && session.countdownSeconds > 0) {
    const now = new Date();
    const closingEndsAt = new Date(now.getTime() + session.countdownSeconds * 1000);

    const [closingSession] = await db
      .update(breakoutSessions)
      .set({
        status: "closing",
        closingStartedAt: now,
        closingEndsAt,
        updatedAt: now,
      })
      .where(and(eq(breakoutSessions.id, session.id), eq(breakoutSessions.status, "open")))
      .returning();

    if (!closingSession) {
      return await emitBreakoutState(callSession);
    }

    const existingAutoTimer = autoCloseTimers.get(session.id);
    if (existingAutoTimer) {
      clearTimeout(existingAutoTimer);
      autoCloseTimers.delete(session.id);
    }
    scheduleClosingFinalizeTimer(closingSession.id, closingEndsAt);

    if (actor.actorRole === "system") {
      void recordAuditLog({
        actorId: actor.actorId,
        actorName: actor.actorName,
        actorRole: actor.actorRole,
        action: "breakouts.auto_closing",
        targetType: callSession.kind === "meeting" ? "meeting" : "call",
        targetId: callSession.id,
        summary: `Истёк таймер сессионных залов в «${callSession.title}», запущен обратный отсчёт (${closingSession.countdownSeconds} сек)`,
        metadata: { breakoutSessionId: closingSession.id },
      });
    }

    return await emitBreakoutState(callSession, closingSession);
  }

  const closed = await finalizeBreakoutSessionClose(session.id, "closed");
  if (closed && actor.actorRole === "system") {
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
  }
  return null;
}

/**
 * Computes a deterministic, balanced distribution of participant identities across breakout room IDs.
 */
export function computeAutoDistribution(
  participantIdentities: string[],
  roomIds: string[],
  existingCounts?: Map<string, number>,
): Array<{ identity: string; roomId: string }> {
  if (roomIds.length === 0 || participantIdentities.length === 0) {
    return [];
  }

  const counts = new Map<string, number>();
  for (const roomId of roomIds) {
    counts.set(roomId, Math.max(0, existingCounts?.get(roomId) ?? 0));
  }

  const assignments: Array<{ identity: string; roomId: string }> = [];
  for (const identity of participantIdentities) {
    let targetRoomId = roomIds[0]!;
    let minCount = counts.get(targetRoomId) ?? 0;

    for (let i = 1; i < roomIds.length; i += 1) {
      const candidateId = roomIds[i]!;
      const candidateCount = counts.get(candidateId) ?? 0;
      if (candidateCount < minCount) {
        minCount = candidateCount;
        targetRoomId = candidateId;
      }
    }

    assignments.push({ identity, roomId: targetRoomId });
    counts.set(targetRoomId, minCount + 1);
  }

  return assignments;
}

/**
 * Returns true if the call session currently has an open or closing breakout session.
 */
export async function hasActiveBreakoutSession(callSessionId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: breakoutSessions.id })
    .from(breakoutSessions)
    .where(
      and(
        eq(breakoutSessions.callSessionId, callSessionId),
        inArray(breakoutSessions.status, ["open", "closing"]),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Cleans up any active or draft breakout sessions when the parent meeting/call ends.
 */
export async function cleanupBreakoutsForEndedMeeting(callSessionId: string): Promise<void> {
  clearWebhookRefreshTimer(callSessionId);

  const activeSessions = await db
    .select()
    .from(breakoutSessions)
    .where(
      and(
        eq(breakoutSessions.callSessionId, callSessionId),
        inArray(breakoutSessions.status, ["draft", "open", "closing"]),
      ),
    );

  if (activeSessions.length === 0) {
    return;
  }

  const now = new Date();
  const sessionIds = activeSessions.map((s) => s.id);
  for (const sid of sessionIds) {
    clearSessionTimers(sid);
  }

  const [rooms, [callSession]] = await Promise.all([
    db
      .select()
      .from(breakoutRooms)
      .where(inArray(breakoutRooms.breakoutSessionId, sessionIds)),
    db.select().from(callSessions).where(eq(callSessions.id, callSessionId)).limit(1),
  ]);

  await Promise.all([
    db
      .update(breakoutSessions)
      .set({
        status: "closed",
        closedAt: now,
        updatedAt: now,
      })
      .where(inArray(breakoutSessions.id, sessionIds)),
    db
      .update(breakoutAssignments)
      .set({
        currentRoomId: null,
        updatedAt: now,
      })
      .where(inArray(breakoutAssignments.breakoutSessionId, sessionIds)),
    db
      .update(breakoutHelpRequests)
      .set({
        status: "resolved",
        resolvedAt: now,
      })
      .where(
        and(
          inArray(breakoutHelpRequests.breakoutSessionId, sessionIds),
          eq(breakoutHelpRequests.status, "open"),
        ),
      ),
  ]);

  if (callSession) {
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
        session: null,
      },
    );
  }

  await cleanupBreakoutLivekitRooms(rooms.map((room) => room.livekitRoomName));
}

/**
 * Checks whether an active (open/closing) breakout session has any remaining LiveKit participants
 * in either the main room or any breakout room. If all rooms are empty, finalizes the breakout session.
 */
export async function closeBreakoutsIfAllRoomsEmpty(
  callSessionId: string,
  finishedRoomName?: string,
): Promise<{
  hadActiveSession: boolean;
  closedSession: boolean;
  mainRoomEmpty: boolean;
  uncertain: boolean;
}> {
  const [[callSession], activeSession] = await Promise.all([
    db.select().from(callSessions).where(eq(callSessions.id, callSessionId)).limit(1),
    findActiveBreakoutSession(callSessionId, ["open", "closing"]),
  ]);

  if (!callSession) {
    return { hadActiveSession: false, closedSession: false, mainRoomEmpty: true, uncertain: false };
  }

  const mainCheck =
    finishedRoomName === callSession.livekitRoomName
      ? ({ ok: true, participants: [] } as const)
      : await listLiveNonAgentParticipantsStrict(callSession.livekitRoomName);

  if (!mainCheck.ok) {
    return {
      hadActiveSession: Boolean(activeSession),
      closedSession: false,
      mainRoomEmpty: false,
      uncertain: true,
    };
  }

  const mainRoomEmpty = mainCheck.participants.length === 0;

  if (!activeSession) {
    return {
      hadActiveSession: false,
      closedSession: false,
      mainRoomEmpty,
      uncertain: false,
    };
  }

  const rooms = await db
    .select()
    .from(breakoutRooms)
    .where(eq(breakoutRooms.breakoutSessionId, activeSession.id));

  const roomChecks = await Promise.all(
    rooms.map((room) =>
      room.livekitRoomName === finishedRoomName
        ? Promise.resolve({ ok: true as const, participants: [] as LivekitRoomParticipantDTO[] })
        : listLiveNonAgentParticipantsStrict(room.livekitRoomName),
    ),
  );

  if (roomChecks.some((check) => !check.ok)) {
    return {
      hadActiveSession: true,
      closedSession: false,
      mainRoomEmpty: false,
      uncertain: true,
    };
  }

  const anyBreakoutOccupied = roomChecks.some(
    (check) => check.ok && check.participants.length > 0,
  );

  if (mainRoomEmpty && !anyBreakoutOccupied) {
    await finalizeBreakoutSessionClose(activeSession.id, "closed");
    return {
      hadActiveSession: true,
      closedSession: true,
      mainRoomEmpty: true,
      uncertain: false,
    };
  }

  return {
    hadActiveSession: true,
    closedSession: false,
    mainRoomEmpty,
    uncertain: false,
  };
}

/**
 * Handles LiveKit participant_joined / participant_left webhooks for main or breakout rooms,
 * scheduling a debounced breakout state broadcast to connected meeting clients.
 */
export async function handleBreakoutLivekitParticipantWebhook(
  livekitRoomName: string,
): Promise<void> {
  if (!livekitRoomName) return;

  let targetCallSession: CallSessionRow | null = null;

  const [roomMatch] = await db
    .select({
      callSession: callSessions,
    })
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

  if (roomMatch) {
    targetCallSession = roomMatch.callSession;
  } else {
    const [mainMatch] = await db
      .select()
      .from(callSessions)
      .where(and(eq(callSessions.livekitRoomName, livekitRoomName), ne(callSessions.status, "ended")))
      .limit(1);

    if (mainMatch) {
      const active = await findActiveBreakoutSession(mainMatch.id);
      if (active) {
        targetCallSession = mainMatch;
      }
    }
  }

  if (!targetCallSession) {
    return;
  }

  const callSessionId = targetCallSession.id;
  clearWebhookRefreshTimer(callSessionId);

  const timer = setTimeout(() => {
    webhookRefreshTimers.delete(callSessionId);
    void (async () => {
      const [freshCall] = await db
        .select()
        .from(callSessions)
        .where(eq(callSessions.id, callSessionId))
        .limit(1);
      if (!freshCall || freshCall.status === "ended") return;
      const active = await findActiveBreakoutSession(freshCall.id);
      if (!active) return;
      await emitBreakoutState(freshCall, active);
    })().catch((err) => {
      console.error("[breakouts] Debounced webhook refresh failed:", callSessionId, err);
    });
  }, WEBHOOK_DEBOUNCE_MS);
  timer.unref?.();
  webhookRefreshTimers.set(callSessionId, timer);
}

async function runBreakoutTimerReaperTick(): Promise<void> {
  if (reaperRunning) return;
  reaperRunning = true;
  try {
    const now = new Date();

    const expiredOpenRows = await db
      .select({
        session: breakoutSessions,
        callSession: callSessions,
      })
      .from(breakoutSessions)
      .innerJoin(callSessions, eq(breakoutSessions.callSessionId, callSessions.id))
      .where(
        and(
          eq(breakoutSessions.status, "open"),
          isNotNull(breakoutSessions.autoCloseAt),
          lte(breakoutSessions.autoCloseAt, now),
        ),
      );

    for (const row of expiredOpenRows) {
      try {
        await closeBreakoutSessionInternal(row.session, row.callSession, {
          immediate: false,
          actorName: "Таймер",
          actorId: null,
          actorRole: "system",
        });
      } catch (err) {
        console.error("[breakouts] Reaper auto-close error:", row.session.id, err);
      }
    }

    const expiredClosingRows = await db
      .select({ id: breakoutSessions.id })
      .from(breakoutSessions)
      .where(
        and(
          eq(breakoutSessions.status, "closing"),
          isNotNull(breakoutSessions.closingEndsAt),
          lte(breakoutSessions.closingEndsAt, now),
        ),
      );

    for (const row of expiredClosingRows) {
      try {
        await finalizeBreakoutSessionClose(row.id, "closed");
      } catch (err) {
        console.error("[breakouts] Reaper finalize-close error:", row.id, err);
      }
    }
  } catch {
    // Ignore transient errors before db:push or during shutdown
  } finally {
    reaperRunning = false;
  }
}

/**
 * Starts the background 5-second reaper for breakout session auto-close and countdown timers.
 */
export function startBreakoutTimerReaper(): void {
  if (reaperTimer) return;
  reaperTimer = setInterval(() => {
    void runBreakoutTimerReaperTick();
  }, REAPER_INTERVAL_MS);
  reaperTimer.unref?.();
}

/**
 * Stops the background breakout timer reaper and clears all pending in-memory timers.
 */
export function stopBreakoutTimerReaper(): void {
  if (reaperTimer) {
    clearInterval(reaperTimer);
    reaperTimer = null;
  }
  for (const timer of autoCloseTimers.values()) {
    clearTimeout(timer);
  }
  autoCloseTimers.clear();
  for (const timer of closingFinalizeTimers.values()) {
    clearTimeout(timer);
  }
  closingFinalizeTimers.clear();
  for (const timer of webhookRefreshTimers.values()) {
    clearTimeout(timer);
  }
  webhookRefreshTimers.clear();
}

/**
 * Returns the full breakout session state tailored to the calling employee or guest.
 */
export async function getBreakoutSessionState(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
): Promise<BreakoutSessionStateDTO> {
  const [canManage, activeSession] = await Promise.all([
    auth.kind === "user"
      ? getCallModerationRights(auth, callSession).then((r) => r.canModerate)
      : Promise.resolve(false),
    findActiveBreakoutSession(callSession.id),
  ]);

  const publicSession = await buildBreakoutSessionPublicDTO(callSession, activeSession);
  return buildStateFromPublicDto(callSession, auth, canManage, publicSession);
}

/**
 * Toggles `breakoutRoomsEnabled` on a meeting/call and broadcasts room + breakout state updates.
 */
export async function setBreakoutRoomsEnabled(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  enabled: boolean,
): Promise<{ breakoutRoomsEnabled: boolean; state: BreakoutSessionStateDTO }> {
  const userAuth = await requireModeratorRights(callSession, auth);
  if (callSession.status === "ended") {
    throw new BreakoutServiceError(409, "Встреча уже завершена");
  }

  if (!enabled) {
    const runningSession = await findActiveBreakoutSession(callSession.id, ["open", "closing"]);
    if (runningSession) {
      await finalizeBreakoutSessionClose(runningSession.id, "closed");
    }
  }

  const [updated] = await db
    .update(callSessions)
    .set({ breakoutRoomsEnabled: enabled })
    .where(eq(callSessions.id, callSession.id))
    .returning();

  const effectiveCall = updated ?? { ...callSession, breakoutRoomsEnabled: enabled };

  emitToRooms(
    [`conversation:${effectiveCall.conversationId}`, `meeting:${effectiveCall.id}`],
    "meeting:room_updated",
    {
      meetingId: effectiveCall.id,
      title: effectiveCall.title,
      lobbyEnabled: effectiveCall.lobbyEnabled,
      allowExternalGuests: effectiveCall.allowExternalGuests,
      breakoutRoomsEnabled: effectiveCall.breakoutRoomsEnabled,
      status: effectiveCall.status,
    },
  );

  const activeSession = await findActiveBreakoutSession(effectiveCall.id);
  const publicSession = await emitBreakoutState(effectiveCall, activeSession);
  const state = buildStateFromPublicDto(effectiveCall, userAuth, true, publicSession);

  return {
    breakoutRoomsEnabled: effectiveCall.breakoutRoomsEnabled,
    state,
  };
}

/**
 * Creates a new breakout session (replacing any existing draft) and optionally opens it immediately.
 */
export async function createBreakoutSession(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: CreateBreakoutSessionInput,
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth);
  if (callSession.status === "ended") {
    throw new BreakoutServiceError(409, "Встреча уже завершена");
  }

  let preFetchedAutoParticipants: {
    eligibleIdentities: string[];
    metadataByIdentity: Map<string, ParticipantMetadata>;
  } | null = null;

  if (input.assignmentMode === "automatic") {
    const liveMain = await listLiveNonAgentParticipants(callSession.livekitRoomName);
    const liveByIdentity = new Map(liveMain.map((p) => [p.identity, p]));
    const metadataByIdentity = await resolveParticipantsMetadata(
      callSession,
      liveMain.map((p) => p.identity),
      liveByIdentity,
      new Map(),
    );
    const eligibleIdentities = liveMain
      .map((p) => p.identity)
      .filter((identity) => {
        if (input.includeManagersInAutoAssign) return true;
        return !metadataByIdentity.get(identity)?.isManager;
      });
    preFetchedAutoParticipants = { eligibleIdentities, metadataByIdentity };
  }

  const allowSelfSelect = input.allowSelfSelect ?? input.assignmentMode === "self_select";

  let txResult: {
    effectiveCall: CallSessionRow;
    createdSession: BreakoutSessionRow;
    createdRooms: BreakoutRoomRow[];
    insertedAssignments: Array<{ participantIdentity: string; breakoutRoomId: string | null }>;
    toggledEnabled: boolean;
  };

  try {
    txResult = await db.transaction(async (tx) => {
      const [freshCall] = await tx
        .select()
        .from(callSessions)
        .where(eq(callSessions.id, callSession.id))
        .limit(1)
        .for("update");

      if (!freshCall) {
        throw new BreakoutServiceError(404, "Встреча или звонок не найдены");
      }
      if (freshCall.status === "ended") {
        throw new BreakoutServiceError(409, "Встреча уже завершена");
      }

      const existingRows = await tx
        .select()
        .from(breakoutSessions)
        .where(
          and(
            eq(breakoutSessions.callSessionId, freshCall.id),
            inArray(breakoutSessions.status, ["draft", "open", "closing"]),
          ),
        )
        .for("update");

      if (existingRows.some((r) => r.status === "open" || r.status === "closing")) {
        throw new BreakoutServiceError(409, "Сессионные залы уже открыты");
      }

      for (const draftRow of existingRows) {
        clearSessionTimers(draftRow.id);
        await tx.delete(breakoutSessions).where(eq(breakoutSessions.id, draftRow.id));
      }

      let effectiveCall = freshCall;
      let toggledEnabled = false;
      if (!freshCall.breakoutRoomsEnabled) {
        const [updated] = await tx
          .update(callSessions)
          .set({ breakoutRoomsEnabled: true })
          .where(eq(callSessions.id, freshCall.id))
          .returning();
        if (updated) {
          effectiveCall = updated;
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

      const roomValues = Array.from({ length: input.roomCount }, (_, index) => {
        const customName = input.roomNames?.[index]?.trim();
        return {
          breakoutSessionId: createdSession!.id,
          callSessionId: effectiveCall.id,
          name: customName && customName.length > 0 ? customName : `Зал ${index + 1}`,
          sortOrder: index,
          livekitRoomName: generateLivekitBreakoutRoomName(effectiveCall.id),
        };
      });

      const createdRooms = await tx.insert(breakoutRooms).values(roomValues).returning();
      const insertedAssignments: Array<{
        participantIdentity: string;
        breakoutRoomId: string | null;
      }> = [];

      if (preFetchedAutoParticipants && preFetchedAutoParticipants.eligibleIdentities.length > 0) {
        const distributed = computeAutoDistribution(
          preFetchedAutoParticipants.eligibleIdentities,
          createdRooms.map((r) => r.id),
        );
        if (distributed.length > 0) {
          const assignmentRows = distributed.map(({ identity, roomId }) => {
            const meta = preFetchedAutoParticipants!.metadataByIdentity.get(identity);
            return {
              breakoutSessionId: createdSession!.id,
              breakoutRoomId: roomId,
              participantIdentity: identity,
              userId: meta?.userId ?? null,
              displayName: meta?.displayName ?? identity,
              isExternal: meta?.isExternal ?? identity.startsWith("guest:"),
              currentRoomId: null,
            };
          });
          await tx.insert(breakoutAssignments).values(assignmentRows);
          for (const row of assignmentRows) {
            insertedAssignments.push({
              participantIdentity: row.participantIdentity,
              breakoutRoomId: row.breakoutRoomId,
            });
          }
        }
      }

      return {
        effectiveCall,
        createdSession: createdSession!,
        createdRooms,
        insertedAssignments,
        toggledEnabled,
      };
    });
  } catch (err) {
    if (err instanceof BreakoutServiceError) {
      throw err;
    }
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      throw new BreakoutServiceError(409, "Сессия сессионных залов уже существует");
    }
    throw err;
  }

  const { effectiveCall, createdSession, createdRooms, insertedAssignments, toggledEnabled } =
    txResult;

  if (toggledEnabled) {
    emitToRooms(
      [`conversation:${effectiveCall.conversationId}`, `meeting:${effectiveCall.id}`],
      "meeting:room_updated",
      {
        meetingId: effectiveCall.id,
        title: effectiveCall.title,
        lobbyEnabled: effectiveCall.lobbyEnabled,
        allowExternalGuests: effectiveCall.allowExternalGuests,
        breakoutRoomsEnabled: true,
        status: effectiveCall.status,
      },
    );
  }

  if (input.openImmediately) {
    scheduleAutoCloseTimer(createdSession, effectiveCall);
    const roomNameById = new Map(createdRooms.map((r) => [r.id, r.name]));
    const moves = insertedAssignments
      .filter((a) => a.breakoutRoomId && roomNameById.has(a.breakoutRoomId))
      .map((a) => ({
        targetIdentity: a.participantIdentity,
        targetRoomId: a.breakoutRoomId,
        targetRoomName: roomNameById.get(a.breakoutRoomId!)!,
      }));

    const publicSession = await emitBreakoutState(effectiveCall, createdSession);
    if (moves.length > 0) {
      emitToRooms(
        [`conversation:${effectiveCall.conversationId}`, `meeting:${effectiveCall.id}`],
        "meeting:breakout_move",
        {
          meetingId: effectiveCall.id,
          moves,
          autoMove: createdSession.autoMoveParticipants,
          reason: "opened",
        },
      );
    }
    return buildStateFromPublicDto(effectiveCall, userAuth, true, publicSession);
  }

  const publicSession = await emitBreakoutState(effectiveCall, createdSession);
  return buildStateFromPublicDto(effectiveCall, userAuth, true, publicSession);
}

/**
 * Updates options on the current draft, open, or closing breakout session.
 */
export async function updateBreakoutOptions(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: UpdateBreakoutOptionsInput,
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth);
  const session = await findActiveBreakoutSession(callSession.id);
  if (!session) {
    throw new BreakoutServiceError(404, "Активная сессия сессионных залов не найдена");
  }

  const now = new Date();
  const updates: Partial<typeof breakoutSessions.$inferInsert> = {
    updatedAt: now,
  };

  if (input.assignmentMode !== undefined) {
    updates.assignmentMode = input.assignmentMode;
    if (input.allowSelfSelect === undefined && input.assignmentMode === "self_select") {
      updates.allowSelfSelect = true;
    }
  }
  if (input.allowSelfSelect !== undefined) {
    updates.allowSelfSelect = input.allowSelfSelect;
  }
  if (input.allowReturnToMain !== undefined) {
    updates.allowReturnToMain = input.allowReturnToMain;
  }
  if (input.autoMoveParticipants !== undefined) {
    updates.autoMoveParticipants = input.autoMoveParticipants;
  }
  if (input.countdownSeconds !== undefined) {
    updates.countdownSeconds = input.countdownSeconds;
  }
  if (input.durationMinutes !== undefined) {
    updates.durationMinutes = input.durationMinutes;
    if (session.status === "open") {
      if (input.durationMinutes === null) {
        updates.autoCloseAt = null;
      } else {
        const base = session.openedAt ?? now;
        updates.autoCloseAt = new Date(base.getTime() + input.durationMinutes * 60_000);
      }
    }
  }

  const [updated] = await db
    .update(breakoutSessions)
    .set(updates)
    .where(eq(breakoutSessions.id, session.id))
    .returning();

  const nextSession = updated ?? session;
  if (input.durationMinutes !== undefined && nextSession.status === "open") {
    scheduleAutoCloseTimer(nextSession, callSession);
  }

  const publicSession = await emitBreakoutState(callSession, nextSession);
  return buildStateFromPublicDto(callSession, userAuth, true, publicSession);
}

/**
 * Adds a new breakout room to the active session (up to 20 rooms max).
 */
export async function addBreakoutRoom(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: AddBreakoutRoomInput,
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth);
  const session = await findActiveBreakoutSession(callSession.id);
  if (!session) {
    throw new BreakoutServiceError(404, "Активная сессия сессионных залов не найдена");
  }

  const existingRooms = await db
    .select()
    .from(breakoutRooms)
    .where(eq(breakoutRooms.breakoutSessionId, session.id))
    .orderBy(asc(breakoutRooms.sortOrder), asc(breakoutRooms.createdAt));

  if (existingRooms.length >= MAX_BREAKOUT_ROOMS) {
    throw new BreakoutServiceError(400, `Максимум ${MAX_BREAKOUT_ROOMS} сессионных залов`);
  }

  const maxOrder = existingRooms.reduce((max, r) => Math.max(max, r.sortOrder), -1);
  const existingNames = new Set(existingRooms.map((r) => r.name.trim().toLowerCase()));

  let roomName = input.name?.trim();
  if (!roomName) {
    let candidateNum = existingRooms.length + 1;
    while (existingNames.has(`зал ${candidateNum}`)) {
      candidateNum += 1;
    }
    roomName = `Зал ${candidateNum}`;
  }

  await db.insert(breakoutRooms).values({
    breakoutSessionId: session.id,
    callSessionId: callSession.id,
    name: roomName,
    sortOrder: maxOrder + 1,
    livekitRoomName: generateLivekitBreakoutRoomName(callSession.id),
  });

  const publicSession = await emitBreakoutState(callSession, session);
  return buildStateFromPublicDto(callSession, userAuth, true, publicSession);
}

/**
 * Renames an existing breakout room in the active session.
 */
export async function renameBreakoutRoom(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  roomId: string,
  name: string,
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth);
  if (!UUID_REGEX.test(roomId)) {
    throw new BreakoutServiceError(404, "Сессионный зал не найден");
  }

  const session = await findActiveBreakoutSession(callSession.id);
  if (!session) {
    throw new BreakoutServiceError(404, "Активная сессия сессионных залов не найдена");
  }

  const [updated] = await db
    .update(breakoutRooms)
    .set({ name: name.trim() })
    .where(and(eq(breakoutRooms.id, roomId), eq(breakoutRooms.breakoutSessionId, session.id)))
    .returning();

  if (!updated) {
    throw new BreakoutServiceError(404, "Сессионный зал не найден");
  }

  const publicSession = await emitBreakoutState(callSession, session);
  return buildStateFromPublicDto(callSession, userAuth, true, publicSession);
}

/**
 * Deletes a breakout room (preserving at least 1 room) and returns affected participants to the main room.
 */
export async function deleteBreakoutRoom(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  roomId: string,
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth);
  if (!UUID_REGEX.test(roomId)) {
    throw new BreakoutServiceError(404, "Сессионный зал не найден");
  }

  const txResult = await db.transaction(async (tx) => {
    const [lockedSession] = await tx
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

    if (!lockedSession) {
      throw new BreakoutServiceError(404, "Активная сессия сессионных залов не найдена");
    }

    const rooms = await tx
      .select()
      .from(breakoutRooms)
      .where(eq(breakoutRooms.breakoutSessionId, lockedSession.id))
      .for("update");

    const targetRoom = rooms.find((r) => r.id === roomId);
    if (!targetRoom) {
      throw new BreakoutServiceError(404, "Сессионный зал не найден");
    }
    if (rooms.length <= 1) {
      throw new BreakoutServiceError(400, "Должен остаться хотя бы один сессионный зал");
    }

    const affectedCurrentRows = await tx
      .select({ participantIdentity: breakoutAssignments.participantIdentity })
      .from(breakoutAssignments)
      .where(
        and(
          eq(breakoutAssignments.breakoutSessionId, lockedSession.id),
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
            eq(breakoutAssignments.breakoutSessionId, lockedSession.id),
            eq(breakoutAssignments.breakoutRoomId, roomId),
          ),
        ),
      tx
        .update(breakoutAssignments)
        .set({ currentRoomId: null, updatedAt: now })
        .where(
          and(
            eq(breakoutAssignments.breakoutSessionId, lockedSession.id),
            eq(breakoutAssignments.currentRoomId, roomId),
          ),
        ),
    ]);

    await tx.delete(breakoutRooms).where(eq(breakoutRooms.id, roomId));

    return {
      session: lockedSession,
      targetRoom,
      affectedIdentities: affectedCurrentRows.map((r) => r.participantIdentity),
    };
  });

  const { session, targetRoom, affectedIdentities: dbAffected } = txResult;
  const isRunning = session.status === "open" || session.status === "closing";

  if (isRunning) {
    const liveInRoom = await listLiveNonAgentParticipants(targetRoom.livekitRoomName);
    const affectedIdentities = new Set<string>(dbAffected);
    for (const p of liveInRoom) {
      affectedIdentities.add(p.identity);
    }

    const moveTargets = Array.from(affectedIdentities);
    if (moveTargets.length > 0) {
      emitToRooms(
        [`conversation:${callSession.conversationId}`, `meeting:${callSession.id}`],
        "meeting:breakout_move",
        {
          meetingId: callSession.id,
          moves: moveTargets.map((targetIdentity) => ({
            targetIdentity,
            targetRoomId: null,
            targetRoomName: "Общий зал",
          })),
          autoMove: true,
          reason: "room_deleted",
        },
      );
    }

    await cleanupBreakoutLivekitRooms([targetRoom.livekitRoomName]);
  }

  const publicSession = await emitBreakoutState(callSession, session);
  return buildStateFromPublicDto(callSession, userAuth, true, publicSession);
}

/**
 * Assigns or moves participants to specific breakout rooms (or null for main room).
 */
export async function assignBreakoutParticipants(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: AssignBreakoutParticipantsInput,
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth);
  const session = await findActiveBreakoutSession(callSession.id);
  if (!session) {
    throw new BreakoutServiceError(404, "Активная сессия сессионных залов не найдена");
  }

  const [rooms, existingAssignments] = await Promise.all([
    db
      .select()
      .from(breakoutRooms)
      .where(eq(breakoutRooms.breakoutSessionId, session.id)),
    db
      .select()
      .from(breakoutAssignments)
      .where(eq(breakoutAssignments.breakoutSessionId, session.id)),
  ]);

  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const deduped = new Map<string, string | null>();
  for (const item of input.assignments) {
    if (item.roomId !== null && !roomById.has(item.roomId)) {
      throw new BreakoutServiceError(400, "Указан несуществующий сессионный зал");
    }
    deduped.set(item.identity, item.roomId);
  }

  const existingByIdentity = new Map(
    existingAssignments.map((a) => [a.participantIdentity, a]),
  );

  const shouldPollRooms = session.status === "open" || session.status === "closing";
  const [mainLive, roomLiveLists] = await Promise.all([
    listLiveNonAgentParticipants(callSession.livekitRoomName),
    shouldPollRooms
      ? Promise.all(rooms.map((r) => listLiveNonAgentParticipants(r.livekitRoomName)))
      : Promise.resolve([] as LivekitRoomParticipantDTO[][]),
  ]);

  const liveByIdentity = new Map<string, LivekitRoomParticipantDTO>();
  for (const p of mainLive) liveByIdentity.set(p.identity, p);
  for (const list of roomLiveLists) {
    for (const p of list) liveByIdentity.set(p.identity, p);
  }

  const targetIdentities = Array.from(deduped.keys());
  const metadataByIdentity = await resolveParticipantsMetadata(
    callSession,
    targetIdentities,
    liveByIdentity,
    existingByIdentity,
  );

  const now = new Date();
  const returnToMainMoves: Array<{
    targetIdentity: string;
    targetRoomId: string | null;
    targetRoomName: string;
  }> = [];
  const moveToRoomMoves: Array<{
    targetIdentity: string;
    targetRoomId: string | null;
    targetRoomName: string;
  }> = [];

  for (const [identity, targetRoomId] of deduped) {
    const existing = existingByIdentity.get(identity);
    const meta = metadataByIdentity.get(identity);

    await db
      .insert(breakoutAssignments)
      .values({
        breakoutSessionId: session.id,
        breakoutRoomId: targetRoomId,
        participantIdentity: identity,
        userId: meta?.userId ?? null,
        displayName: meta?.displayName ?? identity,
        isExternal: meta?.isExternal ?? identity.startsWith("guest:"),
        currentRoomId: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          breakoutAssignments.breakoutSessionId,
          breakoutAssignments.participantIdentity,
        ],
        set: {
          breakoutRoomId: targetRoomId,
          userId: meta?.userId ?? existing?.userId ?? null,
          displayName: meta?.displayName ?? existing?.displayName ?? identity,
          isExternal: meta?.isExternal ?? existing?.isExternal ?? identity.startsWith("guest:"),
          updatedAt: now,
        },
      });

    const existingCurrentRoomId = existing?.currentRoomId ?? null;
    if (session.status === "open" && targetRoomId !== existingCurrentRoomId) {
      if (targetRoomId === null) {
        returnToMainMoves.push({
          targetIdentity: identity,
          targetRoomId: null,
          targetRoomName: "Общий зал",
        });
      } else {
        returnToRoomPush(moveToRoomMoves, identity, targetRoomId, roomById.get(targetRoomId)?.name ?? "Зал");
      }
    }
  }

  const publicSession = await emitBreakoutState(callSession, session);

  if (returnToMainMoves.length > 0 && moveToRoomMoves.length > 0 && session.autoMoveParticipants) {
    emitToRooms(
      [`conversation:${callSession.conversationId}`, `meeting:${callSession.id}`],
      "meeting:breakout_move",
      {
        meetingId: callSession.id,
        moves: [...returnToMainMoves, ...moveToRoomMoves],
        autoMove: true,
        reason: "reassigned",
      },
    );
  } else {
    if (returnToMainMoves.length > 0) {
      emitToRooms(
        [`conversation:${callSession.conversationId}`, `meeting:${callSession.id}`],
        "meeting:breakout_move",
        {
          meetingId: callSession.id,
          moves: returnToMainMoves,
          autoMove: true,
          reason: "reassigned",
        },
      );
    }
    if (moveToRoomMoves.length > 0) {
      emitToRooms(
        [`conversation:${callSession.conversationId}`, `meeting:${callSession.id}`],
        "meeting:breakout_move",
        {
          meetingId: callSession.id,
          moves: moveToRoomMoves,
          autoMove: session.autoMoveParticipants,
          reason: "reassigned",
        },
      );
    }
  }

  return buildStateFromPublicDto(callSession, userAuth, true, publicSession);
}

function returnToRoomPush(
  target: Array<{ targetIdentity: string; targetRoomId: string | null; targetRoomName: string }>,
  targetIdentity: string,
  targetRoomId: string,
  targetRoomName: string,
): void {
  target.push({
    targetIdentity,
    targetRoomId,
    targetRoomName,
  });
}

/**
 * Automatically distributes live connected participants across breakout rooms.
 */
export async function autoAssignBreakoutParticipants(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: AutoAssignBreakoutInput,
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth);
  const session = await findActiveBreakoutSession(callSession.id);
  if (!session) {
    throw new BreakoutServiceError(404, "Активная сессия сессионных залов не найдена");
  }

  const [rooms, existingAssignments] = await Promise.all([
    db
      .select()
      .from(breakoutRooms)
      .where(eq(breakoutRooms.breakoutSessionId, session.id))
      .orderBy(asc(breakoutRooms.sortOrder), asc(breakoutRooms.createdAt)),
    db
      .select()
      .from(breakoutAssignments)
      .where(eq(breakoutAssignments.breakoutSessionId, session.id)),
  ]);

  if (rooms.length === 0) {
    throw new BreakoutServiceError(400, "В сессии нет ни одного зала");
  }

  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const existingByIdentity = new Map(
    existingAssignments.map((a) => [a.participantIdentity, a]),
  );

  const shouldPollRooms = session.status === "open" || session.status === "closing";
  const [mainLive, roomLiveLists] = await Promise.all([
    listLiveNonAgentParticipants(callSession.livekitRoomName),
    shouldPollRooms
      ? Promise.all(rooms.map((r) => listLiveNonAgentParticipants(r.livekitRoomName)))
      : Promise.resolve([] as LivekitRoomParticipantDTO[][]),
  ]);

  const liveByIdentity = new Map<string, LivekitRoomParticipantDTO>();
  for (const p of mainLive) liveByIdentity.set(p.identity, p);
  for (const list of roomLiveLists) {
    for (const p of list) liveByIdentity.set(p.identity, p);
  }

  const liveIdentities = Array.from(liveByIdentity.keys());
  const metadataByIdentity = await resolveParticipantsMetadata(
    callSession,
    liveIdentities,
    liveByIdentity,
    existingByIdentity,
  );

  const candidateIdentities = liveIdentities.filter((identity) => {
    const meta = metadataByIdentity.get(identity);
    if (!input.includeManagers && meta?.isManager) {
      return false;
    }
    if (input.onlyUnassigned) {
      const assignedId = existingByIdentity.get(identity)?.breakoutRoomId;
      if (assignedId && roomById.has(assignedId)) {
        return false;
      }
    }
    return true;
  });

  const candidateSet = new Set(candidateIdentities);
  const existingCounts = new Map<string, number>();
  for (const room of rooms) {
    existingCounts.set(room.id, 0);
  }
  for (const a of existingAssignments) {
    if (
      a.breakoutRoomId &&
      roomById.has(a.breakoutRoomId) &&
      !candidateSet.has(a.participantIdentity)
    ) {
      existingCounts.set(a.breakoutRoomId, (existingCounts.get(a.breakoutRoomId) ?? 0) + 1);
    }
  }

  const distributed = computeAutoDistribution(
    candidateIdentities,
    rooms.map((r) => r.id),
    existingCounts,
  );

  const now = new Date();
  const moves: Array<{
    targetIdentity: string;
    targetRoomId: string | null;
    targetRoomName: string;
  }> = [];

  for (const { identity, roomId } of distributed) {
    const existing = existingByIdentity.get(identity);
    const meta = metadataByIdentity.get(identity);

    await db
      .insert(breakoutAssignments)
      .values({
        breakoutSessionId: session.id,
        breakoutRoomId: roomId,
        participantIdentity: identity,
        userId: meta?.userId ?? null,
        displayName: meta?.displayName ?? identity,
        isExternal: meta?.isExternal ?? identity.startsWith("guest:"),
        currentRoomId: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          breakoutAssignments.breakoutSessionId,
          breakoutAssignments.participantIdentity,
        ],
        set: {
          breakoutRoomId: roomId,
          userId: meta?.userId ?? existing?.userId ?? null,
          displayName: meta?.displayName ?? existing?.displayName ?? identity,
          isExternal: meta?.isExternal ?? existing?.isExternal ?? identity.startsWith("guest:"),
          updatedAt: now,
        },
      });

    if (session.status === "open" && roomId !== (existing?.currentRoomId ?? null)) {
      moves.push({
        targetIdentity: identity,
        targetRoomId: roomId,
        targetRoomName: roomById.get(roomId)?.name ?? "Зал",
      });
    }
  }

  const publicSession = await emitBreakoutState(callSession, session);

  if (moves.length > 0) {
    emitToRooms(
      [`conversation:${callSession.conversationId}`, `meeting:${callSession.id}`],
      "meeting:breakout_move",
      {
        meetingId: callSession.id,
        moves,
        autoMove: session.autoMoveParticipants,
        reason: "reassigned",
      },
    );
  }

  return buildStateFromPublicDto(callSession, userAuth, true, publicSession);
}

/**
 * Opens a draft breakout session, starting its timer and notifying assigned participants.
 */
export async function openBreakoutSession(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth);
  const session = await findActiveBreakoutSession(callSession.id);
  if (!session) {
    throw new BreakoutServiceError(404, "Черновик сессионных залов не найден");
  }
  if (session.status === "open" || session.status === "closing") {
    throw new BreakoutServiceError(409, "Сессионные залы уже открыты");
  }

  const publicSession = await openBreakoutSessionInternal(session, callSession);
  return buildStateFromPublicDto(callSession, userAuth, true, publicSession);
}

/**
 * Initiates closing (with optional countdown) or immediate close of an active breakout session.
 */
export async function closeBreakoutSession(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  input: CloseBreakoutSessionInput,
): Promise<BreakoutSessionStateDTO> {
  const userAuth = await requireModeratorRights(callSession, auth);
  const session = await findActiveBreakoutSession(callSession.id);
  if (!session) {
    throw new BreakoutServiceError(404, "Активная сессия сессионных залов не найдена");
  }
  if (session.status === "draft") {
    throw new BreakoutServiceError(409, "Сессионные залы ещё не открыты");
  }

  const publicSession = await closeBreakoutSessionInternal(session, callSession, {
    immediate: input.immediate,
    actorName: userAuth.displayName,
    actorId: userAuth.sub,
    actorRole: userAuth.role,
  });

  return buildStateFromPublicDto(callSession, userAuth, true, publicSession);
}

/**
 * Mints a LiveKit token to join either a specific breakout room or return to the main room (`roomId: null`).
 */
export async function joinBreakoutRoom(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  roomId: string | null,
): Promise<BreakoutJoinTokenResponse> {
  if (callSession.status === "ended") {
    throw new BreakoutServiceError(409, "Встреча уже завершена");
  }

  const isGuest = auth.kind === "guest";
  const identity = getActorIdentity(auth);
  let displayName = auth.displayName;
  let avatarUrl: string | null = null;
  let isExternal = isGuest;
  let canManage = false;

  if (auth.kind === "user") {
    const [rights, [userRow]] = await Promise.all([
      getCallModerationRights(auth, callSession),
      db
        .select({
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          role: users.role,
        })
        .from(users)
        .where(eq(users.id, auth.sub))
        .limit(1),
    ]);
    canManage = rights.canModerate;
    if (userRow) {
      displayName = userRow.displayName;
      avatarUrl = userRow.avatarUrl ?? null;
      isExternal = userRow.role === "guest";
    }
  }

  const activeSession = await findActiveBreakoutSession(callSession.id, ["open", "closing"]);
  const now = new Date();

  let targetLkRoom = callSession.livekitRoomName;
  let roomName = "Общий зал";
  let isMainRoom = true;

  if (roomId === null) {
    if (activeSession) {
      const [myAssignment] = await db
        .select()
        .from(breakoutAssignments)
        .where(
          and(
            eq(breakoutAssignments.breakoutSessionId, activeSession.id),
            eq(breakoutAssignments.participantIdentity, identity),
          ),
        )
        .limit(1);

      if (
        activeSession.status === "open" &&
        !canManage &&
        !activeSession.allowReturnToMain &&
        myAssignment?.currentRoomId != null
      ) {
        throw new BreakoutServiceError(403, "Возврат в общий зал отключён настройками организатора");
      }

      if (myAssignment) {
        await db
          .update(breakoutAssignments)
          .set({ currentRoomId: null, updatedAt: now })
          .where(eq(breakoutAssignments.id, myAssignment.id));
      }
    }
  } else {
    if (!activeSession) {
      const draftSession = await findActiveBreakoutSession(callSession.id, ["draft"]);
      if (draftSession) {
        throw new BreakoutServiceError(409, "Сессионные залы ещё не открыты");
      }
      throw new BreakoutServiceError(404, "Нет открытых сессионных залов");
    }

    const [room] = await db
      .select()
      .from(breakoutRooms)
      .where(and(eq(breakoutRooms.id, roomId), eq(breakoutRooms.breakoutSessionId, activeSession.id)))
      .limit(1);

    if (!room) {
      throw new BreakoutServiceError(404, "Сессионный зал не найден");
    }

    const [myAssignment] = await db
      .select()
      .from(breakoutAssignments)
      .where(
        and(
          eq(breakoutAssignments.breakoutSessionId, activeSession.id),
          eq(breakoutAssignments.participantIdentity, identity),
        ),
      )
      .limit(1);

    if (
      !canManage &&
      !activeSession.allowSelfSelect &&
      myAssignment?.breakoutRoomId !== roomId
    ) {
      throw new BreakoutServiceError(403, "Нет доступа к этому залу");
    }

    await db
      .insert(breakoutAssignments)
      .values({
        breakoutSessionId: activeSession.id,
        breakoutRoomId: myAssignment?.breakoutRoomId ?? null,
        participantIdentity: identity,
        userId: auth.kind === "user" ? auth.sub : null,
        displayName,
        isExternal,
        currentRoomId: roomId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          breakoutAssignments.breakoutSessionId,
          breakoutAssignments.participantIdentity,
        ],
        set: {
          currentRoomId: roomId,
          displayName,
          isExternal,
          updatedAt: now,
        },
      });

    if (canManage) {
      const resolvedRows = await db
        .update(breakoutHelpRequests)
        .set({
          status: "resolved",
          resolvedById: auth.kind === "user" ? auth.sub : null,
          resolvedAt: now,
        })
        .where(
          and(
            eq(breakoutHelpRequests.breakoutSessionId, activeSession.id),
            eq(breakoutHelpRequests.breakoutRoomId, roomId),
            eq(breakoutHelpRequests.status, "open"),
          ),
        )
        .returning();

      for (const hr of resolvedRows) {
        emitToRooms(
          [
            `meeting-host:${callSession.id}`,
            `conversation:${callSession.conversationId}`,
            `meeting:${callSession.id}`,
          ],
          "meeting:breakout_help_resolved",
          {
            meetingId: callSession.id,
            requestId: hr.id,
            roomId,
            resolvedByName: displayName,
          },
        );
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

  if (activeSession) {
    void emitBreakoutState(callSession, activeSession).catch(() => {});
  }

  return {
    meetingId: callSession.id,
    roomId,
    roomName,
    isMainRoom,
    livekit: {
      url: env.LIVEKIT_PUBLIC_URL,
      roomName: targetLkRoom,
      token,
    },
    participant: {
      identity,
      displayName,
      isExternal,
    },
  };
}

/**
 * Broadcasts an organizer/moderator announcement across all breakout rooms and the main room.
 */
export async function broadcastToBreakoutRooms(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  message: string,
): Promise<{ broadcast: BreakoutBroadcastDTO; state: BreakoutSessionStateDTO }> {
  const userAuth = await requireModeratorRights(callSession, auth);
  const session = await findActiveBreakoutSession(callSession.id, ["open", "closing"]);
  if (!session) {
    throw new BreakoutServiceError(409, "Нет открытых сессионных залов");
  }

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
    .set({
      lastBroadcast: broadcast,
      updatedAt: now,
    })
    .where(eq(breakoutSessions.id, session.id))
    .returning();

  emitToRooms(
    [`conversation:${callSession.conversationId}`, `meeting:${callSession.id}`],
    "meeting:breakout_broadcast",
    {
      meetingId: callSession.id,
      broadcast,
    },
  );

  const publicSession = await emitBreakoutState(callSession, updated ?? session);
  const state = buildStateFromPublicDto(callSession, userAuth, true, publicSession);

  return { broadcast, state };
}

/**
 * Creates (or returns existing deduplicated) open help request from a participant in a breakout room.
 */
export async function requestBreakoutHelp(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  roomId?: string,
): Promise<BreakoutHelpRequestDTO> {
  if (callSession.status === "ended") {
    throw new BreakoutServiceError(409, "Встреча уже завершена");
  }

  const session = await findActiveBreakoutSession(callSession.id, ["open", "closing"]);
  if (!session) {
    throw new BreakoutServiceError(409, "Нет открытых сессионных залов");
  }

  const identity = getActorIdentity(auth);
  const [rooms, [assignment]] = await Promise.all([
    db
      .select()
      .from(breakoutRooms)
      .where(eq(breakoutRooms.breakoutSessionId, session.id)),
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
    const requested = roomById.get(roomId);
    if (!requested) {
      throw new BreakoutServiceError(404, "Сессионный зал не найден");
    }
    if (assignment?.currentRoomId === roomId) {
      targetRoom = requested;
    } else {
      const live = await listLiveNonAgentParticipants(requested.livekitRoomName);
      if (live.some((p) => p.identity === identity)) {
        targetRoom = requested;
      } else {
        throw new BreakoutServiceError(400, "Вы не находитесь в этом сессионном зале");
      }
    }
  } else if (assignment?.currentRoomId && roomById.has(assignment.currentRoomId)) {
    targetRoom = roomById.get(assignment.currentRoomId);
  } else {
    const liveLists = await Promise.all(
      rooms.map((r) => listLiveNonAgentParticipants(r.livekitRoomName)),
    );
    const liveRoomIdx = liveLists.findIndex((list) => list.some((p) => p.identity === identity));
    if (liveRoomIdx >= 0) {
      targetRoom = rooms[liveRoomIdx];
    }
  }

  if (!targetRoom) {
    throw new BreakoutServiceError(400, "Позвать организатора можно только из сессионного зала");
  }

  const [existingOpen] = await db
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

  if (existingOpen) {
    return {
      id: existingOpen.id,
      roomId: targetRoom.id,
      roomName: targetRoom.name,
      requesterIdentity: existingOpen.requesterIdentity,
      requesterName: existingOpen.requesterName,
      status: existingOpen.status,
      createdAt: existingOpen.createdAt.toISOString(),
    };
  }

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

  const dto: BreakoutHelpRequestDTO = {
    id: inserted!.id,
    roomId: targetRoom.id,
    roomName: targetRoom.name,
    requesterIdentity: inserted!.requesterIdentity,
    requesterName: inserted!.requesterName,
    status: inserted!.status,
    createdAt: inserted!.createdAt.toISOString(),
  };

  emitToRooms([`meeting-host:${callSession.id}`], "meeting:breakout_help_requested", {
    meetingId: callSession.id,
    request: dto,
  });

  await emitBreakoutState(callSession, session);

  return dto;
}

/**
 * Resolves an open breakout room help request as a host/moderator.
 */
export async function resolveBreakoutHelp(
  callSession: CallSessionRow,
  auth: UserTokenPayload | GuestTokenPayload,
  requestId: string,
): Promise<{ ok: true; requestId: string; roomId: string }> {
  const userAuth = await requireModeratorRights(callSession, auth);
  if (!UUID_REGEX.test(requestId)) {
    throw new BreakoutServiceError(404, "Запрос о помощи не найден");
  }

  const [match] = await db
    .select({
      help: breakoutHelpRequests,
      session: breakoutSessions,
    })
    .from(breakoutHelpRequests)
    .innerJoin(breakoutSessions, eq(breakoutHelpRequests.breakoutSessionId, breakoutSessions.id))
    .where(
      and(
        eq(breakoutHelpRequests.id, requestId),
        eq(breakoutSessions.callSessionId, callSession.id),
      ),
    )
    .limit(1);

  if (!match) {
    throw new BreakoutServiceError(404, "Запрос о помощи не найден");
  }

  const [resolved] = await db
    .update(breakoutHelpRequests)
    .set({
      status: "resolved",
      resolvedById: userAuth.sub,
      resolvedAt: new Date(),
    })
    .where(
      and(
        eq(breakoutHelpRequests.id, requestId),
        eq(breakoutHelpRequests.status, "open"),
      ),
    )
    .returning();

  if (resolved) {
    emitToRooms(
      [
        `meeting-host:${callSession.id}`,
        `conversation:${callSession.conversationId}`,
        `meeting:${callSession.id}`,
      ],
      "meeting:breakout_help_resolved",
      {
        meetingId: callSession.id,
        requestId: resolved.id,
        roomId: resolved.breakoutRoomId,
        resolvedByName: userAuth.displayName,
      },
    );
  }

  const activeSession = await findActiveBreakoutSession(callSession.id);
  if (activeSession) {
    await emitBreakoutState(callSession, activeSession);
  }

  return {
    ok: true,
    requestId: match.help.id,
    roomId: match.help.breakoutRoomId,
  };
}
