import type { CalendarAvailabilityResponseDTO, SuggestedTimeSlotDTO } from "@lsm/shared/client";
import { ChevronDown, Clock, Globe, Repeat } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { computeEndTimeFromDuration, getIsoDowFromDateStr } from "../../lib/dateTime";
import { resolveEndTimeChange } from "../../lib/useDurationDraft";
import { AvailabilityStatusStrip } from "../SchedulingAssistant";
import { DurationPopoverInput } from "./DurationPopoverInput";

export interface MeetingScheduleSectionProps {
  isScheduled: boolean;
  onChangeScheduled: (scheduled: boolean) => void;
  dateStr: string;
  onChangeDate: (nextDateStr: string) => void;
  timeStr: string;
  onChangeTime: (nextTimeStr: string) => void;
  durationMinutes: number;
  onSelectDurationPreset: (minutes: number) => void;
  timezone: string;
  onChangeTimezone: (nextTimezone: string) => void;
  browserTz: string;
  timezoneOptions: string[];
  tzOpen: boolean;
  onToggleTz: () => void;
  recurrenceSummary: string | null;
  onOpenRecurrence: () => void;
  showAvailStrip: boolean;
  availabilityLoading: boolean;
  availabilityError: string | null;
  availabilityData: CalendarAvailabilityResponseDTO | null;
  participantCount: number;
  onOpenAssistant: () => void;
  onApplyQuickSlot: (slot: SuggestedTimeSlotDTO) => void;
}

