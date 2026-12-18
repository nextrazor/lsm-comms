import {
  formatUpcomingMeetingsTitle,
  getLocalTimezone,
  type MeetingSummary,
  organizeMeetingsList,
} from "@lsm/shared/client";
import {
  CalendarClock,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  History,
  Repeat,
  Search,
  Sparkles,
  Video,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { isNewMeetingHighlighted } from "../calendar/calendarHelpers";
import { EmptyState } from "../EmptyState";
import { MeetingListRow, MeetingRecurringPoolRow } from "./MeetingListRow";

const UPCOMING_STORAGE_KEY = "lsm.meetings.upcomingOpen";
const RECURRING_POOL_STORAGE_KEY = "lsm.meetings.recurringPoolOpen";
const PAST_STORAGE_KEY = "lsm.meetings.pastOpen";
const INITIAL_UPCOMING_LIMIT = 10;
const INITIAL_PAST_LIMIT = 10;

type CollapsibleSectionKey = "upcoming" | "recurring" | "past";

function readSavedBool(key: string): boolean | null {
  try {
    const val = localStorage.getItem(key);
    if (val === "1") return true;
    if (val === "0") return false;
    return null;
  } catch {
    return null;
  }
}

function writeSavedBool(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // ignore storage quota errors
  }
}

function CollapsibleMeetingsSection({
  testId,
  toggleTestId,
  title,
  tooltip,
  icon,
  count,
  hasNewDot = false,
  open,
  onToggle,
  children,
}: {
  testId: string;
  toggleTestId: string;
  title: string;
  tooltip?: string;
  icon: ReactNode;
  count: number;
  hasNewDot?: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section
      data-testid={testId}
      className="rounded-xl border border-line bg-surface-subtle/60 p-1"
    >
      <button
        type="button"
        data-testid={toggleTestId}
        aria-expanded={open}
        title={tooltip}
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-tint transition"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-secondary">
          {icon}
          <span className="truncate">{title}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5">
          {hasNewDot && !open && (
            <span
              aria-hidden="true"
              title="Есть новые приглашения"
              className="h-1.5 w-1.5 rounded-full bg-amber-500"
            />
          )}
          <span className="rounded-full bg-tint-strong px-1.5 py-0.25 text-[10px] font-semibold text-fg-secondary tabular-nums">
            {count}
          </span>
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-fg-muted" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-fg-muted" />
          )}
        </span>
      </button>
      {open && <div className="mt-1 space-y-1">{children}</div>}
    </section>
  );
}

