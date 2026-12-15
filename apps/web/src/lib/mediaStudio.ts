import type {
  BackgroundProcessorWrapper,
  SwitchBackgroundProcessorOptions,
} from "@livekit/track-processors";
import type { LocalVideoTrack } from "livekit-client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEVICE_CHANGE_RETRY_DELAYS_MS,
  findPreferredHeadsetDevice,
  formatAudioPermissionError,
  isMobileAudioEnvironment,
  partitionMediaDevices,
  requestAudioDevicePermission,
} from "./mediaDevices";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  type BackgroundEffectConfig,
  clampAudioVolumePercent,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_NOISE_SUPPRESSION,
  DEFAULT_SCREEN_STREAM_CONFIG,
  getVirtualBackgroundsByPack,
  getVirtualBackgroundsForAudience,
  isMemeVirtualBackground,
  loadSavedMediaConfig,
  type NoiseSuppressionConfig,
  type NoiseSuppressionMode,
  type PreJoinMediaConfig,
  sanitizeBackgroundEffectForAudience,
  saveMediaConfig,
  VIRTUAL_BACKGROUND_PACK_META,
  VIRTUAL_BACKGROUNDS,
  type VideoStreamConfig,
  type VirtualBackgroundPack,
} from "./mediaPrefs";
import { encodePcm16WavBlob, getAudioContextCtor } from "./soundEffects";

export {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  type BackgroundEffectConfig,
  clampAudioVolumePercent,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_NOISE_SUPPRESSION,
  DEFAULT_SCREEN_STREAM_CONFIG,
  getVirtualBackgroundsByPack,
  getVirtualBackgroundsForAudience,
  isMemeVirtualBackground,
  isMobileAudioEnvironment,
  loadSavedMediaConfig,
  type NoiseSuppressionConfig,
  type NoiseSuppressionMode,
  type PreJoinMediaConfig,
  sanitizeBackgroundEffectForAudience,
  saveMediaConfig,
  VIRTUAL_BACKGROUND_PACK_META,
  VIRTUAL_BACKGROUNDS,
  type VideoStreamConfig,
  type VirtualBackgroundPack,
};

const MEDIAPIPE_ASSET_PATHS = {
  tasksVisionFileSet: "/mediapipe/wasm",
  modelAssetPath: "/mediapipe/selfie_segmenter.tflite",
} as const;

export interface MediaDevicesState {
  audioInputs: MediaDeviceInfo[];
  videoInputs: MediaDeviceInfo[];
  audioOutputs: MediaDeviceInfo[];
  autoHeadsetInput: MediaDeviceInfo | null;
  autoHeadsetOutput: MediaDeviceInfo | null;
  supportsSinkId: boolean;
  supportsSelectAudioOutput: boolean;
  needsAudioPermission: boolean;
  permissionError: string | null;
  refresh: () => Promise<void>;
  requestAudioPermission: () => Promise<boolean>;
}
interface MediaDevicesWithSelectAudioOutput extends MediaDevices {
  selectAudioOutput?: (options?: { deviceId?: string }) => Promise<MediaDeviceInfo>;
}
type AudioElementWithOptionalSinkId = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

export async function pickBrowserAudioOutput(): Promise<{
  deviceId: string;
  label: string;
} | null> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices) return null;
  const md = navigator.mediaDevices as MediaDevicesWithSelectAudioOutput;
  if (typeof md.selectAudioOutput !== "function") return null;
  try {
    const selected = await md.selectAudioOutput();
    return selected?.deviceId
      ? { deviceId: selected.deviceId, label: selected.label || "Выбранный динамик" }
      : null;
  } catch {
    return null;
  }
}

