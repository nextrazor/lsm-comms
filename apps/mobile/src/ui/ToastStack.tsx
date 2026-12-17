import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  type StyleProp,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MobileUserAvatar } from "../components/MobileUserAvatar";
import { cardShadow, RADII, useAppTheme } from "../theme";
import { createThemedStyles, type IoniconName } from "./styles";
import { ToastMessageActions } from "./ToastMessageActions";

export type ToastKind = "info" | "success" | "warning" | "error" | "message";

export interface InAppToastState {
  id: string;
  groupKey?: string;
  title: string;
  body?: string;
  kind: ToastKind;
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
  onQuickReply?: (text: string) => Promise<void> | void;
  onMarkRead?: () => Promise<void> | void;
  onPress?: () => void;
  avatarUrl?: string | null;
  senderName?: string;
  serverUrl?: string;
  createdAt?: string;
}

const DEFAULT_DURATION_MS = 7500;
const SWIPE_THRESHOLD_PX = 76;
const SWIPE_VELOCITY = 0.55;

function ToastCard({
  toast,
  onDismiss,
  autoDismiss = true,
  entryStyle,
}: {
  toast: InAppToastState;
  onDismiss: (id: string) => void;
  autoDismiss?: boolean;
  entryStyle?: StyleProp<ViewStyle>;
}) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();

  const duration = toast.durationMs ?? DEFAULT_DURATION_MS;
  const hasAutoDismiss = autoDismiss && Number.isFinite(duration) && duration > 0;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const toastIdRef = useRef(toast.id);
  toastIdRef.current = toast.id;

  const remainingRef = useRef(duration);
  const startedAtRef = useRef(0);
  const pausedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissedRef = useRef(false);
  const [collapsed, setCollapsed] = useState(false);

  const translateX = useRef(new Animated.Value(0)).current;
  const appearAnim = useRef(new Animated.Value(autoDismiss ? 0 : 1)).current;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleTimer = useCallback(() => {
    clearTimer();
    if (!hasAutoDismiss || pausedRef.current || dismissedRef.current) return;
    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(
      () => {
        timerRef.current = null;
        if (!dismissedRef.current) {
          dismissedRef.current = true;
          onDismissRef.current(toastIdRef.current);
        }
      },
      Math.max(0, remainingRef.current),
    );
  }, [clearTimer, hasAutoDismiss]);

  const pauseTimer = useCallback(() => {
    if (!hasAutoDismiss || pausedRef.current) return;
    pausedRef.current = true;
    if (startedAtRef.current > 0) {
      remainingRef.current = Math.max(
        500,
        remainingRef.current - (Date.now() - startedAtRef.current),
      );
    }
    clearTimer();
  }, [clearTimer, hasAutoDismiss]);

  const resumeTimer = useCallback(() => {
    if (!hasAutoDismiss || !pausedRef.current) return;
    pausedRef.current = false;
    scheduleTimer();
  }, [hasAutoDismiss, scheduleTimer]);

  const prevSigRef = useRef<string | null>(null);
  const sig = `${toast.id}\u0000${toast.title}\u0000${toast.body ?? ""}\u0000${toast.createdAt ?? ""}`;
  useEffect(() => {
    if (prevSigRef.current === sig) return;
    prevSigRef.current = sig;
    setCollapsed(false);
    dismissedRef.current = false;
    pausedRef.current = false;
    remainingRef.current = duration;
    translateX.setValue(0);
    if (autoDismiss) {
      appearAnim.setValue(0);
      Animated.spring(appearAnim, {
        toValue: 1,
        useNativeDriver: true,
        speed: 20,
        bounciness: 4,
      }).start();
    }
    scheduleTimer();
    return clearTimer;
  }, [appearAnim, autoDismiss, clearTimer, duration, scheduleTimer, sig, translateX]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, g) =>
          Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.25,
        onPanResponderGrant: () => {
          pauseTimer();
        },
        onPanResponderMove: (_evt, g) => {
          translateX.setValue(g.dx);
        },
        onPanResponderRelease: (_evt, g) => {
          if (Math.abs(g.dx) > SWIPE_THRESHOLD_PX || Math.abs(g.vx) > SWIPE_VELOCITY) {
            dismissedRef.current = true;
            clearTimer();
            Animated.timing(translateX, {
              toValue: g.dx >= 0 ? 360 : -360,
              duration: 160,
              useNativeDriver: true,
            }).start(() => onDismissRef.current(toastIdRef.current));
          } else {
            Animated.spring(translateX, {
              toValue: 0,
              useNativeDriver: true,
              speed: 22,
              bounciness: 5,
            }).start();
            resumeTimer();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(translateX, {
            toValue: 0,
            useNativeDriver: true,
            speed: 22,
            bounciness: 5,
          }).start();
          resumeTimer();
        },
      }),
    [clearTimer, pauseTimer, resumeTimer, translateX],
  );

  const meta: {
    accent: string;
    border: string;
    iconBg: string;
    iconFg: string;
    icon: IoniconName;
  } =
    toast.kind === "success"
      ? {
          accent: colors.success,
          border: colors.successBorder,
          iconBg: colors.successSurface,
          iconFg: colors.successText,
          icon: "checkmark-circle",
        }
      : toast.kind === "warning"
        ? {
            accent: colors.warning,
            border: colors.warningBorder,
            iconBg: colors.warningSurface,
            iconFg: colors.warningText,
            icon: "warning",
          }
        : toast.kind === "error"
          ? {
              accent: colors.danger,
              border: colors.dangerBorder,
              iconBg: colors.dangerSurface,
              iconFg: colors.dangerText,
              icon: "alert-circle",
            }
          : {
              accent: colors.accent,
              border: colors.infoBorder,
              iconBg: colors.accentSoft,
              iconFg: colors.primaryText,
              icon: "information-circle",
            };

  const isMessage = toast.kind === "message";
  const primaryHandler = toast.onPress ?? toast.onAction;
  const effectiveActionLabel =
    toast.actionLabel ?? (isMessage && primaryHandler ? "Перейти" : undefined);

  const swipeOpacity = translateX.interpolate({
    inputRange: [-220, 0, 220],
    outputRange: [0.2, 1, 0.2],
    extrapolate: "clamp",
  });

  const dismissNow = () => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    clearTimer();
    onDismiss(toast.id);
  };

  const handleCardPress = () => {
    if (!primaryHandler) return;
    dismissNow();
    primaryHandler();
  };

  const showSenderPrefix = Boolean(
    isMessage && toast.senderName && toast.senderName !== toast.title && toast.body,
  );

  return (
    <Animated.View
      testID="workspace-toast"
      accessibilityRole={toast.kind === "error" ? "alert" : "summary"}
      {...panResponder.panHandlers}
      style={[
        s.card,
        collapsed && s.cardCollapsed,
        { borderColor: meta.border },
        cardShadow(isDark),
        {
          opacity: autoDismiss ? Animated.multiply(appearAnim, swipeOpacity) : swipeOpacity,
          transform: [
            { translateX },
            ...(autoDismiss
              ? [
                  {
                    translateY: appearAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-18, 0],
                    }),
                  },
                ]
              : []),
          ],
        },
        entryStyle,
      ]}
    >
      <View style={[s.accentBar, { backgroundColor: meta.accent }]} />
      <View style={s.cardBodyCol}>
        <View style={s.topRow}>
          {collapsed ? (
            <Pressable
              onPress={() => setCollapsed(false)}
              onPressIn={pauseTimer}
              onPressOut={resumeTimer}
              style={s.collapsedTouch}
            >
              {isMessage ? (
                <MobileUserAvatar
                  serverUrl={toast.serverUrl ?? ""}
                  displayName={toast.senderName ?? toast.title}
                  avatarUrl={toast.avatarUrl}
                  size={24}
                  fontSize={10}
                />
              ) : (
                <View style={[s.iconBoxCompact, { backgroundColor: meta.iconBg }]}>
                  <Ionicons name={meta.icon} size={14} color={meta.iconFg} />
                </View>
              )}
              <Text style={s.title} numberOfLines={1}>
                {toast.title}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              disabled={!primaryHandler}
              onPress={handleCardPress}
              onPressIn={pauseTimer}
              onPressOut={resumeTimer}
              style={s.mainTouch}
            >
              {isMessage ? (
                <MobileUserAvatar
                  serverUrl={toast.serverUrl ?? ""}
                  displayName={toast.senderName ?? toast.title}
                  avatarUrl={toast.avatarUrl}
                  size={36}
                  fontSize={13}
                />
              ) : (
                <View style={[s.iconBox, { backgroundColor: meta.iconBg }]}>
                  <Ionicons name={meta.icon} size={17} color={meta.iconFg} />
                </View>
              )}
              <View style={s.content}>
                <View style={s.titleRow}>
                  <Text style={s.title} numberOfLines={1}>
                    {toast.title}
                  </Text>
                  {isMessage ? (
                    <View style={s.newPill}>
                      <Text style={s.newPillText}>новое</Text>
                    </View>
                  ) : null}
                </View>
                {toast.body ? (
                  <Text style={[s.body, isMessage && s.bodyMessage]} numberOfLines={2}>
                    {showSenderPrefix ? (
                      <>
                        <Text style={s.senderPrefix}>{toast.senderName}: </Text>
                        {toast.body}
                      </>
                    ) : (
                      toast.body
                    )}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          )}
          <View style={s.controlRow}>
            <Pressable
              testID="workspace-toast-collapse"
              accessibilityLabel={collapsed ? "Развернуть уведомление" : "Свернуть уведомление"}
              hitSlop={8}
              onPress={() => setCollapsed((prev) => !prev)}
              style={({ pressed }) => [s.closeBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons
                name={collapsed ? "chevron-down" : "chevron-up"}
                size={16}
                color={colors.textMuted}
              />
            </Pressable>
            <Pressable
              testID="workspace-toast-dismiss"
              accessibilityLabel="Закрыть уведомление"
              hitSlop={8}
              onPress={dismissNow}
              style={({ pressed }) => [s.closeBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="close" size={16} color={colors.textMuted} />
            </Pressable>
          </View>
        </View>
        {!collapsed ? (
          <ToastMessageActions
            actionLabel={effectiveActionLabel}
            onAction={toast.onAction ?? toast.onPress}
            onQuickReply={toast.onQuickReply}
            onMarkRead={toast.onMarkRead}
            accentBorder={meta.border}
            accentBg={meta.iconBg}
            accentFg={meta.iconFg}
            onPauseTimer={pauseTimer}
            onResumeTimer={resumeTimer}
            onDismiss={dismissNow}
            onDismissGroup={toast.groupKey ? () => onDismiss(`group:${toast.groupKey}`) : undefined}
          />
        ) : null}
      </View>
    </Animated.View>
  );
}

export interface ToastStackProps {
  toasts: readonly InAppToastState[];
  onDismiss: (id: string) => void;
  maxVisible?: number;
  topOffset?: number;
  style?: StyleProp<ViewStyle>;
}

export function ToastStack({
  toasts,
  onDismiss,
  maxVisible = 4,
  topOffset = 8,
  style,
}: ToastStackProps) {
  const insets = useSafeAreaInsets();
  const s = useStyles();
  if (toasts.length === 0) return null;

  return (
    <View
      testID="workspace-toast-stack"
      pointerEvents="box-none"
      accessibilityLiveRegion="polite"
      style={[s.stack, { top: Math.max(insets.top, 8) + topOffset }, style]}
    >
      {toasts.slice(-Math.max(1, maxVisible)).map((item) => (
        <ToastCard key={item.id} toast={item} onDismiss={onDismiss} />
      ))}
    </View>
  );
}

export function useToastStack(maxToasts = 4) {
  const [toasts, setToasts] = useState<InAppToastState[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) =>
      id.startsWith("group:")
        ? prev.filter((item) => item.groupKey !== id.slice(6))
        : prev.filter((item) => item.id !== id),
    );
  }, []);

  const pushToast = useCallback(
    (input: Omit<InAppToastState, "id"> & { id?: string }) => {
      const id = input.id ?? `mob-toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const body = input.body ?? "";
      setToasts((prev) => {
        const deduped = prev.filter(
          (item) =>
            item.id !== id &&
            !(item.kind === input.kind && item.title === input.title && (item.body ?? "") === body),
        );
        return [...deduped.slice(-(Math.max(1, maxToasts) - 1)), { ...input, id }];
      });
      return id;
    },
    [maxToasts],
  );

  const clearToasts = useCallback(() => setToasts([]), []);

  return { toasts, pushToast, dismissToast, clearToasts };
}

const useStyles = createThemedStyles((colors) => ({
  stack: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 9999,
    elevation: 24,
    gap: 8,
  },
  card: {
    position: "relative",
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: colors.surface,
    borderRadius: RADII.xl,
    borderWidth: 1,
    overflow: "hidden",
    paddingVertical: 11,
    paddingRight: 8,
    paddingLeft: 14,
    gap: 8,
  },
  accentBar: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
  },
  cardBodyCol: {
    flex: 1,
    minWidth: 0,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
  },
  mainTouch: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    minWidth: 0,
  },
  iconBox: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  content: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  title: {
    flex: 1,
    color: colors.text,
    fontSize: 13.5,
    fontWeight: "700",
  },
  newPill: {
    backgroundColor: colors.accentSoft,
    borderRadius: RADII.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  newPillText: {
    color: colors.primaryText,
    fontSize: 10,
    fontWeight: "700",
  },
  body: {
    color: colors.textSecondary,
    fontSize: 12.5,
    lineHeight: 17,
  },
  bodyMessage: {
    minHeight: 34,
  },
  senderPrefix: {
    color: colors.text,
    fontWeight: "600",
  },
  actionPill: {
    alignSelf: "flex-start",
    marginTop: 4,
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  actionText: {
    fontSize: 11.5,
    fontWeight: "700",
  },
  cardCollapsed: {
    alignItems: "center",
    paddingVertical: 7,
  },
  collapsedTouch: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  iconBoxCompact: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  controlRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  closeBtn: {
    padding: 5,
    borderRadius: RADII.pill,
  },
}));
