import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

type WorkspaceToastTone = "info" | "success" | "warning" | "error";
interface WorkspaceToastAction {
  label: string;
  onClick: () => void;
}
export interface WorkspaceToastItem {
  id: string;
  title?: string;
  message: string;
  tone?: WorkspaceToastTone;
  durationMs?: number;
  action?: WorkspaceToastAction;
  onClick?: () => void;
  avatarText?: string;
  createdAt?: string;
}
export interface WorkspaceToastStackProps {
  toasts: WorkspaceToastItem[];
  onDismiss: (id: string) => void;
  position?: "bottom-right" | "top-right" | "bottom-left";
  maxVisible?: number;
  embedded?: boolean;
  className?: string;
}

const DEFAULT_DURATION_MS = 7500;
const TONE_META: Record<
  WorkspaceToastTone,
  { accentBar: string; border: string; iconBg: string; actionClass: string; icon: ReactNode }
> = {
  info: {
    accentBar: "bg-sky-500",
    border: "border-sky-500/40",
    iconBg: "bg-sky-500/15 text-sky-400",
    actionClass:
      "border-sky-400/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 hover:text-sky-200",
    icon: <Info className="h-4 w-4 shrink-0" />,
  },
  success: {
    accentBar: "bg-emerald-500",
    border: "border-emerald-500/40",
    iconBg: "bg-emerald-500/15 text-emerald-400",
    actionClass:
      "border-emerald-400/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 hover:text-emerald-200",
    icon: <CheckCircle2 className="h-4 w-4 shrink-0" />,
  },
  warning: {
    accentBar: "bg-amber-500",
    border: "border-amber-500/45",
    iconBg: "bg-amber-500/15 text-amber-400",
    actionClass:
      "border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 hover:text-amber-200",
    icon: <AlertTriangle className="h-4 w-4 shrink-0" />,
  },
  error: {
    accentBar: "bg-rose-500",
    border: "border-rose-500/50",
    iconBg: "bg-rose-500/15 text-rose-400",
    actionClass:
      "border-rose-400/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 hover:text-rose-200",
    icon: <AlertCircle className="h-4 w-4 shrink-0" />,
  },
};
const POSITION_CLASSES: Record<NonNullable<WorkspaceToastStackProps["position"]>, string> = {
  "bottom-right": "bottom-[5.25rem] right-4",
  "top-right": "top-[64px] right-4",
  "bottom-left": "bottom-4 left-4",
};

