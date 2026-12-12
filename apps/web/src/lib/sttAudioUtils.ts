import {
  type LocalTrackPublication,
  type Room,
  RoomEvent,
  Track,
  TrackEvent,
} from "livekit-client";

export const STT_MIN_RMS_THRESHOLD = 0.007;
export const STT_NOISE_FLOOR_MAX = 0.03;
export const STT_NOISE_FLOOR_MULTIPLIER = 2.2;

const STT_WORKLET_NAME = "lsm-stt-vad-processor";
const STT_WORKLET_SOURCE = `class LsmSttVadProcessor extends AudioWorkletProcessor{constructor(){super();this._b=new Float32Array(4096);this._p=0;}process(inputs){const ch=inputs[0]&&inputs[0][0];if(!ch)return true;let i=0;while(i<ch.length){const n=Math.min(4096-this._p,ch.length-i);this._b.set(ch.subarray(i,i+n),this._p);this._p+=n;i+=n;if(this._p>=4096){const out=this._b;this._b=new Float32Array(4096);this._p=0;this.port.postMessage(out.buffer,[out.buffer]);}}return true;}}registerProcessor("${STT_WORKLET_NAME}",LsmSttVadProcessor);`;

export function downsamplePcm(
  input: Float32Array,
  srcRate: number,
  targetRate = 16_000,
): Float32Array {
  if (srcRate === targetRate) return new Float32Array(input);
  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcIdx = i * ratio;
    const idx0 = Math.floor(srcIdx);
    const idx1 = Math.min(input.length - 1, idx0 + 1);
    const frac = srcIdx - idx0;
    out[i] = input[idx0]! * (1 - frac) + input[idx1]! * frac;
  }
  return out;
}

export async function createSttWorkletNode(
  audioCtx: AudioContext,
  isAlive: () => boolean,
  onFrame: (frame: Float32Array) => void,
): Promise<AudioWorkletNode | null> {
  if (
    typeof AudioWorkletNode === "undefined" ||
    !audioCtx.audioWorklet ||
    typeof URL.createObjectURL !== "function"
  ) {
    return null;
  }
  const workletUrl = URL.createObjectURL(
    new Blob([STT_WORKLET_SOURCE], { type: "application/javascript" }),
  );
  try {
    await audioCtx.audioWorklet.addModule(workletUrl);
    if (!isAlive()) return null;
    const worklet = new AudioWorkletNode(audioCtx, STT_WORKLET_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
    });
    worklet.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => onFrame(new Float32Array(ev.data));
    return worklet;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(workletUrl);
  }
}

export function computeVadDynamicThreshold(noiseFloorRms: number): number {
  const clamped = Number.isFinite(noiseFloorRms)
    ? Math.max(0, Math.min(STT_NOISE_FLOOR_MAX, noiseFloorRms))
    : 0;
  return Math.max(STT_MIN_RMS_THRESHOLD, clamped * STT_NOISE_FLOOR_MULTIPLIER);
}

export function updateNoiseFloorAfterLongChunk(
  currentNoiseFloor: number,
  chunkMinRms: number,
  dynamicThreshold: number,
): number {
  if (!Number.isFinite(chunkMinRms) || chunkMinRms < dynamicThreshold * 0.85) {
    return currentNoiseFloor;
  }
  return Math.min(STT_NOISE_FLOOR_MAX, Math.max(currentNoiseFloor, chunkMinRms * 1.12));
}

export interface MicTrackSnapshot {
  enabled: boolean;
  track: MediaStreamTrack | null;
}

export function resolveActiveMicTrack(
  room: Pick<Room, "localParticipant">,
  processedMicTrack?: MediaStreamTrack | null,
): MicTrackSnapshot {
  const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
  const processorTrack = pub?.track?.getProcessor()?.processedTrack ?? null;
  const rawTrack = pub?.track?.mediaStreamTrack ?? null;
  const candidates = [processedMicTrack ?? null, processorTrack, rawTrack];
  const liveTrack =
    candidates.find((t): t is MediaStreamTrack => Boolean(t && t.readyState === "live")) ?? null;
  const enabled = Boolean(
    pub && liveTrack && !pub.isMuted && room.localParticipant.isMicrophoneEnabled,
  );
  return { enabled, track: enabled ? liveTrack : null };
}

