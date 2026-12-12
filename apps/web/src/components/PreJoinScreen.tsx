import {
  createLocalAudioTrack,
  createLocalVideoTrack,
  type LocalAudioTrack,
  type LocalVideoTrack,
} from "livekit-client";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CameraOff,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  Shield,
  Video,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  clampAudioVolumePercent,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_NOISE_SUPPRESSION,
  DEFAULT_SCREEN_STREAM_CONFIG,
  loadSavedMediaConfig,
  type PreJoinMediaConfig,
  sanitizeBackgroundEffectForAudience,
  saveMediaConfig,
  useBackgroundEffectManager,
  useMediaDevicesList,
  type VideoStreamConfig,
} from "../lib/mediaStudio";
import { buildAudioCaptureOptions, NoiseSuppressionManager } from "../lib/noiseSuppression";
import {
  buildCameraCaptureOptions,
  resolveVideoStreamProfile,
  type VideoStreamTarget,
} from "../lib/videoStreaming";
import {
  BackgroundEffectPicker,
  MicLevelMeter,
  NoiseSuppressionControl,
  OutgoingMicVolumeSlider,
  SpeakerOutputControl,
} from "./ui/MediaControls";
import { Button, Field, Input, SectionCard, Select } from "./ui/Primitives";
import { VideoStreamSettingsPanel } from "./VideoStreamSettingsPanel";

