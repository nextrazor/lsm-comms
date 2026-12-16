import { AlertTriangle } from "lucide-react";
import { useRef } from "react";
import { useBackdropClose } from "../../lib/modalDismiss";
import { useModalA11y } from "../../lib/useModalA11y";

export interface ModalCloseConfirmDialogProps {
  open: boolean;
  onStay: () => void;
  onDiscard: () => void;
  title?: string;
  message?: string;
  stayLabel?: string;
  discardLabel?: string;
  cinemaDark?: boolean;
}

export function ModalCloseConfirmDialog({
  open,
  onStay,
  onDiscard,
  title = "Точно закрыть?",
  message = "Есть несохранённые изменения или введённые данные. При закрытии они будут потеряны.",
  stayLabel = "Остаться",
  discardLabel = "Закрыть",
  cinemaDark = false,
}: ModalCloseConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const stayBtnRef = useRef<HTMLButtonElement>(null);

  useModalA11y({
    open,
    onClose: onStay,
    containerRef: dialogRef,
    initialFocusRef: stayBtnRef,
  });

  const backdropHandlers = useBackdropClose({
    open,
    enabled: open,
    onClose: onStay,
  });

  if (!open) return null;

  return (
    <div
      data-testid="modal-close-confirm-dialog"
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
        <div className="p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/15 text-amber-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <h3 className="text-sm font-semibold text-fg">{title}</h3>
              <p className="text-xs leading-relaxed text-fg-secondary">{message}</p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              ref={stayBtnRef}
              type="button"
              data-testid="modal-close-confirm-stay"
              onClick={onStay}
              className="inline-flex items-center justify-center rounded-lg border border-line-strong bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-fg transition hover:bg-surface-hover cursor-pointer"
            >
              {stayLabel}
            </button>
            <button
              type="button"
              data-testid="modal-close-confirm-discard"
              onClick={onDiscard}
              className="inline-flex items-center justify-center rounded-lg border border-transparent bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-rose-500 cursor-pointer"
            >
              {discardLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
