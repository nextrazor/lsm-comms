import type { CalendarAvailabilityResponseDTO, SuggestedTimeSlotDTO } from "@lsm/shared/client";
import { Calendar, Clock } from "lucide-react";
import { useEffect, useState } from "react";
import {
  computeEndTimeFromDuration,
  formatZonedDateStr,
  formatZonedHM,
  getZonedDayOffset,
} from "../../lib/dateTime";
import { resolveEndTimeChange } from "../../lib/useDurationDraft";
import { DurationPopoverInput } from "./DurationPopoverInput";

const RU_MONTH_SHORT = [
  "",
  "янв",
  "фев",
  "мар",
  "апр",
  "мая",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];
const RU_DOW_SHORT = ["", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

function formatShortHumanDate(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const dow = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return `${RU_DOW_SHORT[dow === 0 ? 7 : dow]}, ${Number(m[3])} ${RU_MONTH_SHORT[Number(m[2])] ?? ""}`.trim();
}

export interface AiMeetingScheduleFieldsProps {
  dateStr: string;
  timeStr: string;
  durationMinutes: number;
  timezone: string;
  candidateSlots: SuggestedTimeSlotDTO[];
  isMultiDay: boolean;
  searchedDateRange: { fromDateStr: string; toDateStr: string } | null;
  availability: CalendarAvailabilityResponseDTO | null;
  onChangeDate: (dateStr: string) => void;
  onChangeTime: (timeStr: string) => void;
  onSelectDurationPreset: (minutes: number) => void;
  onSelectSlot: (slot: SuggestedTimeSlotDTO) => void;
}

export function AiMeetingScheduleFields({
  dateStr,
  timeStr,
  durationMinutes,
  timezone,
  candidateSlots,
  isMultiDay,
  searchedDateRange,
  onChangeDate,
  onChangeTime,
  onSelectDurationPreset,
  onSelectSlot,
}: AiMeetingScheduleFieldsProps) {
  const endInfo = computeEndTimeFromDuration(timeStr, durationMinutes, {
    dateStr,
    timeZone: timezone,
  });
  const [endFocused, setEndFocused] = useState(false);
  const [endDraft, setEndDraft] = useState(endInfo.endTimeStr);

  useEffect(() => {
    if (!endFocused) setEndDraft(endInfo.endTimeStr);
  }, [endFocused, endInfo.endTimeStr]);

  const commitEndDraft = () => {
    setEndFocused(false);
    const nextDur = resolveEndTimeChange(timeStr, endDraft, true, { dateStr, timeZone: timezone });
    if (nextDur !== null) {
      onSelectDurationPreset(nextDur);
      setEndDraft(
        computeEndTimeFromDuration(timeStr, nextDur, { dateStr, timeZone: timezone }).endTimeStr,
      );
    } else {
      setEndDraft(endInfo.endTimeStr);
    }
  };

  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div>
          <label
            htmlFor="ai-meeting-date-input"
            className="mb-1 flex items-center gap-1 text-[10px] text-fg-muted"
          >
            <Calendar className="h-3 w-3" />
            Дата
          </label>
          <input
            id="ai-meeting-date-input"
            type="date"
            data-testid="ai-meeting-date-input"
            value={dateStr}
            onChange={(e) => e.target.value && onChangeDate(e.target.value)}
            className="h-8 w-full rounded-lg border border-line-strong bg-canvas px-2 text-xs font-medium text-fg tabular-nums focus:border-accent focus:outline-none"
          />
        </div>
        <div>
          <label
            htmlFor="ai-meeting-time-input"
            className="mb-1 flex items-center gap-1 text-[10px] text-fg-muted"
          >
            <Clock className="h-3 w-3" />
            Начало
          </label>
          <input
            id="ai-meeting-time-input"
            type="time"
            data-testid="ai-meeting-time-input"
            value={timeStr}
            onChange={(e) => e.target.value && onChangeTime(e.target.value)}
            className="h-8 w-full rounded-lg border border-line-strong bg-canvas px-2 text-xs font-medium text-fg tabular-nums focus:border-accent focus:outline-none"
          />
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between gap-1">
            <label htmlFor="ai-meeting-end-input" className="text-[10px] text-fg-muted">
              Конец
            </label>
            {endInfo.dayOffset > 0 && (
              <span className="rounded bg-accent-soft px-1 py-0.5 text-[9px] font-semibold leading-none text-accent">
                +{endInfo.dayOffset} д.
              </span>
            )}
          </div>
          <input
            id="ai-meeting-end-input"
            type="time"
            data-testid="ai-meeting-end-input"
            value={endFocused ? endDraft : endInfo.endTimeStr}
            onFocus={() => {
              setEndDraft(endInfo.endTimeStr);
              setEndFocused(true);
            }}
            onChange={(e) => {
              const val = e.target.value;
              setEndDraft(val);
              const nextDur = resolveEndTimeChange(timeStr, val, false, {
                dateStr,
                timeZone: timezone,
              });
              if (nextDur !== null) onSelectDurationPreset(nextDur);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitEndDraft();
              }
            }}
            onBlur={commitEndDraft}
            className="h-8 w-full rounded-lg border border-line-strong bg-canvas px-2 text-xs font-medium text-fg tabular-nums focus:border-accent focus:outline-none"
          />
        </div>
        <div>
          <label
            htmlFor="ai-meeting-duration-input"
            className="mb-1 block text-[10px] text-fg-muted"
          >
            Длительность
          </label>
          <DurationPopoverInput
            inputId="ai-meeting-duration-input"
            presetsBtnTestId="ai-meeting-duration-presets-btn"
            optionTestIdPrefix="ai-meeting-duration-opt-"
            listboxId="ai-meeting-duration-listbox"
            durationMinutes={durationMinutes}
            onSelectDurationPreset={onSelectDurationPreset}
          />
        </div>
      </div>

      {candidateSlots.length > 0 && (
        <div className="space-y-1.5 pt-0.5">
          <div className="flex items-center justify-between text-[11px] text-fg-muted">
            <span>
              {searchedDateRange
                ? `Свободные окна (${formatShortHumanDate(searchedDateRange.fromDateStr)} – ${formatShortHumanDate(searchedDateRange.toDateStr)})`
                : "Подходящие окна"}
            </span>
            <span className="text-[10px] text-fg-dim">Нажмите для выбора</span>
          </div>
          <div data-testid="ai-meeting-candidate-slots" className="flex flex-wrap gap-1.5">
            {candidateSlots.slice(0, 8).map((slot) => {
              const slotDate = formatZonedDateStr(new Date(slot.startAt), timezone);
              const sHM = formatZonedHM(slot.startAt, timezone);
              const eHM = formatZonedHM(slot.endAt, timezone);
              const dayOff = getZonedDayOffset(slot.startAt, slot.endAt, timezone);
              const sel = slotDate === dateStr && sHM === timeStr;
              return (
                <button
                  key={slot.startAt}
                  type="button"
                  data-testid={`ai-slot-${slotDate}-${sHM}`}
                  onClick={() => onSelectSlot(slot)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium tabular-nums transition ${sel ? "border-accent bg-accent text-white" : slot.allFree ? "border-line-strong bg-surface text-fg hover:border-emerald-500/50 hover:bg-emerald-500/10" : "border-line bg-surface text-fg-muted hover:bg-surface-hover"}`}
                >
                  {isMultiDay && (
                    <span className={sel ? "opacity-90" : "text-fg-muted"}>
                      {formatShortHumanDate(slotDate)}
                    </span>
                  )}
                  <span>
                    {sHM}–{eHM}
                    {dayOff > 0 ? ` (+${dayOff} д.)` : ""}
                  </span>
                  <span
                    className={`text-[10px] ${sel ? "text-white/85" : slot.allFree ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}`}
                  >
                    {slot.availableCount}/{slot.totalCount}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