export function subscribeLocalMicSync(room: Room, onSync: () => void): () => void {
  let observedTrack: MediaStreamTrack | null = null;
  let observedLkTrack: LocalTrackPublication["track"] | null = null;
  let retryTimer: number | null = null;

  const clearRetry = () => {
    if (retryTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const handleTrackLifecycle = () => {
    syncAndRebind();
    clearRetry();
    if (typeof window !== "undefined") {
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        syncAndRebind();
      }, 150);
    }
  };

  const detachTrackListeners = () => {
    if (observedTrack) {
      observedTrack.removeEventListener("ended", handleTrackLifecycle);
      observedTrack = null;
    }
    if (observedLkTrack) {
      observedLkTrack.off(TrackEvent.Restarted, handleTrackLifecycle);
      observedLkTrack = null;
    }
  };

  const syncAndRebind = () => {
    const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
    const nextLkTrack = pub?.track ?? null;
    const nextMediaTrack =
      nextLkTrack?.getProcessor()?.processedTrack ?? nextLkTrack?.mediaStreamTrack ?? null;
    if (nextLkTrack !== observedLkTrack || nextMediaTrack !== observedTrack) {
      detachTrackListeners();
      if (nextMediaTrack) {
        nextMediaTrack.addEventListener("ended", handleTrackLifecycle);
        observedTrack = nextMediaTrack;
      }
      if (nextLkTrack) {
        nextLkTrack.on(TrackEvent.Restarted, handleTrackLifecycle);
        observedLkTrack = nextLkTrack;
      }
    }
    onSync();
  };

  const events = [
    RoomEvent.LocalTrackPublished,
    RoomEvent.LocalTrackUnpublished,
    RoomEvent.TrackMuted,
    RoomEvent.TrackUnmuted,
    RoomEvent.ActiveDeviceChanged,
    RoomEvent.Connected,
    RoomEvent.Reconnected,
  ];
  for (const e of events) room.on(e, syncAndRebind);
  syncAndRebind();

  return () => {
    clearRetry();
    detachTrackListeners();
    for (const e of events) room.off(e, syncAndRebind);
  };
}

export async function resumeAudioContextWithRecovery(
  audioCtx: AudioContext,
  opts: {
    timeoutMs?: number;
    isAlive: () => boolean;
    onResumed?: () => void;
    onSuspended?: () => void;
  },
): Promise<() => void> {
  const timeoutMs = opts.timeoutMs ?? 600;
  const tryResume = () => {
    if (!opts.isAlive() || audioCtx.state !== "suspended") return;
    void audioCtx.resume().catch(() => {});
  };

  if (audioCtx.state === "suspended") {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        audioCtx.resume().catch(() => {}),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  const onVisibility = () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") tryResume();
  };
  const onStateChange = () => {
    if (!opts.isAlive()) return;
    if (audioCtx.state === "running") opts.onResumed?.();
    else if (audioCtx.state === "suspended") {
      opts.onSuspended?.();
      tryResume();
    }
  };

  audioCtx.addEventListener?.("statechange", onStateChange);
  if (typeof window !== "undefined") {
    window.addEventListener("pointerdown", tryResume, { passive: true });
    window.addEventListener("keydown", tryResume, { passive: true });
    window.addEventListener("focus", tryResume);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }

  return () => {
    audioCtx.removeEventListener?.("statechange", onStateChange);
    if (typeof window !== "undefined") {
      window.removeEventListener("pointerdown", tryResume);
      window.removeEventListener("keydown", tryResume);
      window.removeEventListener("focus", tryResume);
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}
