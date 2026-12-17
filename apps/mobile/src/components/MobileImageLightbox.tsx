import { File, Paths } from "expo-file-system";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Image,
  Modal,
  PanResponder,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  clampPanOffset,
  computeChromeSafeHeight,
  computeDoubleTapZoomTarget,
  computeFittedImageSize,
  computePanBounds,
  computePinchTransform,
  computeSteppedZoomScale,
  computeTouchDistance,
  LIGHTBOX_DOUBLE_TAP_SCALE,
  LIGHTBOX_MIN_SCALE,
  type LightboxMediaItem,
} from "../lib/imageLightboxMath";
import { downloadAndShareRemoteFile } from "../lib/mobileFileShare";
import { LightboxChrome, LightboxErrorOverlay } from "./chat/LightboxChrome";

export type { LightboxMediaItem };

export interface MobileImageLightboxProps {
  visible: boolean;
  /** Gallery items (preferred for multi-image swipe navigation). */
  items?: LightboxMediaItem[];
  initialIndex?: number;
  /** Legacy single-image props kept compatible with standalone callers like MailInviteCard. */
  imageUrl?: string | null;
  fileName?: string | null;
  onClose: () => void;
}

function cleanupShareCacheFiles(): void {
  try {
    for (const entry of Paths.cache.list()) {
      if (entry instanceof File && entry.name.startsWith("share-") && entry.exists) entry.delete();
    }
  } catch {
    /* ignore */
  }
}

