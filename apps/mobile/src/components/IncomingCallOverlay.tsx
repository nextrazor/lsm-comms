import Ionicons from "@expo/vector-icons/Ionicons";
import { type AudioPlayer, createAudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";
import { useCallback, useEffect, useRef } from "react";
import { Animated, Easing, Modal, Pressable, Text, Vibration, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getAvatarColor, getInitials } from "../theme";
import type { IncomingCallPayload } from "../types";
import { createThemedStyles } from "../ui";
import { MobileUserAvatar } from "./MobileUserAvatar";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
let cachedRingtoneBase64: string | null = null;

function getRingtoneWavBase64(): string {
  if (cachedRingtoneBase64) return cachedRingtoneBase64;
  const sr = 8000;
  const n = Math.round(sr * 2.4);
  const dataBytes = n * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const w = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  w(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, dataBytes, true);
  const bursts: Array<[number, number]> = [
    [0, 0.42],
    [0.56, 0.98],
  ];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let env = 0;
    for (const [a, b] of bursts)
      if (t >= a && t <= b) {
        env = Math.min(1, (t - a) / 0.018, (b - t) / 0.018);
        break;
      }
    const smp =
      env > 0
        ? (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 523.25 * t)) * 0.28 * env
        : 0;
    v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, smp)) * 32767), true);
  }
  const bytes = new Uint8Array(buf);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const t = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out +=
      B64.charAt((t >> 18) & 63) +
      B64.charAt((t >> 12) & 63) +
      (i + 1 < bytes.length ? B64.charAt((t >> 6) & 63) : "=") +
      (i + 2 < bytes.length ? B64.charAt(t & 63) : "=");
  }
  cachedRingtoneBase64 = out;
  return out;
}

function ensureRingtoneFileUri(): string | null {
  try {
    const f = new File(Paths.cache, "lsm-ringtone.wav");
    if (!f.exists || (f.size ?? 0) < 1000) {
      f.create({ overwrite: true });
      f.write(getRingtoneWavBase64(), { encoding: "base64" });
    }
    return f.uri;
  } catch {
    return null;
  }
}

interface IncomingCallOverlayProps {
  serverUrl?: string;
  call: IncomingCallPayload | null;
  isCallWaiting?: boolean;
  onAccept: (call: IncomingCallPayload) => void;
  onDecline: (call: IncomingCallPayload) => void;
}

