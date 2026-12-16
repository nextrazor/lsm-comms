import Ionicons from "@expo/vector-icons/Ionicons";
import { formatBreakoutCountdown, type MeetingSummary, matchesMicHotkey } from "@lsm/shared/client";
import {
  AudioPresets,
  type Participant,
  type RemoteAudioTrack,
  type Room,
  type RoomOptions,
  Track,
} from "livekit-client";
import { useEffect, useState } from "react";
import { Pressable, type StyleProp, Text, type TextStyle, View } from "react-native";
import type { MobileFloorSpeakerSample } from "../agentAudio";
import { buildMobileAudioCaptureOptions, type MobileNoiseSuppressionMode } from "../storage";
import { useAppTheme } from "../theme";
import type { ConversationSummaryDTO } from "../types";
import { createThemedStyles } from "../ui";
import {
  buildMobileVideoCaptureOptions,
  buildMobileVideoPublishOptions,
  type MobileVideoStreamConfig,
} from "../videoPresets";

export const CONTROL_DATA_TOPIC = "lsm.room.control";
export const MOBILE_AUDIO_VOL_MIN = 10;
const MOBILE_AUDIO_VOL_MAX = 150;
export const MOBILE_AUDIO_VOL_DEFAULT = 100;
export const MOBILE_SCREEN_AUDIO_VOL_MIN = 0;
export const CLOWN_EMOJI = "🤡" as const;
const CLOWN_WINDOW_MS = 20_000;
export const CLOWN_MASK_DURATION_MS = 20_000;

export function addBoundedSetEntry<T>(set: Set<T>, value: T, maxSize = 500): boolean {
  if (set.has(value)) return false;
  set.add(value);
  while (set.size > maxSize) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
  return true;
}

export function evaluateClownEasterEgg({
  participantIdentities,
  clownVotes,
  now,
  windowMs,
}: {
  participantIdentities: string[];
  clownVotes: Map<string, number>;
  now: number;
  windowMs?: number;
}): { triggered: true; targetIdentity: string } | { triggered: false } {
  const cutoff = now - (windowMs ?? CLOWN_WINDOW_MS);
  const participantSet = new Set(participantIdentities.filter((id) => id.trim().length > 0));
  if (participantSet.size < 5) return { triggered: false };
  const activeVoterSet = new Set<string>();
  for (const [voterId, ts] of clownVotes.entries()) {
    if (!participantSet.has(voterId) || ts < cutoff) clownVotes.delete(voterId);
    else activeVoterSet.add(voterId);
  }
  if (activeVoterSet.size < 4) return { triggered: false };
  const nonVoter = Array.from(participantSet)
    .filter((id) => !activeVoterSet.has(id))
    .sort()[0];
  return nonVoter ? { triggered: true, targetIdentity: nonVoter } : { triggered: false };
}

export type ParsedControlPacket =
  | { kind: "mic_volume"; volumePercent: number; appliedLocally: boolean }
  | { kind: "noise_suppression"; mode: MobileNoiseSuppressionMode; strength: number }
  | {
      kind: "breakout_chat";
      id: string;
      senderIdentity?: string;
      senderName?: string;
      text: string;
      sentAt?: string;
    }
  | { kind: "reaction"; id: string; emoji: string; senderName?: string }
  | { kind: "hand"; raised: boolean };

