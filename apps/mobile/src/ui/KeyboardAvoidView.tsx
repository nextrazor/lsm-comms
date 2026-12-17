import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Dimensions,
  Keyboard,
  type KeyboardEvent,
  LayoutAnimation,
  Platform,
  type StyleProp,
  View,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  computeKeyboardAvoidPadding,
  isKeyboardFrameHidden,
  reconcileKeyboardFrame,
} from "./keyboardAvoidMath";

interface KeyboardFrame {
  height: number;
  screenY: number;
  duration?: number;
  easing?: KeyboardEvent["easing"];
}

export interface KeyboardAvoidViewProps extends Omit<ViewProps, "style" | "children"> {
  style?: StyleProp<ViewStyle>;
  enabled?: boolean;
  extraOffset?: number;
  onKeyboardVisibilityChange?: (visible: boolean, height: number) => void;
  children: ReactNode;
}

function readInitialKeyboardFrame(): KeyboardFrame | null {
  const screenHeight = Dimensions.get("screen").height;
  const reconciled = reconcileKeyboardFrame(
    Keyboard.isVisible(),
    Keyboard.metrics(),
    screenHeight,
    Platform.OS === "ios",
  );
  return reconciled ? { ...reconciled } : null;
}

export function KeyboardAvoidView({
  style,
  enabled = true,
  extraOffset = 0,
  onKeyboardVisibilityChange,
  onLayout,
  children,
  ...rest
}: KeyboardAvoidViewProps) {
  const insets = useSafeAreaInsets();
  const viewRef = useRef<View>(null);
  const keyboardRef = useRef<KeyboardFrame | null>(readInitialKeyboardFrame());
  const paddingRef = useRef(0);
  const onVisChangeRef = useRef(onKeyboardVisibilityChange);
  onVisChangeRef.current = onKeyboardVisibilityChange;

  const [paddingBottom, setPaddingBottom] = useState(0);

  const applyPadding = useCallback(
    (next: number, frame: KeyboardFrame | null) => {
      const clamped = enabled ? Math.max(0, next) : 0;
      if (paddingRef.current === clamped) return;
      paddingRef.current = clamped;
      if (Platform.OS === "ios" && frame?.duration && frame.duration > 0) {
        const type =
          frame.easing && frame.easing in LayoutAnimation.Types
            ? LayoutAnimation.Types[frame.easing]
            : LayoutAnimation.Types.keyboard;
        LayoutAnimation.configureNext({
          duration: Math.max(frame.duration, 10),
          update: { duration: Math.max(frame.duration, 10), type },
        });
      }
      setPaddingBottom(clamped);
    },
    [enabled],
  );

  const recalc = useCallback(
    (frame: KeyboardFrame | null) => {
      const screenHeight = Dimensions.get("screen").height;
      if (!enabled || !frame || isKeyboardFrameHidden(frame, screenHeight, Platform.OS === "ios")) {
        applyPadding(0, frame);
        return;
      }
      // On Android, heal any missed keyboardDidHide whenever OS reports IME is closed.
      if (Platform.OS === "android" && !Keyboard.isVisible()) {
        keyboardRef.current = null;
        applyPadding(0, null);
        return;
      }
      const node = viewRef.current;
      if (!node || typeof node.measureInWindow !== "function") {
        applyPadding(
          computeKeyboardAvoidPadding({
            containerY: 0,
            containerHeight: 0,
            keyboardScreenY: frame.screenY,
            keyboardHeight: frame.height,
            screenHeight,
            bottomInset: insets.bottom,
            extraOffset,
          }),
          frame,
        );
        return;
      }
      node.measureInWindow((_x, y, _w, h) => {
        // Ignore stale callback if keyboard already hid before measurement completed.
        if (keyboardRef.current !== frame) return;
        const next = computeKeyboardAvoidPadding({
          containerY: Number.isFinite(y) ? y : 0,
          containerHeight: Number.isFinite(h) ? h : 0,
          keyboardScreenY: frame.screenY,
          keyboardHeight: frame.height,
          screenHeight,
          bottomInset: insets.bottom,
          extraOffset,
        });
        applyPadding(next, frame);
      });
    },
    [applyPadding, enabled, extraOffset, insets.bottom],
  );

  const syncWithLiveMetrics = useCallback(() => {
    if (!enabled) {
      keyboardRef.current = null;
      applyPadding(0, null);
      return;
    }
    const screenHeight = Dimensions.get("screen").height;
    const live = reconcileKeyboardFrame(
      Keyboard.isVisible(),
      Keyboard.metrics(),
      screenHeight,
      Platform.OS === "ios",
    );
    const wasVisible = Boolean(keyboardRef.current && keyboardRef.current.height > 0);
    if (!live) {
      keyboardRef.current = null;
      applyPadding(0, null);
      if (wasVisible) onVisChangeRef.current?.(false, 0);
      return;
    }
    const frame: KeyboardFrame = { height: live.height, screenY: live.screenY };
    keyboardRef.current = frame;
    recalc(frame);
    if (!wasVisible) onVisChangeRef.current?.(true, frame.height);
  }, [applyPadding, enabled, recalc]);

  useEffect(() => {
    if (!enabled) {
      keyboardRef.current = null;
      applyPadding(0, null);
      return;
    }

    const handleHide = (e?: KeyboardEvent) => {
      const wasVisible = Boolean(keyboardRef.current && keyboardRef.current.height > 0);
      keyboardRef.current = null;
      applyPadding(0, {
        height: 0,
        screenY: 0,
        duration: e?.duration,
        easing: e?.easing,
      });
      if (wasVisible) {
        onVisChangeRef.current?.(false, 0);
      }
    };

    const handleShow = (e: KeyboardEvent) => {
      const screenHeight = Dimensions.get("screen").height;
      const frame: KeyboardFrame = {
        height: e.endCoordinates.height,
        screenY: e.endCoordinates.screenY,
        duration: e.duration,
        easing: e.easing,
      };
      if (isKeyboardFrameHidden(frame, screenHeight, Platform.OS === "ios")) {
        handleHide(e);
        return;
      }
      const wasVisible = Boolean(keyboardRef.current && keyboardRef.current.height > 0);
      keyboardRef.current = frame;
      recalc(frame);
      if (!wasVisible && frame.height > 0) {
        onVisChangeRef.current?.(true, frame.height);
      }
    };

    const subs =
      Platform.OS === "ios"
        ? [
            Keyboard.addListener("keyboardWillShow", handleShow),
            Keyboard.addListener("keyboardWillChangeFrame", handleShow),
            Keyboard.addListener("keyboardWillHide", handleHide),
            Keyboard.addListener("keyboardDidHide", handleHide),
          ]
        : [
            Keyboard.addListener("keyboardDidShow", handleShow),
            Keyboard.addListener("keyboardDidHide", handleHide),
          ];

    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (nextState !== "active") {
        // Clear immediately on background/picker handoff so returning never renders a ghost gap.
        handleHide();
        return;
      }
      syncWithLiveMetrics();
      settleTimer = setTimeout(() => {
        settleTimer = null;
        syncWithLiveMetrics();
      }, 150);
    });

    const dimSub = Dimensions.addEventListener("change", () => {
      syncWithLiveMetrics();
    });

    syncWithLiveMetrics();

    return () => {
      if (settleTimer) clearTimeout(settleTimer);
      for (const sub of subs) sub.remove();
      appStateSub.remove();
      dimSub.remove();
    };
  }, [applyPadding, enabled, recalc, syncWithLiveMetrics]);

  return (
    <View
      {...rest}
      ref={viewRef}
      style={[style, paddingBottom > 0 ? { paddingBottom } : null]}
      onLayout={(e) => {
        onLayout?.(e);
        if (keyboardRef.current) {
          recalc(keyboardRef.current);
        } else if (paddingRef.current > 0) {
          applyPadding(0, null);
        }
      }}
    >
      {children}
    </View>
  );
}
