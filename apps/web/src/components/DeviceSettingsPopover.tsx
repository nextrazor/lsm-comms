import type { LocalVideoTrack } from "livekit-client";
import {
  Camera,
  Check,
  Mic,
  MicOff,
  Monitor,
  RefreshCw,
  SlidersHorizontal,
  Volume2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  type AudioLevelState,
  type BackgroundEffectConfig,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_SCREEN_STREAM_CONFIG,
  getVirtualBackgroundsByPack,
  isMobileAudioEnvironment,
  type PreJoinMediaConfig,
  pickBrowserAudioOutput,
  playSpeakerTestTone,
  saveMediaConfig,
  useMediaDevicesList,
  type VideoStreamConfig,
} from "../lib/mediaStudio";
import { useLiveVideoStreamStats } from "../lib/videoStreaming";
import { buildDeviceConfigPatch } from "./meeting/useMeetingAudioDevices";
import {
  BackgroundEffectPicker,
  MediaDeviceSelect,
  NoiseSuppressionControl,
  OutgoingScreenVolumeSlider,
} from "./ui/MediaControls";
import { VideoStreamSettingsPanel } from "./VideoStreamSettingsPanel";

const MIC_BAR_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

type DevicePopoverKind = "mic" | "camera" | "screen";

export interface DeviceSettingsPopoverProps {
  kind: DevicePopoverKind;
  open: boolean;
  onClose: () => void;
  config: PreJoinMediaConfig;
  onChangeConfig: (next: PreJoinMediaConfig) => void;
  micEnabled: boolean;
  micLevel: AudioLevelState;
  cameraEnabled?: boolean;
  screenShareEnabled?: boolean;
  cameraVideoTrack?: LocalVideoTrack | null;
  screenVideoTrack?: LocalVideoTrack | null;
  effectBusy?: boolean;
  noiseBusy?: boolean;
  noiseWarning?: string | null;
  streamBusy?: boolean;
  streamWarning?: string | null;
  micBusy?: boolean;
  onRestartMic?: () => void;
  onStartScreenShare?: () => void;
  onOpenFullSettings: () => void;
}