export function MobileImageLightbox({
  visible,
  items,
  initialIndex = 0,
  imageUrl,
  fileName,
  onClose,
}: MobileImageLightboxProps) {
  const insets = useSafeAreaInsets();
  const { width: viewportW, height: viewportH } = useWindowDimensions();

  const resolvedItems = useMemo<LightboxMediaItem[]>(() => {
    if (items && items.length > 0) return items;
    if (imageUrl) return [{ url: imageUrl, title: fileName || "Изображение" }];
    return [];
  }, [fileName, imageUrl, items]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState({ width: viewportW, height: viewportH * 0.78 });

  const scaleAnim = useRef(new Animated.Value(1)).current;
  const txAnim = useRef(new Animated.Value(0)).current;
  const tyAnim = useRef(new Animated.Value(0)).current;
  const dismissYAnim = useRef(new Animated.Value(0)).current;

  const transformRef = useRef({ scale: 1, tx: 0, ty: 0 });
  const gestureRef = useRef<{
    mode: "none" | "pan" | "pinch" | "swipe" | "dismiss";
    startScale: number;
    startTx: number;
    startTy: number;
    startDist: number;
  }>({ mode: "none", startScale: 1, startTx: 0, startTy: 0, startDist: 0 });

  const lastTapRef = useRef<{ at: number; x: number; y: number }>({ at: 0, x: 0, y: 0 });
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stageW = Math.max(1, viewportW);
  const stageH = Math.max(1, viewportH - insets.top - insets.bottom);
  const fitStageH = computeChromeSafeHeight(stageH);
  const fittedSize = useMemo(
    () => computeFittedImageSize(naturalSize.width, naturalSize.height, stageW, fitStageH),
    [fitStageH, naturalSize.height, naturalSize.width, stageW],
  );

  const stageSizeRef = useRef({
    w: stageW,
    h: fitStageH,
    baseW: fittedSize.width,
    baseH: fittedSize.height,
    topOffset: (stageH - fitStageH) / 2,
  });
  stageSizeRef.current = {
    w: stageW,
    h: fitStageH,
    baseW: fittedSize.width,
    baseH: fittedSize.height,
    topOffset: (stageH - fitStageH) / 2,
  };

  const activeItem = resolvedItems[activeIndex] ?? null;

  const applyTransform = useCallback(
    (next: { scale: number; tx: number; ty: number }, animated: boolean) => {
      transformRef.current = next;
      setZoomed(next.scale > 1.05);
      const rounded = Math.round(next.scale * 10) / 10;
      setZoomScale((prev) => (prev === rounded ? prev : rounded));
      if (animated) {
        Animated.parallel([
          Animated.spring(scaleAnim, {
            toValue: next.scale,
            useNativeDriver: true,
            speed: 24,
            bounciness: 0,
          }),
          Animated.spring(txAnim, {
            toValue: next.tx,
            useNativeDriver: true,
            speed: 24,
            bounciness: 0,
          }),
          Animated.spring(tyAnim, {
            toValue: next.ty,
            useNativeDriver: true,
            speed: 24,
            bounciness: 0,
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

  const resetZoomAndDismiss = useCallback(
    (animated = false) => {
      dismissYAnim.setValue(0);
      applyTransform({ scale: LIGHTBOX_MIN_SCALE, tx: 0, ty: 0 }, animated);
    },
    [applyTransform, dismissYAnim],
  );

  useEffect(() => {
    if (!visible) {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      resetZoomAndDismiss(false);
      setStatusMsg(null);
      setSharing(false);
      setChromeVisible(true);
      cleanupShareCacheFiles();
      return;
    }
    const clampedIdx = Math.max(0, Math.min(initialIndex, Math.max(0, resolvedItems.length - 1)));
    setActiveIndex(clampedIdx);
    setChromeVisible(true);
    setStatusMsg(null);
    resetZoomAndDismiss(false);
  }, [initialIndex, resetZoomAndDismiss, resolvedItems.length, visible]);

  useEffect(() => {
    if (!activeItem?.url) return;
    setLoading(true);
    setLoadError(false);
    setNaturalSize({ width: stageW, height: stageH * 0.78 });
    resetZoomAndDismiss(false);
  }, [activeItem?.url, resetZoomAndDismiss, stageH, stageW]);

  useEffect(
    () => () => {
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      cleanupShareCacheFiles();
    },
    [],
  );

  const stepIndex = useCallback(
    (delta: -1 | 1) => {
      setActiveIndex((prev) => {
        const next = prev + delta;
        if (next < 0 || next >= resolvedItems.length) return prev;
        return next;
      });
    },
    [resolvedItems.length],
  );

  const stepIndexRef = useRef(stepIndex);
  stepIndexRef.current = stepIndex;
  const itemCountRef = useRef(resolvedItems.length);
  itemCountRef.current = resolvedItems.length;
  const activeIdxRef = useRef(activeIndex);
  activeIdxRef.current = activeIndex;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const handleTap = useCallback(
    (tapX: number, tapY: number) => {
      const now = Date.now();
      const prev = lastTapRef.current;
      const dist = Math.hypot(tapX - prev.x, tapY - prev.y);
      if (prev.at > 0 && now - prev.at < 280 && dist < 44) {
        if (singleTapTimerRef.current) {
          clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        lastTapRef.current = { at: 0, x: 0, y: 0 };
        const { w, h, baseW, baseH, topOffset } = stageSizeRef.current;
        const target = computeDoubleTapZoomTarget(
          tapX,
          tapY - insets.top - topOffset,
          baseW,
          baseH,
          w,
          h,
          transformRef.current.scale,
          LIGHTBOX_DOUBLE_TAP_SCALE,
        );
        applyTransform(target, true);
        return;
      }
      lastTapRef.current = { at: now, x: tapX, y: tapY };
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = setTimeout(() => {
        singleTapTimerRef.current = null;
        setChromeVisible((c) => !c);
      }, 280);
    },
    [applyTransform, insets.top],
  );

  const handleTapRef = useRef(handleTap);
  handleTapRef.current = handleTap;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: (e) => e.nativeEvent.touches.length >= 2,
        onMoveShouldSetPanResponder: (_, g) =>
          g.numberActiveTouches >= 2 || Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4,
        onMoveShouldSetPanResponderCapture: (e, g) =>
          e.nativeEvent.touches.length >= 2 || g.numberActiveTouches >= 2,
        onPanResponderGrant: (e) => {
          const touches = e.nativeEvent.touches;
          if (touches.length >= 2) {
            gestureRef.current = {
              mode: "pinch",
              startScale: transformRef.current.scale,
              startTx: transformRef.current.tx,
              startTy: transformRef.current.ty,
              startDist: computeTouchDistance(touches),
            };
          } else {
            gestureRef.current = {
              mode: transformRef.current.scale > 1.03 ? "pan" : "none",
              startScale: transformRef.current.scale,
              startTx: transformRef.current.tx,
              startTy: transformRef.current.ty,
              startDist: 0,
            };
          }
        },
        onPanResponderMove: (e, g) => {
          const touches = e.nativeEvent.touches;
          const { w, h, baseW, baseH } = stageSizeRef.current;
          if (touches.length >= 2) {
            const curDist = computeTouchDistance(touches);
            if (gestureRef.current.mode !== "pinch") {
              gestureRef.current = {
                mode: "pinch",
                startScale: transformRef.current.scale,
                startTx: transformRef.current.tx,
                startTy: transformRef.current.ty,
                startDist: curDist,
              };
              return;
            }
            const next = computePinchTransform(
              gestureRef.current.startScale,
              gestureRef.current.startTx,
              gestureRef.current.startTy,
              gestureRef.current.startDist,
              curDist,
              baseW,
              baseH,
              w,
              h,
            );
            applyTransform(next, false);
            return;
          }

          if (gestureRef.current.mode === "pinch") {
            gestureRef.current = {
              mode: "pan",
              startScale: transformRef.current.scale,
              startTx: transformRef.current.tx - g.dx,
              startTy: transformRef.current.ty - g.dy,
              startDist: 0,
            };
          }

          if (transformRef.current.scale > 1.03 || gestureRef.current.mode === "pan") {
            const bounds = computePanBounds(baseW, baseH, w, h, transformRef.current.scale);
            const clamped = clampPanOffset(
              gestureRef.current.startTx + g.dx,
              gestureRef.current.startTy + g.dy,
              bounds,
            );
            applyTransform(
              { scale: transformRef.current.scale, tx: clamped.tx, ty: clamped.ty },
              false,
            );
            return;
          }

          if (gestureRef.current.mode === "none") {
            if (Math.abs(g.dy) > Math.abs(g.dx) * 1.2 && g.dy > 8) {
              gestureRef.current.mode = "dismiss";
            } else if (Math.abs(g.dx) > 10 && itemCountRef.current > 1) {
              gestureRef.current.mode = "swipe";
            }
          }

          if (gestureRef.current.mode === "dismiss") {
            dismissYAnim.setValue(Math.max(0, g.dy));
          } else if (gestureRef.current.mode === "swipe") {
            const atStart = activeIdxRef.current === 0 && g.dx > 0;
            const atEnd = activeIdxRef.current >= itemCountRef.current - 1 && g.dx < 0;
            txAnim.setValue(atStart || atEnd ? g.dx * 0.25 : g.dx * 0.65);
          }
        },
        onPanResponderRelease: (e, g) => {
          const mode = gestureRef.current.mode;
          gestureRef.current.mode = "none";

          if (mode === "pinch") {
            if (transformRef.current.scale <= 1.04) {
              resetZoomAndDismiss(true);
            }
            return;
          }
          if (mode === "dismiss") {
            if (g.dy > 110 || g.vy > 0.7) {
              Animated.timing(dismissYAnim, {
                toValue: stageSizeRef.current.h,
                duration: 160,
                useNativeDriver: true,
              }).start(() => onCloseRef.current());
            } else {
              Animated.spring(dismissYAnim, {
                toValue: 0,
                useNativeDriver: true,
                speed: 22,
                bounciness: 0,
              }).start();
            }
            return;
          }
          if (mode === "swipe") {
            Animated.spring(txAnim, {
              toValue: 0,
              useNativeDriver: true,
              speed: 24,
              bounciness: 0,
            }).start();
            if (g.dx < -55 || g.vx < -0.5) stepIndexRef.current(1);
            else if (g.dx > 55 || g.vx > 0.5) stepIndexRef.current(-1);
            return;
          }
          if (Math.abs(g.dx) < 8 && Math.abs(g.dy) < 8) {
            handleTapRef.current(e.nativeEvent.pageX, e.nativeEvent.pageY);
          }
        },
        onPanResponderTerminate: () => {
          gestureRef.current.mode = "none";
          if (transformRef.current.scale <= 1.04) resetZoomAndDismiss(true);
          else {
            Animated.spring(dismissYAnim, {
              toValue: 0,
              useNativeDriver: true,
            }).start();
          }
        },
      }),
    [applyTransform, dismissYAnim, resetZoomAndDismiss, txAnim],
  );

  const toggleButtonZoom = () => {
    const { w, h, baseW, baseH } = stageSizeRef.current;
    const next = computeDoubleTapZoomTarget(
      w / 2,
      h / 2,
      baseW,
      baseH,
      w,
      h,
      transformRef.current.scale,
      LIGHTBOX_DOUBLE_TAP_SCALE,
    );
    applyTransform(next, true);
  };

  const handleStepZoom = (delta: -1 | 1) => {
    const cur = transformRef.current;
    const nextScale = computeSteppedZoomScale(cur.scale, delta);
    if (nextScale <= LIGHTBOX_MIN_SCALE) {
      resetZoomAndDismiss(true);
      return;
    }
    const { w, h, baseW, baseH } = stageSizeRef.current;
    const ratio = cur.scale > 0 ? nextScale / cur.scale : 1;
    const clamped = clampPanOffset(
      cur.tx * ratio,
      cur.ty * ratio,
      computePanBounds(baseW, baseH, w, h, nextScale),
    );
    applyTransform({ scale: nextScale, tx: clamped.tx, ty: clamped.ty }, true);
  };

  const handleShareOrSave = async () => {
    const targetUrl = activeItem?.url;
    const targetName = activeItem?.title;
    if (!targetUrl || sharing) return;
    setSharing(true);
    setStatusMsg(null);
    try {
      await downloadAndShareRemoteFile(targetUrl, targetName || "image.jpg", {
        cachePrefix: "share-",
      });
    } catch {
      setStatusMsg("Не удалось сохранить или поделиться изображением");
    } finally {
      setSharing(false);
    }
  };

  const backdropOpacity = dismissYAnim.interpolate({
    inputRange: [0, 260],
    outputRange: [1, 0.35],
    extrapolate: "clamp",
  });

  return (
    <>
      {visible ? <StatusBar style="light" /> : null}
      <Modal
        visible={visible}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={onClose}
      >
        <View style={styles.root}>
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.backdrop, { opacity: backdropOpacity }]}
          />
          <Animated.View
            {...panResponder.panHandlers}
            style={[
              styles.stage,
              {
                paddingTop: insets.top,
                paddingBottom: insets.bottom,
                transform: [{ translateY: dismissYAnim }],
              },
            ]}
          >
            {activeItem ? (
              <Animated.View
                style={[
                  styles.imageWrap,
                  {
                    width: fittedSize.width,
                    height: fittedSize.height,
                    transform: [
                      { translateX: txAnim },
                      { translateY: tyAnim },
                      { scale: scaleAnim },
                    ],
                  },
                ]}
              >
                <Image
                  key={`${activeItem.url}:${reloadNonce}`}
                  source={{ uri: activeItem.url }}
                  style={{ width: fittedSize.width, height: fittedSize.height }}
                  resizeMode="contain"
                  onLoad={(e) => {
                    const src = e.nativeEvent.source;
                    if (src?.width > 0 && src?.height > 0) {
                      setNaturalSize({ width: src.width, height: src.height });
                    }
                    setLoading(false);
                    setLoadError(false);
                  }}
                  onError={() => {
                    setLoading(false);
                    setLoadError(true);
                  }}
                />
              </Animated.View>
            ) : null}
            {loading && activeItem && !loadError ? (
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.loaderOverlay]}>
                <ActivityIndicator size="large" color="#ffffff" />
              </View>
            ) : null}
            {loadError ? (
              <LightboxErrorOverlay
                onRetry={() => {
                  setLoadError(false);
                  setLoading(true);
                  setNaturalSize({ width: stageW, height: stageH * 0.78 });
                  resetZoomAndDismiss(false);
                  setReloadNonce((n) => n + 1);
                }}
              />
            ) : null}
          </Animated.View>
          <LightboxChrome
            insets={insets}
            chromeVisible={chromeVisible}
            activeItem={activeItem}
            activeIndex={activeIndex}
            totalCount={resolvedItems.length}
            zoomed={zoomed}
            zoomScale={zoomScale}
            sharing={sharing}
            statusMsg={statusMsg}
            onClose={onClose}
            onToggleZoom={toggleButtonZoom}
            onStepZoom={handleStepZoom}
            onShare={() => void handleShareOrSave()}
            onStepIndex={stepIndex}
          />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: { backgroundColor: "#000000" },
  stage: { flex: 1, alignItems: "center", justifyContent: "center" },
  imageWrap: { alignItems: "center", justifyContent: "center" },
  loaderOverlay: { alignItems: "center", justifyContent: "center" },
});