export function parseRoomControlPacket(payload: Uint8Array): ParsedControlPacket | null {
  try {
    const parsed = JSON.parse(decodeUtf8(payload)) as Record<string, unknown>;
    if (parsed.type === "mic_volume" && typeof parsed.volumePercent === "number") {
      return {
        kind: "mic_volume",
        volumePercent: clampMobileVolumePercent(parsed.volumePercent),
        appliedLocally: parsed.appliedLocally !== false,
      };
    }
    if (
      parsed.type === "noise_suppression" &&
      (parsed.mode === "off" || parsed.mode === "standard" || parsed.mode === "enhanced")
    ) {
      const rawStrength = typeof parsed.strength === "number" ? parsed.strength : 85;
      return {
        kind: "noise_suppression",
        mode: parsed.mode,
        strength: Math.min(100, Math.max(0, Math.round(rawStrength))),
      };
    }
    if (
      parsed.type === "breakout_chat" &&
      typeof parsed.id === "string" &&
      typeof parsed.text === "string"
    ) {
      return {
        kind: "breakout_chat",
        id: parsed.id,
        senderIdentity:
          typeof parsed.senderIdentity === "string" ? parsed.senderIdentity : undefined,
        senderName: typeof parsed.senderName === "string" ? parsed.senderName : undefined,
        text: parsed.text,
        sentAt: typeof parsed.sentAt === "string" ? parsed.sentAt : undefined,
      };
    }
    if (
      parsed.type === "reaction" &&
      typeof parsed.id === "string" &&
      typeof parsed.emoji === "string"
    ) {
      return {
        kind: "reaction",
        id: parsed.id,
        emoji: parsed.emoji,
        senderName: typeof parsed.senderName === "string" ? parsed.senderName : undefined,
      };
    }
    if (parsed.type === "hand" && typeof parsed.raised === "boolean") {
      return { kind: "hand", raised: parsed.raised };
    }
  } catch {
    // Ignore malformed control packets
  }
  return null;
}

export function readFloorSpeakers(
  room: Room,
  speakers?: Participant[],
): MobileFloorSpeakerSample[] {
  return (speakers ?? room.activeSpeakers ?? [])
    .filter(
      (x) =>
        !isAgentParticipant(x) &&
        (room.localParticipant.isMicrophoneEnabled ||
          x.identity !== room.localParticipant.identity),
    )
    .map((x) => ({
      identity: x.identity,
      audioLevel: typeof x.audioLevel === "number" ? x.audioLevel : undefined,
    }));
}

export function clampMobileVolumePercent(
  v: unknown,
  fallback = MOBILE_AUDIO_VOL_DEFAULT,
  min = MOBILE_AUDIO_VOL_MIN,
): number {
  return typeof v === "number" && Number.isFinite(v)
    ? Math.min(MOBILE_AUDIO_VOL_MAX, Math.max(min, Math.round(v)))
    : fallback;
}

export function isAgentParticipant(p: { identity: string; metadata?: string | null }): boolean {
  if (p.identity.startsWith("agent:")) return true;
  try {
    return Boolean(p.metadata && (JSON.parse(p.metadata) as { isAiAgent?: boolean }).isAiAgent);
  } catch {
    return false;
  }
}

export function parseAvatarFromMetadata(metadata?: string | null): string | null {
  if (!metadata) return null;
  try {
    const url = (JSON.parse(metadata) as { avatarUrl?: unknown }).avatarUrl;
    return typeof url === "string" && url.trim() ? url.trim() : null;
  } catch {
    return null;
  }
}

export function encodeUtf8(str: string): Uint8Array<ArrayBuffer> {
  if (typeof TextEncoder !== "undefined") {
    const e = new TextEncoder().encode(str);
    const out = new Uint8Array(new ArrayBuffer(e.byteLength));
    out.set(e);
    return out;
  }
  const u = unescape(encodeURIComponent(str));
  const out = new Uint8Array(new ArrayBuffer(u.length));
  for (let i = 0; i < u.length; i++) out[i] = u.charCodeAt(i);
  return out;
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    try {
      return new TextDecoder("utf-8").decode(bytes);
    } catch {
      // Fallback for invalid UTF-8 sequences
    }
  }
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += `%${(bytes[i] ?? 0).toString(16).padStart(2, "0")}`;
  }
  return decodeURIComponent(bin);
}

