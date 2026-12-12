import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  clampAudioVolumePercent,
} from "@lsm/shared/client";
import {
  type AudioProcessorOptions,
  type LocalAudioTrack,
  type RemoteAudioTrack,
  type RemoteParticipant,
  type Room,
  Track,
  type TrackProcessor,
} from "livekit-client";
import {
  applyLinearGain,
  createGainLimiterGraph,
  disconnectNodes,
  disposeTrackProcessorBinding,
  type GainLimiterGraph,
  SerializedQueue,
} from "./audioGainGraph";
import { getAudioContextCtor } from "./soundEffects";

const PARTICIPANT_VOLUMES_KEY = "lsm_comms_participant_volumes_v1";
const SCREEN_SHARE_VOLUMES_KEY = "lsm_comms_screen_share_volumes_v1";
const MAX_STORED = 200;
const VOLUME_SAVE_DEBOUNCE_MS = 250;

interface PendingVolumeWrite {
  payload: string;
  timer: ReturnType<typeof setTimeout>;
}
const pendingVolumeWrites = new Map<string, PendingVolumeWrite>();
let volumeFlushAttached = false;

function flushVolumeWrites(): void {
  if (typeof window === "undefined") {
    pendingVolumeWrites.clear();
    return;
  }
  for (const [key, entry] of Array.from(pendingVolumeWrites.entries())) {
    clearTimeout(entry.timer);
    pendingVolumeWrites.delete(key);
    try {
      window.localStorage.setItem(key, entry.payload);
    } catch {
      /* ignore */
    }
  }
}

export const SCREEN_AUDIO_VOLUME_MIN_PERCENT = 0;
export const SCREEN_AUDIO_VOLUME_MAX_PERCENT = 150;
export const SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT = 100;
export {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  clampAudioVolumePercent,
};

export function clampScreenAudioVolumePercent(
  value: unknown,
  fallback = SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(
    SCREEN_AUDIO_VOLUME_MAX_PERCENT,
    Math.max(SCREEN_AUDIO_VOLUME_MIN_PERCENT, Math.round(value)),
  );
}

export interface RemoteMicVolumeInfo {
  volumePercent: number;
  appliedLocally: boolean;
}

function loadVolumeMap(
  key: string,
  clamp: (v: unknown, fb: number) => number,
  def: number,
): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = pendingVolumeWrites.get(key)?.payload ?? window.localStorage.getItem(key);
    const parsed = JSON.parse(raw || "null") as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [id, val] of Object.entries(parsed)) {
      if (Object.keys(out).length >= MAX_STORED) break;
      if (!id || typeof val !== "number" || !Number.isFinite(val)) continue;
      const c = clamp(val, def);
      if (c !== def) out[id] = c;
    }
    return out;
  } catch {
    return {};
  }
}

function saveVolumeMap(
  key: string,
  map: Record<string, number>,
  clamp: (v: unknown, fb: number) => number,
  def: number,
): void {
  if (typeof window === "undefined") return;
  if (!volumeFlushAttached && typeof window.addEventListener === "function") {
    volumeFlushAttached = true;
    window.addEventListener("pagehide", flushVolumeWrites);
    window.addEventListener("beforeunload", flushVolumeWrites);
  }
  try {
    const cleaned: Record<string, number> = {};
    for (const [id, val] of Object.entries(map).slice(-MAX_STORED)) {
      if (!id) continue;
      const c = clamp(val, def);
      if (c !== def) cleaned[id] = c;
    }
    const payload = JSON.stringify(cleaned);
    const prev = pendingVolumeWrites.get(key);
    if (prev) clearTimeout(prev.timer);
    const timer = setTimeout(() => {
      const current = pendingVolumeWrites.get(key);
      if (!current) return;
      pendingVolumeWrites.delete(key);
      try {
        window.localStorage.setItem(key, current.payload);
      } catch {
        /* ignore */
      }
    }, VOLUME_SAVE_DEBOUNCE_MS);
    (timer as unknown as { unref?: () => void }).unref?.();
    pendingVolumeWrites.set(key, { payload, timer });
  } catch {
    /* ignore */
  }
}

