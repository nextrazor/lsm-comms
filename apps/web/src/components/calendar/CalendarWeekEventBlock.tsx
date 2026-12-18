import {
  type CalendarEventDTO,
  computeWeekBlockGeometry,
  type ExchangeExternalEventDTO,
} from "@lsm/shared/client";
import { Repeat } from "lucide-react";
import { formatTimeHM, formatZonedHM } from "../../lib/dateTime";
import { CalendarNewBadge } from "./CalendarNewBadge";
import {
  formatWeekBlockTimeParts,
  getCalendarEventBlockClass,
  getCalendarOutlookBlockClass,
  getWeekBlockTitleClampClass,
  isNewMeetingHighlighted,
  NEW_MEETING_HIGHLIGHT_RING,
  resolveCalendarEventTone,
  type WeekSegmentBlock,
} from "./calendarHelpers";

export interface CalendarWeekEventBlockProps {
  blk: WeekSegmentBlock;
  dayKey: string;
  col: number;
  totalCols: number;
  colSpan: number;
  selectedOccurrenceId: string | null;
  selectedExternalEventId: string | null;
  highlightedNewKeys?: ReadonlySet<string>;
  onSelectEvent: (event: CalendarEventDTO) => void;
  onSelectExternalEvent: (event: ExchangeExternalEventDTO) => void;
}

