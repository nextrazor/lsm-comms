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
  type PreJoinMediaConfig,
  pickBrowserAudioOutput,
  playSpeakerTestTone,
  saveMediaConfig,
  useMediaDevicesList,
  type VideoStreamConfig,
} from "../lib/mediaStudio";
import { useLiveVideoStreamStats } from "../lib/videoStreaming";
import {
  BackgroundEffectPicker,
  NoiseSuppressionControl,
  OutgoingMicVolumeSlider,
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
        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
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
    supportsSelectAudioOutput,
    refresh: refreshDevices,
  } = useMediaDevicesList();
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
      title: "Настройки микрофона",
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
      className={`animate-lsm-popover absolute bottom-full left-1/2 z-50 mb-3 ${kind === "mic" ? "w-80" : "w-[412px]"} max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-hidden rounded-2xl border border-line-strong bg-surface-elevated text-fg shadow-2xl shadow-black/80`}
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-fg">
          <meta.Icon className={`h-4 w-4 ${meta.iconCls}`} />
          <span>{meta.title}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="rounded-lg p-1 text-fg-muted hover:bg-tint-strong hover:text-fg transition"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="lsm-scroll max-h-[64vh] space-y-3.5 overflow-y-auto p-3.5">
        {kind === "mic" ? (
          <>
            <div className="space-y-1.5">
              <div className="px-1 text-[11px] font-medium uppercase tracking-wider text-fg-muted">
                Микрофон
              </div>
              <DeviceOptionList
                items={audioInputs}
                selectedId={config.audioInputDeviceId}
                defaultLabel="По умолчанию (системный)"
                prefix="Микрофон"
                testId="mic-device-list"
                onSelect={(id) => commit({ ...config, audioInputDeviceId: id })}
              />
            </div>

            <div className="space-y-2 rounded-xl border border-line bg-surface px-3 py-2.5">
              <div className="flex items-center justify-between text-[11px] text-fg-muted">
                <span className="inline-flex items-center gap-1.5">
                  {micEnabled ? (
                    <Mic className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <MicOff className="h-3.5 w-3.5 text-fg-dim" />
                  )}
                  Уровень сигнала
                </span>
                <span>{micEnabled ? "Активен" : "Микрофон выкл"}</span>
              </div>
              <div className="flex h-3 items-end gap-1">
                {MIC_BAR_SLOTS.slice(0, Math.min(12, micLevel.bars.length)).map((slot) => {
                  const val = micLevel.bars[slot] ?? 0;
                  const active = micEnabled && val > 0.06;
                  return (
                    <span
                      key={`mic-bar-${slot}`}
                      style={{
                        height: `${active ? Math.max(18, Math.min(100, Math.round(val * 100))) : 14}%`,
                      }}
                      className={`flex-1 rounded-full transition-all duration-75 ${active ? "bg-emerald-400" : "bg-tint-strong"}`}
                    />
                  );
                })}
              </div>
              {onRestartMic && (
                <button
                  type="button"
                  data-testid="restart-mic-btn"
                  disabled={micBusy}
                  onClick={onRestartMic}
                  className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg bg-tint px-2.5 py-1.5 text-[11px] font-medium text-fg-secondary hover:bg-tint-strong disabled:opacity-40 transition"
                >
                  <RefreshCw className={`h-3 w-3 ${micBusy ? "animate-spin" : ""}`} />
                  <span>{micBusy ? "Перезапуск микрофона..." : "Перезапустить микрофон"}</span>
                </button>
              )}
            </div>

            <div
              data-testid="mic-self-volume-section"
              className="rounded-xl border border-line bg-surface p-3"
            >
              <OutgoingMicVolumeSlider
                config={config}
                onChange={commit}
                testIdPrefix="mic-self-volume"
              />
            </div>

            <div
              data-testid="mic-noise-suppression-section"
              className="rounded-xl border border-line bg-surface p-3"
            >
              <NoiseSuppressionControl
                value={config.noiseSuppression}
                onChange={(ns) => commit({ ...config, noiseSuppression: ns })}
                busy={noiseBusy}
                warning={noiseWarning}
                testIdPrefix="mic-ns"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1">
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
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-sky-300 hover:bg-sky-500/15 disabled:opacity-50"
                >
                  <Volume2 className="h-3 w-3" />
                  {speakerTesting ? "Звук..." : "Проверить"}
                </button>
              </div>
              {audioOutputs.length > 0 ? (
                <DeviceOptionList
                  items={audioOutputs}
                  selectedId={config.audioOutputDeviceId}
                  defaultLabel="По умолчанию (системные)"
                  prefix="Динамики"
                  onSelect={(id) => commit({ ...config, audioOutputDeviceId: id })}
                />
              ) : supportsSelectAudioOutput ? (
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await pickBrowserAudioOutput();
                    if (!picked) return;
                    setCustomOutputLabel(picked.label);
                    commit({ ...config, audioOutputDeviceId: picked.deviceId });
                    void refreshDevices();
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-line bg-surface px-3 py-2 text-xs text-fg-secondary hover:bg-tint-strong"
                >
                  <span className="truncate">
                    {customOutputLabel || "Выбрать динамики в браузере..."}
                  </span>
                </button>
              ) : (
                <div className="px-2.5 py-1.5 text-xs text-fg-muted">
                  Используется системный вывод звука
                </div>
              )}
              {speakerError && <p className="px-1 text-[11px] text-rose-400">{speakerError}</p>}
            </div>
          </>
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
                onSelect={(id) => commit({ ...config, videoInputDeviceId: id })}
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

      <div className="border-t border-line p-2">
        <button
          type="button"
          data-testid={meta.fullTestId}
          onClick={() => {
            onClose();
            onOpenFullSettings();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-fg-secondary hover:bg-tint-strong transition"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-fg-muted" />
          <span>{meta.fullLabel}</span>
        </button>
      </div>
    </div>
  );
}
