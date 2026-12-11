import { useEffect, useMemo, useRef } from "react";
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  Vibration,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";
import { Ionicons } from "@expo/vector-icons";
import { getAvatarColor, getInitials, useAppTheme, type ThemePalette } from "../theme";
import type { IncomingCallPayload } from "../types";
import { MobileUserAvatar } from "./MobileUserAvatar";

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function encodeBytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_CHARS[(triplet >> 18) & 63];
    out += BASE64_CHARS[(triplet >> 12) & 63];
    out += i + 1 < bytes.length ? BASE64_CHARS[(triplet >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? BASE64_CHARS[triplet & 63] : "=";
  }
  return out;
}

let cachedRingtoneBase64: string | null = null;

function getRingtoneWavBase64(): string {
  if (cachedRingtoneBase64) return cachedRingtoneBase64;
  const sampleRate = 8000;
  const durationSec = 2.4;
  const numSamples = Math.round(sampleRate * durationSec);
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  const fadeSec = 0.018;
  const bursts: Array<[number, number]> = [
    [0.0, 0.42],
    [0.56, 0.98],
  ];

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let env = 0;
    for (const [start, end] of bursts) {
      if (t >= start && t <= end) {
        const fromStart = t - start;
        const toEnd = end - t;
        env = Math.min(1, fromStart / fadeSec, toEnd / fadeSec);
        break;
      }
    }
    const sample =
      env > 0
        ? (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 523.25 * t)) * 0.28 * env
        : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  cachedRingtoneBase64 = encodeBytesToBase64(new Uint8Array(buffer));
  return cachedRingtoneBase64;
}

