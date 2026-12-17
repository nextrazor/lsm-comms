import Ionicons from "@expo/vector-icons/Ionicons";
import {
  buildMonthGrid,
  type CalendarEventDTO,
  type ExchangeExternalEventDTO,
  formatTimeHM,
  groupCalendarEventsByDay,
  toDateKey,
  WEEKDAY_HEADERS,
} from "@lsm/shared/client";
import { useMemo } from "react";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";

export interface CalendarMonthViewProps {
  anchorDate: Date;
  events: CalendarEventDTO[];
  externalEvents: ExchangeExternalEventDTO[];
  selectedOccurrenceId: string | null;
  selectedExternalEventId: string | null;
  isHighlighted?: (source: "lsm" | "exchange", id: string, isNew?: boolean) => boolean;
  onSelectEvent: (ev: CalendarEventDTO) => void;
  onSelectExternalEvent: (ext: ExchangeExternalEventDTO) => void;
  onCreateMeetingAt: (date: Date) => void;
  onFocusDayAgenda: (day: Date) => void;
}

export function CalendarMonthView({
  anchorDate,
  events,
  externalEvents,
  selectedOccurrenceId,
  selectedExternalEventId,
  isHighlighted,
  onSelectEvent,
  onSelectExternalEvent,
  onCreateMeetingAt,
  onFocusDayAgenda,
}: CalendarMonthViewProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { width } = useWindowDimensions();
  const gridWidth = Math.max(width - 16, 560);
  const colWidth = gridWidth / 7;

  const todayKey = toDateKey(new Date());
  const days = useMemo(() => buildMonthGrid(anchorDate), [anchorDate]);
  const entriesByDay = useMemo(
    () => groupCalendarEventsByDay(events, externalEvents),
    [events, externalEvents],
  );

  const rows = useMemo(() => {
    const out: Date[][] = [];
    for (let i = 0; i < days.length; i += 7) {
      out.push(days.slice(i, i + 7));
    }
    return out;
  }, [days]);

  return (
    <ScrollView testID="calendar-month-grid" style={s.outer} contentContainerStyle={s.outerContent}>
      <ScrollView horizontal showsHorizontalScrollIndicator>
        <View style={[s.gridBox, { width: gridWidth }]}>
          <View style={s.weekHeaderRow}>
            {WEEKDAY_HEADERS.map((wd, idx) => (
              <View
                key={wd}
                style={[s.weekHeaderCell, { width: colWidth }, idx > 0 && s.cellLeftBorder]}
              >
                <Text style={s.weekHeaderText}>{wd}</Text>
              </View>
            ))}
          </View>

          {rows.map((week) => {
            const weekKey = toDateKey(week[0] ?? anchorDate);
            return (
              <View key={weekKey} style={s.weekRow}>
                {week.map((day, idx) => {
                  const key = toDateKey(day);
                  const inMonth = day.getMonth() === anchorDate.getMonth();
                  const isToday = key === todayKey;
                  const combined = entriesByDay.get(key) ?? [];

                  const visible = combined.slice(0, 3);
                  const overflow = combined.length - visible.length;
                  const createAtDay = () =>
                    onCreateMeetingAt(
                      new Date(day.getFullYear(), day.getMonth(), day.getDate(), 10, 0, 0),
                    );

                  return (
                    <Pressable
                      key={key}
                      testID={`calendar-day-${key}`}
                      onPress={createAtDay}
                      style={[
                        s.dayCell,
                        { width: colWidth },
                        idx > 0 && s.cellLeftBorder,
                        !inMonth && s.outMonthCell,
                      ]}
                    >
                      <View style={s.dayHeadRow}>
                        <View style={[s.dayNumCircle, isToday && s.todayCircle]}>
                          <Text
                            style={[
                              s.dayNumText,
                              TABULAR_NUMS,
                              isToday && s.todayNumText,
                              !inMonth && !isToday && s.outMonthNumText,
                            ]}
                          >
                            {day.getDate()}
                          </Text>
                        </View>
                        <Ionicons name="add" size={12} color={colors.textDim} />
                      </View>

                      <View style={s.pillsWrap}>
                        {visible.map((item) => {
                          if (item.kind === "outlook") {
                            const ext = item.ext;
                            const selected = selectedExternalEventId === ext.id;
                            const isNewHl = isHighlighted
                              ? isHighlighted("exchange", ext.ewsItemId, ext.isNew)
                              : Boolean(ext.isNew);
                            return (
                              <Pressable
                                key={`ext-${ext.id}:${key}`}
                                onPress={(e) => {
                                  e.stopPropagation();
                                  onSelectExternalEvent(ext);
                                }}
                                style={[
                                  s.pill,
                                  {
                                    backgroundColor: selected
                                      ? colors.cyanFill
                                      : colors.cyanSurface,
                                    borderColor: selected
                                      ? colors.cyanFill
                                      : isNewHl
                                        ? colors.warningBorder
                                        : colors.cyanBorder,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    s.pillText,
                                    { color: selected ? "#ffffff" : colors.cyanText },
                                  ]}
                                  numberOfLines={1}
                                >
                                  {isNewHl ? "★ " : ""}
                                  {item.isContinuation
                                    ? "↳ 00:00"
                                    : formatTimeHM(new Date(ext.startAt))}{" "}
                                  {ext.subject}
                                </Text>
                                {!item.isContinuation && item.spanDayOffset > 0 ? (
                                  <Text
                                    style={[
                                      s.pillBadge,
                                      TABULAR_NUMS,
                                      { color: selected ? "#ffffff" : colors.cyanText },
                                    ]}
                                  >
                                    +{item.spanDayOffset} д.
                                  </Text>
                                ) : null}
                              </Pressable>
                            );
                          }

                          const ev = item.ev;
                          const selected = selectedOccurrenceId === ev.occurrenceId;
                          const isNewHl = isHighlighted
                            ? isHighlighted("lsm", ev.meetingId, ev.meeting.isNew)
                            : Boolean(ev.meeting.isNew);
                          const tone = ev.isModifiedOccurrence
                            ? {
                                bg: colors.warningSurface,
                                bd: colors.warningBorder,
                                fg: colors.warningText,
                              }
                            : ev.meeting.isOrganizer
                              ? {
                                  bg: colors.infoSurface,
                                  bd: colors.infoBorder,
                                  fg: colors.infoText,
                                }
                              : ev.meeting.isParticipant
                                ? {
                                    bg: colors.successSurface,
                                    bd: colors.successBorder,
                                    fg: colors.successText,
                                  }
                                : {
                                    bg: colors.surfaceElevated,
                                    bd: colors.borderStrong,
                                    fg: colors.textSecondary,
                                  };

                          return (
                            <Pressable
                              key={`${ev.occurrenceId}:${key}`}
                              onPress={(e) => {
                                e.stopPropagation();
                                onSelectEvent(ev);
                              }}
                              style={[
                                s.pill,
                                {
                                  backgroundColor: selected ? colors.accentFill : tone.bg,
                                  borderColor: selected
                                    ? colors.accentFill
                                    : isNewHl
                                      ? colors.warningBorder
                                      : tone.bd,
                                },
                              ]}
                            >
                              <Text
                                style={[s.pillText, { color: selected ? "#ffffff" : tone.fg }]}
                                numberOfLines={1}
                              >
                                {isNewHl ? "★ " : ""}
                                {item.isContinuation
                                  ? "↳ 00:00"
                                  : formatTimeHM(new Date(ev.startAt))}{" "}
                                {ev.effectiveTitle}
                              </Text>
                              {!item.isContinuation && item.spanDayOffset > 0 ? (
                                <Text
                                  style={[
                                    s.pillBadge,
                                    TABULAR_NUMS,
                                    { color: selected ? "#ffffff" : tone.fg },
                                  ]}
                                >
                                  +{item.spanDayOffset} д.
                                </Text>
                              ) : null}
                            </Pressable>
                          );
                        })}

                        {overflow > 0 ? (
                          <Pressable
                            hitSlop={4}
                            onPress={(e) => {
                              e.stopPropagation();
                              onFocusDayAgenda(day);
                            }}
                          >
                            <Text style={s.moreText}>+{overflow} ещё</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  outer: { flex: 1, backgroundColor: colors.bg },
  outerContent: { padding: 8, paddingBottom: 24 },
  gridBox: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  weekHeaderRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  weekHeaderCell: { paddingVertical: 8, alignItems: "center" },
  weekHeaderText: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  cellLeftBorder: { borderLeftWidth: 1, borderLeftColor: colors.rowSeparator },
  weekRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: colors.rowSeparator,
  },
  dayCell: {
    minHeight: 98,
    padding: 4,
    gap: 4,
  },
  outMonthCell: { backgroundColor: colors.surfaceSubtle },
  dayHeadRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  dayNumCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  todayCircle: { backgroundColor: colors.accent },
  dayNumText: { color: colors.text, fontSize: 11.5, fontWeight: "600" },
  todayNumText: { color: "#ffffff", fontWeight: "700" },
  outMonthNumText: { color: colors.textDim },
  pillsWrap: { gap: 3 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    borderRadius: 5,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  pillText: { flexShrink: 1, fontSize: 10, fontWeight: "600" },
  pillBadge: { flexShrink: 0, fontSize: 9, fontWeight: "700", opacity: 0.85 },
  moreText: { color: colors.accent, fontSize: 10, fontWeight: "700", paddingHorizontal: 2 },
}));
