import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@lsm/shared/client";
import { getDesktopBridge } from "./desktopBridge";

export function bindEventMany<T extends { [K in keyof T]: (...args: any[]) => void }>(
  target: { on: (ev: any, fn: any) => unknown; off: (ev: any, fn: any) => unknown } | null | undefined,
  handlers: { [K in keyof T]?: T[K] },
): () => void {
  if (!target) return () => {};
  const entries = Object.entries(handlers).filter((e): e is [string, (...args: any[]) => void] => Boolean(e[1]));
  for (const [ev, fn] of entries) target.on(ev, fn);
  return () => { for (const [ev, fn] of entries) target.off(ev, fn); };
}

export function createResilientSocket(auth: Record<string, string>): Socket<ServerToClientEvents, ClientToServerEvents> {
  const socket = io("/", {
    auth, reconnection: true, reconnectionAttempts: Infinity,
    reconnectionDelay: 1000, reconnectionDelayMax: 10_000, randomizationFactor: 0.4, timeout: 15_000,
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
      try { socket.connect(); } catch { /* ignore */ }
    }
    onForegroundOrOnline?.();
  };
  const onVis = () => { if (document.visibilityState === "visible") nudge(); };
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