export function buildLiveKitRoomOptions(
  noiseMode: MobileNoiseSuppressionMode,
  videoStreamConfig: MobileVideoStreamConfig,
): RoomOptions {
  const camPub = buildMobileVideoPublishOptions(videoStreamConfig);
  return {
    adaptiveStream: true,
    dynacast: true,
    stopLocalTrackOnUnpublish: true,
    disconnectOnPageLeave: false,
    audioCaptureDefaults: buildMobileAudioCaptureOptions(noiseMode),
    videoCaptureDefaults: buildMobileVideoCaptureOptions(videoStreamConfig),
    publishDefaults: {
      audioPreset: AudioPresets.speech,
      dtx: true,
      red: true,
      simulcast: camPub.simulcast ?? true,
      stopMicTrackOnMute: false,
      videoCodec: camPub.videoCodec ?? "vp8",
      videoEncoding: camPub.videoEncoding,
      videoSimulcastLayers: camPub.videoSimulcastLayers,
      degradationPreference: camPub.degradationPreference,
      backupCodec: camPub.backupCodec,
      screenShareSimulcastLayers: [],
    },
    reconnectPolicy: {
      nextRetryDelayInMs: (ctx) =>
        ctx.retryCount >= 6 ? null : Math.min(10_000, 1000 * 2 ** ctx.retryCount),
    },
  };
}

export function syncRoomRemoteAudioVolumes(
  room: Room,
  localParticipantVolumes: Record<string, number>,
  localScreenShareVolumes: Record<string, number>,
  remoteMicVolumes: Record<string, { volumePercent: number; appliedLocally: boolean }>,
): void {
  for (const remote of room.remoteParticipants.values()) {
    const localPct = clampMobileVolumePercent(
      localParticipantVolumes[remote.identity],
      MOBILE_AUDIO_VOL_DEFAULT,
    );
    const rMic = remoteMicVolumes[remote.identity];
    let gain = localPct / 100;
    if (rMic && rMic.appliedLocally === false) {
      gain *= clampMobileVolumePercent(rMic.volumePercent) / 100;
    }
    const safeGain = Math.min(2.25, Math.max(0.05, Number(gain.toFixed(4))));
    const screenGain = Number(
      (
        clampMobileVolumePercent(
          localScreenShareVolumes[remote.identity],
          MOBILE_AUDIO_VOL_DEFAULT,
          MOBILE_SCREEN_AUDIO_VOL_MIN,
        ) / 100
      ).toFixed(4),
    );
    for (const pub of remote.audioTrackPublications.values()) {
      const track = pub.track as RemoteAudioTrack | undefined;
      if (track && typeof track.setVolume === "function") {
        try {
          track.setVolume(pub.source === Track.Source.ScreenShareAudio ? screenGain : safeGain);
        } catch {
          // Track may be disposing mid-reconnect
        }
      }
    }
  }
}

export function buildMeetingConversationSummary(
  meeting: MeetingSummary,
  title: string,
  participantCount: number,
  myRole: "owner" | "moderator" | "member",
): ConversationSummaryDTO {
  return {
    id: meeting.conversationId,
    type: "meeting",
    title,
    description: null,
    avatarUrl: null,
    tags: [],
    isBroadcast: false,
    isPublic: false,
    isExternalAllowed: meeting.allowExternalGuests,
    hasExternalParticipants: false,
    hasExternalMember: false,
    myRole,
    memberCount: Math.max(1, participantCount),
    unreadCount: 0,
    isPinned: false,
    pinOrder: null,
    peerUser: null,
    lastMessage: null,
    createdAt: meeting.createdAt,
  };
}

export function attachInAppHotkeyListener(
  hotkey: string | null | undefined,
  onToggleMic: () => void,
): () => void {
  if (!hotkey) return () => {};
  const host = globalThis as {
    addEventListener?: (ev: string, fn: (e: unknown) => void) => void;
    removeEventListener?: (ev: string, fn: (e: unknown) => void) => void;
  };
  if (
    typeof host.addEventListener !== "function" ||
    typeof host.removeEventListener !== "function"
  ) {
    return () => {};
  }
  const onKeyDown = (raw: unknown) => {
    const ev = raw as {
      key?: string;
      code?: string;
      ctrlKey?: boolean;
      shiftKey?: boolean;
      altKey?: boolean;
      metaKey?: boolean;
    };
    if (
      matchesMicHotkey(hotkey, {
        key: String(ev.key ?? ""),
        code: String(ev.code ?? ""),
        ctrlKey: Boolean(ev.ctrlKey),
        shiftKey: Boolean(ev.shiftKey),
        altKey: Boolean(ev.altKey),
        metaKey: Boolean(ev.metaKey),
      })
    ) {
      onToggleMic();
    }
  };
  host.addEventListener("keydown", onKeyDown);
  return () => host.removeEventListener?.("keydown", onKeyDown);
}

