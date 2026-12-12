import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type AudioPlayer,
  type AudioStatus,
  createAudioPlayer,
  setAudioModeAsync,
} from "expo-audio";
import { memo, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { formatDurationClock } from "../chatUtils";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";

const DEFAULT_WAVEFORM = [
  24, 42, 68, 52, 34, 78, 92, 60, 44, 30, 56, 84, 72, 48, 36, 66, 88, 54, 40, 28, 62, 76, 50, 38,
  64, 46, 32, 22,
];

interface VoiceSnap {
  active: boolean;
  playing: boolean;
  buffering: boolean;
  currentTime: number;
  duration: number;
  error: string | null;
}
const IDLE_SNAP: VoiceSnap = {
  active: false,
  playing: false,
  buffering: false,
  currentTime: 0,
  duration: 0,
  error: null,
};

let singletonPlayer: AudioPlayer | null = null;
let activeSrc: string | null = null;
let snap: VoiceSnap = IDLE_SNAP;
let pendingSeekSec: number | null = null;
const srcListeners = new Map<string, Set<() => void>>();

const emitSrc = (src: string | null) => {
  if (src) {
    srcListeners.get(src)?.forEach((fn) => {
      fn();
    });
  }
};
const setSnap = (next: VoiceSnap) => {
  if (
    snap.active === next.active &&
    snap.playing === next.playing &&
    snap.buffering === next.buffering &&
    snap.currentTime === next.currentTime &&
    snap.duration === next.duration &&
    snap.error === next.error
  )
    return;
  snap = next;
  emitSrc(activeSrc);
};

function ensurePlayer(): AudioPlayer {
  if (singletonPlayer) return singletonPlayer;
  const player = createAudioPlayer(null, { updateInterval: 150, keepAudioSessionActive: false });
  player.addListener("playbackStatusUpdate", (st: AudioStatus) => {
    if (!activeSrc) return;
    if (st.didJustFinish) {
      try {
        player.pause();
        void player.seekTo(0).catch(() => {});
      } catch {
        /* ignore */
      }
      setSnap({
        active: true,
        playing: false,
        buffering: false,
        currentTime: 0,
        duration: st.duration > 0 ? st.duration : snap.duration,
        error: null,
      });
      return;
    }
    if (st.isLoaded && pendingSeekSec !== null) {
      const target = pendingSeekSec;
      pendingSeekSec = null;
      void player.seekTo(target).catch(() => {});
    }
    const playing = Boolean(st.playing);
    setSnap({
      active: true,
      playing,
      buffering: Boolean(st.isBuffering) && !playing,
      currentTime: Math.max(0, st.currentTime || 0),
      duration: st.duration > 0 ? st.duration : snap.duration,
      error: st.error ? "Не удалось воспроизвести" : playing ? null : snap.error,
    });
  });
  singletonPlayer = player;
  return player;
}

export function pauseActiveMobileVoicePlayer(): void {
  try {
    singletonPlayer?.pause();
  } catch {
    /* ignore */
  }
  if (activeSrc && snap.playing) setSnap({ ...snap, playing: false, buffering: false });
}

async function startOrToggleVoice(src: string, rate: 1 | 1.5 | 2, seekSec?: number): Promise<void> {
  if (activeSrc === src && seekSec === undefined && snap.playing) {
    try {
      singletonPlayer?.pause();
    } catch {
      /* ignore */
    }
    setSnap({ ...snap, playing: false, buffering: false });
    return;
  }
  const sameSrc = activeSrc === src;
  if (!sameSrc) {
    const prev = activeSrc;
    activeSrc = src;
    pendingSeekSec = seekSec ?? null;
    snap = {
      active: true,
      playing: false,
      buffering: true,
      currentTime: seekSec ?? 0,
      duration: 0,
      error: null,
    };
    emitSrc(prev);
    emitSrc(src);
  }
  try {
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldRouteThroughEarpiece: false,
    });
  } catch {
    /* non-fatal */
  }
  if (activeSrc !== src) return;
  try {
    const p = ensurePlayer();
    if (!sameSrc) p.replace(src);
    else if (seekSec !== undefined) await p.seekTo(seekSec).catch(() => {});
    else if (snap.duration > 0 && snap.currentTime >= snap.duration - 0.15)
      await p.seekTo(0).catch(() => {});
    p.shouldCorrectPitch = true;
    p.setPlaybackRate(rate);
    p.play();
  } catch (err) {
    if (activeSrc === src)
      setSnap({
        ...snap,
        playing: false,
        buffering: false,
        error: err instanceof Error ? err.message : "Ошибка аудио",
      });
  }
}

interface MobileVoicePlayerProps {
  src: string;
  durationSec?: number | null;
  waveform?: number[] | null;
  isOutgoing?: boolean;
}

