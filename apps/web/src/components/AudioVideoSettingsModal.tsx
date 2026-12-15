import { Check, Mic, RefreshCw, SlidersHorizontal, Video } from "lucide-react";
import { useEffect, useState } from "react";
import {
  isMobileAudioEnvironment,
  loadSavedMediaConfig,
  type PreJoinMediaConfig,
  saveMediaConfig,
  useMediaDevicesList,
} from "../lib/mediaStudio";
import { buildDeviceConfigPatch } from "./meeting/useMeetingAudioDevices";
import {
  BackgroundEffectPicker,
  MediaDeviceSelect,
  NoiseSuppressionControl,
  OutgoingMicVolumeSlider,
  SpeakerOutputControl,
} from "./ui/MediaControls";
import { MicHotkeySettings } from "./ui/MicHotkeySettings";
import { Button, Field, Modal, SectionCard } from "./ui/Primitives";
import { type SettingsHubSection, SettingsTabBar } from "./ui/SettingsTabBar";

export interface AudioVideoSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSwitchSettingsTab?: (tab: SettingsHubSection) => void;
  showExchangeTab?: boolean;
  allowMemeBackgrounds?: boolean;
}

export function AudioVideoSettingsModal({
  open,
  onClose,
  onSwitchSettingsTab,
  showExchangeTab = true,
  allowMemeBackgrounds = true,
}: AudioVideoSettingsModalProps) {
  const [config, setConfig] = useState<PreJoinMediaConfig>(() => loadSavedMediaConfig());
  const [savedPing, setSavedPing] = useState(false);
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

  useEffect(() => {
    if (open) void refreshDevices();
  }, [open, refreshDevices]);

  const updateConfig = (next: PreJoinMediaConfig) => {
    setConfig(next);
    saveMediaConfig(next);
    setSavedPing(true);
  };

  if (!open) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      className="sm:max-h-[min(calc(var(--lsm-vh,100dvh)-2rem),840px)]"
      testId="audio-video-settings-modal"
      ariaLabel="Настройки аудио и видео"
      title="Настройки"
      subtitle="Устройства, звук и виртуальный фон по умолчанию для всех звонков"
      icon={<SlidersHorizontal className="h-4 w-4" />}
      bodyClassName="!p-0 flex flex-1 min-h-0 flex-col overflow-hidden"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
            {savedPing ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span>Сохранено для будущих звонков</span>
              </>
            ) : (
              <span>Изменения сохраняются автоматически</span>
            )}
          </span>
          <Button variant="secondary" size="md" onClick={onClose}>
            Закрыть
          </Button>
        </div>
      }
    >
      <SettingsTabBar
        active="media"
        onSelect={onSwitchSettingsTab}
        showExchange={showExchangeTab}
      />
      <div className="lsm-scroll flex-1 min-h-0 overflow-y-auto px-3.5 sm:px-5 pt-3 pb-4 space-y-3">
        <SectionCard className="space-y-3 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
              Устройства по умолчанию
            </div>
            <button
              type="button"
              onClick={() => void refreshDevices()}
              title="Обновить список устройств"
              className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Обновить</span>
            </button>
          </div>
          {needsAudioPermission && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <span>
                Браузер скрывает Bluetooth-наушники и внешние устройства до разрешения доступа к
                микрофону.
              </span>
              <button
                type="button"
                onClick={() => void requestAudioPermission()}
                className="shrink-0 rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30 transition"
              >
                Показать устройства
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Field
              label={
                <span className="inline-flex items-center gap-1.5">
                  <Video className="h-3.5 w-3.5" />
                  Камера
                </span>
              }
              htmlFor="settings-camera-select"
            >
              <MediaDeviceSelect
                id="settings-camera-select"
                testId="settings-camera-select"
                value={config.videoInputDeviceId}
                savedLabel={config.videoInputDeviceLabel}
                devices={videoInputs}
                fallbackPrefix="Камера"
                onChange={(id) =>
                  updateConfig(buildDeviceConfigPatch(config, "videoinput", id, videoInputs))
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
              htmlFor="settings-mic-select"
            >
              <MediaDeviceSelect
                id="settings-mic-select"
                testId="settings-mic-select"
                value={config.audioInputDeviceId}
                savedLabel={config.audioInputDeviceLabel}
                autoDetectedLabel={isMobileEnv ? autoHeadsetInput?.label : undefined}
                devices={audioInputs}
                fallbackPrefix="Микрофон"
                onChange={(id) =>
                  updateConfig(buildDeviceConfigPatch(config, "audioinput", id, audioInputs))
                }
              />
            </Field>
          </div>
          <SpeakerOutputControl
            audioOutputDeviceId={config.audioOutputDeviceId}
            audioOutputDeviceLabel={config.audioOutputDeviceLabel}
            autoHeadsetOutputLabel={isMobileEnv ? autoHeadsetOutput?.label : undefined}
            audioOutputs={audioOutputs}
            supportsSelectAudioOutput={supportsSelectAudioOutput}
            needsAudioPermission={needsAudioPermission}
            permissionError={permissionError}
            onChangeDevice={(id) =>
              updateConfig(buildDeviceConfigPatch(config, "audiooutput", id, audioOutputs))
            }
            onRefreshDevices={refreshDevices}
            onRequestAudioPermission={requestAudioPermission}
            selectId="settings-speaker-select"
            selectTestId="settings-speaker-select"
            testButtonTestId="settings-test-speaker"
          />
        </SectionCard>

        <SectionCard className="space-y-3 p-3.5">
          <OutgoingMicVolumeSlider
            config={config}
            onChange={updateConfig}
            testIdPrefix="settings-mic-volume"
          />
          <div className="border-t border-line pt-2.5">
            <NoiseSuppressionControl
              value={config.noiseSuppression}
              onChange={(ns) => updateConfig({ ...config, noiseSuppression: ns })}
              testIdPrefix="settings-ns"
            />
          </div>
        </SectionCard>

        <SectionCard className="p-3.5">
          <MicHotkeySettings
            value={config.micHotkeys}
            onChange={(micHotkeys) => updateConfig({ ...config, micHotkeys })}
            testIdPrefix="settings-mic-hotkey"
          />
        </SectionCard>

        <SectionCard className="p-3.5">
          <BackgroundEffectPicker
            effect={config.backgroundEffect}
            onChange={(next) => updateConfig({ ...config, backgroundEffect: next })}
            allowMemeBackgrounds={allowMemeBackgrounds}
            testIdPrefix="settings-bg"
            compactRows
          />
        </SectionCard>
      </div>
    </Modal>
  );
}
