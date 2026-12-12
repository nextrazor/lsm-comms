import {
  AlertTriangle,
  AudioLines,
  Check,
  Loader2,
  Mic,
  MicOff,
  Sparkles,
  Upload,
  Volume2,
} from "lucide-react";
import { type ChangeEvent, memo, useRef, useState } from "react";
import {
  AUDIO_VOLUME_DEFAULT_PERCENT,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  type BackgroundEffectConfig,
  clampAudioVolumePercent,
  DEFAULT_NOISE_SUPPRESSION,
  getVirtualBackgroundsByPack,
  isMemeVirtualBackground,
  type NoiseSuppressionConfig,
  type NoiseSuppressionMode,
  type PreJoinMediaConfig,
  pickBrowserAudioOutput,
  playSpeakerTestTone,
  readImageFileAsDataUrl,
  useAudioLevel,
  VIRTUAL_BACKGROUND_PACK_META,
  type VirtualBackgroundPack,
} from "../../lib/mediaStudio";
import {
  clampScreenAudioVolumePercent,
  SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  SCREEN_AUDIO_VOLUME_MAX_PERCENT,
  SCREEN_AUDIO_VOLUME_MIN_PERCENT,
} from "../../lib/participantAudioVolume";
import { Select, VolumeSlider } from "./Primitives";

const METER_BAND_SLOTS = [
  "band-0",
  "band-1",
  "band-2",
  "band-3",
  "band-4",
  "band-5",
  "band-6",
  "band-7",
  "band-8",
  "band-9",
  "band-10",
  "band-11",
] as const;