export function CalendarWeekEventBlock({
  blk,
  dayKey,
  col,
  totalCols,
  colSpan,
  selectedOccurrenceId,
  selectedExternalEventId,
  highlightedNewKeys,
  onSelectEvent,
  onSelectExternalEvent,
}: CalendarWeekEventBlockProps) {
  const geom = computeWeekBlockGeometry(blk.startMin, blk.dur);
  const colW = 100 / Math.max(1, totalCols);
  const style = {
    top: `${geom.top}px`,
    height: `${geom.height}px`,
    left: `calc(${col * colW}% + 2px)`,
    width: `calc(${colSpan * colW}% - 4px)`,
  };
  const edgeCls =
    blk.isContinuation && blk.continuesNextDay
      ? "rounded-none border-y-dashed"
      : blk.isContinuation
        ? "rounded-b-lg rounded-t-none border-t-dashed"
        : blk.continuesNextDay
          ? "rounded-t-lg rounded-b-none border-b-dashed"
          : "rounded-lg";

  const layoutCls =
    geom.density === "inline"
      ? "flex items-center gap-1 px-1.5 py-0"
      : geom.density === "compact"
        ? "flex flex-col justify-start items-stretch px-1.5 py-[2px]"
        : geom.height < 64
          ? "flex flex-col justify-start items-stretch px-1.5 py-[3px]"
          : "flex flex-col justify-start items-stretch px-1.5 py-1";

  if (blk.kind === "outlook") {
    const ext = blk.ext;
    const extTime = formatWeekBlockTimeParts(
      blk.isContinuation,
      blk.continuesNextDay,
      ext.startAt,
      ext.endAt,
    );
    const sel = selectedExternalEventId === ext.id;
    const isHl = isNewMeetingHighlighted("exchange", ext.ewsItemId, ext.isNew, highlightedNewKeys);
    return (
      <button
        type="button"
        title={`${ext.subject} · ${formatTimeHM(new Date(ext.startAt))}–${formatTimeHM(new Date(ext.endAt))}`}
        data-testid={
          blk.isContinuation
            ? `calendar-week-external-${ext.id}-cont-${dayKey}`
            : `calendar-week-external-${ext.id}`
        }
        data-new-meeting={isHl ? "true" : undefined}
        onClick={(e) => {
          e.stopPropagation();
          onSelectExternalEvent(ext);
        }}
        style={style}
        className={`absolute z-10 overflow-hidden border text-left transition ${layoutCls} ${edgeCls} ${isHl ? NEW_MEETING_HIGHLIGHT_RING : ""} ${getCalendarOutlookBlockClass(sel)}`}
      >
        {geom.density === "inline" ? (
          <>
            {isHl && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />}
            <span className="shrink-0 whitespace-nowrap text-[10px] font-medium tabular-nums leading-none opacity-85">
              {extTime.start}
            </span>
            <span className="min-w-0 flex-1 truncate text-[11px] font-semibold leading-none">
              {ext.subject}
            </span>
          </>
        ) : (
          <>
            <div className="flex shrink-0 items-center gap-1 overflow-hidden whitespace-nowrap text-[10px] font-medium tabular-nums leading-[12px] opacity-90">
              <span className="shrink-0">{extTime.start}</span>
              {extTime.end && <span className="shrink-0">{extTime.end}</span>}
              {isHl && <CalendarNewBadge variant="xs" />}
              <span
                className={`shrink-0 rounded px-1 text-[8px] font-semibold leading-[11px] ${sel ? "bg-white/20 text-white" : "bg-cyan-700/15 text-cyan-900 dark:bg-black/25 dark:text-cyan-50"}`}
              >
                Outlook
              </span>
            </div>
            <div
              className={`min-w-0 text-[11px] font-semibold leading-[14px] ${getWeekBlockTitleClampClass(geom.titleMaxLines)}`}
            >
              {ext.subject}
            </div>
          </>
        )}
      </button>
    );
  }

  const ev = blk.ev;
  const evTime = formatWeekBlockTimeParts(
    blk.isContinuation,
    blk.continuesNextDay,
    ev.startAt,
    ev.endAt,
  );
  const sel = selectedOccurrenceId === ev.occurrenceId;
  const isHl = isNewMeetingHighlighted("lsm", ev.meetingId, ev.meeting.isNew, highlightedNewKeys);
  return (
    <button
      type="button"
      title={`${ev.effectiveTitle} · ${formatZonedHM(ev.startAt, ev.meeting.timezone)}–${formatZonedHM(ev.endAt, ev.meeting.timezone)} (${ev.meeting.timezone})`}
      data-testid={
        blk.isContinuation
          ? `calendar-week-event-${ev.meetingId}-cont-${dayKey}`
          : `calendar-week-event-${ev.meetingId}`
      }
      data-new-meeting={isHl ? "true" : undefined}
      data-occurrence-id={ev.occurrenceId}
      data-occurrence-index={ev.occurrenceIndex}
      onClick={(e) => {
        e.stopPropagation();
        onSelectEvent(ev);
      }}
      style={style}
      className={`absolute z-10 overflow-hidden border text-left transition ${layoutCls} ${edgeCls} ${isHl ? NEW_MEETING_HIGHLIGHT_RING : ""} ${getCalendarEventBlockClass(resolveCalendarEventTone({ selected: sel, isModifiedOccurrence: ev.isModifiedOccurrence, isOrganizer: ev.meeting.isOrganizer, isParticipant: ev.meeting.isParticipant }))}`}
    >
      {geom.density === "inline" ? (
        <>
          {isHl && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />}
          <span className="shrink-0 whitespace-nowrap text-[10px] font-medium tabular-nums leading-none opacity-85">
            {evTime.start}
          </span>
          <span className="min-w-0 flex-1 truncate text-[11px] font-semibold leading-none">
            {ev.effectiveTitle}
          </span>
          {ev.isRecurring && <Repeat className="h-2.5 w-2.5 shrink-0 opacity-75" />}
        </>
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-1 overflow-hidden whitespace-nowrap text-[10px] font-medium tabular-nums leading-[12px] opacity-90">
            <span className="shrink-0">{evTime.start}</span>
            {evTime.end && <span className="shrink-0">{evTime.end}</span>}
            {isHl && <CalendarNewBadge variant="xs" />}
            {ev.isRecurring && <Repeat className="h-2.5 w-2.5 shrink-0" />}
          </div>
          <div
            className={`min-w-0 text-[11px] font-semibold leading-[14px] ${getWeekBlockTitleClampClass(geom.titleMaxLines)}`}
          >
            {ev.effectiveTitle}
          </div>
        </>
      )}
    </button>
  );
}
