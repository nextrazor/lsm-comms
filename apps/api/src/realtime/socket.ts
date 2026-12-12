import { createHash, timingSafeEqual } from "node:crypto";
import type { Server as HttpServer } from "node:http";
import { and, eq, inArray } from "drizzle-orm";
import { Server, type Socket } from "socket.io";
import type {
  ClientToServerEvents,
  PublicUser,
  ServerToClientEvents,
  UserPresenceDTO,
  UserRole,
} from "@lsm/shared";
import { db } from "../db/index.js";
import { callInvites, callSessions, conversationMembers, lobbyRequests, meetingParticipants, users } from "../db/schema.js";
import { env } from "../env.js";
import { isValidUuid } from "../lib/http.js";
import { assertConversationAccess } from "../routes/messenger.js";
import { verifyAuthToken, type AnyAuthToken } from "../services/auth.js";
import { getCallModerationRights } from "../services/meeting-security.js";

const TYPING_THROTTLE_MS = 1_500;
const TYPING_CACHE_TTL_MS = 10_000;

export type AppSocketServer = Server<ClientToServerEvents, ServerToClientEvents>;
type SocketAuth = AnyAuthToken | { kind: "lobby"; requestId: string };

let ioInstance: AppSocketServer | null = null;
const userSockets = new Map<string, Set<string>>();
const userRoles = new Map<string, UserRole>();
const userLastSeen = new Map<string, string>();
const userCallSockets = new Map<string, Map<string, Set<string>>>();
const userLivekitCalls = new Map<string, Map<string, Set<string>>>();
const socketCalls = new Map<string, Set<string>>();
const typingThrottle = new Map<string, number>();
const socketTypingConvs = new Map<string, Set<string>>();

const typingPruneTimer = setInterval(() => {
  const cutoff = Date.now() - TYPING_CACHE_TTL_MS;
  for (const [k, ts] of typingThrottle) if (ts < cutoff) typingThrottle.delete(k);
}, 30_000);
typingPruneTimer.unref?.();

export function stopSocketTimers(): void {
  clearInterval(typingPruneTimer);
}

export function getUserPresence(userId: string): UserPresenceDTO {
  if ((userLivekitCalls.get(userId)?.size ?? 0) > 0 || ((userSockets.get(userId)?.size ?? 0) > 0 && (userCallSockets.get(userId)?.size ?? 0) > 0)) {
    return { userId, status: "in_call", lastSeenAt: null };
  }
  if ((userSockets.get(userId)?.size ?? 0) > 0) return { userId, status: "online", lastSeenAt: null };
  return { userId, status: "offline", lastSeenAt: userLastSeen.get(userId) ?? null };
}

export const isUserInActiveCall = (userId: string): boolean => getUserPresence(userId).status === "in_call";

export function hasActiveCallSockets(callSessionId: string): boolean {
  for (const [uid, calls] of userCallSockets) {
    if ((calls.get(callSessionId)?.size ?? 0) > 0 && (userSockets.get(uid)?.size ?? 0) > 0) return true;
  }
  return false;
}

export const getUsersPresenceList = (userIds: string[]): UserPresenceDTO[] => userIds.map(getUserPresence);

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
      const [row] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
      if (!row) return;
      role = row.role;
      userRoles.set(userId, role);
    }
    const convRows = await db.select({ conversationId: conversationMembers.conversationId }).from(conversationMembers).where(eq(conversationMembers.userId, userId));
    const convIds = convRows.map((r) => r.conversationId);

    if (role === "guest") {
      const rooms = new Set<string>([`user:${userId}`]);
      if (convIds.length > 0) {
        const peers = await db.select({ userId: conversationMembers.userId }).from(conversationMembers).where(inArray(conversationMembers.conversationId, convIds));
        peers.forEach((p) => rooms.add(`user:${p.userId}`));
      }
      for (const room of rooms) (io.to(room) as unknown as { emit: (ev: E, d: typeof payload) => void }).emit(event, payload);
      return;
    }

    (io.to("employees").to(`user:${userId}`) as unknown as { emit: (ev: E, d: typeof payload) => void }).emit(event, payload);
    if (convIds.length > 0) {
      const guestPeers = await db.select({ userId: conversationMembers.userId }).from(conversationMembers)
        .innerJoin(users, eq(conversationMembers.userId, users.id))
        .where(and(inArray(conversationMembers.conversationId, convIds), eq(users.role, "guest")));
      for (const peer of guestPeers) (io.to(`user:${peer.userId}`) as unknown as { emit: (ev: E, d: typeof payload) => void }).emit(event, payload);
    }
  } catch { /* ignore transient DB failure */ }
}