export const MicLevelMeter = memo(function MicLevelMeter({
  track,
  enabled,
  permissionError = null,
  testId = "prejoin-mic-meter",
  compact = false,
}: {
  track: MediaStreamTrack | null | undefined;
  enabled: boolean;
  permissionError?: string | null;
  testId?: string;
  compact?: boolean;
}) {
  const audioLevel = useAudioLevel(track, enabled);
  return (
    <div
      data-testid={testId}
      className={`flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas/75 ${compact ? "px-3 py-2" : "px-4 py-3"}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {enabled && !permissionError ? (
          <Mic
            className={`h-4 w-4 shrink-0 ${audioLevel.isSpeaking ? "text-emerald-400" : "text-fg-muted"}`}
          />
        ) : (
          <MicOff className="h-4 w-4 shrink-0 text-fg-muted" />
        )}
        <span
          className={`text-xs truncate ${permissionError ? "text-amber-300" : enabled ? "text-fg-secondary" : "text-fg-muted"}`}
        >
          {permissionError ?? (enabled ? "Говорите — уровень отслеживается" : "Микрофон выключен")}
        </span>
      </div>
      <div className="flex items-end gap-1 h-5 shrink-0" aria-hidden="true">
        {METER_BAND_SLOTS.map((slotKey, i) => {
          const val = audioLevel.bars[i] ?? 0;
          const pct = Math.max(14, Math.min(100, Math.round(val * 100)));
          const active = enabled && !permissionError && val > 0.08;
          return (
            <span
              key={slotKey}
              style={{ height: `${active ? pct : 14}%` }}
              className={`w-1.5 rounded-full transition-all duration-75 ${active ? (val > 0.65 ? "bg-amber-400" : "bg-emerald-400") : "bg-surface-elevated"}`}
            />
          );
        })}
      </div>
    </div>
  );
});

export function BackgroundEffectPicker({
  effect,
  onChange,
  allowMemeBackgrounds = false,
  effectBusy = false,
  effectWarning = null,
  testIdPrefix = "bg",
  showPresets = true,
}: {
  effect: BackgroundEffectConfig;
  onChange: (next: BackgroundEffectConfig) => void;
  allowMemeBackgrounds?: boolean;
  effectBusy?: boolean;
  effectWarning?: string | null;
  testIdPrefix?: string;
  showPresets?: boolean;
}) {
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [bgPack, setBgPack] = useState<VirtualBackgroundPack>(() =>
    allowMemeBackgrounds && isMemeVirtualBackground(effect.presetId ?? effect.imageUrl)
      ? "meme"
      : "serious",
  );
  const [customPreview, setCustomPreview] = useState<string | null>(() =>
    effect.mode === "image" && effect.presetId === "custom" && effect.imageUrl
      ? effect.imageUrl
      : null,
  );
  const fileRef = useRef<HTMLInputElement>(null);

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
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
      setCustomPreview(dataUrl);
      onChange({
        mode: "image",
        blurRadius: effect.blurRadius,
        imageUrl: dataUrl,
        presetId: "custom",
      });
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Не удалось загрузить пользовательский фон.",
      );
    }
  };

  const modeBtn = (id: string, label: string, active: boolean, next: BackgroundEffectConfig) => (
    <button
      key={id}
      type="button"
      data-testid={`${testIdPrefix}-mode-${id}`}
      onClick={() => {
        setUploadError(null);
        onChange(next);
      }}
      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${active ? "border-accent bg-accent text-white" : "border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover"}`}
    >
      {label}
    </button>
  );
  const activePack = allowMemeBackgrounds ? bgPack : "serious";
  const warning = uploadError || effectWarning;
  const setBlur = (blurRadius: number) => ({
    mode: "blur" as const,
    blurRadius,
    imageUrl: null,
    presetId: null,
  });
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-fg-secondary">
          <Sparkles className="h-3.5 w-3.5 text-sky-400" />
          Фон и размытие
        </span>
        {effectBusy && (
          <span className="inline-flex items-center gap-1.5 text-xs text-sky-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Применяется...
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {modeBtn("none", "Без эффекта", effect.mode === "none", {
          mode: "none",
          blurRadius: effect.blurRadius,
          imageUrl: null,
          presetId: null,
        })}
        {modeBtn(
          "blur",
          "Размытие",
          effect.mode === "blur" && effect.blurRadius <= 14,
          setBlur(10),
        )}
        {modeBtn(
          "blur-strong",
          "Сильное",
          effect.mode === "blur" && effect.blurRadius > 14,
          setBlur(20),
        )}
        {showPresets && (
          <>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${effect.mode === "image" && effect.presetId === "custom" ? "border-accent bg-accent text-white" : "border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover"}`}
            >
              <Upload className="h-3.5 w-3.5" />
              Своё фото
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              data-testid={`${testIdPrefix}-upload-input`}
              onChange={handleUpload}
              className="hidden"
            />
          </>
        )}
      </div>

      {showPresets && (
        <>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            {allowMemeBackgrounds ? (
              <div
                role="tablist"
                aria-label="Пак виртуальных фонов"
                className="inline-flex rounded-lg border border-line bg-canvas/80 p-0.5"
              >
                {(["serious", "meme"] as const).map((packId) => {
                  const active = bgPack === packId;
                  return (
                    <button
                      key={packId}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`${testIdPrefix}-pack-${packId}`}
                      onClick={() => setBgPack(packId)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${active ? "bg-accent text-white shadow-sm" : "text-fg-secondary hover:text-fg"}`}
                    >
                      {VIRTUAL_BACKGROUND_PACK_META[packId].label} (
                      {getVirtualBackgroundsByPack(packId).length})
                    </button>
                  );
                })}
              </div>
            ) : (
              <span
                data-testid={`${testIdPrefix}-pack-external-only`}
                className="text-[11px] font-medium text-fg-muted"
              >
                {VIRTUAL_BACKGROUND_PACK_META.serious.label} (
                {getVirtualBackgroundsByPack("serious").length})
              </span>
            )}
            <span className="hidden text-[10.5px] text-fg-muted sm:inline">
              {VIRTUAL_BACKGROUND_PACK_META[activePack].audienceLabel}
            </span>
          </div>

          <div className="lsm-scroll grid max-h-[250px] grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3">
            {getVirtualBackgroundsByPack(activePack).map((bg) => {
              const selected =
                effect.mode === "image" &&
                (effect.presetId === bg.id || effect.imageUrl === bg.url);
              return (
                <button
                  key={bg.id}
                  type="button"
                  data-testid={`${testIdPrefix}-preset-${bg.id}`}
                  onClick={() => {
                    setUploadError(null);
                    onChange({
                      mode: "image",
                      blurRadius: effect.blurRadius,
                      imageUrl: bg.url,
                      presetId: bg.id,
                    });
                  }}
                  className={`group relative overflow-hidden rounded-lg border text-left transition ${selected ? "border-accent ring-2 ring-sky-500/40" : "border-line hover:border-line-strong"}`}
                >
                  <img
                    src={bg.thumbUrl}
                    alt={bg.label}
                    loading="lazy"
                    decoding="async"
                    className="aspect-video w-full object-cover"
                  />
                  <div className="lsm-cinema-dark absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-2 pb-1.5 pt-6">
                    <span className="block truncate text-[11px] font-medium text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]">
                      {bg.label}
                    </span>
                  </div>
                  {selected && (
                    <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-white shadow">
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {customPreview && (
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() =>
                  onChange({
                    mode: "image",
                    blurRadius: effect.blurRadius,
                    imageUrl: customPreview,
                    presetId: "custom",
                  })
                }
                className={`relative h-10 w-16 overflow-hidden rounded-md border transition ${effect.mode === "image" && effect.presetId === "custom" ? "border-accent ring-2 ring-sky-500/40" : "border-line"}`}
              >
                <img
                  src={customPreview}
                  alt="Пользовательский фон"
                  className="h-full w-full object-cover"
                />
              </button>
              <span className="text-xs text-fg-muted">Загружен свой фон</span>
            </div>
          )}
        </>
      )}
      {warning && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>{warning}</span>
        </div>
      )}
    </div>
  );
}

const NS_MODES: Array<{ id: NoiseSuppressionMode; label: string }> = [
  { id: "off", label: "Выкл" },
  { id: "standard", label: "Стандарт" },
  { id: "enhanced", label: "Усиленный" },
];

