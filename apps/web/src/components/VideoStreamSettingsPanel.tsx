import {
  Activity,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileText,
  Gauge,
  Loader2,
  Monitor,
  SlidersHorizontal,
  Sparkles,
  Video,
  Wifi,
  Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  buildVideoStreamConfigFromPreset,
  detectSupportedBrowserVideoCodecs,
  EXTRA_VIDEO_STREAM_PRESETS,
  formatVideoBitrateMbps,
  inferContentHintForProfile,
  type LiveVideoStreamStats,
  matchVideoStreamPresetId,
  PRIMARY_VIDEO_STREAM_PRESETS,
  resolveVideoStreamProfile,
  VIDEO_CODEC_OPTIONS,
  VIDEO_COMPRESSION_OPTIONS,
  VIDEO_FRAMERATES,
  VIDEO_RESOLUTIONS,
  type VideoFrameRateOption,
  type VideoResolutionId,
  type VideoStreamConfig,
  type VideoStreamPresetDefinition,
  type VideoStreamTarget,
} from "../lib/videoStreaming";

export interface VideoStreamSettingsPanelProps {
  target: VideoStreamTarget;
  config: VideoStreamConfig;
  onChange: (next: VideoStreamConfig) => void;
  variant?: "compact" | "full";
  busy?: boolean;
  warning?: string | null;
  liveStats?: LiveVideoStreamStats | null;
  isStreaming?: boolean;
  testIdPrefix?: string;
}

const PRIMARY_PRESET_IDS = new Set(PRIMARY_VIDEO_STREAM_PRESETS.map((p) => p.id));
const isAdvancedProfileActive = (config: VideoStreamConfig) =>
  !PRIMARY_PRESET_IDS.has(config.presetId as VideoStreamPresetDefinition["id"]) ||
  config.codec !== "auto";

const PRESET_HINTS: Record<string, { sub?: string; tone?: string; desc: () => string }> = {
  active: {
    sub: "плавное видео",
    tone: "text-emerald-300",
    desc: () =>
      "720p 60 fps с низкой компрессией (до 6 Мбит/с): плавное видео и анимации без мыла.",
  },
  universal: {
    sub: "баланс HD",
    tone: "text-fg-secondary",
    desc: () => "1080p 30 fps: оптимальный баланс чёткости и плавности для ежедневных встреч.",
  },
  clean_text: {
    sub: "код и текст",
    tone: "text-amber-300",
    desc: () => "4K 12 fps (VP9): максимальная резкость мелкого текста, кода, таблиц и схем.",
  },
  cinema_fhd: {
    desc: () => "1080p 60 fps с низкой компрессией: плавное видео и интерфейсы в Full HD.",
  },
  retina_qhd: { desc: () => "1440p 2K 30 fps (VP9): чётче Full HD и плавнее 4K 12 fps." },
  slides_4k: { desc: () => "4K 5 fps: пиксельная чёткость слайдов при экономном расходе канала." },
  data_saver: { desc: () => "540p 15 fps: стабильный поток на медленном интернете или VPN." },
};
const FPS_TAGS: Record<number, string> = {
  12: " (текст)",
  30: " (стандарт)",
  60: " (плавно)",
  5: " (слайды)",
};

