import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  AppState,
  Easing,
  Modal,
  Pressable,
  Text,
  Vibration,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { playToneProfile, stopToneProfile } from "../soundEffects";
import { getAvatarColor, getInitials } from "../theme";
import type { IncomingCallPayload } from "../types";
import { createThemedStyles, type IoniconName } from "../ui";
import { MobileUserAvatar } from "./MobileUserAvatar";

interface IncomingCallOverlayProps {
  serverUrl?: string;
  call: IncomingCallPayload | null;
  isCallWaiting?: boolean;
  activeCallTitle?: string | null;
  canOpenSecondCall?: boolean;
  onAccept: (call: IncomingCallPayload) => void | Promise<void>;
  onAcceptAsSecond?: (call: IncomingCallPayload) => void | Promise<void>;
  onDecline: (call: IncomingCallPayload) => void | Promise<void>;
}

export function IncomingCallOverlay({
  serverUrl = "",
  call,
  isCallWaiting,
  activeCallTitle,
  canOpenSecondCall = false,
  onAccept,
  onAcceptAsSecond,
  onDecline,
}: IncomingCallOverlayProps) {
  const insets = useSafeAreaInsets();
  const s = useStyles();
  const waitingMode = Boolean(isCallWaiting);
  const pulse1 = useRef(new Animated.Value(0)).current;
  const pulse2 = useRef(new Animated.Value(0)).current;
  const ringTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [busyAction, setBusyAction] = useState<"accept" | "second" | "decline" | null>(null);
  const [appState, setAppState] = useState(() => AppState.currentState);

  const stopRingtone = useCallback(() => {
    try {
      Vibration.cancel();
    } catch {
      // Simulator / unsupported hardware
    }
    stopToneProfile();
    if (ringTimerRef.current) {
      clearInterval(ringTimerRef.current);
      ringTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", setAppState);
    return () => sub.remove();
  }, []);

  const callId = call?.callId ?? null;

  useEffect(() => {
    setBusyAction(null);
    if (!callId || appState !== "active") return stopRingtone;
    try {
      Vibration.vibrate(waitingMode ? [0, 220, 1400, 220] : [0, 700, 500, 700], true);
    } catch {
      // Vibration optional
    }
    const profile = waitingMode ? "call_waiting" : "invite";
    void playToneProfile(profile);
    ringTimerRef.current = setInterval(
      () => void playToneProfile(profile),
      waitingMode ? 2800 : 2200,
    );
    return stopRingtone;
  }, [appState, callId, waitingMode, stopRingtone]);

  useEffect(() => {
    if (!call || waitingMode) {
      pulse1.setValue(0);
      pulse2.setValue(0);
      return;
    }
    pulse1.setValue(0);
    pulse2.setValue(0);
    const loopPulse = (v: Animated.Value) =>
      Animated.loop(
        Animated.timing(v, {
          toValue: 1,
          duration: 1800,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      );
    const l1 = loopPulse(pulse1);
    const l2 = loopPulse(pulse2);
    l1.start();
    const t = setTimeout(() => l2.start(), 900);
    return () => {
      clearTimeout(t);
      l1.stop();
      l2.stop();
      pulse1.setValue(0);
      pulse2.setValue(0);
    };
  }, [call, waitingMode, pulse1, pulse2]);

  if (!call) return null;

  const triggerAction = (kind: "accept" | "second" | "decline") => {
    if (busyAction !== null) return;
    setBusyAction(kind);
    stopRingtone();
    const res =
      kind === "accept"
        ? onAccept(call)
        : kind === "second"
          ? onAcceptAsSecond?.(call)
          : onDecline(call);
    if (res && typeof (res as Promise<void>).finally === "function") {
      void (res as Promise<void>).finally(() => setBusyAction(null));
    } else if (kind === "second" && !onAcceptAsSecond) {
      setBusyAction(null);
    }
  };

  const avatarBg = getAvatarColor(call.callerName);
  const avatarSize = waitingMode ? 44 : 88;
  const avatarFont = waitingMode ? 16 : 30;
  const avatar =
    call.callerAvatarUrl && serverUrl ? (
      <MobileUserAvatar
        serverUrl={serverUrl}
        displayName={call.callerName}
        avatarUrl={call.callerAvatarUrl}
        size={avatarSize}
        fontSize={avatarFont}
      />
    ) : (
      <View
        style={[
          s.avatarCircle,
          {
            width: avatarSize,
            height: avatarSize,
            borderRadius: avatarSize / 2,
            backgroundColor: avatarBg,
          },
        ]}
      >
        <Text style={[s.avatarText, { fontSize: avatarFont }]}>{getInitials(call.callerName)}</Text>
      </View>
    );

  const acceptIcon: IoniconName = waitingMode
    ? "swap-horizontal"
    : call.withVideo
      ? "videocam"
      : "call";
  const renderBtnIcon = (kind: "accept" | "decline", size: number) =>
    busyAction === kind ? (
      <ActivityIndicator size="small" color="#ffffff" />
    ) : (
      <Ionicons
        name={kind === "decline" ? "call" : acceptIcon}
        size={size}
        color="#fff"
        style={kind === "decline" ? { transform: [{ rotate: "135deg" }] } : undefined}
      />
    );

  const kindText =
    call.callKind === "meeting"
      ? "Приглашение в созвон"
      : waitingMode
        ? "Вторая линия · Входящий вызов"
        : call.withVideo
          ? "Входящий видеозвонок"
          : "Входящий аудиозвонок";

  const renderActions = (compact: boolean) => (
    <View style={compact ? [s.row, { gap: 8 }] : s.actions}>
      {(["decline", "accept"] as const).map((kind) => {
        const label = kind === "decline" ? "Отклонить" : waitingMode ? "Переключиться" : "Принять";
        const toneStyle = kind === "accept" ? s.acceptBtn : s.declineBtn;
        return (
          <Pressable
            key={kind}
            testID={kind === "decline" ? "incoming-call-decline-btn" : "incoming-call-accept-btn"}
            disabled={busyAction !== null}
            style={[
              compact ? [s.wBtn, s.rowCenter, toneStyle] : s.actionWrap,
              busyAction !== null && s.dimmed,
            ]}
            onPress={() => triggerAction(kind)}
          >
            {compact ? (
              <>
                {renderBtnIcon(kind, 16)}
                <Text style={s.wBtnText}>{label}</Text>
              </>
            ) : (
              <>
                <View style={[s.circleBtn, s.rowCenter, toneStyle]}>{renderBtnIcon(kind, 28)}</View>
                <Text style={s.actionLabel}>{label}</Text>
              </>
            )}
          </Pressable>
        );
      })}
    </View>
  );

  if (waitingMode) {
    return (
      <View
        testID="incoming-call-waiting-banner"
        style={[s.waitingWrap, { top: Math.max(8, insets.top + 8) }]}
      >
        <View style={s.waitingCard}>
          <View style={s.waitingAccent} />
          <View style={s.waitingInner}>
            <View style={[s.row, { gap: 10 }]}>
              {avatar}
              <View style={s.flexMin}>
                <View style={[s.row, { gap: 5 }]}>
                  <Ionicons name={call.withVideo ? "videocam" : "call"} size={12} color="#6ee7b7" />
                  <Text style={s.wBadgeText} numberOfLines={1}>
                    {kindText}
                  </Text>
                </View>
                <Text style={s.wCaller} numberOfLines={1}>
                  {call.callerName}
                </Text>
                <Text style={s.wMeta} numberOfLines={1}>
                  {call.withVideo ? "Видеозвонок" : "Аудиозвонок"} · {call.conversationTitle}
                </Text>
              </View>
            </View>
            <View style={s.warnBox}>
              <Ionicons name="alert-circle-outline" size={14} color="#fcd34d" />
              <Text style={s.warnText} numberOfLines={2}>
                {activeCallTitle
                  ? `Идёт «${activeCallTitle}». «Переключиться» завершит текущий звонок.`
                  : "«Переключиться» завершит текущий звонок."}
              </Text>
            </View>
            {renderActions(true)}
            {canOpenSecondCall && onAcceptAsSecond ? (
              <Pressable
                testID="incoming-call-second-btn"
                disabled={busyAction !== null}
                style={[s.secondBtn, s.rowCenter, busyAction !== null && s.dimmed]}
                onPress={() => triggerAction("second")}
              >
                {busyAction === "second" ? (
                  <ActivityIndicator size="small" color="#e0f2fe" />
                ) : (
                  <Ionicons name="layers-outline" size={16} color="#bae6fd" />
                )}
                <Text style={s.secondBtnText}>Открыть вторым звонком (удержать текущий)</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    );
  }

  return (
    <Modal
      visible
      animationType="fade"
      transparent={false}
      statusBarTranslucent
      onRequestClose={() => {}}
    >
      <View
        style={[
          s.container,
          {
            paddingTop: Math.max(insets.top + 28, 56),
            paddingBottom: Math.max(insets.bottom + 32, 56),
          },
        ]}
      >
        <View style={s.center}>
          <View style={[s.callBadge, s.row]}>
            <Ionicons name={call.withVideo ? "videocam" : "call"} size={13} color="#a7f3d0" />
            <Text style={s.callBadgeText}>
              {call.callKind === "meeting" ? "Приглашение в созвон" : "Входящий звонок"}
            </Text>
          </View>
          <View style={s.stage}>
            {[pulse1, pulse2].map((v, idx) => (
              <Animated.View
                key={idx === 0 ? "p1" : "p2"}
                pointerEvents="none"
                style={[
                  s.halo,
                  {
                    borderColor: avatarBg,
                    backgroundColor: `${avatarBg}${idx === 0 ? "24" : "1c"}`,
                    transform: [
                      { scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.58] }) },
                    ],
                    opacity: v.interpolate({
                      inputRange: [0, 0.2, 1],
                      outputRange: [0.5, 0.36, 0],
                    }),
                  },
                ]}
              />
            ))}
            {avatar}
          </View>
          <Text style={s.caller}>{call.callerName}</Text>
          <Text style={s.kind}>
            {kindText} · {call.conversationTitle}
          </Text>
        </View>
        {renderActions(false)}
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  row: { flexDirection: "row", alignItems: "center" },
  rowCenter: { flexDirection: "row", alignItems: "center", justifyContent: "center" },
  waitingWrap: { position: "absolute", left: 12, right: 12, zIndex: 999, elevation: 12 },
  waitingCard: {
    flexDirection: "row",
    backgroundColor: colors.surfaceAlt,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.surfaceBorderStrong,
    overflow: "hidden",
  },
  waitingAccent: { width: 4, backgroundColor: colors.success },
  waitingInner: { flex: 1, padding: 12, gap: 10 },
  flexMin: { flex: 1, minWidth: 0 },
  dimmed: { opacity: 0.72 },
  avatarCircle: { alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#fff", fontWeight: "700" },
  wBadgeText: { color: colors.successText, fontSize: 11, fontWeight: "700" },
  wCaller: { color: colors.text, fontSize: 15, fontWeight: "700" },
  wMeta: { color: colors.textMuted, fontSize: 12 },
  wBtn: { flex: 1, gap: 6, borderRadius: 11, paddingVertical: 9 },
  wBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  warnBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 6,
    backgroundColor: "rgba(245, 158, 11, 0.16)",
    borderWidth: 1,
    borderColor: "rgba(251, 191, 36, 0.35)",
  },
  warnText: { flex: 1, color: "#fde68a", fontSize: 11, lineHeight: 15 },
  secondBtn: {
    gap: 6,
    borderRadius: 11,
    paddingVertical: 9,
    paddingHorizontal: 10,
    backgroundColor: "rgba(14, 165, 233, 0.22)",
    borderWidth: 1,
    borderColor: "rgba(56, 189, 248, 0.45)",
  },
  secondBtnText: { color: "#e0f2fe", fontSize: 12, fontWeight: "700" },
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  center: { alignItems: "center", gap: 10, marginTop: 24 },
  callBadge: {
    gap: 6,
    backgroundColor: colors.successSurface,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  callBadgeText: { color: colors.successText, fontSize: 12, fontWeight: "700" },
  stage: {
    width: 150,
    height: 150,
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 14,
  },
  halo: { position: "absolute", width: 98, height: 98, borderRadius: 49, borderWidth: 2 },
  caller: { color: colors.text, fontSize: 26, fontWeight: "800", textAlign: "center" },
  kind: { color: colors.textMuted, fontSize: 14, textAlign: "center" },
  actions: { flexDirection: "row", gap: 56, alignItems: "center" },
  actionWrap: { alignItems: "center", gap: 8 },
  circleBtn: { width: 70, height: 70, borderRadius: 35 },
  declineBtn: { backgroundColor: colors.danger },
  acceptBtn: { backgroundColor: colors.success },
  actionLabel: { color: colors.text, fontSize: 14, fontWeight: "600" },
}));
