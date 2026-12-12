import type { LocalAudioTrack } from "livekit-client";

export interface GainLimiterGraph {
  source: MediaStreamAudioSourceNode;
  gain: GainNode;
  limiter: DynamicsCompressorNode | null;
  destination: MediaStreamAudioDestinationNode;
  processedTrack: MediaStreamTrack | undefined;
}

export function createGainLimiterGraph(
  ctx: AudioContext,
  track: MediaStreamTrack,
  threshold = -1.5,
): GainLimiterGraph {
  const source = ctx.createMediaStreamSource(new MediaStream([track]));
  const gain = ctx.createGain();
  const destination = ctx.createMediaStreamDestination();
  let limiter: DynamicsCompressorNode | null = null;
  if (typeof ctx.createDynamicsCompressor === "function") {
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = threshold;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.08;
    gain.connect(limiter);
    limiter.connect(destination);
  } else {
    gain.connect(destination);
  }
  return {
    source,
    gain,
    limiter,
    destination,
    processedTrack: destination.stream.getAudioTracks()[0],
  };
}

export function applyLinearGain(gainNode: GainNode | null, linear: number, now: number): void {
  if (!gainNode) return;
  try {
    gainNode.gain.setTargetAtTime(linear, now, 0.015);
  } catch {
    gainNode.gain.value = linear;
  }
}

export function disconnectNodes(
  nodes: Array<AudioNode | null | undefined>,
  processedTrack?: MediaStreamTrack,
): void {
  for (const n of nodes) {
    try {
      n?.disconnect();
    } catch {
      /* ignore */
    }
  }
  try {
    processedTrack?.stop();
  } catch {
    /* ignore */
  }
}

export async function disposeTrackProcessorBinding<TProc extends { destroy(): Promise<void> }>(
  track: LocalAudioTrack | null,
  proc: TProc | null,
): Promise<void> {
  if (track && !track.isStopped && track.getProcessor() === (proc as unknown)) {
    try {
      await track.stopProcessor();
    } catch {
      /* ignore */
    }
  } else if (proc) {
    try {
      await proc.destroy();
    } catch {
      /* ignore */
    }
  }
}

export class SerializedQueue {
  private queue: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queue.then(fn);
    this.queue = task.catch(() => undefined);
    return task;
  }
}
