import type {
  AvailabilityBlockDTO,
  AvailabilityBusyType,
  CalendarAvailabilityResponseDTO,
  SuggestedTimeSlotDTO,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  HelpCircle,
  Loader2,
  Server,
  Sparkles,
} from "lucide-react";
import { useMemo } from "react";
import { formatZonedHM } from "../lib/dateTime";

export const BUSY_META: Record<
  AvailabilityBusyType,
  {
    label: string;
    shortLabel: string;
    badgeClass: string;
    blockClass: string;
    legendSwatchClass: string;
    striped?: boolean;
  }
> = {
  free: {
    label: "Свободен",
    shortLabel: "Свободно",
    badgeClass: "border-emerald-500/30 bg-emerald-500/12 text-emerald-300",
    blockClass:
      "bg-emerald-100 border-emerald-400 text-emerald-950 dark:bg-emerald-500/15 dark:border-emerald-500/30 dark:text-emerald-200",
    legendSwatchClass: "bg-canvas/60 border border-white/25",
  },
  busy: {
    label: "Занято",
    shortLabel: "Занято",
    badgeClass: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    blockClass:
      "bg-rose-600 border-rose-500 text-white dark:bg-rose-500/85 dark:border-rose-400/75",
    legendSwatchClass:
      "bg-rose-600 border border-rose-500 dark:bg-rose-500/85 dark:border-rose-400/75",
  },
  tentative: {
    label: "Под вопросом",
    shortLabel: "Под вопросом",
    badgeClass: "border-amber-500/40 bg-amber-500/18 text-amber-300",
    blockClass:
      "bg-amber-100 border-amber-400 border-dashed text-amber-950 dark:bg-amber-500/28 dark:border-amber-400/85 dark:text-amber-100",
    legendSwatchClass: "bg-amber-500/35 border border-dashed border-amber-400",
  },
  oof: {
    label: "Нет на месте (OOF)",
    shortLabel: "Нет на месте",
    badgeClass: "border-purple-500/40 bg-purple-500/15 text-purple-800 dark:text-purple-300",
    blockClass: "bg-purple-600/80 border-purple-400/75 text-white",
    legendSwatchClass: "bg-purple-600/80 border border-purple-400/75",
  },
  working_elsewhere: {
    label: "Работает удалённо",
    shortLabel: "Удалённо",
    badgeClass: "border-cyan-500/35 bg-cyan-500/15 text-cyan-300",
    blockClass:
      "bg-cyan-100 border-cyan-400 border-dashed text-cyan-950 dark:bg-cyan-500/20 dark:border-cyan-400/65 dark:text-cyan-100",
    legendSwatchClass: "bg-cyan-500/45 border border-dashed border-cyan-300",
  },
  no_data: {
    label: "Нет данных",
    shortLabel: "Нет данных",
    badgeClass: "border-slate-500/30 bg-slate-500/15 text-slate-300",
    blockClass:
      "bg-slate-200/85 border-slate-400 text-slate-900 dark:bg-slate-600/35 dark:border-slate-400/45 dark:text-slate-200",
    legendSwatchClass: "bg-slate-400/60 border border-slate-200/80",
    striped: true,
  },
};

export function withUniqueBlockKeys(
  blocks: readonly AvailabilityBlockDTO[],
): Array<{ key: string; block: AvailabilityBlockDTO }> {
  const counts = new Map<string, number>();
  return blocks.map((block) => {
    const base = `${block.source}:${block.meetingId ?? ""}:${block.startAt}:${block.endAt}:${block.busyType}:${block.subject ?? ""}`;
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    return { key: seen === 1 ? base : `${base}#${seen}`, block };
  });
}

export function getSelectedSlotSummaryClasses(
  conflictCount: number,
  tentativeCount: number,
): { boxClass: string; detailClass: string } {
  if (conflictCount > 0) {
    return {
      boxClass:
        "border-rose-300 bg-rose-50 text-rose-950 dark:border-rose-500/45 dark:bg-rose-950/60 dark:text-rose-50",
      detailClass: "text-rose-900 dark:text-rose-100/95",
    };
  }
  if (tentativeCount > 0) {
    return {
      boxClass:
        "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/50 dark:text-amber-50",
      detailClass: "text-amber-900 dark:text-amber-100/95",
    };
  }
  return {
    boxClass:
      "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-500/35 dark:bg-emerald-950/45 dark:text-emerald-50",
    detailClass: "text-emerald-900 dark:text-emerald-100/90",
  };
}

export interface AvailabilityStatusStripProps {
  loading: boolean;
  error: string | null;
  data: CalendarAvailabilityResponseDTO | null;
  timezone: string;
  onOpenAssistant?: () => void;
  onApplySlot?: (slot: SuggestedTimeSlotDTO) => void;
  showQuickSlots?: boolean;
}

