import { Ionicons } from "@expo/vector-icons";
import { type ChatMessageDTO, filterFeedbackChannelMessages } from "@lsm/shared/client";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { TABULAR_NUMS, useAppTheme } from "../../theme";
import { createThemedStyles, hapticLight } from "../../ui";

export interface MobileFeedbackChannelFilterState {
  readonly hideResolved: boolean;
  readonly setHideResolved: (hide: boolean) => void;
  readonly visible: ChatMessageDTO[];
  readonly hiddenResolvedCount: number;
  readonly activeTicketCount: number;
  readonly totalResolvedCount: number;
}

/** Manages the feedback channel "hide resolved" toggle and returns filtered messages + counts. */
export function useMobileFeedbackChannelFilter(
  conversationId: string,
  messages: readonly ChatMessageDTO[],
  isFeedbackChannel: boolean,
  searchActive: boolean,
  highlightedId: string | null,
): MobileFeedbackChannelFilterState {
  const [hideResolved, setHideResolved] = useState(true);
  useEffect(() => {
    void conversationId;
    setHideResolved(true);
  }, [conversationId]);
  const filtered = useMemo(
    () =>
      filterFeedbackChannelMessages(messages, {
        isFeedbackChannel,
        hideResolved: hideResolved && !searchActive,
        alwaysVisibleId: highlightedId,
      }),
    [messages, isFeedbackChannel, hideResolved, searchActive, highlightedId],
  );
  return { hideResolved, setHideResolved, ...filtered };
}

/** Compact filter bar for feedback channels: hides resolved/rejected tickets by default. */
export function FeedbackChannelBar({ filter }: { filter: MobileFeedbackChannelFilterState }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const { hideResolved, activeTicketCount, hiddenResolvedCount, totalResolvedCount } = filter;

  return (
    <View style={s.bar}>
      <View style={s.segmented}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: hideResolved }}
          onPress={() => {
            hapticLight();
            filter.setHideResolved(true);
          }}
          style={[s.segBtn, hideResolved && s.segBtnActive]}
        >
          <Ionicons
            name="eye-off-outline"
            size={13}
            color={hideResolved ? colors.text : colors.textSecondary}
          />
          <Text style={[s.segLabel, hideResolved && s.segLabelActive]}>Активные</Text>
          <View style={s.countPill}>
            <Text style={s.countTxt}>{activeTicketCount}</Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: !hideResolved }}
          onPress={() => {
            hapticLight();
            filter.setHideResolved(false);
          }}
          style={[s.segBtn, !hideResolved && s.segBtnActive]}
        >
          <Ionicons
            name="eye-outline"
            size={13}
            color={!hideResolved ? colors.text : colors.textSecondary}
          />
          <Text style={[s.segLabel, !hideResolved && s.segLabelActive]}>Все</Text>
          <View style={s.countPill}>
            <Text style={s.countTxt}>{activeTicketCount + totalResolvedCount}</Text>
          </View>
        </Pressable>
      </View>
      <Text style={s.hint} numberOfLines={1}>
        {hideResolved && hiddenResolvedCount > 0
          ? `Скрыто: ${hiddenResolvedCount}`
          : totalResolvedCount > 0
            ? `Отработанных: ${totalResolvedCount}`
            : "Автоскрытие"}
      </Text>
    </View>
  );
}

/** Empty state shown when every loaded ticket in the feedback channel is already resolved/rejected. */
export function FeedbackAllResolvedEmpty({ filter }: { filter: MobileFeedbackChannelFilterState }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={s.emptyCard}>
      <Ionicons name="checkmark-circle-outline" size={32} color={colors.success} />
      <Text style={s.emptyTitle}>Все обращения отработаны</Text>
      <Text style={s.emptyDesc}>
        Скрыто закрытых обращений: {filter.hiddenResolvedCount}. Если автор снова напишет по
        закрытому обращению, оно автоматически вернётся сюда.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          hapticLight();
          filter.setHideResolved(false);
        }}
        style={({ pressed }) => [s.emptyBtn, pressed && { opacity: 0.75 }]}
      >
        <Text style={s.emptyBtnTxt}>Показать отработанные ({filter.hiddenResolvedCount})</Text>
      </Pressable>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
    backgroundColor: c.surface,
  },
  segmented: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    padding: 2,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.tint,
  },
  segBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  segBtnActive: {
    backgroundColor: c.surfaceElevated,
  },
  segLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: c.textSecondary,
  },
  segLabelActive: {
    color: c.text,
  },
  countPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: c.tintStrong,
  },
  countTxt: {
    fontSize: 10,
    fontWeight: "700",
    color: c.textSecondary,
    ...TABULAR_NUMS,
  },
  hint: {
    flexShrink: 1,
    fontSize: 11,
    color: c.textMuted,
  },
  emptyCard: {
    alignSelf: "center",
    alignItems: "center",
    gap: 8,
    maxWidth: 320,
    marginVertical: 24,
    paddingHorizontal: 20,
    paddingVertical: 22,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceElevated,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: c.text,
    textAlign: "center",
  },
  emptyDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: c.textSecondary,
    textAlign: "center",
  },
  emptyBtn: {
    marginTop: 4,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.tint,
  },
  emptyBtnTxt: {
    fontSize: 13,
    fontWeight: "600",
    color: c.text,
  },
}));
