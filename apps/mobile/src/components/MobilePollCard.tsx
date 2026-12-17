import Ionicons from "@expo/vector-icons/Ionicons";
import { formatPollVoteTotal } from "@lsm/shared/client";
import { memo } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { shouldShowPollResults } from "../lib/mobileChatTelegramHelpers";
import { useAppTheme } from "../theme";
import type { PollDTO } from "../types";
import { createThemedStyles } from "../ui";

interface MobilePollCardProps {
  poll: PollDTO;
  voting?: boolean;
  canVote?: boolean;
  isOutgoing?: boolean;
  onVote: (optionId: string, currentlyVoted: boolean) => void;
}

export const MobilePollCard = memo(function MobilePollCard({
  poll,
  voting = false,
  canVote = true,
  isOutgoing = false,
  onVote,
}: MobilePollCardProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();
  const isClosed = Boolean(poll.closedAt);
  const showResults = shouldShowPollResults(poll, canVote);
  const totalVotes = Math.max(0, poll.totalVotes || 0);
  const metaColor = isOutgoing ? colors.outgoingTextMuted : colors.textMuted;
  const outgoingDark = isOutgoing && isDark;

  return (
    <View style={s.card}>
      <View style={s.headerRow}>
        <Ionicons name="stats-chart" size={14} color={outgoingDark ? "#bae6fd" : colors.primary} />
        <Text style={[s.badgeText, { color: metaColor }]}>
          {poll.isAnonymous ? "Анонимный опрос" : "Публичный опрос"}
          {poll.allowMultiple ? " · Несколько" : ""}
          {isClosed ? " · Закрыт" : ""}
        </Text>
      </View>
      <Text style={[s.question, { color: isOutgoing ? colors.outgoingText : colors.text }]}>
        {poll.question}
      </Text>
      <View style={s.optionsList}>
        {poll.options.map((opt) => {
          const pct = totalVotes > 0 ? Math.round((opt.voteCount / totalVotes) * 100) : 0;
          const icon = opt.votedByMe
            ? poll.allowMultiple
              ? "checkbox"
              : "checkmark-circle"
            : poll.allowMultiple
              ? "square-outline"
              : "ellipse-outline";
          return (
            <Pressable
              key={opt.id}
              disabled={isClosed || voting || !canVote}
              onPress={() => onVote(opt.id, opt.votedByMe)}
              style={({ pressed }) => [
                s.optBtn,
                {
                  borderColor: outgoingDark ? "rgba(255,255,255,0.22)" : colors.surfaceBorder,
                  backgroundColor: isOutgoing
                    ? isDark
                      ? "rgba(15,23,42,0.25)"
                      : "rgba(255,255,255,0.65)"
                    : colors.bg,
                },
                opt.votedByMe && { borderColor: outgoingDark ? "#bae6fd" : colors.primary },
                pressed && { opacity: 0.72 },
              ]}
            >
              <View
                style={[
                  s.fill,
                  {
                    width: showResults ? `${Math.max(0, Math.min(100, pct))}%` : "0%",
                    backgroundColor: opt.votedByMe
                      ? outgoingDark
                        ? "rgba(255,255,255,0.24)"
                        : colors.primarySurface
                      : outgoingDark
                        ? "rgba(255,255,255,0.12)"
                        : isOutgoing
                          ? "rgba(15,23,42,0.06)"
                          : colors.surfaceHover,
                  },
                ]}
              />
              <View style={s.optInner}>
                <Ionicons
                  name={icon}
                  size={16}
                  color={opt.votedByMe ? (outgoingDark ? "#e0f2fe" : colors.primary) : metaColor}
                />
                <Text
                  style={[s.optText, { color: isOutgoing ? colors.outgoingText : colors.text }]}
                >
                  {opt.text}
                </Text>
                {showResults ? (
                  <Text style={[s.optStats, { color: metaColor }]}>
                    {pct}% ({opt.voteCount})
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      <View style={s.footerRow}>
        <Text style={[s.totalText, { color: metaColor }]}>{formatPollVoteTotal(totalVotes)}</Text>
        {voting ? (
          <ActivityIndicator
            size="small"
            color={outgoingDark ? colors.outgoingText : colors.primary}
          />
        ) : null}
      </View>
    </View>
  );
});

const useStyles = createThemedStyles(() => ({
  card: { marginTop: 6, gap: 7, minWidth: 210 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  badgeText: { fontSize: 11, fontWeight: "600" },
  question: { fontSize: 14, fontWeight: "700", lineHeight: 19 },
  optionsList: { gap: 6 },
  optBtn: { borderRadius: 10, borderWidth: 1, overflow: "hidden", position: "relative" },
  fill: { position: "absolute", top: 0, bottom: 0, left: 0 },
  optInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  optText: { flexGrow: 1, flexShrink: 1, fontSize: 13, fontWeight: "500" },
  optStats: { fontSize: 11.5, fontWeight: "700" },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 2,
  },
  totalText: { fontSize: 11 },
}));
