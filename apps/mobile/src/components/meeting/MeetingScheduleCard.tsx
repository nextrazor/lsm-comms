import Ionicons from "@expo/vector-icons/Ionicons";
import {
  computeDurationFromStartEnd,
  computeEndTimeFromDuration,
  formatDurationRu,
  formatZonedDateStr,
  formatZonedTimeStr,
  parseDateInTimezone,
} from "@lsm/shared/client";
import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import { toLocalDateNoon, toLocalTimeSafe } from "../../screens/meetingScheduleUi";
import { RADII, SPACING, TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles, DateTimeField, SegmentedTabs } from "../../ui";

const pad2 = (n: number) => String(n).padStart(2, "0");

const extractLocalDateStr = (d: Date) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

const extractLocalTimeStr = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

interface MeetingScheduleCardProps {
  scheduleMode: "scheduled" | "now";
  dateValue: Date;
  durationMinutes: number;
  timezone: string;
  participantCount?: number;
  recurrenceSummary?: string;
  onChangeScheduleMode: (mode: "scheduled" | "now") => void;
  onChangeDate: (dateValue: Date) => void;
  onChangeDurationMinutes: (minutes: number) => void;
  onOpenTimezoneSheet: () => void;
  onOpenDurationSheet: () => void;
  onPressRecurrence?: () => void;
}

export function MeetingScheduleCard({
  scheduleMode,
  dateValue,
  durationMinutes,
  timezone,
  participantCount = 0,
  recurrenceSummary,
  onChangeScheduleMode,
  onChangeDate,
  onChangeDurationMinutes,
  onOpenTimezoneSheet,
  onOpenDurationSheet,
  onPressRecurrence,
}: MeetingScheduleCardProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const startDateStr = useMemo(
    () => formatZonedDateStr(dateValue, timezone),
    [dateValue, timezone],
  );
  const startTimeStr = useMemo(
    () => formatZonedTimeStr(dateValue, timezone),
    [dateValue, timezone],
  );
  const startPickerDate = useMemo(() => toLocalDateNoon(startDateStr), [startDateStr]);
  const startTimePickerDate = useMemo(() => toLocalTimeSafe(startTimeStr), [startTimeStr]);
  const endInfo = useMemo(
    () =>
      computeEndTimeFromDuration(startTimeStr, durationMinutes, {
        dateStr: startDateStr,
        timeZone: timezone,
      }),
    [durationMinutes, startDateStr, startTimeStr, timezone],
  );
  const endPickerDate = useMemo(() => toLocalTimeSafe(endInfo.endTimeStr), [endInfo.endTimeStr]);

  return (
    <View style={s.cardBlock}>
      <View style={s.rowBetween}>
        <Text style={s.secTitle}>Дата и время</Text>
        <SegmentedTabs
          value={scheduleMode}
          onChange={onChangeScheduleMode}
          options={[
            { id: "scheduled", label: "Запланировать" },
            { id: "now", label: "Сейчас" },
          ]}
        />
      </View>
      {scheduleMode === "scheduled" ? (
        <>
          <View style={s.rowBetween}>
            <Text style={s.subLabel}>Часовой пояс</Text>
            <View style={s.pillsRow}>
              {recurrenceSummary ? (
                <Pressable onPress={onPressRecurrence} style={s.tzPill}>
                  <Ionicons name="repeat-outline" size={13} color={colors.accent} />
                  <Text style={s.tzText} numberOfLines={1}>
                    {recurrenceSummary}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable onPress={onOpenTimezoneSheet} style={s.tzPill}>
                <Ionicons name="globe-outline" size={13} color={colors.accent} />
                <Text style={s.tzText}>{timezone}</Text>
              </Pressable>
            </View>
          </View>
          <View style={s.dateRow}>
            <DateTimeField
              label="Дата"
              value={startPickerDate}
              onChange={(picked) => {
                const zoned = parseDateInTimezone(
                  extractLocalDateStr(picked),
                  startTimeStr,
                  timezone,
                );
                onChangeDate(zoned ?? picked);
              }}
              mode="date"
            />
          </View>
          <View style={s.twoCols}>
            <View style={s.flex1}>
              <DateTimeField
                label="Начало"
                value={startTimePickerDate}
                onChange={(picked) => {
                  const zoned = parseDateInTimezone(
                    startDateStr,
                    extractLocalTimeStr(picked),
                    timezone,
                  );
                  onChangeDate(zoned ?? picked);
                }}
                mode="time"
              />
            </View>
            <View style={s.flex1}>
              <DateTimeField
                label={endInfo.dayOffset > 0 ? `Конец (+${endInfo.dayOffset} д.)` : "Конец"}
                value={endPickerDate}
                onChange={(picked) => {
                  onChangeDurationMinutes(
                    computeDurationFromStartEnd(startTimeStr, extractLocalTimeStr(picked), {
                      dateStr: startDateStr,
                      timeZone: timezone,
                    }),
                  );
                }}
                mode="time"
              />
            </View>
          </View>
          <Text style={s.subLabel}>Длительность</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Длительность: ${formatDurationRu(durationMinutes)}. Выбрать из списка`}
            onPress={onOpenDurationSheet}
            style={s.durationSelectBtn}
          >
            <Text style={[s.durationSelectText, TABULAR_NUMS]}>
              {formatDurationRu(durationMinutes)}
            </Text>
            <Ionicons name="chevron-down" size={16} color={colors.textSecondary} />
          </Pressable>
        </>
      ) : (
        <Text style={s.instantHint}>
          Мгновенная встреча откроется сразу после создания
          {participantCount > 0 ? " — выбранные участники получат входящий вызов." : "."}
        </Text>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  cardBlock: {
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  secTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  subLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  dateRow: { width: "100%" },
  twoCols: { flexDirection: "row", gap: 8 },
  flex1: { flex: 1, minWidth: 0 },
  pillsRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, flexShrink: 1 },
  tzPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.accentSoft,
  },
  tzText: { color: colors.primaryText, fontSize: 11, fontWeight: "700" },
  durationSelectBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    height: 42,
    paddingHorizontal: 12,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  durationSelectText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "600",
  },
  instantHint: { color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
}));
