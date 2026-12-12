import { AUDIO_VOLUME_DEFAULT_PERCENT, clampAudioVolumePercent } from "@lsm/shared/client";
import { loadRnnoise, RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";
import type {
  AudioCaptureOptions,
  AudioProcessorOptions,
  LocalAudioTrack,
  Track,
  TrackProcessor,
} from "livekit-client";
import {
  applyLinearGain,
  createGainLimiterGraph,
  disconnectNodes,
  disposeTrackProcessorBinding,
  SerializedQueue,
} from "./audioGainGraph";
import {
  DEFAULT_NOISE_SUPPRESSION,
  type NoiseSuppressionConfig,
  type NoiseSuppressionMode,
  sanitizeNoiseSuppressionConfig,
} from "./mediaPrefs";

export type { NoiseSuppressionConfig };

const RNNOISE_ASSET_URLS = {
  wasmUrl: "/rnnoise/rnnoise.wasm",
  simdWasmUrl: "/rnnoise/rnnoise_simd.wasm",
  workletUrl: "/rnnoise/workletProcessor.js",
} as const;

export function buildAudioCaptureOptions(
  ns: NoiseSuppressionConfig = DEFAULT_NOISE_SUPPRESSION,
  deviceId?: string,
): AudioCaptureOptions {
  return {
    echoCancellation: true,
    noiseSuppression: ns.mode !== "off",
    autoGainControl: true,
    voiceIsolation: ns.mode === "enhanced",
    ...(deviceId ? { deviceId } : {}),
  };
}

async function applyAudioConstraintsToTrack(
  track: MediaStreamTrack | null | undefined,
  config: NoiseSuppressionConfig,
): Promise<boolean> {
  if (track?.readyState !== "live" || typeof track.applyConstraints !== "function") return false;
  const base = {
    echoCancellation: true,
    autoGainControl: true,
    noiseSuppression: config.mode !== "off",
  };
  try {
    await track.applyConstraints({
      ...base,
      voiceIsolation: config.mode === "enhanced",
    } as MediaTrackConstraints);
    return true;
  } catch {
    try {
      await track.applyConstraints(base);
      return true;
    } catch {
      return false;
    }
  }
}

let cachedRnnoiseWasm: Promise<ArrayBuffer> | null = null;
const registeredRnnoiseContexts = new WeakMap<BaseAudioContext, Promise<boolean>>();

function getRnnoiseWasmBinary(): Promise<ArrayBuffer> {
  if (!cachedRnnoiseWasm) {
    cachedRnnoiseWasm = loadRnnoise({
      url: RNNOISE_ASSET_URLS.wasmUrl,
      simdUrl: RNNOISE_ASSET_URLS.simdWasmUrl,
    }).catch((err) => {
      cachedRnnoiseWasm = null;
      throw err;
    });
  }
  return cachedRnnoiseWasm;
}

async function ensureRnnoiseWorkletRegistered(audioContext: BaseAudioContext): Promise<boolean> {
  if (!audioContext.audioWorklet) return false;
  const existing = registeredRnnoiseContexts.get(audioContext);
  if (existing !== undefined) return existing;
  const reg = audioContext.audioWorklet
    .addModule(RNNOISE_ASSET_URLS.workletUrl)
    .then(() => true)
    .catch(() => false);
  registeredRnnoiseContexts.set(audioContext, reg);
  return reg;
}

export type NoiseSuppressionEngine =
  | "off"
  | "webrtc"
  | "rnnoise-wasm"
  | "webaudio-filters"
  | "gain-only";

export class NoiseSuppressionTrackProcessor
  implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions>
{
  name = "lsm-noise-suppression";
  processedTrack?: MediaStreamTrack;
  engine: NoiseSuppressionEngine = "webaudio-filters";
  readonly enableRnnoise: boolean;
  private strength: number;
  private gainPercent: number;
  private audioContext: AudioContext | null = null;
  private nodes: {
    source: MediaStreamAudioSourceNode | null;
    highPass: BiquadFilterNode | null;
    rnnoise: RnnoiseWorkletNode | null;
    dryDelay: DelayNode | null;
    wetGain: GainNode | null;
    dryGain: GainNode | null;
    outputGain: GainNode | null;
    limiter: DynamicsCompressorNode | null;
  } = {
    source: null,
    highPass: null,
    rnnoise: null,
    dryDelay: null,
    wetGain: null,
    dryGain: null,
    outputGain: null,
    limiter: null,
  };

  constructor(
    strength = DEFAULT_NOISE_SUPPRESSION.strength,
    options?: { enableRnnoise?: boolean; gainPercent?: number },
  ) {
    this.strength = Math.min(100, Math.max(0, Math.round(strength)));
    this.enableRnnoise = options?.enableRnnoise ?? true;
    this.gainPercent = clampAudioVolumePercent(options?.gainPercent, AUDIO_VOLUME_DEFAULT_PERCENT);
  }

  async init(opts: AudioProcessorOptions): Promise<void> {
    this.teardownGraph();
    const ctx = opts.audioContext;
    this.audioContext = ctx;
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    const graph = createGainLimiterGraph(ctx, opts.track, -1.5);
    this.nodes.source = graph.source;
    this.nodes.outputGain = graph.gain;
    this.nodes.limiter = graph.limiter;
    applyLinearGain(graph.gain, this.gainPercent / 100, ctx.currentTime);
    if (!this.enableRnnoise) {
      this.engine = "gain-only";
      graph.source.connect(graph.gain);
      this.processedTrack = graph.processedTrack;
      return;
    }

    const highPass = ctx.createBiquadFilter();
    highPass.type = "highpass";
    highPass.frequency.value = 75;
    highPass.Q.value = Math.SQRT1_2;
    this.nodes.highPass = highPass;
    graph.source.connect(highPass);

    let rnnoiseNode: RnnoiseWorkletNode | null = null;
    try {
      const [workletOk, wasmBinary] = await Promise.all([
        ensureRnnoiseWorkletRegistered(ctx),
        getRnnoiseWasmBinary(),
      ]);
      if (workletOk && wasmBinary.byteLength > 0) {
        rnnoiseNode = new RnnoiseWorkletNode(ctx, {
          maxChannels: 1,
          wasmBinary: wasmBinary.slice(0),
        });
        this.nodes.rnnoise = rnnoiseNode;
        this.engine = "rnnoise-wasm";
      }
    } catch {
      rnnoiseNode = null;
    }

    if (rnnoiseNode) {
      const dryDelay = ctx.createDelay(0.05);
      const wetGain = ctx.createGain();
      const dryGain = ctx.createGain();
      dryDelay.delayTime.value = 480 / Math.max(8000, ctx.sampleRate || 48000);
      this.nodes.dryDelay = dryDelay;
      this.nodes.wetGain = wetGain;
      this.nodes.dryGain = dryGain;
      this.applyMixGains(ctx.currentTime);
      highPass.connect(rnnoiseNode);
      rnnoiseNode.connect(wetGain);
      wetGain.connect(graph.gain);
      highPass.connect(dryDelay);
      dryDelay.connect(dryGain);
      dryGain.connect(graph.gain);
    } else {
      this.engine = "webaudio-filters";
      highPass.connect(graph.gain);
    }
    this.processedTrack = graph.processedTrack;
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    await this.init(opts);
  }
  updateStrength(nextStrength: number): void {
    this.strength = Math.min(100, Math.max(0, Math.round(nextStrength)));
    if (this.audioContext) this.applyMixGains(this.audioContext.currentTime);
  }
  updateGain(nextGainPercent: number): void {
    this.gainPercent = clampAudioVolumePercent(nextGainPercent, AUDIO_VOLUME_DEFAULT_PERCENT);
    if (this.audioContext)
      applyLinearGain(this.nodes.outputGain, this.gainPercent / 100, this.audioContext.currentTime);
  }
  getGainPercent(): number {
    return this.gainPercent;
  }

  private applyMixGains(now: number): void {
    const w = this.strength / 100;
    applyLinearGain(this.nodes.wetGain, w, now);
    applyLinearGain(this.nodes.dryGain, 1 - w, now);
  }
  private teardownGraph(): void {
    try {
      this.nodes.rnnoise?.disconnect();
      this.nodes.rnnoise?.destroy();
    } catch {
      /* ignore */
    }
    disconnectNodes(Object.values(this.nodes), this.processedTrack);
    this.nodes = {
      source: null,
      highPass: null,
      rnnoise: null,
      dryDelay: null,
      wetGain: null,
      dryGain: null,
      outputGain: null,
      limiter: null,
    };
    this.processedTrack = undefined;
  }
  async destroy(): Promise<void> {
    this.teardownGraph();
    this.audioContext = null;
  }
}

export interface NoiseSuppressionApplyResult {
  appliedMode: NoiseSuppressionMode;
  engine: NoiseSuppressionEngine;
  warning: string | null;
}

export class NoiseSuppressionManager {
  private processor: NoiseSuppressionTrackProcessor | null = null;
  private boundTrack: LocalAudioTrack | null = null;
  private queue = new SerializedQueue();

  apply(
    track: LocalAudioTrack | null | undefined,
    config: NoiseSuppressionConfig,
    micVolumePercent = AUDIO_VOLUME_DEFAULT_PERCENT,
  ) {
    return this.queue.run(() => this.applyInternal(track, config, micVolumePercent));
  }
  updateVolumeFast(track: LocalAudioTrack | null | undefined, micVolumePercent: number): boolean {
    if (
      track &&
      !track.isStopped &&
      this.boundTrack === track &&
      this.processor &&
      track.getProcessor() === this.processor
    ) {
      this.processor.updateGain(micVolumePercent);
      return true;
    }
    return false;
  }
  dispose() {
    return this.queue.run(() => this.disposeInternal());
  }

  private async bindProcessor(
    track: LocalAudioTrack,
    proc: NoiseSuppressionTrackProcessor,
  ): Promise<boolean> {
    if (this.boundTrack && (this.boundTrack !== track || this.processor))
      await this.disposeInternal();
    try {
      await track.setProcessor(proc);
      this.processor = proc;
      this.boundTrack = track;
      return true;
    } catch {
      try {
        await proc.destroy();
      } catch {
        /* ignore */
      }
      this.processor = null;
      this.boundTrack = null;
      return false;
    }
  }

  private async applyInternal(
    track: LocalAudioTrack | null | undefined,
    rawConfig: NoiseSuppressionConfig,
    rawMicVol: number,
  ): Promise<NoiseSuppressionApplyResult> {
    const config = sanitizeNoiseSuppressionConfig(rawConfig);
    const micVol = clampAudioVolumePercent(rawMicVol, AUDIO_VOLUME_DEFAULT_PERCENT);
    const baseEngine = (m: NoiseSuppressionMode): NoiseSuppressionEngine =>
      m === "off" ? "off" : "webrtc";
    if (!track || track.isStopped) {
      await this.disposeInternal();
      return { appliedMode: config.mode, engine: baseEngine(config.mode), warning: null };
    }
    await applyAudioConstraintsToTrack(track.mediaStreamTrack, config);
    const sameTrack =
      this.boundTrack === track &&
      this.processor !== null &&
      track.getProcessor() === this.processor;

    if (config.mode !== "enhanced") {
      if (sameTrack && this.processor && !this.processor.enableRnnoise) {
        this.processor.updateGain(micVol);
        return {
          appliedMode: config.mode,
          engine: micVol === 100 ? baseEngine(config.mode) : "gain-only",
          warning: null,
        };
      }
      if (sameTrack || track.getProcessor()?.name === "lsm-noise-suppression") {
        await disposeTrackProcessorBinding(track, sameTrack ? this.processor : null);
        if (sameTrack) {
          this.processor = null;
          this.boundTrack = null;
        }
      }
      if (micVol === AUDIO_VOLUME_DEFAULT_PERCENT)
        return { appliedMode: config.mode, engine: baseEngine(config.mode), warning: null };
      const ok = await this.bindProcessor(
        track,
        new NoiseSuppressionTrackProcessor(config.strength, {
          enableRnnoise: false,
          gainPercent: micVol,
        }),
      );
      return ok
        ? { appliedMode: config.mode, engine: "gain-only", warning: null }
        : {
            appliedMode: config.mode,
            engine: baseEngine(config.mode),
            warning: "Не удалось применить усиление микрофона в этом браузере.",
          };
    }

    if (sameTrack && this.processor?.enableRnnoise) {
      this.processor.updateStrength(config.strength);
      this.processor.updateGain(micVol);
      return { appliedMode: "enhanced", engine: this.processor.engine, warning: null };
    }
    const proc = new NoiseSuppressionTrackProcessor(config.strength, {
      enableRnnoise: true,
      gainPercent: micVol,
    });
    if (await this.bindProcessor(track, proc)) {
      return {
        appliedMode: "enhanced",
        engine: proc.engine,
        warning:
          proc.engine === "rnnoise-wasm"
            ? null
            : "Нейросеть RNNoise недоступна в этом браузере — используется базовый фильтр.",
      };
    }
    return {
      appliedMode: "standard",
      engine: "webrtc",
      warning:
        "Усиленный шумодав недоступен в этом браузере — используется стандартное шумоподавление.",
    };
  }

  private async disposeInternal(): Promise<void> {
    const track = this.boundTrack;
    const proc = this.processor;
    this.boundTrack = null;
    this.processor = null;
    await disposeTrackProcessorBinding(track, proc);
  }
}
