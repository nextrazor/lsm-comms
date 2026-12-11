import type {
  AudioCaptureOptions,
  AudioProcessorOptions,
  LocalAudioTrack,
  Track,
  TrackProcessor,
} from "livekit-client";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  clampAudioVolumePercent,
} from "@lsm/shared";
import { loadRnnoise, RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";

export type NoiseSuppressionMode = "off" | "standard" | "enhanced";

export interface NoiseSuppressionConfig {
  mode: NoiseSuppressionMode;
  /** Интенсивность нейросетевого шумодава RNNoise в режиме "enhanced" (0..100, wet/dry mix). */
  strength: number;
}

export const DEFAULT_NOISE_SUPPRESSION: NoiseSuppressionConfig = {
  mode: "standard",
  strength: 85,
};

export const RNNOISE_ASSET_URLS = {
  wasmUrl: "/rnnoise/rnnoise.wasm",
  simdWasmUrl: "/rnnoise/rnnoise_simd.wasm",
  workletUrl: "/rnnoise/workletProcessor.js",
} as const;

export function sanitizeNoiseSuppressionConfig(
  raw: Partial<NoiseSuppressionConfig> | null | undefined,
): NoiseSuppressionConfig {
  const mode: NoiseSuppressionMode =
    raw?.mode === "off" || raw?.mode === "standard" || raw?.mode === "enhanced"
      ? raw.mode
      : DEFAULT_NOISE_SUPPRESSION.mode;
  const strength =
    typeof raw?.strength === "number" && Number.isFinite(raw.strength)
      ? Math.min(100, Math.max(0, Math.round(raw.strength)))
      : DEFAULT_NOISE_SUPPRESSION.strength;
  return { mode, strength };
}

export function buildAudioCaptureOptions(
  noiseSuppression: NoiseSuppressionConfig = DEFAULT_NOISE_SUPPRESSION,
  deviceId?: string,
): AudioCaptureOptions {
  const nsEnabled = noiseSuppression.mode !== "off";
  const voiceIsolation = noiseSuppression.mode === "enhanced";
  return {
    echoCancellation: true,
    noiseSuppression: nsEnabled,
    autoGainControl: true,
    voiceIsolation,
    ...(deviceId ? { deviceId } : {}),
  };
}

/**
 * Пробует обновить WebRTC constraints на живом MediaStreamTrack без пересоздания трека.
 */
export async function applyAudioConstraintsToTrack(
  track: MediaStreamTrack | null | undefined,
  config: NoiseSuppressionConfig,
): Promise<boolean> {
  if (!track || track.readyState !== "live" || typeof track.applyConstraints !== "function") {
    return false;
  }
  const nsEnabled = config.mode !== "off";
  const voiceIsolation = config.mode === "enhanced";
  const constraints: MediaTrackConstraints & { voiceIsolation?: boolean } = {
    echoCancellation: true,
    autoGainControl: true,
    noiseSuppression: nsEnabled,
    voiceIsolation,
  };
  try {
    await track.applyConstraints(constraints);
    return true;
  } catch {
    try {
      await track.applyConstraints({
        echoCancellation: true,
        autoGainControl: true,
        noiseSuppression: nsEnabled,
      });
      return true;
    } catch {
      return false;
    }
  }
}

let cachedRnnoiseWasm: Promise<ArrayBuffer> | null = null;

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

const registeredRnnoiseContexts = new WeakMap<BaseAudioContext, Promise<boolean>>();

async function ensureRnnoiseWorkletRegistered(audioContext: BaseAudioContext): Promise<boolean> {
  if (!audioContext.audioWorklet) {
    return false;
  }
  const existing = registeredRnnoiseContexts.get(audioContext);
  if (existing) {
    return existing;
  }
  const registration = audioContext.audioWorklet
    .addModule(RNNOISE_ASSET_URLS.workletUrl)
    .then(() => true)
    .catch(() => false);
  registeredRnnoiseContexts.set(audioContext, registration);
  return registration;
}

export type NoiseSuppressionEngine =
  | "off"
  | "webrtc"
  | "rnnoise-wasm"
  | "webaudio-filters"
  | "gain-only";

/**
 * LiveKit LocalAudioTrack processor на базе FOSS RNNoise WASM (Xiph.org, BSD-3-Clause)
 * с параллельным сфазированным wet/dry-миксом (0..100%), high-pass фильтром (75 Гц)
 * и выходным GainNode + мягким soft-limiter для точной регулировки громкости микрофона (10..150%).
 * Также поддерживает лёгкий режим `gain-only` (без RNNoise/high-pass) при выключенном/стандартном NS.
 */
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
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private highPassNode: BiquadFilterNode | null = null;
  private rnnoiseNode: RnnoiseWorkletNode | null = null;
  private dryDelayNode: DelayNode | null = null;
  private wetGainNode: GainNode | null = null;
  private dryGainNode: GainNode | null = null;
  private outputGainNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private destinationNode: MediaStreamAudioDestinationNode | null = null;

  constructor(
    strength: number = DEFAULT_NOISE_SUPPRESSION.strength,
    options?: { enableRnnoise?: boolean; gainPercent?: number },
  ) {
    this.strength = Math.min(100, Math.max(0, Math.round(strength)));
    this.enableRnnoise = options?.enableRnnoise ?? true;
    this.gainPercent = clampAudioVolumePercent(
      options?.gainPercent,
      AUDIO_VOLUME_DEFAULT_PERCENT,
    );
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
    const outputGain = ctx.createGain();
    const destination = ctx.createMediaStreamDestination();

    // Мягкий предохранительный лимитер: прозрачен до -1.5 dBFS и защищает от цифрового клиппинга на 101–150%
    let limiter: DynamicsCompressorNode | null = null;
    if (typeof ctx.createDynamicsCompressor === "function") {
      limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.08;
    }

    this.sourceNode = source;
    this.outputGainNode = outputGain;
    this.limiterNode = limiter;
    this.destinationNode = destination;

    this.applyOutputGain(ctx.currentTime);

    if (limiter) {
      outputGain.connect(limiter);
      limiter.connect(destination);
    } else {
      outputGain.connect(destination);
    }

    if (!this.enableRnnoise) {
      this.engine = "gain-only";
      source.connect(outputGain);
      this.processedTrack = destination.stream.getAudioTracks()[0];
      return;
    }

    // Срез саб-низкочастотного гула/ветра/50 Гц без влияния на основной тон голоса
    const highPass = ctx.createBiquadFilter();
    highPass.type = "highpass";
    highPass.frequency.value = 75;
    highPass.Q.value = 0.707;
    this.highPassNode = highPass;

    source.connect(highPass);

    // Пробуем поднять настоящий нейросетевой RNNoise WASM AudioWorklet
    let rnnoiseNode: RnnoiseWorkletNode | null = null;
    try {
      const [workletOk, wasmBinary] = await Promise.all([
        ensureRnnoiseWorkletRegistered(ctx),
        getRnnoiseWasmBinary(),
      ]);
      if (workletOk && wasmBinary.byteLength > 0) {
        // Копируем ArrayBuffer, т.к. AudioWorkletNode переносит (detaches) его в audio thread
        rnnoiseNode = new RnnoiseWorkletNode(ctx, {
          maxChannels: 1,
          wasmBinary: wasmBinary.slice(0),
        });
        this.rnnoiseNode = rnnoiseNode;
        this.engine = "rnnoise-wasm";
      }
    } catch {
      rnnoiseNode = null;
    }

    if (rnnoiseNode) {
      // RNNoise работает фреймами по 480 сэмплов (10 мс при 48 кГц) — компенсируем задержку в dry-ветке
      const dryDelay = ctx.createDelay(0.05);
      dryDelay.delayTime.value = 480 / Math.max(8000, ctx.sampleRate || 48000);

      const wetGain = ctx.createGain();
      const dryGain = ctx.createGain();

      this.dryDelayNode = dryDelay;
      this.wetGainNode = wetGain;
      this.dryGainNode = dryGain;

      this.applyMixGains(ctx.currentTime);

      highPass.connect(rnnoiseNode);
      rnnoiseNode.connect(wetGain);
      wetGain.connect(outputGain);

      highPass.connect(dryDelay);
      dryDelay.connect(dryGain);
      dryGain.connect(outputGain);
    } else {
      // Graceful fallback: чистый high-pass фильтр + gain
      this.engine = "webaudio-filters";
      highPass.connect(outputGain);
    }

    this.processedTrack = destination.stream.getAudioTracks()[0];
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    await this.init(opts);
  }

  updateStrength(nextStrength: number): void {
    const clamped = Math.min(100, Math.max(0, Math.round(nextStrength)));
    this.strength = clamped;
    if (this.audioContext) {
      this.applyMixGains(this.audioContext.currentTime);
    }
  }

  updateGain(nextGainPercent: number): void {
    const clamped = clampAudioVolumePercent(nextGainPercent, AUDIO_VOLUME_DEFAULT_PERCENT);
    this.gainPercent = clamped;
    if (this.audioContext) {
      this.applyOutputGain(this.audioContext.currentTime);
    }
  }

  getGainPercent(): number {
    return this.gainPercent;
  }

  private applyOutputGain(now: number): void {
    if (!this.outputGainNode) return;
    const linearGain = this.gainPercent / 100;
    try {
      this.outputGainNode.gain.setTargetAtTime(linearGain, now, 0.015);
    } catch {
      this.outputGainNode.gain.value = linearGain;
    }
  }

  private applyMixGains(now: number): void {
    const wet = this.strength / 100;
    const dry = 1 - wet;
    if (this.wetGainNode) {
      this.wetGainNode.gain.setTargetAtTime(wet, now, 0.015);
    }
    if (this.dryGainNode) {
      this.dryGainNode.gain.setTargetAtTime(dry, now, 0.015);
    }
  }

  private teardownGraph(): void {
    try {
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.highPassNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      if (this.rnnoiseNode) {
        this.rnnoiseNode.disconnect();
        this.rnnoiseNode.destroy();
      }
    } catch {
      // ignore
    }
    try {
      this.dryDelayNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.wetGainNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.dryGainNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.outputGainNode?.disconnect();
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
    this.highPassNode = null;
    this.rnnoiseNode = null;
    this.dryDelayNode = null;
    this.wetGainNode = null;
    this.dryGainNode = null;
    this.outputGainNode = null;
    this.limiterNode = null;
    this.destinationNode = null;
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

/**
 * Управляет жизненным циклом NoiseSuppressionTrackProcessor на LocalAudioTrack
 * (защита от гонок, бесшовное обновление strength, корректный teardown).
 */
export class NoiseSuppressionManager {
  private processor: NoiseSuppressionTrackProcessor | null = null;
  private boundTrack: LocalAudioTrack | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  apply(
    track: LocalAudioTrack | null | undefined,
    config: NoiseSuppressionConfig,
    micVolumePercent: number = AUDIO_VOLUME_DEFAULT_PERCENT,
  ): Promise<NoiseSuppressionApplyResult> {
    const task = this.queue.then(() => this.applyInternal(track, config, micVolumePercent));
    this.queue = task.catch(() => undefined);
    return task;
  }

  /**
   * Синхронное плавное обновление усиления без перестройки аудио-графа, если процессор уже привязан.
   * Возвращает true, если изменение применено на лету.
   */
  updateVolumeFast(
    track: LocalAudioTrack | null | undefined,
    micVolumePercent: number,
  ): boolean {
    if (!track || track.isStopped) return false;
    if (this.boundTrack === track && this.processor && track.getProcessor() === this.processor) {
      this.processor.updateGain(micVolumePercent);
      return true;
    }
    return false;
  }

  dispose(): Promise<void> {
    const task = this.queue.then(() => this.disposeInternal());
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async applyInternal(
    track: LocalAudioTrack | null | undefined,
    rawConfig: NoiseSuppressionConfig,
    rawMicVolumePercent: number,
  ): Promise<NoiseSuppressionApplyResult> {
    const config = sanitizeNoiseSuppressionConfig(rawConfig);
    const micVolumePercent = clampAudioVolumePercent(
      rawMicVolumePercent,
      AUDIO_VOLUME_DEFAULT_PERCENT,
    );

    if (!track || track.isStopped) {
      await this.disposeInternal();
      return {
        appliedMode: config.mode,
        engine: config.mode === "off" ? "off" : "webrtc",
        warning: null,
      };
    }

    // 1. Обновляем WebRTC constraints на исходном треке (best effort)
    await applyAudioConstraintsToTrack(track.mediaStreamTrack, config);

    const wantsRnnoise = config.mode === "enhanced";
    const sameTrackAttached =
      this.boundTrack === track &&
      this.processor !== null &&
      track.getProcessor() === this.processor;

    // 2. Если режим не "enhanced":
    if (!wantsRnnoise) {
      // Если уже висит лёгкий gain-only процессор на этом треке — обновляем gain на лету (без щелчков при проходе через 100%)
      if (sameTrackAttached && this.processor && !this.processor.enableRnnoise) {
        this.processor.updateGain(micVolumePercent);
        return {
          appliedMode: config.mode,
          engine: micVolumePercent === 100 ? (config.mode === "off" ? "off" : "webrtc") : "gain-only",
          warning: null,
        };
      }

      // Снимаем предыдущий RNNoise процессор, если был
      if (this.boundTrack === track && this.processor) {
        try {
          await track.stopProcessor();
        } catch {
          // ignore
        }
        this.processor = null;
        this.boundTrack = null;
      } else if (track.getProcessor()?.name === "lsm-noise-suppression") {
        try {
          await track.stopProcessor();
        } catch {
          // ignore
        }
      }

      // Если громкость == 100% — процессор не нужен (нулевой оверхед)
      if (micVolumePercent === AUDIO_VOLUME_DEFAULT_PERCENT) {
        return {
          appliedMode: config.mode,
          engine: config.mode === "off" ? "off" : "webrtc",
          warning: null,
        };
      }

      // Иначе ставим лёгкий gain-only процессор (10..150%)
      if (this.boundTrack && this.boundTrack !== track) {
        await this.disposeInternal();
      }
      const gainProcessor = new NoiseSuppressionTrackProcessor(config.strength, {
        enableRnnoise: false,
        gainPercent: micVolumePercent,
      });
      try {
        await track.setProcessor(gainProcessor);
        this.processor = gainProcessor;
        this.boundTrack = track;
        return {
          appliedMode: config.mode,
          engine: "gain-only",
          warning: null,
        };
      } catch {
        try {
          await gainProcessor.destroy();
        } catch {
          // ignore
        }
        this.processor = null;
        this.boundTrack = null;
        return {
          appliedMode: config.mode,
          engine: config.mode === "off" ? "off" : "webrtc",
          warning: "Не удалось применить усиление микрофона в этом браузере.",
        };
      }
    }

    // 3. Режим "enhanced": если RNNoise процессор уже привязан к этому же треку — обновляем wet/dry и gain на лету
    if (sameTrackAttached && this.processor && this.processor.enableRnnoise) {
      this.processor.updateStrength(config.strength);
      this.processor.updateGain(micVolumePercent);
      return {
        appliedMode: "enhanced",
        engine: this.processor.engine,
        warning: null,
      };
    }

    // 4. Иначе ставим новый NoiseSuppressionTrackProcessor (RNNoise WASM + gain) на трек
    if (this.boundTrack && (this.boundTrack !== track || this.processor)) {
      await this.disposeInternal();
    }

    const processor = new NoiseSuppressionTrackProcessor(config.strength, {
      enableRnnoise: true,
      gainPercent: micVolumePercent,
    });
    try {
      await track.setProcessor(processor);
      this.processor = processor;
      this.boundTrack = track;
      return {
        appliedMode: "enhanced",
        engine: processor.engine,
        warning:
          processor.engine === "rnnoise-wasm"
            ? null
            : "Нейросеть RNNoise недоступна в этом браузере — используется базовый фильтр.",
      };
    } catch {
      try {
        await processor.destroy();
      } catch {
        // ignore
      }
      this.processor = null;
      this.boundTrack = null;
      return {
        appliedMode: "standard",
        engine: "webrtc",
        warning:
          "Усиленный шумодав недоступен в этом браузере — используется стандартное шумоподавление.",
      };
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