export function MeetingScheduleSection({
  isScheduled,
  onChangeScheduled,
  dateStr,
  onChangeDate,
  timeStr,
  onChangeTime,
  durationMinutes,
  onSelectDurationPreset,
  timezone,
  onChangeTimezone,
  browserTz,
  timezoneOptions,
  tzOpen,
  onToggleTz,
  recurrenceSummary,
  onOpenRecurrence,
  showAvailStrip,
  availabilityLoading,
  availabilityError,
  availabilityData,
  participantCount,
  onOpenAssistant,
  onApplyQuickSlot,
}: MeetingScheduleSectionProps) {
  const [endFocused, setEndFocused] = useState(false);

  const endInfo = useMemo(
    () => computeEndTimeFromDuration(timeStr, durationMinutes, { dateStr, timeZone: timezone }),
    [dateStr, durationMinutes, timeStr, timezone],
  );
  const [endDraft, setEndDraft] = useState(() => endInfo.endTimeStr);

  useEffect(() => {
    if (!endFocused) setEndDraft(endInfo.endTimeStr);
  }, [endFocused, endInfo.endTimeStr]);

  const isWeekend = useMemo(
    () => Boolean(dateStr) && getIsoDowFromDateStr(dateStr) >= 6,
    [dateStr],
  );
  const isCustomTz = timezone !== browserTz;

  const handleEndTimeChange = (raw: string) => {
    setEndDraft(raw);
    const nextDur = resolveEndTimeChange(timeStr, raw, false, { dateStr, timeZone: timezone });
    if (nextDur !== null) onSelectDurationPreset(nextDur);
  };

  const commitEndTimeDraft = () => {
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

  const handleEndTimeBlur = () => {
    setEndFocused(false);
    commitEndTimeDraft();
  };

  return (
    <section className="space-y-1.5 rounded-2xl border border-line bg-surface-subtle/75 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-fg">
          <Clock className="h-4 w-4 text-accent" />
          <span>Дата и время</span>
        </div>
        <fieldset
          aria-label="Тип встречи по времени"
          className="lsm-segment-track inline-flex items-center rounded-xl border-0 p-0.5"
        >
          <button
            type="button"
            aria-pressed={isScheduled}
            data-testid="meeting-modal-scheduled-toggle"
            onClick={() => onChangeScheduled(true)}
            className={`h-7 rounded-[9px] px-3 text-xs font-medium transition cursor-pointer ${
              isScheduled ? "lsm-segment-active font-semibold" : "text-fg-muted hover:text-fg"
            }`}
          >
            Запланировать
          </button>
          <button
            type="button"
            aria-pressed={!isScheduled}
            data-testid="meeting-modal-instant-toggle"
            onClick={() => onChangeScheduled(false)}
            className={`h-7 rounded-[9px] px-3 text-xs font-medium transition cursor-pointer ${
              !isScheduled ? "lsm-segment-active font-semibold" : "text-fg-muted hover:text-fg"
            }`}
          >
            Сейчас
          </button>
        </fieldset>
      </div>

      {isScheduled ? (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[1.28fr_0.9fr_0.9fr_1.32fr]">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <label
                  htmlFor="meeting-modal-date-input"
                  className="text-[11px] font-medium text-fg-muted"
                >
                  Дата
                </label>
                {isWeekend && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300 leading-none">
                    Выходной
                  </span>
                )}
              </div>
              <input
                id="meeting-modal-date-input"
                type="date"
                required={isScheduled}
                data-testid="meeting-modal-date"
                value={dateStr}
                onChange={(e) => onChangeDate(e.target.value)}
                className="h-8 w-full rounded-xl border border-line-strong bg-surface px-3 text-[13px] font-medium text-fg tabular-nums focus:border-accent focus:outline-none transition"
              />
            </div>

            <div className="min-w-0 space-y-1">
              <label
                htmlFor="meeting-modal-time-input"
                className="block text-[11px] font-medium text-fg-muted"
              >
                Начало
              </label>
              <input
                id="meeting-modal-time-input"
                type="time"
                required={isScheduled}
                data-testid="meeting-modal-time"
                value={timeStr}
                onChange={(e) => onChangeTime(e.target.value)}
                className="h-8 w-full rounded-xl border border-line-strong bg-surface px-3 text-[13px] font-medium text-fg tabular-nums focus:border-accent focus:outline-none transition"
              />
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <label
                  htmlFor="meeting-modal-end-time-input"
                  className="text-[11px] font-medium text-fg-muted"
                >
                  Конец
                </label>
                {endInfo.dayOffset > 0 && (
                  <span
                    title="Встреча заканчивается на следующий день"
                    className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent leading-none"
                  >
                    +{endInfo.dayOffset} д.
                  </span>
                )}
              </div>
              <input
                id="meeting-modal-end-time-input"
                type="time"
                required={isScheduled}
                data-testid="meeting-modal-end-time"
                value={endFocused ? endDraft : endInfo.endTimeStr}
                onFocus={() => {
                  setEndDraft(endInfo.endTimeStr);
                  setEndFocused(true);
                }}
                onChange={(e) => handleEndTimeChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitEndTimeDraft();
                  }
                }}
                onBlur={handleEndTimeBlur}
                className="h-8 w-full rounded-xl border border-line-strong bg-surface px-3 text-[13px] font-medium text-fg tabular-nums focus:border-accent focus:outline-none transition"
              />
            </div>

            <div className="min-w-0 space-y-1">
              <label
                htmlFor="meeting-modal-duration-input"
                className="block truncate text-[11px] font-medium text-fg-muted"
              >
                Длительность
              </label>
              <DurationPopoverInput
                inputId="meeting-modal-duration-input"
                presetsBtnTestId="meeting-modal-duration-presets-btn"
                optionTestIdPrefix="meeting-modal-duration-option-"
                listboxId="meeting-modal-duration-listbox"
                durationMinutes={durationMinutes}
                onSelectDurationPreset={onSelectDurationPreset}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <button
              type="button"
              data-testid="meeting-modal-timezone-toggle"
              aria-expanded={tzOpen}
              onClick={onToggleTz}
              title="Выбрать часовой пояс"
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] sm:text-xs font-medium transition cursor-pointer ${
                tzOpen || isCustomTz
                  ? "border-accent/35 bg-accent-soft/60 text-fg hover:bg-accent-soft"
                  : "border-transparent text-fg-muted hover:bg-tint hover:text-fg"
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{timezone}</span>
              <ChevronDown
                className={`h-3 w-3 transition-transform ${tzOpen ? "rotate-180" : ""}`}
              />
            </button>
            {recurrenceSummary && (
              <button
                type="button"
                data-testid="meeting-modal-recurrence-shortcut"
                onClick={onOpenRecurrence}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-medium text-fg-secondary hover:border-accent/40 hover:text-fg transition cursor-pointer"
              >
                <Repeat className="h-3.5 w-3.5 text-accent" />
                <span>{recurrenceSummary}</span>
              </button>
            )}
          </div>

          {tzOpen && (
            <div className="flex items-center gap-2.5">
              <label
                htmlFor="meeting-modal-timezone-select"
                className="text-xs font-medium text-fg-muted shrink-0"
              >
                Часовой пояс
              </label>
              <select
                id="meeting-modal-timezone-select"
                data-testid="meeting-modal-timezone"
                value={timezone}
                onChange={(e) => onChangeTimezone(e.target.value)}
                className="h-9 flex-1 rounded-xl border border-line-strong bg-surface pl-3 pr-8 text-xs text-fg focus:border-accent focus:outline-none"
              >
                {timezoneOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>
          )}

          {showAvailStrip && (
            <AvailabilityStatusStrip
              loading={availabilityLoading}
              error={availabilityError}
              data={availabilityData}
              timezone={timezone}
              onOpenAssistant={onOpenAssistant}
              onApplySlot={onApplyQuickSlot}
              showQuickSlots={true}
            />
          )}
        </div>
      ) : (
        <p className="text-xs leading-relaxed text-fg-muted">
          Мгновенная встреча откроется сразу после создания
          {participantCount > 0 ? " — выбранные участники получат входящий вызов." : "."}
        </p>
      )}
    </section>
  );
}
