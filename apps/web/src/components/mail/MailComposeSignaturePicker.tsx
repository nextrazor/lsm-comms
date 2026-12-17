import type { MailSignatureDTO } from "@lsm/shared/client";
import { Check, FileSignature, Settings, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface MailComposeSignaturePickerProps {
  signatures: MailSignatureDTO[];
  activeSignatureId: string | null;
  onSelectSignature: (sig: MailSignatureDTO | null) => void;
  onOpenSettings?: () => void;
}

export function MailComposeSignaturePicker({
  signatures,
  activeSignatureId,
  onSelectSignature,
  onOpenSettings,
}: MailComposeSignaturePickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const activeName = activeSignatureId
    ? signatures.find((s) => s.id === activeSignatureId)?.name
    : null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        data-testid="mail-compose-signature-btn"
        aria-expanded={open}
        title={activeName ? `Подпись: ${activeName}` : "Добавить или сменить подпись"}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
          activeSignatureId
            ? "border-sky-500/45 bg-sky-500/15 text-sky-300"
            : "border-white/10 bg-surface-elevated text-slate-300 hover:bg-surface-hover hover:text-white"
        }`}
      >
        <FileSignature className="h-3.5 w-3.5" />
        <span className="hidden sm:inline max-w-[110px] truncate">{activeName || "Подпись"}</span>
      </button>

      {open && (
        <div
          data-testid="mail-compose-signature-menu"
          className="absolute bottom-full left-0 mb-1.5 z-30 w-60 rounded-xl border border-white/10 bg-surface-elevated p-1.5 shadow-2xl space-y-0.5"
        >
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Подпись в письме
          </div>
          {signatures.length === 0 ? (
            <div className="px-2 py-2 text-[11px] text-slate-400">
              Подписи пока не настроены. Создайте подпись с логотипом в настройках почты.
            </div>
          ) : (
            <>
              {signatures.map((sig) => {
                const isSelected = activeSignatureId === sig.id;
                return (
                  <button
                    key={sig.id}
                    type="button"
                    data-testid={`mail-compose-sig-item-${sig.id}`}
                    onClick={() => {
                      onSelectSignature(sig);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                      isSelected
                        ? "bg-accent/20 text-sky-300 font-medium"
                        : "text-slate-200 hover:bg-white/10"
                    }`}
                  >
                    <span className="truncate">{sig.name}</span>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
              <button
                type="button"
                data-testid="mail-compose-sig-none"
                onClick={() => {
                  onSelectSignature(null);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                  !activeSignatureId
                    ? "bg-white/10 text-slate-100 font-medium"
                    : "text-slate-400 hover:bg-white/10 hover:text-slate-200"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <X className="h-3 w-3" />
                  Без подписи
                </span>
                {!activeSignatureId && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>
            </>
          )}

          {onOpenSettings && (
            <>
              <div className="my-1 border-t border-white/[0.08]" />
              <button
                type="button"
                data-testid="mail-compose-sig-manage-btn"
                onClick={() => {
                  setOpen(false);
                  onOpenSettings();
                }}
                className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-sky-300 hover:bg-sky-500/15 transition"
              >
                <Settings className="h-3.5 w-3.5" />
                {signatures.length === 0 ? "Создать подпись…" : "Настроить подписи…"}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
