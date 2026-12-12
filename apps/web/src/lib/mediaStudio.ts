import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalVideoTrack } from "livekit-client";
import type { BackgroundProcessorWrapper, SwitchBackgroundProcessorOptions } from "@livekit/track-processors";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT, AUDIO_VOLUME_MAX_PERCENT, AUDIO_VOLUME_MIN_PERCENT, VIRTUAL_BACKGROUNDS,
  VIRTUAL_BACKGROUND_PACK_META, clampAudioVolumePercent, findVirtualBackgroundPreset, getVirtualBackgroundsByPack,
  getVirtualBackgroundsForAudience, isMemeVirtualBackground, type VirtualBackgroundAudience, type VirtualBackgroundPack,
  type VirtualBackgroundPackMeta, type VirtualBackgroundPreset,
} from "@lsm/shared/client";
import { DEFAULT_NOISE_SUPPRESSION, sanitizeNoiseSuppressionConfig, type NoiseSuppressionConfig, type NoiseSuppressionMode } from "./noiseSuppression";
import { encodePcm16WavBlob, getAudioContextCtor } from "./soundEffects";
import { DEFAULT_CAMERA_STREAM_CONFIG, DEFAULT_SCREEN_STREAM_CONFIG, sanitizeVideoStreamConfig, type VideoStreamConfig } from "./videoStreaming";

export {
  AUDIO_VOLUME_DEFAULT_PERCENT, AUDIO_VOLUME_MAX_PERCENT, AUDIO_VOLUME_MIN_PERCENT, clampAudioVolumePercent,
  DEFAULT_CAMERA_STREAM_CONFIG, DEFAULT_NOISE_SUPPRESSION, DEFAULT_SCREEN_STREAM_CONFIG, findVirtualBackgroundPreset,
  getVirtualBackgroundsByPack, getVirtualBackgroundsForAudience, isMemeVirtualBackground, sanitizeNoiseSuppressionConfig,
  sanitizeVideoStreamConfig, VIRTUAL_BACKGROUND_PACK_META, VIRTUAL_BACKGROUNDS,
  type NoiseSuppressionConfig, type NoiseSuppressionMode, type VideoStreamConfig, type VirtualBackgroundAudience,
  type VirtualBackgroundPack, type VirtualBackgroundPackMeta, type VirtualBackgroundPreset,
};

export type BackgroundEffectMode = "none" | "blur" | "image";
export interface BackgroundEffectConfig { mode: BackgroundEffectMode; blurRadius: number; imageUrl: string | null; presetId: string | null; }
export interface PreJoinMediaConfig {
  audioEnabled: boolean; videoEnabled: boolean; audioInputDeviceId: string; videoInputDeviceId: string; audioOutputDeviceId: string;
  backgroundEffect: BackgroundEffectConfig; noiseSuppression: NoiseSuppressionConfig;
  micVolumePercent?: number; screenShareAudioVolumePercent?: number; cameraStream?: VideoStreamConfig; screenShareStream?: VideoStreamConfig;
}

const LEGACY_PRESET_MIGRATION: Record<string, string> = {
  "studio-indigo": "serious-branded-studio", "/backgrounds/studio-indigo.png": "serious-branded-studio",
  "office-soft": "serious-modern-office", "/backgrounds/office-soft.png": "serious-modern-office",
  "warm-minimal": "serious-architectural-minimal", "/backgrounds/warm-minimal.png": "serious-architectural-minimal",
  "dark-boardroom": "serious-executive-boardroom", "/backgrounds/dark-boardroom.png": "serious-executive-boardroom",
};

export function sanitizeBackgroundEffectForAudience(effect: BackgroundEffectConfig, allowMemePack: boolean): BackgroundEffectConfig {
  if (allowMemePack || effect.mode !== "image") return effect;
  if (isMemeVirtualBackground(effect.presetId) || isMemeVirtualBackground(effect.imageUrl)) {
    return { mode: "none", blurRadius: effect.blurRadius, imageUrl: null, presetId: null };
  }
  return effect;
}

