import type { ClientToServerEvents, ServerToClientEvents } from "@lsm/shared/client";
import { io, type Socket } from "socket.io-client";
import { getDesktopBridge } from "./desktopBridge";

interface EventEmitterLike {
  on: (ev: string, fn: (...args: never[]) => void) => unknown;
  off: (ev: string, fn: (...args: never[]) => void) => unknown;
}

export function bindEventMany<T extends { [K in keyof T]: (...args: never[]) => void }>(
  target: Socket<ServerToClientEvents, ClientToServerEvents> | EventEmitterLike | null | undefined,
  handlers: { [K in keyof T]?: T[K] },
): () => void {
  if (!target) return () => {};
  const emitter = target as unknown as EventEmitterLike;
  const entries: Array<[string, (...args: never[]) => void]> = [];
  for (const key of Object.keys(handlers) as Array<keyof T & string>) {
    const fn = handlers[key];
    if (fn) {
      emitter.on(key, fn);
      entries.push([key, fn]);
    }
  }
  return () => {
    for (const [ev, fn] of entries) emitter.off(ev, fn);
  };
}

export function createResilientSocket(
  auth: Record<string, string>,
): Socket<ServerToClientEvents, ClientToServerEvents> {
  const socket = io("/", {
    auth,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
    randomizationFactor: 0.4,
    timeout: 15_000,
  });
  socket.on("connect_error", (err) => {
    const msg = err?.message ?? "";
    if (msg === "Invalid token" || msg === "Unauthorized" || msg === "Invalid lobby token") {
      socket.io.opts.reconnection = false;
      socket.disconnect();
    }
  });
  return socket;
}

export function attachSocketLifecycleRecovery(
  socket: Socket<ServerToClientEvents, ClientToServerEvents>,
  onForegroundOrOnline?: () => void,
): () => void {
  const nudge = () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (!socket.connected && socket.io.opts.reconnection !== false) {
      try {
        socket.connect();
      } catch {
        /* ignore */
      }
    }
    onForegroundOrOnline?.();
  };
  const onVis = () => {
    if (document.visibilityState === "visible") nudge();
  };
  window.addEventListener("online", nudge);
  window.addEventListener("pageshow", nudge);
  document.addEventListener("visibilitychange", onVis);
  const netConn = (navigator as Navigator & { connection?: EventTarget }).connection;
  netConn?.addEventListener?.("change", nudge);
  const detachResumed = getDesktopBridge()?.onSystemResumed?.(nudge);
  return () => {
    window.removeEventListener("online", nudge);
    window.removeEventListener("pageshow", nudge);
    document.removeEventListener("visibilitychange", onVis);
    netConn?.removeEventListener?.("change", nudge);
    detachResumed?.();
  };
}