export function MeetingsSidebarList({
  meetings,
  selectedMeetingId,
  highlightedNewKeys,
  normSearch,
  startingInstantMeeting,
  isAdmin = false,
  onStartInstantMeeting,
  onOpenScheduleModal,
  onOpenAiModal,
  onClearSearch,
  onSelectMeeting,
  onJoinMeeting,
  onEditMeeting,
}: {
  meetings: MeetingSummary[];
  selectedMeetingId: string | null;
  highlightedNewKeys?: ReadonlySet<string>;
  normSearch: string;
  startingInstantMeeting: boolean;
  isAdmin?: boolean;
  onStartInstantMeeting: () => void;
  onOpenScheduleModal: () => void;
  onOpenAiModal: () => void;
  onClearSearch: () => void;
  onSelectMeeting: (m: MeetingSummary) => void;
  onJoinMeeting?: (m: MeetingSummary) => void;
  onEditMeeting?: (m: MeetingSummary) => void;
}) {
  const [savedUpcomingPref, setSavedUpcomingPref] = useState<boolean | null>(() =>
    readSavedBool(UPCOMING_STORAGE_KEY),
  );
  const [savedRecurringPref, setSavedRecurringPref] = useState<boolean | null>(() =>
    readSavedBool(RECURRING_POOL_STORAGE_KEY),
  );
  const [savedPastPref, setSavedPastPref] = useState<boolean | null>(() =>
    readSavedBool(PAST_STORAGE_KEY),
  );
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);
  const [showAllPast, setShowAllPast] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [searchToggleOverrides, setSearchToggleOverrides] = useState<{
    query: string;
    overrides: Partial<Record<CollapsibleSectionKey, boolean>>;
  } | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const timezone = useMemo(() => getLocalTimezone(), []);
  const organized = useMemo(
    () => organizeMeetingsList(meetings, { nowMs, timezone, searchQuery: normSearch }),
    [meetings, nowMs, timezone, normSearch],
  );

  const upcomingOpen = savedUpcomingPref ?? false;
  const recurringOpen = savedRecurringPref ?? false;
  const pastOpen = savedPastPref ?? false;

  const mainListIds = useMemo(
    () =>
      new Set([
        ...organized.activeNow.map((e) => e.meeting.id),
        ...organized.plannedToday.map((e) => e.meeting.id),
        ...organized.upcoming.map((e) => e.meeting.id),
      ]),
    [organized.activeNow, organized.plannedToday, organized.upcoming],
  );
  const hasUniqueRecurringSearchMatch =
    Boolean(normSearch) && organized.recurringPool.some((e) => !mainListIds.has(e.meeting.id));

  const activeSearchOverrides =
    normSearch && searchToggleOverrides?.query === normSearch
      ? searchToggleOverrides.overrides
      : undefined;

  const effectiveUpcomingOpen = normSearch
    ? (activeSearchOverrides?.upcoming ?? organized.upcoming.length > 0)
    : upcomingOpen;
  const effectiveRecurringOpen = normSearch
    ? (activeSearchOverrides?.recurring ?? hasUniqueRecurringSearchMatch)
    : recurringOpen;
  const effectivePastOpen = normSearch
    ? (activeSearchOverrides?.past ?? organized.recentPast.length > 0)
    : pastOpen;

  const setSearchOverride = (key: CollapsibleSectionKey, open: boolean) => {
    setSearchToggleOverrides((prev) => ({
      query: normSearch,
      overrides: { ...(prev?.query === normSearch ? prev.overrides : {}), [key]: open },
    }));
  };

  const toggleUpcoming = () => {
    if (normSearch) {
      setSearchOverride("upcoming", !effectiveUpcomingOpen);
      return;
    }
    const next = !upcomingOpen;
    setSavedUpcomingPref(next);
    writeSavedBool(UPCOMING_STORAGE_KEY, next);
  };

  const toggleRecurring = () => {
    if (normSearch) {
      setSearchOverride("recurring", !effectiveRecurringOpen);
      return;
    }
    const next = !recurringOpen;
    setSavedRecurringPref(next);
    writeSavedBool(RECURRING_POOL_STORAGE_KEY, next);
  };

  const togglePast = () => {
    if (normSearch) {
      setSearchOverride("past", !effectivePastOpen);
      return;
    }
    const next = !pastOpen;
    setSavedPastPref(next);
    writeSavedBool(PAST_STORAGE_KEY, next);
  };

  const todayHeaderDate = useMemo(
    () =>
      new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" })
        .format(new Date(nowMs))
        .replace(/\.$/, ""),
    [nowMs],
  );
  const upcomingTitle = useMemo(
    () => formatUpcomingMeetingsTitle(organized.upcomingDayIso, nowMs, timezone),
    [organized.upcomingDayIso, nowMs, timezone],
  );
  const hasNewUpcoming = useMemo(
    () =>
      organized.upcoming.some((e) =>
        isNewMeetingHighlighted("lsm", e.meeting.id, e.meeting.isNew, highlightedNewKeys),
      ),
    [organized.upcoming, highlightedNewKeys],
  );
  const visibleUpcoming = showAllUpcoming
    ? organized.upcoming
    : organized.upcoming.slice(0, INITIAL_UPCOMING_LIMIT);
  const visiblePast = showAllPast
    ? organized.recentPast
    : organized.recentPast.slice(0, INITIAL_PAST_LIMIT);

  return (
    <>
      <div className="border-b border-line px-3 pb-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="instant-meeting-btn"
            disabled={startingInstantMeeting}
            onClick={onStartInstantMeeting}
            className="inline-flex h-8 flex-1 min-w-0 items-center justify-center gap-1.5 rounded-lg bg-accent-fill px-2.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition cursor-pointer"
          >
            <Video className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{startingInstantMeeting ? "Запуск..." : "Начать"}</span>
          </button>
          <button
            type="button"
            data-testid="open-schedule-meeting-modal-btn"
            onClick={onOpenScheduleModal}
            className="inline-flex h-8 flex-1 min-w-0 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-fg hover:bg-[var(--lsm-surface-hover)] transition cursor-pointer"
          >
            <CalendarClock className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
            <span className="truncate">Запланировать</span>
          </button>
          <button
            type="button"
            data-testid="meetings-ai-create-btn"
            onClick={onOpenAiModal}
            title="Создать встречу с ИИ"
            aria-label="Создать встречу с ИИ"
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-line bg-surface-subtle px-2.5 text-xs font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--lsm-accent)]" />
            <span>ИИ</span>
          </button>
        </div>
      </div>

      <div className="lsm-scroll flex-1 overflow-y-auto px-2 py-2.5 space-y-3">
        {organized.totalVisibleCount === 0 ? (
          <EmptyState
            compact
            tone="sky"
            icon={normSearch ? <Search className="h-5 w-5" /> : <Video className="h-5 w-5" />}
            title={normSearch ? "Встречи не найдены" : "Нет запланированных встреч"}
            description={
              normSearch
                ? "Попробуйте изменить строку поиска."
                : "Запланируйте встречу или начните быстрый созвон. История 1-на-1 звонков хранится в чате с коллегой."
            }
            primaryAction={
              normSearch
                ? { label: "Сбросить поиск", onClick: onClearSearch }
                : {
                    label: "Запланировать встречу",
                    icon: <CalendarClock className="h-3.5 w-3.5" />,
                    onClick: onOpenScheduleModal,
                  }
            }
          />
        ) : (
          <>
            {organized.activeNow.length > 0 && (
              <section data-testid="meetings-section-active" className="space-y-1">
                <div className="flex items-center justify-between px-2 py-0.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-emerald-700 dark:text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                    Идут сейчас
                  </span>
                  <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.25 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {organized.activeNow.length}
                  </span>
                </div>
                <div className="space-y-1">
                  {organized.activeNow.map((entry) => (
                    <MeetingListRow
                      key={entry.meeting.id}
                      entry={entry}
                      variant="activeNow"
                      selected={selectedMeetingId === entry.meeting.id}
                      highlightedNewKeys={highlightedNewKeys}
                      nowMs={nowMs}
                      timezone={timezone}
                      onSelect={onSelectMeeting}
                      onJoin={onJoinMeeting}
                    />
                  ))}
                </div>
              </section>
            )}

            {(!normSearch || organized.plannedToday.length > 0) && (
              <section data-testid="meetings-section-today" className="space-y-1">
                <div className="flex items-center justify-between px-2 py-0.5">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-muted">
                    Плановые сегодня · {todayHeaderDate}
                  </span>
                  {organized.plannedToday.length > 0 && (
                    <span className="rounded-full bg-tint px-1.5 py-0.25 text-[10px] font-semibold text-fg-secondary tabular-nums">
                      {organized.plannedToday.length}
                    </span>
                  )}
                </div>
                {organized.plannedToday.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line px-3 py-2.5 text-[11.5px] text-fg-dim">
                    На сегодня плановых встреч нет
                  </div>
                ) : (
                  <div className="space-y-1">
                    {organized.plannedToday.map((entry) => (
                      <MeetingListRow
                        key={entry.meeting.id}
                        entry={entry}
                        variant="today"
                        selected={selectedMeetingId === entry.meeting.id}
                        highlightedNewKeys={highlightedNewKeys}
                        nowMs={nowMs}
                        timezone={timezone}
                        onSelect={onSelectMeeting}
                        onJoin={onJoinMeeting}
                      />
                    ))}
                  </div>
                )}
              </section>
            )}

            {organized.upcoming.length > 0 && (
              <CollapsibleMeetingsSection
                testId="meetings-section-upcoming"
                toggleTestId="meetings-upcoming-toggle"
                title={upcomingTitle}
                tooltip={
                  normSearch
                    ? "Развернуть найденные предстоящие встречи"
                    : "Развернуть встречи следующего дня"
                }
                icon={<CalendarDays className="h-3.5 w-3.5 shrink-0 text-accent" />}
                count={organized.upcoming.length}
                hasNewDot={hasNewUpcoming}
                open={effectiveUpcomingOpen}
                onToggle={toggleUpcoming}
              >
                {visibleUpcoming.map((entry) => (
                  <MeetingListRow
                    key={entry.meeting.id}
                    entry={entry}
                    variant="upcoming"
                    selected={selectedMeetingId === entry.meeting.id}
                    highlightedNewKeys={highlightedNewKeys}
                    nowMs={nowMs}
                    timezone={timezone}
                    onSelect={onSelectMeeting}
                  />
                ))}
                {organized.upcoming.length > INITIAL_UPCOMING_LIMIT && (
                  <button
                    type="button"
                    onClick={() => setShowAllUpcoming((v) => !v)}
                    className="w-full cursor-pointer rounded-lg px-2 py-1 text-left text-[11px] font-medium text-accent hover:bg-tint transition"
                  >
                    {showAllUpcoming
                      ? "Свернуть список"
                      : `Показать ещё (${organized.upcoming.length - INITIAL_UPCOMING_LIMIT})`}
                  </button>
                )}
              </CollapsibleMeetingsSection>
            )}

            {organized.recurringPool.length > 0 && (
              <CollapsibleMeetingsSection
                testId="meetings-recurring-pool"
                toggleTestId="meetings-recurring-pool-toggle"
                title="Повторяющиеся"
                tooltip="Развернуть повторяющиеся встречи для быстрого редактирования"
                icon={<Repeat className="h-3.5 w-3.5 shrink-0 text-accent" />}
                count={organized.recurringPool.length}
                open={effectiveRecurringOpen}
                onToggle={toggleRecurring}
              >
                <div className="space-y-0.5">
                  {organized.recurringPool.map((entry) => (
                    <MeetingRecurringPoolRow
                      key={entry.meeting.id}
                      entry={entry}
                      selected={selectedMeetingId === entry.meeting.id}
                      shownInMainList={mainListIds.has(entry.meeting.id)}
                      canEdit={Boolean(onEditMeeting && (entry.meeting.isOrganizer || isAdmin))}
                      nowMs={nowMs}
                      timezone={timezone}
                      onSelect={onSelectMeeting}
                      onEdit={(m) => onEditMeeting?.(m)}
                    />
                  ))}
                </div>
              </CollapsibleMeetingsSection>
            )}

            {organized.recentPast.length > 0 && (
              <CollapsibleMeetingsSection
                testId="meetings-section-past"
                toggleTestId="meetings-past-toggle"
                title="Последние прошедшие"
                tooltip="Развернуть историю прошедших встреч"
                icon={<History className="h-3.5 w-3.5 shrink-0 text-fg-muted" />}
                count={organized.recentPast.length}
                open={effectivePastOpen}
                onToggle={togglePast}
              >
                {visiblePast.map((entry) => (
                  <MeetingListRow
                    key={entry.meeting.id}
                    entry={entry}
                    variant="past"
                    selected={selectedMeetingId === entry.meeting.id}
                    highlightedNewKeys={highlightedNewKeys}
                    nowMs={nowMs}
                    timezone={timezone}
                    onSelect={onSelectMeeting}
                  />
                ))}
                {organized.recentPast.length > INITIAL_PAST_LIMIT && (
                  <button
                    type="button"
                    onClick={() => setShowAllPast((v) => !v)}
                    className="w-full cursor-pointer rounded-lg px-2 py-1 text-left text-[11px] font-medium text-accent hover:bg-tint transition"
                  >
                    {showAllPast
                      ? "Свернуть список"
                      : `Показать ещё (${organized.recentPast.length - INITIAL_PAST_LIMIT})`}
                  </button>
                )}
              </CollapsibleMeetingsSection>
            )}
          </>
        )}
      </div>
    </>
  );
}
