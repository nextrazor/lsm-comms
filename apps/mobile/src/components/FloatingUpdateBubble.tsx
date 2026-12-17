import Ionicons from "@expo/vector-icons/Ionicons";
import { useMemo, useRef } from "react";
import { Animated, Dimensions, PanResponder, Pressable, Text, View } from "react-native";
import type { MobileBackgroundUpdateState } from "../hooks/useMobileAutoUpdate";
import { useAppTheme } from "../theme";
import type { ClientReleaseDTO } from "../types";
import { createThemedStyles } from "../ui";

const ORB_SIZE = 52;
const PILL_WIDTH = 148;
const PILL_HEIGHT = 40;
const RING_WIDTH = 3;
const MARGIN = 12;
const DRAG_THRESHOLD = 6;

export interface FloatingUpdateBubbleProps {
  visible: boolean;
  release: ClientReleaseDTO | null;
  state: MobileBackgroundUpdateState;
  onOpenChangelog: () => void;
  onDownload: () => void;
  onInstallOrRetry: () => void;
}

/**
 * Staged draggable floating update indicator for Mobile:
 * 1. Available: sleek pill ("Обновление" + circular download icon).
 * 2. Downloading: clean circular progress orb with percentage.
 * 3. Ready: clean circular emerald restart button.
 */
export function FloatingUpdateBubble({
  visible,
  release,
  state,
  onOpenChangelog,
  onDownload,
  onInstallOrRetry,
}: FloatingUpdateBubbleProps) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const isPill = state.phase === "available";
  const currentWidthRef = useRef(isPill ? PILL_WIDTH : ORB_SIZE);
  currentWidthRef.current = isPill ? PILL_WIDTH : ORB_SIZE;
  const currentHeightRef = useRef(isPill ? PILL_HEIGHT : ORB_SIZE);
  currentHeightRef.current = isPill ? PILL_HEIGHT : ORB_SIZE;

  const initialPos = useMemo(() => {
    const win = Dimensions.get("window");
    return {
      x: Math.max(MARGIN, win.width - PILL_WIDTH - 16),
      y: 72,
    };
  }, []);

  const pan = useRef(new Animated.ValueXY(initialPos)).current;
  const offsetRef = useRef(initialPos);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          Math.hypot(gesture.dx, gesture.dy) >= DRAG_THRESHOLD,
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
          const maxX = Math.max(MARGIN, win.width - currentWidthRef.current - MARGIN);
          const maxY = Math.max(MARGIN, win.height - currentHeightRef.current - 76);
          const nextX = Math.max(MARGIN, Math.min(maxX, offsetRef.current.x + gesture.dx));
          const nextY = Math.max(MARGIN, Math.min(maxY, offsetRef.current.y + gesture.dy));
          offsetRef.current = { x: nextX, y: nextY };
          Animated.spring(pan, {
            toValue: { x: nextX, y: nextY },
            useNativeDriver: false,
            bounciness: 4,
            speed: 24,
          }).start();
        },
      }),
    [pan],
  );

  if (!visible || !release || state.phase === "idle") return null;

  const isDownloading = state.phase === "downloading";
  const isReady = state.phase === "ready" || state.phase === "permission_needed";
  const isError = state.phase === "error";
  const clamped = Math.max(0, Math.min(100, Math.round(state.percent)));

  const rightDeg = -135 + (Math.min(clamped, 50) / 50) * 180;
  const leftDeg = -135 + (Math.max(0, clamped - 50) / 50) * 180;

  return (
    <Animated.View
      testID="mobile-update-bubble"
      style={[
        s.host,
        {
          transform: pan.getTranslateTransform(),
        },
      ]}
      {...panResponder.panHandlers}
    >
      {isPill ? (
        <View style={s.pill}>
          <Pressable
            testID="mobile-update-changelog-btn"
            onPress={onOpenChangelog}
            accessibilityRole="button"
            accessibilityLabel={`Что нового в обновлении v${release.version}`}
            style={({ pressed }) => [s.pillLabelBtn, pressed && { opacity: 0.72 }]}
          >
            <View style={s.pillDot} />
            <Text style={s.pillText} numberOfLines={1}>
              Обновление
            </Text>
          </Pressable>
          <Pressable
            testID="mobile-update-download-btn"
            onPress={onDownload}
            accessibilityRole="button"
            accessibilityLabel={`Скачать обновление v${release.version}`}
            style={({ pressed }) => [s.pillDownloadBtn, pressed && { opacity: 0.85 }]}
          >
            <Ionicons name="arrow-down" size={15} color="#fff" />
          </Pressable>
        </View>
      ) : isReady ? (
        <Pressable
          testID="mobile-update-restart-btn"
          onPress={onInstallOrRetry}
          accessibilityRole="button"
          accessibilityLabel={`Обновление v${release.version} готово — нажмите для перезапуска`}
          style={({ pressed }) => [
            s.solidOrb,
            { backgroundColor: state.deferredInstall ? colors.warning : colors.success },
            pressed && { transform: [{ scale: 0.94 }] },
          ]}
        >
          <Ionicons name="refresh" size={22} color="#fff" />
        </Pressable>
      ) : isError ? (
        <Pressable
          testID="mobile-update-retry-btn"
          onPress={onInstallOrRetry}
          accessibilityRole="button"
          accessibilityLabel={`Ошибка загрузки v${release.version} — нажмите, чтобы повторить`}
          style={({ pressed }) => [
            s.solidOrb,
            { backgroundColor: colors.danger },
            pressed && { transform: [{ scale: 0.94 }] },
          ]}
        >
          <Ionicons name="refresh" size={22} color="#fff" />
        </Pressable>
      ) : (
        <View
          accessibilityLabel={`Загрузка обновления v${release.version}: ${clamped}%`}
          style={s.progressOrb}
        >
          <View pointerEvents="none" style={s.trackRing} />
          {isDownloading && clamped > 0 ? (
            <>
              <View pointerEvents="none" style={s.rightHalf}>
                <View
                  style={[
                    s.rightArc,
                    {
                      borderTopColor: colors.primary,
                      borderRightColor: colors.primary,
                      transform: [{ rotate: `${rightDeg}deg` }],
                    },
                  ]}
                />
              </View>
              {clamped > 50 ? (
                <View pointerEvents="none" style={s.leftHalf}>
                  <View
                    style={[
                      s.leftArc,
                      {
                        borderBottomColor: colors.primary,
                        borderLeftColor: colors.primary,
                        transform: [{ rotate: `${leftDeg}deg` }],
                      },
                    ]}
                  />
                </View>
              ) : null}
            </>
          ) : null}
          <Text testID="mobile-update-bubble-percent" style={s.percentTxt}>
            {clamped}%
          </Text>
        </View>
      )}
    </Animated.View>
  );
}

