import Ionicons from "@expo/vector-icons/Ionicons";
import {
  formatUpcomingMeetingsTitle,
  type MeetingSummary,
  type OrganizedMeetingsList,
} from "@lsm/shared/client";
import type { ReactNode } from "react";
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

const INITIAL_UPCOMING_LIMIT = 10;
const INITIAL_PAST_LIMIT = 10;

type CollapsibleSectionKey = "upcoming" | "recurring" | "past";

interface MobileMeetingsSectionsProps {
  organized: OrganizedMeetingsList;
  normSearch: string;
  todayHeaderDate: string;
  nowMs: number;
  timezone: string;
  isAdmin: boolean;
  upcomingOpen: boolean;
  onToggleUpcoming: () => void;
  recurringOpen: boolean;
  onToggleRecurring: () => void;
  pastOpen: boolean;
  onTogglePast: () => void;
  showAllUpcoming: boolean;
  onToggleShowAllUpcoming: () => void;
  showAllPast: boolean;
  onToggleShowAllPast: () => void;
  isNewHighlighted: (meeting: MeetingSummary) => boolean;
  onOpenDetails: (meeting: MeetingSummary) => void;
  onOpenPreJoin: (meeting: MeetingSummary) => void;
  onOpenEdit: (meeting: MeetingSummary) => void;
}

function MobileCollapsibleSection({
  title,
  iconName,
  iconColor,
  count,
  hasNewDot = false,
  open,
  onToggle,
  children,
}: {
  title: string;
  iconName: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  count: number;
  hasNewDot?: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={s.collapsibleBox}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={6}
        onPress={onToggle}
        style={s.collapsibleHeader}
      >
        <View style={s.collapsibleHeaderLeft}>
          <Ionicons name={iconName} size={15} color={iconColor} />
          <Text style={s.collapsibleTitle} numberOfLines={1}>
            {title.toUpperCase()}
          </Text>
        </View>
        <View style={s.secHeaderLeft}>
          {hasNewDot && !open ? <View style={s.newInviteDot} /> : null}
          <Text style={s.secCount}>{count}</Text>
          <Ionicons
            name={open ? "chevron-down" : "chevron-forward"}
            size={16}
            color={colors.textMuted}
          />
        </View>
      </Pressable>
      {open ? <View style={s.collapsibleBody}>{children}</View> : null}
    </View>
  );
}

export function MobileMeetingsSections({
  organized,
  normSearch,
  todayHeaderDate,
  nowMs,
  timezone,
  isAdmin,
  upcomingOpen,
  onToggleUpcoming,
  recurringOpen,
  onToggleRecurring,
  pastOpen,
  onTogglePast,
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
  const [searchToggleOverrides, setSearchToggleOverrides] = useState<{
    query: string;
    overrides: Partial<Record<CollapsibleSectionKey, boolean>>;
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

  const activeSearchOverrides =
    normSearch && searchToggleOverrides?.query === normSearch
      ? searchToggleOverrides.overrides
      : undefined;

  const effectiveUpcomingOpen = normSearch
    ? (activeSearchOverrides?.upcoming ?? organized.upcoming.length > 0)
    : upcomingOpen;
  const effectiveRecurringOpen = normSearch
    ? (activeSearchOverrides?.recurring ?? hasUniqueRecurringSearchMatch)
    : recurringOpen;
  const effectivePastOpen = normSearch
    ? (activeSearchOverrides?.past ?? organized.recentPast.length > 0)
    : pastOpen;

  const setSearchOverride = (key: CollapsibleSectionKey, open: boolean) => {
    setSearchToggleOverrides((prev) => ({
      query: normSearch,
      overrides: { ...(prev?.query === normSearch ? prev.overrides : {}), [key]: open },
    }));
  };

  const handleToggleUpcoming = () => {
    if (normSearch) {
      setSearchOverride("upcoming", !effectiveUpcomingOpen);
      return;
    }
    onToggleUpcoming();
  };

  const handleToggleRecurring = () => {
    if (normSearch) {
      setSearchOverride("recurring", !effectiveRecurringOpen);
      return;
    }
    onToggleRecurring();
  };

  const handleTogglePast = () => {
    if (normSearch) {
      setSearchOverride("past", !effectivePastOpen);
      return;
    }
    onTogglePast();
  };

  const upcomingTitle = useMemo(
    () => formatUpcomingMeetingsTitle(organized.upcomingDayIso, nowMs, timezone),
    [organized.upcomingDayIso, nowMs, timezone],
  );
  const hasNewUpcoming = organized.upcoming.some((e) => isNewHighlighted(e.meeting));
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
        <MobileCollapsibleSection
          title={upcomingTitle}
          iconName="calendar-outline"
          iconColor={colors.accent}
          count={organized.upcoming.length}
          hasNewDot={hasNewUpcoming}
          open={effectiveUpcomingOpen}
          onToggle={handleToggleUpcoming}
        >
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
                  ? "Свернуть список"
                  : `Показать ещё (${organized.upcoming.length - INITIAL_UPCOMING_LIMIT})`}
              </Text>
            </Pressable>
          ) : null}
        </MobileCollapsibleSection>
      ) : null}

      {organized.recurringPool.length > 0 ? (
        <MobileCollapsibleSection
          title="Повторяющиеся"
          iconName="repeat"
          iconColor={colors.accent}
          count={organized.recurringPool.length}
          open={effectiveRecurringOpen}
          onToggle={handleToggleRecurring}
        >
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
        </MobileCollapsibleSection>
      ) : null}

      {organized.recentPast.length > 0 ? (
        <MobileCollapsibleSection
          title="Последние прошедшие"
          iconName="time-outline"
          iconColor={colors.textMuted}
          count={organized.recentPast.length}
          open={effectivePastOpen}
          onToggle={handleTogglePast}
        >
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
                  ? "Свернуть список"
                  : `Показать ещё (${organized.recentPast.length - INITIAL_PAST_LIMIT})`}
              </Text>
            </Pressable>
          ) : null}
        </MobileCollapsibleSection>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  sectionsStack: { gap: 12, marginTop: 4 },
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
  newInviteDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.warning,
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
  collapsibleBox: {
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 6,
  },
  collapsibleHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 6,
    paddingVertical: 8,
    minHeight: 40,
  },
  collapsibleHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  collapsibleTitle: {
    flexShrink: 1,
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  collapsibleBody: {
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
