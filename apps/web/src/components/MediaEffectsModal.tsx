import type { LocalVideoTrack } from "livekit-client";
import { Layers, Mic, Monitor, RefreshCw, Shield, SlidersHorizontal, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_SCREEN_STREAM_CONFIG,
  isMobileAudioEnvironment,
  type PreJoinMediaConfig,
  saveMediaConfig,
  useMediaDevicesList,
  type VideoStreamConfig,
} from "../lib/mediaStudio";
import { useLiveVideoStreamStats, type VideoStreamTarget } from "../lib/videoStreaming";
import { buildDeviceConfigPatch } from "./meeting/useMeetingAudioDevices";
import {
  BackgroundEffectPicker,
  MediaDeviceSelect,
  MicLevelMeter,
  NoiseSuppressionControl,
  OutgoingMicVolumeSlider,
  SpeakerOutputControl,
} from "./ui/MediaControls";
import { MicHotkeySettings } from "./ui/MicHotkeySettings";
import { Button, Field, Modal, SectionCard } from "./ui/Primitives";
import { VideoStreamSettingsPanel } from "./VideoStreamSettingsPanel";

export interface MediaEffectsModalProps {
  open: boolean;
  onClose: () => void;
  config: PreJoinMediaConfig;
  onChangeConfig: (next: PreJoinMediaConfig) => void;
  micStreamTrack?: MediaStreamTrack | null;
  micEnabled: boolean;
  micBusy?: boolean;
  onRestartMic?: () => void;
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
  micBusy = false,
  onRestartMic,
  cameraEnabled = false,
  screenShareEnabled = false,
  cameraVideoTrack = null,
  screenVideoTrack = null,
  effectWarning = null,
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
  const hasMeetingControls = Boolean(
    (showLobbyControl && onToggleLobby) || (showBreakoutControl && onToggleBreakoutRooms),
  );
  const [activeTab, setActiveTab] = useState<"devices" | "meeting">("devices");
  const [streamTarget, setStreamTarget] = useState<VideoStreamTarget>(() =>
    screenShareEnabled ? "screen" : "camera",
  );
  const wasOpenRef = useRef(open);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = previewVideoRef.current;
    if (!open || activeTab !== "devices" || !el || !cameraEnabled || !cameraVideoTrack) return;
    cameraVideoTrack.attach(el);
    return () => {
      cameraVideoTrack.detach(el);
    };
  }, [open, activeTab, cameraEnabled, cameraVideoTrack]);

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
  const activeStreamTrack = streamTarget === "screen" ? screenVideoTrack : cameraVideoTrack;
  const activeStreamLive = streamTarget === "screen" ? screenShareEnabled : cameraEnabled;
  const liveVideoStats = useLiveVideoStreamStats(
    activeStreamTrack,
    open && activeTab === "devices" && activeStreamLive,
  );

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open) return;
    if (justOpened) setActiveTab("devices");
    void refreshDevices();
  }, [open, refreshDevices]);

  const commit = (next: PreJoinMediaConfig) => {
    saveMediaConfig(next);
    onChangeConfig(next);
  };
  const title = hasMeetingControls ? "Настройки встречи и устройств" : "Эффекты фона и устройства";
  const subtitle =
    activeTab === "meeting"
      ? "Безопасность комнаты, лобби и сессионные залы для организатора"
      : "Аудио, камера, виртуальный фон и качество видеопотока";
  const activeMeetingBadges = Number(lobbyEnabled) + Number(breakoutRoomsEnabled);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      icon={<SlidersHorizontal className="h-4 w-4" />}
      size="3xl"
      className="!max-w-4xl sm:max-h-[min(calc(var(--lsm-vh,100dvh)-2rem),860px)]"
      testId="media-effects-modal"
      bodyClassName="!p-0 flex flex-1 min-h-0 flex-col overflow-hidden"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <span className="text-[11px] text-fg-muted">Изменения применяются сразу</span>
          <Button variant="primary" size="md" onClick={onClose}>
            Готово
          </Button>
        </div>
      }
    >
      {hasMeetingControls && (
        <div className="flex justify-center border-b border-line bg-surface-subtle/60 px-3 sm:px-4 py-2 shrink-0 overflow-x-auto lsm-scroll">
          <div
            role="tablist"
            aria-label="Разделы настроек звонка"
            className="lsm-segment-track inline-flex items-center gap-1 rounded-xl p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "devices"}
              data-testid="media-modal-tab-devices"
              onClick={() => setActiveTab("devices")}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium transition cursor-pointer ${activeTab === "devices" ? "lsm-segment-active font-semibold" : "text-fg-muted hover:text-fg"}`}
            >
              <Video className="h-3.5 w-3.5" />
              <span>Устройства и видео</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "meeting"}
              data-testid="media-modal-tab-meeting"
              onClick={() => setActiveTab("meeting")}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium transition cursor-pointer ${activeTab === "meeting" ? "lsm-segment-active font-semibold" : "text-fg-muted hover:text-fg"}`}
            >
              <Shield className="h-3.5 w-3.5" />
              <span>Управление встречей</span>
              {activeMeetingBadges > 0 && (
                <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold leading-none text-accent tabular-nums">
                  {activeMeetingBadges}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      <div className="lsm-scroll flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
        {activeTab === "devices" || !hasMeetingControls ? (
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12 items-start">
            <div className="space-y-3 lg:col-span-6">
              <SectionCard className="space-y-2.5 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                    Аудио
                  </div>
                  {onRestartMic && (
                    <button
                      type="button"
                      disabled={micBusy}
                      onClick={() => {
                        void refreshDevices();
                        onRestartMic();
                      }}
                      title="Переподключить микрофон и обновить список устройств"
                      className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg disabled:opacity-40 transition"
                    >
                      <RefreshCw className={`h-3 w-3 ${micBusy ? "animate-spin" : ""}`} />
                      <span>Обновить</span>
                    </button>
                  )}
                </div>
                <Field
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <Mic className="h-3.5 w-3.5" />
                      Микрофон
                    </span>
                  }
                  htmlFor="modal-mic-select"
                >
                  <MediaDeviceSelect
                    id="modal-mic-select"
                    testId="modal-mic-select"
                    value={config.audioInputDeviceId}
                    savedLabel={config.audioInputDeviceLabel}
                    autoDetectedLabel={isMobileEnv ? autoHeadsetInput?.label : undefined}
                    devices={audioInputs}
                    fallbackPrefix="Микрофон"
                    onChange={(id) =>
                      commit(buildDeviceConfigPatch(config, "audioinput", id, audioInputs))
                    }
                  />
                </Field>
                <MicLevelMeter
                  track={open ? micStreamTrack : null}
                  enabled={open && micEnabled}
                  testId="modal-mic-meter"
                  compact
                />
                <OutgoingMicVolumeSlider
                  config={config}
                  onChange={commit}
                  testIdPrefix="modal-mic-volume"
                  compact
                />
                <div
                  data-testid="modal-noise-suppression-section"
                  className="border-t border-line pt-2.5"
                >
                  <NoiseSuppressionControl
                    value={config.noiseSuppression}
                    onChange={(ns) => commit({ ...config, noiseSuppression: ns })}
                    busy={noiseBusy}
                    warning={noiseWarning}
                    testIdPrefix="modal-ns"
                  />
                </div>
                <div className="border-t border-line pt-2.5">
                  <SpeakerOutputControl
                    audioOutputDeviceId={config.audioOutputDeviceId}
                    audioOutputDeviceLabel={config.audioOutputDeviceLabel}
                    autoHeadsetOutputLabel={isMobileEnv ? autoHeadsetOutput?.label : undefined}
                    audioOutputs={audioOutputs}
                    supportsSelectAudioOutput={supportsSelectAudioOutput}
                    needsAudioPermission={needsAudioPermission}
                    permissionError={permissionError}
                    onChangeDevice={(id) =>
                      commit(buildDeviceConfigPatch(config, "audiooutput", id, audioOutputs))
                    }
                    onRefreshDevices={refreshDevices}
                    onRequestAudioPermission={requestAudioPermission}
                    selectId="modal-speaker-select"
                    selectTestId="modal-speaker-select"
                    testButtonTestId="modal-test-speaker"
                  />
                </div>
                <div className="border-t border-line pt-2.5">
                  <MicHotkeySettings
                    value={config.micHotkeys}
                    onChange={(micHotkeys) => commit({ ...config, micHotkeys })}
                    testIdPrefix="modal-mic-hotkey"
                  />
                </div>
              </SectionCard>

              <SectionCard className="space-y-2.5 p-3.5">
                <div
                  data-testid="modal-video-stream-section"
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                    Видео и качество потока
                  </span>
                  <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5">
                    {(
                      [
                        { id: "camera", label: "Камера", Icon: Video },
                        { id: "screen", label: "Экран", Icon: Monitor },
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        data-testid={`modal-stream-target-${id}`}
                        onClick={() => setStreamTarget(id)}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${streamTarget === id ? "bg-surface-elevated text-fg font-semibold shadow-xs ring-1 ring-line-strong" : "text-fg-muted hover:text-fg"}`}
                      >
                        <Icon className="h-3 w-3" />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <Field
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <Video className="h-3.5 w-3.5" />
                      Источник камеры
                    </span>
                  }
                  htmlFor="modal-camera-select"
                >
                  <MediaDeviceSelect
                    id="modal-camera-select"
                    testId="modal-camera-select"
                    value={config.videoInputDeviceId}
                    savedLabel={config.videoInputDeviceLabel}
                    devices={videoInputs}
                    fallbackPrefix="Камера"
                    onChange={(id) =>
                      commit(buildDeviceConfigPatch(config, "videoinput", id, videoInputs))
                    }
                  />
                </Field>
                <VideoStreamSettingsPanel
                  target={streamTarget}
                  config={
                    streamTarget === "screen"
                      ? (config.screenShareStream ?? DEFAULT_SCREEN_STREAM_CONFIG)
                      : (config.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG)
                  }
                  onChange={(next: VideoStreamConfig) =>
                    commit({
                      ...config,
                      ...(streamTarget === "screen"
                        ? { screenShareStream: next }
                        : { cameraStream: next }),
                    })
                  }
                  variant="compact"
                  busy={streamTarget === "screen" ? screenStreamBusy : cameraStreamBusy}
                  warning={streamWarning}
                  liveStats={liveVideoStats}
                  isStreaming={activeStreamLive}
                  testIdPrefix={`modal-stream-${streamTarget}`}
                />
              </SectionCard>
            </div>

            <div className="space-y-3 lg:col-span-6">
              <SectionCard className="space-y-3 p-3.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                  Предпросмотр и фон
                </div>
                {cameraEnabled && cameraVideoTrack && (
                  <div className="lsm-cinema-dark relative aspect-video max-h-[248px] mx-auto w-full overflow-hidden rounded-xl border border-line-strong bg-canvas">
                    <video
                      ref={previewVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="h-full w-full -scale-x-100 object-cover"
                    />
                  </div>
                )}
                <BackgroundEffectPicker
                  effect={config.backgroundEffect}
                  onChange={(next) => commit({ ...config, backgroundEffect: next })}
                  allowMemeBackgrounds={allowMemeBackgrounds}
                  effectBusy={effectBusy}
                  effectWarning={effectWarning}
                  testIdPrefix="modal-bg"
                  compactRows
                  compactLimit={6}
                />
              </SectionCard>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-3">
            {showLobbyControl && onToggleLobby && (
              <SectionCard className="space-y-3 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                  <Shield className="h-3.5 w-3.5 text-amber-400" />
                  Безопасность встречи
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-fg">Комната ожидания (лобби)</div>
                    <div className="mt-0.5 text-xs text-fg-secondary">
                      Внешние гости ожидают подтверждения от организатора перед входом в комнату
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={lobbyEnabled}
                    data-testid="toggle-lobby-btn"
                    disabled={lobbyBusy}
                    onClick={onToggleLobby}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-50 ${lobbyEnabled ? "bg-amber-500 justify-end" : "bg-tint-strong border border-line-strong justify-start"}`}
                  >
                    <span className="h-5 w-5 rounded-full bg-white shadow" />
                  </button>
                </div>
              </SectionCard>
            )}

            {showBreakoutControl && onToggleBreakoutRooms && (
              <SectionCard className="space-y-3 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                  <Layers className="h-3.5 w-3.5 text-accent" />
                  Сессионные залы
                  {breakoutRoomsEnabled && (
                    <span className="rounded-full border border-accent/35 bg-accent-soft px-2 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-accent">
                      Включены
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-fg">
                      Разбиение участников по комнатам
                    </div>
                    <div className="mt-0.5 text-xs text-fg-secondary">
                      Позволяет организатору и модераторам делить участников на отдельные
                      аудио/видео-комнаты во время встречи
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={breakoutRoomsEnabled}
                    data-testid="toggle-breakout-rooms-btn"
                    disabled={breakoutBusy}
                    onClick={onToggleBreakoutRooms}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-50 ${breakoutRoomsEnabled ? "bg-accent justify-end" : "bg-tint-strong border border-line-strong justify-start"}`}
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
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-accent/35 bg-accent-soft px-3 py-2 text-xs font-medium text-accent hover:bg-accent/20 transition"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    Открыть управление залами
                  </button>
                )}
              </SectionCard>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
