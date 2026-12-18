import Ionicons from "@expo/vector-icons/Ionicons";
import {
  resolveMobileUpdateBubbleStage,
  UPDATE_BUBBLE_ORB_SIZE,
  type UpdateBubbleStage,
} from "@lsm/shared/client";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { useFloatingUpdateBubbleMotion } from "../hooks/useFloatingUpdateBubbleMotion";
import type { MobileBackgroundUpdateState } from "../hooks/useMobileAutoUpdate";
import { useAppTheme } from "../theme";
import type { ClientReleaseDTO } from "../types";
import { createThemedStyles } from "../ui";

const ORB_SIZE = UPDATE_BUBBLE_ORB_SIZE;
const HALF = ORB_SIZE / 2;
const RING_WIDTH = 3;

export interface FloatingUpdateBubbleProps {
  visible: boolean;
  release: ClientReleaseDTO | null;
  state: MobileBackgroundUpdateState;
  onOpenChangelog: () => void;
  onDownload: () => void;
  onInstallOrRetry: () => void;
}

/**
 * Staged draggable floating update indicator for Mobile with spring morphing:
 * 1. Available: sleek pill ("Обновление" + circular download icon).
 * 2. Downloading: concentric circular progress orb with smooth arc sweep.
 * 3. Ready / Deferred / Error: solid circular action orb with ripple or shake feedback.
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

  const stage: UpdateBubbleStage | null =
    visible && release ? resolveMobileUpdateBubbleStage(state.phase, state.deferredInstall) : null;
  const clamped = Math.max(0, Math.min(100, Math.round(state.percent)));
  const motion = useFloatingUpdateBubbleMotion(stage, clamped);

  if (!stage || !release) return null;

  const isPill = stage === "pill";
  const isDownloading = stage === "downloading";
  const isReady = stage === "ready" || stage === "deferred";
  const isError = stage === "error";

  const solidFillColor =
    motion.solidTone === "danger"
      ? colors.danger
      : motion.solidTone === "warning"
        ? colors.warning
        : colors.success;
  const rippleColor = motion.rippleTone === "warning" ? colors.warning : colors.success;

  return (
    <Animated.View
      testID="mobile-update-bubble"
      style={[
        s.host,
        {
          transform: motion.pan.getTranslateTransform(),
        },
      ]}
      {...motion.panHandlers}
    >
      <Animated.View
        style={{
          opacity: motion.enterAnim,
          transform: [
            { translateX: motion.shakeAnim },
            { translateY: motion.enterTranslateY },
            { scale: motion.combinedScale },
          ],
        }}
      >
        {motion.rippleTone ? (
          <Animated.View
            pointerEvents="none"
            style={[
              s.rippleRing,
              {
                borderColor: rippleColor,
                opacity: motion.rippleOpacity,
                transform: [{ scale: motion.rippleScale }],
              },
            ]}
          />
        ) : null}

        <Animated.View
          style={[
            s.shellShadow,
            {
              width: motion.widthAnim,
              height: motion.heightAnim,
              borderRadius: motion.radiusAnim,
            },
          ]}
        >
          <Animated.View style={[s.shellClip, { borderRadius: motion.radiusAnim }]}>
            <Animated.View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                {
                  backgroundColor: solidFillColor,
                  opacity: motion.solidFillAnim,
                },
              ]}
            />

            {isPill ? (
              <Animated.View
                style={[
                  s.pillInner,
                  {
                    opacity: motion.contentAnim,
                    transform: [{ scale: motion.contentScale }],
                  },
                ]}
              >
                <Pressable
                  testID="mobile-update-changelog-btn"
                  onPress={onOpenChangelog}
                  accessibilityRole="button"
                  accessibilityLabel={`Что нового в обновлении v${release.version}`}
                  style={({ pressed }) => [s.pillLabelBtn, pressed && { opacity: 0.72 }]}
                >
                  <Animated.View style={[s.pillDot, { opacity: motion.dotPulseAnim }]} />
                  <Text style={s.pillText} numberOfLines={1}>
                    Обновление
                  </Text>
                </Pressable>
                <Pressable
                  testID="mobile-update-download-btn"
                  onPress={onDownload}
                  accessibilityRole="button"
                  accessibilityLabel={`Скачать обновление v${release.version}`}
                  style={({ pressed }) => [
                    s.pillDownloadBtn,
                    pressed && { transform: [{ scale: 0.92 }] },
                  ]}
                >
                  <Ionicons name="arrow-down" size={15} color="#fff" />
                </Pressable>
              </Animated.View>
            ) : isReady ? (
              <Pressable
                testID="mobile-update-restart-btn"
                onPress={onInstallOrRetry}
                accessibilityRole="button"
                accessibilityLabel={`Обновление v${release.version} готово — нажмите для перезапуска`}
                style={({ pressed }) => [s.orbFill, pressed && { transform: [{ scale: 0.92 }] }]}
              >
                <Animated.View
                  style={{
                    opacity: motion.contentAnim,
                    transform: [{ scale: motion.contentScale }, { rotate: motion.readyRotate }],
                  }}
                >
                  <Ionicons name="refresh" size={22} color="#fff" />
                </Animated.View>
              </Pressable>
            ) : isError ? (
              <Pressable
                testID="mobile-update-retry-btn"
                onPress={onInstallOrRetry}
                accessibilityRole="button"
                accessibilityLabel={`Ошибка загрузки v${release.version} — нажмите, чтобы повторить`}
                style={({ pressed }) => [s.orbFill, pressed && { transform: [{ scale: 0.92 }] }]}
              >
                <Animated.View
                  style={{
                    opacity: motion.contentAnim,
                    transform: [{ scale: motion.contentScale }],
                  }}
                >
                  <Ionicons name="refresh" size={22} color="#fff" />
                </Animated.View>
              </Pressable>
            ) : (
              <View
                accessibilityLabel={`Загрузка обновления v${release.version}: ${clamped}%`}
                style={s.orbFill}
              >
                <Animated.View
                  pointerEvents="none"
                  style={[
                    s.ringLayer,
                    {
                      opacity: motion.contentAnim,
                      transform: [{ scale: motion.contentScale }],
                    },
                  ]}
                >
                  <View pointerEvents="none" style={s.trackRing} />
                  {isDownloading && clamped > 0 ? (
                    <>
                      <View pointerEvents="none" style={s.rightHalf}>
                        <Animated.View
                          style={[
                            s.rightArc,
                            {
                              borderTopColor: colors.primary,
                              borderRightColor: colors.primary,
                              transform: [{ rotate: motion.rightDeg }],
                            },
                          ]}
                        />
                      </View>
                      <Animated.View
                        pointerEvents="none"
                        style={[s.leftHalf, { opacity: motion.leftOpacity }]}
                      >
                        <Animated.View
                          style={[
                            s.leftArc,
                            {
                              borderBottomColor: colors.primary,
                              borderLeftColor: colors.primary,
                              transform: [{ rotate: motion.leftDeg }],
                            },
                          ]}
                        />
                      </Animated.View>
                    </>
                  ) : null}
                </Animated.View>
                <Animated.Text
                  testID="mobile-update-bubble-percent"
                  style={[
                    s.percentTxt,
                    {
                      opacity: motion.contentAnim,
                      transform: [{ scale: motion.contentScale }],
                    },
                  ]}
                >
                  {clamped}%
                </Animated.Text>
              </View>
            )}
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  host: {
    position: "absolute",
    top: 0,
    left: 0,
    zIndex: 90,
  },
  rippleRing: {
    position: "absolute",
    top: 0,
    left: 0,
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: HALF,
    borderWidth: 2,
  },
  shellShadow: {
    backgroundColor: colors.surfaceElevated,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 11,
  },
  shellClip: {
    flex: 1,
    overflow: "hidden",
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.surfaceBorderStrong,
  },
  pillInner: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingLeft: 14,
    paddingRight: 6,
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
  orbFill: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  ringLayer: {
    position: "absolute",
    width: ORB_SIZE,
    height: ORB_SIZE,
    alignItems: "center",
    justifyContent: "center",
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
