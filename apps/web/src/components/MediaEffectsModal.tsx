import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { LocalVideoTrack } from "livekit-client";
import {
  AlertTriangle,
  AudioLines,
  Camera,
  Check,
  ChevronDown,
  Layers,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Video,
  Volume2,
  X,
} from "lucide-react";
import {
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_NOISE_SUPPRESSION,
  DEFAULT_SCREEN_STREAM_CONFIG,
  getVirtualBackgroundsByPack,
  isMemeVirtualBackground,
  pickBrowserAudioOutput,
  playSpeakerTestTone,
  readImageFileAsDataUrl,
  saveMediaConfig,
  useAudioLevel,
  useMediaDevicesList,
  VIRTUAL_BACKGROUND_PACK_META,
  type BackgroundEffectConfig,
  type NoiseSuppressionConfig,
  type NoiseSuppressionMode,
  type PreJoinMediaConfig,
  type VideoStreamConfig,
  type VirtualBackgroundPack,
} from "../lib/mediaStudio";
import { useModalA11y } from "../lib/useModalA11y";
import { useLiveVideoStreamStats, type VideoStreamTarget } from "../lib/videoStreaming";
import { VideoStreamSettingsPanel } from "./VideoStreamSettingsPanel";

export interface MediaEffectsModalProps {
  open: boolean;
  onClose: () => void;
  config: PreJoinMediaConfig;
  onChangeConfig: (next: PreJoinMediaConfig) => void;
  micStreamTrack?: MediaStreamTrack | null;
  micEnabled: boolean;
  cameraEnabled?: boolean;
  screenShareEnabled?: boolean;
  cameraVideoTrack?: LocalVideoTrack | null;
  screenVideoTrack?: LocalVideoTrack | null;
  effectWarning?: string | null;
  effectBusy?: boolean;
  noiseWarning?: string | null;
  noiseBusy?: boolean;
  streamWarning?: string | null;
  cameraStreamBusy?: boolean;
  screenStreamBusy?: boolean;
  showLobbyControl?: boolean;
  lobbyEnabled?: boolean;
  lobbyBusy?: boolean;
  onToggleLobby?: () => void;
  showBreakoutControl?: boolean;
  breakoutRoomsEnabled?: boolean;
  breakoutBusy?: boolean;
  onToggleBreakoutRooms?: () => void;
  onOpenBreakoutPanel?: () => void;
  allowMemeBackgrounds?: boolean;
}