export function NoiseSuppressionControl({
  value,
  onChange,
  busy = false,
  warning = null,
  testIdPrefix = "prejoin-ns",
}: {
  value: NoiseSuppressionConfig | undefined;
  onChange: (next: NoiseSuppressionConfig) => void;
  busy?: boolean;
  warning?: string | null;
  testIdPrefix?: string;
}) {
  const active = value ?? DEFAULT_NOISE_SUPPRESSION;
  return (
    <div data-testid={`${testIdPrefix}-section`} className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-medium text-fg-muted">
          <AudioLines className="h-3.5 w-3.5" />
          Шумоподавление
        </span>
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
        ) : (
          <span className="text-[11px] text-fg-muted">
            {active.mode === "off"
              ? "Выкл"
              : active.mode === "standard"
                ? "Стандарт"
                : `RNNoise (${active.strength}%)`}
          </span>
        )}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {NS_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            data-testid={`${testIdPrefix}-${m.id}`}
            onClick={() => onChange({ ...active, mode: m.id })}
            className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition ${active.mode === m.id ? "border-line-strong bg-tint-strong text-fg" : "border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover"}`}
          >
            {m.label}
          </button>
        ))}
      </div>
      {active.mode === "enhanced" && (
        <div className="space-y-1 pt-0.5">
          <div className="flex items-center justify-between text-[11px] text-fg-muted">
            <span>Интенсивность</span>
            <span className="font-mono text-emerald-300">{active.strength}%</span>
          </div>
          <input
            type="range"
            data-testid={`${testIdPrefix}-strength`}
            aria-label="Интенсивность шумоподавления"
            min={0}
            max={100}
            step={5}
            value={active.strength}
            onChange={(e) => onChange({ ...active, strength: Number(e.target.value) })}
            className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-surface-elevated accent-emerald-400"
          />
        </div>
      )}
      {warning && <p className="text-[11px] text-amber-300">{warning}</p>}
    </div>
  );
}

export function SpeakerOutputControl({
  audioOutputDeviceId,
  audioOutputs,
  supportsSelectAudioOutput,
  onChangeDevice,
  onRefreshDevices,
  selectId = "speaker-select",
  selectTestId = "speaker-select",
  testButtonTestId = "test-speaker-btn",
}: {
  audioOutputDeviceId: string;
  audioOutputs: MediaDeviceInfo[];
  supportsSelectAudioOutput: boolean;
  onChangeDevice: (deviceId: string) => void;
  onRefreshDevices?: () => Promise<void> | void;
  selectId?: string;
  selectTestId?: string;
  testButtonTestId?: string;
}) {
  const [testing, setTesting] = useState(false);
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
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={selectId}
        className="flex items-center gap-1.5 text-xs font-medium text-fg-muted"
      >
        <Volume2 className="h-3.5 w-3.5" />
        Динамики
      </label>
      {audioOutputs.length > 0 ? (
        <Select
          id={selectId}
          data-testid={selectTestId}
          value={audioOutputDeviceId}
          onChange={(e) => onChangeDevice(e.target.value)}
        >
          <option value="">Системный выход по умолчанию</option>
          {audioOutputs.map((dev, i) => (
            <option key={dev.deviceId || `spk-${i}`} value={dev.deviceId}>
              {dev.label || `Динамики ${i + 1}`}
            </option>
          ))}
        </Select>
      ) : !supportsSelectAudioOutput ? (
        <p className="rounded-lg border border-line bg-surface/80 px-3 py-2 text-xs text-fg-muted">
          Динамики: системный выход по умолчанию
        </p>
      ) : null}
      {supportsSelectAudioOutput && (
        <button
          type="button"
          onClick={() => void handlePick()}
          className="w-full rounded-lg border border-line bg-surface-elevated px-3 py-2 text-left text-xs text-fg-secondary hover:bg-surface-hover transition"
        >
          {customLabel ? `Выход (браузер): ${customLabel}` : "Выбрать устройство вывода..."}
        </button>
      )}
      <button
        type="button"
        data-testid={testButtonTestId}
        onClick={() => void handleTest()}
        disabled={testing}
        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-elevated px-3 py-1.5 text-xs font-medium text-fg-secondary hover:bg-surface-hover disabled:opacity-60 transition"
      >
        <Volume2 className="h-3.5 w-3.5 text-fg-muted" />
        {testing ? "Воспроизведение..." : "Проверить звук"}
      </button>
      {error && <p className="text-[11px] text-amber-300">{error}</p>}
    </div>
  );
}

export function OutgoingMicVolumeSlider({
  config,
  onChange,
  testIdPrefix = "mic-self-volume",
}: {
  config: PreJoinMediaConfig;
  onChange: (next: PreJoinMediaConfig) => void;
  testIdPrefix?: string;
}) {
  return (
    <VolumeSlider
      value={clampAudioVolumePercent(config.micVolumePercent, AUDIO_VOLUME_DEFAULT_PERCENT)}
      min={AUDIO_VOLUME_MIN_PERCENT}
      max={AUDIO_VOLUME_MAX_PERCENT}
      defaultValue={AUDIO_VOLUME_DEFAULT_PERCENT}
      label="Громкость микрофона (для всех)"
      icon={<Volume2 className="h-3.5 w-3.5 text-sky-400" />}
      ariaLabel="Громкость микрофона для всех"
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