export function AvailabilityStatusStrip({
  loading,
  error,
  data,
  timezone,
  onOpenAssistant,
  onApplySlot,
  showQuickSlots = false,
}: AvailabilityStatusStripProps) {
  const summary = data?.proposedSummary ?? null;
  const conflicts = useMemo(
    () =>
      (data?.attendees ?? []).filter(
        (a) =>
          a.selectedSlotStatus === "busy" ||
          a.selectedSlotStatus === "oof" ||
          a.selectedSlotStatus === "tentative",
      ),
    [data],
  );
  const freeSlots = useMemo(() => {
    const allFree = (data?.suggestedSlots ?? []).filter((s) => s.allFree);
    const inDayWindow = allFree.filter((s) => {
      const hm = formatZonedHM(s.startAt, timezone);
      const m = /^(\d{2}):(\d{2})/.exec(hm);
      const mins = m ? Number(m[1]) * 60 + Number(m[2]) : 540;
      return mins >= 8 * 60 && mins < 20 * 60;
    });
    const pool = inDayWindow.length > 0 ? inDayWindow : allFree;
    const nonOverlapping: SuggestedTimeSlotDTO[] = [];
    for (const slot of pool) {
      const startMs = Date.parse(slot.startAt);
      const prev = nonOverlapping[nonOverlapping.length - 1];
      if (!prev || startMs >= Date.parse(prev.endAt)) nonOverlapping.push(slot);
    }
    return (nonOverlapping.length >= 2 ? nonOverlapping : pool).slice(0, 4);
  }, [data, timezone]);
  if (error)
    return (
      <div
        data-testid="availability-strip-error"
        className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-950/35 px-3 py-2 text-[11px] text-rose-200"
      >
        <span className="truncate">Не удалось проверить занятость: {error}</span>
        {onOpenAssistant && (
          <button
            type="button"
            onClick={onOpenAssistant}
            className="shrink-0 inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
          >
            Открыть сетку
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  if (loading && !data)
    return (
      <div
        data-testid="availability-strip-loading"
        className="flex items-center gap-2 rounded-xl border border-line bg-surface-elevated px-3 py-2 text-[11px] text-fg-muted"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
        <span>Проверяем занятость участников...</span>
      </div>
    );
  if (!data || !summary) return null;

  const hasHard = summary.conflictCount > 0;
  const hasTent = !hasHard && summary.tentativeCount > 0;
  const toneCls = hasHard
    ? "border-rose-500/30 bg-rose-500/[0.08] text-fg"
    : hasTent
      ? "border-amber-500/30 bg-amber-500/[0.08] text-fg"
      : "border-emerald-500/30 bg-emerald-500/[0.08] text-fg";
  return (
    <div
      data-testid="availability-status-strip"
      className={`overflow-hidden rounded-xl border text-xs ${toneCls}`}
    >
      <div className="space-y-1 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {loading ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" />
            ) : hasHard ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : hasTent ? (
              <HelpCircle className="h-4 w-4 shrink-0 text-amber-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            )}
            <div className="min-w-0 font-semibold leading-snug text-fg">
              {hasHard && summary.tentativeCount > 0
                ? `Свободно ${summary.freeCount} из ${summary.totalCount}: занято ${summary.conflictCount}, под вопросом ${summary.tentativeCount}`
                : hasHard
                  ? `Конфликт в расписании: занято ${summary.conflictCount} из ${summary.totalCount} участников`
                  : hasTent
                    ? `Под вопросом у ${summary.tentativeCount} из ${summary.totalCount} участников`
                    : `Все участники свободны (${summary.freeCount}/${summary.totalCount})`}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {data.ewsUsed && (
              <span
                title="Данные объединены с Exchange / Outlook в реальном времени"
                className="hidden sm:inline-flex items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-medium text-cyan-300"
              >
                <Server className="h-2.5 w-2.5" />
                Exchange
              </span>
            )}
            {onOpenAssistant && (
              <button
                type="button"
                data-testid="open-scheduling-assistant-btn"
                onClick={onOpenAssistant}
                className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface/90 px-2 py-0.5 text-[11px] font-semibold text-fg hover:bg-surface-hover transition"
              >
                <span>Открыть сетку</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
        {conflicts.length > 0 && (
          <div className="pl-6 text-[11px] leading-snug text-fg-secondary">
            {conflicts
              .slice(0, 4)
              .map((c) => `${c.displayName} (${BUSY_META[c.selectedSlotStatus].shortLabel})`)
              .join(", ")}
            {conflicts.length > 4 ? ` +${conflicts.length - 4}` : ""}
          </div>
        )}
      </div>
      {showQuickSlots && (hasHard || hasTent) && freeSlots.length > 0 && onApplySlot && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line bg-surface/95 px-3 py-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-fg-secondary">
            <Sparkles className="h-3 w-3 text-emerald-500" />
            Свободные окна:
          </span>
          {freeSlots.map((slot) => (
            <button
              key={slot.startAt}
              type="button"
              data-testid={`quick-free-slot-${formatZonedHM(slot.startAt, timezone)}`}
              onClick={() => onApplySlot(slot)}
              className="lsm-slot-chip rounded-lg border px-2 py-0.5 text-[11px] font-semibold hover:bg-emerald-500/15 transition tabular-nums"
            >
              {formatZonedHM(slot.startAt, timezone)}–{formatZonedHM(slot.endAt, timezone)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
