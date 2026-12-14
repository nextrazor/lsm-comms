import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type CalendarAvailabilityResponseDTO,
  DURATION_PRESETS,
  formatZonedDateStr,
  formatZonedHM,
  getDayWindowInTimezone,
  getLocalTimezone,
  type PublicUser,
  parseDateInTimezone,
  type SuggestedTimeSlotDTO,
  shiftDateStr,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, DateTimeField, ErrorBanner } from "../../ui";
import {
  computeSummarySlots,
  isSlotInWorkingWindow,
  SA_SLOT_STEP,
  SA_SLOT_WIDTH,
  SchedulingAssistantGrid,
  saMinutesToHM,
  saParseDateOnly,
  saParseTimeOnly,
  saParseTimeToMinutes,
} from "./SchedulingAssistantGrid";
import {
  SchedulingAddAttendeesCard,
  SchedulingSuggestedSlotsCard,
} from "./SchedulingAssistantSections";

const EMPTY_EMAILS: string[] = [];

export interface SchedulingAssistantViewProps {
  serverUrl: string;
  token: string;
  users: PublicUser[];
  availableTags: string[];
  currentUserId: string;
  dateStr: string;
  timeStr: string;
  durationMinutes: number;
  timezone?: string;
  participantIds: string[];
  extraEmails?: string[];
  onChangeExtraEmails?: (emails: string[]) => void;
  onChangeParticipants: (nextIds: string[]) => void;
  onChangeDate: (nextDateStr: string) => void;
  onChangeTime: (nextTimeStr: string) => void;
  onChangeDuration: (nextDurationMinutes: number) => void;
  excludeMeetingId?: string | null;
  excludeOccurrenceStartAt?: string | null;
  exchangeConnected?: boolean;
  onOpenExchangeSettings?: () => void;
  onCreateMeetingFromSlot?: () => void;
  mode?: "embedded" | "standalone";
}

