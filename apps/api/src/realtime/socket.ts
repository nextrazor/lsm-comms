import type { Server as HttpServer } from "node:http";
import type {
  ClientToServerEvents,
  PublicUser,
  ServerToClientEvents,
  UserPresenceDTO,
  UserRole,
} from "@lsm/shared";
import { and, eq, inArray } from "drizzle-orm";
import { Server, type Socket } from "socket.io";
import { db } from "../db/index.js";
import {
  callInvites,
  callSessions,
  conversationMembers,
  meetingParticipants,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import { isValidUuid } from "../lib/http.js";
import { type AnyAuthToken, verifyAuthToken } from "../services/auth.js";
import { assertConversationAccess } from "../services/conversation-access.js";
import { getCallModerationRights } from "../services/meeting-security.js";
import { markUserActivatedIfNeeded } from "../services/user-activity.js";
import { clearSocketPresenceState, setSocketPresenceState } from "./client-focus.js";
import {
  extractConversationIdPayload,
  setBoundedMap,
  verifyLobbyWaitingToken,
} from "./socket-helpers.js";

const TYPING_THROTTLE_MS = 1_500;
const TYPING_CACHE_TTL_MS = 10_000;
const MAX_CACHED_USERS = 5_000;
const LIVEKIT_CALL_TTL_MS = 12 * 3_600_000;
export type AppSocketServer = Server<ClientToServerEvents, ServerToClientEvents>;
type SocketAuth = AnyAuthToken | { kind: "lobby"; requestId: string };

let ioInstance: AppSocketServer | null = null;
let activeGuestSocketCount = 0;
const userSockets = new Map<string, Set<string>>();
const userRoles = new Map<string, UserRole>();
const userLastSeen = new Map<string, string>();
const userCallSockets = new Map<string, Map<string, Set<string>>>();
const userLivekitCalls = new Map<string, Map<string, Set<string>>>();
const livekitCallMarkedAt = new Map<string, number>();
const socketCalls = new Map<string, Set<string>>();
const typingThrottle = new Map<string, number>();
const socketTypingConvs = new Map<string, Set<string>>();

const typingPruneTimer = setInterval(() => {
  const now = Date.now();
  const typingCutoff = now - TYPING_CACHE_TTL_MS;
  const lkCutoff = now - LIVEKIT_CALL_TTL_MS;
  for (const [k, ts] of typingThrottle) if (ts < typingCutoff) typingThrottle.delete(k);
  for (const [callId, markedAt] of livekitCallMarkedAt)
    if (markedAt < lkCutoff && !hasActiveCallSockets(callId)) clearCallPresence(callId);
}, 30_000);
typingPruneTimer.unref?.();
export const stopSocketTimers = (): void => clearInterval(typingPruneTimer);

export function getUserPresence(userId: string): UserPresenceDTO {
  if (
    (userLivekitCalls.get(userId)?.size ?? 0) > 0 ||
    ((userSockets.get(userId)?.size ?? 0) > 0 && (userCallSockets.get(userId)?.size ?? 0) > 0)
  )
    return { userId, status: "in_call", lastSeenAt: null };
  if ((userSockets.get(userId)?.size ?? 0) > 0)
    return { userId, status: "online", lastSeenAt: null };
  return { userId, status: "offline", lastSeenAt: userLastSeen.get(userId) ?? null };
}
export const isUserInActiveCall = (userId: string): boolean =>
  getUserPresence(userId).status === "in_call";
export const getUsersPresenceList = (userIds: string[]): UserPresenceDTO[] =>
  userIds.map(getUserPresence);

export function hasActiveCallSockets(callSessionId: string): boolean {
  for (const [uid, calls] of userCallSockets)
    if ((calls.get(callSessionId)?.size ?? 0) > 0 && (userSockets.get(uid)?.size ?? 0) > 0)
      return true;
  return false;
}

export function getActiveCallSessionCount(): number {
  const activeIds = new Set<string>();
  for (const [uid, calls] of userCallSockets) {
    if ((userSockets.get(uid)?.size ?? 0) === 0) continue;
    for (const [callId, sockets] of calls) if (sockets.size > 0) activeIds.add(callId);
  }
  return activeIds.size;
}

export function getSocketMetrics(): { onlineUsers: number; activeSockets: number } {
  let activeSockets = activeGuestSocketCount;
  for (const sockets of userSockets.values()) activeSockets += sockets.size;
  return { onlineUsers: userSockets.size, activeSockets };
}

export function getActiveCallParticipantIds(callSessionId: string): Set<string> {
  const ids = new Set<string>();
  for (const [uid, calls] of userCallSockets) {
    if ((calls.get(callSessionId)?.size ?? 0) > 0 && (userSockets.get(uid)?.size ?? 0) > 0)
      ids.add(uid);
  }
  for (const [uid, lk] of userLivekitCalls) {
    if ((lk.get(callSessionId)?.size ?? 0) > 0) ids.add(uid);
  }
  return ids;
}

async function emitUserScopedEvent<E extends "presence:update" | "user:profile_updated">(
  userId: string,
  knownRole: UserRole | undefined,
  event: E,
  payload: Parameters<ServerToClientEvents[E]>[0],
): Promise<void> {
  const io = ioInstance;
  if (!io) return;
  try {
    let role = knownRole ?? userRoles.get(userId);
    if (!role) {
      const [row] = await db
        .select({ role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!row) return;
      role = row.role;
      setBoundedMap(userRoles, userId, role);
    }
    const emitRoom = (target: ReturnType<AppSocketServer["to"]>) =>
      (target as unknown as { emit: (ev: E, d: typeof payload) => void }).emit(event, payload);
    const convIds =
      role === "guest" || activeGuestSocketCount > 0
        ? (
            await db
              .select({ conversationId: conversationMembers.conversationId })
              .from(conversationMembers)
              .where(eq(conversationMembers.userId, userId))
          ).map((r) => r.conversationId)
        : [];
    if (role !== "guest") {
      emitRoom(io.to("employees").to(`user:${userId}`));
      if (convIds.length > 0) {
        for (const peer of await db
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .innerJoin(users, eq(conversationMembers.userId, users.id))
          .where(
            and(inArray(conversationMembers.conversationId, convIds), eq(users.role, "guest")),
          )) {
          emitRoom(io.to(`user:${peer.userId}`));
        }
      }
      return;
    }
    const rooms = new Set<string>([`user:${userId}`]);
    if (convIds.length > 0) {
      (
        await db
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(inArray(conversationMembers.conversationId, convIds))
      ).forEach((p) => {
        rooms.add(`user:${p.userId}`);
      });
    }
    for (const room of rooms) emitRoom(io.to(room));
  } catch {
    /* ignore transient DB failure */
  }
}

const emitPresenceUpdate = (userId: string, knownRole?: UserRole) =>
  emitUserScopedEvent(userId, knownRole, "presence:update", getUserPresence(userId));
export const emitUserProfileUpdated = (user: PublicUser) =>
  emitUserScopedEvent(user.id, user.role, "user:profile_updated", user);

function addNestedCallEntry(
  map: Map<string, Map<string, Set<string>>>,
  k1: string,
  k2: string,
  val: string,
): void {
  let inner = map.get(k1);
  if (!inner) {
    inner = new Map();
    map.set(k1, inner);
  }
  let set = inner.get(k2);
  if (!set) {
    set = new Set();
    inner.set(k2, set);
  }
  set.add(val);
}
function removeNestedCallEntry(
  map: Map<string, Map<string, Set<string>>>,
  k1: string,
  k2: string,
  val: string,
): void {
  const inner = map.get(k1);
  const set = inner?.get(k2);
  if (!inner || !set) return;
  set.delete(val);
  if (set.size === 0) inner.delete(k2);
  if (inner.size === 0) map.delete(k1);
}
function addUserCallSocket(userId: string, callSessionId: string, socketId: string): boolean {
  const prev = getUserPresence(userId).status;
  addNestedCallEntry(userCallSockets, userId, callSessionId, socketId);
  let sc = socketCalls.get(socketId);
  if (!sc) {
    sc = new Set();
    socketCalls.set(socketId, sc);
  }
  sc.add(callSessionId);
  return prev !== getUserPresence(userId).status;
}
function removeUserCallSocket(userId: string, callSessionId: string, socketId: string): boolean {
  const prev = getUserPresence(userId).status;
  removeNestedCallEntry(userCallSockets, userId, callSessionId, socketId);
  const sc = socketCalls.get(socketId);
  if (sc) {
    sc.delete(callSessionId);
    if (sc.size === 0) socketCalls.delete(socketId);
  }
  return prev !== getUserPresence(userId).status;
}

export function markUserInLivekitCall(
  userId: string,
  callSessionId: string,
  roomName: string,
  participantSid?: string | null,
): void {
  if (!userId || !callSessionId || !roomName) return;
  const prev = getUserPresence(userId).status;
  setBoundedMap(livekitCallMarkedAt, callSessionId, Date.now());
  addNestedCallEntry(
    userLivekitCalls,
    userId,
    callSessionId,
    participantSid ? `${roomName}:${participantSid}` : roomName,
  );
  if (prev !== getUserPresence(userId).status) void emitPresenceUpdate(userId);
}

export function unmarkUserInLivekitCall(
  userId: string,
  callSessionId: string,
  roomName: string,
  participantSid?: string | null,
): void {
  if (!userId || !callSessionId || !roomName) return;
  const prev = getUserPresence(userId).status;
  removeNestedCallEntry(
    userLivekitCalls,
    userId,
    callSessionId,
    participantSid ? `${roomName}:${participantSid}` : roomName,
  );
  let stillHasCall = false;
  for (const lk of userLivekitCalls.values())
    if (lk.has(callSessionId)) {
      stillHasCall = true;
      break;
    }
  if (!stillHasCall) livekitCallMarkedAt.delete(callSessionId);
  if (prev !== getUserPresence(userId).status) void emitPresenceUpdate(userId);
}

export function clearCallPresence(callSessionId: string): void {
  livekitCallMarkedAt.delete(callSessionId);
  const candidateIds = new Set<string>();
  for (const [uid, calls] of userCallSockets) if (calls.has(callSessionId)) candidateIds.add(uid);
  for (const [uid, lk] of userLivekitCalls) if (lk.has(callSessionId)) candidateIds.add(uid);
  const affected: string[] = [];
  for (const uid of candidateIds) {
    const prev = getUserPresence(uid).status;
    const calls = userCallSockets.get(uid);
    if (calls?.has(callSessionId)) {
      for (const sid of calls.get(callSessionId) ?? []) {
        const sc = socketCalls.get(sid);
        if (sc) {
          sc.delete(callSessionId);
          if (sc.size === 0) socketCalls.delete(sid);
        }
      }
      calls.delete(callSessionId);
      if (calls.size === 0) userCallSockets.delete(uid);
    }
    const lk = userLivekitCalls.get(uid);
    if (lk?.has(callSessionId)) {
      lk.delete(callSessionId);
      if (lk.size === 0) userLivekitCalls.delete(uid);
    }
    if (getUserPresence(uid).status !== prev) affected.push(uid);
  }
  affected.forEach((uid) => void emitPresenceUpdate(uid));
}

function stopTypingInConv(
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
  userId: string,
  displayName: string,
  conversationId: string,
): void {
  typingThrottle.delete(`${userId}:${conversationId}`);
  socket
    .to(`conversation:${conversationId}`)
    .emit("conversation:typing", { conversationId, userId, displayName, isTyping: false });
}

export function attachSocketServer(httpServer: HttpServer): AppSocketServer {
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    pingInterval: 15_000,
    pingTimeout: 10_000,
    cors: {
      origin: (origin, cb) =>
        cb(
          null,
          !origin ||
            origin === env.WEB_URL ||
            (process.env.NODE_ENV !== "production" &&
              /^https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$/i.test(origin)),
        ),
      credentials: true,
    },
  });

  io.use((socket, next) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      next(err);
    };
    void (async () => {
      const token =
        typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : null;
      if (token) {
        const auth = await verifyAuthToken(token);
        if (!auth) {
          finish(new Error("Invalid token"));
          return;
        }
        socket.data.auth = auth;
        finish();
        return;
      }
      const reqId =
        typeof socket.handshake.auth?.lobbyRequestId === "string"
          ? socket.handshake.auth.lobbyRequestId
          : null;
      const wt =
        typeof socket.handshake.auth?.waitingToken === "string"
          ? socket.handshake.auth.waitingToken
          : null;
      if (reqId && wt && (await verifyLobbyWaitingToken(reqId, wt))) {
        socket.data.auth = { kind: "lobby", requestId: reqId } satisfies SocketAuth;
        finish();
        return;
      }
      finish(reqId && wt ? new Error("Invalid lobby token") : new Error("Unauthorized"));
    })().catch((err) => {
      finish(err instanceof Error ? err : new Error("Unauthorized"));
    });
  });

  io.on("connection", (socket) => {
    const auth = socket.data.auth as SocketAuth;
    const callJoinGen = new Map<string, number>();
    let socketDisconnected = false;
    const isGuestSocket = auth.kind === "guest" || (auth.kind === "user" && auth.role === "guest");
    if (isGuestSocket) activeGuestSocketCount += 1;
    const bumpGen = (id: string) => callJoinGen.set(id, (callJoinGen.get(id) ?? 0) + 1);

    if (auth.kind === "user") {
      void markUserActivatedIfNeeded(auth.sub);
      void socket.join(`user:${auth.sub}`);
      if (auth.role !== "guest") void socket.join("employees");
      setBoundedMap(userRoles, auth.sub, auth.role, MAX_CACHED_USERS);
      userLastSeen.delete(auth.sub);
      const prev = getUserPresence(auth.sub).status;
      let set = userSockets.get(auth.sub);
      if (!set) {
        set = new Set();
        userSockets.set(auth.sub, set);
      }
      set.add(socket.id);
      if (getUserPresence(auth.sub).status !== prev) void emitPresenceUpdate(auth.sub, auth.role);
      socket.emit("presence:update", getUserPresence(auth.sub));

      socket.on("meeting:join_host", async (meetingId) => {
        if (typeof meetingId !== "string" || !isValidUuid(meetingId)) return;
        try {
          const [meeting] = await db
            .select({
              id: callSessions.id,
              conversationId: callSessions.conversationId,
              kind: callSessions.kind,
              createdById: callSessions.createdById,
            })
            .from(callSessions)
            .where(eq(callSessions.id, meetingId))
            .limit(1);
          if (meeting && (await getCallModerationRights(auth, meeting)).canModerate)
            void socket.join(`meeting-host:${meetingId}`);
        } catch {
          /* ignore */
        }
      });
      socket.on("meeting:leave_host", (meetingId) => {
        if (typeof meetingId === "string") void socket.leave(`meeting-host:${meetingId}`);
      });

      socket.on("call:join", async (callSessionId) => {
        if (typeof callSessionId !== "string" || !isValidUuid(callSessionId)) return;
        const gen = callJoinGen.get(callSessionId) ?? 0;
        const stale = () =>
          socketDisconnected || !socket.connected || (callJoinGen.get(callSessionId) ?? 0) !== gen;
        try {
          const [session] = await db
            .select({
              id: callSessions.id,
              conversationId: callSessions.conversationId,
              createdById: callSessions.createdById,
            })
            .from(callSessions)
            .where(eq(callSessions.id, callSessionId))
            .limit(1);
          if (!session || stale()) return;
          let allowed = auth.role === "admin" || session.createdById === auth.sub;
          if (!allowed) {
            const [m, p, i] = await Promise.all([
              db
                .select({ id: conversationMembers.id })
                .from(conversationMembers)
                .where(
                  and(
                    eq(conversationMembers.conversationId, session.conversationId),
                    eq(conversationMembers.userId, auth.sub),
                  ),
                )
                .limit(1),
              db
                .select({ id: meetingParticipants.id })
                .from(meetingParticipants)
                .where(
                  and(
                    eq(meetingParticipants.callSessionId, session.id),
                    eq(meetingParticipants.userId, auth.sub),
                  ),
                )
                .limit(1),
              db
                .select({ id: callInvites.id })
                .from(callInvites)
                .where(
                  and(
                    eq(callInvites.callSessionId, session.id),
                    eq(callInvites.inviteeId, auth.sub),
                  ),
                )
                .limit(1),
            ]);
            allowed = Boolean(m[0] || p[0] || i[0]);
          }
          if (!allowed || stale()) return;
          void socket.join(`call:${callSessionId}`);
          void socket.join(`meeting:${callSessionId}`);
          if (addUserCallSocket(auth.sub, callSessionId, socket.id))
            void emitPresenceUpdate(auth.sub, auth.role);
        } catch {
          /* ignore */
        }
      });

      socket.on("call:leave", (callSessionId) => {
        if (typeof callSessionId !== "string") return;
        bumpGen(callSessionId);
        void socket.leave(`call:${callSessionId}`);
        void socket.leave(`meeting:${callSessionId}`);
        if (removeUserCallSocket(auth.sub, callSessionId, socket.id))
          void emitPresenceUpdate(auth.sub, auth.role);
      });

      socket.on("client:presence_state", (payload) => {
        setSocketPresenceState(socket.id, auth.sub, payload);
      });
    } else if (auth.kind === "guest") {
      void socket.join(`conversation:${auth.conversationId}`);
      if (auth.meetingId && !auth.readonly) {
        void socket.join(`call:${auth.meetingId}`);
        void socket.join(`meeting:${auth.meetingId}`);
      }
      socket.on("call:join", (id) => {
        if (!auth.readonly && typeof id === "string" && id === auth.meetingId) {
          void socket.join(`call:${id}`);
          void socket.join(`meeting:${id}`);
        }
      });
      socket.on("call:leave", (id) => {
        if (typeof id === "string") {
          void socket.leave(`call:${id}`);
          void socket.leave(`meeting:${id}`);
        }
      });
    } else if (auth.kind === "lobby") {
      void socket.join(`lobby:${auth.requestId}`);
      socket.on("lobby:watch", async (p) => {
        if (
          p?.requestId &&
          p?.waitingToken &&
          (await verifyLobbyWaitingToken(p.requestId, p.waitingToken))
        )
          void socket.join(`lobby:${p.requestId}`);
      });
    }

    socket.on("conversation:join", async (conversationId) => {
      if (
        auth.kind === "lobby" ||
        typeof conversationId !== "string" ||
        !isValidUuid(conversationId)
      )
        return;
      if (
        (auth.kind === "guest" && auth.conversationId !== conversationId) ||
        (auth.kind === "connector" && !auth.capabilities.includes("chat_read"))
      )
        return;
      try {
        if ((await assertConversationAccess(auth, conversationId, "read")).ok)
          void socket.join(`conversation:${conversationId}`);
      } catch {
        /* ignore */
      }
    });

    socket.on("conversation:leave", (conversationId) => {
      if (typeof conversationId !== "string") return;
      if (
        (auth.kind === "user" || auth.kind === "guest") &&
        socketTypingConvs.get(socket.id)?.delete(conversationId)
      )
        stopTypingInConv(socket, auth.sub, auth.displayName, conversationId);
      void socket.leave(`conversation:${conversationId}`);
    });

    socket.on("typing:start", (payload) => {
      if (auth.kind !== "user" && (auth.kind !== "guest" || auth.readonly)) return;
      const cid = extractConversationIdPayload(payload);
      if (
        !cid ||
        (auth.kind === "guest" && auth.conversationId !== cid) ||
        !socket.rooms.has(`conversation:${cid}`)
      )
        return;
      const key = `${auth.sub}:${cid}`;
      const now = Date.now();
      const last = typingThrottle.get(key);
      if (last !== undefined && now - last < TYPING_THROTTLE_MS) return;
      setBoundedMap(typingThrottle, key, now);
      let set = socketTypingConvs.get(socket.id);
      if (!set) {
        set = new Set();
        socketTypingConvs.set(socket.id, set);
      }
      set.add(cid);
      socket.to(`conversation:${cid}`).emit("conversation:typing", {
        conversationId: cid,
        userId: auth.sub,
        displayName: auth.displayName,
        isTyping: true,
      });
    });

    socket.on("typing:stop", (payload) => {
      if (auth.kind !== "user" && auth.kind !== "guest") return;
      const cid = extractConversationIdPayload(payload);
      if (!cid || (auth.kind === "guest" && auth.conversationId !== cid)) return;
      if (
        (socketTypingConvs.get(socket.id)?.delete(cid) ?? false) ||
        socket.rooms.has(`conversation:${cid}`)
      )
        stopTypingInConv(socket, auth.sub, auth.displayName, cid);
    });

    socket.on("disconnect", () => {
      clearSocketPresenceState(socket.id);
      if (isGuestSocket) activeGuestSocketCount = Math.max(0, activeGuestSocketCount - 1);
      if (auth.kind === "user" || auth.kind === "guest") {
        const convs = socketTypingConvs.get(socket.id);
        if (convs) {
          for (const cid of convs) stopTypingInConv(socket, auth.sub, auth.displayName, cid);
          socketTypingConvs.delete(socket.id);
        }
      }
      if (auth.kind === "user") {
        socketDisconnected = true;
        for (const id of callJoinGen.keys()) bumpGen(id);
        const prev = getUserPresence(auth.sub).status;
        const calls = socketCalls.get(socket.id);
        if (calls) {
          for (const id of Array.from(calls)) removeUserCallSocket(auth.sub, id, socket.id);
          socketCalls.delete(socket.id);
        }
        const set = userSockets.get(auth.sub);
        if (set) {
          set.delete(socket.id);
          if (set.size === 0) {
            userSockets.delete(auth.sub);
            setBoundedMap(userLastSeen, auth.sub, new Date().toISOString());
          }
        }
        if (getUserPresence(auth.sub).status !== prev) void emitPresenceUpdate(auth.sub, auth.role);
      }
    });
  });

  ioInstance = io;
  return io;
}

export const getSocketServer = (): AppSocketServer | null => ioInstance;
