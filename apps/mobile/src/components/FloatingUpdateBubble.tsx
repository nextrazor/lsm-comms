import Ionicons from "@expo/vector-icons/Ionicons";
import { useMemo, useRef } from "react";
import { Animated, Dimensions, PanResponder, Text, View } from "react-native";
import type { MobileBackgroundUpdateState } from "../hooks/useMobileAutoUpdate";
import { useAppTheme } from "../theme";
import type { ClientReleaseDTO } from "../types";
import { createThemedStyles } from "../ui";

const BUBBLE_SIZE = 56;
const RING_WIDTH = 3;
const MARGIN = 12;
const DRAG_THRESHOLD = 6;

export interface FloatingUpdateBubbleProps {
  visible: boolean;
  release: ClientReleaseDTO | null;
  state: MobileBackgroundUpdateState;
  onPress: () => void;
}

/**
 * Draggable circular floating update indicator for Mobile.
 * Displays download progress (%) in the background and switches to a restart icon
 * once the APK is verified and ready to install on tap.
 */
export function FloatingUpdateBubble({
  visible,
  release,
  state,
  onPress,
}: FloatingUpdateBubbleProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const initialPos = useMemo(() => {
    const win = Dimensions.get("window");
    return {
      x: Math.max(MARGIN, win.width - BUBBLE_SIZE - 16),
      y: 72,
    };
  }, []);

  const pan = useRef(new Animated.ValueXY(initialPos)).current;
  const offsetRef = useRef(initialPos);
  const onPressRef = useRef(onPress);
  onPressRef.current = onPress;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          pan.setOffset(offsetRef.current);
          pan.setValue({ x: 0, y: 0 });
        },
        onPanResponderMove: (_evt, gesture) => {
          pan.setValue({ x: gesture.dx, y: gesture.dy });
        },
        onPanResponderRelease: (_evt, gesture) => {
          pan.flattenOffset();
          const win = Dimensions.get("window");
          const maxX = Math.max(MARGIN, win.width - BUBBLE_SIZE - MARGIN);
          const maxY = Math.max(MARGIN, win.height - BUBBLE_SIZE - 76);
          const nextX = Math.max(MARGIN, Math.min(maxX, offsetRef.current.x + gesture.dx));
          const nextY = Math.max(MARGIN, Math.min(maxY, offsetRef.current.y + gesture.dy));
          offsetRef.current = { x: nextX, y: nextY };
          Animated.spring(pan, {
            toValue: { x: nextX, y: nextY },
            useNativeDriver: false,
            bounciness: 4,
            speed: 24,
          }).start();
          if (Math.hypot(gesture.dx, gesture.dy) < DRAG_THRESHOLD) {
            onPressRef.current();
          }
        },
      }),
    [pan],
  );

  if (!visible || !release || state.phase === "idle") return null;

  const isDownloading = state.phase === "downloading";
  const isReady = state.phase === "ready" || state.phase === "permission_needed";
  const isError = state.phase === "error";
  const clamped = Math.max(0, Math.min(100, Math.round(state.percent)));
  const ringPercent = isReady ? 100 : isDownloading ? clamped : 0;

  const ringColor = isReady
    ? state.deferredInstall
      ? colors.warning
      : colors.success
    : isError
      ? colors.danger
      : colors.primary;

  const rightDeg = -135 + (Math.min(ringPercent, 50) / 50) * 180;
  const leftDeg = -135 + (Math.max(0, ringPercent - 50) / 50) * 180;

  const accessibilityLabel = isDownloading
    ? `Загрузка обновления v${release.version}: ${clamped}%`
    : isReady
      ? `Обновление v${release.version} готово — нажмите для установки и перезапуска`
      : isError
        ? `Ошибка загрузки обновления v${release.version} — нажмите для повтора`
        : `Доступно обновление v${release.version}`;

  return (
    <Animated.View
      testID="mobile-update-bubble"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[
        s.container,
        {
          borderColor: ringColor,
          transform: pan.getTranslateTransform(),
        },
      ]}
      {...panResponder.panHandlers}
    >
      <View pointerEvents="none" style={s.trackRing} />
      {ringPercent > 0 ? (
        <>
          <View pointerEvents="none" style={s.rightHalf}>
            <View
              style={[
                s.rightArc,
                {
                  borderTopColor: ringColor,
                  borderRightColor: ringColor,
                  transform: [{ rotate: `${rightDeg}deg` }],
                },
              ]}
            />
          </View>
          {ringPercent > 50 ? (
            <View pointerEvents="none" style={s.leftHalf}>
              <View
                style={[
                  s.leftArc,
                  {
                    borderBottomColor: ringColor,
                    borderLeftColor: ringColor,
                    transform: [{ rotate: `${leftDeg}deg` }],
                  },
                ]}
              />
            </View>
          ) : null}
        </>
      ) : null}

      {isDownloading ? (
        <Text testID="mobile-update-bubble-percent" style={s.percentTxt}>
          {clamped}%
        </Text>
      ) : isReady ? (
        <Ionicons name="refresh" size={22} color={ringColor} />
      ) : isError ? (
        <Ionicons name="alert-circle-outline" size={22} color={colors.danger} />
      ) : (
        <Ionicons name="cloud-download-outline" size={22} color={colors.primary} />
      )}
    </Animated.View>
  );
}

const HALF = BUBBLE_SIZE / 2;

const useStyles = createThemedStyles((colors) => ({
  container: {
    position: "absolute",
    top: 0,
    left: 0,
    zIndex: 90,
    width: BUBBLE_SIZE,
    height: BUBBLE_SIZE,
    borderRadius: HALF,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 12,
  },
  trackRing: {
    position: "absolute",
    inset: 0,
    borderRadius: HALF,
    borderWidth: RING_WIDTH,
    borderColor: colors.surfaceBorderStrong,
    opacity: 0.35,
  },
  rightHalf: {
    position: "absolute",
    top: 0,
    right: 0,
    width: HALF,
    height: BUBBLE_SIZE,
    overflow: "hidden",
  },
  rightArc: {
    position: "absolute",
    top: 0,
    right: 0,
    width: BUBBLE_SIZE,
    height: BUBBLE_SIZE,
    borderRadius: HALF,
    borderWidth: RING_WIDTH,
    borderColor: "transparent",
  },
  leftHalf: {
    position: "absolute",
    top: 0,
    left: 0,
    width: HALF,
    height: BUBBLE_SIZE,
    overflow: "hidden",
  },
  leftArc: {
    position: "absolute",
    top: 0,
    left: 0,
    width: BUBBLE_SIZE,
    height: BUBBLE_SIZE,
    borderRadius: HALF,
    borderWidth: RING_WIDTH,
    borderColor: "transparent",
  },
  percentTxt: {
    color: colors.text,
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
}));