const HALF = ORB_SIZE / 2;

const useStyles = createThemedStyles((colors) => ({
  host: {
    position: "absolute",
    top: 0,
    left: 0,
    zIndex: 90,
  },
  pill: {
    height: PILL_HEIGHT,
    borderRadius: PILL_HEIGHT / 2,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 14,
    paddingRight: 6,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.surfaceBorderStrong,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 10,
  },
  pillLabelBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingVertical: 4,
  },
  pillDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.primary,
  },
  pillText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "600",
  },
  pillDownloadBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  solidOrb: {
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: HALF,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 12,
  },
  progressOrb: {
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: HALF,
    backgroundColor: colors.surfaceElevated,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 12,
  },
  trackRing: {
    position: "absolute",
    inset: 0,
    borderRadius: HALF,
    borderWidth: RING_WIDTH,
    borderColor: colors.surfaceBorderStrong,
    opacity: 0.45,
  },
  rightHalf: {
    position: "absolute",
    top: 0,
    right: 0,
    width: HALF,
    height: ORB_SIZE,
    overflow: "hidden",
  },
  rightArc: {
    position: "absolute",
    top: 0,
    right: 0,
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: HALF,
    borderWidth: RING_WIDTH,
    borderColor: "transparent",
  },
  leftHalf: {
    position: "absolute",
    top: 0,
    left: 0,
    width: HALF,
    height: ORB_SIZE,
    overflow: "hidden",
  },
  leftArc: {
    position: "absolute",
    top: 0,
    left: 0,
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: HALF,
    borderWidth: RING_WIDTH,
    borderColor: "transparent",
  },
  percentTxt: {
    color: colors.text,
    fontSize: 12.5,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
}));
