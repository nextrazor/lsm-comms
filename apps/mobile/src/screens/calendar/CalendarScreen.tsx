import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type CalendarEventDTO,
  type CalendarViewMode,
  formatZonedDateStr,
  getLocalTimezone,
  type MeetingModalDraft,
  type MeetingSummary,
  MONTH_NAMES,
  type PublicUser,
  parseDateInTimezone,
  startOfIsoWeek,
} from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import { useCalendarDomain } from "../../hooks/useCalendarDomain";
import { useMobileUnseenMeetingsHighlight } from "../../hooks/useUnseenMeetingsHighlight";
import { useAppTheme } from "../../theme";
import { Btn, CalendarSkeleton, createThemedStyles, ErrorBanner, SegmentedTabs } from "../../ui";
import { CalendarAgendaView } from "./CalendarAgendaView";
import { CalendarEventDetailSheet } from "./CalendarEventDetailSheet";
import { CalendarMonthView } from "./CalendarMonthView";
import { CalendarWeekView } from "./CalendarWeekView";
import { RescheduleMeetingModal } from "./RescheduleMeetingModal";
import { SchedulingAssistantView } from "./SchedulingAssistantView";

export interface CalendarScreenProps {
  serverUrl: string;
  token: string;
  currentUserId: string;
  users: PublicUser[];
  availableTags?: string[];
  exchangeConnected?: boolean;
  refreshSignal?: number;
  onJoinMeeting: (meeting: MeetingSummary) => void;
  onCreateMeeting: (initialDate?: Date, draft?: MeetingModalDraft) => void;
  onEditMeeting?: (meeting: MeetingSummary) => void;
  onRefreshMeetings?: () => Promise<void>;
  onOpenExchangeSettings?: () => void;
  onOpenAiAssistant?: () => void;
  onOpenChat?: (conversationId: string) => void;
  onOpenRecordings?: (meetingId: string) => void;
  onOpenTranscripts?: (meetingId: string) => void;
  onError?: (msg: string) => void;
  onToast?: (msg: string) => void;
  onUnseenCountChange?: (count: number) => void;
}

const VIEW_MODE_TABS: Array<{ id: CalendarViewMode; label: string }> = [
  { id: "agenda", label: "Список" },
  { id: "week", label: "Неделя" },
  { id: "month", label: "Месяц" },
  { id: "assistant", label: "Помощник" },
];

function formatPeriodTitle(anchor: Date, mode: CalendarViewMode): string {
  if (mode === "assistant") return "Помощник планирования";
  if (mode === "week") {
    const start = startOfIsoWeek(anchor);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    const fmt = (d: Date) => d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
    return `${fmt(start)} – ${fmt(end)}`;
  }
  return `${MONTH_NAMES[anchor.getMonth()] ?? ""} ${anchor.getFullYear()}`;
}