export function useMediaDevicesList(): MediaDevicesState {
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [needsAudioPermission, setNeedsAudioPermission] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const supportsSinkId =
    typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
  const supportsSelectAudioOutput =
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices && "selectAudioOutput" in navigator.mediaDevices);

  const refresh = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const partitioned = partitionMediaDevices(list);
      setAudioInputs(partitioned.audioInputs);
      setVideoInputs(partitioned.videoInputs);
      setAudioOutputs(partitioned.audioOutputs);
      setNeedsAudioPermission(partitioned.needsAudioPermission);
      if (!partitioned.needsAudioPermission) setPermissionError(null);
    } catch {
      /* ignore */
    }
  }, []);

  const requestAudioPermission = useCallback(async (): Promise<boolean> => {
    setPermissionError(null);
    const res = await requestAudioDevicePermission();
    await refresh();
    if (!res.ok) {
      setPermissionError(formatAudioPermissionError(res.reason));
      return false;
    }
    return true;
  }, [refresh]);

  useEffect(() => {
    void refresh();
    if (typeof navigator === "undefined") return;
    const retryTimers: number[] = [];
    const clearRetries = () => {
      while (retryTimers.length > 0) {
        const id = retryTimers.pop();
        if (id !== undefined) window.clearTimeout(id);
      }
    };
    // On Windows, Bluetooth A2DP/HFP endpoints often finish registering slightly after
    // the initial `devicechange` event, so re-enumerate immediately and after short delays.
    const handleChange = () => {
      void refresh();
      clearRetries();
      for (const delayMs of DEVICE_CHANGE_RETRY_DELAYS_MS) {
        retryTimers.push(window.setTimeout(() => void refresh(), delayMs));
      }
    };
    const handleFocus = () => void refresh();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };

    const mediaDevices = navigator.mediaDevices;
    mediaDevices?.addEventListener?.("devicechange", handleChange);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);

    let permissionStatus: PermissionStatus | null = null;
    let disposed = false;
    const handlePermChange = () => void refresh();
    if (navigator.permissions?.query) {
      void navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          if (disposed) return;
          permissionStatus = status;
          status.addEventListener("change", handlePermChange);
        })
        .catch(() => undefined);
    }

    return () => {
      disposed = true;
      clearRetries();
      mediaDevices?.removeEventListener?.("devicechange", handleChange);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
      permissionStatus?.removeEventListener("change", handlePermChange);
    };
  }, [refresh]);

  const autoHeadsetInput = findPreferredHeadsetDevice(audioInputs);
  const autoHeadsetOutput = findPreferredHeadsetDevice(audioOutputs);

  return {
    audioInputs,
    videoInputs,
    audioOutputs,
    autoHeadsetInput,
    autoHeadsetOutput,
    supportsSinkId,
    supportsSelectAudioOutput,
    needsAudioPermission,
    permissionError,
    refresh,
    requestAudioPermission,
  };
}

const ZERO_BARS: number[] = Array.from({ length: 12 }, () => 0);
export interface AudioLevelState {
  level: number;
  bars: number[];
  isSpeaking: boolean;
}

