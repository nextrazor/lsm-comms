import { ArrowRightLeft, Loader2, Merge, Pause, PhoneOff } from "lucide-react";

export interface MultiCallBarProps {
  heldTitle: string;
  targetMergeTitle: string;
  mergeBusy?: boolean;
  onSwap: () => void;
  onMerge: () => void;
  onEndHeld: () => void;
}

export function MultiCallBar({
  heldTitle,
  targetMergeTitle,
  mergeBusy = false,
  onSwap,
  onMerge,
  onEndHeld,
}: MultiCallBarProps) {
  return (
    <section
      data-testid="multi-call-held-bar"
      aria-label="Второй звонок на удержании"
      className="fixed left-1/2 top-3 z-[118] flex w-[min(680px,calc(100vw-1.5rem))] -translate-x-1/2 flex-wrap items-center justify-between gap-2 rounded-2xl border border-sky-400/40 bg-surface-subtle/95 px-3.5 py-2 text-xs text-fg shadow-2xl shadow-black/60 backdrop-blur-xl"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-amber-300">
          <Pause className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">
            На удержании · 2-я линия
          </div>
          <div className="truncate font-semibold text-fg">{heldTitle}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="multi-call-swap-btn"
          disabled={mergeBusy}
          onClick={onSwap}
          className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/20 px-2.5 py-1.5 font-semibold text-sky-200 transition hover:bg-sky-500/30 disabled:opacity-50"
        >
          <ArrowRightLeft className="h-3.5 w-3.5" />
          Переключиться
        </button>
        <button
          type="button"
          data-testid="multi-call-merge-btn"
          disabled={mergeBusy}
          onClick={onMerge}
          title={`Перенести всех участников второго звонка в «${targetMergeTitle}»`}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-2.5 py-1.5 font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
        >
          {mergeBusy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Merge className="h-3.5 w-3.5" />
          )}
          Объединить в «{targetMergeTitle}»
        </button>
        <button
          type="button"
          data-testid="multi-call-end-held-btn"
          disabled={mergeBusy}
          onClick={onEndHeld}
          aria-label="Завершить удержанный звонок"
          title="Завершить удержанный звонок"
          className="inline-flex items-center justify-center rounded-xl bg-red-600/85 p-1.5 text-white transition hover:bg-red-500 disabled:opacity-50"
        >
          <PhoneOff className="h-3.5 w-3.5" />
        </button>
      </div>
    </section>
  );
}
