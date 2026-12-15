import {
  type CallStatus,
  getMeetingJoinAvailability,
  type MeetingRecurrenceRule,
} from "@lsm/shared/client";
import {
  createLocalAudioTrack,
  createLocalVideoTrack,
  type LocalAudioTrack,
  type LocalVideoTrack,
} from "livekit-client";
import { AlertTriangle, ArrowLeft, Check, Clock, Copy, Mic, Shield, Video } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  clampAudioVolumePercent,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_NOISE_SUPPRESSION,
  loadSavedMediaConfig,
  type PreJoinMediaConfig,
  sanitizeBackgroundEffectForAudience,
  saveMediaConfig,
  useBackgroundEffectManager,
} from "../lib/mediaStudio";
import { buildAudioCaptureOptions, NoiseSuppressionManager } from "../lib/noiseSuppression";
import { buildCameraCaptureOptions, resolveVideoStreamProfile } from "../lib/videoStreaming";
import {
  buildDeviceConfigPatch,
  useResolvedPreJoinAudioDevices,
} from "./meeting/useMeetingAudioDevices";
import { PreJoinAdvancedMediaCard } from "./PreJoinAdvancedMediaCard";
import { PreJoinPreviewPane } from "./PreJoinPreviewPane";
import { MediaDeviceSelect, SpeakerOutputControl } from "./ui/MediaControls";
import { Button, Field, Input } from "./ui/Primitives";

export interface PreJoinScreenProps {
  meetingTitle: string;
  meetingSlug: string;
  meetingStatus?: CallStatus;
  scheduledAt?: string | null;
  durationMinutes?: number;
  timezone?: string;
  recurrence?: MeetingRecurrenceRule | null;
  lobbyEnabled?: boolean;
  isGuest: boolean;
  allowMemeBackgrounds?: boolean;
  initialDisplayName?: string;
  initialConfig?: PreJoinMediaConfig;
  error?: string | null;
  joining?: boolean;
  onBack?: () => void;
  onJoin: (config: PreJoinMediaConfig, displayName?: string) => Promise<void> | void;
}

