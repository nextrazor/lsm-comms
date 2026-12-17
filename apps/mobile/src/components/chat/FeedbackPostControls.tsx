import {
  type ChatMessageDTO,
  FEEDBACK_CONTROL_ACTIONS,
  isFeedbackTicketPostMessage,
  parseFeedbackPostStatus,
} from "@lsm/shared/client";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { createThemedStyles, hapticLight } from "../../ui";
import { MobileEmojiGlyph } from "../MobileEmojiGlyph";

interface FeedbackPostControlsProps {
  item: ChatMessageDTO;
  isFeedbackChannel: boolean;
  isGuestUser: boolean;
  serverUrl?: string;
  onToggleReaction: (messageId: string, emoji: string, currentlyReacted: boolean) => void;
}

/** Inline quick-action status buttons rendered at the bottom of a feedback channel ticket post. */
export function FeedbackPostControls({
  item,
  isFeedbackChannel,
  isGuestUser,
  serverUrl,
  onToggleReaction,
}: FeedbackPostControlsProps) {
  const s = useStyles();
  if (!isFeedbackChannel || isGuestUser || !isFeedbackTicketPostMessage(item)) return null;
  const currentStatus = parseFeedbackPostStatus(item.content);
  const reactedByMe = new Set(
    (item.reactions ?? []).filter((r) => r.reactedByMe).map((r) => r.emoji),
  );

  return (
    <View style={s.wrap}>
      {FEEDBACK_CONTROL_ACTIONS.map((action) => {
        const reacted = reactedByMe.has(action.emoji);
        const active = currentStatus === action.status || reacted;
        return (
          <Pressable
            key={action.status}
            accessibilityRole="button"
            accessibilityLabel={`${action.emoji} ${action.label}`}
            accessibilityState={{ selected: active }}
            onPress={() => {
              hapticLight();
              onToggleReaction(item.id, action.emoji, reacted);
            }}
            style={({ pressed }) => [s.btn, active && s.btnActive, pressed && s.btnPressed]}
          >
            <MobileEmojiGlyph emoji={action.emoji} size={14} serverUrl={serverUrl} />
            <Text style={[s.label, active && s.labelActive]} numberOfLines={1}>
              {action.shortLabel}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  wrap: {
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
  },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.tint,
  },
  btnActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySurface,
  },
  btnPressed: {
    opacity: 0.72,
  },
  label: {
    fontSize: 11,
    fontWeight: "600",
    color: c.textSecondary,
  },
  labelActive: {
    color: c.primary,
  },
}));
