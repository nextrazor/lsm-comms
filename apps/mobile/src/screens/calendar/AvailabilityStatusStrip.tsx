import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type AvailabilityBusyType,
  type CalendarAvailabilityResponseDTO,
  formatZonedHM,
  getDayWindowInTimezone,
  getLocalTimezone,
  getZonedDayOffset,
  parseDateInTimezone,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared/client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { TABULAR_NUMS, type ThemePalette, useAppTheme } from "../../theme";
import { Badge, createThemedStyles } from "../../ui";
import { buildAvailabilityQueryKey } from "./availabilityQueryKey";

export const BUSY_META: Record<
  AvailabilityBusyType,
  { label: string; shortLabel: string; striped?: boolean }
> = {
  free: { label: "Свободен", shortLabel: "Свободно" },
  busy: { label: "Занято", shortLabel: "Занято" },
  tentative: { label: "Под вопросом", shortLabel: "Под вопросом" },
  oof: { label: "Нет на месте (OOF)", shortLabel: "Нет на месте" },
  working_elsewhere: { label: "Работает удалённо", shortLabel: "Удалённо" },
  no_data: { label: "Нет данных", shortLabel: "Нет данных", striped: true },
};

export function getBusyTone(
  type: AvailabilityBusyType,
  colors: ThemePalette,
): { bg: string; border: string; text: string; blockBg: string; blockText: string } {
  switch (type) {
    case "free":
      return {
        bg: colors.successSurface,
        border: colors.successBorder,
        text: colors.successText,
        blockBg: colors.successSurface,
        blockText: colors.successText,
      };
    case "busy":
      return {
        bg: colors.dangerSurface,
        border: colors.dangerBorder,
        text: colors.dangerText,
        blockBg: colors.danger,
        blockText: "#ffffff",
      };
    case "tentative":
      return {
        bg: colors.warningSurface,
        border: colors.warningBorder,
        text: colors.warningText,
        blockBg: colors.warningSurface,
        blockText: colors.warningText,
      };
    case "oof":
      return {
        bg: colors.violetSurface,
        border: colors.violetBorder,
        text: colors.violetText,
        blockBg: colors.violet,
        blockText: "#ffffff",
      };
    case "working_elsewhere":
      return {
        bg: colors.cyanSurface,
        border: colors.cyanBorder,
        text: colors.cyanText,
        blockBg: colors.cyanSurface,
        blockText: colors.cyanText,
      };
    default:
      return {
        bg: colors.tint,
        border: colors.borderStrong,
        text: colors.textMuted,
        blockBg: colors.tintStrong,
        blockText: colors.textSecondary,
      };
  }
}

interface AvailabilityQueryInput {
  serverUrl: string;
  token: string;
  dateStr: string;
  timeStr: string;
  durationMinutes: number;
  userIds: string[];
  emails?: string[];
  timezone?: string;
  exchangeConnected?: boolean;
  excludeMeetingId?: string | null;
  excludeOccurrenceStartAt?: string | null;
}

export interface AvailabilityStatusStripProps {
  loading?: boolean;
  error?: string | null;
  data?: CalendarAvailabilityResponseDTO | null;
  timezone?: string;
  exchangeConnected?: boolean;
  query?: AvailabilityQueryInput | null;
  onOpenAssistant?: () => void;
  onApplySlot?: (slot: SuggestedTimeSlotDTO) => void;
  onSummaryChange?: (summary: CalendarAvailabilityResponseDTO["proposedSummary"]) => void;
  initialData?: CalendarAvailabilityResponseDTO | null;
  onDataChange?: (data: CalendarAvailabilityResponseDTO | null) => void;
  showQuickSlots?: boolean;
}

