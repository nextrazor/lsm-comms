import Ionicons from "@expo/vector-icons/Ionicons";
import type { MeetingSummary, OrganizedMeetingsList } from "@lsm/shared/client";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import { createThemedStyles } from "../../ui";
import {
  MobileActiveNowRow,
  MobilePastMeetingRow,
  MobileRecurringPoolRow,
  MobileTodayMeetingRow,
  MobileUpcomingMeetingRow,
} from "./MobileMeetingListItems";

const INITIAL_UPCOMING_LIMIT = 4;
const INITIAL_PAST_LIMIT = 10;

interface MobileMeetingsSectionsProps {
  organized: OrganizedMeetingsList;
  normSearch: string;
  todayHeaderDate: string;
  nowMs: number;
  timezone: string;
  isAdmin: boolean;
  recurringOpen: boolean;
  onToggleRecurring: () => void;
  showAllUpcoming: boolean;
  onToggleShowAllUpcoming: () => void;
  showAllPast: boolean;
  onToggleShowAllPast: () => void;
  isNewHighlighted: (meeting: MeetingSummary) => boolean;
  onOpenDetails: (meeting: MeetingSummary) => void;
  onOpenPreJoin: (meeting: MeetingSummary) => void;
  onOpenEdit: (meeting: MeetingSummary) => void;
}

