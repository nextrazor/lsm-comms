import Ionicons from "@expo/vector-icons/Ionicons";
import {
  formatVideoZoomScale,
  IDENTITY_VIDEO_ZOOM,
  panVideoTransform,
  stepVideoZoom,
  toggleDoubleTapVideoZoom,
  VIDEO_ZOOM_MAX_SCALE,
  VIDEO_ZOOM_MIN_SCALE,
  VIDEO_ZOOM_SNAP_EPSILON,
  type VideoFocalPoint,
  type VideoViewportSize,
  type VideoZoomTransform,
  zoomVideoAtFocalPoint,
} from "@lsm/shared/client";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  type GestureResponderEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { RADII, TABULAR_NUMS } from "../../theme";

interface TouchPoint {
  pageX: number;
  pageY: number;
}

function getTouchPair(touches: readonly TouchPoint[]): [TouchPoint, TouchPoint] | null {
  const t0 = touches[0];
  const t1 = touches[1];
  return t0 && t1 ? [t0, t1] : null;
}

function measureTouchDistance(a: TouchPoint, b: TouchPoint): number {
  return Math.max(1, Math.hypot(b.pageX - a.pageX, b.pageY - a.pageY));
}

export function MobileZoomableVideo({
  children,
  enabled = true,
  resetKey,
  onZoomStateChange,
  onSingleTap,
  controlsBottomOffset = 10,
}: {
  children: ReactNode;
  enabled?: boolean;
  resetKey?: string;
  onZoomStateChange?: (isZoomed: boolean) => void;
  onSingleTap?: () => void;
  controlsBottomOffset?: number;
}) {
  const containerRef = useRef<View | null>(null);
  const scaleAnim = useRef(new Animated.Value(VIDEO_ZOOM_MIN_SCALE)).current;
  const txAnim = useRef(new Animated.Value(0)).current;
  const tyAnim = useRef(new Animated.Value(0)).current;

  const transformRef = useRef<VideoZoomTransform>(IDENTITY_VIDEO_ZOOM);
  const viewportRef = useRef<VideoViewportSize>({ width: 0, height: 0 });
  const boundsRef = useRef<{ x: number; y: number; width: number; height: number }>({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  });

  const [displayScale, setDisplayScale] = useState(VIDEO_ZOOM_MIN_SCALE);
  const zoomedReportedRef = useRef(false);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const onZoomChangeRef = useRef(onZoomStateChange);
  onZoomChangeRef.current = onZoomStateChange;
  const onSingleTapRef = useRef(onSingleTap);
  onSingleTapRef.current = onSingleTap;

  const lastTapRef = useRef<{ at: number; x: number; y: number }>({ at: 0, x: 0, y: 0 });
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gestureRef = useRef<{
    mode: "none" | "pan" | "pinch";
    wasPinch: boolean;
    startTransform: VideoZoomTransform;
    startDist: number;
    startFocal: VideoFocalPoint;
  }>({
    mode: "none",
    wasPinch: false,
    startTransform: IDENTITY_VIDEO_ZOOM,
    startDist: 1,
    startFocal: { x: 0, y: 0 },
  });

  const refreshBounds = useCallback(() => {
    containerRef.current?.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) {
        boundsRef.current = { x, y, width, height };
        viewportRef.current = { width, height };
      }
    });
  }, []);

  const toFocalPoint = useCallback((pageX: number, pageY: number): VideoFocalPoint => {
    const b = boundsRef.current;
    if (b.width <= 0 || b.height <= 0) return { x: 0, y: 0 };
    return {
      x: pageX - (b.x + b.width / 2),
      y: pageY - (b.y + b.height / 2),
    };
  }, []);

  const applyTransform = useCallback(
    (next: VideoZoomTransform, animate: boolean) => {
      transformRef.current = next;
      const isZoomed = next.scale > 1.03;
      setDisplayScale(next.scale);
      if (zoomedReportedRef.current !== isZoomed) {
        zoomedReportedRef.current = isZoomed;
        onZoomChangeRef.current?.(isZoomed);
      }
      if (animate) {
        Animated.parallel([
          Animated.timing(scaleAnim, {
            toValue: next.scale,
            duration: 180,
            useNativeDriver: true,
          }),
          Animated.timing(txAnim, {
            toValue: next.tx,
            duration: 180,
            useNativeDriver: true,
          }),
          Animated.timing(tyAnim, {
            toValue: next.ty,
            duration: 180,
            useNativeDriver: true,
          }),
        ]).start();
      } else {
        scaleAnim.setValue(next.scale);
        txAnim.setValue(next.tx);
        tyAnim.setValue(next.ty);
      }
    },
    [scaleAnim, txAnim, tyAnim],
  );

  const resetToken = `${resetKey ?? ""}:${enabled ? "1" : "0"}`;
  useEffect(() => {
    void resetToken;
    applyTransform(IDENTITY_VIDEO_ZOOM, false);
  }, [resetToken, applyTransform]);

  useEffect(
    () => () => {
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
    },
    [],
  );

  const handleReleaseTap = useCallback(
    (pageX: number, pageY: number) => {
      const now = Date.now();
      const prev = lastTapRef.current;
      const focal = toFocalPoint(pageX, pageY);
      const dist = Math.hypot(focal.x - prev.x, focal.y - prev.y);
      if (prev.at > 0 && now - prev.at < 280 && dist < 44) {
        if (singleTapTimerRef.current) {
          clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        lastTapRef.current = { at: 0, x: 0, y: 0 };
        const next = toggleDoubleTapVideoZoom(transformRef.current, focal, viewportRef.current);
        applyTransform(next, true);
        return;
      }
      lastTapRef.current = { at: now, x: focal.x, y: focal.y };
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = setTimeout(() => {
        singleTapTimerRef.current = null;
        if (transformRef.current.scale <= 1.03) {
          onSingleTapRef.current?.();
        }
      }, 280);
    },
    [applyTransform, toFocalPoint],
  );

  const handleTapRef = useRef(handleReleaseTap);
  handleTapRef.current = handleReleaseTap;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => Boolean(enabledRef.current),
        onStartShouldSetPanResponderCapture: (e) =>
          Boolean(enabledRef.current && e.nativeEvent.touches.length >= 2),
        onMoveShouldSetPanResponder: (_, g) =>
          Boolean(
            enabledRef.current &&
              (g.numberActiveTouches >= 2 ||
                (transformRef.current.scale > 1.03 && (Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4))),
          ),
        onMoveShouldSetPanResponderCapture: (e, g) =>
          Boolean(
            enabledRef.current && (e.nativeEvent.touches.length >= 2 || g.numberActiveTouches >= 2),
          ),
        onPanResponderTerminationRequest: () => gestureRef.current.mode === "none",
        onPanResponderGrant: (e: GestureResponderEvent) => {
          refreshBounds();
          const pair = getTouchPair(e.nativeEvent.touches);
          if (pair) {
            const [t0, t1] = pair;
            gestureRef.current = {
              mode: "pinch",
              wasPinch: true,
              startTransform: transformRef.current,
              startDist: measureTouchDistance(t0, t1),
              startFocal: toFocalPoint((t0.pageX + t1.pageX) / 2, (t0.pageY + t1.pageY) / 2),
            };
          } else {
            gestureRef.current = {
              mode: transformRef.current.scale > 1.03 ? "pan" : "none",
              wasPinch: false,
              startTransform: transformRef.current,
              startDist: 1,
              startFocal: { x: 0, y: 0 },
            };
          }
        },
        onPanResponderMove: (e, g) => {
          const pair = getTouchPair(e.nativeEvent.touches);
          if (pair) {
            const [t0, t1] = pair;
            const curDist = measureTouchDistance(t0, t1);
            const curFocal = toFocalPoint((t0.pageX + t1.pageX) / 2, (t0.pageY + t1.pageY) / 2);
            if (gestureRef.current.mode !== "pinch") {
              gestureRef.current = {
                mode: "pinch",
                wasPinch: true,
                startTransform: transformRef.current,
                startDist: curDist,
                startFocal: curFocal,
              };
              return;
            }
            const nextScale =
              gestureRef.current.startTransform.scale * (curDist / gestureRef.current.startDist);
            applyTransform(
              zoomVideoAtFocalPoint(
                gestureRef.current.startTransform,
                nextScale,
                gestureRef.current.startFocal,
                viewportRef.current,
                curFocal,
              ),
              false,
            );
            return;
          }

          if (gestureRef.current.mode === "pinch") {
            gestureRef.current = {
              mode: "pan",
              wasPinch: true,
              startTransform: {
                scale: transformRef.current.scale,
                tx: transformRef.current.tx - g.dx,
                ty: transformRef.current.ty - g.dy,
              },
              startDist: 1,
              startFocal: { x: 0, y: 0 },
            };
          }

          if (transformRef.current.scale > 1.03 || gestureRef.current.mode === "pan") {
            applyTransform(
              panVideoTransform(gestureRef.current.startTransform, g.dx, g.dy, viewportRef.current),
              false,
            );
          }
        },
        onPanResponderRelease: (e, g) => {
          const { mode, wasPinch } = gestureRef.current;
          gestureRef.current.mode = "none";
          gestureRef.current.wasPinch = false;

          if (transformRef.current.scale < VIDEO_ZOOM_SNAP_EPSILON) {
            applyTransform(IDENTITY_VIDEO_ZOOM, true);
          }

          if (!wasPinch && mode !== "pinch" && Math.hypot(g.dx, g.dy) < 8) {
            handleTapRef.current(e.nativeEvent.pageX, e.nativeEvent.pageY);
          }
        },
        onPanResponderTerminate: () => {
          gestureRef.current.mode = "none";
          gestureRef.current.wasPinch = false;
          if (transformRef.current.scale < VIDEO_ZOOM_SNAP_EPSILON) {
            applyTransform(IDENTITY_VIDEO_ZOOM, true);
          }
        },
      }),
    [applyTransform, refreshBounds, toFocalPoint],
  );

  const isZoomed = displayScale > 1.03;

  return (
    <View
      ref={containerRef}
      collapsable={false}
      onLayout={(ev) => {
        const { width, height } = ev.nativeEvent.layout;
        if (width > 0 && height > 0) {
          viewportRef.current = { width, height };
          refreshBounds();
        }
      }}
      style={s.clip}
      {...(enabled ? panResponder.panHandlers : {})}
    >
      <Animated.View
        style={[
          s.animatedLayer,
          {
            transform: [{ translateX: txAnim }, { translateY: tyAnim }, { scale: scaleAnim }],
          },
        ]}
      >
        {children}
      </Animated.View>

      {enabled && isZoomed ? (
        <View style={[s.zoomHud, { bottom: controlsBottomOffset }]}>
          <Pressable
            onPress={() =>
              applyTransform(stepVideoZoom(transformRef.current, "out", viewportRef.current), true)
            }
            disabled={displayScale <= VIDEO_ZOOM_MIN_SCALE + 0.01}
            style={s.hudBtn}
            accessibilityLabel="Уменьшить масштаб"
            testID="mobile-video-zoom-out-btn"
          >
            <Ionicons name="remove" size={16} color="#ffffff" />
          </Pressable>
          <Pressable
            onPress={() => applyTransform(IDENTITY_VIDEO_ZOOM, true)}
            style={s.hudScaleBtn}
            accessibilityLabel={`Сбросить масштаб ${formatVideoZoomScale(displayScale)}`}
            testID="mobile-video-zoom-reset-btn"
          >
            <Text style={[s.hudScaleTxt, TABULAR_NUMS]}>{formatVideoZoomScale(displayScale)}</Text>
          </Pressable>
          <Pressable
            onPress={() =>
              applyTransform(stepVideoZoom(transformRef.current, "in", viewportRef.current), true)
            }
            disabled={displayScale >= VIDEO_ZOOM_MAX_SCALE - 0.01}
            style={s.hudBtn}
            accessibilityLabel="Увеличить масштаб"
            testID="mobile-video-zoom-in-btn"
          >
            <Ionicons name="add" size={16} color="#ffffff" />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  clip: { flex: 1, width: "100%", height: "100%", overflow: "hidden", position: "relative" },
  animatedLayer: { flex: 1, width: "100%", height: "100%" },
  zoomHud: {
    position: "absolute",
    right: 10,
    zIndex: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    padding: 3,
    borderRadius: RADII.md,
    backgroundColor: "rgba(15,23,42,0.86)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.22)",
  },
  hudBtn: {
    width: 28,
    height: 28,
    borderRadius: RADII.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  hudScaleBtn: {
    minWidth: 42,
    height: 28,
    paddingHorizontal: 6,
    borderRadius: RADII.sm,
    backgroundColor: "rgba(59,130,246,0.24)",
    alignItems: "center",
    justifyContent: "center",
  },
  hudScaleTxt: { color: "#e0f2fe", fontSize: 12, fontWeight: "700" },
});
