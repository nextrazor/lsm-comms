import { Volume2 } from "lucide-react";
import { useState } from "react";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  clampAudioVolumePercent,
  type PreJoinMediaConfig,
  pickBrowserAudioOutput,
  playSpeakerTestTone,
} from "../../lib/mediaStudio";
import {
  clampScreenAudioVolumePercent,
  SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  SCREEN_AUDIO_VOLUME_MAX_PERCENT,
  SCREEN_AUDIO_VOLUME_MIN_PERCENT,
} from "../../lib/participantAudioVolume";
import { Select, VolumeSlider } from "./Primitives";

export function SpeakerOutputControl({
  audioOutputDeviceId,
  audioOutputs,
  supportsSelectAudioOutput,
  needsAudioPermission = false,
  permissionError = null,
  onChangeDevice,
  onRefreshDevices,
  onRequestAudioPermission,
  selectId = "speaker-select",
  selectTestId = "speaker-select",
  testButtonTestId = "test-speaker-btn",
}: {
  audioOutputDeviceId: string;
  audioOutputs: MediaDeviceInfo[];
  supportsSelectAudioOutput: boolean;
  needsAudioPermission?: boolean;
  permissionError?: string | null;
  onChangeDevice: (deviceId: string) => void;
  onRefreshDevices?: () => Promise<void> | void;
  onRequestAudioPermission?: () => Promise<boolean>;
  selectId?: string;
  selectTestId?: string;
  testButtonTestId?: string;
}) {
  const [testing, setTesting] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customLabel, setCustomLabel] = useState<string | null>(null);
  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    setError(null);
    try {
      await playSpeakerTestTone(audioOutputDeviceId || undefined);
    } catch {
      setError("Не удалось воспроизвести тестовый звук.");
    } finally {
      setTesting(false);
    }
  };
  const handlePick = async () => {
    const picked = await pickBrowserAudioOutput();
    if (!picked) return;
    setCustomLabel(picked.label);
    onChangeDevice(picked.deviceId);
    await onRefreshDevices?.();
  };
  const handleUnlock = async () => {
    if (!onRequestAudioPermission || unlocking) return;
    setUnlocking(true);
    try {
      await onRequestAudioPermission();
    } finally {
      setUnlocking(false);
    }
  };
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={selectId}
        className="flex items-center gap-1.5 text-xs font-medium text-fg-muted"
      >
        <Volume2 className="h-3.5 w-3.5" />
        Динамики
      </label>
      <div className="flex items-center gap-2">
        {audioOutputs.length > 0 ? (
          <Select
            id={selectId}
            data-testid={selectTestId}
            value={audioOutputDeviceId}
            onChange={(e) => onChangeDevice(e.target.value)}
            className="flex-1 min-w-0"
          >
            <option value="">По умолчанию</option>
            {audioOutputs.map((dev, i) => (
              <option key={dev.deviceId || `spk-${i}`} value={dev.deviceId}>
                {dev.label || `Динамики ${i + 1}`}
              </option>
            ))}
          </Select>
        ) : supportsSelectAudioOutput ? (
          <button
            type="button"
            onClick={() => void handlePick()}
            className="flex-1 min-w-0 truncate rounded-lg border border-line bg-surface-elevated px-3 py-2 text-left text-xs text-fg-secondary hover:bg-surface-hover transition"
          >
            {customLabel ? `Выход (браузер): ${customLabel}` : "Выбрать устройство вывода..."}
          </button>
        ) : needsAudioPermission && onRequestAudioPermission ? (
          <button
            type="button"
            disabled={unlocking}
            onClick={() => void handleUnlock()}
            className="flex-1 min-w-0 truncate rounded-lg border border-line-strong bg-surface-elevated px-3 py-2 text-left text-xs text-fg-secondary hover:bg-surface-hover disabled:opacity-60 transition"
          >
            {unlocking ? "Запрос доступа…" : "Показать динамики и Bluetooth-наушники…"}
          </button>
        ) : (
          <p className="flex-1 min-w-0 truncate rounded-lg border border-line bg-surface/80 px-3 py-2 text-xs text-fg-muted">
            Системный выход по умолчанию
          </p>
        )}
        <button
          type="button"
          data-testid={testButtonTestId}
          onClick={() => void handleTest()}
          disabled={testing}
          title="Проверить звук динамиков"
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line-strong bg-surface-elevated px-2.5 text-xs font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg disabled:opacity-60 transition"
        >
          <Volume2 className="h-3.5 w-3.5 text-accent" />
          <span>{testing ? "Звук..." : "Тест"}</span>
        </button>
      </div>
      {supportsSelectAudioOutput && audioOutputs.length > 0 && (
        <button
          type="button"
          onClick={() => void handlePick()}
          className="w-full rounded-lg border border-line bg-surface-elevated px-3 py-1.5 text-left text-xs text-fg-secondary hover:bg-surface-hover transition"
        >
          {customLabel ? `Выход (браузер): ${customLabel}` : "Выбрать устройство вывода..."}
        </button>
      )}
      {permissionError && <p className="text-[11px] text-amber-300">{permissionError}</p>}
      {error && <p className="text-[11px] text-amber-300">{error}</p>}
    </div>
  );
}

export function OutgoingMicVolumeSlider({
  config,
  onChange,
  testIdPrefix = "mic-self-volume",
  compact = false,
}: {
  config: PreJoinMediaConfig;
  onChange: (next: PreJoinMediaConfig) => void;
  testIdPrefix?: string;
  compact?: boolean;
}) {
  return (
    <VolumeSlider
      value={clampAudioVolumePercent(config.micVolumePercent, AUDIO_VOLUME_DEFAULT_PERCENT)}
      min={AUDIO_VOLUME_MIN_PERCENT}
      max={AUDIO_VOLUME_MAX_PERCENT}
      defaultValue={AUDIO_VOLUME_DEFAULT_PERCENT}
      compact={compact}
      label="Громкость микрофона"
      icon={<Volume2 className="h-3.5 w-3.5 text-sky-400" />}
      ariaLabel="Громкость микрофона"
      sliderTestId={`${testIdPrefix}-slider`}
      valueTestId={`${testIdPrefix}-value`}
      onChange={(next) =>
        onChange({
          ...config,
          micVolumePercent: clampAudioVolumePercent(next, AUDIO_VOLUME_DEFAULT_PERCENT),
        })
      }
    />
  );
}

export function OutgoingScreenVolumeSlider({
  config,
  onChange,
}: {
  config: PreJoinMediaConfig;
  onChange: (next: PreJoinMediaConfig) => void;
}) {
  return (
    <VolumeSlider
      value={clampScreenAudioVolumePercent(
        config.screenShareAudioVolumePercent,
        SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
      )}
      min={SCREEN_AUDIO_VOLUME_MIN_PERCENT}
      max={SCREEN_AUDIO_VOLUME_MAX_PERCENT}
      defaultValue={SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT}
      label="Громкость звука стрима"
      icon={<Volume2 className="h-3.5 w-3.5 text-sky-400" />}
      ariaLabel="Громкость звука моего стрима для всех"
      hint="Отдельно от микрофона (для всех)"
      sliderTestId="screen-audio-self-volume-slider"
      valueTestId="screen-audio-self-volume-value"
      onChange={(next) =>
        onChange({
          ...config,
          screenShareAudioVolumePercent: clampScreenAudioVolumePercent(
            next,
            SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
          ),
        })
      }
    />
  );
}
