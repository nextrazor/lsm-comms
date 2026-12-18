import {
  formatCallDurationShort,
  formatMeetingCountdownLabel,
  formatMeetingRelativeDay,
  formatMeetingTimeHM,
  formatRecurrenceSummary,
  isRecurringMeeting,
  type MeetingListEntry,
  type MeetingSummary,
} from "@lsm/shared/client";
import {
  FileText,
  Film,
  Lock,
  MessageSquare,
  Pencil,
  PenTool,
  Phone,
  Repeat,
  Video,
} from "lucide-react";
import { isNewMeetingHighlighted } from "../calendar/calendarHelpers";

function formatShortDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}м`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}ч ${m}м` : `${h}ч`;
}

function getParticipantCount(m: MeetingSummary): number {
  return (
    m.participants.length +
    m.externalAttendeeEmails.length +
    (m.optionalExternalAttendeeEmails?.length ?? 0)
  );
}

function ArtifactChips({ meeting }: { meeting: MeetingSummary }) {
  const art = meeting.artifactSummary;
  if (!art?.hasArtifacts) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {art.recordingCount > 0 && (
        <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
          <Film className="h-2.5 w-2.5 shrink-0" />
          <span>{art.recordingCount > 1 ? `${art.recordingCount} зап.` : "Запись"}</span>
        </span>
      )}
      {art.hasTranscript && (
        <span className="inline-flex items-center gap-1 rounded-md border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300">
          <FileText className="h-2.5 w-2.5 shrink-0" />
          <span>Итоги</span>
        </span>
      )}
      {art.whiteboardCount > 0 && (
        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
          <PenTool className="h-2.5 w-2.5 shrink-0" />
          <span>{art.whiteboardCount > 1 ? `${art.whiteboardCount} доски` : "Доска"}</span>
        </span>
      )}
      {art.chatMessageCount > 0 && (
        <span className="inline-flex items-center gap-1 rounded-md border border-line bg-tint px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary tabular-nums">
          <MessageSquare className="h-2.5 w-2.5 shrink-0" />
          <span>{art.chatMessageCount}</span>
        </span>
      )}
    </div>
  );
}

