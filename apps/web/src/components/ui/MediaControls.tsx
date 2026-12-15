import {
  AlertTriangle,
  AudioLines,
  Check,
  ChevronDown,
  Loader2,
  Mic,
  MicOff,
  Sparkles,
  Upload,
} from "lucide-react";
import { type ChangeEvent, memo, useRef, useState } from "react";
import {
  type BackgroundEffectConfig,
  DEFAULT_NOISE_SUPPRESSION,
  getVirtualBackgroundsByPack,
  isMemeVirtualBackground,
  type NoiseSuppressionConfig,
  type NoiseSuppressionMode,
  readImageFileAsDataUrl,
  useAudioLevel,
  VIRTUAL_BACKGROUND_PACK_META,
  type VirtualBackgroundPack,
} from "../../lib/mediaStudio";

export {
  MediaDeviceSelect,
  OutgoingMicVolumeSlider,
  OutgoingScreenVolumeSlider,
  SpeakerOutputControl,
} from "./AudioDeviceControls";

const METER_SEGMENTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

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
  const normLevel = enabled && !permissionError ? Math.min(1, audioLevel.level * 1.45) : 0;
  const activeCount = Math.round(normLevel * METER_SEGMENTS.length);
  const hasSignal = enabled && !permissionError && activeCount > 0;
  return (
    <div
      data-testid={testId}
      className={`flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-line bg-canvas/75 ${compact ? "px-3 py-2" : "px-3.5 py-2.5"}`}
    >
      <div className={`flex items-center gap-2 ${permissionError ? "min-w-0 flex-1" : "shrink-0"}`}>
        {enabled && !permissionError ? (
          <Mic
            className={`h-3.5 w-3.5 shrink-0 ${hasSignal ? "text-emerald-400" : "text-fg-muted"}`}
          />
        ) : (
          <MicOff className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
        )}
        <span
          className={`text-xs ${permissionError ? "text-amber-300 leading-snug" : enabled ? "whitespace-nowrap text-fg-secondary" : "whitespace-nowrap text-fg-muted"}`}
        >
          {permissionError ?? (enabled ? "Уровень сигнала" : "Микрофон выключен")}
        </span>
      </div>
      {!permissionError && (
        <div className="flex flex-1 items-center gap-1 h-1.5 min-w-[72px]" aria-hidden="true">
          {METER_SEGMENTS.map((idx) => {
            const lit = idx < activeCount;
            const isClip = idx >= 10;
            return (
              <span
                key={idx}
                className={`h-full flex-1 rounded-full ${lit ? (isClip ? "bg-amber-400" : "bg-emerald-400") : "bg-fg-dim/25"}`}
              />
            );
          })}
        </div>
      )}
      {enabled && !permissionError && (
        <span
          className={`shrink-0 text-[11px] ${hasSignal ? "font-medium text-emerald-400" : "text-fg-muted"}`}
        >
          {hasSignal ? "Активен" : "Тишина"}
        </span>
      )}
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
  compactRows = false,
  compactLimit = 3,
  collapsibleGallery = false,
}: {
  effect: BackgroundEffectConfig;
  onChange: (next: BackgroundEffectConfig) => void;
  allowMemeBackgrounds?: boolean;
  effectBusy?: boolean;
  effectWarning?: string | null;
  testIdPrefix?: string;
  showPresets?: boolean;
  compactRows?: boolean;
  compactLimit?: number;
  collapsibleGallery?: boolean;
}) {
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [expandedAll, setExpandedAll] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(
    () => !collapsibleGallery || effect.mode === "image",
  );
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
      className={`min-w-0 flex-1 truncate rounded-lg border px-1.5 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium whitespace-nowrap transition ${active ? "border-accent/55 bg-accent-soft text-accent font-semibold" : "border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover hover:text-fg"}`}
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
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-fg-secondary">
          <Sparkles className="h-3.5 w-3.5 text-sky-400 shrink-0" />
          Фон и размытие
        </span>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {effectBusy && (
            <span className="inline-flex items-center gap-1.5 text-xs text-sky-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Применяется...
            </span>
          )}
          {showPresets && (
            <>
              {collapsibleGallery && (
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-gallery-toggle`}
                  aria-expanded={galleryOpen}
                  onClick={() => setGalleryOpen((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition ${galleryOpen || effect.mode === "image" ? "border-accent/55 bg-accent-soft text-accent font-semibold" : "border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover hover:text-fg"}`}
                >
                  <span>Фоны ({getVirtualBackgroundsByPack(activePack).length})</span>
                  <ChevronDown
                    className={`h-3 w-3 transition-transform ${galleryOpen ? "rotate-180" : ""}`}
                  />
                </button>
              )}
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition ${effect.mode === "image" && effect.presetId === "custom" ? "border-accent/55 bg-accent-soft text-accent font-semibold" : "border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover hover:text-fg"}`}
              >
                <Upload className="h-3 w-3" />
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
      </div>
      <div className="grid grid-cols-3 gap-1.5">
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
      </div>

      {showPresets && galleryOpen && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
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
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${active ? "bg-surface-elevated text-fg font-semibold shadow-xs ring-1 ring-line-strong" : "text-fg-muted hover:text-fg"}`}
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

          {(() => {
            const packItems = getVirtualBackgroundsByPack(activePack);
            const visibleItems =
              compactRows && !expandedAll ? packItems.slice(0, compactLimit) : packItems;
            return (
              <>
                <div className="lsm-scroll grid max-h-[240px] grid-cols-2 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-3">
                  {visibleItems.map((bg) => {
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
                          className={
                            compactRows
                              ? "h-[66px] w-full object-cover"
                              : "aspect-video w-full object-cover"
                          }
                        />
                        <div className="lsm-cinema-dark absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/88 to-black/15 px-2 pb-1.5 pt-7">
                          <span
                            title={bg.label}
                            className={`block truncate font-medium tracking-tight leading-tight text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.95)] ${compactRows ? "text-[9px]" : "text-[10px]"}`}
                          >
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
                {compactRows && packItems.length > compactLimit && (
                  <button
                    type="button"
                    onClick={() => setExpandedAll((v) => !v)}
                    className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
                  >
                    {expandedAll ? "Свернуть галерею" : `Показать все фоны (${packItems.length})`}
                  </button>
                )}
              </>
            );
          })()}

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
        ) : active.mode === "enhanced" ? (
          <span className="text-[11px] font-mono text-emerald-300">
            RNNoise ({active.strength}%)
          </span>
        ) : null}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {NS_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            data-testid={`${testIdPrefix}-${m.id}`}
            onClick={() => onChange({ ...active, mode: m.id })}
            className={`min-w-0 truncate rounded-lg border px-1.5 sm:px-2 py-1.5 text-[11px] sm:text-xs font-medium transition ${active.mode === m.id ? "border-accent/60 bg-accent-soft text-fg font-semibold" : "border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover"}`}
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
