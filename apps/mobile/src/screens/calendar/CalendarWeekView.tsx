import {
  CALENDAR_WEEK_HOUR_HEIGHT,
  type CalendarEventDTO,
  computeWeekBlockGeometry,
  type ExchangeExternalEventDTO,
  formatTimeHM,
  layoutWeekDayBlocks,
  splitIntervalIntoDaySegments,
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
const HOUR_HEIGHT = CALENDAR_WEEK_HOUR_HEIGHT;

export interface CalendarWeekViewProps {
  anchorDate: Date;
  events: CalendarEventDTO[];
  externalEvents: ExchangeExternalEventDTO[];
  selectedOccurrenceId: string | null;
  selectedExternalEventId: string | null;
  isHighlighted?: (source: "lsm" | "exchange", id: string, isNew?: boolean) => boolean;
  onSelectEvent: (ev: CalendarEventDTO) => void;
  onSelectExternalEvent: (ext: ExchangeExternalEventDTO) => void;
  onCreateMeetingAt: (date: Date) => void;
}

type WeekBlock =
  | {
      kind: "lsm";
      id: string;
      startMin: number;
      dur: number;
      isContinuation: boolean;
      continuesNextDay: boolean;
      ev: CalendarEventDTO;
    }
  | {
      kind: "outlook";
      id: string;
      startMin: number;
      dur: number;
      isContinuation: boolean;
      continuesNextDay: boolean;
      ext: ExchangeExternalEventDTO;
    };

export function CalendarWeekView({
  anchorDate,
  events,
  externalEvents,
  selectedOccurrenceId,
  selectedExternalEventId,
  isHighlighted,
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

  const weekBlocksByDay = useMemo(() => {
    const map = new Map<string, WeekBlock[]>();
    const append = (key: string, blk: WeekBlock) => {
      const list = map.get(key);
      if (list) list.push(blk);
      else map.set(key, [blk]);
    };
    for (const ev of events) {
      const sMs = Date.parse(ev.startAt);
      const parsedEnd = Date.parse(ev.endAt);
      const eMs =
        Number.isFinite(parsedEnd) && parsedEnd > sMs
          ? parsedEnd
          : sMs + Math.max(1, ev.effectiveDurationMinutes || 60) * 60_000;
      for (const seg of splitIntervalIntoDaySegments(sMs, eMs)) {
        append(seg.dayKey, {
          kind: "lsm",
          id: `${ev.occurrenceId}:${seg.dayKey}`,
          startMin: seg.startMin,
          dur: Math.max(seg.isContinuation ? 15 : 20, seg.durationMin),
          isContinuation: seg.isContinuation,
          continuesNextDay: seg.continuesNextDay,
          ev,
        });
      }
    }
    for (const ext of externalEvents) {
      if (ext.isCancelled) continue;
      const sMs = Date.parse(ext.startAt);
      const eMs = Date.parse(ext.endAt);
      const safeEnd = Number.isFinite(eMs) && eMs > sMs ? eMs : sMs + 60 * 60_000;
      for (const seg of splitIntervalIntoDaySegments(sMs, safeEnd)) {
        append(seg.dayKey, {
          kind: "outlook",
          id: `ext-${ext.id}:${seg.dayKey}`,
          startMin: seg.startMin,
          dur: Math.max(seg.isContinuation ? 15 : 20, seg.durationMin),
          isContinuation: seg.isContinuation,
          continuesNextDay: seg.continuesNextDay,
          ext,
        });
      }
    }
    return map;
  }, [events, externalEvents]);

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
                const blocks = weekBlocksByDay.get(key) ?? [];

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

                    {layoutWeekDayBlocks(blocks).map(({ block: blk, col, totalCols, colSpan }) => {
                      const colW = (dayColW - 4) / Math.max(1, totalCols);
                      const blkL = 2 + col * colW;
                      const blkW = colSpan * colW;
                      const geom = computeWeekBlockGeometry(blk.startMin, blk.dur, HOUR_HEIGHT);
                      const blkTop = geom.top;
                      const blkH = geom.height;
                      const densityStyle =
                        geom.density === "inline"
                          ? s.eventBlkInline
                          : geom.density === "compact"
                            ? s.eventBlkCompact
                            : geom.height < 64
                              ? s.eventBlkMedium
                              : s.eventBlkStandard;
                      const segRadii = {
                        ...(blk.isContinuation
                          ? { borderTopLeftRadius: 0, borderTopRightRadius: 0 }
                          : {}),
                        ...(blk.continuesNextDay
                          ? { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }
                          : {}),
                      };

                      if (blk.kind === "outlook") {
                        const ext = blk.ext;
                        const selected = selectedExternalEventId === ext.id;
                        const isNewHl = isHighlighted
                          ? isHighlighted("exchange", ext.ewsItemId, ext.isNew)
                          : Boolean(ext.isNew);
                        const timeLabel = blk.isContinuation
                          ? `↳ 00:00–${blk.continuesNextDay ? "24:00" : formatTimeHM(new Date(ext.endAt))}`
                          : `${formatTimeHM(new Date(ext.startAt))}${blk.continuesNextDay ? " +1 д." : ""}`;
                        return (
                          <Pressable
                            key={blk.id}
                            onPress={() => onSelectExternalEvent(ext)}
                            style={[
                              s.eventBlk,
                              densityStyle,
                              segRadii,
                              {
                                top: blkTop,
                                height: blkH,
                                left: blkL,
                                width: Math.max(24, blkW - 2),
                                backgroundColor: selected ? colors.cyanFill : colors.cyanSurface,
                                borderColor: selected
                                  ? colors.cyanFill
                                  : isNewHl
                                    ? colors.warningBorder
                                    : colors.cyanBorder,
                                borderWidth: isNewHl ? 1.5 : 1,
                              },
                            ]}
                          >
                            {geom.density === "inline" ? (
                              <>
                                <Text
                                  style={[
                                    s.eventTimeInline,
                                    TABULAR_NUMS,
                                    { color: selected ? "#ffffff" : colors.cyanText },
                                  ]}
                                  numberOfLines={1}
                                >
                                  {isNewHl ? "★ " : ""}
                                  {timeLabel}
                                </Text>
                                <Text
                                  style={[
                                    s.eventTitleInline,
                                    { color: selected ? "#ffffff" : colors.text },
                                  ]}
                                  numberOfLines={1}
                                >
                                  {ext.subject}
                                </Text>
                              </>
                            ) : (
                              <>
                                <Text
                                  style={[
                                    s.eventTime,
                                    TABULAR_NUMS,
                                    { color: selected ? "#ffffff" : colors.cyanText },
                                  ]}
                                  numberOfLines={1}
                                >
                                  {isNewHl ? "★ " : ""}
                                  {timeLabel} Outlook
                                </Text>
                                <Text
                                  style={[
                                    s.eventTitle,
                                    { color: selected ? "#ffffff" : colors.text },
                                  ]}
                                  numberOfLines={geom.titleMaxLines}
                                >
                                  {ext.subject}
                                </Text>
                              </>
                            )}
                          </Pressable>
                        );
                      }

                      const ev = blk.ev;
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
                          : {
                              bg: colors.successSurface,
                              bd: colors.successBorder,
                              fg: colors.successText,
                            };
                      const timeLabel = blk.isContinuation
                        ? `↳ 00:00–${blk.continuesNextDay ? "24:00" : formatTimeHM(new Date(ev.endAt))}`
                        : `${formatTimeHM(new Date(ev.startAt))}${blk.continuesNextDay ? " +1 д." : ""}`;

                      return (
                        <Pressable
                          key={blk.id}
                          onPress={() => onSelectEvent(ev)}
                          style={[
                            s.eventBlk,
                            densityStyle,
                            segRadii,
                            {
                              top: blkTop,
                              height: blkH,
                              left: blkL,
                              width: Math.max(24, blkW - 2),
                              backgroundColor: selected ? colors.accentFill : tone.bg,
                              borderColor: selected
                                ? colors.accentFill
                                : isNewHl
                                  ? colors.warningBorder
                                  : tone.bd,
                              borderWidth: isNewHl ? 1.5 : 1,
                            },
                          ]}
                        >
                          {geom.density === "inline" ? (
                            <>
                              <Text
                                style={[
                                  s.eventTimeInline,
                                  TABULAR_NUMS,
                                  { color: selected ? "#ffffff" : tone.fg },
                                ]}
                                numberOfLines={1}
                              >
                                {isNewHl ? "★ " : ""}
                                {timeLabel}
                              </Text>
                              <Text
                                style={[
                                  s.eventTitleInline,
                                  { color: selected ? "#ffffff" : colors.text },
                                ]}
                                numberOfLines={1}
                              >
                                {ev.effectiveTitle}
                              </Text>
                            </>
                          ) : (
                            <>
                              <Text
                                style={[
                                  s.eventTime,
                                  TABULAR_NUMS,
                                  { color: selected ? "#ffffff" : tone.fg },
                                ]}
                                numberOfLines={1}
                              >
                                {isNewHl ? "★ " : ""}
                                {timeLabel}
                              </Text>
                              <Text
                                style={[
                                  s.eventTitle,
                                  { color: selected ? "#ffffff" : colors.text },
                                ]}
                                numberOfLines={geom.titleMaxLines}
                              >
                                {ev.effectiveTitle}
                              </Text>
                            </>
                          )}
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
    overflow: "hidden",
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
    overflow: "hidden",
  },
  eventBlkInline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 0,
  },
  eventBlkCompact: {
    justifyContent: "flex-start",
    paddingVertical: 2,
  },
  eventBlkMedium: {
    justifyContent: "flex-start",
    paddingVertical: 3,
  },
  eventBlkStandard: {
    justifyContent: "flex-start",
    paddingVertical: 4,
  },
  eventTime: { fontSize: 9.5, fontWeight: "700", lineHeight: 12 },
  eventTimeInline: { fontSize: 9.5, fontWeight: "700", lineHeight: 12, flexShrink: 0 },
  eventTitle: { fontSize: 11, fontWeight: "700", lineHeight: 14 },
  eventTitleInline: { fontSize: 11, fontWeight: "700", lineHeight: 13, flex: 1 },
}));