function DeviceOptionList({
  items,
  selectedId,
  defaultLabel,
  prefix,
  onSelect,
  testId,
}: {
  items: MediaDeviceInfo[];
  selectedId: string;
  defaultLabel: string;
  prefix: string;
  onSelect: (id: string) => void;
  testId?: string;
}) {
  const row = (id: string, label: string, key: string) => {
    const active = selectedId === id;
    return (
      <button
        key={key}
        type="button"
        onClick={() => onSelect(id)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-left text-xs transition ${
          active ? "bg-tint-strong text-fg font-medium" : "text-fg-secondary hover:bg-tint"
        }`}
      >
        <span className="truncate">{label}</span>
        {active && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
      </button>
    );
  };
  return (
    <div className="space-y-1" data-testid={testId}>
      {row("", defaultLabel, "default")}
      {items.map((d, i) =>
        row(d.deviceId, d.label || `${prefix} ${i + 1}`, d.deviceId || `${prefix}-${i}`),
      )}
    </div>
  );
}

export function DeviceSettingsPopover({
  kind,
  open,
  onClose,
  config,
  onChangeConfig,
  micEnabled,
  micLevel,
  cameraEnabled = false,
  screenShareEnabled = false,
  cameraVideoTrack = null,
  screenVideoTrack = null,
  effectBusy = false,
  noiseBusy = false,
  noiseWarning = null,
  streamBusy = false,
  streamWarning = null,
  micBusy = false,
  onRestartMic,
  onStartScreenShare,
  onOpenFullSettings,
}: DeviceSettingsPopoverProps) {
  const [speakerTesting, setSpeakerTesting] = useState(false);
  const [speakerError, setSpeakerError] = useState<string | null>(null);
  const [customOutputLabel, setCustomOutputLabel] = useState<string | null>(null);

  const {
    audioInputs,
    videoInputs,
    audioOutputs,
    autoHeadsetInput,
    autoHeadsetOutput,
    supportsSelectAudioOutput,
    needsAudioPermission,
    permissionError,
    refresh: refreshDevices,
    requestAudioPermission,
  } = useMediaDevicesList();
  const isMobileEnv = isMobileAudioEnvironment();
  const activeTrack =
    kind === "screen" ? screenVideoTrack : kind === "camera" ? cameraVideoTrack : null;
  const isLive = kind === "screen" ? screenShareEnabled : kind === "camera" ? cameraEnabled : false;
  const liveStats = useLiveVideoStreamStats(activeTrack, open && isLive);

  useEffect(() => {
    if (open) void refreshDevices();
  }, [open, refreshDevices]);
  if (!open) return null;

  const commit = (next: PreJoinMediaConfig) => {
    saveMediaConfig(next);
    onChangeConfig(next);
  };
  const activeEffect = config.backgroundEffect;
  const meta = {
    mic: {
      testId: "mic-settings-popover",
      title: "Настройки звука",
      Icon: Mic,
      iconCls: "text-fg-secondary",
      fullTestId: "mic-open-full-settings",
      fullLabel: "Все настройки аудио и видео…",
    },
    camera: {
      testId: "camera-settings-popover",
      title: "Настройки камеры",
      Icon: Camera,
      iconCls: "text-fg-secondary",
      fullTestId: "camera-open-full-settings",
      fullLabel: "Виртуальные фоны и все настройки…",
    },
    screen: {
      testId: "screen-settings-popover",
      title: "Настройки показа экрана",
      Icon: Monitor,
      iconCls: "text-sky-400",
      fullTestId: "screen-open-full-settings",
      fullLabel: "Все настройки аудио, видео и стрима…",
    },
  }[kind];

  return (
    <div
      data-testid={meta.testId}
      role="dialog"
      aria-label={meta.title}
      className={`animate-lsm-popover fixed inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] z-50 mx-auto flex max-h-[min(calc(var(--lsm-vh,100dvh)-6.25rem),680px)] w-[min(360px,calc(100vw-1.5rem))] flex-col lg:absolute lg:inset-x-auto lg:bottom-full lg:left-1/2 lg:mx-0 lg:mb-3 lg:-translate-x-1/2 ${kind === "mic" ? "lg:w-[300px]" : "lg:w-[412px]"} lg:max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-white/20 bg-surface-elevated text-fg ring-1 ring-black/45 shadow-[0_24px_64px_rgba(0,0,0,0.92)]`}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-fg">
          <meta.Icon className={`h-3.5 w-3.5 ${meta.iconCls}`} />
          <span>{meta.title}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="rounded-lg p-1 text-fg-muted hover:bg-tint-strong hover:text-fg transition"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="lsm-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {kind === "mic" ? (
          <div className="divide-y divide-line">
            <div className="space-y-2 pb-2.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="popover-mic-select"
                  className="text-[11px] font-medium uppercase tracking-wider text-fg-muted"
                >
                  Микрофон
                </label>
                {onRestartMic && (
                  <button
                    type="button"
                    data-testid="restart-mic-btn"
                    disabled={micBusy}
                    onClick={() => {
                      void refreshDevices();
                      onRestartMic();
                    }}
                    aria-label="Переподключить микрофон и обновить список устройств"
                    title="Переподключить микрофон и обновить список устройств"
                    className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg disabled:opacity-40 transition"
                  >
                    <RefreshCw className={`h-3 w-3 ${micBusy ? "animate-spin" : ""}`} />
                    <span>Обновить</span>
                  </button>
                )}
              </div>
              <MediaDeviceSelect
                id="popover-mic-select"
                testId="mic-device-list"
                value={config.audioInputDeviceId}
                savedLabel={config.audioInputDeviceLabel}
                autoDetectedLabel={isMobileEnv ? autoHeadsetInput?.label : undefined}
                devices={audioInputs}
                fallbackPrefix="Микрофон"
                onChange={(id) =>
                  commit(buildDeviceConfigPatch(config, "audioinput", id, audioInputs))
                }
                className="!py-1.5 !text-xs"
              />
              {(() => {
                const activeCount = micEnabled
                  ? Math.round(Math.min(1, micLevel.level * 1.45) * MIC_BAR_SLOTS.length)
                  : 0;
                const hasSignal = micEnabled && activeCount > 0;
                return (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-fg-muted">
                      <span className="inline-flex items-center gap-1.5">
                        {micEnabled ? (
                          <Mic
                            className={`h-3.5 w-3.5 ${hasSignal ? "text-emerald-400" : "text-fg-muted"}`}
                          />
                        ) : (
                          <MicOff className="h-3.5 w-3.5 text-fg-dim" />
                        )}
                        Уровень сигнала
                      </span>
                      <span className={hasSignal ? "text-emerald-400 font-medium" : undefined}>
                        {micEnabled ? (hasSignal ? "Активен" : "Тишина") : "Выкл"}
                      </span>
                    </div>
                    <div className="flex h-1.5 items-center gap-1">
                      {MIC_BAR_SLOTS.map((slot) => {
                        const lit = slot < activeCount;
                        return (
                          <span
                            key={`mic-bar-${slot}`}
                            className={`h-full flex-1 rounded-full ${lit ? (slot >= 10 ? "bg-amber-400" : "bg-emerald-400") : "bg-tint-strong"}`}
                          />
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div data-testid="mic-noise-suppression-section" className="py-2">
              <NoiseSuppressionControl
                value={config.noiseSuppression}
                onChange={(ns) => commit({ ...config, noiseSuppression: ns })}
                busy={noiseBusy}
                warning={noiseWarning}
                testIdPrefix="mic-ns"
              />
            </div>

            <div className="space-y-1.5 pt-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium uppercase tracking-wider text-fg-muted">
                  Динамики
                </span>
                <button
                  type="button"
                  disabled={speakerTesting}
                  onClick={async () => {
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
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg disabled:opacity-50 transition"
                >
                  <Volume2 className="h-3 w-3 text-accent" />
                  {speakerTesting ? "Звук..." : "Тест"}
                </button>
              </div>
              {audioOutputs.length > 0 ? (
                <MediaDeviceSelect
                  ariaLabel="Динамики"
                  value={config.audioOutputDeviceId}
                  savedLabel={config.audioOutputDeviceLabel}
                  autoDetectedLabel={isMobileEnv ? autoHeadsetOutput?.label : undefined}
                  devices={audioOutputs}
                  fallbackPrefix="Динамики"
                  onChange={(id) =>
                    commit(buildDeviceConfigPatch(config, "audiooutput", id, audioOutputs))
                  }
                  className="!py-1.5 !text-xs"
                />
              ) : supportsSelectAudioOutput ? (
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await pickBrowserAudioOutput();
                    if (!picked) return;
                    setCustomOutputLabel(picked.label);
                    commit({
                      ...config,
                      audioOutputDeviceId: picked.deviceId,
                      audioOutputDeviceLabel: picked.label,
                    });
                    void refreshDevices();
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-line bg-surface px-3 py-2 text-xs text-fg-secondary hover:bg-tint-strong"
                >
                  <span className="truncate">
                    {customOutputLabel || "Выбрать динамики в браузере..."}
                  </span>
                </button>
              ) : needsAudioPermission ? (
                <button
                  type="button"
                  onClick={() => void requestAudioPermission()}
                  className="flex w-full items-center justify-between rounded-xl border border-line-strong bg-surface px-3 py-2 text-xs text-fg-secondary hover:bg-tint-strong"
                >
                  <span className="truncate">Показать динамики и Bluetooth-наушники…</span>
                </button>
              ) : (
                <div className="px-2.5 py-1.5 text-xs text-fg-muted">
                  Используется системный вывод звука
                </div>
              )}
              {permissionError && (
                <p className="px-1 text-[11px] text-amber-300">{permissionError}</p>
              )}
              {speakerError && <p className="px-1 text-[11px] text-rose-400">{speakerError}</p>}
            </div>
          </div>
        ) : kind === "camera" ? (
          <>
            <div className="space-y-1.5">
              <div className="px-1 text-[11px] font-medium uppercase tracking-wider text-fg-muted">
                Источник видео
              </div>
              <DeviceOptionList
                items={videoInputs}
                selectedId={config.videoInputDeviceId}
                defaultLabel="По умолчанию (системная)"
                prefix="Камера"
                testId="camera-device-list"
                onSelect={(id) =>
                  commit(buildDeviceConfigPatch(config, "videoinput", id, videoInputs))
                }
              />
            </div>
            <VideoStreamSettingsPanel
              target="camera"
              config={config.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG}
              onChange={(next: VideoStreamConfig) => commit({ ...config, cameraStream: next })}
              variant="compact"
              busy={streamBusy}
              warning={streamWarning}
              liveStats={liveStats}
              isStreaming={cameraEnabled}
              testIdPrefix="camera-stream"
            />
            <div className="space-y-2.5 rounded-xl border border-line bg-surface p-3">
              <BackgroundEffectPicker
                effect={activeEffect}
                onChange={(next: BackgroundEffectConfig) =>
                  commit({ ...config, backgroundEffect: next })
                }
                effectBusy={effectBusy}
                testIdPrefix="popover-bg"
                showPresets={false}
              />
              <div className="grid grid-cols-3 gap-1.5">
                {getVirtualBackgroundsByPack("serious")
                  .slice(0, 6)
                  .map((bg) => {
                    const selected =
                      activeEffect.mode === "image" &&
                      (activeEffect.presetId === bg.id || activeEffect.imageUrl === bg.url);
                    return (
                      <button
                        key={bg.id}
                        type="button"
                        title={bg.label}
                        onClick={() =>
                          commit({
                            ...config,
                            backgroundEffect: {
                              mode: "image",
                              blurRadius: activeEffect.blurRadius,
                              imageUrl: bg.url,
                              presetId: bg.id,
                            },
                          })
                        }
                        className={`relative overflow-hidden rounded-lg border transition ${selected ? "border-accent ring-2 ring-sky-500/40" : "border-line hover:border-line-strong"}`}
                      >
                        <img
                          src={bg.thumbUrl}
                          alt={bg.label}
                          loading="lazy"
                          decoding="async"
                          className="aspect-video w-full object-cover"
                        />
                      </button>
                    );
                  })}
              </div>
            </div>
          </>
        ) : (
          <>
            <VideoStreamSettingsPanel
              target="screen"
              config={config.screenShareStream ?? DEFAULT_SCREEN_STREAM_CONFIG}
              onChange={(next: VideoStreamConfig) => commit({ ...config, screenShareStream: next })}
              variant="compact"
              busy={streamBusy}
              warning={streamWarning}
              liveStats={liveStats}
              isStreaming={screenShareEnabled}
              testIdPrefix="screen-stream"
            />
            <div
              data-testid="screen-audio-self-volume-section"
              className="rounded-xl border border-line bg-surface p-3"
            >
              <OutgoingScreenVolumeSlider config={config} onChange={commit} />
            </div>
            {screenShareEnabled ? (
              <p className="px-1 text-[11px] leading-snug text-emerald-300/90">
                Показ активен — пресет, разрешение, FPS и кодек применяются на лету без остановки
                демонстрации.
              </p>
            ) : (
              onStartScreenShare && (
                <button
                  type="button"
                  data-testid="screen-popover-start-btn"
                  onClick={() => {
                    onClose();
                    onStartScreenShare();
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500 transition"
                >
                  <Monitor className="h-3.5 w-3.5" />
                  <span>Начать показ с этим профилем</span>
                </button>
              )
            )}
          </>
        )}
      </div>

      <div className="shrink-0 border-t border-line p-1.5">
        <button
          type="button"
          data-testid={meta.fullTestId}
          onClick={() => {
            onClose();
            onOpenFullSettings();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl px-3 py-1.5 text-xs font-medium text-fg-secondary hover:bg-tint-strong transition"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-fg-muted" />
          <span>{meta.fullLabel}</span>
        </button>
      </div>
    </div>
  );
}
