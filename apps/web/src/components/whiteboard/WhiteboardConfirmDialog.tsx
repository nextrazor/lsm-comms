import { AlertTriangle, Loader2 } from "lucide-react";
import { useRef } from "react";
import { useBackdropClose } from "../../lib/modalDismiss";
import { useModalA11y } from "../../lib/useModalA11y";

export interface WhiteboardConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "danger" | "warning";
  busy?: boolean;
  cinemaDark?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function WhiteboardConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = "Отмена",
  tone = "danger",
  busy = false,
  cinemaDark = false,
  onConfirm,
  onCancel,
}: WhiteboardConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useModalA11y({
    open,
    onClose: () => {
      if (!busy) onCancel();
    },
    containerRef: dialogRef,
    initialFocusRef: cancelBtnRef,
  });

  const backdropHandlers = useBackdropClose({
    open,
    enabled: open && !busy,
    onClose: onCancel,
  });

  if (!open) return null;

  const iconCls =
    tone === "danger"
      ? "border-rose-500/35 bg-rose-500/15 text-rose-400"
      : "border-amber-500/35 bg-amber-500/15 text-amber-400";

  return (
    <div
      data-testid="wb-confirm-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      className={`fixed inset-x-0 top-0 h-[var(--lsm-vh,100dvh)] z-[140] flex items-center justify-center bg-scrim p-3 sm:p-4 backdrop-blur-sm animate-lsm-fade-in ${cinemaDark ? "lsm-cinema-dark" : ""}`}
      {...backdropHandlers}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="animate-lsm-pop w-full max-w-sm overflow-hidden rounded-2xl border border-line-strong bg-surface text-fg shadow-2xl focus:outline-none"
      >
        <div className="space-y-4 p-5">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${iconCls}`}
            >
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <h3 className="text-sm font-semibold text-fg">{title}</h3>
              <p className="text-xs leading-relaxed text-fg-secondary">{message}</p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              ref={cancelBtnRef}
              type="button"
              disabled={busy}
              data-testid="wb-confirm-cancel"
              onClick={onCancel}
              className="inline-flex items-center justify-center rounded-lg border border-line-strong bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-fg transition hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={busy}
              data-testid="wb-confirm-submit"
              onClick={onConfirm}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-rose-500 disabled:opacity-50 cursor-pointer"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
