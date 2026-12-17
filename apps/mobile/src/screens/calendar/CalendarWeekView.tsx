import {
  type CalendarEventDTO,
  type ExchangeExternalEventDTO,
  formatTimeHM,
  startOfIsoWeek,
  toDateKey,
  WEEKDAY_HEADERS,
} from "@lsm/shared/client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";

const HOURS_OF_DAY = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
] as const;
const TIME_COL_W = 50;
const HOUR_HEIGHT = 56;

export interface CalendarWeekViewProps {
  anchorDate: Date;
  events: CalendarEventDTO[];
  externalEvents: ExchangeExternalEventDTO[];
  selectedOccurrenceId: string | null;
  selectedExternalEventId: string | null;
  onSelectEvent: (ev: CalendarEventDTO) => void;
  onSelectExternalEvent: (ext: ExchangeExternalEventDTO) => void;
  onCreateMeetingAt: (date: Date) => void;
}

type WeekBlock =
  | { kind: "lsm"; id: string; startMin: number; dur: number; ev: CalendarEventDTO }
  | { kind: "outlook"; id: string; startMin: number; dur: number; ext: ExchangeExternalEventDTO };

export function CalendarWeekView({
  anchorDate,
  events,
  externalEvents,
  selectedOccurrenceId,
  selectedExternalEventId,
  onSelectEvent,
  onSelectExternalEvent,
  onCreateMeetingAt,
}: CalendarWeekViewProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { width } = useWindowDimensions();
  const vScrollRef = useRef<ScrollView | null>(null);
  const [nowMin, setNowMin] = useState(() => {
    const n = new Date();
    return n.getHours() * 60 + n.getMinutes();
  });

  useEffect(() => {
    const id = setInterval(() => {
      const n = new Date();
      setNowMin(n.getHours() * 60 + n.getMinutes());
    }, 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      vScrollRef.current?.scrollTo({ y: 8 * HOUR_HEIGHT - 16, animated: false });
    }, 50);
    return () => clearTimeout(timer);
  }, []);

  const totalWidth = Math.max(width, TIME_COL_W + 7 * 96);
  const dayColW = (totalWidth - TIME_COL_W) / 7;
  const todayKey = toDateKey(new Date());

  const weekDays = useMemo(() => {
    const start = startOfIsoWeek(anchorDate);
    return Array.from(
      { length: 7 },
      (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i),
    );
  }, [anchorDate]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEventDTO[]>();
    for (const ev of events) {
      const k = toDateKey(new Date(ev.startAt));
      map.set(k, [...(map.get(k) ?? []), ev]);
    }
    return map;
  }, [events]);

  const externalByDay = useMemo(() => {
    const map = new Map<string, ExchangeExternalEventDTO[]>();
    for (const ext of externalEvents) {
      if (ext.isCancelled) continue;
      const k = toDateKey(new Date(ext.startAt));
      map.set(k, [...(map.get(k) ?? []), ext]);
    }
    return map;
  }, [externalEvents]);

  return (
    <View testID="calendar-week-grid" style={s.root}>
      <ScrollView horizontal showsHorizontalScrollIndicator>
        <View style={{ width: totalWidth, flex: 1 }}>
          <View style={s.headerRow}>
            <View style={[s.timeHeadSpacer, { width: TIME_COL_W }]} />
            {weekDays.map((d, idx) => {
              const key = toDateKey(d);
              const isToday = key === todayKey;
              return (
                <View
                  key={key}
                  style={[s.dayHeaderCell, { width: dayColW }, isToday && s.todayHeaderCell]}
                >
                  <Text style={s.dayHeaderWeek}>{WEEKDAY_HEADERS[idx]}</Text>
                  <View style={[s.dayNumCircle, isToday && s.todayNumCircle]}>
                    <Text style={[s.dayNumText, TABULAR_NUMS, isToday && s.todayNumText]}>
                      {d.getDate()}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>

          <ScrollView ref={vScrollRef} style={s.vScroll} showsVerticalScrollIndicator>
            <View style={[s.timelineGrid, { height: 24 * HOUR_HEIGHT }]}>
              <View style={[s.timeCol, { width: TIME_COL_W }]}>
                {HOURS_OF_DAY.map((h) => (
                  <View key={h} style={[s.hourLabelCell, { height: HOUR_HEIGHT }]}>
                    <Text style={[s.hourLabelText, TABULAR_NUMS]}>
                      {String(h).padStart(2, "0")}:00
                    </Text>
                  </View>
                ))}
              </View>

              {weekDays.map((day) => {
                const key = toDateKey(day);
                const isToday = key === todayKey;
                const blocks: WeekBlock[] = [
                  ...(eventsByDay.get(key) ?? []).map((ev) => {
                    const st = new Date(ev.startAt);
                    return {
                      kind: "lsm" as const,
                      id: ev.occurrenceId,
                      startMin: st.getHours() * 60 + st.getMinutes(),
                      dur: Math.max(20, ev.effectiveDurationMinutes || 60),
                      ev,
                    };
                  }),
                  ...(externalByDay.get(key) ?? []).map((ext) => {
                    const st = new Date(ext.startAt);
                    const en = new Date(ext.endAt);
                    return {
                      kind: "outlook" as const,
                      id: `ext-${ext.id}`,
                      startMin: st.getHours() * 60 + st.getMinutes(),
                      dur: Math.max(20, Math.round((en.getTime() - st.getTime()) / 60_000) || 60),
                      ext,
                    };
                  }),
                ];

                return (
                  <View key={key} style={[s.dayCol, { width: dayColW }, isToday && s.todayColBg]}>
                    {HOURS_OF_DAY.map((h) => (
                      <Pressable
                        key={`${key}-${h}`}
                        onPress={() =>
                          onCreateMeetingAt(
                            new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, 0, 0),
                          )
                        }
                        style={[s.hourSlot, { height: HOUR_HEIGHT }]}
                      />
                    ))}

                    {isToday ? (
                      <View
                        pointerEvents="none"
                        style={[s.nowLineWrap, { top: (nowMin / 60) * HOUR_HEIGHT }]}
                      >
                        <View style={s.nowDot} />
                        <View style={s.nowLine} />
                      </View>
                    ) : null}

                    {blocks.map((blk) => {
                      const ov = blocks.filter(
                        (o) =>
                          o.startMin < blk.startMin + blk.dur && o.startMin + o.dur > blk.startMin,
                      );
                      const count = Math.max(1, ov.length);
                      const colIdx = Math.max(
                        0,
                        ov.findIndex((o) => o.id === blk.id),
                      );
                      const blkW = (dayColW - 4) / count;
                      const blkL = 2 + colIdx * blkW;
                      const blkTop = (blk.startMin / 60) * HOUR_HEIGHT;
                      const blkH = Math.max(26, (blk.dur / 60) * HOUR_HEIGHT - 2);

                      if (blk.kind === "outlook") {
                        const ext = blk.ext;
                        const selected = selectedExternalEventId === ext.id;
                        return (
                          <Pressable
                            key={blk.id}
                            onPress={() => onSelectExternalEvent(ext)}
                            style={[
                              s.eventBlk,
                              {
                                top: blkTop,
                                height: blkH,
                                left: blkL,
                                width: Math.max(24, blkW - 2),
                                backgroundColor: selected ? colors.cyanFill : colors.cyanSurface,
                                borderColor: selected ? colors.cyanFill : colors.cyanBorder,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                s.eventTime,
                                TABULAR_NUMS,
                                { color: selected ? "#ffffff" : colors.cyanText },
                              ]}
                              numberOfLines={1}
                            >
                              {formatTimeHM(new Date(ext.startAt))} Outlook
                            </Text>
                            <Text
                              style={[s.eventTitle, { color: selected ? "#ffffff" : colors.text }]}
                              numberOfLines={2}
                            >
                              {ext.subject}
                            </Text>
                          </Pressable>
                        );
                      }

                      const ev = blk.ev;
                      const selected = selectedOccurrenceId === ev.occurrenceId;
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
                          : {
                              bg: colors.successSurface,
                              bd: colors.successBorder,
                              fg: colors.successText,
                            };

                      return (
                        <Pressable
                          key={blk.id}
                          onPress={() => onSelectEvent(ev)}
                          style={[
                            s.eventBlk,
                            {
                              top: blkTop,
                              height: blkH,
                              left: blkL,
                              width: Math.max(24, blkW - 2),
                              backgroundColor: selected ? colors.accentFill : tone.bg,
                              borderColor: selected ? colors.accentFill : tone.bd,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              s.eventTime,
                              TABULAR_NUMS,
                              { color: selected ? "#ffffff" : tone.fg },
                            ]}
                            numberOfLines={1}
                          >
                            {formatTimeHM(new Date(ev.startAt))}
                          </Text>
                          <Text
                            style={[s.eventTitle, { color: selected ? "#ffffff" : colors.text }]}
                            numberOfLines={2}
                          >
                            {ev.effectiveTitle}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                );
              })}
            </View>
          </ScrollView>
        </View>
      </ScrollView>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  headerRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  timeHeadSpacer: { borderRightWidth: 1, borderRightColor: colors.border },
  dayHeaderCell: {
    alignItems: "center",
    paddingVertical: 7,
    borderRightWidth: 1,
    borderRightColor: colors.rowSeparator,
    gap: 3,
  },
  todayHeaderCell: { backgroundColor: colors.accentSoft },
  dayHeaderWeek: {
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  dayNumCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  todayNumCircle: { backgroundColor: colors.accent },
  dayNumText: { color: colors.text, fontSize: 13, fontWeight: "700" },
  todayNumText: { color: "#ffffff" },
  vScroll: { flex: 1 },
  timelineGrid: { flexDirection: "row" },
  timeCol: {
    borderRightWidth: 1,
    borderRightColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  hourLabelCell: {
    borderBottomWidth: 1,
    borderBottomColor: colors.rowSeparator,
    paddingTop: 4,
    paddingRight: 6,
    alignItems: "flex-end",
  },
  hourLabelText: { color: colors.textDim, fontSize: 10, fontFamily: "monospace" },
  dayCol: {
    position: "relative",
    borderRightWidth: 1,
    borderRightColor: colors.rowSeparator,
    backgroundColor: colors.surface,
  },
  todayColBg: { backgroundColor: colors.surfaceSubtle },
  hourSlot: {
    borderBottomWidth: 1,
    borderBottomColor: colors.rowSeparator,
  },
  nowLineWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    zIndex: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  nowDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    marginLeft: -3.5,
    backgroundColor: colors.danger,
  },
  nowLine: { flex: 1, height: 1.5, backgroundColor: colors.danger },
  eventBlk: {
    position: "absolute",
    zIndex: 15,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 5,
    paddingVertical: 3,
    overflow: "hidden",
  },
  eventTime: { fontSize: 9.5, fontWeight: "700" },
  eventTitle: { fontSize: 11, fontWeight: "700", lineHeight: 14 },
}));