export function VideoStreamSettingsPanel({
  target,
  config,
  onChange,
  variant = "full",
  busy = false,
  warning = null,
  liveStats = null,
  isStreaming = false,
  testIdPrefix = "video-stream",
}: VideoStreamSettingsPanelProps) {
  const hasAdvanced = isAdvancedProfileActive(config);
  const [advancedOpen, setAdvancedOpen] = useState(hasAdvanced);
  const [prevTarget, setPrevTarget] = useState(target);
  if (prevTarget !== target) {
    setPrevTarget(target);
    setAdvancedOpen(hasAdvanced);
  }

  const profile = useMemo(() => resolveVideoStreamProfile(config, target), [config, target]);
  const supportedCodecs = useMemo(() => detectSupportedBrowserVideoCodecs(), []);
  const updateStreamField = (
    resolution: VideoResolutionId,
    frameRate: VideoFrameRateOption,
    compression = config.compression,
  ) => {
    const matched = matchVideoStreamPresetId(resolution, frameRate, compression);
    if (matched !== "custom")
      return onChange(buildVideoStreamConfigFromPreset(matched, config.codec));
    onChange({
      ...config,
      presetId: "custom",
      resolution,
      frameRate,
      compression,
      ...inferContentHintForProfile(resolution, frameRate),
    });
  };
  const isCompact = variant === "compact";
  const primaryPresets = useMemo(
    () =>
      target === "camera"
        ? PRIMARY_VIDEO_STREAM_PRESETS.map((p) =>
            p.id === "clean_text"
              ? (EXTRA_VIDEO_STREAM_PRESETS.find((e) => e.id === "cinema_fhd") ?? p)
              : p,
          )
        : PRIMARY_VIDEO_STREAM_PRESETS,
    [target],
  );
  const desc =
    PRESET_HINTS[profile.presetId]?.desc() ??
    `Свой режим: ${profile.width}×${profile.height} · ${profile.frameRate} fps · ${profile.codec.toUpperCase()}.`;

  return (
    <div
      data-testid={`${testIdPrefix}-panel`}
      className={
        isCompact ? "space-y-1.5" : "space-y-2.5 rounded-xl border border-line bg-canvas/75 p-3.5"
      }
    >
      {!isCompact && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-fg-secondary min-w-0">
            {target === "screen" ? (
              <Monitor className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            ) : (
              <Video className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            )}
            <span className="truncate">
              {target === "screen" ? "Стриминг экрана" : "Стриминг камеры"}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {busy ? (
              <span className="inline-flex items-center gap-1 text-[10px] text-sky-300">
                <Loader2 className="h-3 w-3 animate-spin" />
                Применяем…
              </span>
            ) : (
              <span
                data-testid={`${testIdPrefix}-bitrate-badge`}
                className="rounded-md bg-tint px-1.5 py-0.5 font-mono text-[10px] text-fg-secondary"
                title="Целевой потолок битрейта и кодек"
              >
                до {formatVideoBitrateMbps(profile.maxBitrateBps)} · {profile.codec.toUpperCase()}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-3 gap-1.5">
        {primaryPresets.map((preset) => {
          const selected = config.presetId === preset.id;
          const Icon =
            preset.id === "active"
              ? Zap
              : preset.id === "clean_text"
                ? FileText
                : preset.id === "cinema_fhd"
                  ? Video
                  : Sparkles;
          const meta = PRESET_HINTS[preset.id];
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`${testIdPrefix}-preset-${preset.id}`}
              aria-pressed={selected}
              title={preset.description}
              onClick={() => onChange(buildVideoStreamConfigFromPreset(preset.id, config.codec))}
              className={`flex flex-col items-start rounded-lg border ${isCompact ? "px-2 py-1.5" : "px-2.5 py-2"} text-left transition cursor-pointer min-w-0 ${selected ? "border-accent/65 bg-accent-soft text-fg" : "border-line bg-tint text-fg-secondary hover:bg-surface-hover hover:text-fg"}`}
            >
              <div className="flex items-center gap-1 w-full min-w-0">
                {!isCompact && (
                  <Icon
                    className={`h-3 w-3 shrink-0 ${selected ? "text-accent" : "text-fg-muted"}`}
                  />
                )}
                <span className="truncate text-[11px] font-semibold leading-tight">
                  {preset.id === "cinema_fhd"
                    ? "Максимум"
                    : preset.id === "active"
                      ? "Плавный"
                      : isCompact && preset.id === "universal"
                        ? "Баланс"
                        : preset.label}
                </span>
              </div>
              <span
                className={`mt-1 max-w-full truncate whitespace-nowrap font-mono ${isCompact ? "text-[9.5px] sm:text-[10px]" : "text-[9.5px]"} leading-none ${selected ? "text-fg font-semibold" : "text-fg-secondary"}`}
              >
                {preset.badge}
              </span>
              {!isCompact && meta?.sub && (
                <span className={`mt-0.5 text-[9.5px] leading-tight truncate w-full ${meta.tone}`}>
                  {meta.sub}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {!isCompact && <p className="text-[10px] leading-snug text-fg-muted">{desc}</p>}

      <button
        type="button"
        data-testid={`${testIdPrefix}-advanced-toggle`}
        aria-expanded={advancedOpen}
        onClick={() => setAdvancedOpen((p) => !p)}
        className={`flex w-full items-center justify-between gap-2 transition cursor-pointer ${isCompact ? "pt-1 text-[11px] font-medium text-fg-muted hover:text-fg" : `rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${hasAdvanced && !advancedOpen ? "border-sky-400/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/15" : "border-line bg-tint text-fg-secondary hover:bg-surface-hover hover:text-fg"}`}`}
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          <SlidersHorizontal className="h-3 w-3 shrink-0 text-fg-muted" />
          <span className="truncate">
            {hasAdvanced && !advancedOpen ? `Настройки: ${profile.label}` : "Расширенные настройки"}
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5 shrink-0 text-[10px] text-fg-muted">
          {isCompact ? (
            busy ? (
              <Loader2 className="h-3 w-3 animate-spin text-sky-300" />
            ) : (
              <span
                data-testid={`${testIdPrefix}-bitrate-badge`}
                className="font-mono text-[10px] text-fg-secondary"
              >
                до {formatVideoBitrateMbps(profile.maxBitrateBps)} · {profile.codec.toUpperCase()}
              </span>
            )
          ) : (
            !advancedOpen && !hasAdvanced && <span>доп. пресеты, FPS</span>
          )}
          {advancedOpen ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </span>
      </button>

      {advancedOpen && (
        <div
          data-testid={`${testIdPrefix}-advanced-section`}
          className="space-y-2.5 border-t border-line pt-2.5"
        >
          <div className="space-y-1">
            <div className="text-[10px] font-medium uppercase tracking-wider text-fg-muted">
              Дополнительные пресеты
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {EXTRA_VIDEO_STREAM_PRESETS.map((preset) => {
                const selected = config.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`${testIdPrefix}-preset-${preset.id}`}
                    aria-pressed={selected}
                    title={preset.description}
                    onClick={() =>
                      onChange(buildVideoStreamConfigFromPreset(preset.id, config.codec))
                    }
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition cursor-pointer ${selected ? "border-sky-400/70 bg-sky-500/20 text-sky-200" : "border-line bg-tint text-fg-muted hover:bg-surface-hover hover:text-fg"}`}
                  >
                    <span>{preset.shortLabel}</span>
                    <span className="font-mono text-[9px] opacity-75">{preset.badge}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <label
                htmlFor={`${testIdPrefix}-resolution`}
                className="block text-[10px] font-medium uppercase tracking-wider text-fg-muted"
              >
                Разрешение
              </label>
              <select
                id={`${testIdPrefix}-resolution`}
                data-testid={`${testIdPrefix}-resolution`}
                value={config.resolution}
                onChange={(e) =>
                  updateStreamField(e.target.value as VideoResolutionId, config.frameRate)
                }
                className="w-full rounded-lg border border-line-strong bg-surface-elevated px-2.5 py-1.5 text-xs text-fg focus:border-accent focus:outline-none"
              >
                {VIDEO_RESOLUTIONS.map((res) => (
                  <option key={res.id} value={res.id}>
                    {res.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0 space-y-1">
              <label
                htmlFor={`${testIdPrefix}-fps`}
                className="block text-[10px] font-medium uppercase tracking-wider text-fg-muted"
              >
                Частота кадров
              </label>
              <select
                id={`${testIdPrefix}-fps`}
                data-testid={`${testIdPrefix}-fps`}
                value={config.frameRate}
                onChange={(e) =>
                  updateStreamField(
                    config.resolution,
                    Number(e.target.value) as VideoFrameRateOption,
                  )
                }
                className="w-full rounded-lg border border-line-strong bg-surface-elevated px-2.5 py-1.5 text-xs text-fg focus:border-accent focus:outline-none"
              >
                {VIDEO_FRAMERATES.map((fps) => (
                  <option key={fps} value={fps}>
                    {fps} fps{FPS_TAGS[fps] ?? ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-fg-muted">
              <span>Степень компрессии</span>
              <span className="normal-case font-normal text-fg-secondary">
                {config.compression === "low"
                  ? "Макс. качество"
                  : config.compression === "balanced"
                    ? "Баланс"
                    : "Экономия канала"}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {VIDEO_COMPRESSION_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`${testIdPrefix}-compression-${opt.id}`}
                  title={opt.description}
                  onClick={() => updateStreamField(config.resolution, config.frameRate, opt.id)}
                  className={`rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer ${config.compression === opt.id ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/50" : "bg-tint text-fg-secondary hover:bg-surface-hover"}`}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-fg-muted">
              <span>Видеокодек</span>
              <span className="normal-case font-mono text-[10px] text-sky-300">
                {config.codec === "auto"
                  ? `Авто → ${profile.codec.toUpperCase()}`
                  : config.codec.toUpperCase()}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {VIDEO_CODEC_OPTIONS.map((opt) => {
                const available = opt.id === "auto" || supportedCodecs.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!available}
                    data-testid={`${testIdPrefix}-codec-${opt.id}`}
                    title={available ? opt.description : `${opt.label} не поддерживается браузером`}
                    onClick={() => onChange({ ...config, codec: opt.id })}
                    className={`rounded-md px-1.5 py-1 text-[10px] font-medium transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${config.codec === opt.id ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50" : "bg-tint text-fg-secondary hover:bg-surface-hover"}`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {isStreaming && liveStats && liveStats.width > 0 && (advancedOpen || target === "screen") && (
        <div
          data-testid={`${testIdPrefix}-live-stats`}
          className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-[10px]"
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-emerald-200">
            <Activity className="h-3 w-3 text-emerald-400" />
            <span className="font-sans text-[10px] text-emerald-300/80">Факт:</span>
            {liveStats.width}×{liveStats.height} · {liveStats.fps} fps
            {liveStats.bitrateKbps > 0
              ? ` · ${formatVideoBitrateMbps(liveStats.bitrateKbps * 1000)}`
              : ""}{" "}
            · {liveStats.codec}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-medium ${liveStats.limitation === "none" ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-200"}`}
            title={
              liveStats.avgQp !== null
                ? `Средний QP: ${liveStats.avgQp}${liveStats.encodeMs !== null ? ` · кодирование ${liveStats.encodeMs} мс/кадр` : ""}`
                : undefined
            }
          >
            {liveStats.limitation === "none" ? (
              <>
                <Gauge className="h-2.5 w-2.5" />
                Стабильно
              </>
            ) : liveStats.limitation === "bandwidth" ? (
              <>
                <Wifi className="h-2.5 w-2.5" />
                Адаптация: сеть
              </>
            ) : (
              <>
                <Cpu className="h-2.5 w-2.5" />
                CPU
              </>
            )}
          </span>
        </div>
      )}
      {warning && <p className="text-[11px] text-amber-300">{warning}</p>}
    </div>
  );
}