export function useAudioLevel(
  track: MediaStreamTrack | null | undefined,
  enabled: boolean,
): AudioLevelState {
  const [state, setState] = useState<AudioLevelState>({
    level: 0,
    bars: ZERO_BARS,
    isSpeaking: false,
  });

  useEffect(() => {
    const reset = () => setState({ level: 0, bars: ZERO_BARS, isSpeaking: false });
    if (!enabled || !track || track.readyState === "ended") {
      reset();
      return;
    }
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) {
      reset();
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let audioCtx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    const teardown = () => {
      cancelled = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      try {
        source?.disconnect();
      } catch {
        /* ignore */
      }
      try {
        analyser?.disconnect();
      } catch {
        /* ignore */
      }
      if (audioCtx && audioCtx.state !== "closed") void audioCtx.close().catch(() => undefined);
    };

    try {
      audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended") void audioCtx.resume().catch(() => undefined);
      source = audioCtx.createMediaStreamSource(new MediaStream([track]));
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      const timeData = new Uint8Array(analyser.fftSize);
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      let lastUpdate = 0;
      let lastWasZero = true;

      const tick = (now: number) => {
        if (cancelled || !analyser) return;
        rafId = window.requestAnimationFrame(tick);
        if ((typeof document !== "undefined" && document.hidden) || now - lastUpdate < 66) return;
        lastUpdate = now;
        const ctxState = audioCtx ? (audioCtx.state as string) : "closed";
        if (audioCtx && (ctxState === "suspended" || ctxState === "interrupted")) {
          void audioCtx.resume().catch(() => undefined);
          return;
        }
        if (track.readyState === "ended") {
          if (!lastWasZero) {
            lastWasZero = true;
            reset();
          }
          return;
        }
        analyser.getByteTimeDomainData(timeData);
        analyser.getByteFrequencyData(freqData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const c = ((timeData[i] ?? 128) - 128) / 128;
          sumSq += c * c;
        }
        const level = Math.min(1, Math.sqrt(sumSq / timeData.length) * 2.4);
        const bars: number[] = [];
        const binsPerBar = Math.max(1, Math.floor(Math.min(48, freqData.length) / 12));
        let maxBar = 0;
        for (let b = 0; b < 12; b++) {
          let sum = 0;
          for (let j = 0; j < binsPerBar; j++) sum += freqData[b * binsPerBar + j] ?? 0;
          const val = Math.min(1, Math.max(0, (sum / binsPerBar / 255) * 1.45));
          if (val > maxBar) maxBar = val;
          bars.push(val);
        }
        const isZeroNow = level < 0.005 && maxBar < 0.01;
        if (isZeroNow && lastWasZero) return;
        lastWasZero = isZeroNow;
        setState({
          level: isZeroNow ? 0 : level,
          bars: isZeroNow ? ZERO_BARS : bars,
          isSpeaking: level > 0.04,
        });
      };
      rafId = window.requestAnimationFrame(tick);
    } catch {
      reset();
    }

    const onTrackEnded = () => {
      teardown();
      reset();
    };
    track.addEventListener("ended", onTrackEnded);
    return () => {
      track.removeEventListener("ended", onTrackEnded);
      teardown();
    };
  }, [track, enabled]);

  return state;
}

export async function playSpeakerTestTone(audioOutputDeviceId?: string): Promise<void> {
  if (typeof window === "undefined") return;
  const blob = encodePcm16WavBlob(44100, 0.45, (t) => {
    let s =
      t < 0.24
        ? Math.sin(2 * Math.PI * 440 * t) *
          Math.min(1, t / 0.015) *
          Math.max(0, 1 - (t / 0.24) * 0.85) *
          0.28
        : 0;
    if (t >= 0.17) {
      const t2 = t - 0.17;
      s +=
        Math.sin(2 * Math.PI * 660 * t2) *
        Math.min(1, t2 / 0.015) *
        Math.max(0, 1 - t2 / 0.28) *
        0.28;
    }
    return s;
  });
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url) as AudioElementWithOptionalSinkId;
  audio.volume = 0.85;
  const cleanup = () => URL.revokeObjectURL(url);
  try {
    if (audioOutputDeviceId && typeof audio.setSinkId === "function") {
      try {
        await audio.setSinkId(audioOutputDeviceId);
      } catch {
        /* ignore */
      }
    }
    await new Promise<void>((resolve, reject) => {
      const done = (err?: unknown) => {
        window.clearTimeout(timer);
        cleanup();
        if (err) reject(err);
        else resolve();
      };
      const timer = window.setTimeout(() => done(), 1500);
      audio.onended = () => done();
      audio.onerror = () => done(new Error("Не удалось воспроизвести тестовый звук"));
      void audio.play().catch(done);
    });
  } catch (err) {
    cleanup();
    throw err;
  }
}

export function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width || 1280;
        const srcH = img.naturalHeight || img.height || 720;
        const scale = Math.min(1, 1280 / srcW, 720 / srcH);
        const targetW = Math.max(1, Math.round(srcW * scale));
        const targetH = Math.max(1, Math.round(srcH * scale));
        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        URL.revokeObjectURL(objectUrl);
        if (!ctx) {
          reject(new Error("Не удалось обработать изображение в браузере"));
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL("image/jpeg", 0.88));
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err instanceof Error ? err : new Error("Ошибка обработки изображения"));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Не удалось прочитать файл изображения"));
    };
    img.src = objectUrl;
  });
}