const emitPresenceUpdate = (userId: string, knownRole?: UserRole) =>
  emitUserScopedEvent(userId, knownRole, "presence:update", getUserPresence(userId));

export const emitUserProfileUpdated = (user: PublicUser) =>
  emitUserScopedEvent(user.id, user.role, "user:profile_updated", user);

function addNestedCallEntry(map: Map<string, Map<string, Set<string>>>, k1: string, k2: string, val: string): void {
  let inner = map.get(k1);
  if (!inner) { inner = new Map(); map.set(k1, inner); }
  let set = inner.get(k2);
  if (!set) { set = new Set(); inner.set(k2, set); }
  set.add(val);
}

function removeNestedCallEntry(map: Map<string, Map<string, Set<string>>>, k1: string, k2: string, val: string): void {
  const inner = map.get(k1), set = inner?.get(k2);
  if (!inner || !set) return;
  set.delete(val);
  if (set.size === 0) inner.delete(k2);
  if (inner.size === 0) map.delete(k1);
}

function addUserCallSocket(userId: string, callSessionId: string, socketId: string): boolean {
  const prev = getUserPresence(userId).status;
  addNestedCallEntry(userCallSockets, userId, callSessionId, socketId);
  let sc = socketCalls.get(socketId);
  if (!sc) { sc = new Set(); socketCalls.set(socketId, sc); }
  sc.add(callSessionId);
  return prev !== getUserPresence(userId).status;
}

function removeUserCallSocket(userId: string, callSessionId: string, socketId: string): boolean {
  const prev = getUserPresence(userId).status;
  removeNestedCallEntry(userCallSockets, userId, callSessionId, socketId);
  const sc = socketCalls.get(socketId);
  if (sc) { sc.delete(callSessionId); if (sc.size === 0) socketCalls.delete(socketId); }
  return prev !== getUserPresence(userId).status;
}

export function markUserInLivekitCall(userId: string, callSessionId: string, roomName: string, participantSid?: string | null): void {
  if (!userId || !callSessionId || !roomName) return;
  const prev = getUserPresence(userId).status;
  addNestedCallEntry(userLivekitCalls, userId, callSessionId, participantSid ? `${roomName}:${participantSid}` : roomName);
  if (prev !== getUserPresence(userId).status) void emitPresenceUpdate(userId);
}

export function unmarkUserInLivekitCall(userId: string, callSessionId: string, roomName: string, participantSid?: string | null): void {
  if (!userId || !callSessionId || !roomName) return;
  const prev = getUserPresence(userId).status;
  removeNestedCallEntry(userLivekitCalls, userId, callSessionId, participantSid ? `${roomName}:${participantSid}` : roomName);
  if (prev !== getUserPresence(userId).status) void emitPresenceUpdate(userId);
}

export function clearCallPresence(callSessionId: string): void {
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
        if (sc) { sc.delete(callSessionId); if (sc.size === 0) socketCalls.delete(sid); }
      }
      calls.delete(callSessionId);
      if (calls.size === 0) userCallSockets.delete(uid);
    }
    const lk = userLivekitCalls.get(uid);
    if (lk?.has(callSessionId)) { lk.delete(callSessionId); if (lk.size === 0) userLivekitCalls.delete(uid); }
    if (getUserPresence(uid).status !== prev) affected.push(uid);
  }
  affected.forEach((uid) => void emitPresenceUpdate(uid));
}

function extractConversationIdPayload(payload: unknown): string | null {
  const raw = typeof payload === "string" ? payload : (payload && typeof payload === "object" && typeof (payload as { conversationId?: unknown }).conversationId === "string" ? (payload as { conversationId: string }).conversationId : null);
  return raw && isValidUuid(raw) ? raw : null;
}