export const loadSavedParticipantVolumes = () =>
  loadVolumeMap(PARTICIPANT_VOLUMES_KEY, clampAudioVolumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
export const saveParticipantVolumes = (v: Record<string, number>) =>
  saveVolumeMap(PARTICIPANT_VOLUMES_KEY, v, clampAudioVolumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
export const loadSavedScreenShareVolumes = () =>
  loadVolumeMap(
    SCREEN_SHARE_VOLUMES_KEY,
    clampScreenAudioVolumePercent,
    SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  );
export const saveScreenShareVolumes = (v: Record<string, number>) =>
  saveVolumeMap(
    SCREEN_SHARE_VOLUMES_KEY,
    v,
    clampScreenAudioVolumePercent,
    SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  );

export function computeEffectiveRemoteGain(input: {
  localVolumePercent: number;
  remoteMicInfo?: RemoteMicVolumeInfo | null;
  muted?: boolean;
}): number {
  if (input.muted) return 0;
  let gain = clampAudioVolumePercent(input.localVolumePercent, AUDIO_VOLUME_DEFAULT_PERCENT) / 100;
  if (input.remoteMicInfo && input.remoteMicInfo.appliedLocally === false)
    gain *=
      clampAudioVolumePercent(input.remoteMicInfo.volumePercent, AUDIO_VOLUME_DEFAULT_PERCENT) /
      100;
  return Math.min(2.25, Math.max(0.05, Number(gain.toFixed(4))));
}

export interface RemoteAudioTrackLike {
  setVolume: (volume: number) => void;
  setAudioContext?: (audioContext: AudioContext | undefined) => void;
}

export function applyGainToRemoteAudioTrack(
  track: RemoteAudioTrackLike,
  gain: number,
  options: {
    getBoostAudioContext: () => AudioContext | null;
    boostedTracks: WeakSet<RemoteAudioTrackLike>;
  },
): { usedWebAudioBoost: boolean; appliedGain: number } {
  const safeGain = Number.isFinite(gain) ? Math.max(0, Math.min(2.25, gain)) : 1;
  if (safeGain > 1) {
    const ctx = options.getBoostAudioContext();
    if (ctx && typeof track.setAudioContext === "function") {
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      track.setAudioContext(ctx);
      options.boostedTracks.add(track);
      track.setVolume(safeGain);
      return { usedWebAudioBoost: true, appliedGain: safeGain };
    }
    const clampedHtml = Math.min(1, safeGain);
    track.setVolume(clampedHtml);
    return { usedWebAudioBoost: false, appliedGain: clampedHtml };
  }
  track.setVolume(safeGain);
  if (options.boostedTracks.has(track) && typeof track.setAudioContext === "function") {
    track.setAudioContext(undefined);
    options.boostedTracks.delete(track);
  }
  return { usedWebAudioBoost: false, appliedGain: safeGain };
}

function isAiAgentRemoteParticipant(p: RemoteParticipant): boolean {
  if (p.identity.startsWith("agent:")) return true;
  if (!p.metadata) return false;
  try {
    return Boolean((JSON.parse(p.metadata) as { isAiAgent?: boolean })?.isAiAgent);
  } catch {
    return false;
  }
}

export interface SyncRoomVolumesParams {
  localParticipantVolumes: Record<string, number>;
  localScreenShareVolumes?: Record<string, number>;
  remoteMicVolumes: Record<string, RemoteMicVolumeInfo>;
  agentVoiceMuted: boolean;
}

export class RemoteParticipantVolumeManager {
  private boostAudioContext: AudioContext | null = null;
  private boostedTracks = new WeakSet<RemoteAudioTrackLike>();
  private activeBoostTracks = new Set<RemoteAudioTrackLike>();
  private sinkId = "";

  private getOrCreateBoostAudioContext = (): AudioContext | null => {
    if (this.boostAudioContext) {
      if (this.boostAudioContext.state === "suspended")
        void this.boostAudioContext.resume().catch(() => {});
      return this.boostAudioContext;
    }
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx();
      this.boostAudioContext = ctx;
      if (this.sinkId) void this.applySinkIdToContext(ctx, this.sinkId);
      return ctx;
    } catch {
      return null;
    }
  };

  private async applySinkIdToContext(ctx: AudioContext, deviceId: string): Promise<void> {
    const sinkCapable = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (typeof sinkCapable.setSinkId === "function") {
      try {
        await sinkCapable.setSinkId(deviceId || "");
      } catch {
        /* ignore */
      }
    }
  }

  setSinkId(deviceId: string): void {
    this.sinkId = deviceId || "";
    if (this.boostAudioContext) void this.applySinkIdToContext(this.boostAudioContext, this.sinkId);
  }

  syncRoom(room: Room, params: SyncRoomVolumesParams): void {
    for (const p of room.remoteParticipants.values()) {
      const targetGain = computeEffectiveRemoteGain({
        localVolumePercent:
          params.localParticipantVolumes[p.identity] ?? AUDIO_VOLUME_DEFAULT_PERCENT,
        remoteMicInfo: params.remoteMicVolumes[p.identity] ?? null,
        muted: isAiAgentRemoteParticipant(p) && params.agentVoiceMuted,
      });
      const screenTargetGain = Number(
        (
          clampScreenAudioVolumePercent(
            params.localScreenShareVolumes?.[p.identity],
            SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
          ) / 100
        ).toFixed(4),
      );
      for (const pub of p.audioTrackPublications.values()) {
        const track = pub.track as RemoteAudioTrack | undefined;
        if (!track || typeof track.setVolume !== "function") continue;
        const res = applyGainToRemoteAudioTrack(
          track,
          pub.source === Track.Source.ScreenShareAudio ? screenTargetGain : targetGain,
          {
            getBoostAudioContext: this.getOrCreateBoostAudioContext,
            boostedTracks: this.boostedTracks,
          },
        );
        if (res.usedWebAudioBoost) this.activeBoostTracks.add(track);
        else this.activeBoostTracks.delete(track);
      }
    }
  }

  dispose(): void {
    for (const track of this.activeBoostTracks) {
      try {
        track.setVolume(1);
        track.setAudioContext?.(undefined);
      } catch {
        /* ignore */
      }
    }
    this.activeBoostTracks.clear();
    if (this.boostAudioContext) {
      void this.boostAudioContext.close().catch(() => {});
      this.boostAudioContext = null;
    }
  }
}

export class ScreenShareAudioGainProcessor
  implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions>
{
  name = "lsm-screen-audio-gain";
  processedTrack?: MediaStreamTrack;
  private gainPercent: number;
  private audioContext: AudioContext | null = null;
  private graph: GainLimiterGraph | null = null;

  constructor(gainPercent = SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT) {
    this.gainPercent = clampScreenAudioVolumePercent(gainPercent);
  }
  async init(opts: AudioProcessorOptions): Promise<void> {
    this.teardownGraph();
    this.audioContext = opts.audioContext;
    if (opts.audioContext.state === "suspended") await opts.audioContext.resume().catch(() => {});
    const g = createGainLimiterGraph(opts.audioContext, opts.track, -1.0);
    this.graph = g;
    applyLinearGain(g.gain, this.gainPercent / 100, opts.audioContext.currentTime);
    g.source.connect(g.gain);
    this.processedTrack = g.processedTrack;
  }
  async restart(opts: AudioProcessorOptions): Promise<void> {
    await this.init(opts);
  }
  updateGain(nextGainPercent: number): void {
    this.gainPercent = clampScreenAudioVolumePercent(nextGainPercent);
    if (this.audioContext && this.graph)
      applyLinearGain(this.graph.gain, this.gainPercent / 100, this.audioContext.currentTime);
  }
  private teardownGraph(): void {
    if (this.graph)
      disconnectNodes(
        [this.graph.source, this.graph.gain, this.graph.limiter],
        this.processedTrack,
      );
    this.graph = null;
    this.processedTrack = undefined;
  }
  async destroy(): Promise<void> {
    this.teardownGraph();
    this.audioContext = null;
  }
}

export class ScreenShareAudioGainManager {
  private processor: ScreenShareAudioGainProcessor | null = null;
  private boundTrack: LocalAudioTrack | null = null;
  private queue = new SerializedQueue();

  updateVolumeFast(track: LocalAudioTrack | null | undefined, volumePercent: number): boolean {
    if (
      track &&
      !track.isStopped &&
      this.boundTrack === track &&
      this.processor &&
      track.getProcessor() === this.processor
    ) {
      this.processor.updateGain(volumePercent);
      return true;
    }
    return false;
  }
  apply(track: LocalAudioTrack | null | undefined, volumePercent: number) {
    return this.queue.run(() => this.applyInternal(track, volumePercent));
  }
  dispose() {
    return this.queue.run(() => this.disposeInternal());
  }

  private async applyInternal(
    track: LocalAudioTrack | null | undefined,
    rawVol: number,
  ): Promise<void> {
    const vol = clampScreenAudioVolumePercent(rawVol);
    if (!track || track.isStopped) return this.disposeInternal();
    if (this.updateVolumeFast(track, vol) || vol === SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT) return;
    if (this.boundTrack && this.boundTrack !== track) await this.disposeInternal();
    const proc = new ScreenShareAudioGainProcessor(vol);
    try {
      await track.setProcessor(proc);
      this.processor = proc;
      this.boundTrack = track;
    } catch {
      try {
        await proc.destroy();
      } catch {
        /* ignore */
      }
      this.processor = null;
      this.boundTrack = null;
    }
  }

  private async disposeInternal(): Promise<void> {
    const track = this.boundTrack;
    const proc = this.processor;
    this.boundTrack = null;
    this.processor = null;
    await disposeTrackProcessorBinding(track, proc);
  }
}