export const DEFAULT_BACKGROUND_EFFECT: BackgroundEffectConfig = { mode: "none", blurRadius: 10, imageUrl: null, presetId: null };
export const DEFAULT_MEDIA_CONFIG: PreJoinMediaConfig = {
  audioEnabled: true, videoEnabled: true, audioInputDeviceId: "", videoInputDeviceId: "", audioOutputDeviceId: "",
  backgroundEffect: { ...DEFAULT_BACKGROUND_EFFECT }, noiseSuppression: { ...DEFAULT_NOISE_SUPPRESSION },
  micVolumePercent: AUDIO_VOLUME_DEFAULT_PERCENT, screenShareAudioVolumePercent: 100,
  cameraStream: { ...DEFAULT_CAMERA_STREAM_CONFIG }, screenShareStream: { ...DEFAULT_SCREEN_STREAM_CONFIG },
};

const STORAGE_KEY = "lsm_comms_media_prefs";
const MAX_PERSISTED_DATA_URL_LENGTH = 256 * 1024;
const MEDIAPIPE_ASSET_PATHS = { tasksVisionFileSet: "/mediapipe/wasm", modelAssetPath: "/mediapipe/selfie_segmenter.tflite" } as const;

function sanitizeBackgroundEffect(raw: Partial<BackgroundEffectConfig> | null | undefined, forPersistence: boolean): BackgroundEffectConfig {
  const mode: BackgroundEffectMode = raw?.mode === "blur" || raw?.mode === "image" || raw?.mode === "none" ? raw.mode : "none";
  const blurRadius = typeof raw?.blurRadius === "number" && Number.isFinite(raw.blurRadius) && raw.blurRadius > 0 ? Math.min(40, Math.max(2, Math.round(raw.blurRadius))) : 10;
  const imageUrl = typeof raw?.imageUrl === "string" && raw.imageUrl.trim() ? raw.imageUrl : null;
  const presetId = typeof raw?.presetId === "string" && raw.presetId.trim() ? raw.presetId : null;
  if (mode === "image") {
    if (!imageUrl) return { mode: "none", blurRadius, imageUrl: null, presetId: null };
    const migratedId = (presetId && LEGACY_PRESET_MIGRATION[presetId]) || LEGACY_PRESET_MIGRATION[imageUrl] || null;
    const preset = findVirtualBackgroundPreset(migratedId ?? presetId ?? imageUrl) ?? findVirtualBackgroundPreset(imageUrl);
    if (preset) return { mode: "image", blurRadius, imageUrl: preset.url, presetId: preset.id };
    if (imageUrl.startsWith("blob:") || (forPersistence && imageUrl.startsWith("data:") && imageUrl.length > MAX_PERSISTED_DATA_URL_LENGTH)) {
      return { mode: "none", blurRadius, imageUrl: null, presetId: null };
    }
    return { mode: "image", blurRadius, imageUrl, presetId };
  }
  return { mode: mode === "blur" ? "blur" : "none", blurRadius, imageUrl: null, presetId: null };
}

function defaultMediaSnapshot(): PreJoinMediaConfig {
  return {
    ...DEFAULT_MEDIA_CONFIG, backgroundEffect: { ...DEFAULT_BACKGROUND_EFFECT }, noiseSuppression: { ...DEFAULT_NOISE_SUPPRESSION },
    cameraStream: { ...DEFAULT_CAMERA_STREAM_CONFIG }, screenShareStream: { ...DEFAULT_SCREEN_STREAM_CONFIG },
  };
}

