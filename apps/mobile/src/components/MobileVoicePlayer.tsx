import Ionicons from "@expo/vector-icons/Ionicons";
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { formatDurationClock } from "../chatUtils";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";

const DEFAULT_WAVEFORM = [24, 42, 68, 52, 34, 78, 92, 60, 44, 30, 56, 84, 72, 48, 36, 66, 88, 54, 40, 28, 62, 76, 50, 38, 64, 46, 32, 22];
let activePauseFn: (() => void) | null = null;

export function pauseActiveMobileVoicePlayer(): void {
  try { activePauseFn?.(); } catch { /* ignore */ }
  activePauseFn = null;
}

interface MobileVoicePlayerProps { src: string; durationSec?: number | null; waveform?: number[] | null; isOutgoing?: boolean }

export function MobileVoicePlayer({ src, durationSec, waveform, isOutgoing = false }: MobileVoicePlayerProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();
  const [activated, setActivated] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const pendingPlayRef = useRef(false);
  const pendingSeekSecRef = useRef<number | null>(null);

  const player = useAudioPlayer(activated ? src : null, { updateInterval: 150, keepAudioSessionActive: false });
  const status = useAudioPlayerStatus(player);
  const bars = useMemo(() => (waveform && waveform.length >= 6 ? waveform.slice(0, 28) : DEFAULT_WAVEFORM), [waveform]);
  const effectiveDuration = status.duration > 0 ? status.duration : durationSec && durationSec > 0 ? durationSec : 0;
  const currentTime = Math.max(0, status.currentTime || 0);
  const playing = Boolean(status.playing);
  const buffering = activated && Boolean(status.isBuffering) && !playing;

  const pauseThis = () => { try { player.pause(); } catch { /* ignore */ } };

  useEffect(() => {
    if (!activated) return;
    if (pendingPlayRef.current) {
      pendingPlayRef.current = false;
      if (activePauseFn && activePauseFn !== pauseThis) activePauseFn();
      activePauseFn = pauseThis;
      try { player.shouldCorrectPitch = true; player.setPlaybackRate(playbackRate); player.play(); }
      catch (err) { setPlaybackError(err instanceof Error ? err.message : "Ошибка воспроизведения"); }
    }
    return () => { if (activePauseFn === pauseThis) activePauseFn = null; };
  }, [activated, player, playbackRate]);

  useEffect(() => {
    if (!activated || !status.isLoaded || pendingSeekSecRef.current === null) return;
    const t = pendingSeekSecRef.current;
    pendingSeekSecRef.current = null;
    void player.seekTo(t).catch(() => {});
  }, [activated, status.isLoaded, player]);

  useEffect(() => {
    if (!activated || !status.didJustFinish) return;
    try { player.pause(); void player.seekTo(0).catch(() => {}); } catch { /* ignore */ }
  }, [activated, status.didJustFinish, player]);

  useEffect(() => {
    if (status.error) setPlaybackError("Не удалось воспроизвести");
    else if (status.playing) setPlaybackError(null);
  }, [status.error, status.playing]);

  const handleTogglePlay = async () => {
    setPlaybackError(null);
    if (playing) return pauseThis();
    try { await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, shouldRouteThroughEarpiece: false }); } catch { /* non-fatal */ }
    if (!activated) { pendingPlayRef.current = true; setActivated(true); return; }
    if (activePauseFn && activePauseFn !== pauseThis) activePauseFn();
    activePauseFn = pauseThis;
    try {
      if (effectiveDuration > 0 && currentTime >= effectiveDuration - 0.15) await player.seekTo(0).catch(() => {});
      player.shouldCorrectPitch = true; player.setPlaybackRate(playbackRate); player.play();
    } catch (err) { setPlaybackError(err instanceof Error ? err.message : "Ошибка аудио"); }
  };

  const handleCycleSpeed = () => {
    const next: 1 | 1.5 | 2 = playbackRate === 1 ? 1.5 : playbackRate === 1.5 ? 2 : 1;
    setPlaybackRate(next);
    if (activated) try { player.shouldCorrectPitch = true; player.setPlaybackRate(next); } catch { /* ignore */ }
  };

  const handleSeekByBar = (barIndex: number) => {
    if (effectiveDuration <= 0) return;
    const targetSec = Math.max(0, Math.min(effectiveDuration, (barIndex / bars.length) * effectiveDuration));
    if (!activated) { pendingSeekSecRef.current = targetSec; pendingPlayRef.current = true; setActivated(true); return; }
    void player.seekTo(targetSec).catch(() => {});
  };

  const activeBars = Math.round((effectiveDuration > 0 ? Math.min(1, currentTime / effectiveDuration) : 0) * bars.length);
  const idleBarColor = isOutgoing ? "rgba(255,255,255,0.38)" : isDark ? "rgba(148,163,184,0.45)" : "rgba(100,116,139,0.35)";

  return (
    <View style={s.container}>
      <Pressable hitSlop={8} onPress={() => void handleTogglePlay()} style={({ pressed }) => [s.playBtn, { backgroundColor: isOutgoing ? "#fff" : colors.primary }, pressed && { opacity: 0.72 }]}>
        {buffering ? <ActivityIndicator size="small" color={isOutgoing ? colors.outgoingBubble : "#fff"} /> : (
          <Ionicons name={playing ? "pause" : "play"} size={18} color={isOutgoing ? colors.outgoingBubble : "#fff"} style={!playing ? { marginLeft: 2 } : undefined} />
        )}
      </Pressable>
      <View style={s.waveCol}>
        <View style={s.waveRow}>
          {bars.map((amp, idx) => (
            <Pressable key={idx} style={s.barHit} onPress={() => handleSeekByBar(idx)}>
              <View style={[s.bar, { height: `${Math.max(18, Math.min(100, amp))}%`, backgroundColor: idx < activeBars ? (isOutgoing ? "#fff" : colors.primary) : idleBarColor }]} />
            </Pressable>
          ))}
        </View>
        <View style={s.footerRow}>
          <Text style={[s.dur, isOutgoing && { color: colors.outgoingTextMuted }]}>
            {playbackError || (playing || currentTime > 0 ? `${formatDurationClock(currentTime)} / ${formatDurationClock(effectiveDuration)}` : formatDurationClock(effectiveDuration))}
          </Text>
          <Pressable hitSlop={8} onPress={handleCycleSpeed} style={({ pressed }) => [s.speedBtn, isOutgoing && { backgroundColor: "rgba(255,255,255,0.18)" }, pressed && { opacity: 0.72 }]}>
            <Text style={[s.speedText, isOutgoing && { color: "#fff" }]}>{playbackRate}x</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flexDirection: "row", alignItems: "center", gap: 10, minWidth: 210, maxWidth: 280, paddingVertical: 2, marginBottom: 4 },
  playBtn: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  waveCol: { flex: 1, minWidth: 0, gap: 4 },
  waveRow: { flexDirection: "row", alignItems: "flex-end", height: 24, gap: 2 },
  barHit: { flex: 1, height: "100%", justifyContent: "flex-end" },
  bar: { width: "100%", borderRadius: 999 },
  footerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  dur: { fontSize: 10, color: colors.textMuted },
  speedBtn: { borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, backgroundColor: colors.chipBg },
  speedText: { color: colors.text, fontSize: 10, fontWeight: "700" },
}));
