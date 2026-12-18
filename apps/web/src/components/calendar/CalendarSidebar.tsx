import {
  type CalendarEventDTO,
  type ExchangeExternalEventDTO,
  groupCalendarEventsByDay,
  type MeetingSummary,
} from "@lsm/shared/client";
import { ChevronLeft, ChevronRight, Video } from "lucide-react";
import { useMemo } from "react";
import { type CalendarScope, toDateKey } from "../../lib/calendarViewMode";
import { formatTimeHM, formatZonedHM, getBrowserTimezone } from "../../lib/dateTime";
import { CalendarNewBadge } from "./CalendarNewBadge";
import {
  buildMonthGrid,
  buildUpcomingMixedEvents,
  isNewMeetingHighlighted,
  MONTH_NAMES,
  NEW_MEETING_HIGHLIGHT_RING,
  WEEKDAY_HEADERS,
} from "./calendarHelpers";

export interface CalendarSidebarProps {
  anchorDate: Date;
  onSelectDate: (date: Date) => void;
  scope: CalendarScope;
  onScopeChange: (scope: CalendarScope) => void;
  includeInstant: boolean;
  onIncludeInstantChange: (next: boolean) => void;
  events: CalendarEventDTO[];
  externalEvents: ExchangeExternalEventDTO[];
  selectedOccurrenceId: string | null;
  selectedExternalEventId: string | null;
  highlightedNewKeys?: ReadonlySet<string>;
  onSelectEvent: (event: CalendarEventDTO) => void;
  onSelectExternalEvent: (event: ExchangeExternalEventDTO) => void;
  onCreateMeeting: (initialDate?: Date) => void;
  onJoinMeeting: (meeting: MeetingSummary) => void;
}