function normalizeMediaConfig(raw: Partial<PreJoinMediaConfig>): PreJoinMediaConfig {
  return {
    audioEnabled: typeof raw.audioEnabled === "boolean" ? raw.audioEnabled : DEFAULT_MEDIA_CONFIG.audioEnabled,
    videoEnabled: typeof raw.videoEnabled === "boolean" ? raw.videoEnabled : DEFAULT_MEDIA_CONFIG.videoEnabled,
    audioInputDeviceId: typeof raw.audioInputDeviceId === "string" ? raw.audioInputDeviceId : "",
    videoInputDeviceId: typeof raw.videoInputDeviceId === "string" ? raw.videoInputDeviceId : "",
    audioOutputDeviceId: typeof raw.audioOutputDeviceId === "string" ? raw.audioOutputDeviceId : "",
    backgroundEffect: sanitizeBackgroundEffect(raw.backgroundEffect, true),
    noiseSuppression: sanitizeNoiseSuppressionConfig(raw.noiseSuppression),
    micVolumePercent: clampAudioVolumePercent(raw.micVolumePercent, AUDIO_VOLUME_DEFAULT_PERCENT),
    screenShareAudioVolumePercent: typeof raw.screenShareAudioVolumePercent === "number" && Number.isFinite(raw.screenShareAudioVolumePercent) ? Math.min(150, Math.max(0, Math.round(raw.screenShareAudioVolumePercent))) : 100,
    cameraStream: sanitizeVideoStreamConfig(raw.cameraStream, DEFAULT_CAMERA_STREAM_CONFIG),
    screenShareStream: sanitizeVideoStreamConfig(raw.screenShareStream, DEFAULT_SCREEN_STREAM_CONFIG),
  };
}

export function loadSavedMediaConfig(): PreJoinMediaConfig {
  if (typeof window === "undefined") return defaultMediaSnapshot();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? normalizeMediaConfig(JSON.parse(raw) as Partial<PreJoinMediaConfig>) : defaultMediaSnapshot();
  } catch {
    return defaultMediaSnapshot();
  }
}

export function saveMediaConfig(cfg: PreJoinMediaConfig): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeMediaConfig(cfg))); } catch { /* ignore */ }
}

export interface MediaDevicesState {
  audioInputs: MediaDeviceInfo[]; videoInputs: MediaDeviceInfo[]; audioOutputs: MediaDeviceInfo[];
  supportsSinkId: boolean; supportsSelectAudioOutput: boolean; refresh: () => Promise<void>;
}
interface MediaDevicesWithSelectAudioOutput extends MediaDevices { selectAudioOutput?: (options?: { deviceId?: string }) => Promise<MediaDeviceInfo>; }
type AudioElementWithOptionalSinkId = HTMLAudioElement & { setSinkId?: (sinkId: string) => Promise<void>; };

export async function pickBrowserAudioOutput(): Promise<{ deviceId: string; label: string } | null> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices) return null;
  const md = navigator.mediaDevices as MediaDevicesWithSelectAudioOutput;
  if (typeof md.selectAudioOutput !== "function") return null;
  try {
    const selected = await md.selectAudioOutput();
    return selected?.deviceId ? { deviceId: selected.deviceId, label: selected.label || "Выбранный динамик" } : null;
  } catch { return null; }
}

export function useMediaDevicesList(): MediaDevicesState {
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const supportsSinkId = typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
  const supportsSelectAudioOutput = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices && "selectAudioOutput" in navigator.mediaDevices);

  const refresh = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const mic: MediaDeviceInfo[] = [], cam: MediaDeviceInfo[] = [], spk: MediaDeviceInfo[] = [];
      for (const dev of list) {
        if (dev.kind === "audioinput") mic.push(dev);
        else if (dev.kind === "videoinput") cam.push(dev);
        else if (dev.kind === "audiooutput") spk.push(dev);
      }
      setAudioInputs(mic); setVideoInputs(cam); setAudioOutputs(spk);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    void refresh();
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.addEventListener) return;
    const handleChange = () => void refresh();
    navigator.mediaDevices.addEventListener("devicechange", handleChange);
    return () => navigator.mediaDevices.removeEventListener("devicechange", handleChange);
  }, [refresh]);

  return { audioInputs, videoInputs, audioOutputs, supportsSinkId, supportsSelectAudioOutput, refresh };
}

const ZERO_BARS: number[] = Array.from({ length: 12 }, () => 0);
export interface AudioLevelState { level: number; bars: number[]; isSpeaking: boolean; }

