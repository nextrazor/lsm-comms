import type { LocalVideoTrack } from "livekit-client";
import {
  Camera,
  ChevronDown,
  Layers,
  Mic,
  Monitor,
  Shield,
  SlidersHorizontal,
  Video,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_SCREEN_STREAM_CONFIG,
  type PreJoinMediaConfig,
  saveMediaConfig,
  useMediaDevicesList,
  type VideoStreamConfig,
} from "../lib/mediaStudio";
import { useLiveVideoStreamStats, type VideoStreamTarget } from "../lib/videoStreaming";
import {
  BackgroundEffectPicker,
  MicLevelMeter,
  NoiseSuppressionControl,
  SpeakerOutputControl,
} from "./ui/MediaControls";
import { Button, Field, Modal, SectionCard, Select } from "./ui/Primitives";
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
  const [streamTarget, setStreamTarget] = useState<VideoStreamTarget>("screen");
  const [specialOpen, setSpecialOpen] = useState(() => Boolean(breakoutRoomsEnabled));
  const wasOpenRef = useRef(open);

  const {
    audioInputs,
    videoInputs,
    audioOutputs,
    supportsSelectAudioOutput,
    refresh: refreshDevices,
  } = useMediaDevicesList();
  const activeStreamTrack = streamTarget === "screen" ? screenVideoTrack : cameraVideoTrack;
  const activeStreamLive = streamTarget === "screen" ? screenShareEnabled : cameraEnabled;
  const liveVideoStats = useLiveVideoStreamStats(activeStreamTrack, open && activeStreamLive);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open) return;
    if (justOpened) setSpecialOpen(Boolean(breakoutRoomsEnabled));
    void refreshDevices();
  }, [open, breakoutRoomsEnabled, refreshDevices]);

  const commit = (next: PreJoinMediaConfig) => {
    saveMediaConfig(next);
    onChangeConfig(next);
  };
  const title =
    showLobbyControl || showBreakoutControl
      ? "Настройки встречи и устройств"
      : "Эффекты фона и устройства";

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      icon={<SlidersHorizontal className="h-4 w-4" />}
      size="lg"
      testId="media-effects-modal"
      bodyClassName="p-5 space-y-5 overflow-y-auto lsm-scroll"
      footer={
        <div className="flex justify-end">
          <Button variant="primary" size="md" onClick={onClose}>
            Готово
          </Button>
        </div>
      }
    >
      {showLobbyControl && onToggleLobby && (
        <SectionCard className="space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium text-fg-secondary">
            <Shield className="h-4 w-4 text-amber-400" />
            Безопасность встречи
          </div>
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-fg">Комната ожидания (лобби)</div>
              <div className="text-xs text-fg-muted">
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
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-50 ${lobbyEnabled ? "bg-amber-500 justify-end" : "bg-surface-elevated justify-start"}`}
            >
              <span className="h-5 w-5 rounded-full bg-white shadow" />
            </button>
          </div>
        </SectionCard>
      )}

      {showBreakoutControl && onToggleBreakoutRooms && (
        <SectionCard className="p-0 overflow-hidden">
          <button
            type="button"
            data-testid="media-modal-special-settings-toggle"
            aria-expanded={specialOpen}
            onClick={() => setSpecialOpen((p) => !p)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-tint transition"
          >
            <div className="flex items-center gap-2 text-sm font-medium text-fg-secondary">
              <Layers className="h-4 w-4 text-sky-400" />
              <span>Особые возможности встречи</span>
              {breakoutRoomsEnabled && (
                <span className="rounded-full border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                  Залы вкл
                </span>
              )}
            </div>
            <ChevronDown
              className={`h-4 w-4 text-fg-muted transition-transform ${specialOpen ? "rotate-180" : ""}`}
            />
          </button>
          {specialOpen && (
            <div className="border-t border-line px-4 py-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-fg">
                    Сессионные залы (разбиение по комнатам)
                  </div>
                  <div className="text-xs text-fg-muted">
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
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-50 ${breakoutRoomsEnabled ? "bg-sky-500 justify-end" : "bg-surface-elevated justify-start"}`}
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
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-sky-500/35 bg-sky-500/15 px-3 py-2 text-xs font-medium text-sky-200 hover:bg-sky-500/25 transition"
                >
                  <Layers className="h-3.5 w-3.5" />
                  Открыть управление залами
                </button>
              )}
            </div>
          )}
        </SectionCard>
      )}

      <SectionCard>
        <BackgroundEffectPicker
          effect={config.backgroundEffect}
          onChange={(next) => commit({ ...config, backgroundEffect: next })}
          allowMemeBackgrounds={allowMemeBackgrounds}
          effectBusy={effectBusy}
          effectWarning={effectWarning}
          testIdPrefix="modal-bg"
        />
      </SectionCard>

      <div data-testid="modal-video-stream-section" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-xs font-medium text-fg-secondary">Качество стриминга видео</span>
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
                data-testid={`modal-stream-target-${id}`}
                onClick={() => setStreamTarget(id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${streamTarget === id ? "bg-accent text-white" : "text-fg-muted hover:text-fg"}`}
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
            commit({
              ...config,
              ...(streamTarget === "screen" ? { screenShareStream: next } : { cameraStream: next }),
            })
          }
          variant="full"
          busy={streamTarget === "screen" ? screenStreamBusy : cameraStreamBusy}
          warning={streamWarning}
          liveStats={liveVideoStats}
          isStreaming={activeStreamLive}
          testIdPrefix={`modal-stream-${streamTarget}`}
        />
      </div>

      <MicLevelMeter
        track={open ? micStreamTrack : null}
        enabled={open && micEnabled}
        testId="modal-mic-meter"
      />

      <SectionCard className="space-y-3.5">
        <Field
          label={
            <span className="inline-flex items-center gap-1.5">
              <Camera className="h-3.5 w-3.5" />
              Камера
            </span>
          }
          htmlFor="modal-camera-select"
        >
          <Select
            id="modal-camera-select"
            data-testid="modal-camera-select"
            value={config.videoInputDeviceId}
            onChange={(e) => commit({ ...config, videoInputDeviceId: e.target.value })}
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
          htmlFor="modal-mic-select"
        >
          <Select
            id="modal-mic-select"
            data-testid="modal-mic-select"
            value={config.audioInputDeviceId}
            onChange={(e) => commit({ ...config, audioInputDeviceId: e.target.value })}
          >
            <option value="">По умолчанию</option>
            {audioInputs.map((d, i) => (
              <option key={d.deviceId || `mic-${i}`} value={d.deviceId}>
                {d.label || `Микрофон ${i + 1}`}
              </option>
            ))}
          </Select>
        </Field>
        <div
          data-testid="modal-noise-suppression-section"
          className="rounded-lg border border-line bg-surface/80 p-3"
        >
          <NoiseSuppressionControl
            value={config.noiseSuppression}
            onChange={(ns) => commit({ ...config, noiseSuppression: ns })}
            busy={noiseBusy}
            warning={noiseWarning}
            testIdPrefix="modal-ns"
          />
        </div>
        <SpeakerOutputControl
          audioOutputDeviceId={config.audioOutputDeviceId}
          audioOutputs={audioOutputs}
          supportsSelectAudioOutput={supportsSelectAudioOutput}
          onChangeDevice={(id) => commit({ ...config, audioOutputDeviceId: id })}
          onRefreshDevices={refreshDevices}
          selectId="modal-speaker-select"
          selectTestId="modal-speaker-select"
          testButtonTestId="modal-test-speaker"
        />
      </SectionCard>
    </Modal>
  );
}