export function SchedulingAssistantView({
  serverUrl,
  token,
  users,
  availableTags,
  currentUserId,
  dateStr,
  timeStr,
  durationMinutes,
  timezone: timezoneProp,
  participantIds,
  extraEmails = EMPTY_EMAILS,
  onChangeExtraEmails,
  onChangeParticipants,
  onChangeDate,
  onChangeTime,
  onChangeDuration,
  excludeMeetingId = null,
  excludeOccurrenceStartAt = null,
  exchangeConnected = false,
  onOpenExchangeSettings,
  onCreateMeetingFromSlot,
  mode = "standalone",
}: SchedulingAssistantViewProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const timezone = timezoneProp ?? getLocalTimezone();

  const [showFullDay, setShowFullDay] = useState(false);
  const [showAllSlots, setShowAllSlots] = useState(false);
  const [data, setData] = useState<CalendarAvailabilityResponseDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const handledTickRef = useRef(0);

  const dayWindow = useMemo(() => getDayWindowInTimezone(dateStr, timezone), [dateStr, timezone]);
  const proposedDate = useMemo(
    () => parseDateInTimezone(dateStr, timeStr, timezone),
    [dateStr, timeStr, timezone],
  );
  const idsKey = JSON.stringify(participantIds);
  const emailsKey = JSON.stringify(extraEmails);

  useEffect(() => {
    if (!dayWindow || !token) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const forceRefresh = refreshTick > handledTickRef.current;
      handledTickRef.current = refreshTick;
      setLoading(true);
      setError(null);
      const userIds = JSON.parse(idsKey) as string[];
      const emails = JSON.parse(emailsKey) as string[];
      void mobileApi
        .getCalendarAvailability(serverUrl, token, {
          from: dayWindow.from.toISOString(),
          to: dayWindow.to.toISOString(),
          userIds,
          emails,
          includeOrganizer: true,
          durationMinutes: Math.max(5, Math.min(1440, durationMinutes || 60)),
          slotStepMinutes: SA_SLOT_STEP,
          timezone,
          proposedStartAt: proposedDate ? proposedDate.toISOString() : null,
          excludeMeetingId,
          excludeOccurrenceStartAt,
          forceRefresh,
        })
        .then((res) => {
          if (!cancelled) setData(res);
        })
        .catch((err) => {
          if (!cancelled)
            setError(err instanceof Error ? err.message : "Ошибка загрузки занятости");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    dayWindow,
    durationMinutes,
    emailsKey,
    excludeMeetingId,
    excludeOccurrenceStartAt,
    idsKey,
    proposedDate,
    refreshTick,
    serverUrl,
    timezone,
    token,
  ]);

  const selStart = useMemo(() => saParseTimeToMinutes(timeStr), [timeStr]);
  const selDur = Math.max(5, Math.min(1440, durationMinutes || 60));
  const selEnd = selStart + selDur;
  const effectiveFullDay = showFullDay || selStart < 8 * 60 || selEnd > 20 * 60;
  const startHour = effectiveFullDay ? 0 : 8;
  const endHour = effectiveFullDay ? 24 : 20;
  const startMin = startHour * 60;
  const endMin = endHour * 60;
  const totalViewMin = endMin - startMin;
  const slotCount = totalViewMin / SA_SLOT_STEP;
  const timelineWidth = slotCount * SA_SLOT_WIDTH;

  const hours = useMemo(
    () => Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    [endHour, startHour],
  );
  const slotMinutes = useMemo(
    () => Array.from({ length: slotCount }, (_, i) => startMin + i * SA_SLOT_STEP),
    [slotCount, startMin],
  );

  const selectionOverlay = useMemo(() => {
    const cs = Math.max(startMin, selStart);
    const ce = Math.min(endMin, selEnd);
    return ce <= cs
      ? null
      : {
          left: ((cs - startMin) / totalViewMin) * timelineWidth,
          width: Math.max(4, ((ce - cs) / totalViewMin) * timelineWidth),
        };
  }, [endMin, selEnd, selStart, startMin, timelineWidth, totalViewMin]);

  const attendees = data?.attendees ?? [];
  const summary = data?.proposedSummary ?? null;

  const suggestedSlots = useMemo(() => {
    const raw = data?.suggestedSlots ?? [];
    if (showFullDay) return raw;
    const inWin = raw.filter((sl) => isSlotInWorkingWindow(sl.startAt, timezone));
    return inWin.length > 0 ? inWin : raw;
  }, [data?.suggestedSlots, showFullDay, timezone]);

  const summarySlots = useMemo(
    () => computeSummarySlots(attendees, dayWindow, slotMinutes),
    [attendees, dayWindow, slotMinutes],
  );

  const applySlot = useCallback(
    (slot: SuggestedTimeSlotDTO) => {
      const d = new Date(slot.startAt);
      if (Number.isFinite(d.getTime())) {
        onChangeDate(formatZonedDateStr(d, timezone));
        onChangeTime(formatZonedHM(slot.startAt, timezone));
      }
    },
    [onChangeDate, onChangeTime, timezone],
  );

  const findNextFree = () => {
    const found =
      suggestedSlots.find((sl) => sl.allFree && sl.withinWorkingHours) ??
      suggestedSlots.find((sl) => sl.allFree);
    if (found) applySlot(found);
    else onChangeDate(shiftDateStr(dateStr, 1));
  };

  const todayStr = useMemo(() => formatZonedDateStr(new Date(), timezone), [timezone]);

  const content = (
    <View style={s.gap10}>
      <View style={s.controlsCard}>
        <View style={s.topDateRow}>
          <Pressable
            onPress={() => onChangeDate(shiftDateStr(dateStr, -1))}
            style={s.navIconBtn}
            accessibilityLabel="Предыдущий день"
          >
            <Ionicons name="chevron-back" size={16} color={colors.text} />
          </Pressable>
          <View style={s.flex1}>
            <DateTimeField
              mode="date"
              value={saParseDateOnly(dateStr)}
              onChange={(d) => onChangeDate(formatZonedDateStr(d, timezone))}
              testID="sa-date-input"
            />
          </View>
          <Btn label="Сегодня" variant="outline" size="xs" onPress={() => onChangeDate(todayStr)} />
          <Pressable
            onPress={() => onChangeDate(shiftDateStr(dateStr, 1))}
            style={s.navIconBtn}
            accessibilityLabel="Следующий день"
          >
            <Ionicons name="chevron-forward" size={16} color={colors.text} />
          </Pressable>
        </View>

        <View style={s.timeRow}>
          <View style={s.flex1}>
            <DateTimeField
              mode="time"
              value={saParseTimeOnly(dateStr, timeStr)}
              onChange={(d) => onChangeTime(formatZonedHM(d.toISOString(), timezone))}
              minuteInterval={15}
              testID="sa-time-input"
            />
          </View>
          <Text style={[s.endTimeLabel, TABULAR_NUMS]}>– {saMinutesToHM(selEnd)}</Text>
          <Btn
            label={effectiveFullDay ? "00–24" : "08–20"}
            icon="time-outline"
            variant={effectiveFullDay ? "primary" : "outline"}
            size="xs"
            onPress={() => setShowFullDay((v) => !v)}
          />
          <Pressable
            disabled={loading}
            onPress={() => setRefreshTick((t) => t + 1)}
            style={s.navIconBtn}
            accessibilityLabel="Обновить занятость"
          >
            {loading ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons name="refresh" size={16} color={colors.text} />
            )}
          </Pressable>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.durRow}
        >
          {DURATION_PRESETS.map((d) => {
            const active = selDur === d.minutes;
            return (
              <Pressable
                key={d.minutes}
                onPress={() => onChangeDuration(d.minutes)}
                style={[s.durChip, active && s.durChipActive]}
              >
                <Text style={[s.durChipText, active && s.durChipTextActive]}>{d.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={s.metaRow}>
          <Badge size="xs" tone="accent" label="LSM.Comms" />
          <Pressable
            disabled={!onOpenExchangeSettings || data?.ewsUsed || exchangeConnected}
            onPress={onOpenExchangeSettings}
          >
            <Badge
              size="xs"
              icon="server-outline"
              tone={data?.ewsUsed ? "success" : exchangeConnected ? "warning" : "neutral"}
              label={
                data?.ewsUsed
                  ? "Exchange (Live)"
                  : exchangeConnected
                    ? "Exchange: кэш"
                    : onOpenExchangeSettings
                      ? "Подключить Exchange"
                      : "Exchange не подключён"
              }
            />
          </Pressable>
          {dayWindow && dayWindow.isoWeekday >= 6 ? (
            <Badge size="xs" tone="warning" label="Выходной" />
          ) : null}
          <Badge size="xs" tone="neutral" label={timezone} />
        </View>
      </View>

      {data?.ewsWarning ? (
        <ErrorBanner
          tone="warn"
          message={`Exchange EWS недоступен (${data.ewsWarning}). Показаны данные LSM и кэша.`}
        />
      ) : null}
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <SchedulingAssistantGrid
        serverUrl={serverUrl}
        attendees={attendees}
        summary={summary}
        summarySlots={summarySlots}
        hours={hours}
        slotMinutes={slotMinutes}
        startMin={startMin}
        endMin={endMin}
        totalViewMin={totalViewMin}
        timelineWidth={timelineWidth}
        selStart={selStart}
        selEnd={selEnd}
        selectionOverlay={selectionOverlay}
        dayWindow={dayWindow}
        participantIds={participantIds}
        extraEmails={extraEmails}
        onChangeTime={onChangeTime}
        onChangeParticipants={onChangeParticipants}
        onChangeExtraEmails={onChangeExtraEmails}
      />

      <SchedulingAddAttendeesCard
        serverUrl={serverUrl}
        token={token}
        users={users}
        availableTags={availableTags}
        currentUserId={currentUserId}
        participantIds={participantIds}
        extraEmails={extraEmails}
        onChangeParticipants={onChangeParticipants}
        onChangeExtraEmails={onChangeExtraEmails}
      />

      <SchedulingSuggestedSlotsCard
        suggestedSlots={suggestedSlots}
        loading={loading}
        timezone={timezone}
        timeStr={timeStr}
        showAllSlots={showAllSlots}
        onToggleShowAll={() => setShowAllSlots((v) => !v)}
        onApplySlot={applySlot}
        onFindNextFree={findNextFree}
        onCreateMeetingFromSlot={onCreateMeetingFromSlot}
      />
    </View>
  );

  if (mode === "embedded") return content;

  return (
    <ScrollView
      style={s.scrollRoot}
      contentContainerStyle={s.scrollContent}
      keyboardShouldPersistTaps="handled"
    >
      {content}
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  scrollRoot: { flex: 1, backgroundColor: colors.bg },
  scrollContent: { padding: 12, paddingBottom: 28 },
  flex1: { flex: 1, minWidth: 0 },
  gap10: { gap: 10 },
  controlsCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 12,
    gap: 10,
  },
  topDateRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  timeRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  endTimeLabel: { color: colors.textSecondary, fontSize: 13, fontWeight: "600" },
  navIconBtn: {
    width: 34,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
  },
  durRow: { flexDirection: "row", gap: 6 },
  durChip: {
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  durChipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  durChipText: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  durChipTextActive: { color: "#ffffff" },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
}));
