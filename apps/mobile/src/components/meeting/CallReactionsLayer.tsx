import { useEffect, useRef } from "react";
import { Animated, Easing, Text, View } from "react-native";
import type { FloatingReactionItem } from "../../hooks/useMeetingSession";
import { createThemedStyles } from "../../ui";
import { MobileEmojiGlyph } from "../MobileEmojiGlyph";

function FloatingReactionBubble({ item }: { item: FloatingReactionItem }) {
  const s = useStyles();
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: 1,
      duration: 3100,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [anim]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        s.bubble,
        {
          left: `${Math.round(item.leftPercent)}%`,
          transform: [
            {
              translateY: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, -240],
              }),
            },
            {
              scale: anim.interpolate({
                inputRange: [0, 0.2, 0.85, 1],
                outputRange: [0.6, 1.15, 1, 0.8],
              }),
            },
          ],
          opacity: anim.interpolate({
            inputRange: [0, 0.15, 0.78, 1],
            outputRange: [0, 1, 1, 0],
          }),
        },
      ]}
    >
      <MobileEmojiGlyph emoji={item.emoji} size={42} animated />
      <Text style={s.sender} numberOfLines={1}>
        {item.senderName}
      </Text>
    </Animated.View>
  );
}

export function CallReactionsLayer({ reactions }: { reactions: FloatingReactionItem[] }) {
  const s = useStyles();
  if (reactions.length === 0) return null;

  return (
    <View pointerEvents="none" style={s.layer}>
      {reactions.map((r) => (
        <FloatingReactionBubble key={r.id} item={r} />
      ))}
    </View>
  );
}

const useStyles = createThemedStyles(() => ({
  layer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 92,
    height: 260,
    zIndex: 40,
  },
  bubble: {
    position: "absolute",
    bottom: 0,
    alignItems: "center",
    marginLeft: -28,
  },
  emoji: { fontSize: 30 },
  sender: {
    color: "#ffffff",
    fontSize: 10,
    fontWeight: "700",
    backgroundColor: "rgba(15,23,42,0.72)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    maxWidth: 96,
    overflow: "hidden",
  },
}));