export interface BackgroundEffectApplyResult {
  warning: string | null;
}
export interface BackgroundEffectController {
  track: LocalVideoTrack | null;
  processor: BackgroundProcessorWrapper | null;
}

function buildSwitchOptions(effect: BackgroundEffectConfig): SwitchBackgroundProcessorOptions {
  if (effect.mode === "blur")
    return {
      mode: "background-blur",
      blurRadius: Math.max(2, Math.round(effect.blurRadius || 10)),
    };
  if (effect.mode === "image" && effect.imageUrl)
    return { mode: "virtual-background", imagePath: effect.imageUrl };
  return { mode: "disabled" };
}

async function applyBackgroundEffect(
  track: LocalVideoTrack | null | undefined,
  effect: BackgroundEffectConfig,
  controllerRef: { current: BackgroundEffectController },
): Promise<BackgroundEffectApplyResult> {
  if (!track) return { warning: null };
  const state = controllerRef.current;
  if (state.track && state.track !== track) {
    try {
      await state.track.stopProcessor();
    } catch {
      /* ignore */
    }
    state.track = null;
    state.processor = null;
  }
  if (effect.mode === "none") {
    if ((state.processor && state.track === track) || track.getProcessor?.()) {
      try {
        await track.stopProcessor?.();
      } catch {
        /* ignore */
      }
      state.track = null;
      state.processor = null;
    }
    return { warning: null };
  }
  if (effect.mode === "image" && !effect.imageUrl)
    return { warning: "Выберите изображение для виртуального фона." };

  const { BackgroundProcessor, supportsBackgroundProcessors } = await import(
    "@livekit/track-processors"
  );
  let supported = false;
  try {
    supported = supportsBackgroundProcessors();
  } catch {
    supported = false;
  }
  if (!supported)
    return {
      warning:
        "Эффекты фона не поддерживаются в этом браузере. Камера продолжит работать без фона.",
    };

  const switchOpts = buildSwitchOptions(effect);
  try {
    if (state.processor && state.track === track) {
      await state.processor.switchTo(switchOpts);
      return { warning: null };
    }
    const processor = BackgroundProcessor({
      ...switchOpts,
      assetPaths: { ...MEDIAPIPE_ASSET_PATHS },
    });
    await track.setProcessor(processor);
    state.track = track;
    state.processor = processor;
    return { warning: null };
  } catch (err) {
    state.track = null;
    state.processor = null;
    try {
      await track.stopProcessor();
    } catch {
      /* ignore */
    }
    const detail = err instanceof Error ? err.message : "";
    return {
      warning: detail
        ? `Не удалось применить эффект фона (${detail}). Камера работает в обычном режиме.`
        : "Не удалось применить эффект фона (проверьте WebGL). Камера работает в обычном режиме.",
    };
  }
}

export class BackgroundEffectManager {
  private readonly controllerRef: { current: BackgroundEffectController } = {
    current: { track: null, processor: null },
  };
  private pendingChain: Promise<unknown> = Promise.resolve();

  apply(
    track: LocalVideoTrack | null | undefined,
    effect: BackgroundEffectConfig,
  ): Promise<BackgroundEffectApplyResult> {
    const run = () => applyBackgroundEffect(track, effect, this.controllerRef);
    const task = this.pendingChain.then(run, run);
    this.pendingChain = task.catch(() => undefined);
    return task;
  }

  dispose(): Promise<void> {
    const cleanup = async () => {
      const { track } = this.controllerRef.current;
      this.controllerRef.current = { track: null, processor: null };
      if (track) {
        try {
          await track.stopProcessor();
        } catch {
          /* ignore */
        }
      }
    };
    const task = this.pendingChain.then(cleanup, cleanup);
    this.pendingChain = task.catch(() => undefined);
    return task;
  }
}

export function useBackgroundEffectManager(): BackgroundEffectManager {
  const ref = useRef<BackgroundEffectManager | null>(null);
  if (!ref.current) ref.current = new BackgroundEffectManager();
  return ref.current;
}