export const MobileVoicePlayer = memo(function MobileVoicePlayer({
  src,
  durationSec,
  waveform,
  isOutgoing = false,
}: MobileVoicePlayerProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);

  const subscribe = useCallback(
    (cb: () => void) => {
      let set = srcListeners.get(src);
      if (!set) {
        set = new Set();
        srcListeners.set(src, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
        if (set!.size === 0) srcListeners.delete(src);
      };
    },
    [src],
  );
  const status = useSyncExternalStore(subscribe, () => (activeSrc === src ? snap : IDLE_SNAP));

  const bars = useMemo(() => {
    const raw = waveform && waveform.length >= 6 ? waveform.slice(0, 28) : DEFAULT_WAVEFORM;
    return raw.map((amp, slot) => ({ id: `slot-${slot}`, amp, slot }));
  }, [waveform]);
  const effectiveDuration =
    status.duration > 0 ? status.duration : durationSec && durationSec > 0 ? durationSec : 0;
  const currentTime = status.currentTime;
  const playing = status.playing;
  const buffering = status.buffering;

  const handleCycleSpeed = () => {
    const next: 1 | 1.5 | 2 = playbackRate === 1 ? 1.5 : playbackRate === 1.5 ? 2 : 1;
    setPlaybackRate(next);
    if (status.active && singletonPlayer) {
      try {
        singletonPlayer.shouldCorrectPitch = true;
        singletonPlayer.setPlaybackRate(next);
      } catch {
        /* ignore */
      }
    }
  };

  const handleSeekByBar = (barIndex: number) => {
    if (effectiveDuration <= 0) return;
    const targetSec = Math.max(
      0,
      Math.min(effectiveDuration, (barIndex / bars.length) * effectiveDuration),
    );
    if (status.active && singletonPlayer) void singletonPlayer.seekTo(targetSec).catch(() => {});
    else void startOrToggleVoice(src, playbackRate, targetSec);
  };

  const activeBars = Math.round(
    (effectiveDuration > 0 ? Math.min(1, currentTime / effectiveDuration) : 0) * bars.length,
  );
  const outgoingDark = isOutgoing && isDark;
  const idleBarColor = outgoingDark
    ? "rgba(255,255,255,0.38)"
    : isDark
      ? "rgba(148,163,184,0.45)"
      : "rgba(100,116,139,0.35)";

  return (
    <View style={s.container}>
      <Pressable
        hitSlop={8}
        onPress={() => void startOrToggleVoice(src, playbackRate)}
        style={({ pressed }) => [
          s.playBtn,
          { backgroundColor: outgoingDark ? "#fff" : colors.primary },
          pressed && { opacity: 0.72 },
        ]}
      >
        {buffering ? (
          <ActivityIndicator size="small" color={outgoingDark ? colors.outgoingBubble : "#fff"} />
        ) : (
          <Ionicons
            name={playing ? "pause" : "play"}
            size={18}
            color={outgoingDark ? colors.outgoingBubble : "#fff"}
            style={!playing ? { marginLeft: 2 } : undefined}
          />
        )}
      </Pressable>
      <View style={s.waveCol}>
        <View style={s.waveRow}>
          {bars.map((bar) => (
            <Pressable key={bar.id} style={s.barHit} onPress={() => handleSeekByBar(bar.slot)}>
              <View
                style={[
                  s.bar,
                  {
                    height: `${Math.max(18, Math.min(100, bar.amp))}%`,
                    backgroundColor:
                      bar.slot < activeBars
                        ? outgoingDark
                          ? "#fff"
                          : colors.primary
                        : idleBarColor,
                  },
                ]}
              />
            </Pressable>
          ))}
        </View>
        <View style={s.footerRow}>
          <Text style={[s.dur, isOutgoing && { color: colors.outgoingTextMuted }]}>
            {status.error ||
              (playing || currentTime > 0
                ? `${formatDurationClock(currentTime)} / ${formatDurationClock(effectiveDuration)}`
                : formatDurationClock(effectiveDuration))}
          </Text>
          <Pressable
            hitSlop={8}
            onPress={handleCycleSpeed}
            style={({ pressed }) => [
              s.speedBtn,
              outgoingDark && { backgroundColor: "rgba(255,255,255,0.18)" },
              pressed && { opacity: 0.72 },
            ]}
          >
            <Text style={[s.speedText, isOutgoing && { color: colors.outgoingText }]}>
              {playbackRate}x
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
});

const useStyles = createThemedStyles((colors) => ({
  container: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minWidth: 210,
    maxWidth: 280,
    paddingVertical: 2,
    marginBottom: 4,
  },
  playBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  waveCol: { flex: 1, minWidth: 0, gap: 4 },
  waveRow: { flexDirection: "row", alignItems: "flex-end", height: 24, gap: 2 },
  barHit: { flex: 1, height: "100%", justifyContent: "flex-end" },
  bar: { width: "100%", borderRadius: 999 },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  dur: { fontSize: 10, color: colors.textMuted },
  speedBtn: {
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
    backgroundColor: colors.chipBg,
  },
  speedText: { color: colors.text, fontSize: 10, fontWeight: "700" },
}));