export function AvailabilityStatusStrip({
  loading: controlledLoading,
  error: controlledError,
  data: controlledData,
  timezone: timezoneProp,
  exchangeConnected: exchangeConnectedProp,
  query,
  onOpenAssistant,
  onApplySlot,
  onSummaryChange,
  initialData,
  onDataChange,
  showQuickSlots = true,
}: AvailabilityStatusStripProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const timezone = timezoneProp ?? query?.timezone ?? getLocalTimezone();
  const exchangeConnected = exchangeConnectedProp ?? query?.exchangeConnected ?? false;

  const [fetchedData, setFetchedData] = useState<CalendarAvailabilityResponseDTO | null>(
    initialData ?? null,
  );
  const [fetchedLoading, setFetchedLoading] = useState(false);
  const [fetchedError, setFetchedError] = useState<string | null>(null);
  const onDataChangeRef = useRef(onDataChange);
  onDataChangeRef.current = onDataChange;
  const onSummaryChangeRef = useRef(onSummaryChange);
  onSummaryChangeRef.current = onSummaryChange;
  const queryRef = useRef(query);
  queryRef.current = query;

  const isControlled = controlledData !== undefined;
  const queryKey = useMemo(
    () => (isControlled ? null : buildAvailabilityQueryKey(query, timezone)),
    [isControlled, query, timezone],
  );

  useEffect(() => {
    if (isControlled) return;
    if (!queryKey) {
      setFetchedData(null);
      setFetchedError(null);
      setFetchedLoading(false);
      return;
    }
    const activeQuery = queryRef.current;
    if (!activeQuery) return;
    const dw = getDayWindowInTimezone(activeQuery.dateStr, timezone);
    const dt = parseDateInTimezone(activeQuery.dateStr, activeQuery.timeStr, timezone);
    if (!dw || !dt || !activeQuery.token) {
      setFetchedData(null);
      setFetchedError(null);
      setFetchedLoading(false);
      return;
    }
    let cancelled = false;
    const userIds = Array.from(new Set(activeQuery.userIds.map((id) => id.trim()).filter(Boolean)));
    const emails = Array.from(
      new Set((activeQuery.emails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean)),
    );
    const timer = setTimeout(() => {
      setFetchedLoading(true);
      setFetchedError(null);
      void mobileApi
        .getCalendarAvailability(activeQuery.serverUrl, activeQuery.token, {
          from: dw.from.toISOString(),
          to: dw.to.toISOString(),
          userIds,
          emails,
          includeOrganizer: true,
          durationMinutes: Math.max(
            5,
            Math.min(1440, Math.round(activeQuery.durationMinutes || 60)),
          ),
          slotStepMinutes: 30,
          timezone,
          proposedStartAt: dt.toISOString(),
          excludeMeetingId: activeQuery.excludeMeetingId ?? null,
          excludeOccurrenceStartAt: activeQuery.excludeOccurrenceStartAt ?? null,
          forceRefresh: false,
        })
        .then((res) => {
          if (!cancelled) {
            setFetchedData(res);
            onDataChangeRef.current?.(res);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setFetchedError(err instanceof Error ? err.message : "Ошибка проверки занятости");
          }
        })
        .finally(() => {
          if (!cancelled) setFetchedLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isControlled, queryKey, timezone]);

  const data = isControlled ? controlledData : fetchedData;
  const loading = isControlled ? Boolean(controlledLoading) : fetchedLoading;
  const error = isControlled ? (controlledError ?? null) : fetchedError;
  const summary = data?.proposedSummary ?? null;

  useEffect(() => {
    onSummaryChangeRef.current?.(summary);
  }, [summary]);

  const conflicts = useMemo(
    () =>
      (data?.attendees ?? []).filter(
        (a) =>
          a.selectedSlotStatus === "busy" ||
          a.selectedSlotStatus === "oof" ||
          a.selectedSlotStatus === "tentative",
      ),
    [data],
  );
  const noDataAttendees = useMemo(
    () => (data?.attendees ?? []).filter((a) => a.selectedSlotStatus === "no_data"),
    [data],
  );

  const freeSlots = useMemo(() => {
    const parseHM = (hm: string): number => {
      const m = /^(\d{2}):(\d{2})/.exec(hm);
      return m ? Number(m[1]) * 60 + Number(m[2]) : 540;
    };
    const allFree = (data?.suggestedSlots ?? []).filter((sl) => sl.allFree);
    const inDayWindow = allFree.filter((sl) => {
      const mins = parseHM(formatZonedHM(sl.startAt, timezone));
      return mins >= 8 * 60 && mins < 20 * 60;
    });
    const proposedStartMin = summary?.startAt
      ? parseHM(formatZonedHM(summary.startAt, timezone))
      : null;
    const proposedDurMin =
      summary?.startAt && summary?.endAt
        ? (Date.parse(summary.endAt) - Date.parse(summary.startAt)) / 60_000
        : 0;
    const isExtendedSlot =
      proposedDurMin >= 720 ||
      (proposedStartMin !== null &&
        (proposedStartMin < 8 * 60 ||
          proposedStartMin >= 20 * 60 ||
          proposedStartMin + proposedDurMin > 20 * 60));
    const pool = isExtendedSlot ? allFree : inDayWindow.length > 0 ? inDayWindow : allFree;
    const nonOverlapping: SuggestedTimeSlotDTO[] = [];
    for (const slot of pool) {
      const startMs = Date.parse(slot.startAt);
      const prev = nonOverlapping[nonOverlapping.length - 1];
      if (!prev || startMs >= Date.parse(prev.endAt)) nonOverlapping.push(slot);
    }
    return (nonOverlapping.length >= 2 ? nonOverlapping : pool).slice(0, 3);
  }, [data, summary?.endAt, summary?.startAt, timezone]);

  if (error) {
    return (
      <View testID="availability-strip-error" style={[s.card, s.errCard]}>
        <View style={s.rowBetween}>
          <Text style={s.errText} numberOfLines={2}>
            Не удалось проверить занятость: {error}
          </Text>
          {onOpenAssistant ? (
            <Pressable onPress={onOpenAssistant} hitSlop={6}>
              <Text style={s.assistantLink}>Открыть Помощник →</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }

  if (loading && !data) {
    return (
      <View testID="availability-strip-loading" style={[s.card, s.loadingRow]}>
        <ActivityIndicator size="small" color={colors.accent} />
        <Text style={s.loadingText}>Проверяем занятость участников...</Text>
      </View>
    );
  }

  if (!data || !summary) return null;

  const hasHard = summary.conflictCount > 0;
  const hasTent = !hasHard && summary.tentativeCount > 0;
  const cardTone = hasHard
    ? { bg: colors.dangerSurface, bd: colors.dangerBorder, fg: colors.dangerText }
    : hasTent
      ? { bg: colors.warningSurface, bd: colors.warningBorder, fg: colors.warningText }
      : { bg: colors.successSurface, bd: colors.successBorder, fg: colors.successText };

  const statusText =
    hasHard && summary.tentativeCount > 0
      ? `Свободно ${summary.freeCount} из ${summary.totalCount}: занято ${summary.conflictCount}, под вопросом ${summary.tentativeCount}`
      : hasHard
        ? `Конфликт: занято ${summary.conflictCount} из ${summary.totalCount} участников`
        : hasTent
          ? `Под вопросом у ${summary.tentativeCount} из ${summary.totalCount} участников`
          : summary.freeCount >= summary.totalCount
            ? `Все участники свободны (${summary.freeCount}/${summary.totalCount})`
            : `Конфликтов нет (свободно ${summary.freeCount} из ${summary.totalCount})`;

  return (
    <View
      testID="availability-status-strip"
      style={[s.card, { backgroundColor: cardTone.bg, borderColor: cardTone.bd }]}
    >
      <View style={s.headRow}>
        <View style={s.headLeft}>
          <View style={s.headIconBox}>
            {loading ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons
                name={hasHard ? "warning" : hasTent ? "help-circle" : "checkmark-circle"}
                size={16}
                color={cardTone.fg}
              />
            )}
          </View>
          <Text style={s.summaryText}>{statusText}</Text>
        </View>
        <Badge
          size="xs"
          icon="server-outline"
          tone={data.ewsUsed ? "cyan" : exchangeConnected ? "warning" : "neutral"}
          label={
            data.ewsUsed ? "Exchange Live" : exchangeConnected ? "Exchange: кэш" : "Без Exchange"
          }
        />
      </View>

      {conflicts.length > 0 ? (
        <Text style={s.conflictNames} numberOfLines={2}>
          {conflicts
            .slice(0, 4)
            .map((c) => `${c.displayName} (${BUSY_META[c.selectedSlotStatus].shortLabel})`)
            .join(", ")}
          {conflicts.length > 4 ? ` +${conflicts.length - 4}` : ""}
        </Text>
      ) : null}
      {noDataAttendees.length > 0 ? (
        <Text style={s.noDataText} numberOfLines={2}>
          Нет данных:{" "}
          {noDataAttendees
            .slice(0, 2)
            .map((a) => a.displayName)
            .join(", ")}
          {noDataAttendees.length > 2 ? ` +${noDataAttendees.length - 2}` : ""}
        </Text>
      ) : null}

      {(showQuickSlots && (hasHard || hasTent) && freeSlots.length > 0 && onApplySlot) ||
      onOpenAssistant ? (
        <View style={s.footerRow}>
          {showQuickSlots && (hasHard || hasTent) && freeSlots.length > 0 && onApplySlot ? (
            <View style={s.slotsWrap}>
              <Text style={s.slotsLabel}>Свободно:</Text>
              {freeSlots.map((slot) => (
                <Pressable
                  key={slot.startAt}
                  onPress={() => onApplySlot(slot)}
                  style={({ pressed }) => [s.slotChip, pressed && { opacity: 0.72 }]}
                >
                  <Text style={[s.slotText, TABULAR_NUMS]}>
                    {formatZonedHM(slot.startAt, timezone)}–{formatZonedHM(slot.endAt, timezone)}
                    {(() => {
                      const dayOff = getZonedDayOffset(slot.startAt, slot.endAt, timezone);
                      return dayOff > 0 ? ` (+${dayOff} д.)` : "";
                    })()}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <View />
          )}
          {onOpenAssistant ? (
            <Pressable
              testID="open-scheduling-assistant-btn"
              onPress={onOpenAssistant}
              style={({ pressed }) => [s.assistantBtn, pressed && { opacity: 0.72 }]}
            >
              <Text style={s.assistantLink}>Открыть Помощник →</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 6,
  },
  errCard: {
    borderColor: colors.dangerBorder,
    backgroundColor: colors.dangerSurface,
  },
  errText: { flex: 1, color: colors.dangerText, fontSize: 12 },
  loadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  loadingText: { color: colors.textMuted, fontSize: 12 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  headRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  headLeft: { flex: 1, flexDirection: "row", alignItems: "center", gap: 7 },
  headIconBox: { width: 20, height: 20, alignItems: "center", justifyContent: "center" },
  summaryText: { flex: 1, color: colors.text, fontSize: 12.5, fontWeight: "700" },
  conflictNames: { color: colors.textSecondary, fontSize: 11.5, paddingLeft: 23 },
  noDataText: { color: colors.textMuted, fontSize: 11, paddingLeft: 23 },
  footerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  slotsWrap: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5 },
  slotsLabel: { color: colors.textSecondary, fontSize: 11, fontWeight: "600" },
  slotChip: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.successBorder,
    backgroundColor: colors.surface,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  slotText: { color: colors.successText, fontSize: 11, fontWeight: "700" },
  assistantBtn: { paddingVertical: 2 },
  assistantLink: { color: colors.accent, fontSize: 11.5, fontWeight: "700" },
}));
