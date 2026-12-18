export function CalendarNewBadge({ variant = "chip" }: { variant?: "chip" | "pill" | "xs" }) {
  if (variant === "xs") {
    return (
      <span className="shrink-0 rounded bg-amber-500/20 px-1 text-[8px] font-bold leading-[11px] text-amber-900 dark:bg-amber-400/25 dark:text-amber-200">
        Новая
      </span>
    );
  }
  if (variant === "pill") {
    return (
      <span className="inline-flex items-center rounded-full border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:border-amber-400/50 dark:bg-amber-400/20 dark:text-amber-200">
        Новая
      </span>
    );
  }
  return (
    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-900 dark:bg-amber-400/20 dark:text-amber-300">
      Новая
    </span>
  );
}
