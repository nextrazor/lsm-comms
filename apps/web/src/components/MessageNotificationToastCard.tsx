import { Check, ChevronDown, ChevronUp, Reply, Send, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageNotificationToast } from "../hooks/useMessengerDomain";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { resolveMediaSrc } from "./chat/chatUtils";

const MESSAGE_TOAST_DURATION_MS = 7500;

export function MessageNotificationToastCard({
  toast,
  token,
  onOpen,
  onDismiss,
  onReply,
  onMarkRead,
}: {
  toast: MessageNotificationToast;
  token?: string;
  onOpen: (t: MessageNotificationToast) => void;
  onDismiss: (id: string) => void;
  onReply?: (t: MessageNotificationToast, text: string) => Promise<void> | void;
  onMarkRead?: (t: MessageNotificationToast) => void;
}) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const remRef = useRef(MESSAGE_TOAST_DURATION_MS);
  const startedRef = useRef(0);
  const pausedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const replyInputRef = useRef<HTMLInputElement | null>(null);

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

  useEffect(() => {
    if (replyOpen) replyInputRef.current?.focus();
  }, [replyOpen]);

  const pause = useCallback(() => {
    if (pausedRef.current) return;
    pausedRef.current = true;
    if (startedRef.current > 0)
      remRef.current = Math.max(500, remRef.current - (Date.now() - startedRef.current));
    clearTimer();
  }, [clearTimer]);
  const resume = useCallback(() => {
    if (!pausedRef.current || replyOpen) return;
    pausedRef.current = false;
    schedule();
  }, [replyOpen, schedule]);

  const mediaSrc =
    toast.mediaUrl && token ? resolveMediaSrc(toast.mediaUrl, token) : (toast.mediaUrl ?? null);
  const isSticker = toast.messageType === "sticker";

  const handleReplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed || !onReply || sending) return;
    setSending(true);
    try {
      await onReply(toast, trimmed);
      setReplyText("");
      setReplyOpen(false);
      onDismiss(toast.id);
    } finally {
      setSending(false);
    }
  };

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
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onOpen(toast)}
            className="flex w-full min-w-0 items-start gap-2.5 text-left cursor-pointer"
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
              {mediaSrc ? (
                <div className="mt-1.5">
                  <img
                    src={mediaSrc}
                    alt={toast.preview || "Медиа"}
                    data-testid="message-toast-media-preview"
                    className={
                      isSticker
                        ? "h-24 w-24 object-contain"
                        : "max-h-28 max-w-full rounded-lg object-cover border border-white/10"
                    }
                  />
                </div>
              ) : (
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
              )}
            </div>
          </button>
          {replyOpen && onReply ? (
            <form
              onSubmit={(e) => void handleReplySubmit(e)}
              className="mt-2 flex items-center gap-1.5 pl-11"
            >
              <input
                ref={replyInputRef}
                type="text"
                data-testid="message-toast-reply-input"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setReplyOpen(false);
                    setReplyText("");
                  }
                }}
                placeholder="Ответить..."
                disabled={sending}
                className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/30 px-2.5 py-1 text-xs text-slate-100 placeholder:text-slate-400 focus:border-sky-400/60 focus:outline-none"
              />
              <button
                type="submit"
                data-testid="message-toast-reply-send"
                disabled={!replyText.trim() || sending}
                aria-label="Отправить ответ"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/80 text-white hover:bg-sky-500 disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-11">
              {onReply && (
                <button
                  type="button"
                  data-testid="message-toast-reply-btn"
                  onClick={() => {
                    pause();
                    setReplyOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25 cursor-pointer"
                >
                  <Reply className="h-3 w-3" />
                  Ответить
                </button>
              )}
              {onMarkRead && (
                <button
                  type="button"
                  data-testid="message-toast-mark-read-btn"
                  onClick={() => {
                    onMarkRead(toast);
                    onDismiss(toast.id);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:bg-white/10 cursor-pointer"
                >
                  <Check className="h-3 w-3" />
                  Прочитано
                </button>
              )}
              {!onReply && !onMarkRead && (
                <button
                  type="button"
                  onClick={() => onOpen(toast)}
                  className="inline-flex items-center rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300 cursor-pointer"
                >
                  Перейти к чату
                </button>
              )}
            </div>
          )}
        </div>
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
