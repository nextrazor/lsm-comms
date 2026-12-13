import { Check, Mic, SlidersHorizontal, Video } from "lucide-react";
import { useState } from "react";
import {
  loadSavedMediaConfig,
  type PreJoinMediaConfig,
  saveMediaConfig,
  useMediaDevicesList,
} from "../lib/mediaStudio";
import {
  BackgroundEffectPicker,
  NoiseSuppressionControl,
  OutgoingMicVolumeSlider,
  SpeakerOutputControl,
} from "./ui/MediaControls";
import { Button, Field, Modal, SectionCard, Select } from "./ui/Primitives";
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
    supportsSelectAudioOutput,
    refresh: refreshDevices,
  } = useMediaDevicesList();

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
      className="max-h-[min(92vh,840px)]"
      testId="audio-video-settings-modal"
      ariaLabel="Настройки аудио и видео"
      title="Настройки"
      subtitle="Устройства, звук и виртуальный фон по умолчанию для всех звонков"
      icon={<SlidersHorizontal className="h-4 w-4" />}
      bodyClassName="!p-0 flex flex-1 min-h-0 flex-col overflow-hidden"
      footer={
        <div className="flex items-center justify-between gap-2">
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
      <div className="lsm-scroll flex-1 min-h-0 overflow-y-auto px-5 pt-3 pb-4 space-y-3">
        <SectionCard className="space-y-3 p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
            Устройства по умолчанию
          </div>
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
              <Select
                id="settings-camera-select"
                data-testid="settings-camera-select"
                value={config.videoInputDeviceId}
                onChange={(e) => updateConfig({ ...config, videoInputDeviceId: e.target.value })}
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
              htmlFor="settings-mic-select"
            >
              <Select
                id="settings-mic-select"
                data-testid="settings-mic-select"
                value={config.audioInputDeviceId}
                onChange={(e) => updateConfig({ ...config, audioInputDeviceId: e.target.value })}
              >
                <option value="">По умолчанию</option>
                {audioInputs.map((d, i) => (
                  <option key={d.deviceId || `mic-${i}`} value={d.deviceId}>
                    {d.label || `Микрофон ${i + 1}`}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <SpeakerOutputControl
            audioOutputDeviceId={config.audioOutputDeviceId}
            audioOutputs={audioOutputs}
            supportsSelectAudioOutput={supportsSelectAudioOutput}
            onChangeDevice={(id) => updateConfig({ ...config, audioOutputDeviceId: id })}
            onRefreshDevices={refreshDevices}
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