export function CallDurationText({
  startedAt,
  style,
}: {
  startedAt: number;
  style?: StyleProp<TextStyle>;
}) {
  const [sec, setSec] = useState(() => Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
  useEffect(() => {
    const id = setInterval(
      () => setSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000))),
      1000,
    );
    return () => clearInterval(id);
  }, [startedAt]);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return <Text style={style}>{h > 0 ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`}</Text>;
}

export function BreakoutCountdownText({
  targetIso,
  style,
  prefix = "",
}: {
  targetIso: string | null | undefined;
  style?: StyleProp<TextStyle>;
  prefix?: string;
}) {
  const [label, setLabel] = useState(() => formatBreakoutCountdown(targetIso));
  useEffect(() => {
    setLabel(formatBreakoutCountdown(targetIso));
    if (!targetIso) return;
    const id = setInterval(() => setLabel(formatBreakoutCountdown(targetIso)), 1000);
    return () => clearInterval(id);
  }, [targetIso]);
  if (!label) return null;
  return <Text style={style}>{`${prefix}${label}`}</Text>;
}

export function MobileVolumeControl({
  value,
  onChange,
  onReset,
  min = MOBILE_AUDIO_VOL_MIN,
  max = MOBILE_AUDIO_VOL_MAX,
  resetValue = MOBILE_AUDIO_VOL_DEFAULT,
  label,
  compact = false,
}: {
  value: number;
  onChange: (next: number) => void;
  onReset?: () => void;
  min?: number;
  max?: number;
  resetValue?: number;
  label?: string;
  compact?: boolean;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const clamped = clampMobileVolumePercent(value, resetValue, min);
  const step = (delta: number) =>
    onChange(clampMobileVolumePercent(clamped + delta, resetValue, min));
  const atMin = clamped <= min;
  const atMax = clamped >= max;

  return (
    <View style={[s.volWrap, compact && s.volWrapCompact]}>
      {label ? (
        <View style={s.volTopRow}>
          <Text style={s.volLabel} numberOfLines={1}>
            {label}
          </Text>
          <Text style={s.volVal}>{clamped}%</Text>
        </View>
      ) : null}
      <View style={s.volControlsRow}>
        <Pressable
          disabled={atMin}
          onPress={() => step(-15)}
          style={[s.stepBtn, atMin && s.stepBtnDisabled]}
          accessibilityLabel="Тише"
        >
          <Ionicons name="remove" size={16} color={colors.text} />
        </Pressable>
        {!label ? <Text style={s.volValInline}>{clamped}%</Text> : null}
        <Pressable onPress={() => (onReset ? onReset() : onChange(resetValue))} style={s.resetBtn}>
          <Text style={s.resetText}>{resetValue}%</Text>
        </Pressable>
        <Pressable
          disabled={atMax}
          onPress={() => step(15)}
          style={[s.stepBtn, atMax && s.stepBtnDisabled]}
          accessibilityLabel="Громче"
        >
          <Ionicons name="add" size={16} color={colors.text} />
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  volWrap: { gap: 6 },
  volWrapCompact: { gap: 4 },
  volTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  volLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600", flex: 1 },
  volVal: { color: colors.primaryText, fontSize: 12, fontWeight: "700" },
  volControlsRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  volValInline: {
    color: colors.text,
    fontSize: 12,
    fontWeight: "700",
    minWidth: 38,
    textAlign: "center",
  },
  stepBtn: {
    width: 30,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnDisabled: { opacity: 0.4 },
  resetBtn: {
    paddingHorizontal: 8,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.accentSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  resetText: { color: colors.primaryText, fontSize: 11, fontWeight: "700" },
}));