export interface PreJoinScreenProps {
  meetingTitle: string;
  meetingSlug: string;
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
  const [streamTarget, setStreamTarget] = useState<VideoStreamTarget>("screen");
  const [previewDims, setPreviewDims] = useState<{
    width: number;
    height: number;
    fps: number;
  } | null>(null);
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
  const {
    audioInputs,
    videoInputs,
    audioOutputs,
    supportsSelectAudioOutput,
    refresh: refreshDevices,
  } = useMediaDevicesList();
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
        const s = track.mediaStreamTrack?.getSettings?.();
        if (s?.width && s?.height)
          setPreviewDims({
            width: Math.round(s.width),
            height: Math.round(s.height),
            fps: Math.round(s.frameRate || 30),
          });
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
            buildAudioCaptureOptions(nsCfg, config.audioInputDeviceId || undefined),
          );
        } catch (err) {
          if (config.audioInputDeviceId && err instanceof Error && err.name !== "NotAllowedError") {
            setConfig((p) => ({ ...p, audioInputDeviceId: "" }));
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
    config.audioInputDeviceId,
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
      if (!config.videoEnabled) setPreviewDims(null);
      return;
    }
    const rawMst = videoTrack.mediaStreamTrack;
    if (rawMst?.readyState !== "live") return;
    const camProfile = resolveVideoStreamProfile(
      config.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG,
      "camera",
    );
    let cancelled = false;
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
      if (cancelled) return;
      const s = rawMst.getSettings?.();
      if (s?.width && s?.height)
        setPreviewDims({
          width: Math.round(s.width),
          height: Math.round(s.height),
          fps: Math.round(s.frameRate || camProfile.frameRate),
        });
    })();
    return () => {
      cancelled = true;
    };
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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || joining) return;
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
      className="min-h-screen w-full bg-canvas text-fg flex items-center justify-center px-4 py-8"
    >
      <div className="w-full max-w-5xl rounded-2xl border border-line bg-surface p-6 md:p-7 shadow-2xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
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
            <span className="inline-flex items-center gap-2 text-xs text-fg-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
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
            <span className="rounded-md bg-tint px-2 py-1 font-mono text-[11px] text-fg-muted">
              {meetingSlug}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="lsm-cinema-dark relative aspect-video w-full overflow-hidden rounded-xl border border-line-strong bg-canvas">
              {config.videoEnabled && !videoErr ? (
                <video
                  ref={videoElRef}
                  autoPlay
                  playsInline
                  muted
                  data-testid="prejoin-video"
                  className="h-full w-full scale-x-[-1] object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
                  <div className="flex h-20 w-20 items-center justify-center rounded-full border border-line-strong bg-surface-elevated text-2xl font-semibold text-fg-secondary">
                    {config.videoEnabled ? (
                      <CameraOff className="h-8 w-8 text-fg-muted" />
                    ) : (
                      avatarInitial
                    )}
                  </div>
                  <p className="text-sm text-fg-muted">{videoErr || "Камера выключена"}</p>
                </div>
              )}
              {effectBusy && config.videoEnabled && (
                <div className="absolute left-3 top-3 inline-flex items-center gap-2 rounded-full border border-line-strong bg-canvas/85 px-3 py-1 text-xs text-fg backdrop-blur">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                  Применяем фон...
                </div>
              )}
              {config.videoEnabled && !videoErr && previewDims && (
                <div
                  data-testid="prejoin-video-resolution-badge"
                  className="absolute right-3 top-3 rounded-full border border-line-strong bg-canvas/80 px-2.5 py-1 font-mono text-[10px] text-fg backdrop-blur"
                >
                  {previewDims.width}×{previewDims.height} · {previewDims.fps} fps
                </div>
              )}
              <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3">
                {[
                  {
                    id: "prejoin-toggle-mic",
                    on: config.audioEnabled,
                    toggle: () => setConfig((p) => ({ ...p, audioEnabled: !p.audioEnabled })),
                    title: config.audioEnabled ? "Выключить микрофон" : "Включить микрофон",
                    IconOn: Mic,
                    IconOff: MicOff,
                  },
                  {
                    id: "prejoin-toggle-camera",
                    on: config.videoEnabled,
                    toggle: () => setConfig((p) => ({ ...p, videoEnabled: !p.videoEnabled })),
                    title: config.videoEnabled ? "Выключить камеру" : "Включить камеру",
                    IconOn: Camera,
                    IconOff: CameraOff,
                  },
                ].map(({ id, on, toggle, title, IconOn, IconOff }) => (
                  <button
                    key={id}
                    type="button"
                    data-testid={id}
                    onClick={toggle}
                    title={title}
                    className={`flex h-12 w-12 items-center justify-center rounded-full border shadow-lg transition ${on ? "border-line-strong bg-surface/90 text-fg hover:bg-surface-hover" : "border-rose-500/60 bg-rose-600 text-white hover:bg-rose-500"}`}
                  >
                    {on ? <IconOn className="h-5 w-5" /> : <IconOff className="h-5 w-5" />}
                  </button>
                ))}
              </div>
            </div>
            <MicLevelMeter
              track={processedMicTrack ?? audioTrack?.mediaStreamTrack}
              enabled={config.audioEnabled}
              permissionError={audioErr}
            />
            <div data-testid="prejoin-bg-panel" className="pt-1">
              <BackgroundEffectPicker
                effect={config.backgroundEffect}
                onChange={(next) => {
                  setEffectWarning(null);
                  setConfig((p) => ({ ...p, backgroundEffect: next }));
                }}
                allowMemeBackgrounds={allowMemes}
                effectBusy={effectBusy}
                effectWarning={effectWarning}
                testIdPrefix="bg"
              />
            </div>
          </div>

          <form
            onSubmit={handleSubmit}
            className="space-y-4 lg:col-span-5 lg:border-l lg:border-line lg:pl-6"
          >
            <div>
              <h1 className="break-words text-xl font-semibold tracking-tight text-fg">
                {meetingTitle}
              </h1>
              <p className="mt-1 text-xs text-fg-muted">Проверьте камеру и микрофон перед входом</p>
            </div>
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
            <div data-testid="prejoin-devices" className="space-y-3.5">
              <Field
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <Camera className="h-3.5 w-3.5" />
                    Камера
                  </span>
                }
                htmlFor="prejoin-camera-select"
              >
                <Select
                  id="prejoin-camera-select"
                  data-testid="prejoin-camera-select"
                  value={config.videoInputDeviceId}
                  onChange={(e) => setConfig((p) => ({ ...p, videoInputDeviceId: e.target.value }))}
                >
                  <option value="">По умолчанию</option>
                  {videoInputs.map((d, i) => (
                    <option key={d.deviceId || `cam-${i}`} value={d.deviceId}>
                      {d.label || `Камера ${i + 1}`}
                    </option>
                  ))}
                </Select>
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
                <Select
                  id="prejoin-mic-select"
                  data-testid="prejoin-mic-select"
                  value={config.audioInputDeviceId}
                  onChange={(e) => setConfig((p) => ({ ...p, audioInputDeviceId: e.target.value }))}
                >
                  <option value="">По умолчанию</option>
                  {audioInputs.map((d, i) => (
                    <option key={d.deviceId || `mic-${i}`} value={d.deviceId}>
                      {d.label || `Микрофон ${i + 1}`}
                    </option>
                  ))}
                </Select>
              </Field>
              <div data-testid="prejoin-mic-volume-section" className="border-t border-line pt-3">
                <OutgoingMicVolumeSlider
                  config={config}
                  onChange={setConfig}
                  testIdPrefix="prejoin-mic-volume"
                />
              </div>
              <div
                data-testid="prejoin-noise-suppression-section"
                className="border-y border-line py-3"
              >
                <NoiseSuppressionControl
                  value={config.noiseSuppression}
                  onChange={(ns) => setConfig((p) => ({ ...p, noiseSuppression: ns }))}
                  busy={noiseBusy}
                  warning={noiseWarning}
                  testIdPrefix="prejoin-ns"
                />
              </div>
              <SpeakerOutputControl
                audioOutputDeviceId={config.audioOutputDeviceId}
                audioOutputs={audioOutputs}
                supportsSelectAudioOutput={supportsSelectAudioOutput}
                onChangeDevice={(id) => setConfig((p) => ({ ...p, audioOutputDeviceId: id }))}
                onRefreshDevices={refreshDevices}
                selectId="prejoin-speaker-select"
                selectTestId="prejoin-speaker-select"
                testButtonTestId="prejoin-test-speaker"
              />
              <SectionCard className="space-y-2">
                <div
                  data-testid="prejoin-video-stream-section"
                  className="flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-medium text-fg-secondary">Качество стриминга</span>
                  <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5">
                    {(
                      [
                        { id: "screen", label: "Экран", Icon: Monitor },
                        { id: "camera", label: "Камера", Icon: Video },
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        data-testid={`prejoin-stream-target-${id}`}
                        onClick={() => setStreamTarget(id)}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${streamTarget === id ? "bg-accent text-white" : "text-fg-muted hover:text-fg"}`}
                      >
                        <Icon className="h-3 w-3" />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <VideoStreamSettingsPanel
                  target={streamTarget}
                  config={
                    streamTarget === "screen"
                      ? (config.screenShareStream ?? DEFAULT_SCREEN_STREAM_CONFIG)
                      : (config.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG)
                  }
                  onChange={(next: VideoStreamConfig) =>
                    setConfig((p) => ({
                      ...p,
                      ...(streamTarget === "screen"
                        ? { screenShareStream: next }
                        : { cameraStream: next }),
                    }))
                  }
                  variant="compact"
                  testIdPrefix={`prejoin-stream-${streamTarget}`}
                />
              </SectionCard>
            </div>
            {displayError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{displayError}</span>
              </div>
            )}
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={busy}
              data-testid="prejoin-join"
              className="w-full h-10"
            >
              {busy ? "Подключение..." : "Подключиться к встрече"}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
