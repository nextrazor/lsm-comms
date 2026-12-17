import { formatRecurrenceSummary, type MeetingSummary } from "@lsm/shared/client";
import { CalendarClock, Lock, Repeat, Search, Sparkles, Video } from "lucide-react";
import { isNewMeetingHighlighted } from "../calendar/calendarHelpers";
import { EmptyState } from "../EmptyState";

export function MeetingsSidebarList({
  meetings,
  selectedMeetingId,
  highlightedNewKeys,
  normSearch,
  startingInstantMeeting,
  onStartInstantMeeting,
  onOpenScheduleModal,
  onOpenAiModal,
  onClearSearch,
  onSelectMeeting,
}: {
  meetings: MeetingSummary[];
  selectedMeetingId: string | null;
  highlightedNewKeys?: ReadonlySet<string>;
  normSearch: string;
  startingInstantMeeting: boolean;
  onStartInstantMeeting: () => void;
  onOpenScheduleModal: () => void;
  onOpenAiModal: () => void;
  onClearSearch: () => void;
  onSelectMeeting: (m: MeetingSummary) => void;
}) {
  return (
    <>
      <div className="space-y-1.5 border-b border-white/[0.07] px-3 pb-3">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="instant-meeting-btn"
            disabled={startingInstantMeeting}
            onClick={onStartInstantMeeting}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-[var(--lsm-accent)] px-2.5 text-xs font-medium text-white hover:bg-[var(--lsm-accent-hover)] disabled:opacity-50 transition cursor-pointer"
          >
            <Video className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{startingInstantMeeting ? "Запуск..." : "Начать"}</span>
          </button>
          <button
            type="button"
            data-testid="open-schedule-meeting-modal-btn"
            onClick={onOpenScheduleModal}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-white/[0.09] bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-slate-200 hover:bg-[var(--lsm-surface-hover)] transition cursor-pointer"
          >
            <CalendarClock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="truncate">Запланировать</span>
          </button>
        </div>
        <button
          type="button"
          data-testid="meetings-ai-create-btn"
          onClick={onOpenAiModal}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-[var(--lsm-text)] hover:bg-[var(--lsm-surface-hover)] transition cursor-pointer"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--lsm-accent)]" />
          <span className="truncate">Создать встречу с ИИ</span>
        </button>
      </div>
      <div className="lsm-scroll flex-1 overflow-y-auto p-2 space-y-2">
        {meetings.length === 0 && (
          <EmptyState
            compact
            tone="sky"
            icon={normSearch ? <Search className="h-5 w-5" /> : <Video className="h-5 w-5" />}
            title={normSearch ? "Встречи не найдены" : "Нет встреч ВКС"}
            description={
              normSearch
                ? "Попробуйте изменить строку поиска."
                : "Создайте первую встречу, чтобы проверить видео, запись, гостевую ссылку и Плюшкина."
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
        )}
        {meetings.map((m) => {
          const isHl = isNewMeetingHighlighted("lsm", m.id, m.isNew, highlightedNewKeys);
          return (
            <button
              key={m.id}
              type="button"
              data-new-meeting={isHl ? "true" : undefined}
              onClick={() => onSelectMeeting(m)}
              className={`w-full text-left cursor-pointer rounded-lg border px-3 py-2.5 transition ${isHl ? "ring-1 ring-amber-400/80 bg-amber-500/10" : ""} ${selectedMeetingId === m.id ? "border-white/[0.09] bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "border-transparent hover:bg-white/[0.04]"}`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate font-medium text-[13px] text-[var(--lsm-text)]">
                  {m.title}
                </span>
                {isHl && (
                  <span className="shrink-0 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                    Новая
                  </span>
                )}
                {!m.allowExternalGuests && (
                  <span
                    title="Только для сотрудников"
                    className="shrink-0 inline-flex items-center gap-0.5 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-slate-400"
                  >
                    <Lock className="h-2.5 w-2.5" />
                    Внутр.
                  </span>
                )}
                {m.lobbyEnabled && m.allowExternalGuests && (
                  <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                    Лобби
                  </span>
                )}
                {m.recurrence && m.recurrence.frequency !== "none" && (
                  <span
                    title={formatRecurrenceSummary(m.recurrence, m.scheduledAt)}
                    className="shrink-0 inline-flex items-center rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-slate-400"
                  >
                    <Repeat className="h-2.5 w-2.5" />
                  </span>
                )}
              </div>
              <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
                {m.scheduledAt
                  ? `${new Date(m.scheduledAt).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · ${m.durationMinutes} мин${m.participants.length > 0 ? ` · ${m.participants.length} уч.` : ""}`
                  : `${m.inviteSlug} · ${new Date(m.createdAt).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`}
              </div>
            </button>
          );
        })}
      </div>
    </>
  );
}
