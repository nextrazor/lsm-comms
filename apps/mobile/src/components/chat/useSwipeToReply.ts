import {
  clampSwipeReplyOffset,
  classifyTouchAxis,
  shouldCommitSwipeReply,
} from "@lsm/shared/client";
import { useMemo, useRef } from "react";
import { Animated, PanResponder } from "react-native";
import { SWIPE_REPLY_ICON_RANGE } from "../../lib/mobileChatTelegramHelpers";
import { hapticLight } from "../../ui";

/**
 * Telegram-style swipe-to-reply: every bubble is pulled LEFT (`dx < 0`), so it never collides
 * with the left-edge swipe-back gesture. PanResponder + Animated (native driver); the horizontal
 * lock keeps the vertical FlatList scroll untouched and `onReply` fires on release past threshold.
 */
export function useSwipeToReply(opts: { enabled: boolean; onReply: () => void }) {
  const translateX = useRef(new Animated.Value(0)).current;
  const crossedRef = useRef(false);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const panHandlers = useMemo(() => {
    const reset = () =>
      Animated.spring(translateX, {
        toValue: 0,
        useNativeDriver: true,
        speed: 24,
        bounciness: 0,
      }).start();
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        optsRef.current.enabled && g.dx < 0 && classifyTouchAxis(g.dx, g.dy) === "horizontal",
      onPanResponderGrant: () => {
        crossedRef.current = false;
      },
      onPanResponderMove: (_, g) => {
        const offset = clampSwipeReplyOffset(g.dx);
        translateX.setValue(offset);
        const crossed = shouldCommitSwipeReply(offset);
        if (crossed && !crossedRef.current) hapticLight();
        crossedRef.current = crossed;
      },
      onPanResponderRelease: (_, g) => {
        const triggered = shouldCommitSwipeReply(clampSwipeReplyOffset(g.dx));
        reset();
        if (triggered) optsRef.current.onReply();
      },
      onPanResponderTerminate: reset,
      onPanResponderTerminationRequest: () => false,
    }).panHandlers;
  }, [translateX]);

  // Interpolations are derived once per Animated.Value instead of on every bubble re-render.
  const { iconOpacity, iconScale } = useMemo(
    () => ({
      iconOpacity: translateX.interpolate({
        inputRange: [...SWIPE_REPLY_ICON_RANGE],
        outputRange: [1, 0],
        extrapolate: "clamp",
      }),
      iconScale: translateX.interpolate({
        inputRange: [...SWIPE_REPLY_ICON_RANGE],
        outputRange: [1, 0.4],
        extrapolate: "clamp",
      }),
    }),
    [translateX],
  );

  return { translateX, panHandlers, iconOpacity, iconScale };
}