export function CalendarSidebar({
  anchorDate,
  onSelectDate,
  scope,
  onScopeChange,
  includeInstant,
  onIncludeInstantChange,
  events,
  externalEvents,
  selectedOccurrenceId,
  selectedExternalEventId,
  highlightedNewKeys,
  onSelectEvent,
  onSelectExternalEvent,
  onJoinMeeting,
}: CalendarSidebarProps) {
  const browserTz = getBrowserTimezone();
  const todayKey = toDateKey(new Date());
  const selectedDayKey = toDateKey(anchorDate);
  const miniDays = useMemo(() => buildMonthGrid(anchorDate), [anchorDate]);
  const eventDatesSet = useMemo(
    () => new Set(groupCalendarEventsByDay(events, externalEvents).keys()),
    [events, externalEvents],
  );
  const upcomingMixed = useMemo(
    () => buildUpcomingMixedEvents(events, externalEvents),
    [events, externalEvents],
  );

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between px-3.5 pt-1">
        <h2 className="text-[15px] font-semibold tracking-tight text-fg">Календарь</h2>
      </div>
      <div className="border-b border-line px-3 pb-3 space-y-2.5">
        <div className="lsm-segment-track grid grid-cols-2 rounded-lg p-0.5 text-xs font-medium">
          {(
            [
              { id: "mine", label: "Мои встречи" },
              { id: "organized", label: "Организатор" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`calendar-scope-${item.id}`}
              onClick={() => onScopeChange(item.id)}
              className={`rounded-md py-1.5 transition ${scope === item.id ? "lsm-segment-active" : "text-fg-muted hover:text-fg"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-fg-muted cursor-pointer select-none px-0.5">
          <input
            type="checkbox"
            data-testid="calendar-include-instant-toggle"
            checked={includeInstant}
            onChange={(e) => onIncludeInstantChange(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-line-strong bg-canvas text-accent focus:ring-accent"
          />
          <span>Показывать мгновенные встречи</span>
        </label>
      </div>
      <div className="border-b border-line px-3 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-fg">
            {MONTH_NAMES[anchorDate.getMonth()]} {anchorDate.getFullYear()}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                onSelectDate(new Date(anchorDate.getFullYear(), anchorDate.getMonth() - 1, 1))
              }
              className="rounded-lg p-1 text-fg-muted hover:bg-surface-hover hover:text-fg"
              aria-label="Предыдущий месяц"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                onSelectDate(new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 1))
              }
              className="rounded-lg p-1 text-fg-muted hover:bg-surface-hover hover:text-fg"
              aria-label="Следующий месяц"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-medium text-fg-dim mb-1">
          {WEEKDAY_HEADERS.map((wd) => (
            <div key={wd} className="py-0.5">
              {wd}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-0.5">
          {miniDays.map((day) => {
            const key = toDateKey(day);
            const inMo = day.getMonth() === anchorDate.getMonth();
            const isTod = key === todayKey;
            const isSel = key === selectedDayKey;
            const hasEv = eventDatesSet.has(key);
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelectDate(day)}
                className={`relative mx-auto flex h-7 w-7 flex-col items-center justify-center rounded-full text-[11px] tabular-nums transition ${isSel ? "bg-accent font-semibold text-white" : isTod ? "border border-accent/55 bg-accent-soft font-semibold text-accent" : inMo ? "text-fg hover:bg-surface-hover" : "text-fg-dim hover:bg-tint"}`}
              >
                <span>{day.getDate()}</span>
                {hasEv && (
                  <span
                    className={`absolute bottom-0.5 h-1 w-1 rounded-full ${isSel ? "bg-white" : "bg-accent"}`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex flex-1 min-h-0 flex-col">
        <div className="px-3.5 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
          Ближайшие встречи
        </div>
        <div className="lsm-scroll flex-1 overflow-y-auto px-2.5 pt-1 pb-3 space-y-2">
          {upcomingMixed.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-fg-dim">
              В выбранном периоде нет предстоящих встреч.
            </div>
          ) : (
            upcomingMixed.map((item) => {
              if (item.kind === "outlook") {
                const ext = item.ext;
                const start = new Date(ext.startAt);
                const isHl = isNewMeetingHighlighted(
                  "exchange",
                  ext.ewsItemId,
                  ext.isNew,
                  highlightedNewKeys,
                );
                return (
                  <button
                    key={`ext-${ext.id}`}
                    type="button"
                    data-new-meeting={isHl ? "true" : undefined}
                    onClick={() => onSelectExternalEvent(ext)}
                    className={`flex w-full items-stretch justify-between gap-2 text-left cursor-pointer rounded-xl border p-2.5 transition ${isHl ? NEW_MEETING_HIGHLIGHT_RING : ""} ${selectedExternalEventId === ext.id ? "border-cyan-400 bg-cyan-100 dark:border-cyan-400/60 dark:bg-cyan-900/45" : "border-cyan-200 bg-cyan-50 hover:bg-cyan-100/80 dark:border-cyan-500/20 dark:bg-cyan-950/25 dark:hover:bg-cyan-950/45"}`}
                  >
                    <div className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-xs font-semibold leading-snug text-cyan-950 dark:text-cyan-50">
                        {ext.subject}
                      </span>
                    </div>
                    <div className="flex shrink-0 flex-col items-end justify-between gap-1.5">
                      <span className="whitespace-nowrap text-[11px] leading-tight text-fg-muted tabular-nums">
                        {start.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" })} •{" "}
                        {formatTimeHM(start)}
                      </span>
                      <div className="flex items-center gap-1">
                        {isHl && <CalendarNewBadge />}
                        <span className="rounded bg-cyan-200/80 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-900 dark:bg-cyan-500/20 dark:text-cyan-300">
                          Outlook
                        </span>
                      </div>
                    </div>
                  </button>
                );
              }
              const ev = item.ev;
              const start = new Date(ev.startAt);
              const isHl = isNewMeetingHighlighted(
                "lsm",
                ev.meetingId,
                ev.meeting.isNew,
                highlightedNewKeys,
              );
              return (
                <div
                  key={ev.occurrenceId}
                  data-new-meeting={isHl ? "true" : undefined}
                  className={`flex items-stretch justify-between gap-2 rounded-xl border p-2.5 transition ${isHl ? NEW_MEETING_HIGHLIGHT_RING : ""} ${selectedOccurrenceId === ev.occurrenceId ? "border-accent/55 bg-selection/85" : "border-line bg-surface-elevated/75 hover:bg-surface-elevated"}`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectEvent(ev)}
                    className="flex min-w-0 flex-1 flex-col justify-start text-left cursor-pointer"
                  >
                    <span className="line-clamp-2 text-xs font-semibold leading-snug text-fg">
                      {ev.effectiveTitle}
                    </span>
                  </button>
                  <div className="flex shrink-0 flex-col items-end justify-between gap-1.5">
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => onSelectEvent(ev)}
                      className="cursor-pointer whitespace-nowrap text-right text-[11px] leading-tight text-fg-muted tabular-nums"
                      title={
                        ev.meeting.timezone && ev.meeting.timezone !== browserTz
                          ? `По времени встречи: ${formatZonedHM(ev.startAt, ev.meeting.timezone)} (${ev.meeting.timezone})`
                          : undefined
                      }
                    >
                      {start.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" })} •{" "}
                      {formatTimeHM(start)}
                      {ev.meeting.timezone && ev.meeting.timezone !== browserTz ? (
                        <span className="ml-1 text-[10px] text-fg-dim">местн.</span>
                      ) : null}
                    </button>
                    <div className="flex items-center gap-1.5">
                      {isHl && <CalendarNewBadge />}
                      {ev.isModifiedOccurrence && (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-amber-500 dark:bg-amber-400"
                          title="Перенесена"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => onJoinMeeting(ev.meeting)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-accent/30 bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent hover:bg-accent/20"
                      >
                        <Video className="h-2.5 w-2.5" />
                        Войти
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