export function useAudioLevel(track: MediaStreamTrack | null | undefined, enabled: boolean): AudioLevelState {
  const [state, setState] = useState<AudioLevelState>({ level: 0, bars: ZERO_BARS, isSpeaking: false });

  useEffect(() => {
    const reset = () => setState({ level: 0, bars: ZERO_BARS, isSpeaking: false });
    if (!enabled || !track || track.readyState === "ended") { reset(); return; }
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) { reset(); return; }

    let cancelled = false, rafId = 0, audioCtx: AudioContext | null = null, source: MediaStreamAudioSourceNode | null = null, analyser: AnalyserNode | null = null;
    const teardown = () => {
      cancelled = true;
      if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
      try { source?.disconnect(); } catch { /* ignore */ }
      try { analyser?.disconnect(); } catch { /* ignore */ }
      if (audioCtx && audioCtx.state !== "closed") void audioCtx.close().catch(() => undefined);
    };

    try {
      audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended") void audioCtx.resume().catch(() => undefined);
      source = audioCtx.createMediaStreamSource(new MediaStream([track]));
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256; analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      const timeData = new Uint8Array(analyser.fftSize), freqData = new Uint8Array(analyser.frequencyBinCount);
      let lastUpdate = 0, lastWasZero = true;

      const tick = (now: number) => {
        if (cancelled || !analyser) return;
        rafId = window.requestAnimationFrame(tick);
        if ((typeof document !== "undefined" && document.hidden) || now - lastUpdate < 66) return;
        lastUpdate = now;
        const ctxState = audioCtx ? (audioCtx.state as string) : "closed";
        if (audioCtx && (ctxState === "suspended" || ctxState === "interrupted")) { void audioCtx.resume().catch(() => undefined); return; }
        if (track.readyState === "ended") { if (!lastWasZero) { lastWasZero = true; reset(); } return; }
        analyser.getByteTimeDomainData(timeData); analyser.getByteFrequencyData(freqData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) { const c = ((timeData[i] ?? 128) - 128) / 128; sumSq += c * c; }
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
        setState({ level: isZeroNow ? 0 : level, bars: isZeroNow ? ZERO_BARS : bars, isSpeaking: level > 0.04 });
      };
      rafId = window.requestAnimationFrame(tick);
    } catch { reset(); }

    const onTrackEnded = () => { teardown(); reset(); };
    track.addEventListener("ended", onTrackEnded);
    return () => { track.removeEventListener("ended", onTrackEnded); teardown(); };
  }, [track, enabled]);

  return state;
}

export async function playSpeakerTestTone(audioOutputDeviceId?: string): Promise<void> {
  if (typeof window === "undefined") return;
  const blob = encodePcm16WavBlob(44100, 0.45, (t) => {
    let s = t < 0.24 ? Math.sin(2 * Math.PI * 440 * t) * Math.min(1, t / 0.015) * Math.max(0, 1 - (t / 0.24) * 0.85) * 0.28 : 0;
    if (t >= 0.17) { const t2 = t - 0.17; s += Math.sin(2 * Math.PI * 660 * t2) * Math.min(1, t2 / 0.015) * Math.max(0, 1 - t2 / 0.28) * 0.28; }
    return s;
  });
  const url = URL.createObjectURL(blob), audio = new Audio(url) as AudioElementWithOptionalSinkId;
  audio.volume = 0.85;
  const cleanup = () => URL.revokeObjectURL(url);
  try {
    if (audioOutputDeviceId && typeof audio.setSinkId === "function") { try { await audio.setSinkId(audioOutputDeviceId); } catch { /* ignore */ } }
    await new Promise<void>((resolve, reject) => {
      const done = (err?: unknown) => { window.clearTimeout(timer); cleanup(); if (err) reject(err); else resolve(); };
      const timer = window.setTimeout(() => done(), 1500);
      audio.onended = () => done();
      audio.onerror = () => done(new Error("Не удалось воспроизвести тестовый звук"));
      void audio.play().catch(done);
    });
  } catch (err) { cleanup(); throw err; }
}

