import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type AttendeeAvailabilityDTO,
  type AvailabilityBlockDTO,
  type AvailabilityBusyType,
  computeNonWorkingBands,
  formatZonedHM,
  getZonedTimelineMinuteMs,
  getZonedTimelineMinutesFromTimestamp,
} from "@lsm/shared/client";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { MobileUserAvatar } from "../../components/MobileUserAvatar";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { Badge, createThemedStyles } from "../../ui";
import {
  computeMobileTimelineScrollX,
  toLocalDateNoon,
  toLocalTimeSafe,
} from "../meetingScheduleUi";
import { BUSY_META, getBusyTone } from "./AvailabilityStatusStrip";

const SA_ATTENDEE_COL_W = 148;
export const SA_SLOT_WIDTH = 22;
export const SA_SLOT_STEP = 30;

export const saParseTimeToMinutes = (s: string): number => {
  const m = /^(\d{2}):(\d{2})/.exec(s);
  return m ? Math.max(0, Math.min(23 * 60 + 59, Number(m[1]) * 60 + Number(m[2]))) : 540;
};

export const saParseDateOnly = toLocalDateNoon;

export const saParseTimeOnly = (_dateStr: string, timeStr: string): Date =>
  toLocalTimeSafe(timeStr);

export function computeSummarySlots(
  attendees: AttendeeAvailabilityDTO[],
  dayWindow: { from: Date; isoWeekday: number } | null,
  slotMinutes: number[],
  dateStr: string,
  timezone: string,
): SummarySlot[] {
  if (!dayWindow) return [];
  const baseMs = dayWindow.from.getTime();
  const prio: Record<AvailabilityBusyType, number> = {
    oof: 5,
    busy: 4,
    tentative: 3,
    no_data: 2,
    working_elsewhere: 1,
    free: 0,
  };
  return slotMinutes.map((minuteOfDay, idx) => {
    const dayOffset = Math.floor(minuteOfDay / 1440);
    const localMin = minuteOfDay % 1440;
    const slotIsoWeekday = ((dayWindow.isoWeekday - 1 + dayOffset) % 7) + 1;
    const ss = getZonedTimelineMinuteMs(dateStr, minuteOfDay, timezone, baseMs);
    const se = getZonedTimelineMinuteMs(dateStr, minuteOfDay + SA_SLOT_STEP, timezone, baseMs);
    let freeCount = 0;
    let anyWorking = attendees.length === 0;
    let worst: AvailabilityBusyType = "free";
    for (const att of attendees) {
      const isWd = att.workingHours.daysOfWeek.includes(slotIsoWeekday);
      if (
        isWd &&
        localMin >= att.workingHours.startMinutes &&
        localMin + SA_SLOT_STEP <= att.workingHours.endMinutes
      ) {
        anyWorking = true;
      }
      let aw: AvailabilityBusyType = "free";
      for (const b of att.blocks) {
        if (Date.parse(b.startAt) < se && Date.parse(b.endAt) > ss && prio[b.busyType] > prio[aw]) {
          aw = b.busyType;
        }
      }
      if (aw === "free" || aw === "working_elsewhere") freeCount += 1;
      if (prio[aw] > prio[worst] && aw !== "working_elsewhere") worst = aw;
    }
    return {
      idx,
      minuteOfDay,
      freeCount,
      totalCount: attendees.length,
      worst,
      allNonWorking: !anyWorking,
    };
  });
}

export function isSlotInWorkingWindow(startAt: string, timezone: string): boolean {
  const m = saParseTimeToMinutes(formatZonedHM(startAt, timezone));
  return m >= 8 * 60 && m < 20 * 60;
}

export interface SummarySlot {
  idx: number;
  minuteOfDay: number;
  freeCount: number;
  totalCount: number;
  worst: AvailabilityBusyType;
  allNonWorking: boolean;
}

interface SchedulingAssistantGridProps {
  serverUrl: string;
  attendees: AttendeeAvailabilityDTO[];
  summary: {
    freeCount: number;
    totalCount: number;
    tentativeCount: number;
    conflictCount: number;
  } | null;
  summarySlots: SummarySlot[];
  hours: number[];
  slotMinutes: number[];
  startMin: number;
  endMin: number;
  totalViewMin: number;
  timelineWidth: number;
  selStart: number;
  selEndInfo: { endTimeStr: string; dayOffset: number };
  selectionOverlay: { left: number; width: number } | null;
  dayWindow: { from: Date; isoWeekday: number } | null;
  dateStr: string;
  timezone: string;
  participantIds: string[];
  extraEmails: string[];
  onChangeTime: (hm: string) => void;
  onSelectSlotMinute?: (minuteOfDay: number) => void;
  onChangeParticipants: (next: string[]) => void;
  onChangeExtraEmails?: (next: string[]) => void;
}

