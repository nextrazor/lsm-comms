import type { ClientToServerEvents, ServerToClientEvents } from "@lsm/shared/client";
import { io, type Socket, type SocketReservedEvents } from "socket.io-client";

export type MobileSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
export type MobileJoinEvent = "conversation:join" | "meeting:join_host" | "call:join";
export type MobileLeaveEvent = "conversation:leave" | "meeting:leave_host" | "call:leave";

type MobileSocketListenEvents = ServerToClientEvents & SocketReservedEvents;

interface RoomSubscription {
  joinEvent: MobileJoinEvent;
  leaveEvent: MobileLeaveEvent;
  roomId: string;
  count: number;
}

export function bindMobileSocketEvents(
  socket: MobileSocket,
  handlers: { [K in keyof MobileSocketListenEvents]?: MobileSocketListenEvents[K] },
): () => void {
  const raw = socket as unknown as {
    on: (ev: string, fn: (...args: never[]) => void) => unknown;
    off: (ev: string, fn: (...args: never[]) => void) => unknown;
  };
  const entries: Array<[string, (...args: never[]) => void]> = [];
  for (const key of Object.keys(handlers) as Array<keyof MobileSocketListenEvents>) {
    const fn = handlers[key];
    if (fn) {
      raw.on(key, fn as (...args: never[]) => void);
      entries.push([key, fn as (...args: never[]) => void]);
    }
  }
  return () => {
    for (const [ev, fn] of entries) raw.off(ev, fn);
  };
}

const roomRefCounts = new WeakMap<MobileSocket, Map<string, RoomSubscription>>();

function getRoomMap(socket: MobileSocket): Map<string, RoomSubscription> {
  let map = roomRefCounts.get(socket);
  if (!map) {
    map = new Map<string, RoomSubscription>();
    roomRefCounts.set(socket, map);
  }
  return map;
}

function emitRoomEvent(
  socket: MobileSocket,
  event: MobileJoinEvent | MobileLeaveEvent,
  roomId: string,
): void {
  (socket.emit as (ev: string, id: string) => void)(event, roomId);
}

export function retainMobileRoom(
  socket: MobileSocket,
  joinEvent: MobileJoinEvent,
  leaveEvent: MobileLeaveEvent,
  roomId: string,
): () => void {
  if (!roomId) return () => {};
  const map = getRoomMap(socket);
  const key = `${joinEvent}:${roomId}`;
  const existing = map.get(key);
  if (existing) {
    existing.count += 1;
  } else {
    map.set(key, { joinEvent, leaveEvent, roomId, count: 1 });
    if (socket.connected) {
      emitRoomEvent(socket, joinEvent, roomId);
    }
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = map.get(key);
    if (!current) return;
    current.count -= 1;
    if (current.count <= 0) {
      map.delete(key);
      if (socket.connected) {
        emitRoomEvent(socket, leaveEvent, roomId);
      }
    }
  };
}

export function joinMobileConversationRoom(
  socket: MobileSocket,
  conversationId: string,
): () => void {
  return retainMobileRoom(socket, "conversation:join", "conversation:leave", conversationId);
}

export interface ConnectMobileSocketOptions {
  onAuthError?: (error: Error) => void;
}

function isSocketAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return msg === "Invalid token" || msg === "Unauthorized" || msg === "Invalid lobby token";
}

export function connectMobileSocket(
  serverUrl: string,
  token: string,
  options?: ConnectMobileSocketOptions,
): MobileSocket {
  const baseUrl = serverUrl.replace(/\/+$/, "");
  const socket: MobileSocket = io(baseUrl, {
    auth: { token },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1500,
    reconnectionDelayMax: 10000,
    randomizationFactor: 0.4,
    timeout: 15000,
  });

  let authErrorNotified = false;

  // Re-join all active ref-counted rooms on every reconnect
  socket.on("connect", () => {
    const map = roomRefCounts.get(socket);
    if (!map) return;
    for (const sub of map.values()) {
      if (sub.count > 0) {
        emitRoomEvent(socket, sub.joinEvent, sub.roomId);
      }
    }
  });

  socket.on("connect_error", (err) => {
    if (isSocketAuthError(err)) {
      socket.io.opts.reconnection = false;
      socket.removeAllListeners();
      socket.disconnect();
      if (!authErrorNotified) {
        authErrorNotified = true;
        options?.onAuthError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  });

  return socket;
}