export function CalendarScreen({
  serverUrl,
  token,
  currentUserId,
  users,
  availableTags: availableTagsProp,
  exchangeConnected = false,
  refreshSignal,
  onJoinMeeting,
  onCreateMeeting,
  onEditMeeting,
  onRefreshMeetings,
  onOpenExchangeSettings,
  onOpenAiAssistant,
  onOpenChat,
  onOpenRecordings,
  onOpenTranscripts,
  onError,
  onToast,
  onUnseenCountChange,
}: CalendarScreenProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const domain = useCalendarDomain({
    serverUrl,
    token,
    enabled: Boolean(token),
    onRefreshMeetings,
    onError,
    onToast,
  });

  const unseen = useMobileUnseenMeetingsHighlight({
    serverUrl,
    token,
    enabled: Boolean(token),
    events: domain.events,
    externalEvents: domain.externalEvents,
    onUnseenCountChange,
  });

  const { refresh } = domain;
  useBackHandler(
    () => {
      domain.handleViewModeChange("agenda");
      return true;
    },
    { enabled: domain.viewMode === "assistant", priority: BackPriority.SCREEN_MODE },
  );
  useEffect(() => {
    if (refreshSignal !== undefined && refreshSignal > 0) {
      void refresh();
    }
  }, [refresh, refreshSignal]);

  const [rescheduleTarget, setRescheduleTarget] = useState<CalendarEventDTO | null>(null);

  const localTimezone = getLocalTimezone();
  const [assistantDateStr, setAssistantDateStr] = useState(() =>
    formatZonedDateStr(new Date(), localTimezone),
  );
  const [assistantTimeStr, setAssistantTimeStr] = useState("10:00");
  const [assistantDuration, setAssistantDuration] = useState(60);
  const [assistantTimezone, setAssistantTimezone] = useState(localTimezone);
  const [assistantParticipantIds, setAssistantParticipantIds] = useState<string[]>([]);
  const [assistantExtraEmails, setAssistantExtraEmails] = useState<string[]>([]);

  const availableTags = useMemo(() => {
    if (availableTagsProp) return availableTagsProp;
    const set = new Set<string>();
    for (const u of users) {
      for (const t of u.tags) set.add(t);
    }
    return [...set].sort((a, b) => a.localeCompare(b, "ru"));
  }, [availableTagsProp, users]);

  const stepAnchor = (direction: -1 | 1) => {
    const next = new Date(domain.anchorDate);
    if (domain.viewMode === "week") {
      next.setDate(next.getDate() + direction * 7);
    } else if (domain.viewMode === "agenda") {
      next.setDate(next.getDate() + direction * 14);
    } else {
      next.setMonth(next.getMonth() + direction);
    }
    domain.setAnchorDate(next);
  };

  const handleAssistantCreateMeeting = () => {
    const startAt = parseDateInTimezone(assistantDateStr, assistantTimeStr, assistantTimezone);
    onCreateMeeting(startAt ?? undefined, {
      durationMinutes: assistantDuration,
      timezone: assistantTimezone,
      participantIds: assistantParticipantIds,
      externalAttendeeEmails: assistantExtraEmails,
    });
  };

  const selectEvent = (ev: CalendarEventDTO) => {
    unseen.markSeenNow("lsm", ev.meetingId);
    domain.setSelectedExternalEvent(null);
    domain.setSelectedEvent(ev);
  };
  const selectExternal = (ext: Parameters<typeof domain.setSelectedExternalEvent>[0]) => {
    if (ext && typeof ext === "object" && "ewsItemId" in ext) {
      unseen.markSeenNow("exchange", ext.ewsItemId);
    }
    domain.setSelectedEvent(null);
    domain.setSelectedExternalEvent(ext);
  };

  const showInitialSkeleton =
    domain.loading &&
    domain.viewMode !== "assistant" &&
    domain.events.length === 0 &&
    domain.externalEvents.length === 0;

  return (
    <View style={s.root} testID="calendar-screen">
      <View style={s.header}>
        <View style={s.topRow}>
          <Text style={s.title} numberOfLines={1}>
            {formatPeriodTitle(domain.anchorDate, domain.viewMode)}
          </Text>
          <Pressable
            onPress={() => {
              void domain.refresh();
            }}
            disabled={domain.loading}
            style={s.iconBtn}
            accessibilityLabel="Обновить календарь"
          >
            {domain.loading ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons name="refresh" size={16} color={colors.textMuted} />
            )}
          </Pressable>
        </View>
        <View style={s.topSubRow}>
          <View style={s.topActions}>
            {exchangeConnected ? (
              <Pressable
                onPress={() => {
                  void domain.handleSyncExchangeCalendar();
                }}
                disabled={domain.exchangeSyncing}
                style={[s.iconChip, s.exchangeChip]}
              >
                {domain.exchangeSyncing ? (
                  <ActivityIndicator size="small" color={colors.successText} />
                ) : (
                  <Ionicons name="sync-outline" size={14} color={colors.successText} />
                )}
                <Text style={s.exchangeChipText}>Exchange</Text>
              </Pressable>
            ) : onOpenExchangeSettings ? (
              <Pressable onPress={onOpenExchangeSettings} style={s.iconChip}>
                <Ionicons name="mail-outline" size={14} color={colors.textMuted} />
                <Text style={s.iconChipText}>Подключить</Text>
              </Pressable>
            ) : null}
          </View>
          <View style={s.topActions}>
            {onOpenAiAssistant ? (
              <Btn
                label="ИИ"
                icon="sparkles-outline"
                variant="secondary"
                size="xs"
                onPress={onOpenAiAssistant}
              />
            ) : null}

            <Btn
              label="+ Встреча"
              size="xs"
              onPress={() => onCreateMeeting()}
              testID="calendar-create-meeting-btn"
            />
          </View>
        </View>

        <SegmentedTabs
          value={domain.viewMode}
          onChange={(v) => domain.handleViewModeChange(v as CalendarViewMode)}
          options={VIEW_MODE_TABS}
        />

        {domain.viewMode !== "assistant" ? (
          <View style={s.controlsRow}>
            <View style={s.navGroup}>
              <Pressable
                onPress={() => stepAnchor(-1)}
                style={s.navBtn}
                accessibilityLabel="Предыдущий период"
              >
                <Ionicons name="chevron-back" size={16} color={colors.text} />
              </Pressable>
              <Pressable onPress={() => domain.setAnchorDate(new Date())} style={s.todayBtn}>
                <Text style={s.todayText}>Сегодня</Text>
              </Pressable>
              <Pressable
                onPress={() => stepAnchor(1)}
                style={s.navBtn}
                accessibilityLabel="Следующий период"
              >
                <Ionicons name="chevron-forward" size={16} color={colors.text} />
              </Pressable>
            </View>

            <View style={s.filtersGroup}>
              <Pressable
                onPress={() => domain.setScope((cur) => (cur === "mine" ? "organized" : "mine"))}
                style={[s.filterChip, domain.scope === "organized" && s.filterChipActive]}
              >
                <Text
                  style={[s.filterChipText, domain.scope === "organized" && s.filterChipTextActive]}
                >
                  {domain.scope === "mine" ? "Мои" : "Организатор"}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => domain.setIncludeInstant((v) => !v)}
                style={[s.filterChip, domain.includeInstant && s.filterChipActive]}
              >
                <Text style={[s.filterChipText, domain.includeInstant && s.filterChipTextActive]}>
                  Мгновенные
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      <ErrorBanner
        message={domain.error}
        onDismiss={() => {
          void domain.refresh();
        }}
      />

      {showInitialSkeleton ? (
        <CalendarSkeleton />
      ) : domain.viewMode === "agenda" ? (
        <CalendarAgendaView
          events={domain.events}
          externalEvents={domain.externalEvents}
          selectedOccurrenceId={domain.selectedEvent?.occurrenceId ?? null}
          selectedExternalEventId={domain.selectedExternalEvent?.id ?? null}
          isHighlighted={unseen.isHighlighted}
          copiedMeetingId={domain.copiedMeetingId}
          refreshing={domain.loading}
          onRefresh={() => {
            void domain.refresh();
          }}
          onSelectEvent={selectEvent}
          onSelectExternalEvent={selectExternal}
          onJoinMeeting={onJoinMeeting}
          onCopyLink={(m) => {
            void domain.handleCopyLink(m);
          }}
          onCreateMeeting={() => onCreateMeeting()}
        />
      ) : domain.viewMode === "week" ? (
        <CalendarWeekView
          anchorDate={domain.anchorDate}
          events={domain.events}
          externalEvents={domain.externalEvents}
          selectedOccurrenceId={domain.selectedEvent?.occurrenceId ?? null}
          selectedExternalEventId={domain.selectedExternalEvent?.id ?? null}
          isHighlighted={unseen.isHighlighted}
          onSelectEvent={selectEvent}
          onSelectExternalEvent={selectExternal}
          onCreateMeetingAt={(d) => onCreateMeeting(d)}
        />
      ) : domain.viewMode === "month" ? (
        <CalendarMonthView
          anchorDate={domain.anchorDate}
          events={domain.events}
          externalEvents={domain.externalEvents}
          selectedOccurrenceId={domain.selectedEvent?.occurrenceId ?? null}
          selectedExternalEventId={domain.selectedExternalEvent?.id ?? null}
          isHighlighted={unseen.isHighlighted}
          onSelectEvent={selectEvent}
          onSelectExternalEvent={selectExternal}
          onCreateMeetingAt={(d) => onCreateMeeting(d)}
          onFocusDayAgenda={(day) => {
            domain.setAnchorDate(day);
            domain.handleViewModeChange("agenda");
          }}
        />
      ) : (
        <SchedulingAssistantView
          serverUrl={serverUrl}
          token={token}
          users={users}
          availableTags={availableTags}
          currentUserId={currentUserId}
          dateStr={assistantDateStr}
          timeStr={assistantTimeStr}
          durationMinutes={assistantDuration}
          timezone={assistantTimezone}
          onChangeTimezone={setAssistantTimezone}
          participantIds={assistantParticipantIds}
          extraEmails={assistantExtraEmails}
          onChangeExtraEmails={setAssistantExtraEmails}
          onChangeParticipants={setAssistantParticipantIds}
          onChangeDate={setAssistantDateStr}
          onChangeTime={setAssistantTimeStr}
          onChangeDuration={setAssistantDuration}
          exchangeConnected={exchangeConnected}
          onOpenExchangeSettings={onOpenExchangeSettings}
          onCreateMeetingFromSlot={handleAssistantCreateMeeting}
        />
      )}

      <CalendarEventDetailSheet
        event={domain.selectedEvent}
        externalEvent={domain.selectedExternalEvent}
        serverUrl={serverUrl}
        exchangeConnected={exchangeConnected}
        copiedMeetingId={domain.copiedMeetingId}
        rsvpBusyMeetingId={domain.rsvpBusyMeetingId}
        deletingMeetingId={domain.deletingMeetingId}
        syncingMeetingId={domain.syncingMeetingId}
        onClose={() => {
          domain.setSelectedEvent(null);
          domain.setSelectedExternalEvent(null);
        }}
        onJoinMeeting={onJoinMeeting}
        onCopyLink={(m) => {
          void domain.handleCopyLink(m);
        }}
        onDownloadIcs={(m) => {
          void domain.handleDownloadIcs(m);
        }}
        onSyncToExchange={(m) => {
          void domain.handleSyncMeetingToExchange(m);
        }}
        onUpdateRsvp={(meetingId, status) => {
          void domain.handleUpdateRsvp(meetingId, status);
        }}
        onEditMeeting={onEditMeeting}
        onOpenReschedule={(ev) => {
          domain.setSelectedEvent(null);
          setRescheduleTarget(ev);
        }}
        onCancelOccurrence={domain.handleCancelOccurrence}
        onDeleteMeeting={domain.handleDeleteMeeting}
        onOpenChat={onOpenChat}
        onOpenRecordings={onOpenRecordings}
        onOpenTranscripts={onOpenTranscripts}
      />

      <RescheduleMeetingModal
        visible={Boolean(rescheduleTarget)}
        event={rescheduleTarget}
        serverUrl={serverUrl}
        token={token}
        exchangeConnected={exchangeConnected}
        submitting={Boolean(domain.reschedulingMeetingId)}
        onClose={() => setRescheduleTarget(null)}
        onRescheduleOccurrence={domain.handleRescheduleOccurrence}
        onRescheduleSeries={domain.handleRescheduleSeries}
      />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
    gap: 10,
  },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  topSubRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  title: { flex: 1, color: colors.text, fontSize: 17, fontWeight: "800" },
  topActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
  iconChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
  },
  iconChipText: { color: colors.textMuted, fontSize: 11.5, fontWeight: "700" },
  exchangeChip: {
    borderColor: colors.successBorder,
    backgroundColor: colors.successSurface,
  },
  exchangeChipText: { color: colors.successText, fontSize: 11.5, fontWeight: "700" },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  navGroup: { flexDirection: "row", alignItems: "center", gap: 4 },
  navBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
  todayBtn: {
    paddingHorizontal: 10,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    justifyContent: "center",
  },
  todayText: { color: colors.text, fontSize: 12, fontWeight: "700" },
  filtersGroup: { flexDirection: "row", alignItems: "center", gap: 6 },
  filterChip: {
    paddingHorizontal: 10,
    height: 30,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    justifyContent: "center",
  },
  filterChipActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  filterChipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  filterChipTextActive: { color: colors.accent, fontWeight: "700" },
}));
