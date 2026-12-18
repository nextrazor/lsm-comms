import { getLocalTimezone, type MeetingSummary, organizeMeetingsList } from "@lsm/shared/client";
import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Repeat,
  Search,
  Sparkles,
  Video,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EmptyState } from "../EmptyState";
import { MeetingListRow, MeetingRecurringPoolRow } from "./MeetingListRow";

const RECURRING_POOL_STORAGE_KEY = "lsm.meetings.recurringPoolOpen";
const INITIAL_UPCOMING_LIMIT = 4;
const INITIAL_PAST_LIMIT = 10;

function readSavedRecurringOpen(): boolean | null {
  try {
    const val = localStorage.getItem(RECURRING_POOL_STORAGE_KEY);
    if (val === "1") return true;
    if (val === "0") return false;
    return null;
  } catch {
    return null;
  }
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
  const [savedRecurringPref, setSavedRecurringPref] = useState<boolean | null>(
    readSavedRecurringOpen,
  );
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);
  const [showAllPast, setShowAllPast] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const timezone = useMemo(() => getLocalTimezone(), []);
  const organized = useMemo(
    () => organizeMeetingsList(meetings, { nowMs, timezone, searchQuery: normSearch }),
    [meetings, nowMs, timezone, normSearch],
  );

  // Default expanded on first visit when there are 1..3 recurring series so edit affordance is discoverable
  const [searchToggleOverride, setSearchToggleOverride] = useState<{
    query: string;
    open: boolean;
  } | null>(null);

  const recurringOpen = savedRecurringPref ?? false;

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

  const effectiveRecurringOpen = normSearch
    ? searchToggleOverride?.query === normSearch
      ? searchToggleOverride.open
      : hasUniqueRecurringSearchMatch
    : recurringOpen;

  const toggleRecurring = () => {
    if (normSearch) {
      setSearchToggleOverride({ query: normSearch, open: !effectiveRecurringOpen });
      return;
    }
    const next = !recurringOpen;
    setSavedRecurringPref(next);
    try {
      localStorage.setItem(RECURRING_POOL_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // ignore storage quota errors
    }
  };

  const todayHeaderDate = useMemo(
    () =>
      new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" })
        .format(new Date(nowMs))
        .replace(/\.$/, ""),
    [nowMs],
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

      <div className="lsm-scroll flex-1 overflow-y-auto px-2 py-2.5 space-y-4">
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
              <section data-testid="meetings-section-upcoming" className="space-y-1">
                <div className="flex items-center justify-between px-2 py-0.5">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-muted">
                    Предстоящие
                  </span>
                  <span className="rounded-full bg-tint px-1.5 py-0.25 text-[10px] font-semibold text-fg-secondary tabular-nums">
                    {organized.upcoming.length}
                  </span>
                </div>
                <div className="space-y-1">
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
                </div>
                {organized.upcoming.length > INITIAL_UPCOMING_LIMIT && (
                  <button
                    type="button"
                    onClick={() => setShowAllUpcoming((v) => !v)}
                    className="w-full cursor-pointer rounded-lg px-2 py-1 text-left text-[11px] font-medium text-accent hover:bg-tint transition"
                  >
                    {showAllUpcoming
                      ? "Свернуть предстоящие"
                      : `Показать ещё (${organized.upcoming.length - INITIAL_UPCOMING_LIMIT})`}
                  </button>
                )}
              </section>
            )}

            {organized.recurringPool.length > 0 && (
              <section
                data-testid="meetings-recurring-pool"
                className="rounded-xl border border-line bg-surface-subtle/60 p-1"
              >
                <button
                  type="button"
                  data-testid="meetings-recurring-pool-toggle"
                  aria-expanded={effectiveRecurringOpen}
                  title="Развернуть повторяющиеся встречи для быстрого редактирования"
                  onClick={toggleRecurring}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-tint transition"
                >
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-secondary">
                    <Repeat className="h-3.5 w-3.5 text-accent" />
                    Повторяющиеся
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="rounded-full bg-tint-strong px-1.5 py-0.25 text-[10px] font-semibold text-fg-secondary tabular-nums">
                      {organized.recurringPool.length}
                    </span>
                    {effectiveRecurringOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 text-fg-muted" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-fg-muted" />
                    )}
                  </span>
                </button>
                {effectiveRecurringOpen && (
                  <div className="mt-1 space-y-0.5">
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
                )}
              </section>
            )}

            {organized.recentPast.length > 0 && (
              <section data-testid="meetings-section-past" className="space-y-1">
                <div className="flex items-center justify-between px-2 py-0.5">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-muted">
                    Последние прошедшие
                  </span>
                  <span className="rounded-full bg-tint px-1.5 py-0.25 text-[10px] font-semibold text-fg-secondary tabular-nums">
                    {organized.recentPast.length}
                  </span>
                </div>
                <div className="space-y-1">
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
                </div>
                {organized.recentPast.length > INITIAL_PAST_LIMIT && (
                  <button
                    type="button"
                    onClick={() => setShowAllPast((v) => !v)}
                    className="w-full cursor-pointer rounded-lg px-2 py-1 text-left text-[11px] font-medium text-accent hover:bg-tint transition"
                  >
                    {showAllPast
                      ? "Свернуть прошедшие"
                      : `Показать ещё (${organized.recentPast.length - INITIAL_PAST_LIMIT})`}
                  </button>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </>
  );
}
