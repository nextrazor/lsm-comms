import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageNotificationToast } from "../hooks/useMessengerDomain";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";

const MESSAGE_TOAST_DURATION_MS = 7500;

export function MessageNotificationToastCard({
  toast,
  onOpen,
  onDismiss,
}: {
  toast: MessageNotificationToast;
  onOpen: (t: MessageNotificationToast) => void;
  onDismiss: (id: string) => void;
}) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const remRef = useRef(MESSAGE_TOAST_DURATION_MS);
  const startedRef = useRef(0);
  const pausedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  const schedule = useCallback(() => {
    clearTimer();
    if (pausedRef.current || typeof window === "undefined") return;
    startedRef.current = Date.now();
    timerRef.current = window.setTimeout(
      () => {
        timerRef.current = null;
        onDismissRef.current(toast.id);
      },
      Math.max(0, remRef.current),
    );
  }, [clearTimer, toast.id]);

  const toastVersion = `${toast.createdAt}:${toast.preview}`;
  const lastVersionRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastVersionRef.current !== toastVersion) {
      lastVersionRef.current = toastVersion;
      setCollapsed(false);
    }
    remRef.current = MESSAGE_TOAST_DURATION_MS;
    schedule();
    return clearTimer;
  }, [clearTimer, schedule, toastVersion]);

  const pause = useCallback(() => {
    if (pausedRef.current) return;
    pausedRef.current = true;
    if (startedRef.current > 0)
      remRef.current = Math.max(500, remRef.current - (Date.now() - startedRef.current));
    clearTimer();
  }, [clearTimer]);
  const resume = useCallback(() => {
    if (!pausedRef.current) return;
    pausedRef.current = false;
    schedule();
  }, [schedule]);

  return (
    <output
      data-testid="message-notification-toast"
      data-collapsed={collapsed ? "true" : "false"}
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocusCapture={pause}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resume();
      }}
      className={`animate-lsm-toast-in pointer-events-auto relative overflow-hidden flex ${collapsed ? "items-center gap-2 px-3 py-2 pl-4" : "items-start gap-3 p-3.5 pl-4"} rounded-2xl border border-sky-500/40 bg-surface/98 text-slate-100 shadow-2xl backdrop-blur-md transition hover:border-sky-400/65`}
    >
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-[var(--lsm-accent)]" />
      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
        >
          <div
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(toast.conversationTitle)}`}
          >
            {getInitials(toast.conversationTitle)}
          </div>
          <span className="truncate text-xs font-semibold text-slate-100">
            {toast.conversationTitle}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onOpen(toast)}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
        >
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(toast.conversationTitle)}`}
          >
            {getInitials(toast.conversationTitle)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-semibold text-slate-100">
                {toast.conversationTitle}
              </span>
              <span className="shrink-0 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                новое
              </span>
            </div>
            <div className="mt-0.5 line-clamp-2 text-xs leading-snug text-slate-300 break-words">
              {toast.senderName !== toast.conversationTitle ? (
                <>
                  <span className="font-semibold text-slate-200">{toast.senderName}: </span>
                  {toast.preview}
                </>
              ) : (
                toast.preview
              )}
            </div>
            <div className="mt-1.5">
              <span className="inline-flex items-center rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
                Перейти к чату
              </span>
            </div>
          </div>
        </button>
      )}
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          data-testid="message-toast-collapse"
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Развернуть уведомление" : "Свернуть уведомление"}
          title={collapsed ? "Развернуть" : "Свернуть"}
          onClick={() => setCollapsed((p) => !p)}
          className="shrink-0 rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-slate-100 cursor-pointer"
        >
          {collapsed ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          data-testid="message-toast-dismiss"
          onClick={() => onDismiss(toast.id)}
          aria-label="Закрыть уведомление"
          title="Закрыть"
          className="shrink-0 rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-slate-100 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </output>
  );
}
