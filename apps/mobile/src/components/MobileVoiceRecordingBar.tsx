import Ionicons from "@expo/vector-icons/Ionicons";
import { type AudioRecorder, useAudioRecorderState } from "expo-audio";
import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, Text, View } from "react-native";
import { formatDurationClock } from "../chatUtils";
import { TABULAR_NUMS, useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";

export function MobileVoiceRecordingBar({
  recorder,
  voiceStartMsRef,
  voiceSamplesRef,
  sending,
  onCancelVoice,
  onSendVoice,
}: {
  recorder: AudioRecorder;
  voiceStartMsRef: { current: number };
  voiceSamplesRef: { current: number[] };
  sending: boolean;
  onCancelVoice: () => void;
  onSendVoice: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const recorderState = useAudioRecorderState(recorder, 100);
  const [elapsedSec, setElapsedSec] = useState(0);
  const nextBarIdRef = useRef(0);
  const [meterBars, setMeterBars] = useState<Array<{ id: number; level: number }>>([]);
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 0.35, duration: 550, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 550, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  useEffect(() => {
    setElapsedSec(
      Math.floor(
        Math.max(recorderState.durationMillis || 0, Date.now() - voiceStartMsRef.current) / 1000,
      ),
    );
    const db = typeof recorderState.metering === "number" ? recorderState.metering : -42;
    const norm = Math.max(10, Math.min(100, Math.round(((db + 55) / 55) * 100)));
    voiceSamplesRef.current.push(norm);
    nextBarIdRef.current += 1;
    const barId = nextBarIdRef.current;
    setMeterBars((p) => [...p.slice(-22), { id: barId, level: norm }]);
  }, [recorderState.durationMillis, recorderState.metering, voiceStartMsRef, voiceSamplesRef]);

  return (
    <View style={s.recRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Отменить запись голосового сообщения"
        hitSlop={8}
        onPress={onCancelVoice}
        style={s.recCancel}
      >
        <Ionicons name="trash-outline" size={20} color={colors.danger} />
      </Pressable>
      <View style={s.recBox}>
        <Animated.View style={[s.recDot, { opacity: pulseAnim }]} />
        <Text style={[s.recTimer, TABULAR_NUMS]}>{formatDurationClock(elapsedSec)}</Text>
        <View style={s.waveRow}>
          {meterBars.map((bar) => (
            <View
              key={bar.id}
              style={[s.waveBar, { height: Math.max(4, (bar.level / 100) * 22) }]}
            />
          ))}
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Отправить голосовое сообщение"
        hitSlop={8}
        disabled={sending}
        onPress={onSendVoice}
        style={s.sendBtn}
      >
        <Ionicons name="arrow-up" size={19} color="#fff" />
      </Pressable>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  recRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: c.surface,
    borderTopWidth: 1,
    borderTopColor: c.surfaceBorder,
  },
  recCancel: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: c.dangerSurface,
    alignItems: "center",
    justifyContent: "center",
  },
  recBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    height: 40,
    borderRadius: 20,
    backgroundColor: c.surfaceAlt,
  },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: c.danger },
  recTimer: { fontSize: 13, fontWeight: "700", color: c.text, minWidth: 40 },
  waveRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 2.5,
  },
  waveBar: { width: 3, borderRadius: 2, backgroundColor: c.primary },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: c.accentFill,
    alignItems: "center",
    justifyContent: "center",
  },
}));