export function PreJoinScreen({
  meetingTitle,
  meetingSlug,
  meetingStatus,
  scheduledAt = null,
  durationMinutes,
  timezone,
  recurrence = null,
  lobbyEnabled = false,
  isGuest,
  allowMemeBackgrounds,
  initialDisplayName = "",
  initialConfig,
  error,
  joining = false,
  onBack,
  onJoin,
}: PreJoinScreenProps) {
  const allowMemes = allowMemeBackgrounds ?? !isGuest;
  const [config, setConfig] = useState<PreJoinMediaConfig>(() => {
    const base = initialConfig ? { ...initialConfig } : loadSavedMediaConfig();
    return {
      ...base,
      backgroundEffect: sanitizeBackgroundEffectForAudience(base.backgroundEffect, allowMemes),
    };
  });
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [localError, setLocalError] = useState<string | null>(null);
  const [videoErr, setVideoErr] = useState<string | null>(null);
  const [audioErr, setAudioErr] = useState<string | null>(null);
  const [effectWarning, setEffectWarning] = useState<string | null>(null);
  const [effectBusy, setEffectBusy] = useState(false);
  const [noiseWarning, setNoiseWarning] = useState<string | null>(null);
  const [noiseBusy, setNoiseBusy] = useState(false);
  const [processedMicTrack, setProcessedMicTrack] = useState<MediaStreamTrack | null>(null);
  const [slugCopied, setSlugCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [releasedForJoin, setReleasedForJoin] = useState(false);

  const [videoTrack, setVideoTrack] = useState<LocalVideoTrack | null>(null);
  const [audioTrack, setAudioTrack] = useState<LocalAudioTrack | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const videoTrackRef = useRef<LocalVideoTrack | null>(null);
  const audioTrackRef = useRef<LocalAudioTrack | null>(null);
  const videoLifecycleRef = useRef<Promise<void>>(Promise.resolve());
  const effectSeqRef = useRef(0);
  const noiseSeqRef = useRef(0);
  const releasedRef = useRef(false);
  const noiseManagerRef = useRef<NoiseSuppressionManager | null>(null);
  noiseManagerRef.current ??= new NoiseSuppressionManager();
  const cameraStreamRef = useRef(config.cameraStream);
  cameraStreamRef.current = config.cameraStream;
  const noiseSuppressionRef = useRef(config.noiseSuppression);
  noiseSuppressionRef.current = config.noiseSuppression;

  const bgManager = useBackgroundEffectManager();
  const devState = useResolvedPreJoinAudioDevices(config, setConfig);
  const {
    audioInputs,
    videoInputs,
    audioOutputs,
    refresh: refreshDevices,
    isMobileEnv,
    effectiveMicId: effectivePreJoinMicId,
  } = devState;
  useEffect(() => {
    saveMediaConfig(config);
  }, [config]);

  const stopVideoPreview = useCallback(async (trackToStop?: LocalVideoTrack | null) => {
    const target = trackToStop ?? videoTrackRef.current;
    if (!target) return;
    if (videoTrackRef.current === target) {
      videoTrackRef.current = null;
      setVideoTrack(null);
    }
    try {
      await target.stopProcessor();
    } catch {
      /* ignore */
    }
    try {
      target.detach();
    } catch {
      /* ignore */
    }
    try {
      target.stop();
    } catch {
      /* ignore */
    }
  }, []);

  const stopAudioPreview = useCallback((trackToStop?: LocalAudioTrack | null) => {
    const target = trackToStop ?? audioTrackRef.current;
    if (!target) return;
    if (audioTrackRef.current === target) {
      audioTrackRef.current = null;
      setAudioTrack(null);
    }
    try {
      void target.stopProcessor().catch(() => {});
    } catch {
      /* ignore */
    }
    try {
      target.detach();
    } catch {
      /* ignore */
    }
    try {
      target.stop();
    } catch {
      /* ignore */
    }
  }, []);

  const releaseAllPreviewTracks = useCallback(async () => {
    releasedRef.current = true;
    await videoLifecycleRef.current.catch(() => undefined);
    await bgManager.dispose();
    await noiseManagerRef.current?.dispose().catch(() => undefined);
    await stopVideoPreview();
    stopAudioPreview();
  }, [bgManager, stopAudioPreview, stopVideoPreview]);

  useEffect(() => {
    if (releasedForJoin || !config.videoEnabled) {
      setVideoErr(null);
      videoLifecycleRef.current = videoLifecycleRef.current
        .then(() => stopVideoPreview())
        .catch(() => undefined);
      return;
    }
    let cancelled = false;
    let created: LocalVideoTrack | null = null;
    const start = async () => {
      setVideoErr(null);
      await videoLifecycleRef.current;
      if (cancelled) return;
      try {
        const camCfg = cameraStreamRef.current ?? DEFAULT_CAMERA_STREAM_CONFIG;
        let track: LocalVideoTrack;
        try {
          track = await createLocalVideoTrack(
            buildCameraCaptureOptions(camCfg, config.videoInputDeviceId || undefined),
          );
        } catch (err) {
          if (config.videoInputDeviceId && err instanceof Error && err.name !== "NotAllowedError") {
            setConfig((p) => ({ ...p, videoInputDeviceId: "" }));
            track = await createLocalVideoTrack(buildCameraCaptureOptions(camCfg));
          } else throw err;
        }
        if (cancelled || releasedRef.current) {
          try {
            track.stop();
          } catch {
            /* ignore */
          }
          return;
        }
        created = track;
        videoTrackRef.current = track;
        setVideoTrack(track);
        void refreshDevices();
      } catch (err) {
        if (cancelled) return;
        setVideoErr(
          err instanceof Error && err.name === "NotAllowedError"
            ? "Доступ к камере запрещён. Разрешите доступ в настройках браузера."
            : err instanceof Error && err.name === "NotFoundError"
              ? "Камера не найдена. Вы можете подключиться без видео."
              : "Не удалось включить камеру для предпросмотра.",
        );
        setVideoTrack(null);
      }
    };
    videoLifecycleRef.current = start().catch(() => undefined);
    return () => {
      cancelled = true;
      videoLifecycleRef.current = videoLifecycleRef.current
        .then(() => stopVideoPreview(created ?? videoTrackRef.current))
        .catch(() => undefined);
    };
  }, [
    config.videoEnabled,
    config.videoInputDeviceId,
    releasedForJoin,
    refreshDevices,
    stopVideoPreview,
  ]);

  useEffect(() => {
    if (releasedForJoin || !config.audioEnabled) {
      setAudioErr(null);
      stopAudioPreview();
      return;
    }
    let cancelled = false;
    let created: LocalAudioTrack | null = null;
    const start = async () => {
      setAudioErr(null);
      try {
        const nsCfg = noiseSuppressionRef.current ?? DEFAULT_NOISE_SUPPRESSION;
        let track: LocalAudioTrack;
        try {
          track = await createLocalAudioTrack(
            buildAudioCaptureOptions(nsCfg, effectivePreJoinMicId || undefined),
          );
        } catch (err) {
          if (effectivePreJoinMicId && err instanceof Error && err.name !== "NotAllowedError") {
            track = await createLocalAudioTrack(buildAudioCaptureOptions(nsCfg));
          } else throw err;
        }
        if (cancelled || releasedRef.current) {
          track.stop();
          return;
        }
        created = track;
        audioTrackRef.current = track;
        setAudioTrack(track);
        void refreshDevices();
      } catch (err) {
        if (cancelled) return;
        setAudioErr(
          err instanceof Error && err.name === "NotAllowedError"
            ? "Доступ к микрофону запрещён. Разрешите доступ в браузере."
            : err instanceof Error && err.name === "NotFoundError"
              ? "Микрофон не найден."
              : "Не удалось получить доступ к микрофону.",
        );
        setAudioTrack(null);
      }
    };
    void start();
    return () => {
      cancelled = true;
      if (created) stopAudioPreview(created);
    };
  }, [
    config.audioEnabled,
    effectivePreJoinMicId,
    releasedForJoin,
    refreshDevices,
    stopAudioPreview,
  ]);

  useEffect(() => {
    const manager = noiseManagerRef.current;
    if (!manager) return;
    if (!audioTrack || !config.audioEnabled || releasedForJoin) {
      setNoiseBusy(false);
      setProcessedMicTrack(null);
      void manager.dispose();
      return;
    }
    const seq = ++noiseSeqRef.current;
    const nsCfg = config.noiseSuppression ?? DEFAULT_NOISE_SUPPRESSION;
    const micVol = clampAudioVolumePercent(config.micVolumePercent, AUDIO_VOLUME_DEFAULT_PERCENT);
    let cancelled = false;
    void (async () => {
      if (nsCfg.mode === "enhanced") setNoiseBusy(true);
      const res = await manager.apply(audioTrack, nsCfg, micVol);
      if (cancelled || seq !== noiseSeqRef.current) return;
      setNoiseWarning(res.warning);
      setProcessedMicTrack(
        audioTrack.getProcessor()?.processedTrack ?? audioTrack.mediaStreamTrack,
      );
      setNoiseBusy(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    audioTrack,
    config.audioEnabled,
    config.noiseSuppression,
    config.micVolumePercent,
    releasedForJoin,
  ]);

  useEffect(
    () => () => {
      void noiseManagerRef.current?.dispose();
    },
    [],
  );

  useEffect(() => {
    if (!videoTrack || !config.videoEnabled || releasedForJoin) {
      return;
    }
    const rawMst = videoTrack.mediaStreamTrack;
    if (rawMst?.readyState !== "live") return;
    const camProfile = resolveVideoStreamProfile(
      config.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG,
      "camera",
    );
    void (async () => {
      try {
        await rawMst.applyConstraints?.({
          width: { ideal: camProfile.width },
          height: { ideal: camProfile.height },
          frameRate: { ideal: camProfile.frameRate },
        });
      } catch {
        /* ignore */
      }
    })();
  }, [videoTrack, config.videoEnabled, config.cameraStream, releasedForJoin]);

  useEffect(() => {
    const el = videoElRef.current;
    if (!el || !videoTrack || !config.videoEnabled) return;
    videoTrack.attach(el);
    return () => {
      videoTrack.detach(el);
    };
  }, [videoTrack, config.videoEnabled]);

  useEffect(() => {
    if (!videoTrack || !config.videoEnabled || releasedForJoin) {
      setEffectBusy(false);
      return;
    }
    const seq = ++effectSeqRef.current;
    let cancelled = false;
    void (async () => {
      if (config.backgroundEffect.mode !== "none") setEffectBusy(true);
      const res = await bgManager.apply(videoTrack, config.backgroundEffect);
      if (cancelled || seq !== effectSeqRef.current) return;
      setEffectWarning(res.warning);
      setEffectBusy(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [videoTrack, config.videoEnabled, config.backgroundEffect, releasedForJoin, bgManager]);

  useEffect(() => {
    releasedRef.current = false;
    return () => {
      void releaseAllPreviewTracks();
    };
  }, [releaseAllPreviewTracks]);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const availability = getMeetingJoinAvailability(
    {
      status: meetingStatus,
      scheduledAt,
      durationMinutes,
      timezone,
      recurrence,
    },
    nowMs,
  );

  useEffect(() => {
    if (availability.status !== "too_early") return;
    const t = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, [availability.status]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || joining || availability.status !== "available") return;
    const trimmed = displayName.trim();
    if (isGuest && !trimmed)
      return setLocalError("Введите ваше имя, чтобы подключиться к встрече.");
    setLocalError(null);
    setSubmitting(true);
    setReleasedForJoin(true);
    try {
      saveMediaConfig(config);
      await releaseAllPreviewTracks();
      await onJoin(config, isGuest ? trimmed : undefined);
    } catch (err) {
      releasedRef.current = false;
      setReleasedForJoin(false);
      setLocalError(err instanceof Error ? err.message : "Не удалось подключиться к встрече.");
    } finally {
      setSubmitting(false);
    }
  };

  const busy = submitting || joining;
  const displayError = error || localError;
  const avatarInitial = (displayName.trim() || meetingTitle.trim() || "U")
    .slice(0, 1)
    .toUpperCase();

  return (
    <div
      data-testid="prejoin-screen"
      className="min-h-[var(--lsm-vh,100dvh)] w-full bg-canvas text-fg flex items-center justify-center px-2.5 py-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-5"
    >
      <div className="w-full max-w-5xl rounded-2xl border border-line-strong bg-surface p-3.5 sm:p-5 md:p-6 shadow-2xl flex flex-col lg:max-h-[min(calc(100vh-32px),820px)] lg:overflow-hidden">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5 shrink-0">
          <div className="flex items-center gap-3">
            {onBack && (
              <Button
                variant="secondary"
                size="sm"
                icon={<ArrowLeft className="h-3.5 w-3.5" />}
                onClick={async () => {
                  await releaseAllPreviewTracks();
                  onBack();
                }}
              >
                Назад
              </Button>
            )}
            <span className="inline-flex items-center gap-2 text-xs text-fg-secondary">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              Приватный предпросмотр — камера ещё не видна участникам
            </span>
          </div>
          <div className="flex items-center gap-2">
            {lobbyEnabled && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">
                <Shield className="h-3.5 w-3.5" />
                Комната ожидания
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(meetingSlug).catch(() => {});
                setSlugCopied(true);
                window.setTimeout(() => setSlugCopied(false), 1800);
              }}
              title="Скопировать код комнаты"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-surface-elevated px-2.5 py-1 font-mono text-[11px] font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
            >
              <span>{slugCopied ? "Код скопирован" : `Код: ${meetingSlug}`}</span>
              {slugCopied ? (
                <Check className="h-3 w-3 text-emerald-400" />
              ) : (
                <Copy className="h-3 w-3 text-fg-muted" />
              )}
            </button>
          </div>
        </div>

        <div className="grid flex-1 min-h-0 grid-cols-1 gap-5 lg:grid-cols-12">
          <PreJoinPreviewPane
            videoElRef={videoElRef}
            config={config}
            setConfig={setConfig}
            videoErr={videoErr}
            audioErr={audioErr}
            avatarInitial={avatarInitial}
            effectBusy={effectBusy}
            effectWarning={effectWarning}
            setEffectWarning={setEffectWarning}
            micTrack={processedMicTrack ?? audioTrack?.mediaStreamTrack}
            allowMemes={allowMemes}
          />

          <form
            onSubmit={handleSubmit}
            className="flex min-h-0 flex-col justify-between lg:col-span-5 lg:border-l lg:border-line lg:pl-6"
          >
            <div className="shrink-0 pb-3">
              <h1 className="break-words text-lg font-semibold tracking-tight text-fg">
                {meetingTitle}
              </h1>
              <p className="mt-0.5 text-xs text-fg-secondary">
                Проверьте камеру и микрофон перед входом
              </p>
            </div>
            <div className="lsm-scroll flex-1 min-h-0 overflow-y-auto pr-1 space-y-3 pb-2">
              {isGuest && (
                <Field label="Ваше имя во встрече" htmlFor="prejoin-guest-name">
                  <Input
                    id="prejoin-guest-name"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Ваше имя (например, Анна Иванова)"
                    data-testid="prejoin-guest-name"
                  />
                </Field>
              )}
              <div data-testid="prejoin-devices" className="space-y-3">
                <Field
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <Video className="h-3.5 w-3.5" />
                      Камера
                    </span>
                  }
                  htmlFor="prejoin-camera-select"
                >
                  <MediaDeviceSelect
                    id="prejoin-camera-select"
                    testId="prejoin-camera-select"
                    value={config.videoInputDeviceId}
                    savedLabel={config.videoInputDeviceLabel}
                    devices={videoInputs}
                    fallbackPrefix="Камера"
                    onChange={(id) =>
                      setConfig((p) => buildDeviceConfigPatch(p, "videoinput", id, videoInputs))
                    }
                  />
                </Field>
                <Field
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <Mic className="h-3.5 w-3.5" />
                      Микрофон
                    </span>
                  }
                  htmlFor="prejoin-mic-select"
                >
                  <MediaDeviceSelect
                    id="prejoin-mic-select"
                    testId="prejoin-mic-select"
                    value={config.audioInputDeviceId}
                    savedLabel={config.audioInputDeviceLabel}
                    autoDetectedLabel={isMobileEnv ? devState.autoHeadsetInput?.label : undefined}
                    devices={audioInputs}
                    fallbackPrefix="Микрофон"
                    onChange={(id) =>
                      setConfig((p) => buildDeviceConfigPatch(p, "audioinput", id, audioInputs))
                    }
                  />
                </Field>
                <SpeakerOutputControl
                  audioOutputDeviceId={config.audioOutputDeviceId}
                  audioOutputDeviceLabel={config.audioOutputDeviceLabel}
                  autoHeadsetOutputLabel={
                    isMobileEnv ? devState.autoHeadsetOutput?.label : undefined
                  }
                  audioOutputs={audioOutputs}
                  supportsSelectAudioOutput={devState.supportsSelectAudioOutput}
                  needsAudioPermission={devState.needsAudioPermission}
                  permissionError={devState.permissionError}
                  onChangeDevice={(id) =>
                    setConfig((p) => buildDeviceConfigPatch(p, "audiooutput", id, audioOutputs))
                  }
                  onRefreshDevices={refreshDevices}
                  onRequestAudioPermission={devState.requestAudioPermission}
                  selectId="prejoin-speaker-select"
                  selectTestId="prejoin-speaker-select"
                  testButtonTestId="prejoin-test-speaker"
                />
                <PreJoinAdvancedMediaCard
                  config={config}
                  setConfig={setConfig}
                  noiseBusy={noiseBusy}
                  noiseWarning={noiseWarning}
                />
              </div>
              {availability.status === "too_early" && (
                <div
                  data-testid="prejoin-too-early"
                  className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-sm text-amber-200"
                >
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <span>{availability.message}</span>
                </div>
              )}
              {availability.status === "ended" && (
                <div
                  data-testid="prejoin-meeting-ended"
                  className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-300"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <span>{availability.message}</span>
                </div>
              )}
              {displayError && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <span>{displayError}</span>
                </div>
              )}
            </div>
            <div className="shrink-0 border-t border-line pt-3.5 mt-3 bg-surface space-y-2.5">
              <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] text-fg-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${config.videoEnabled ? "bg-emerald-400" : "bg-rose-400"}`}
                  />
                  {config.videoEnabled ? "Камера вкл" : "Камера выкл"}
                </span>
                <span className="text-fg-dim">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${config.audioEnabled ? "bg-emerald-400" : "bg-rose-400"}`}
                  />
                  {config.audioEnabled ? "Микрофон вкл" : "Микрофон выкл"}
                </span>
                <span className="text-fg-dim">·</span>
                <span>
                  {config.backgroundEffect.mode === "none"
                    ? "Без фона"
                    : config.backgroundEffect.mode === "blur"
                      ? "Размытие"
                      : "Виртуальный фон"}
                </span>
              </div>
              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={busy}
                disabled={availability.status !== "available"}
                data-testid="prejoin-join"
                className="w-full h-11 text-sm font-semibold shadow-md shadow-accent/20"
              >
                {busy
                  ? "Подключение..."
                  : availability.status === "too_early"
                    ? "Встреча ещё не началась"
                    : availability.status === "ended"
                      ? "Встреча завершена"
                      : "Подключиться к встрече"}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