const minutesToHM = (total: number): string => {
  const c = Math.max(0, Math.min(24 * 60, Math.round(total)));
  return `${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}`;
};

function withUniqueBlockKeys(
  blocks: readonly AvailabilityBlockDTO[],
): Array<{ key: string; block: AvailabilityBlockDTO }> {
  const counts = new Map<string, number>();
  return blocks.map((block) => {
    const base = `${block.source}:${block.meetingId ?? ""}:${block.startAt}:${block.endAt}:${block.busyType}`;
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    return { key: seen === 1 ? base : `${base}#${seen}`, block };
  });
}

export function SchedulingAssistantGrid({
  serverUrl,
  attendees,
  summary,
  summarySlots,
  hours,
  slotMinutes,
  startMin,
  endMin,
  totalViewMin,
  timelineWidth,
  selStart,
  selEndInfo,
  selectionOverlay,
  dayWindow,
  dateStr,
  timezone,
  participantIds,
  extraEmails,
  onChangeTime,
  onSelectSlotMinute,
  onChangeParticipants,
  onChangeExtraEmails,
}: SchedulingAssistantGridProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const scrollRef = useRef<ScrollView>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const lastScrolledKeyRef = useRef("");

  useEffect(() => {
    if (!selectionOverlay || viewportWidth <= SA_ATTENDEE_COL_W) return;
    const key = `${dateStr}|${selStart}|${startMin}`;
    if (lastScrolledKeyRef.current === key) return;
    const prevParts = lastScrolledKeyRef.current.split("|");
    const animated =
      prevParts[0] === dateStr &&
      prevParts[2] === String(startMin) &&
      lastScrolledKeyRef.current !== "";
    lastScrolledKeyRef.current = key;
    const x = computeMobileTimelineScrollX({
      viewportWidth,
      attendeeColWidth: SA_ATTENDEE_COL_W,
      slotWidth: SA_SLOT_WIDTH,
      startMin,
      selStart,
      selectionLeft: selectionOverlay.left,
      selectionWidth: selectionOverlay.width,
    });
    if (x !== null) scrollRef.current?.scrollTo({ x, animated });
  }, [dateStr, selStart, selectionOverlay, startMin, viewportWidth]);

  const pickMinute = (m: number) => {
    if (onSelectSlotMinute) onSelectSlotMinute(m);
    else onChangeTime(minutesToHM(((m % 1440) + 1440) % 1440));
  };

  const getBlockGeom = (b: AvailabilityBlockDTO) => {
    if (!dayWindow) return null;
    const bStartMin = getZonedTimelineMinutesFromTimestamp(
      Date.parse(b.startAt),
      dateStr,
      timezone,
    );
    const bEndMin = Math.max(
      bStartMin + 1,
      getZonedTimelineMinutesFromTimestamp(Date.parse(b.endAt), dateStr, timezone),
    );
    const bs = Math.max(startMin, bStartMin);
    const be = Math.min(endMin, bEndMin);
    if (be <= bs) return null;
    return {
      left: ((bs - startMin) / totalViewMin) * timelineWidth,
      width: Math.max(5, ((be - bs) / totalViewMin) * timelineWidth),
    };
  };

  return (
    <View style={s.gridCard} onLayout={(e) => setViewportWidth(e.nativeEvent.layout.width)}>
      <ScrollView ref={scrollRef} horizontal showsHorizontalScrollIndicator>
        <View style={{ width: SA_ATTENDEE_COL_W + timelineWidth }}>
          <View style={s.gridHead}>
            <View style={[s.attCol, { width: SA_ATTENDEE_COL_W }]}>
              <Text style={s.attHeadText}>Участники ({attendees.length})</Text>
            </View>
            <View style={{ width: timelineWidth }}>
              <View style={s.selBand}>
                {selectionOverlay ? (
                  <View
                    style={[
                      s.selBandPill,
                      {
                        left: Math.max(
                          4,
                          Math.min(
                            Math.max(4, timelineWidth - 116),
                            selectionOverlay.left + selectionOverlay.width / 2 - 56,
                          ),
                        ),
                      },
                    ]}
                  >
                    <Text style={[s.selBandText, TABULAR_NUMS]}>
                      {minutesToHM(selStart)}–{selEndInfo.endTimeStr}
                      {selEndInfo.dayOffset > 0 ? ` (+${selEndInfo.dayOffset} д.)` : ""}
                    </Text>
                  </View>
                ) : null}
              </View>
              <View style={s.hoursRow}>
                {hours.map((h) => (
                  <View
                    key={h}
                    style={[
                      s.hourCell,
                      h === 24 && { borderLeftWidth: 2, borderLeftColor: colors.accent },
                      { width: SA_SLOT_WIDTH * 2 },
                    ]}
                  >
                    <Text style={[s.hourText, TABULAR_NUMS]} numberOfLines={1}>
                      {String(h % 24).padStart(2, "0")}:00
                    </Text>
                    {h === 24 ? (
                      <Text style={s.hourSubText} numberOfLines={1}>
                        +1 д.
                      </Text>
                    ) : null}
                  </View>
                ))}
              </View>
            </View>
          </View>

          <View style={s.gridBody}>
            <View style={s.summaryRow}>
              <View style={[s.attCol, s.summaryLabelCol, { width: SA_ATTENDEE_COL_W }]}>
                <View style={s.flex1}>
                  <Text style={s.attName} numberOfLines={1}>
                    Все участники
                  </Text>
                  <Text style={s.attSub}>Сводно</Text>
                </View>
                {summary ? (
                  <Badge
                    size="xs"
                    tone={
                      summary.conflictCount > 0
                        ? "danger"
                        : summary.tentativeCount > 0
                          ? "warning"
                          : "success"
                    }
                    label={`${summary.freeCount}/${summary.totalCount}`}
                  />
                ) : null}
              </View>
              <View style={[s.slotsStrip, { width: timelineWidth }]}>
                {summarySlots.map((c) => {
                  const tone = getBusyTone(c.worst, colors);
                  const bg =
                    c.totalCount === 0
                      ? "transparent"
                      : c.worst !== "free"
                        ? tone.bg
                        : c.allNonWorking
                          ? colors.tintStrong
                          : colors.successSurface;
                  return (
                    <Pressable
                      key={c.idx}
                      onPress={() => pickMinute(c.minuteOfDay)}
                      style={[s.slotCell, { width: SA_SLOT_WIDTH, backgroundColor: bg }]}
                    />
                  );
                })}
              </View>
            </View>

            {attendees.map((att) => {
              const tone = getBusyTone(att.selectedSlotStatus, colors);
              const nonWorkBands = dayWindow
                ? computeNonWorkingBands(startMin, endMin, dayWindow.isoWeekday, att.workingHours)
                : [];
              const attEmail = att.email;

              return (
                <View key={att.key} style={s.attRow}>
                  <View style={[s.attCol, { width: SA_ATTENDEE_COL_W }]}>
                    <MobileUserAvatar
                      serverUrl={serverUrl}
                      displayName={att.displayName}
                      size={26}
                      fontSize={10}
                    />
                    <View style={s.flex1}>
                      <Text style={s.attName} numberOfLines={1}>
                        {att.displayName}
                      </Text>
                      <View style={s.attMetaRow}>
                        <Text style={[s.attStatus, { color: tone.text }]} numberOfLines={1}>
                          {BUSY_META[att.selectedSlotStatus].shortLabel}
                          {att.isOrganizer
                            ? " · Вы"
                            : att.isExternalMailbox
                              ? " · Outlook"
                              : att.sourceFlags.exchangeEws && !att.ewsError
                                ? " · EWS"
                                : ""}
                        </Text>
                        {att.ewsError ? (
                          <Ionicons
                            name="warning-outline"
                            size={12}
                            color={colors.warningText}
                            accessibilityLabel={`Ошибка EWS: ${att.ewsError}`}
                          />
                        ) : null}
                      </View>
                    </View>
                    {!att.isOrganizer ? (
                      <Pressable
                        hitSlop={6}
                        onPress={() => {
                          if (att.userId) {
                            onChangeParticipants(participantIds.filter((id) => id !== att.userId));
                          } else if (attEmail && onChangeExtraEmails) {
                            onChangeExtraEmails(
                              extraEmails.filter((e) => e.toLowerCase() !== attEmail.toLowerCase()),
                            );
                          }
                        }}
                      >
                        <Ionicons name="close" size={14} color={colors.textDim} />
                      </Pressable>
                    ) : null}
                  </View>

                  <View style={[s.attTimeline, { width: timelineWidth }]}>
                    {nonWorkBands.map((band) => (
                      <View
                        key={band.startMin}
                        style={[
                          s.nonWorkShade,
                          {
                            left: ((band.startMin - startMin) / totalViewMin) * timelineWidth,
                            width: ((band.endMin - band.startMin) / totalViewMin) * timelineWidth,
                          },
                        ]}
                      />
                    ))}
                    {slotMinutes.map((m) => (
                      <Pressable
                        key={m}
                        onPress={() => pickMinute(m)}
                        style={[s.slotCell, { width: SA_SLOT_WIDTH }]}
                      />
                    ))}
                    {withUniqueBlockKeys(att.blocks).map(({ key: bk, block }) => {
                      const geom = getBlockGeom(block);
                      if (!geom) return null;
                      const bTone = getBusyTone(block.busyType, colors);
                      return (
                        <View
                          key={bk}
                          pointerEvents="none"
                          style={[
                            s.busyBlock,
                            {
                              left: geom.left + 1,
                              width: Math.max(4, geom.width - 2),
                              backgroundColor: bTone.blockBg,
                              borderColor: bTone.border,
                            },
                          ]}
                        >
                          {geom.width >= 54 ? (
                            <Text
                              style={[s.busyBlockText, { color: bTone.blockText }]}
                              numberOfLines={1}
                            >
                              {block.subject || BUSY_META[block.busyType].shortLabel}
                            </Text>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                </View>
              );
            })}

            {endMin > 1440 ? (
              <View
                pointerEvents="none"
                style={[
                  s.midnightGuide,
                  {
                    left: SA_ATTENDEE_COL_W + ((1440 - startMin) / totalViewMin) * timelineWidth,
                  },
                ]}
              />
            ) : null}

            {selectionOverlay ? (
              <View
                pointerEvents="none"
                style={[
                  s.selOverlay,
                  {
                    left: SA_ATTENDEE_COL_W + selectionOverlay.left,
                    width: selectionOverlay.width,
                  },
                ]}
              />
            ) : null}
          </View>
        </View>
      </ScrollView>

      <View style={s.legendWrap}>
        {(["free", "busy", "tentative", "oof", "working_elsewhere", "no_data"] as const).map(
          (bt) => {
            const t = getBusyTone(bt, colors);
            return (
              <View key={bt} style={s.legendItem}>
                <View
                  style={[s.legendDot, { backgroundColor: t.blockBg, borderColor: t.border }]}
                />
                <Text style={s.legendText}>{BUSY_META[bt].shortLabel}</Text>
              </View>
            );
          },
        )}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex1: { flex: 1, minWidth: 0 },
  gridCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  gridHead: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },
  attCol: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  attHeadText: { color: colors.textMuted, fontSize: 11, fontWeight: "700" },
  selBand: {
    height: 20,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    position: "relative",
  },
  selBandPill: {
    position: "absolute",
    top: 2,
    borderRadius: 6,
    backgroundColor: colors.accent,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  selBandText: { color: "#ffffff", fontSize: 10, fontWeight: "700" },
  hoursRow: { flexDirection: "row" },
  hourCell: {
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
    paddingLeft: 4,
    paddingVertical: 4,
  },
  hourText: { color: colors.textMuted, fontSize: 10.5, fontWeight: "600", lineHeight: 13 },
  hourSubText: { color: colors.accent, fontSize: 9, fontWeight: "700", lineHeight: 11 },
  summaryRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  summaryLabelCol: { justifyContent: "space-between" },
  slotsStrip: { flexDirection: "row", height: 42 },
  slotCell: { height: "100%", borderRightWidth: 1, borderRightColor: colors.rowSeparator },
  attRow: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: colors.rowSeparator },
  attName: { color: colors.text, fontSize: 12, fontWeight: "600" },
  attMetaRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  attSub: { color: colors.textDim, fontSize: 10 },
  attStatus: { fontSize: 10, fontWeight: "600" },
  attTimeline: { flexDirection: "row", height: 46, position: "relative" },
  nonWorkShade: { position: "absolute", top: 0, bottom: 0, backgroundColor: colors.tintStrong },
  busyBlock: {
    position: "absolute",
    top: 6,
    bottom: 6,
    borderRadius: 5,
    borderWidth: 1,
    justifyContent: "center",
    paddingHorizontal: 4,
    zIndex: 4,
  },
  busyBlockText: { color: "#ffffff", fontSize: 9.5, fontWeight: "600" },
  gridBody: { position: "relative" },
  midnightGuide: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: colors.infoBorder,
    zIndex: 5,
  },
  selOverlay: {
    position: "absolute",
    top: 0,
    bottom: 0,
    borderLeftWidth: 2,
    borderRightWidth: 2,
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
    zIndex: 6,
  },
  legendWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    padding: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 11, height: 11, borderRadius: 3, borderWidth: 1 },
  legendText: { color: colors.textSecondary, fontSize: 11 },
}));
