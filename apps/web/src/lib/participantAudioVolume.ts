import {
  Track,
  type AudioProcessorOptions,
  type LocalAudioTrack,
  type RemoteAudioTrack,
  type RemoteParticipant,
  type Room,
  type TrackProcessor,
} from "livekit-client";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  clampAudioVolumePercent,
} from "@lsm/shared";

const PARTICIPANT_VOLUMES_STORAGE_KEY = "lsm_comms_participant_volumes_v1";
const SCREEN_SHARE_VOLUMES_STORAGE_KEY = "lsm_comms_screen_share_volumes_v1";
const MAX_STORED_PARTICIPANTS = 200;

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
  /** true если отправитель уже применил GainNode локально на своём микрофоне (Web/Desktop). */
  appliedLocally: boolean;
}

export function loadSavedParticipantVolumes(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PARTICIPANT_VOLUMES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    let count = 0;
    for (const [identity, val] of Object.entries(parsed)) {
      if (count >= MAX_STORED_PARTICIPANTS) break;
      if (!identity || typeof val !== "number" || !Number.isFinite(val)) continue;
      const clamped = clampAudioVolumePercent(val, AUDIO_VOLUME_DEFAULT_PERCENT);
      if (clamped !== AUDIO_VOLUME_DEFAULT_PERCENT) {
        out[identity] = clamped;
        count++;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveParticipantVolumes(volumes: Record<string, number>): void {
  if (typeof window === "undefined") return;
  try {
    const cleaned: Record<string, number> = {};
    const entries = Object.entries(volumes);
    const slice =
      entries.length > MAX_STORED_PARTICIPANTS
        ? entries.slice(entries.length - MAX_STORED_PARTICIPANTS)
        : entries;
    for (const [identity, val] of slice) {
      if (!identity) continue;
      const clamped = clampAudioVolumePercent(val, AUDIO_VOLUME_DEFAULT_PERCENT);
      if (clamped !== AUDIO_VOLUME_DEFAULT_PERCENT) {
        cleaned[identity] = clamped;
      }
    }
    window.localStorage.setItem(PARTICIPANT_VOLUMES_STORAGE_KEY, JSON.stringify(cleaned));
  } catch {
    // ignore storage errors
  }
}

export function loadSavedScreenShareVolumes(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SCREEN_SHARE_VOLUMES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    let count = 0;
    for (const [identity, val] of Object.entries(parsed)) {
      if (count >= MAX_STORED_PARTICIPANTS) break;
      if (!identity || typeof val !== "number" || !Number.isFinite(val)) continue;
      const clamped = clampScreenAudioVolumePercent(val, SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT);
      if (clamped !== SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT) {
        out[identity] = clamped;
        count++;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveScreenShareVolumes(volumes: Record<string, number>): void {
  if (typeof window === "undefined") return;
  try {
    const cleaned: Record<string, number> = {};
    const entries = Object.entries(volumes);
    const slice =
      entries.length > MAX_STORED_PARTICIPANTS
        ? entries.slice(entries.length - MAX_STORED_PARTICIPANTS)
        : entries;
    for (const [identity, val] of slice) {
      if (!identity) continue;
      const clamped = clampScreenAudioVolumePercent(val, SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT);
      if (clamped !== SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT) {
        cleaned[identity] = clamped;
      }
    }
    window.localStorage.setItem(SCREEN_SHARE_VOLUMES_STORAGE_KEY, JSON.stringify(cleaned));
  } catch {
    // ignore storage errors
  }
}

export function computeEffectiveRemoteGain(input: {
  localVolumePercent: number;
  remoteMicInfo?: RemoteMicVolumeInfo | null;
  muted?: boolean;
}): number {
  if (input.muted) return 0;
  const localPct = clampAudioVolumePercent(
    input.localVolumePercent,
    AUDIO_VOLUME_DEFAULT_PERCENT,
  );
  let gain = localPct / 100;
  if (input.remoteMicInfo && input.remoteMicInfo.appliedLocally === false) {
    const remotePct = clampAudioVolumePercent(
      input.remoteMicInfo.volumePercent,
      AUDIO_VOLUME_DEFAULT_PERCENT,
    );
    gain = gain * (remotePct / 100);
  }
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
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      track.setAudioContext(ctx);
      options.boostedTracks.add(track);
      track.setVolume(safeGain);
      return { usedWebAudioBoost: true, appliedGain: safeGain };
    }
    // Fallback if AudioContext is unavailable in the environment
    const clampedHtml = Math.min(1, safeGain);
    track.setVolume(clampedHtml);
    return { usedWebAudioBoost: false, appliedGain: clampedHtml };
  }

  // safeGain <= 1.0: if previously boosted via WebAudio, set volume first (so elementVolume <= 1)
  // before detaching AudioContext, otherwise livekit-client restores `element.volume = elementVolume`
  // and throws IndexSizeError when elementVolume > 1!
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
    const meta = JSON.parse(p.metadata) as { isAiAgent?: boolean };
    return Boolean(meta?.isAiAgent);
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

/**
 * Управляет локальной громкостью удалённых участников в LiveKit Room (10–150%, плюс mute ИИ-агента).
 * Для 10–100% использует нативный HTMLAudioElement (сохраняя аппаратный AEC и setSinkId);
 * для 101–150% лениво подключает shared AudioContext + GainNode через встроенный RemoteAudioTrack.setAudioContext().
 */
export class RemoteParticipantVolumeManager {
  private boostAudioContext: AudioContext | null = null;
  private boostedTracks = new WeakSet<RemoteAudioTrackLike>();
  private activeBoostTracks = new Set<RemoteAudioTrackLike>();
  private sinkId = "";

  private getOrCreateBoostAudioContext = (): AudioContext | null => {
    if (this.boostAudioContext) {
      if (this.boostAudioContext.state === "suspended") {
        void this.boostAudioContext.resume().catch(() => {});
      }
      return this.boostAudioContext;
    }
    if (typeof window === "undefined") return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx();
      this.boostAudioContext = ctx;
      if (this.sinkId) {
        void this.applySinkIdToContext(ctx, this.sinkId);
      }
      return ctx;
    } catch {
      return null;
    }
  };

  private async applySinkIdToContext(ctx: AudioContext, deviceId: string): Promise<void> {
    const sinkCapable = ctx as AudioContext & {
      setSinkId?: (id: string) => Promise<void>;
    };
    if (typeof sinkCapable.setSinkId !== "function") return;
    try {
      await sinkCapable.setSinkId(deviceId || "");
    } catch {
      // ignore unsupported or stale device id
    }
  }

  setSinkId(deviceId: string): void {
    this.sinkId = deviceId || "";
    if (this.boostAudioContext) {
      void this.applySinkIdToContext(this.boostAudioContext, this.sinkId);
    }
  }

  syncRoom(room: Room, params: SyncRoomVolumesParams): void {
    for (const participant of room.remoteParticipants.values()) {
      const isAgent = isAiAgentRemoteParticipant(participant);
      const localVolumePercent =
        params.localParticipantVolumes[participant.identity] ?? AUDIO_VOLUME_DEFAULT_PERCENT;
      const remoteMicInfo = params.remoteMicVolumes[participant.identity] ?? null;
      const targetGain = computeEffectiveRemoteGain({
        localVolumePercent,
        remoteMicInfo,
        muted: isAgent && params.agentVoiceMuted,
      });

      const screenVolumePercent = clampScreenAudioVolumePercent(
        params.localScreenShareVolumes?.[participant.identity],
        SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
      );
      const screenTargetGain = Number((screenVolumePercent / 100).toFixed(4));

      for (const pub of participant.audioTrackPublications.values()) {
        const remoteTrack = pub.track as RemoteAudioTrack | undefined;
        if (!remoteTrack || typeof remoteTrack.setVolume !== "function") continue;
        // Звук демонстрации экрана регулируется отдельно от микрофона (0–150%)
        const effectiveGain =
          pub.source === Track.Source.ScreenShareAudio ? screenTargetGain : targetGain;
        const result = applyGainToRemoteAudioTrack(remoteTrack, effectiveGain, {
          getBoostAudioContext: this.getOrCreateBoostAudioContext,
          boostedTracks: this.boostedTracks,
        });
        if (result.usedWebAudioBoost) {
          this.activeBoostTracks.add(remoteTrack);
        } else {
          this.activeBoostTracks.delete(remoteTrack);
        }
      }
    }
  }

  dispose(): void {
    for (const track of this.activeBoostTracks) {
      try {
        track.setVolume(1);
        track.setAudioContext?.(undefined);
      } catch {
        // ignore
      }
    }
    this.activeBoostTracks.clear();
    if (this.boostAudioContext) {
      void this.boostAudioContext.close().catch(() => {});
      this.boostAudioContext = null;
    }
  }
}

/**
 * Стерео-совместимый WebAudio GainNode-процессор для исходящего звука демонстрации экрана (0–150%).
 * Не использует RNNoise или high-pass, чтобы не искажать музыку и видео со стрима.
 */
export class ScreenShareAudioGainProcessor
  implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions>
{
  name = "lsm-screen-audio-gain";
  processedTrack?: MediaStreamTrack;

  private gainPercent: number;
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private destinationNode: MediaStreamAudioDestinationNode | null = null;

  constructor(gainPercent: number = SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT) {
    this.gainPercent = clampScreenAudioVolumePercent(gainPercent);
  }

  async init(opts: AudioProcessorOptions): Promise<void> {
    this.teardownGraph();
    this.audioContext = opts.audioContext;
    const ctx = opts.audioContext;
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }

    const inputStream = new MediaStream([opts.track]);
    const source = ctx.createMediaStreamSource(inputStream);
    const gain = ctx.createGain();
    const destination = ctx.createMediaStreamDestination();

    let limiter: DynamicsCompressorNode | null = null;
    if (typeof ctx.createDynamicsCompressor === "function") {
      limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.0;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.08;
    }

    this.sourceNode = source;
    this.gainNode = gain;
    this.limiterNode = limiter;
    this.destinationNode = destination;

    this.applyGain(ctx.currentTime);
    source.connect(gain);
    if (limiter) {
      gain.connect(limiter);
      limiter.connect(destination);
    } else {
      gain.connect(destination);
    }

    this.processedTrack = destination.stream.getAudioTracks()[0];
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    await this.init(opts);
  }

  updateGain(nextGainPercent: number): void {
    this.gainPercent = clampScreenAudioVolumePercent(nextGainPercent);
    if (this.audioContext) {
      this.applyGain(this.audioContext.currentTime);
    }
  }

  private applyGain(now: number): void {
    if (!this.gainNode) return;
    const linear = this.gainPercent / 100;
    try {
      this.gainNode.gain.setTargetAtTime(linear, now, 0.015);
    } catch {
      this.gainNode.gain.value = linear;
    }
  }

  private teardownGraph(): void {
    try {
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.gainNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.limiterNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.processedTrack?.stop();
    } catch {
      // ignore
    }
    this.sourceNode = null;
    this.gainNode = null;
    this.limiterNode = null;
    this.destinationNode = null;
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
  private queue: Promise<unknown> = Promise.resolve();

  updateVolumeFast(track: LocalAudioTrack | null | undefined, volumePercent: number): boolean {
    if (!track || track.isStopped) return false;
    if (this.boundTrack === track && this.processor && track.getProcessor() === this.processor) {
      this.processor.updateGain(volumePercent);
      return true;
    }
    return false;
  }

  apply(track: LocalAudioTrack | null | undefined, volumePercent: number): Promise<void> {
    const task = this.queue.then(() => this.applyInternal(track, volumePercent));
    this.queue = task.catch(() => undefined);
    return task;
  }

  dispose(): Promise<void> {
    const task = this.queue.then(() => this.disposeInternal());
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async applyInternal(
    track: LocalAudioTrack | null | undefined,
    rawVolumePercent: number,
  ): Promise<void> {
    const vol = clampScreenAudioVolumePercent(rawVolumePercent);
    if (!track || track.isStopped) {
      await this.disposeInternal();
      return;
    }
    if (this.boundTrack === track && this.processor && track.getProcessor() === this.processor) {
      this.processor.updateGain(vol);
      return;
    }
    if (vol === SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT) {
      return;
    }
    if (this.boundTrack && this.boundTrack !== track) {
      await this.disposeInternal();
    }
    const processor = new ScreenShareAudioGainProcessor(vol);
    try {
      await track.setProcessor(processor);
      this.processor = processor;
      this.boundTrack = track;
    } catch {
      try {
        await processor.destroy();
      } catch {
        // ignore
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
    if (track && !track.isStopped && track.getProcessor() === proc) {
      try {
        await track.stopProcessor();
      } catch {
        // ignore
      }
    } else if (proc) {
      try {
        await proc.destroy();
      } catch {
        // ignore
      }
    }
  }
}