function ensureRingtoneFileUri(): string | null {
  try {
    const file = new File(Paths.cache, "lsm-ringtone.wav");
    if (!file.exists || (file.size ?? 0) < 1000) {
      file.create({ overwrite: true });
      file.write(getRingtoneWavBase64(), { encoding: "base64" });
    }
    return file.uri;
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
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const waitingMode = Boolean(isCallWaiting);
  const pulse1 = useRef(new Animated.Value(0)).current;
  const pulse2 = useRef(new Animated.Value(0)).current;
  const playerRef = useRef<AudioPlayer | null>(null);

  const stopRingtone = () => {
    try {
      Vibration.cancel();
    } catch {
      // ignore
    }
    const player = playerRef.current;
    if (player) {
      playerRef.current = null;
      try {
        player.pause();
        player.remove();
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    if (!call) {
      stopRingtone();
      return;
    }

    try {
      Vibration.vibrate(waitingMode ? [0, 240, 1200, 240] : [0, 700, 500, 700], true);
    } catch {
      // ignore
    }

    // On iOS, creating/starting an expo-audio AudioPlayer during an active LiveKit call
    // can reset the shared audio session category and disrupt mic capture or speaker routing.
    if (!waitingMode) {
      try {
        const uri = ensureRingtoneFileUri();
        if (uri) {
          const player = createAudioPlayer(uri);
          player.loop = true;
          player.volume = 0.9;
          player.play();
          playerRef.current = player;
        }
      } catch {
        // Fallback gracefully to vibration in environments without audio hardware
      }
    }

    return () => {
      stopRingtone();
    };
  }, [call?.callId, waitingMode]);

  useEffect(() => {
    if (!call || waitingMode) {
      pulse1.setValue(0);
      pulse2.setValue(0);
      return;
    }

    pulse1.setValue(0);
    pulse2.setValue(0);

    const createLoop = (val: Animated.Value) =>
      Animated.loop(
        Animated.timing(val, {
          toValue: 1,
          duration: 1800,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      );

    const loop1 = createLoop(pulse1);
    const loop2 = createLoop(pulse2);
    loop1.start();

    const staggerTimer = setTimeout(() => {
      loop2.start();
    }, 900);

    return () => {
      clearTimeout(staggerTimer);
      loop1.stop();
      loop2.stop();
      pulse1.setValue(0);
      pulse2.setValue(0);
    };
  }, [call, waitingMode, pulse1, pulse2]);

  if (!call) return null;

  const avatarBg = getAvatarColor(call.callerName);

  const handleDeclinePress = () => {
    stopRingtone();
    onDecline(call);
  };

  const handleAcceptPress = () => {
    stopRingtone();
    onAccept(call);
  };

  if (waitingMode) {
    return (
      <View
        testID="incoming-call-waiting-banner"
        style={[
          styles.waitingWrap,
          {
            top: Math.max(8, insets.top + 8),
          },
        ]}
      >
        <View style={styles.waitingCard}>
          <View style={styles.waitingAccent} />
          <View style={styles.waitingInner}>
            <View style={styles.waitingTopRow}>
              {call.callerAvatarUrl && serverUrl ? (
                <MobileUserAvatar
                  serverUrl={serverUrl}
                  displayName={call.callerName}
                  avatarUrl={call.callerAvatarUrl}
                  size={44}
                  fontSize={16}
                />
              ) : (
                <View style={[styles.waitingAvatar, { backgroundColor: avatarBg }]}>
                  <Text style={styles.waitingAvatarText}>{getInitials(call.callerName)}</Text>
                </View>
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={styles.waitingBadgeRow}>
                  <Ionicons
                    name={call.withVideo ? "videocam" : "call"}
                    size={12}
                    color="#6ee7b7"
                  />
                  <Text style={styles.waitingBadgeText} numberOfLines={1}>
                    {call.callKind === "meeting"
                      ? "Входящее приглашение в созвон"
                      : "Вторая линия · Входящий вызов"}
                  </Text>
                </View>
                <Text style={styles.waitingCaller} numberOfLines={1}>
                  {call.callerName}
                </Text>
                <Text style={styles.waitingMeta} numberOfLines={1}>
                  {call.withVideo ? "Видеозвонок" : "Аудиозвонок"} · {call.conversationTitle}
                </Text>
              </View>
            </View>

            <View style={styles.waitingActionsRow}>
              <Pressable
                testID="incoming-call-decline-btn"
                style={({ pressed }) => [
                  styles.waitingActionBtn,
                  styles.waitingDeclineBtn,
                  pressed && { opacity: 0.75 },
                ]}
                onPress={handleDeclinePress}
              >
                <Ionicons
                  name="call"
                  size={16}
                  color="#fff"
                  style={{ transform: [{ rotate: "135deg" }] }}
                />
                <Text style={styles.waitingActionText}>Отклонить</Text>
              </Pressable>

              <Pressable
                testID="incoming-call-accept-btn"
                style={({ pressed }) => [
                  styles.waitingActionBtn,
                  styles.waitingAcceptBtn,
                  pressed && { opacity: 0.75 },
                ]}
                onPress={handleAcceptPress}
              >
                <Ionicons name="swap-horizontal" size={16} color="#fff" />
                <Text style={styles.waitingActionText}>Переключиться</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    );
  }

  const ring1Style = {
    transform: [
      {
        scale: pulse1.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 1.58],
        }),
      },
    ],
    opacity: pulse1.interpolate({
      inputRange: [0, 0.2, 1],
      outputRange: [0.55, 0.42, 0],
    }),
  };

  const ring2Style = {
    transform: [
      {
        scale: pulse2.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 1.58],
        }),
      },
    ],
    opacity: pulse2.interpolate({
      inputRange: [0, 0.2, 1],
      outputRange: [0.5, 0.36, 0],
    }),
  };

  return (
    <Modal visible animationType="fade" transparent={false} statusBarTranslucent>
      <View
        style={[
          styles.container,
          {
            paddingTop: Math.max(insets.top + 28, 56),
            paddingBottom: Math.max(insets.bottom + 32, 56),
          },
        ]}
      >
        <View style={styles.center}>
          <View style={styles.callBadge}>
            <Ionicons
              name={call.withVideo ? "videocam" : "call"}
              size={13}
              color="#a7f3d0"
            />
            <Text style={styles.callBadgeText}>
              {call.callKind === "meeting" ? "Приглашение в созвон" : "Входящий звонок"}
            </Text>
          </View>

          <View style={styles.avatarStage}>
            <Animated.View
              pointerEvents="none"
              style={[styles.haloRing, { borderColor: avatarBg, backgroundColor: `${avatarBg}24` }, ring1Style]}
            />
            <Animated.View
              pointerEvents="none"
              style={[styles.haloRing, { borderColor: avatarBg, backgroundColor: `${avatarBg}1c` }, ring2Style]}
            />
            {call.callerAvatarUrl && serverUrl ? (
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={call.callerName}
                avatarUrl={call.callerAvatarUrl}
                size={88}
                fontSize={30}
              />
            ) : (
              <View style={[styles.avatar, { backgroundColor: avatarBg }]}>
                <Text style={styles.avatarText}>{getInitials(call.callerName)}</Text>
              </View>
            )}
          </View>

          <Text style={styles.caller}>{call.callerName}</Text>
          <Text style={styles.kind}>
            {call.callKind === "meeting"
              ? "Приглашение в созвон"
              : call.withVideo
                ? "Входящий видеозвонок"
                : "Входящий аудиозвонок"}{" "}
            · {call.conversationTitle}
          </Text>
        </View>

        <View style={styles.actions}>
          <Pressable
            testID="incoming-call-decline-btn"
            style={({ pressed }) => [styles.actionWrap, pressed && { opacity: 0.72 }]}
            onPress={handleDeclinePress}
          >
            <View style={[styles.circleBtn, styles.declineBtn]}>
              <Ionicons
                name="call"
                size={28}
                color="#fff"
                style={{ transform: [{ rotate: "135deg" }] }}
              />
            </View>
            <Text style={styles.actionLabel}>Отклонить</Text>
          </Pressable>

          <Pressable
            testID="incoming-call-accept-btn"
            style={({ pressed }) => [styles.actionWrap, pressed && { opacity: 0.72 }]}
            onPress={handleAcceptPress}
          >
            <View style={[styles.circleBtn, styles.acceptBtn]}>
              <Ionicons name={call.withVideo ? "videocam" : "call"} size={28} color="#fff" />
            </View>
            <Text style={styles.actionLabel}>Принять</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemePalette) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.cinemaBg,
      justifyContent: "space-between",
      paddingHorizontal: 28,
    },
    center: { alignItems: "center", gap: 14, marginTop: 12 },
    callBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: "rgba(16, 185, 129, 0.16)",
      borderWidth: 1,
      borderColor: "rgba(52, 211, 153, 0.35)",
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 5,
    },
    callBadgeText: {
      color: "#a7f3d0",
      fontSize: 12,
      fontWeight: "600",
    },
    avatarStage: {
      width: 172,
      height: 172,
      alignItems: "center",
      justifyContent: "center",
      marginVertical: 8,
    },
    haloRing: {
      position: "absolute",
      width: 104,
      height: 104,
      borderRadius: 52,
      borderWidth: 2,
    },
    avatar: {
      width: 104,
      height: 104,
      borderRadius: 52,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 2,
      borderColor: "rgba(255, 255, 255, 0.24)",
    },
    avatarText: { color: "#fff", fontSize: 36, fontWeight: "700" },
    caller: { color: "#fff", fontSize: 26, fontWeight: "700", textAlign: "center" },
    kind: { color: "#94a3b8", fontSize: 14, textAlign: "center", lineHeight: 20 },
    actions: {
      flexDirection: "row",
      justifyContent: "space-evenly",
      alignItems: "flex-start",
      paddingHorizontal: 8,
    },
    actionWrap: {
      alignItems: "center",
      gap: 10,
      minWidth: 104,
    },
    circleBtn: {
      width: 72,
      height: 72,
      borderRadius: 36,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: "#000",
      shadowOpacity: 0.35,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
    },
    declineBtn: {
      backgroundColor: colors.danger,
    },
    acceptBtn: {
      backgroundColor: colors.success,
    },
    actionLabel: {
      color: "#fff",
      fontSize: 13,
      fontWeight: "600",
      textAlign: "center",
    },
    waitingWrap: {
      position: "absolute",
      left: 12,
      right: 12,
      zIndex: 9000,
      elevation: 22,
    },
    waitingCard: {
      flexDirection: "row",
      backgroundColor: "#0f172a",
      borderRadius: 16,
      borderWidth: 1,
      borderColor: "rgba(16, 185, 129, 0.45)",
      overflow: "hidden",
      shadowColor: "#000",
      shadowOpacity: 0.42,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
      elevation: 18,
    },
    waitingAccent: {
      width: 5,
      backgroundColor: colors.success,
    },
    waitingInner: {
      flex: 1,
      padding: 12,
      gap: 10,
    },
    waitingTopRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    waitingAvatar: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
    },
    waitingAvatarText: { color: "#fff", fontSize: 16, fontWeight: "700" },
    waitingBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
    },
    waitingBadgeText: {
      color: "#a7f3d0",
      fontSize: 11,
      fontWeight: "700",
    },
    waitingCaller: {
      color: "#ffffff",
      fontSize: 16,
      fontWeight: "700",
      marginTop: 1,
    },
    waitingMeta: {
      color: "#94a3b8",
      fontSize: 12,
    },
    waitingActionsRow: {
      flexDirection: "row",
      gap: 8,
    },
    waitingActionBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 9,
      borderRadius: 10,
    },
    waitingDeclineBtn: {
      backgroundColor: colors.danger,
    },
    waitingAcceptBtn: {
      backgroundColor: colors.success,
    },
    waitingActionText: {
      color: "#fff",
      fontSize: 13,
      fontWeight: "700",
    },
  });