export function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width || 1280, srcH = img.naturalHeight || img.height || 720;
        const scale = Math.min(1, 1280 / srcW, 720 / srcH);
        const targetW = Math.max(1, Math.round(srcW * scale)), targetH = Math.max(1, Math.round(srcH * scale));
        const canvas = document.createElement("canvas");
        canvas.width = targetW; canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        URL.revokeObjectURL(objectUrl);
        if (!ctx) { reject(new Error("Не удалось обработать изображение в браузере")); return; }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL("image/jpeg", 0.88));
      } catch (err) { URL.revokeObjectURL(objectUrl); reject(err instanceof Error ? err : new Error("Ошибка обработки изображения")); }
    };
    img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error("Не удалось прочитать файл изображения")); };
    img.src = objectUrl;
  });
}

export interface BackgroundEffectApplyResult { warning: string | null; }
export interface BackgroundEffectController { track: LocalVideoTrack | null; processor: BackgroundProcessorWrapper | null; }

function buildSwitchOptions(effect: BackgroundEffectConfig): SwitchBackgroundProcessorOptions {
  if (effect.mode === "blur") return { mode: "background-blur", blurRadius: Math.max(2, Math.round(effect.blurRadius || 10)) };
  if (effect.mode === "image" && effect.imageUrl) return { mode: "virtual-background", imagePath: effect.imageUrl };
  return { mode: "disabled" };
}

export async function applyBackgroundEffect(
  track: LocalVideoTrack | null | undefined, effect: BackgroundEffectConfig, controllerRef: { current: BackgroundEffectController },
): Promise<BackgroundEffectApplyResult> {
  if (!track) return { warning: null };
  const state = controllerRef.current;
  if (state.track && state.track !== track) {
    try { await state.track.stopProcessor(); } catch { /* ignore */ }
    state.track = null; state.processor = null;
  }
  if (effect.mode === "none") {
    if ((state.processor && state.track === track) || track.getProcessor?.()) {
      try { await track.stopProcessor?.(); } catch { /* ignore */ }
      state.track = null; state.processor = null;
    }
    return { warning: null };
  }
  if (effect.mode === "image" && !effect.imageUrl) return { warning: "Выберите изображение для виртуального фона." };

  const { BackgroundProcessor, supportsBackgroundProcessors } = await import("@livekit/track-processors");
  let supported = false;
  try { supported = supportsBackgroundProcessors(); } catch { supported = false; }
  if (!supported) return { warning: "Эффекты фона не поддерживаются в этом браузере. Камера продолжит работать без фона." };

  const switchOpts = buildSwitchOptions(effect);
  try {
    if (state.processor && state.track === track) { await state.processor.switchTo(switchOpts); return { warning: null }; }
    const processor = BackgroundProcessor({ ...switchOpts, assetPaths: { ...MEDIAPIPE_ASSET_PATHS } });
    await track.setProcessor(processor);
    state.track = track; state.processor = processor;
    return { warning: null };
  } catch (err) {
    state.track = null; state.processor = null;
    try { await track.stopProcessor(); } catch { /* ignore */ }
    const detail = err instanceof Error ? err.message : "";
    return { warning: detail ? `Не удалось применить эффект фона (${detail}). Камера работает в обычном режиме.` : "Не удалось применить эффект фона (проверьте WebGL). Камера работает в обычном режиме." };
  }
}

export class BackgroundEffectManager {
  private readonly controllerRef: { current: BackgroundEffectController } = { current: { track: null, processor: null } };
  private pendingChain: Promise<unknown> = Promise.resolve();

  apply(track: LocalVideoTrack | null | undefined, effect: BackgroundEffectConfig): Promise<BackgroundEffectApplyResult> {
    const run = () => applyBackgroundEffect(track, effect, this.controllerRef);
    const task = this.pendingChain.then(run, run);
    this.pendingChain = task.catch(() => undefined);
    return task;
  }

  dispose(): Promise<void> {
    const cleanup = async () => {
      const { track } = this.controllerRef.current;
      this.controllerRef.current = { track: null, processor: null };
      if (track) { try { await track.stopProcessor(); } catch { /* ignore */ } }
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