export function MeetingListRow({
  entry,
  variant,
  selected,
  highlightedNewKeys,
  nowMs,
  timezone,
  onSelect,
  onJoin,
}: {
  entry: MeetingListEntry;
  variant: "activeNow" | "today" | "upcoming" | "past";
  selected: boolean;
  highlightedNewKeys?: ReadonlySet<string>;
  nowMs: number;
  timezone: string;
  onSelect: (m: MeetingSummary) => void;
  onJoin?: (m: MeetingSummary) => void;
}) {
  const m = entry.meeting;
  const isHl = isNewMeetingHighlighted("lsm", m.id, m.isNew, highlightedNewKeys);
  const recurring = isRecurringMeeting(m);
  const partCount = getParticipantCount(m);
  const countdown = variant === "today" ? formatMeetingCountdownLabel(entry) : null;

  const surfaceCls = selected
    ? "border-transparent md:border-line-strong md:bg-[var(--lsm-selection-bg)] md:text-[var(--lsm-selection-text)] md:shadow-xs hover:border-line hover:bg-tint md:hover:bg-[var(--lsm-selection-bg)]"
    : isHl
      ? "border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/15"
      : "border-transparent hover:border-line hover:bg-tint";

  if (variant === "today") {
    const startHM = formatMeetingTimeHM(entry.effectiveStartAt, timezone);
    const barCls = entry.isLiveNow
      ? "bg-emerald-600 dark:bg-emerald-400"
      : entry.isOpenForJoin
        ? "bg-accent"
        : "bg-line-strong";
    const timeCls = entry.isLiveNow
      ? "text-emerald-700 dark:text-emerald-400"
      : entry.isOpenForJoin
        ? "text-accent dark:text-sky-300"
        : "text-fg";
    const showQuickJoin = Boolean(onJoin && entry.isOpenForJoin && m.status !== "ended");

    return (
      <div
        data-testid={`meeting-row-${m.id}`}
        data-new-meeting={isHl ? "true" : undefined}
        className={`group flex items-center gap-1 rounded-xl border transition ${surfaceCls}`}
      >
        <button
          type="button"
          onClick={() => onSelect(m)}
          className="min-w-0 flex-1 cursor-pointer px-2.5 py-2 text-left"
        >
          <div className="flex items-stretch gap-2">
            <div className="w-11 shrink-0 flex flex-col justify-center">
              <span className={`text-[13px] font-semibold leading-tight tabular-nums ${timeCls}`}>
                {startHM}
              </span>
              <span
                className={`mt-0.5 text-[10px] leading-tight tabular-nums ${selected || isHl ? "text-fg-muted" : "text-fg-dim"}`}
              >
                {formatShortDuration(entry.effectiveDurationMinutes)}
              </span>
            </div>
            <span aria-hidden="true" className={`w-[2px] shrink-0 rounded-full ${barCls}`} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                <span className="truncate text-[13px] font-medium text-fg">
                  {entry.effectiveTitle}
                </span>
                {recurring && (
                  <Repeat
                    aria-label="Повторяющаяся встреча"
                    className="h-3 w-3 shrink-0 text-fg-dim"
                  />
                )}
                {!m.allowExternalGuests && (
                  <Lock aria-label="Только сотрудники" className="h-3 w-3 shrink-0 text-fg-dim" />
                )}
                {isHl && (
                  <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.25 text-[9.5px] font-bold text-amber-800 dark:text-amber-300">
                    Новая
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-fg-muted tabular-nums">
                {entry.isLiveNow ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                    Идёт
                  </span>
                ) : countdown ? (
                  <span
                    className={
                      entry.isOpenForJoin ? "font-medium text-accent dark:text-sky-300" : ""
                    }
                  >
                    {countdown}
                  </span>
                ) : null}
                {(entry.isLiveNow || countdown) && partCount > 0 && (
                  <span className="text-fg-dim">·</span>
                )}
                {partCount > 0 && <span>{partCount} уч.</span>}
              </div>
            </div>
          </div>
        </button>
        {showQuickJoin && (
          <button
            type="button"
            data-testid={`quick-join-meeting-${m.id}`}
            onClick={() => onJoin?.(m)}
            title="Войти в ВКС"
            aria-label={`Войти во встречу ${entry.effectiveTitle}`}
            className={`mr-1.5 inline-flex h-7 shrink-0 cursor-pointer items-center rounded-lg px-2.5 text-[11px] font-medium transition ${
              entry.isLiveNow
                ? "bg-accent-fill text-white hover:bg-accent-hover"
                : "border border-accent/35 bg-accent/10 text-accent-hover dark:text-sky-300 hover:bg-accent/20"
            }`}
          >
            <span>Войти</span>
          </button>
        )}
      </div>
    );
  }

  if (variant === "activeNow") {
    const startedHM = formatMeetingTimeHM(m.createdAt, timezone);
    const showQuickJoin = Boolean(onJoin && m.status !== "ended");
    const activeSurfaceCls = selected
      ? "border-emerald-500/50 bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)] shadow-xs"
      : "border-emerald-500/25 bg-emerald-500/[0.06] hover:border-emerald-500/40 hover:bg-emerald-500/[0.1]";
    return (
      <div
        data-testid={`meeting-row-${m.id}`}
        data-new-meeting={isHl ? "true" : undefined}
        className={`group flex items-center gap-1 rounded-xl border transition ${activeSurfaceCls}`}
      >
        <button
          type="button"
          onClick={() => onSelect(m)}
          className="min-w-0 flex-1 cursor-pointer px-2.5 py-2 text-left"
        >
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full bg-emerald-600 dark:bg-emerald-400 shadow-[0_0_0_3px_rgba(16,185,129,0.2)]"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium text-fg">{entry.effectiveTitle}</div>
              <div className="mt-0.5 text-[11px] text-fg-muted tabular-nums">
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                  Идёт с {startedHM}
                </span>
                {partCount > 0 ? ` · ${partCount} уч.` : ""}
              </div>
            </div>
          </div>
        </button>
        {showQuickJoin && (
          <button
            type="button"
            data-testid={`quick-join-meeting-${m.id}`}
            onClick={() => onJoin?.(m)}
            title="Войти в ВКС"
            aria-label={`Войти во встречу ${entry.effectiveTitle}`}
            className="mr-1.5 inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-accent-fill px-2 text-[11px] font-medium text-white hover:bg-accent-hover transition"
          >
            <Video className="h-3 w-3 shrink-0" />
            <span>Войти</span>
          </button>
        )}
      </div>
    );
  }

  if (variant === "upcoming") {
    const dayLabel = formatMeetingRelativeDay(entry.effectiveStartAt, nowMs, timezone);
    const startHM = formatMeetingTimeHM(entry.effectiveStartAt, timezone);
    return (
      <button
        type="button"
        data-testid={`meeting-row-${m.id}`}
        data-new-meeting={isHl ? "true" : undefined}
        onClick={() => onSelect(m)}
        className={`group w-full text-left cursor-pointer rounded-xl border px-2.5 py-2 transition ${surfaceCls}`}
      >
        <div className="flex items-center gap-2">
          <div className="w-[54px] shrink-0">
            <div
              className={`truncate text-[10px] font-medium ${selected || isHl ? "text-fg-muted" : "text-fg-dim"}`}
            >
              {dayLabel}
            </div>
            <div className="text-[12px] font-semibold text-fg-secondary tabular-nums">
              {startHM}
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-medium text-fg">
                {entry.effectiveTitle}
              </span>
              {recurring && <Repeat className="h-3 w-3 shrink-0 text-fg-dim" />}
              {isHl && (
                <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.25 text-[9.5px] font-bold text-amber-800 dark:text-amber-300">
                  Новая
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-fg-muted tabular-nums">
              {formatShortDuration(entry.effectiveDurationMinutes)}
              {partCount > 0 ? ` · ${partCount} уч.` : ""}
            </div>
          </div>
        </div>
      </button>
    );
  }

  // variant === "past" — clean 2-line rhythm using start time (matches Details Header & DM Call History)
  const refIso = m.scheduledAt ?? m.createdAt;
  const dayLabel = formatMeetingRelativeDay(refIso, nowMs, timezone);
  const timeHM = formatMeetingTimeHM(refIso, timezone);
  const isDirect = m.callKind === "direct_call" || Boolean(m.isOneOnOne);
  const directDurationSec =
    isDirect && m.endedAt
      ? Math.max(0, Math.round((Date.parse(m.endedAt) - Date.parse(refIso)) / 1000))
      : null;
  const directDurationLabel =
    directDurationSec !== null && directDurationSec >= 5
      ? formatCallDurationShort(directDurationSec)
      : null;
  const metaParts = [
    `${dayLabel}, ${timeHM}`,
    isDirect
      ? directDurationLabel
        ? `${directDurationLabel} · 1-на-1`
        : "1-на-1"
      : m.scheduledAt
        ? formatShortDuration(entry.effectiveDurationMinutes)
        : null,
    !isDirect && partCount > 0 ? `${partCount} уч.` : null,
  ].filter(Boolean);

  return (
    <button
      type="button"
      data-testid={`meeting-row-${m.id}`}
      onClick={() => onSelect(m)}
      className={`group w-full text-left cursor-pointer rounded-xl border px-2.5 py-2 transition ${surfaceCls}`}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {isDirect && <Phone className="h-3 w-3 shrink-0 text-fg-dim" />}
        <span
          className={`truncate text-[13px] font-medium ${selected ? "text-fg" : "text-fg-secondary"}`}
        >
          {entry.effectiveTitle}
        </span>
      </div>
      <div className="mt-0.5 text-[11px] text-fg-muted tabular-nums">{metaParts.join(" · ")}</div>
      <ArtifactChips meeting={m} />
    </button>
  );
}

export function MeetingRecurringPoolRow({
  entry,
  selected,
  shownInMainList = false,
  canEdit,
  nowMs,
  timezone,
  onSelect,
  onEdit,
}: {
  entry: MeetingListEntry;
  selected: boolean;
  shownInMainList?: boolean;
  canEdit: boolean;
  nowMs: number;
  timezone: string;
  onSelect: (m: MeetingSummary) => void;
  onEdit: (m: MeetingSummary) => void;
}) {
  const m = entry.meeting;
  const cadence = formatRecurrenceSummary(m.recurrence, m.scheduledAt, m.timezone || timezone);
  const nextDay = entry.effectiveStartAt
    ? formatMeetingRelativeDay(entry.effectiveStartAt, nowMs, timezone)
    : null;
  const nextHM = entry.effectiveStartAt
    ? formatMeetingTimeHM(entry.effectiveStartAt, timezone)
    : null;
  const subMeta = [cadence, nextDay && nextHM ? `След.: ${nextDay}, ${nextHM}` : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      data-testid={`recurring-pool-row-${m.id}`}
      className={`group flex items-center gap-1 rounded-xl border transition ${
        selected && !shownInMainList
          ? "border-transparent md:border-line-strong md:bg-[var(--lsm-selection-bg)]"
          : selected
            ? "border-transparent md:border-accent/35 md:bg-tint/60"
            : "border-transparent hover:border-line hover:bg-tint"
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect(m)}
        className="min-w-0 flex-1 cursor-pointer px-2 py-1.5 text-left"
      >
        <div className="truncate text-[13px] font-medium text-fg">{m.title}</div>
        <div className="mt-0.5 truncate text-[11px] text-fg-muted tabular-nums">{subMeta}</div>
      </button>
      {canEdit && (
        <button
          type="button"
          data-testid={`edit-recurring-meeting-${m.id}`}
          onClick={() => onEdit(m)}
          title="Редактировать повторяющуюся встречу"
          aria-label={`Редактировать ${m.title}`}
          className="mr-1.5 inline-flex h-9 w-9 md:h-8 md:w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-line/70 bg-tint/70 text-fg-muted hover:border-line-strong hover:bg-surface-hover hover:text-fg transition"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
