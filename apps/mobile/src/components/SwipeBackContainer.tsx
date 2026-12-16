import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import {
  Animated,
  Dimensions,
  type LayoutChangeEvent,
  PanResponder,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import {
  clampSwipeBackOffset,
  isSwipeBackIntent,
  SWIPE_BACK_EDGE_WIDTH,
  shouldCompleteSwipeBack,
} from "../lib/mobileChatTelegramHelpers";
import { useAppTheme } from "../theme";
import { hapticLight } from "../ui";

interface SwipeBackContainerProps {
  children: ReactNode;
  onBack: () => void;
  /** Disable while a nested modal/selection mode owns horizontal gestures. */
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

const EXIT_MS = 170;

/**
 * Left-edge rightward swipe-back (`x0 <= 44pt`). Restricting capture to the left edge keeps
 * horizontal scrolling inside wide code blocks, tables, and seek sliders intact.
 * The scrim and edge shadow mount only while dragging to avoid idle full-screen overdraw.
 */
export function SwipeBackContainer({
  children,
  onBack,
  enabled = true,
  style,
}: SwipeBackContainerProps) {
  const { colors } = useAppTheme();
  const translateX = useRef(new Animated.Value(0)).current;
  const widthRef = useRef(Dimensions.get("window").width);
  const [width, setWidth] = useState(widthRef.current);
  // Scrim and edge shadow cost extra passes on iOS/Android: mount them only mid-gesture.
  const [isDragging, setIsDragging] = useState(false);
  const crossedRef = useRef(false);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    widthRef.current = e.nativeEvent.layout.width || widthRef.current;
    setWidth(widthRef.current);
  }, []);

  const responder = useMemo(() => {
    const settle = (complete: boolean) => {
      if (complete) {
        // One haptic per gesture: skip it here when the threshold tick already fired during move.
        if (!crossedRef.current) hapticLight();
        Animated.timing(translateX, {
          toValue: widthRef.current,
          duration: EXIT_MS,
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (!finished) return;
          onBackRef.current();
          translateX.setValue(0);
          setIsDragging(false);
        });
        return;
      }
      Animated.spring(translateX, {
        toValue: 0,
        useNativeDriver: true,
        speed: 22,
        bounciness: 0,
      }).start(({ finished }) => {
        if (finished) setIsDragging(false);
      });
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) =>
        enabledRef.current && g.x0 <= SWIPE_BACK_EDGE_WIDTH && isSwipeBackIntent(g.dx, g.dy, g.x0),
      onPanResponderGrant: () => {
        crossedRef.current = false;
        setIsDragging(true);
      },
      onPanResponderMove: (_, g) => {
        const next = clampSwipeBackOffset(g.dx, widthRef.current);
        translateX.setValue(next);
        const crossed = shouldCompleteSwipeBack(g.dx, g.dy, g.vx, widthRef.current);
        if (crossed && !crossedRef.current) hapticLight();
        crossedRef.current = crossed;
      },
      onPanResponderRelease: (_, g) =>
        settle(shouldCompleteSwipeBack(g.dx, g.dy, g.vx, widthRef.current)),
      onPanResponderTerminate: () => settle(false),
      onPanResponderTerminationRequest: () => false,
    });
  }, [translateX]);

  const scrimOpacity = useMemo(
    () =>
      translateX.interpolate({
        inputRange: [0, width || 1],
        outputRange: [0.35, 0],
        extrapolate: "clamp",
      }),
    [translateX, width],
  );

  return (
    <View style={[styles.root, style]} onLayout={onLayout}>
      {isDragging ? (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.scrim, { opacity: scrimOpacity }]}
        />
      ) : null}
      <Animated.View
        {...responder.panHandlers}
        style={[
          styles.content,
          isDragging && styles.dragShadow,
          { backgroundColor: colors.bg, transform: [{ translateX }] },
        ]}
      >
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: "hidden" },
  scrim: { backgroundColor: "#000000" },
  content: { flex: 1 },
  dragShadow: {
    shadowColor: "#000000",
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: -3, height: 0 },
    elevation: 8,
  },
});
