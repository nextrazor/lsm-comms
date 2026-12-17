import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type AttachmentTranscriptStatus,
  resolveVoiceTranscribeClick,
  resolveVoiceTranscriptState,
  type VoiceTranscriptSnapshot,
} from "@lsm/shared/client";
import {
  type AudioPlayer,
  type AudioStatus,
  createAudioPlayer,
  setAudioModeAsync,
} from "expo-audio";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { mobileApi } from "../api";
import { isMobileCallAudioActive } from "../callAudioState";
import { formatDurationClock } from "../chatUtils";
import { useAppTheme } from "../theme";
import { copyText, createThemedStyles } from "../ui";
import { MobileVoiceTranscriptBox } from "./MobileVoiceTranscriptBox";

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
let trackEpoch = 0;
let loadedEpoch = 0;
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
    if (!activeSrc || loadedEpoch !== trackEpoch) return;
    if (st.didJustFinish) {
      if (st.duration <= 0 && snap.buffering) return;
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
  const myEpoch = sameSrc ? trackEpoch : ++trackEpoch;
  if (!sameSrc) {
    const prev = activeSrc;
    loadedEpoch = 0;
    try {
      singletonPlayer?.pause();
    } catch {
      /* ignore */
    }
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
  if (!isMobileCallAudioActive()) {
    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
        shouldRouteThroughEarpiece: false,
      });
    } catch {
      /* non-fatal */
    }
  }
  if (activeSrc !== src || trackEpoch !== myEpoch) return;
  try {
    const p = ensurePlayer();
    if (!sameSrc) {
      loadedEpoch = myEpoch;
      p.replace(src);
    } else if (seekSec !== undefined) await p.seekTo(seekSec).catch(() => {});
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
  attachmentId?: string;
  serverUrl?: string;
  token?: string;
  transcript?: string | null;
  transcriptStatus?: AttachmentTranscriptStatus | null;
  transcriptError?: string | null;
  transcriptUpdatedAt?: string | null;
}

export const MobileVoicePlayer = memo(function MobileVoicePlayer({
  src,
  durationSec,
  waveform,
  isOutgoing = false,
  attachmentId,
  serverUrl,
  token,
  transcript,
  transcriptStatus,
  transcriptError,
  transcriptUpdatedAt,
}: MobileVoicePlayerProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();
  const mountedRef = useRef(true);
  const prevAttachmentIdRef = useRef(attachmentId);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
  const [transcriptExpanded, setTranscriptExpanded] = useState(false);
  const [requestInFlight, setRequestInFlight] = useState(false);
  const [localTranscript, setLocalTranscript] = useState<VoiceTranscriptSnapshot | null>(null);
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  const canTranscribe = Boolean(attachmentId && serverUrl && token);
  const transcriptState = useMemo(
    () =>
      resolveVoiceTranscriptState(
        {
          status: transcriptStatus ?? null,
          text: transcript ?? null,
          error: transcriptError ?? null,
          updatedAt: transcriptUpdatedAt ?? null,
        },
        localTranscript,
        requestInFlight,
      ),
    [
      transcriptStatus,
      transcript,
      transcriptError,
      transcriptUpdatedAt,
      localTranscript,
      requestInFlight,
    ],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevAttachmentIdRef.current === attachmentId) return;
    prevAttachmentIdRef.current = attachmentId;
    setLocalTranscript(null);
    setTranscriptExpanded(false);
    setRequestInFlight(false);
    setCopiedTranscript(false);
  }, [attachmentId]);

  const requestTranscription = async (force = false) => {
    if (!attachmentId || !serverUrl || !token || requestInFlight) return;
    setTranscriptExpanded(true);
    setRequestInFlight(true);
    try {
      const res = await mobileApi.transcribeAttachment(
        serverUrl,
        token,
        attachmentId,
        force ? { force: true } : {},
      );
      if (!mountedRef.current) return;
      setLocalTranscript({
        status: res.attachment.transcriptStatus ?? "completed",
        text: res.attachment.transcript ?? "",
        error: res.attachment.transcriptError ?? null,
        updatedAt: res.attachment.transcriptUpdatedAt ?? new Date().toISOString(),
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setLocalTranscript({
        status: "failed",
        text: null,
        error: err instanceof Error ? err.message : "Не удалось расшифровать голосовое сообщение",
        updatedAt: new Date().toISOString(),
      });
    } finally {
      if (mountedRef.current) setRequestInFlight(false);
    }
  };

  const handleTranscribeToggle = () => {
    const action = resolveVoiceTranscribeClick(transcriptState, transcriptExpanded);
    setTranscriptExpanded(action.nextExpanded);
    if (action.shouldFetch) void requestTranscription(action.forceRetry);
  };

  const handleCopyTranscript = () => {
    if (!transcriptState.text) return;
    void copyText(transcriptState.text).then(() => {
      setCopiedTranscript(true);
      setTimeout(() => {
        if (mountedRef.current) setCopiedTranscript(false);
      }, 1500);
    });
  };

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
    if (status.active && singletonPlayer) {
      setSnap({ ...snap, currentTime: targetSec });
      void singletonPlayer.seekTo(targetSec).catch(() => {});
    } else void startOrToggleVoice(src, playbackRate, targetSec);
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

  const showTranscriptBox = transcriptExpanded && canTranscribe;
  const transcribeTint = outgoingDark ? "#fff" : colors.primary;

  return (
    <View style={s.root}>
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
        {canTranscribe ? (
          <Pressable
            testID="mobile-voice-transcribe-btn"
            hitSlop={8}
            onPress={handleTranscribeToggle}
            accessibilityLabel={
              showTranscriptBox ? "Скрыть расшифровку" : "Расшифровать голосовое сообщение"
            }
            style={({ pressed }) => [
              s.transcribeBtn,
              outgoingDark
                ? showTranscriptBox
                  ? s.transcribeBtnOutActive
                  : s.transcribeBtnOut
                : showTranscriptBox
                  ? s.transcribeBtnActive
                  : null,
              pressed && { opacity: 0.72 },
            ]}
          >
            {transcriptState.phase === "loading" ? (
              <ActivityIndicator size="small" color={transcribeTint} />
            ) : showTranscriptBox ? (
              <Ionicons name="chevron-up" size={14} color={transcribeTint} />
            ) : (
              <View style={s.transcribeLabelRow}>
                <Ionicons name="arrow-forward" size={10} color={transcribeTint} />
                <Text style={[s.transcribeLabel, { color: transcribeTint }]}>A</Text>
              </View>
            )}
          </Pressable>
        ) : null}
      </View>

      {showTranscriptBox ? (
        <MobileVoiceTranscriptBox
          state={transcriptState}
          isOutgoing={isOutgoing}
          copied={copiedTranscript}
          onCopy={handleCopyTranscript}
          onRetry={() => void requestTranscription(true)}
        />
      ) : null}
    </View>
  );
});

const useStyles = createThemedStyles((colors) => ({
  root: { minWidth: 215, maxWidth: 295, marginBottom: 4 },
  container: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 2,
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
  transcribeBtn: {
    height: 30,
    minWidth: 32,
    paddingHorizontal: 7,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primarySurface,
  },
  transcribeBtnActive: {
    borderWidth: 1,
    borderColor: colors.primary,
  },
  transcribeBtnOut: {
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  transcribeBtnOutActive: {
    backgroundColor: "rgba(255,255,255,0.28)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.35)",
  },
  transcribeLabelRow: { flexDirection: "row", alignItems: "center", gap: 1 },
  transcribeLabel: { fontSize: 11.5, fontWeight: "800" },
}));
