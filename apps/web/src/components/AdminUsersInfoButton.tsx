import { Info, Shield, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const SECURITY_NOTES = [
  "Блокировка пользователя сразу обрывает его HTTP/Socket.IO сессии.",
  "В системе всегда остаётся минимум один активный администратор.",
  "Все административные действия фиксируются в журнале аудита.",
] as const;

const POPOVER_MIN_RIGHT_SPACE_PX = 336;

export function AdminUsersInfoButton() {
  const [open, setOpen] = useState(false);
  const [align, setAlign] = useState<"left" | "right">("right");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleToggle = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next && btnRef.current) {
        const rect = btnRef.current.getBoundingClientRect();
        setAlign(rect.right < POPOVER_MIN_RIGHT_SPACE_PX ? "left" : "right");
      }
      return next;
    });
  };

  return (
    <div ref={rootRef} className="relative" data-ui-popover-root>
      <button
        ref={btnRef}
        type="button"
        data-testid="admin-users-info-btn"
        aria-label="Безопасность и правила доступа"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Безопасность и правила доступа"
        onClick={handleToggle}
        className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg border transition cursor-pointer ${
          open
            ? "border-violet-400/40 bg-violet-500/20 text-violet-200"
            : "border-white/10 bg-surface text-slate-400 hover:border-white/20 hover:bg-surface-elevated hover:text-slate-100"
        }`}
      >
        <Info className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Безопасность и правила доступа"
          data-testid="admin-users-info-popover"
          className={`animate-lsm-popover absolute ${align === "left" ? "left-0" : "right-0"} top-full z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-line-strong bg-surface p-3.5 text-xs text-fg shadow-xl`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-fg">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-400">
                <Shield className="h-3.5 w-3.5" />
              </span>
              <span>Безопасность и доступ</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Закрыть подсказку"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted transition hover:bg-tint-strong hover:text-fg cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-[11.5px] leading-relaxed text-fg-secondary">
            {SECURITY_NOTES.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
