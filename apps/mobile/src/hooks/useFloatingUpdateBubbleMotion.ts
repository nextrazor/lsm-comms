import {
  computeAnchoredMorphPosition,
  getUpdateBubbleDimensions,
  resolveUpdateBubbleTransition,
  shouldTriggerUpdateBubbleCelebration,
  shouldTriggerUpdateBubbleErrorShake,
  UPDATE_BUBBLE_PILL_HEIGHT,
  type UpdateBubbleDimensions,
  type UpdateBubbleStage,
} from "@lsm/shared/client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Dimensions, Easing, PanResponder } from "react-native";
import { hapticLight, hapticMedium, hapticSuccess } from "../ui/haptics";

const MARGIN = 12;
const BOTTOM_MARGIN = 76;
const DRAG_THRESHOLD = 6;

type MobileBubbleSolidTone = "success" | "warning" | "danger";
type MobileBubbleRippleTone = "success" | "warning" | null;

export function useFloatingUpdateBubbleMotion(
  stage: UpdateBubbleStage | null,
  clampedPercent: number,
) {
  const dims: UpdateBubbleDimensions = getUpdateBubbleDimensions(stage ?? "pill");
  const isPill = stage === "pill";
  const isDownloading = stage === "downloading";
  const isSolid = stage === "ready" || stage === "deferred" || stage === "error";

  const [reduceMotion, setReduceMotion] = useState(false);
  const [rippleTone, setRippleTone] = useState<MobileBubbleRippleTone>(null);
  const [solidTone, setSolidTone] = useState<MobileBubbleSolidTone>("success");

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(enabled);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  const currentDimsRef = useRef(dims);
  const prevDimsRef = useRef(dims);
  const prevStageRef = useRef<UpdateBubbleStage | null>(null);
  currentDimsRef.current = dims;

  const [initialPos] = useState(() => {
    const win = Dimensions.get("window");
    return {
      x: Math.max(MARGIN, win.width - dims.width - 16),
      y: dims.height === UPDATE_BUBBLE_PILL_HEIGHT ? 72 : 66,
    };
  });

  const pan = useRef(new Animated.ValueXY(initialPos)).current;
  const offsetRef = useRef(initialPos);

  const widthAnim = useRef(new Animated.Value(dims.width)).current;
  const heightAnim = useRef(new Animated.Value(dims.height)).current;
  const radiusAnim = useMemo(() => Animated.divide(heightAnim, 2), [heightAnim]);

  const enterAnim = useRef(new Animated.Value(0)).current;
  const contentAnim = useRef(new Animated.Value(1)).current;
  const solidFillAnim = useRef(new Animated.Value(isSolid ? 1 : 0)).current;
  const progressAnim = useRef(new Animated.Value(clampedPercent)).current;
  const dragScaleAnim = useRef(new Animated.Value(1)).current;
  const popScaleAnim = useRef(new Animated.Value(1)).current;
  const shakeAnim = useRef(new Animated.Value(0)).current;
  const rippleAnim = useRef(new Animated.Value(0)).current;
  const dotPulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!isDownloading) return;
    if (reduceMotion) {
      progressAnim.setValue(clampedPercent);
      return;
    }
    Animated.timing(progressAnim, {
      toValue: clampedPercent,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [clampedPercent, isDownloading, progressAnim, reduceMotion]);

  useEffect(() => {
    if (!isPill || reduceMotion) {
      dotPulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(dotPulseAnim, {
          toValue: 0.45,
          duration: 1050,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(dotPulseAnim, {
          toValue: 1,
          duration: 1050,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [dotPulseAnim, isPill, reduceMotion]);

  useEffect(() => {
    if (!stage) {
      prevStageRef.current = null;
      enterAnim.setValue(0);
      setRippleTone(null);
      return;
    }

    const prevStage = prevStageRef.current;
    prevStageRef.current = stage;

    if (stage === "ready") setSolidTone("success");
    else if (stage === "deferred") setSolidTone("warning");
    else if (stage === "error") setSolidTone("danger");

    const nextDims = getUpdateBubbleDimensions(stage);
    const prevDims = prevDimsRef.current;
    prevDimsRef.current = nextDims;

    const transition = resolveUpdateBubbleTransition(prevStage, stage);
    const nextSolid = stage === "ready" || stage === "deferred" || stage === "error" ? 1 : 0;

    if (transition === "enter") {
      widthAnim.setValue(nextDims.width);
      heightAnim.setValue(nextDims.height);
      solidFillAnim.setValue(nextSolid);
      contentAnim.setValue(1);
      if (reduceMotion) {
        enterAnim.setValue(1);
      } else {
        enterAnim.setValue(0);
        Animated.spring(enterAnim, {
          toValue: 1,
          tension: 210,
          friction: 18,
          useNativeDriver: true,
        }).start();
      }
      return;
    }

    if (transition === "none") return;

    const win = Dimensions.get("window");
    const anchoredPos = computeAnchoredMorphPosition({
      pos: offsetRef.current,
      prevWidth: prevDims.width,
      prevHeight: prevDims.height,
      nextWidth: nextDims.width,
      nextHeight: nextDims.height,
      viewportWidth: win.width,
      viewportHeight: win.height,
      margin: MARGIN,
      bottomMargin: BOTTOM_MARGIN,
    });
    offsetRef.current = anchoredPos;

    if (transition === "pill-to-orb") {
      hapticLight();
      progressAnim.setValue(0);
    } else if (shouldTriggerUpdateBubbleCelebration(transition)) {
      hapticSuccess();
    } else if (shouldTriggerUpdateBubbleErrorShake(transition)) {
      hapticMedium();
    }

    if (reduceMotion) {
      widthAnim.setValue(nextDims.width);
      heightAnim.setValue(nextDims.height);
      pan.setValue(anchoredPos);
      solidFillAnim.setValue(nextSolid);
      contentAnim.setValue(1);
      return;
    }

    Animated.parallel([
      Animated.spring(widthAnim, {
        toValue: nextDims.width,
        tension: 190,
        friction: 19,
        useNativeDriver: false,
      }),
      Animated.spring(heightAnim, {
        toValue: nextDims.height,
        tension: 190,
        friction: 19,
        useNativeDriver: false,
      }),
      Animated.spring(pan, {
        toValue: anchoredPos,
        tension: 190,
        friction: 19,
        useNativeDriver: false,
      }),
      Animated.timing(solidFillAnim, {
        toValue: nextSolid,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();

    contentAnim.setValue(0);
    Animated.spring(contentAnim, {
      toValue: 1,
      tension: 220,
      friction: 20,
      useNativeDriver: true,
    }).start();

    if (shouldTriggerUpdateBubbleCelebration(transition)) {
      setRippleTone(stage === "deferred" ? "warning" : "success");
      rippleAnim.setValue(0);
      popScaleAnim.setValue(0.92);
      Animated.parallel([
        Animated.sequence([
          Animated.timing(popScaleAnim, {
            toValue: 1.09,
            duration: 180,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.spring(popScaleAnim, {
            toValue: 1,
            tension: 240,
            friction: 16,
            useNativeDriver: true,
          }),
        ]),
        Animated.timing(rippleAnim, {
          toValue: 1,
          duration: 660,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) setRippleTone(null);
      });
    } else if (shouldTriggerUpdateBubbleErrorShake(transition)) {
      shakeAnim.setValue(0);
      Animated.sequence([
        Animated.timing(shakeAnim, { toValue: -5, duration: 55, useNativeDriver: true }),
        Animated.timing(shakeAnim, { toValue: 5, duration: 75, useNativeDriver: true }),
        Animated.timing(shakeAnim, { toValue: -3.5, duration: 70, useNativeDriver: true }),
        Animated.timing(shakeAnim, { toValue: 2.5, duration: 65, useNativeDriver: true }),
        Animated.timing(shakeAnim, { toValue: 0, duration: 60, useNativeDriver: true }),
      ]).start();
    }
  }, [
    contentAnim,
    enterAnim,
    heightAnim,
    pan,
    popScaleAnim,
    progressAnim,
    reduceMotion,
    rippleAnim,
    shakeAnim,
    solidFillAnim,
    stage,
    widthAnim,
  ]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          Math.hypot(gesture.dx, gesture.dy) >= DRAG_THRESHOLD,
        onPanResponderGrant: () => {
          pan.setOffset(offsetRef.current);
          pan.setValue({ x: 0, y: 0 });
          Animated.spring(dragScaleAnim, {
            toValue: 1.05,
            tension: 260,
            friction: 18,
            useNativeDriver: true,
          }).start();
        },
        onPanResponderMove: (_evt, gesture) => {
          pan.setValue({ x: gesture.dx, y: gesture.dy });
        },
        onPanResponderRelease: (_evt, gesture) => {
          pan.flattenOffset();
          const win = Dimensions.get("window");
          const maxX = Math.max(MARGIN, win.width - currentDimsRef.current.width - MARGIN);
          const maxY = Math.max(MARGIN, win.height - currentDimsRef.current.height - BOTTOM_MARGIN);
          const nextX = Math.max(MARGIN, Math.min(maxX, offsetRef.current.x + gesture.dx));
          const nextY = Math.max(MARGIN, Math.min(maxY, offsetRef.current.y + gesture.dy));
          offsetRef.current = { x: nextX, y: nextY };
          Animated.parallel([
            Animated.spring(pan, {
              toValue: { x: nextX, y: nextY },
              useNativeDriver: false,
              bounciness: 4,
              speed: 24,
            }),
            Animated.spring(dragScaleAnim, {
              toValue: 1,
              tension: 260,
              friction: 18,
              useNativeDriver: true,
            }),
          ]).start();
        },
        onPanResponderTerminate: () => {
          pan.flattenOffset();
          Animated.parallel([
            Animated.spring(pan, {
              toValue: offsetRef.current,
              useNativeDriver: false,
              bounciness: 4,
              speed: 24,
            }),
            Animated.spring(dragScaleAnim, {
              toValue: 1,
              tension: 260,
              friction: 18,
              useNativeDriver: true,
            }),
          ]).start();
        },
      }),
    [dragScaleAnim, pan],
  );

  const enterScale = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [0.84, 1] });
  const combinedScale = useMemo(
    () => Animated.multiply(Animated.multiply(enterScale, dragScaleAnim), popScaleAnim),
    [dragScaleAnim, enterScale, popScaleAnim],
  );

  return {
    pan,
    panHandlers: panResponder.panHandlers,
    widthAnim,
    heightAnim,
    radiusAnim,
    enterAnim,
    enterTranslateY: enterAnim.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }),
    combinedScale,
    shakeAnim,
    solidFillAnim,
    solidTone,
    rippleTone,
    rippleScale: rippleAnim.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1.62] }),
    rippleOpacity: rippleAnim.interpolate({ inputRange: [0, 1], outputRange: [0.58, 0] }),
    contentAnim,
    contentScale: contentAnim.interpolate({ inputRange: [0, 1], outputRange: [0.74, 1] }),
    readyRotate: contentAnim.interpolate({ inputRange: [0, 1], outputRange: ["-95deg", "0deg"] }),
    dotPulseAnim,
    rightDeg: progressAnim.interpolate({
      inputRange: [0, 50, 100],
      outputRange: ["-135deg", "45deg", "45deg"],
      extrapolate: "clamp",
    }),
    leftDeg: progressAnim.interpolate({
      inputRange: [0, 50, 100],
      outputRange: ["-135deg", "-135deg", "45deg"],
      extrapolate: "clamp",
    }),
    leftOpacity: progressAnim.interpolate({
      inputRange: [49.5, 50],
      outputRange: [0, 1],
      extrapolate: "clamp",
    }),
  };
}