async function verifyLobbyWaitingToken(requestId: string, waitingToken: string): Promise<boolean> {
  try {
    const [row] = await db.select({ waitingTokenHash: lobbyRequests.waitingTokenHash }).from(lobbyRequests).where(eq(lobbyRequests.id, requestId)).limit(1);
    if (!row) return false;
    const a = Buffer.from(createHash("sha256").update(waitingToken).digest("hex"), "utf8"), b = Buffer.from(row.waitingTokenHash, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  } catch { return false; }
}

function stopTypingInConv(socket: Socket<ClientToServerEvents, ServerToClientEvents>, userId: string, displayName: string, conversationId: string): void {
  typingThrottle.delete(`${userId}:${conversationId}`);
  socket.to(`conversation:${conversationId}`).emit("conversation:typing", { conversationId, userId, displayName, isTyping: false });
}

export function attachSocketServer(httpServer: HttpServer): AppSocketServer {
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    pingInterval: 15_000, pingTimeout: 10_000, connectionStateRecovery: { maxDisconnectionDuration: 120_000 },
    cors: {
      origin: (origin, cb) => {
        if (!origin || origin === env.WEB_URL || (process.env.NODE_ENV !== "production" && /^https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$/i.test(origin))) {
          cb(null, true); return;
        }
        cb(null, false);
      },
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    const token = typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : null;
    if (token) {
      const auth = await verifyAuthToken(token);
      if (!auth) return next(new Error("Invalid token"));
      socket.data.auth = auth;
      return next();
    }
    const lobbyRequestId = typeof socket.handshake.auth?.lobbyRequestId === "string" ? socket.handshake.auth.lobbyRequestId : null;
    const waitingToken = typeof socket.handshake.auth?.waitingToken === "string" ? socket.handshake.auth.waitingToken : null;
    if (lobbyRequestId && waitingToken && await verifyLobbyWaitingToken(lobbyRequestId, waitingToken)) {
      socket.data.auth = { kind: "lobby", requestId: lobbyRequestId } satisfies SocketAuth;
      return next();
    }
    return next(lobbyRequestId && waitingToken ? new Error("Invalid lobby token") : new Error("Unauthorized"));
  });

  io.on("connection", (socket) => {
    const auth = socket.data.auth as SocketAuth;
    const callJoinGen = new Map<string, number>();
    let socketDisconnected = false;
    const bumpGen = (id: string) => callJoinGen.set(id, (callJoinGen.get(id) ?? 0) + 1);

    if (auth.kind === "user") {
      void socket.join(`user:${auth.sub}`);
      if (auth.role !== "guest") void socket.join("employees");
      userRoles.set(auth.sub, auth.role);
      const prev = getUserPresence(auth.sub).status;
      let set = userSockets.get(auth.sub);
      if (!set) { set = new Set(); userSockets.set(auth.sub, set); }
      set.add(socket.id);
      if (getUserPresence(auth.sub).status !== prev) void emitPresenceUpdate(auth.sub, auth.role);
      socket.emit("presence:update", getUserPresence(auth.sub));

      socket.on("meeting:join_host", async (meetingId) => {
        if (typeof meetingId !== "string" || !isValidUuid(meetingId)) return;
        try {
          const [meeting] = await db.select({ id: callSessions.id, conversationId: callSessions.conversationId, kind: callSessions.kind, createdById: callSessions.createdById })
            .from(callSessions).where(eq(callSessions.id, meetingId)).limit(1);
          if (meeting && (await getCallModerationRights(auth, meeting)).canModerate) void socket.join(`meeting-host:${meetingId}`);
        } catch { /* ignore */ }
      });
      socket.on("meeting:leave_host", (meetingId) => { if (typeof meetingId === "string") void socket.leave(`meeting-host:${meetingId}`); });

      socket.on("call:join", async (callSessionId) => {
        if (typeof callSessionId !== "string" || !isValidUuid(callSessionId)) return;
        const gen = callJoinGen.get(callSessionId) ?? 0;
        const stale = () => socketDisconnected || !socket.connected || (callJoinGen.get(callSessionId) ?? 0) !== gen;
        try {
          const [session] = await db.select({ id: callSessions.id, conversationId: callSessions.conversationId, createdById: callSessions.createdById }).from(callSessions).where(eq(callSessions.id, callSessionId)).limit(1);
          if (!session || stale()) return;
          let allowed = auth.role === "admin" || session.createdById === auth.sub;
          if (!allowed) allowed = Boolean((await db.select({ id: conversationMembers.id }).from(conversationMembers).where(and(eq(conversationMembers.conversationId, session.conversationId), eq(conversationMembers.userId, auth.sub))).limit(1))[0]);
          if (!allowed) allowed = Boolean((await db.select({ id: meetingParticipants.id }).from(meetingParticipants).where(and(eq(meetingParticipants.callSessionId, session.id), eq(meetingParticipants.userId, auth.sub))).limit(1))[0]);
          if (!allowed) allowed = Boolean((await db.select({ id: callInvites.id }).from(callInvites).where(and(eq(callInvites.callSessionId, session.id), eq(callInvites.inviteeId, auth.sub))).limit(1))[0]);
          if (!allowed || stale()) return;
          void socket.join(`call:${callSessionId}`); void socket.join(`meeting:${callSessionId}`);
          if (addUserCallSocket(auth.sub, callSessionId, socket.id)) void emitPresenceUpdate(auth.sub, auth.role);
        } catch { /* ignore */ }
      });

      socket.on("call:leave", (callSessionId) => {
        if (typeof callSessionId !== "string") return;
        bumpGen(callSessionId);
        void socket.leave(`call:${callSessionId}`); void socket.leave(`meeting:${callSessionId}`);
        if (removeUserCallSocket(auth.sub, callSessionId, socket.id)) void emitPresenceUpdate(auth.sub, auth.role);
      });
    } else if (auth.kind === "guest") {
      void socket.join(`conversation:${auth.conversationId}`);
      if (auth.meetingId) { void socket.join(`call:${auth.meetingId}`); void socket.join(`meeting:${auth.meetingId}`); }
      socket.on("call:join", (id) => { if (typeof id === "string" && id === auth.meetingId) { void socket.join(`call:${id}`); void socket.join(`meeting:${id}`); } });
      socket.on("call:leave", (id) => { if (typeof id === "string") { void socket.leave(`call:${id}`); void socket.leave(`meeting:${id}`); } });
    } else if (auth.kind === "lobby") {
      void socket.join(`lobby:${auth.requestId}`);
      socket.on("lobby:watch", async (p) => { if (p?.requestId && p?.waitingToken && await verifyLobbyWaitingToken(p.requestId, p.waitingToken)) void socket.join(`lobby:${p.requestId}`); });
    }

    socket.on("conversation:join", async (conversationId) => {
      if (auth.kind === "lobby" || typeof conversationId !== "string" || !isValidUuid(conversationId)) return;
      if ((auth.kind === "guest" && auth.conversationId !== conversationId) || (auth.kind === "connector" && !auth.capabilities.includes("chat_read"))) return;
      try { if ((await assertConversationAccess(auth, conversationId, "read")).ok) void socket.join(`conversation:${conversationId}`); } catch { /* ignore */ }
    });

    socket.on("conversation:leave", (conversationId) => {
      if (typeof conversationId !== "string") return;
      if ((auth.kind === "user" || auth.kind === "guest") && socketTypingConvs.get(socket.id)?.delete(conversationId)) {
        stopTypingInConv(socket, auth.sub, auth.displayName, conversationId);
      }
      void socket.leave(`conversation:${conversationId}`);
    });

    socket.on("typing:start", async (payload) => {
      if (auth.kind !== "user" && auth.kind !== "guest") return;
      const cid = extractConversationIdPayload(payload);
      if (!cid || (auth.kind === "guest" && auth.conversationId !== cid)) return;
      const key = `${auth.sub}:${cid}`, last = typingThrottle.get(key);
      if (last !== undefined && Date.now() - last < TYPING_THROTTLE_MS) return;
      try {
        if (!(await assertConversationAccess(auth, cid, "post")).ok) return;
        typingThrottle.set(key, Date.now());
        let set = socketTypingConvs.get(socket.id);
        if (!set) { set = new Set(); socketTypingConvs.set(socket.id, set); }
        set.add(cid);
        socket.to(`conversation:${cid}`).emit("conversation:typing", { conversationId: cid, userId: auth.sub, displayName: auth.displayName, isTyping: true });
      } catch { /* ignore */ }
    });

    socket.on("typing:stop", async (payload) => {
      if (auth.kind !== "user" && auth.kind !== "guest") return;
      const cid = extractConversationIdPayload(payload);
      if (!cid || (auth.kind === "guest" && auth.conversationId !== cid)) return;
      const wasActive = socketTypingConvs.get(socket.id)?.delete(cid) ?? false;
      try {
        if (wasActive || (await assertConversationAccess(auth, cid, "post")).ok) stopTypingInConv(socket, auth.sub, auth.displayName, cid);
      } catch { /* ignore */ }
    });

    socket.on("disconnect", () => {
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
        const prev = getUserPresence(auth.sub).status, calls = socketCalls.get(socket.id);
        if (calls) { for (const id of Array.from(calls)) removeUserCallSocket(auth.sub, id, socket.id); socketCalls.delete(socket.id); }
        const set = userSockets.get(auth.sub);
        if (set) { set.delete(socket.id); if (set.size === 0) { userSockets.delete(auth.sub); userLastSeen.set(auth.sub, new Date().toISOString()); } }
        if (getUserPresence(auth.sub).status !== prev) void emitPresenceUpdate(auth.sub, auth.role);
      }
    });
  });

  ioInstance = io;
  return io;
}

export const getSocketServer = (): AppSocketServer | null => ioInstance;