export function MobileMeetingsSections({
  organized,
  normSearch,
  todayHeaderDate,
  nowMs,
  timezone,
  isAdmin,
  recurringOpen,
  onToggleRecurring,
  showAllUpcoming,
  onToggleShowAllUpcoming,
  showAllPast,
  onToggleShowAllPast,
  isNewHighlighted,
  onOpenDetails,
  onOpenPreJoin,
  onOpenEdit,
}: MobileMeetingsSectionsProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [searchToggleOverride, setSearchToggleOverride] = useState<{
    query: string;
    open: boolean;
  } | null>(null);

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

  const handleToggleRecurring = () => {
    if (normSearch) {
      setSearchToggleOverride({ query: normSearch, open: !effectiveRecurringOpen });
      return;
    }
    onToggleRecurring();
  };
  const visibleUpcoming = showAllUpcoming
    ? organized.upcoming
    : organized.upcoming.slice(0, INITIAL_UPCOMING_LIMIT);
  const visiblePast = showAllPast
    ? organized.recentPast
    : organized.recentPast.slice(0, INITIAL_PAST_LIMIT);

  return (
    <View style={s.sectionsStack}>
      {organized.activeNow.length > 0 ? (
        <View style={s.section}>
          <View style={s.secHeader}>
            <View style={s.secHeaderLeft}>
              <View style={s.liveHeaderDot} />
              <Text style={[s.secTitle, { color: colors.successText }]}>ИДУТ СЕЙЧАС</Text>
            </View>
            <Text style={[s.secCount, { color: colors.successText }]}>
              {organized.activeNow.length}
            </Text>
          </View>
          {organized.activeNow.map((entry) => (
            <MobileActiveNowRow
              key={entry.meeting.id}
              entry={entry}
              timezone={timezone}
              onPress={() => onOpenDetails(entry.meeting)}
              onJoin={() => onOpenPreJoin(entry.meeting)}
            />
          ))}
        </View>
      ) : null}

      {!normSearch || organized.plannedToday.length > 0 ? (
        <View style={s.section}>
          <View style={s.secHeader}>
            <Text style={s.secTitle}>ПЛАНОВЫЕ СЕГОДНЯ · {todayHeaderDate.toUpperCase()}</Text>
            {organized.plannedToday.length > 0 ? (
              <Text style={s.secCount}>{organized.plannedToday.length}</Text>
            ) : null}
          </View>
          {organized.plannedToday.length === 0 ? (
            <View style={s.emptyTodayBox}>
              <Text style={s.emptyTodayText}>На сегодня плановых встреч нет</Text>
            </View>
          ) : (
            organized.plannedToday.map((entry) => (
              <MobileTodayMeetingRow
                key={entry.meeting.id}
                entry={entry}
                isNewHighlighted={isNewHighlighted(entry.meeting)}
                timezone={timezone}
                onPress={() => onOpenDetails(entry.meeting)}
                onJoin={() => onOpenPreJoin(entry.meeting)}
              />
            ))
          )}
        </View>
      ) : null}

      {organized.upcoming.length > 0 ? (
        <View style={s.section}>
          <View style={s.secHeader}>
            <Text style={s.secTitle}>ПРЕДСТОЯЩИЕ</Text>
            <Text style={s.secCount}>{organized.upcoming.length}</Text>
          </View>
          {visibleUpcoming.map((entry) => (
            <MobileUpcomingMeetingRow
              key={entry.meeting.id}
              entry={entry}
              isNewHighlighted={isNewHighlighted(entry.meeting)}
              nowMs={nowMs}
              timezone={timezone}
              onPress={() => onOpenDetails(entry.meeting)}
            />
          ))}
          {organized.upcoming.length > INITIAL_UPCOMING_LIMIT ? (
            <Pressable hitSlop={6} onPress={onToggleShowAllUpcoming} style={s.showMoreBtn}>
              <Text style={s.showMoreTxt}>
                {showAllUpcoming
                  ? "Свернуть предстоящие"
                  : `Показать ещё (${organized.upcoming.length - INITIAL_UPCOMING_LIMIT})`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {organized.recurringPool.length > 0 ? (
        <View style={s.recurringPoolBox}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: effectiveRecurringOpen }}
            hitSlop={6}
            onPress={handleToggleRecurring}
            style={s.recurringPoolHeader}
          >
            <View style={s.secHeaderLeft}>
              <Ionicons name="repeat" size={15} color={colors.accent} />
              <Text style={s.secTitle}>ПОВТОРЯЮЩИЕСЯ</Text>
            </View>
            <View style={s.secHeaderLeft}>
              <Text style={s.secCount}>{organized.recurringPool.length}</Text>
              <Ionicons
                name={effectiveRecurringOpen ? "chevron-down" : "chevron-forward"}
                size={16}
                color={colors.textMuted}
              />
            </View>
          </Pressable>
          {effectiveRecurringOpen ? (
            <View style={s.recurringPoolBody}>
              {organized.recurringPool.map((entry) => (
                <MobileRecurringPoolRow
                  key={entry.meeting.id}
                  entry={entry}
                  canEdit={Boolean(entry.meeting.isOrganizer || isAdmin)}
                  nowMs={nowMs}
                  timezone={timezone}
                  onPress={() => onOpenDetails(entry.meeting)}
                  onEdit={() => onOpenEdit(entry.meeting)}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {organized.recentPast.length > 0 ? (
        <View style={s.section}>
          <View style={s.secHeader}>
            <Text style={s.secTitle}>ПОСЛЕДНИЕ ПРОШЕДШИЕ</Text>
            <Text style={s.secCount}>{organized.recentPast.length}</Text>
          </View>
          {visiblePast.map((entry) => (
            <MobilePastMeetingRow
              key={entry.meeting.id}
              entry={entry}
              nowMs={nowMs}
              timezone={timezone}
              onPress={() => onOpenDetails(entry.meeting)}
            />
          ))}
          {organized.recentPast.length > INITIAL_PAST_LIMIT ? (
            <Pressable hitSlop={6} onPress={onToggleShowAllPast} style={s.showMoreBtn}>
              <Text style={s.showMoreTxt}>
                {showAllPast
                  ? "Свернуть прошедшие"
                  : `Показать ещё (${organized.recentPast.length - INITIAL_PAST_LIMIT})`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  sectionsStack: { gap: 18, marginTop: 4 },
  section: { gap: 8 },
  secHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  secHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  liveHeaderDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.success,
  },
  secTitle: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  secCount: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  emptyTodayBox: {
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.border,
  },
  emptyTodayText: {
    color: colors.textMuted,
    fontSize: 12.5,
  },
  recurringPoolBox: {
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 6,
  },
  recurringPoolHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 6,
    paddingVertical: 8,
    minHeight: 40,
  },
  recurringPoolBody: {
    gap: 6,
    marginTop: 6,
  },
  showMoreBtn: {
    paddingVertical: 8,
    paddingHorizontal: 6,
    minHeight: 40,
    justifyContent: "center",
  },
  showMoreTxt: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: "600",
  },
}));