function WorkspaceToastCard({
  toast,
  onDismiss,
}: {
  toast: WorkspaceToastItem;
  onDismiss: (id: string) => void;
}) {
  const tone: WorkspaceToastTone = toast.tone ?? "info";
  const meta = TONE_META[tone];
  const duration = toast.durationMs ?? DEFAULT_DURATION_MS;
  const hasAutoDismiss = Number.isFinite(duration) && duration > 0;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const remainingRef = useRef(duration);
  const startedAtRef = useRef(0);
  const pausedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  const scheduleTimer = useCallback(() => {
    clearTimer();
    if (!hasAutoDismiss || pausedRef.current || typeof window === "undefined") return;
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(
      () => {
        timerRef.current = null;
        onDismissRef.current(toast.id);
      },
      Math.max(0, remainingRef.current),
    );
  }, [clearTimer, hasAutoDismiss, toast.id]);

  const toastSignature = `${toast.title ?? ""}\u0000${toast.message}\u0000${toast.createdAt ?? ""}`;
  const activeSignatureRef = useRef(toastSignature);

  useEffect(() => {
    activeSignatureRef.current = toastSignature;
    setCollapsed(false);
    remainingRef.current = duration;
    scheduleTimer();
    return clearTimer;
  }, [clearTimer, duration, scheduleTimer, toastSignature]);
  const pauseTimer = useCallback(() => {
    setHovered(true);
    if (!hasAutoDismiss || pausedRef.current) return;
    pausedRef.current = true;
    if (startedAtRef.current > 0)
      remainingRef.current = Math.max(
        500,
        remainingRef.current - (Date.now() - startedAtRef.current),
      );
    clearTimer();
  }, [clearTimer, hasAutoDismiss]);
  const resumeTimer = useCallback(() => {
    setHovered(false);
    if (!hasAutoDismiss || !pausedRef.current) return;
    pausedRef.current = false;
    scheduleTimer();
  }, [hasAutoDismiss, scheduleTimer]);

  useEffect(() => {
    const node = cardRef.current;
    if (!node) return;
    const handleFocusOut = (e: FocusEvent) => {
      if (!node.contains(e.relatedTarget as Node | null)) resumeTimer();
    };
    node.addEventListener("mouseenter", pauseTimer);
    node.addEventListener("mouseleave", resumeTimer);
    node.addEventListener("focusin", pauseTimer);
    node.addEventListener("focusout", handleFocusOut);
    return () => {
      node.removeEventListener("mouseenter", pauseTimer);
      node.removeEventListener("mouseleave", resumeTimer);
      node.removeEventListener("focusin", pauseTimer);
      node.removeEventListener("focusout", handleFocusOut);
    };
  }, [pauseTimer, resumeTimer]);

  const hasCardClick = Boolean(toast.onClick);
  const leadingIcon = toast.avatarText ? (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-blue-600 text-xs font-semibold text-white">
      {toast.avatarText}
    </div>
  ) : (
    <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${meta.iconBg}`}>
      {meta.icon}
    </div>
  );
  const textContent = (
    <div className="min-w-0 flex-1">
      {toast.title && (
        <div className="truncate text-sm font-semibold leading-snug text-fg">{toast.title}</div>
      )}
      <div
        className={`text-xs leading-snug break-words ${toast.title ? "mt-0.5 text-fg-secondary" : "font-medium text-fg"}`}
      >
        {toast.message}
      </div>
    </div>
  );

  const compactSummary = toast.title || toast.message;
  const headerControls = (
    <div className="flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        data-testid="workspace-toast-collapse"
        aria-expanded={!collapsed}
        aria-label={collapsed ? "Развернуть уведомление" : "Свернуть уведомление"}
        title={collapsed ? "Развернуть" : "Свернуть"}
        onClick={(e) => {
          e.stopPropagation();
          setCollapsed((prev) => !prev);
        }}
        className="shrink-0 rounded-full p-1 text-fg-muted transition hover:bg-surface-hover hover:text-fg cursor-pointer"
      >
        {collapsed ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronUp className="h-3.5 w-3.5" />
        )}
      </button>
      <button
        type="button"
        data-testid="workspace-toast-dismiss"
        onClick={(e) => {
          e.stopPropagation();
          onDismiss(toast.id);
        }}
        aria-label="Закрыть уведомление"
        title="Закрыть"
        className="shrink-0 rounded-full p-1 text-fg-muted transition hover:bg-surface-hover hover:text-fg cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  return (
    <div
      ref={cardRef}
      data-testid="workspace-toast"
      data-tone={tone}
      data-paused={hovered ? "true" : "false"}
      data-collapsed={collapsed ? "true" : "false"}
      role={tone === "error" ? "alert" : "status"}
      className={`animate-lsm-toast-in pointer-events-auto relative overflow-hidden flex ${collapsed ? "items-center gap-2 px-3 py-2 pl-4" : "items-start gap-3 p-3.5 pl-4"} rounded-2xl border bg-surface/98 text-fg shadow-2xl backdrop-blur-md transition ${meta.border} ${hasCardClick ? "hover:border-sky-400/60" : ""}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 left-0 w-1 ${meta.accentBar}`}
      />
      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-lg"
        >
          <div
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${toast.avatarText ? "bg-gradient-to-br from-sky-500 to-blue-600 text-[10px] font-semibold text-white" : meta.iconBg}`}
          >
            {toast.avatarText ? toast.avatarText : meta.icon}
          </div>
          <span className="truncate text-xs font-semibold text-fg">{compactSummary}</span>
        </button>
      ) : (
        <div className="min-w-0 flex-1">
          {toast.onClick ? (
            <button
              type="button"
              onClick={() => {
                toast.onClick?.();
                onDismiss(toast.id);
              }}
              className="flex w-full items-start gap-3 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-lg"
            >
              {leadingIcon}
              {textContent}
            </button>
          ) : (
            <div className="flex items-start gap-3">
              {leadingIcon}
              {textContent}
            </div>
          )}
          {toast.action && (
            <div className="mt-2 pl-10">
              <button
                type="button"
                data-testid="workspace-toast-action"
                onClick={(e) => {
                  e.stopPropagation();
                  toast.action?.onClick();
                  onDismiss(toast.id);
                }}
                className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${meta.actionClass}`}
              >
                {toast.action.label}
              </button>
            </div>
          )}
        </div>
      )}
      {headerControls}
    </div>
  );
}

export function WorkspaceToastStack({
  toasts,
  onDismiss,
  position = "top-right",
  maxVisible = 4,
  embedded = false,
  className = "",
}: WorkspaceToastStackProps) {
  if (toasts.length === 0) return null;
  return (
    <section
      data-testid="workspace-toast-stack"
      aria-live="polite"
      aria-label="Уведомления рабочего пространства"
      className={
        embedded
          ? `pointer-events-none flex w-full flex-col gap-2.5 ${className}`
          : `pointer-events-none fixed z-[110] flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2.5 ${POSITION_CLASSES[position]} ${className}`
      }
    >
      {toasts.slice(-Math.max(1, maxVisible)).map((toast) => (
        <WorkspaceToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </section>
  );
}

export function useWorkspaceToasts(maxToasts = 4) {
  const [toasts, setToasts] = useState<WorkspaceToastItem[]>([]);
  const dismissToast = useCallback(
    (id: string) => setToasts((p) => p.filter((item) => item.id !== id)),
    [],
  );
  const pushToast = useCallback(
    (toast: Omit<WorkspaceToastItem, "id"> & { id?: string }) => {
      const id = toast.id ?? `ws-toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const tone = toast.tone ?? "info";
      const title = toast.title ?? "";
      setToasts((p) => {
        const filtered = p.filter(
          (item) =>
            item.id !== id &&
            !(
              (item.tone ?? "info") === tone &&
              (item.title ?? "") === title &&
              item.message === toast.message
            ),
        );
        return [...filtered.slice(-(Math.max(1, maxToasts) - 1)), { ...toast, id }];
      });
      return id;
    },
    [maxToasts],
  );
  const clearToasts = useCallback(() => setToasts([]), []);
  return { toasts, pushToast, dismissToast, clearToasts };
}
