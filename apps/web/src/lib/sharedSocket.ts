import type { ClientToServerEvents, ServerToClientEvents } from "@lsm/shared/client";
import type { Socket } from "socket.io-client";
import { attachSocketLifecycleRecovery, createResilientSocket } from "./socketResilience";

export type SharedSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
export type SharedJoinEvent = "conversation:join" | "meeting:join_host" | "call:join";
export type SharedLeaveEvent = "conversation:leave" | "meeting:leave_host" | "call:leave";

interface RoomSubscription {
  joinEvent: SharedJoinEvent;
  leaveEvent: SharedLeaveEvent;
  roomId: string;
  count: number;
}
interface PoolEntry {
  token: string;
  socket: SharedSocket;
  refCount: number;
  disposeTimer: number | null;
  detachLifecycle: () => void;
  onConnect: () => void;
  activeRooms: Map<string, RoomSubscription>;
}

const GRACE_PERIOD_MS = 2000;
const socketPool = new Map<string, PoolEntry>();
const entryBySocket = new WeakMap<SharedSocket, PoolEntry>();

function emitRoomEvent(
  socket: SharedSocket,
  event: SharedJoinEvent | SharedLeaveEvent,
  roomId: string,
): void {
  (socket.emit as (ev: string, id: string) => void)(event, roomId);
}

export function acquireSharedSocket(token: string): { socket: SharedSocket; release: () => void } {
  let entry = socketPool.get(token);
  if (entry) {
    if (entry.disposeTimer !== null) {
      window.clearTimeout(entry.disposeTimer);
      entry.disposeTimer = null;
    }
    entry.refCount += 1;
    if (
      !entry.socket.connected &&
      !entry.socket.active &&
      entry.socket.io.opts.reconnection !== false
    ) {
      try {
        entry.socket.connect();
      } catch {
        /* ignore */
      }
    }
  } else {
    const socket = createResilientSocket({ token });
    const activeRooms = new Map<string, RoomSubscription>();
    const onConnect = () => {
      for (const r of activeRooms.values())
        if (r.count > 0) emitRoomEvent(socket, r.joinEvent, r.roomId);
    };
    socket.on("connect", onConnect);
    entry = {
      token,
      socket,
      refCount: 1,
      disposeTimer: null,
      detachLifecycle: attachSocketLifecycleRecovery(socket),
      onConnect,
      activeRooms,
    };
    socketPool.set(token, entry);
    entryBySocket.set(socket, entry);
  }

  let released = false;
  const captured = entry;
  const release = () => {
    if (released) return;
    released = true;
    captured.refCount = Math.max(0, captured.refCount - 1);
    if (captured.refCount > 0) return;
    if (captured.disposeTimer !== null) window.clearTimeout(captured.disposeTimer);
    captured.disposeTimer = window.setTimeout(() => {
      const cur = socketPool.get(captured.token);
      if (!cur || cur !== captured || cur.refCount > 0) return;
      socketPool.delete(captured.token);
      cur.disposeTimer = null;
      cur.socket.off("connect", cur.onConnect);
      cur.detachLifecycle();
      cur.activeRooms.clear();
      cur.socket.disconnect();
    }, GRACE_PERIOD_MS);
  };
  return { socket: captured.socket, release };
}

export function retainSharedRoom(
  socket: SharedSocket,
  joinEvent: SharedJoinEvent,
  leaveEvent: SharedLeaveEvent,
  roomId: string,
): () => void {
  if (!roomId) return () => {};
  const entry = entryBySocket.get(socket);
  if (!entry) {
    const onConnect = () => emitRoomEvent(socket, joinEvent, roomId);
    socket.on("connect", onConnect);
    if (socket.connected) emitRoomEvent(socket, joinEvent, roomId);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      socket.off("connect", onConnect);
      if (socket.connected) emitRoomEvent(socket, leaveEvent, roomId);
    };
  }
  const key = `${joinEvent}:${roomId}`;
  let sub = entry.activeRooms.get(key);
  if (sub) sub.count += 1;
  else {
    sub = { joinEvent, leaveEvent, roomId, count: 1 };
    entry.activeRooms.set(key, sub);
    if (socket.connected) emitRoomEvent(socket, joinEvent, roomId);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const cur = entry.activeRooms.get(key);
    if (!cur) return;
    cur.count -= 1;
    if (cur.count <= 0) {
      entry.activeRooms.delete(key);
      if (socket.connected) emitRoomEvent(socket, leaveEvent, roomId);
    }
  };
}