export function MediaEffectsModal({
  open,
  onClose,
  config,
  onChangeConfig,
  micStreamTrack,
  micEnabled,
  cameraEnabled = false,
  screenShareEnabled = false,
  cameraVideoTrack = null,
  screenVideoTrack = null,
  effectWarning,
  effectBusy = false,
  noiseWarning = null,
  noiseBusy = false,
  streamWarning = null,
  cameraStreamBusy = false,
  screenStreamBusy = false,
  showLobbyControl = false,
  lobbyEnabled = false,
  lobbyBusy = false,
  onToggleLobby,
  showBreakoutControl = false,
  breakoutRoomsEnabled = false,
  breakoutBusy = false,
  onToggleBreakoutRooms,
  onOpenBreakoutPanel,
  allowMemeBackgrounds = false,
}: MediaEffectsModalProps) {
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [speakerTesting, setSpeakerTesting] = useState(false);
  const [speakerError, setSpeakerError] = useState<string | null>(null);
  const [customOutputLabel, setCustomOutputLabel] = useState<string | null>(null);
  const [streamTarget, setStreamTarget] = useState<VideoStreamTarget>("screen");
  const [specialOpen, setSpecialOpen] = useState(() => Boolean(breakoutRoomsEnabled));
  const wasOpenRef = useRef(open);
  const [bgPack, setBgPack] = useState<VirtualBackgroundPack>(() =>
    allowMemeBackgrounds &&
    isMemeVirtualBackground(config.backgroundEffect.presetId ?? config.backgroundEffect.imageUrl)
      ? "meme"
      : "serious",
  );
  const [customBgPreview, setCustomBgPreview] = useState<string | null>(() =>
    config.backgroundEffect.mode === "image" &&
    config.backgroundEffect.presetId === "custom" &&
    config.backgroundEffect.imageUrl
      ? config.backgroundEffect.imageUrl
      : null,
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const {
    audioInputs,
    videoInputs,
    audioOutputs,
    supportsSelectAudioOutput,
    refresh: refreshDevices,
  } = useMediaDevicesList();

  const audioLevel = useAudioLevel(open ? micStreamTrack : null, open && micEnabled);
  const activeStreamTrack = streamTarget === "screen" ? screenVideoTrack : cameraVideoTrack;
  const activeStreamLive = streamTarget === "screen" ? screenShareEnabled : cameraEnabled;
  const liveVideoStats = useLiveVideoStreamStats(activeStreamTrack, open && activeStreamLive);

  useModalA11y({ open, onClose, containerRef: dialogRef });

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open) return;
    if (justOpened) {
      setSpecialOpen(Boolean(breakoutRoomsEnabled));
    }
    void refreshDevices();
  }, [open, breakoutRoomsEnabled, refreshDevices]);

  if (!open) return null;

  const commitConfig = (next: PreJoinMediaConfig) => {
    saveMediaConfig(next);
    onChangeConfig(next);
  };

  const updateBackgroundEffect = (nextEffect: BackgroundEffectConfig) => {
    setUploadError(null);
    commitConfig({
      ...config,
      backgroundEffect: nextEffect,
    });
  };

  const activeNoise: NoiseSuppressionConfig = config.noiseSuppression ?? DEFAULT_NOISE_SUPPRESSION;
  const activeCameraStream: VideoStreamConfig =
    config.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG;
  const activeScreenStream: VideoStreamConfig =
    config.screenShareStream ?? DEFAULT_SCREEN_STREAM_CONFIG;

  const updateVideoStream = (target: VideoStreamTarget, nextStream: VideoStreamConfig) => {
    commitConfig({
      ...config,
      ...(target === "screen"
        ? { screenShareStream: nextStream }
        : { cameraStream: nextStream }),
    });
  };

  const updateNoiseSuppression = (patch: Partial<NoiseSuppressionConfig>) => {
    commitConfig({
      ...config,
      noiseSuppression: {
        ...activeNoise,
        ...patch,
      },
    });
  };

  const handleUploadBackground = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setUploadError("Выберите файл изображения (PNG, JPG, WebP).");
      return;
    }
    try {
      setUploadError(null);
      const dataUrl = await readImageFileAsDataUrl(file);
      setCustomBgPreview(dataUrl);
      updateBackgroundEffect({
        mode: "image",
        blurRadius: config.backgroundEffect.blurRadius,
        imageUrl: dataUrl,
        presetId: "custom",
      });
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Не удалось загрузить пользовательский фон.",
      );
    }
  };

  const handleTestSpeaker = async () => {
    if (speakerTesting) return;
    setSpeakerTesting(true);
    setSpeakerError(null);
    try {
      await playSpeakerTestTone(config.audioOutputDeviceId || undefined);
    } catch {
      setSpeakerError("Не удалось воспроизвести тестовый звук.");
    } finally {
      setSpeakerTesting(false);
    }
  };

  const handlePickBrowserAudioOutput = async () => {
    const picked = await pickBrowserAudioOutput();
    if (!picked) return;
    setCustomOutputLabel(picked.label);
    commitConfig({ ...config, audioOutputDeviceId: picked.deviceId });
    void refreshDevices();
  };

  const activeEffect = config.backgroundEffect;
  const combinedWarning = uploadError || effectWarning || null;

  return (
    <div
      data-testid="media-effects-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={
          showLobbyControl || showBreakoutControl
            ? "Настройки встречи и устройств"
            : "Эффекты фона и устройства"
        }
        className="lsm-scroll animate-lsm-pop w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-white/10 bg-[#17212b] text-slate-100 shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/[0.08] bg-[#17212b]/95 px-5 py-4 backdrop-blur">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-4 w-4 text-sky-400" />
            <h2 className="text-base font-semibold text-white">
              {showLobbyControl || showBreakoutControl
                ? "Настройки встречи и устройств"
                : "Эффекты фона и устройства"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Meeting access & waiting room section (host only) */}
          {showLobbyControl && onToggleLobby && (
            <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#0e1621]/75 p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
                <Shield className="h-4 w-4 text-amber-400" />
                Безопасность встречи
              </div>
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-sm font-medium text-slate-100">
                    Комната ожидания (лобби)
                  </div>
                  <div className="text-xs text-slate-400">
                    Внешние гости ожидают ручного подтверждения от организатора перед входом
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={lobbyEnabled}
                  data-testid="toggle-lobby-btn"
                  disabled={lobbyBusy}
                  onClick={onToggleLobby}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-50 cursor-pointer ${
                    lobbyEnabled ? "bg-amber-500 justify-end" : "bg-[#242f3d] justify-start"
                  }`}
                >
                  <span className="h-5 w-5 rounded-full bg-white shadow" />
                </button>
              </div>
            </div>
          )}

          {/* Special meeting capabilities (breakout rooms toggle, collapsed by default) */}
          {showBreakoutControl && onToggleBreakoutRooms && (
            <div className="rounded-xl border border-white/[0.08] bg-[#0e1621]/75 overflow-hidden">
              <button
                type="button"
                data-testid="media-modal-special-settings-toggle"
                aria-expanded={specialOpen}
                onClick={() => setSpecialOpen((prev) => !prev)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.04] transition cursor-pointer"
              >
                <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
                  <Layers className="h-4 w-4 text-sky-400" />
                  <span>Особые возможности встречи</span>
                  {breakoutRoomsEnabled && (
                    <span className="rounded-full border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                      Залы вкл
                    </span>
                  )}
                </div>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                    specialOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {specialOpen && (
                <div className="border-t border-white/[0.06] px-4 py-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="text-sm font-medium text-slate-100">
                        Сессионные залы (разбиение по комнатам)
                      </div>
                      <div className="text-xs text-slate-400">
                        Позволяет делить участников на отдельные аудио/видео-комнаты
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={breakoutRoomsEnabled}
                      data-testid="toggle-breakout-rooms-btn"
                      disabled={breakoutBusy}
                      onClick={onToggleBreakoutRooms}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-50 cursor-pointer ${
                        breakoutRoomsEnabled ? "bg-sky-500 justify-end" : "bg-[#242f3d] justify-start"
                      }`}
                    >
                      <span className="h-5 w-5 rounded-full bg-white shadow" />
                    </button>
                  </div>

                  {breakoutRoomsEnabled && onOpenBreakoutPanel && (
                    <button
                      type="button"
                      data-testid="media-modal-open-breakouts-btn"
                      onClick={() => {
                        onClose();
                        onOpenBreakoutPanel();
                      }}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-sky-500/35 bg-sky-500/15 px-3 py-2 text-xs font-medium text-sky-200 hover:bg-sky-500/25 transition cursor-pointer"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      Открыть управление залами
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {/* Background effects section */}
          <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#0e1621]/75 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
                <Sparkles className="h-4 w-4 text-sky-400" />
                Фон и размытие
              </div>
              {effectBusy && (
                <span className="inline-flex items-center gap-1.5 text-xs text-sky-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Применяется...
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="modal-bg-mode-none"
                onClick={() =>
                  updateBackgroundEffect({
                    mode: "none",
                    blurRadius: activeEffect.blurRadius,
                    imageUrl: null,
                    presetId: null,
                  })
                }
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  activeEffect.mode === "none"
                    ? "border-[#3390ec] bg-[#3390ec] text-white"
                    : "border-white/10 bg-[#242f3d] text-slate-300 hover:bg-[#2c394a]"
                }`}
              >
                Без эффекта
              </button>
              <button
                type="button"
                data-testid="modal-bg-mode-blur"
                onClick={() =>
                  updateBackgroundEffect({
                    mode: "blur",
                    blurRadius: 10,
                    imageUrl: null,
                    presetId: null,
                  })
                }
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  activeEffect.mode === "blur" && activeEffect.blurRadius <= 14
                    ? "border-[#3390ec] bg-[#3390ec] text-white"
                    : "border-white/10 bg-[#242f3d] text-slate-300 hover:bg-[#2c394a]"
                }`}
              >
                Размытие
              </button>
              <button
                type="button"
                data-testid="modal-bg-mode-blur-strong"
                onClick={() =>
                  updateBackgroundEffect({
                    mode: "blur",
                    blurRadius: 20,
                    imageUrl: null,
                    presetId: null,
                  })
                }
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  activeEffect.mode === "blur" && activeEffect.blurRadius > 14
                    ? "border-[#3390ec] bg-[#3390ec] text-white"
                    : "border-white/10 bg-[#242f3d] text-slate-300 hover:bg-[#2c394a]"
                }`}
              >
                Сильное
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  activeEffect.mode === "image" && activeEffect.presetId === "custom"
                    ? "border-[#3390ec] bg-[#3390ec] text-white"
                    : "border-white/10 bg-[#242f3d] text-slate-300 hover:bg-[#2c394a]"
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                Своё фото
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                data-testid="modal-bg-upload-input"
                onChange={handleUploadBackground}
                className="hidden"
              />
            </div>

            {/* Pack switcher */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              {allowMemeBackgrounds ? (
                <div
                  role="tablist"
                  aria-label="Пак виртуальных фонов"
                  className="inline-flex rounded-lg border border-white/10 bg-[#0e1621]/80 p-0.5"
                >
                  {(["serious", "meme"] as const).map((packId) => {
                    const active = bgPack === packId;
                    const count = getVirtualBackgroundsByPack(packId).length;
                    return (
                      <button
                        key={packId}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`modal-bg-pack-${packId}`}
                        onClick={() => setBgPack(packId)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                          active
                            ? "bg-[#3390ec] text-white shadow-sm"
                            : "text-slate-300 hover:text-white"
                        }`}
                      >
                        {VIRTUAL_BACKGROUND_PACK_META[packId].label} ({count})
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span
                  data-testid="modal-bg-pack-external-only"
                  className="text-[11px] font-medium text-slate-400"
                >
                  {VIRTUAL_BACKGROUND_PACK_META.serious.label} ({getVirtualBackgroundsByPack("serious").length})
                </span>
              )}
              <span className="text-[10.5px] text-slate-400 hidden sm:inline">
                {
                  VIRTUAL_BACKGROUND_PACK_META[allowMemeBackgrounds ? bgPack : "serious"]
                    .audienceLabel
                }
              </span>
            </div>

            <div className="lsm-scroll grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[250px] overflow-y-auto pr-1">
              {getVirtualBackgroundsByPack(allowMemeBackgrounds ? bgPack : "serious").map((bg) => {
                const selected =
                  activeEffect.mode === "image" &&
                  (activeEffect.presetId === bg.id || activeEffect.imageUrl === bg.url);
                return (
                  <button
                    key={bg.id}
                    type="button"
                    data-testid={`modal-bg-preset-${bg.id}`}
                    onClick={() =>
                      updateBackgroundEffect({
                        mode: "image",
                        blurRadius: activeEffect.blurRadius,
                        imageUrl: bg.url,
                        presetId: bg.id,
                      })
                    }
                    className={`group relative overflow-hidden rounded-lg border text-left transition cursor-pointer ${
                      selected
                        ? "border-[#3390ec] ring-2 ring-sky-500/40"
                        : "border-white/10 hover:border-white/25"
                    }`}
                  >
                    <img
                      src={bg.url}
                      alt={bg.label}
                      loading="lazy"
                      className="aspect-video w-full object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 py-1">
                      <span className="block truncate text-[11px] font-medium text-slate-100">
                        {bg.label}
                      </span>
                    </div>
                    {selected && (
                      <span className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#3390ec] text-white shadow">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {customBgPreview && (
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    updateBackgroundEffect({
                      mode: "image",
                      blurRadius: activeEffect.blurRadius,
                      imageUrl: customBgPreview,
                      presetId: "custom",
                    })
                  }
                  className={`relative h-10 w-16 overflow-hidden rounded-md border transition cursor-pointer ${
                    activeEffect.mode === "image" && activeEffect.presetId === "custom"
                      ? "border-[#3390ec] ring-2 ring-sky-500/40"
                      : "border-white/10"
                  }`}
                >
                  <img
                    src={customBgPreview}
                    alt="Пользовательский фон"
                    className="h-full w-full object-cover"
                  />
                </button>
                <span className="text-xs text-slate-400">Пользовательский фон</span>
              </div>
            )}

            {combinedWarning && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
                <span>{combinedWarning}</span>
              </div>
            )}
          </div>

          {/* Video streaming quality presets & resolution/FPS */}
          <div data-testid="modal-video-stream-section" className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-xs font-medium text-slate-300">
                Качество стриминга видео
              </span>
              <div className="inline-flex rounded-lg border border-white/10 bg-[#0e1621] p-0.5">
                <button
                  type="button"
                  data-testid="modal-stream-target-screen"
                  onClick={() => setStreamTarget("screen")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                    streamTarget === "screen"
                      ? "bg-[#3390ec] text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Monitor className="h-3 w-3" />
                  Экран
                </button>
                <button
                  type="button"
                  data-testid="modal-stream-target-camera"
                  onClick={() => setStreamTarget("camera")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                    streamTarget === "camera"
                      ? "bg-[#3390ec] text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Video className="h-3 w-3" />
                  Камера
                </button>
              </div>
            </div>

            <VideoStreamSettingsPanel
              target={streamTarget}
              config={streamTarget === "screen" ? activeScreenStream : activeCameraStream}
              onChange={(nextStream) => updateVideoStream(streamTarget, nextStream)}
              variant="full"
              busy={streamTarget === "screen" ? screenStreamBusy : cameraStreamBusy}
              warning={streamWarning}
              liveStats={liveVideoStats}
              isStreaming={activeStreamLive}
              testIdPrefix={`modal-stream-${streamTarget}`}
            />
          </div>

          {/* Live Microphone Level Meter */}
          <div
            data-testid="modal-mic-meter"
            className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#0e1621]/75 px-4 py-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {micEnabled ? (
                <Mic
                  className={`h-4 w-4 shrink-0 ${
                    audioLevel.isSpeaking ? "text-emerald-400" : "text-slate-400"
                  }`}
                />
              ) : (
                <MicOff className="h-4 w-4 shrink-0 text-slate-400" />
              )}
              <span className={`text-xs ${micEnabled ? "text-slate-300" : "text-slate-400"}`}>
                {micEnabled
                  ? micStreamTrack
                    ? "Уровень микрофона в реальном времени"
                    : "Микрофон включён"
                  : "Микрофон выключен"}
              </span>
            </div>

            <div className="flex items-end gap-1 h-6 shrink-0" aria-hidden="true">
              {audioLevel.bars.map((val, idx) => {
                const pct = Math.max(14, Math.min(100, Math.round(val * 100)));
                const active = micEnabled && Boolean(micStreamTrack) && val > 0.08;
                return (
                  <span
                    key={idx}
                    style={{ height: `${active ? pct : 14}%` }}
                    className={`w-1.5 rounded-full transition-all duration-75 ${
                      active
                        ? val > 0.65
                          ? "bg-amber-400"
                          : "bg-emerald-400"
                        : "bg-[#242f3d]"
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {/* Device selectors */}
          <div className="space-y-3.5 rounded-xl border border-white/[0.08] bg-[#0e1621]/75 p-4">
            <div className="space-y-1">
              <label
                htmlFor="modal-camera-select"
                className="flex items-center gap-1.5 text-xs font-medium text-slate-400"
              >
                <Camera className="h-3.5 w-3.5" />
                Камера
              </label>
              <select
                id="modal-camera-select"
                data-testid="modal-camera-select"
                value={config.videoInputDeviceId}
                onChange={(e) =>
                  commitConfig({ ...config, videoInputDeviceId: e.target.value })
                }
                className="w-full rounded-lg border border-white/10 bg-[#242f3d] px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                <option value="">По умолчанию</option>
                {videoInputs.map((dev, idx) => (
                  <option key={dev.deviceId || `cam-${idx}`} value={dev.deviceId}>
                    {dev.label || `Камера ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="modal-mic-select"
                className="flex items-center gap-1.5 text-xs font-medium text-slate-400"
              >
                <Mic className="h-3.5 w-3.5" />
                Микрофон
              </label>
              <select
                id="modal-mic-select"
                data-testid="modal-mic-select"
                value={config.audioInputDeviceId}
                onChange={(e) =>
                  commitConfig({ ...config, audioInputDeviceId: e.target.value })
                }
                className="w-full rounded-lg border border-white/10 bg-[#242f3d] px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                <option value="">По умолчанию</option>
                {audioInputs.map((dev, idx) => (
                  <option key={dev.deviceId || `mic-${idx}`} value={dev.deviceId}>
                    {dev.label || `Микрофон ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>

            {/* Noise suppression */}
            <div
              data-testid="modal-noise-suppression-section"
              className="space-y-2 rounded-lg border border-white/[0.08] bg-[#17212b]/80 p-3"
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <AudioLines className="h-3.5 w-3.5 text-emerald-400" />
                  Шумоподавление микрофона
                </span>
                {noiseBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                ) : (
                  <span className="text-[11px] text-slate-400">
                    {activeNoise.mode === "off"
                      ? "Выкл"
                      : activeNoise.mode === "standard"
                        ? "Стандарт (WebRTC)"
                        : `Усиленный (${activeNoise.strength}%)`}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: "off", label: "Выкл" },
                    { id: "standard", label: "Стандарт" },
                    { id: "enhanced", label: "Усиленный" },
                  ] as const satisfies readonly { id: NoiseSuppressionMode; label: string }[]
                ).map((item) => {
                  const selected = activeNoise.mode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`modal-ns-${item.id}`}
                      onClick={() => updateNoiseSuppression({ mode: item.id })}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                        selected
                          ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/50"
                          : "bg-[#242f3d] text-slate-300 hover:bg-[#2c394a]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {activeNoise.mode === "enhanced" && (
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Интенсивность подавления</span>
                    <span className="font-mono text-emerald-300">{activeNoise.strength}%</span>
                  </div>
                  <input
                    type="range"
                    data-testid="modal-ns-strength"
                    aria-label="Интенсивность шумоподавления"
                    min={0}
                    max={100}
                    step={5}
                    value={activeNoise.strength}
                    onChange={(e) =>
                      updateNoiseSuppression({ strength: Number(e.target.value) })
                    }
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[#242f3d] accent-emerald-400"
                  />
                </div>
              )}

              <p className="text-[11px] leading-snug text-slate-400">
                {activeNoise.mode === "off"
                  ? "Без фильтрации — сохраняет исходное звучание и музыку."
                  : activeNoise.mode === "standard"
                    ? "Встроенное шумоподавление WebRTC для повседневных созвонов."
                    : "Локальная нейросеть RNNoise (WASM): глубокое подавление шума улицы, офиса, вентиляторов и клавиатуры."}
              </p>

              {noiseWarning && (
                <p className="text-xs text-amber-300">{noiseWarning}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="modal-speaker-select"
                className="flex items-center gap-1.5 text-xs font-medium text-slate-400"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Динамики
              </label>

              {audioOutputs.length > 0 ? (
                <select
                  id="modal-speaker-select"
                  data-testid="modal-speaker-select"
                  value={config.audioOutputDeviceId}
                  onChange={(e) =>
                    commitConfig({ ...config, audioOutputDeviceId: e.target.value })
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#242f3d] px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
                >
                  <option value="">Системный выход по умолчанию</option>
                  {audioOutputs.map((dev, idx) => (
                    <option key={dev.deviceId || `spk-${idx}`} value={dev.deviceId}>
                      {dev.label || `Динамики ${idx + 1}`}
                    </option>
                  ))}
                </select>
              ) : !supportsSelectAudioOutput ? (
                <p className="rounded-lg border border-white/[0.08] bg-[#17212b]/80 px-3 py-2 text-xs text-slate-400">
                  Динамики: системный выход по умолчанию
                </p>
              ) : null}

              {supportsSelectAudioOutput && (
                <button
                  type="button"
                  onClick={() => void handlePickBrowserAudioOutput()}
                  className="w-full rounded-lg border border-white/10 bg-[#242f3d] px-3 py-2 text-left text-xs text-slate-200 hover:bg-[#2c394a] transition cursor-pointer"
                >
                  {customOutputLabel ? `Выход (браузер): ${customOutputLabel}` : "Выбрать устройство вывода..."}
                </button>
              )}

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  data-testid="modal-test-speaker"
                  onClick={() => void handleTestSpeaker()}
                  disabled={speakerTesting}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#242f3d] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#2c394a] disabled:opacity-60 transition cursor-pointer"
                >
                  <Volume2 className="h-3.5 w-3.5 text-sky-400" />
                  {speakerTesting ? "Воспроизведение..." : "Проверить звук"}
                </button>
                {speakerError && (
                  <span className="text-xs text-amber-300">{speakerError}</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-[#3390ec] px-5 py-2 text-sm font-medium text-white hover:bg-[#2b82da] transition cursor-pointer"
            >
              Готово
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