export function IncomingCallOverlay({
  serverUrl = "",
  call,
  isCallWaiting,
  onAccept,
  onDecline,
}: IncomingCallOverlayProps) {
  const insets = useSafeAreaInsets();
  const s = useStyles();
  const waitingMode = Boolean(isCallWaiting);
  const pulse1 = useRef(new Animated.Value(0)).current;
  const pulse2 = useRef(new Animated.Value(0)).current;
  const playerRef = useRef<AudioPlayer | null>(null);

  const stopRingtone = useCallback(() => {
    try {
      Vibration.cancel();
    } catch {
      /* ignore */
    }
    const p = playerRef.current;
    if (p) {
      playerRef.current = null;
      try {
        p.pause();
        p.remove();
      } catch {
        /* ignore */
      }
    }
  }, []);

  const callId = call?.callId ?? null;

  useEffect(() => {
    if (!callId) {
      stopRingtone();
      return;
    }
    try {
      Vibration.vibrate(waitingMode ? [0, 240, 1200, 240] : [0, 700, 500, 700], true);
    } catch {
      /* ignore */
    }
    if (!waitingMode) {
      try {
        const uri = ensureRingtoneFileUri();
        if (uri) {
          const p = createAudioPlayer(uri);
          p.loop = true;
          p.volume = 0.9;
          p.play();
          playerRef.current = p;
        }
      } catch {
        /* fallback to vibration */
      }
    }
    return stopRingtone;
  }, [callId, waitingMode, stopRingtone]);

  useEffect(() => {
    if (!call || waitingMode) {
      pulse1.setValue(0);
      pulse2.setValue(0);
      return;
    }
    pulse1.setValue(0);
    pulse2.setValue(0);
    const mk = (v: Animated.Value) =>
      Animated.loop(
        Animated.timing(v, {
          toValue: 1,
          duration: 1800,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      );
    const l1 = mk(pulse1);
    const l2 = mk(pulse2);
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
  const avatarBg = getAvatarColor(call.callerName);
  const avatar =
    call.callerAvatarUrl && serverUrl ? (
      <MobileUserAvatar
        serverUrl={serverUrl}
        displayName={call.callerName}
        avatarUrl={call.callerAvatarUrl}
        size={waitingMode ? 44 : 88}
        fontSize={waitingMode ? 16 : 30}
      />
    ) : (
      <View style={[waitingMode ? s.wAvatar : s.avatar, { backgroundColor: avatarBg }]}>
        <Text style={waitingMode ? s.wAvatarText : s.avatarText}>
          {getInitials(call.callerName)}
        </Text>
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
            <View style={s.waitingTop}>
              {avatar}
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={s.wBadgeRow}>
                  <Ionicons name={call.withVideo ? "videocam" : "call"} size={12} color="#6ee7b7" />
                  <Text style={s.wBadgeText} numberOfLines={1}>
                    {call.callKind === "meeting"
                      ? "Входящее приглашение в созвон"
                      : "Вторая линия · Входящий вызов"}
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
            <View style={s.wActions}>
              <Pressable
                testID="incoming-call-decline-btn"
                style={({ pressed }) => [s.wBtn, s.declineBtn, pressed && { opacity: 0.75 }]}
                onPress={() => {
                  stopRingtone();
                  onDecline(call);
                }}
              >
                <Ionicons
                  name="call"
                  size={16}
                  color="#fff"
                  style={{ transform: [{ rotate: "135deg" }] }}
                />
                <Text style={s.wBtnText}>Отклонить</Text>
              </Pressable>
              <Pressable
                testID="incoming-call-accept-btn"
                style={({ pressed }) => [s.wBtn, s.acceptBtn, pressed && { opacity: 0.75 }]}
                onPress={() => {
                  stopRingtone();
                  onAccept(call);
                }}
              >
                <Ionicons name="swap-horizontal" size={16} color="#fff" />
                <Text style={s.wBtnText}>Переключиться</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    );
  }

  const ringStyle = (v: Animated.Value) => ({
    transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.58] }) }],
    opacity: v.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0.5, 0.36, 0] }),
  });

  return (
    <Modal visible animationType="fade" transparent={false} statusBarTranslucent>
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
          <View style={s.callBadge}>
            <Ionicons name={call.withVideo ? "videocam" : "call"} size={13} color="#a7f3d0" />
            <Text style={s.callBadgeText}>
              {call.callKind === "meeting" ? "Приглашение в созвон" : "Входящий звонок"}
            </Text>
          </View>
          <View style={s.stage}>
            <Animated.View
              pointerEvents="none"
              style={[
                s.halo,
                { borderColor: avatarBg, backgroundColor: `${avatarBg}24` },
                ringStyle(pulse1),
              ]}
            />
            <Animated.View
              pointerEvents="none"
              style={[
                s.halo,
                { borderColor: avatarBg, backgroundColor: `${avatarBg}1c` },
                ringStyle(pulse2),
              ]}
            />
            {avatar}
          </View>
          <Text style={s.caller}>{call.callerName}</Text>
          <Text style={s.kind}>
            {call.callKind === "meeting"
              ? "Приглашение в созвон"
              : call.withVideo
                ? "Входящий видеозвонок"
                : "Входящий аудиозвонок"}{" "}
            · {call.conversationTitle}
          </Text>
        </View>
        <View style={s.actions}>
          <Pressable
            testID="incoming-call-decline-btn"
            style={({ pressed }) => [s.actionWrap, pressed && { opacity: 0.72 }]}
            onPress={() => {
              stopRingtone();
              onDecline(call);
            }}
          >
            <View style={[s.circleBtn, s.declineBtn]}>
              <Ionicons
                name="call"
                size={28}
                color="#fff"
                style={{ transform: [{ rotate: "135deg" }] }}
              />
            </View>
            <Text style={s.actionLabel}>Отклонить</Text>
          </Pressable>
          <Pressable
            testID="incoming-call-accept-btn"
            style={({ pressed }) => [s.actionWrap, pressed && { opacity: 0.72 }]}
            onPress={() => {
              stopRingtone();
              onAccept(call);
            }}
          >
            <View style={[s.circleBtn, s.acceptBtn]}>
              <Ionicons name={call.withVideo ? "videocam" : "call"} size={28} color="#fff" />
            </View>
            <Text style={s.actionLabel}>Принять</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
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
  waitingTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  wAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  wAvatarText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  wBadgeRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  wBadgeText: { color: colors.successText, fontSize: 11, fontWeight: "700" },
  wCaller: { color: colors.text, fontSize: 15, fontWeight: "700" },
  wMeta: { color: colors.textMuted, fontSize: 12 },
  wActions: { flexDirection: "row", gap: 8 },
  wBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 11,
    paddingVertical: 9,
  },
  wBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  center: { alignItems: "center", gap: 10, marginTop: 24 },
  callBadge: {
    flexDirection: "row",
    alignItems: "center",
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
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#fff", fontSize: 30, fontWeight: "700" },
  caller: { color: colors.text, fontSize: 26, fontWeight: "800", textAlign: "center" },
  kind: { color: colors.textMuted, fontSize: 14, textAlign: "center" },
  actions: { flexDirection: "row", gap: 56, alignItems: "center" },
  actionWrap: { alignItems: "center", gap: 8 },
  circleBtn: {
    width: 70,
    height: 70,
    borderRadius: 35,
    alignItems: "center",
    justifyContent: "center",
  },
  declineBtn: { backgroundColor: colors.danger },
  acceptBtn: { backgroundColor: colors.success },
  actionLabel: { color: colors.text, fontSize: 14, fontWeight: "600" },
}));
