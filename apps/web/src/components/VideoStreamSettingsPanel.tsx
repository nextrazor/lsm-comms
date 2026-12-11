import { useEffect, useMemo, useState } from "react";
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
import {
  buildVideoStreamConfigFromPreset,
  detectSupportedBrowserVideoCodecs,
  EXTRA_VIDEO_STREAM_PRESETS,
  formatVideoBitrateMbps,
  inferContentHintForProfile,
  matchVideoStreamPresetId,
  PRIMARY_VIDEO_STREAM_PRESETS,
  resolveVideoStreamProfile,
  VIDEO_CODEC_OPTIONS,
  VIDEO_COMPRESSION_OPTIONS,
  VIDEO_FRAMERATES,
  VIDEO_RESOLUTIONS,
  type LiveVideoStreamStats,
  type VideoCodecPreference,
  type VideoCompressionLevel,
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

function isAdvancedProfileActive(config: VideoStreamConfig): boolean {
  return !PRIMARY_PRESET_IDS.has(config.presetId as VideoStreamPresetDefinition["id"]) || config.codec !== "auto";
}

function PresetIcon({ id, className }: { id: VideoStreamPresetDefinition["id"]; className?: string }) {
  if (id === "active") return <Zap className={className} />;
  if (id === "clean_text") return <FileText className={className} />;
  return <Sparkles className={className} />;
}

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
  const hasAdvancedSelection = isAdvancedProfileActive(config);
  const [advancedOpen, setAdvancedOpen] = useState(hasAdvancedSelection);

  // Reset collapsed state cleanly when switching target (screen <-> camera) unless that target uses an advanced profile
  useEffect(() => {
    setAdvancedOpen(isAdvancedProfileActive(config));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const profile = useMemo(() => resolveVideoStreamProfile(config, target), [config, target]);
  const supportedCodecs = useMemo(() => detectSupportedBrowserVideoCodecs(), []);

  const handleSelectPreset = (preset: VideoStreamPresetDefinition) => {
    onChange(buildVideoStreamConfigFromPreset(preset.id, config.codec));
  };

  const handleResolutionChange = (resolution: VideoResolutionId) => {
    const matched = matchVideoStreamPresetId(resolution, config.frameRate, config.compression);
    if (matched !== "custom") {
      onChange(buildVideoStreamConfigFromPreset(matched, config.codec));
      return;
    }
    const inferred = inferContentHintForProfile(resolution, config.frameRate);
    onChange({
      ...config,
      presetId: "custom",
      resolution,
      contentHint: inferred.contentHint,
      degradationPreference: inferred.degradationPreference,
    });
  };

  const handleFrameRateChange = (frameRate: VideoFrameRateOption) => {
    const matched = matchVideoStreamPresetId(config.resolution, frameRate, config.compression);
    if (matched !== "custom") {
      onChange(buildVideoStreamConfigFromPreset(matched, config.codec));
      return;
    }
    const inferred = inferContentHintForProfile(config.resolution, frameRate);
    onChange({
      ...config,
      presetId: "custom",
      frameRate,
      contentHint: inferred.contentHint,
      degradationPreference: inferred.degradationPreference,
    });
  };

  const handleCompressionChange = (compression: VideoCompressionLevel) => {
    const matched = matchVideoStreamPresetId(config.resolution, config.frameRate, compression);
    if (matched !== "custom") {
      onChange(buildVideoStreamConfigFromPreset(matched, config.codec));
      return;
    }
    onChange({
      ...config,
      presetId: "custom",
      compression,
    });
  };

  const handleCodecChange = (codec: VideoCodecPreference) => {
    onChange({
      ...config,
      codec,
    });
  };

  const isCompact = variant === "compact";

  return (
    <div
      data-testid={`${testIdPrefix}-panel`}
      className={`space-y-2.5 rounded-xl border border-white/[0.08] ${
        isCompact ? "bg-[#1C1D20] p-3" : "bg-[#0e1621]/75 p-3.5"
      }`}
    >
      {/* Header + estimated bandwidth */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200 min-w-0">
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
              className="rounded-md bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
              title="Целевой потолок битрейта и кодек"
            >
              до {formatVideoBitrateMbps(profile.maxBitrateBps)} · {profile.codec.toUpperCase()}
            </span>
          )}
        </div>
      </div>

      {/* Primary 3 Standard Presets: Активный, Универсальный, Чистый текст */}
      <div className="grid grid-cols-3 gap-1.5">
        {PRIMARY_VIDEO_STREAM_PRESETS.map((preset) => {
          const selected = config.presetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`${testIdPrefix}-preset-${preset.id}`}
              aria-pressed={selected}
              title={preset.description}
              onClick={() => handleSelectPreset(preset)}
              className={`flex flex-col items-start rounded-lg border px-2 py-2 text-left transition cursor-pointer min-w-0 ${
                selected
                  ? "border-sky-400/70 bg-sky-500/20 text-white ring-1 ring-sky-400/40"
                  : "border-white/[0.08] bg-white/[0.04] text-slate-300 hover:bg-white/[0.09] hover:text-white"
              }`}
            >
              <div className="flex items-center gap-1 w-full min-w-0">
                {!isCompact && (
                  <PresetIcon
                    id={preset.id}
                    className={`h-3 w-3 shrink-0 ${selected ? "text-sky-300" : "text-slate-400"}`}
                  />
                )}
                <span className="truncate text-[11px] font-semibold leading-tight">
                  {preset.label}
                </span>
              </div>
              <span
                className={`mt-1 whitespace-nowrap font-mono text-[10px] leading-none ${
                  selected ? "text-sky-200" : "text-slate-400"
                }`}
              >
                {preset.badge}
              </span>
              {preset.id === "active" && (
                <span className="mt-0.5 text-[9px] text-emerald-300/90 leading-tight truncate w-full">
                  низкая компр.
                </span>
              )}
              {preset.id === "universal" && (
                <span className="mt-0.5 text-[9px] text-slate-400 leading-tight truncate w-full">
                  баланс HD
                </span>
              )}
              {preset.id === "clean_text" && (
                <span className="mt-0.5 text-[9px] text-amber-300/90 leading-tight truncate w-full">
                  код и текст
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active profile short description */}
      <p className="text-[10px] leading-snug text-slate-400">
        {profile.presetId === "active"
          ? "720p 60 fps с низкой компрессией (до 6 Мбит/с): плавное видео и анимации без мыла."
          : profile.presetId === "universal"
            ? "1080p 30 fps: оптимальный баланс чёткости и плавности для ежедневных встреч."
            : profile.presetId === "clean_text"
              ? "4K 12 fps (VP9): максимальная резкость мелкого текста, кода, таблиц и схем."
              : profile.presetId === "cinema_fhd"
                ? "1080p 60 fps с низкой компрессией: плавное видео и интерфейсы в Full HD."
                : profile.presetId === "retina_qhd"
                  ? "1440p 2K 30 fps (VP9): чётче Full HD и плавнее 4K 12 fps."
                  : profile.presetId === "slides_4k"
                    ? "4K 5 fps: пиксельная чёткость слайдов при экономном расходе канала."
                    : profile.presetId === "data_saver"
                      ? "540p 15 fps: стабильный поток на медленном интернете или VPN."
                      : `Свой режим: ${profile.width}×${profile.height} · ${profile.frameRate} fps · ${profile.codec.toUpperCase()}.`}
      </p>

      {/* Progressive disclosure toggle for extra presets & manual resolution/FPS/compression/codec */}
      <button
        type="button"
        data-testid={`${testIdPrefix}-advanced-toggle`}
        aria-expanded={advancedOpen}
        onClick={() => setAdvancedOpen((prev) => !prev)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition cursor-pointer ${
          hasAdvancedSelection && !advancedOpen
            ? "border-sky-400/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/15"
            : "border-white/[0.06] bg-white/[0.03] text-slate-300 hover:bg-white/[0.07] hover:text-white"
        }`}
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          <SlidersHorizontal className="h-3 w-3 shrink-0 text-slate-400" />
          <span className="truncate">
            {hasAdvancedSelection && !advancedOpen
              ? `Настройки: ${profile.label}`
              : "Расширенные настройки"}
          </span>
        </span>
        <span className="inline-flex items-center gap-1 shrink-0 text-[10px] text-slate-400">
          {!advancedOpen && !hasAdvancedSelection && <span>доп. пресеты, FPS</span>}
          {advancedOpen ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </span>
      </button>

      {/* Expanded Advanced Settings: extra presets + custom resolution/FPS/compression/codec */}
      {advancedOpen && (
        <div
          data-testid={`${testIdPrefix}-advanced-section`}
          className="space-y-2.5 border-t border-white/[0.06] pt-2.5"
        >
          {/* Extra specialized presets */}
          <div className="space-y-1">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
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
                    onClick={() => handleSelectPreset(preset)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition cursor-pointer ${
                      selected
                        ? "border-sky-400/70 bg-sky-500/20 text-sky-200"
                        : "border-white/[0.07] bg-white/[0.03] text-slate-400 hover:bg-white/[0.08] hover:text-slate-200"
                    }`}
                  >
                    <span>{preset.shortLabel}</span>
                    <span className="font-mono text-[9px] opacity-75">{preset.badge}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Resolution + FPS selectors */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label
                htmlFor={`${testIdPrefix}-resolution`}
                className="block text-[10px] font-medium uppercase tracking-wider text-slate-400"
              >
                Разрешение
              </label>
              <select
                id={`${testIdPrefix}-resolution`}
                data-testid={`${testIdPrefix}-resolution`}
                value={config.resolution}
                onChange={(e) => handleResolutionChange(e.target.value as VideoResolutionId)}
                className="w-full rounded-lg border border-white/10 bg-[#242f3d] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                {VIDEO_RESOLUTIONS.map((res) => (
                  <option key={res.id} value={res.id}>
                    {res.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor={`${testIdPrefix}-fps`}
                className="block text-[10px] font-medium uppercase tracking-wider text-slate-400"
              >
                Частота кадров
              </label>
              <select
                id={`${testIdPrefix}-fps`}
                data-testid={`${testIdPrefix}-fps`}
                value={config.frameRate}
                onChange={(e) =>
                  handleFrameRateChange(Number(e.target.value) as VideoFrameRateOption)
                }
                className="w-full rounded-lg border border-white/10 bg-[#242f3d] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                {VIDEO_FRAMERATES.map((fps) => (
                  <option key={fps} value={fps}>
                    {fps} fps
                    {fps === 12
                      ? " (текст)"
                      : fps === 30
                        ? " (стандарт)"
                        : fps === 60
                          ? " (плавно)"
                          : fps === 5
                            ? " (слайды)"
                            : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Compression level */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-slate-400">
              <span>Степень компрессии</span>
              <span className="normal-case font-normal text-slate-300">
                {config.compression === "low"
                  ? "Макс. качество"
                  : config.compression === "balanced"
                    ? "Баланс"
                    : "Экономия канала"}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {VIDEO_COMPRESSION_OPTIONS.map((opt) => {
                const selected = config.compression === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`${testIdPrefix}-compression-${opt.id}`}
                    title={opt.description}
                    onClick={() => handleCompressionChange(opt.id)}
                    className={`rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer ${
                      selected
                        ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/50"
                        : "bg-white/[0.05] text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Codec selector */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-slate-400">
              <span>Видеокодек</span>
              <span className="normal-case font-mono text-[10px] text-sky-300">
                {config.codec === "auto"
                  ? `Авто → ${profile.codec.toUpperCase()}`
                  : config.codec.toUpperCase()}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {VIDEO_CODEC_OPTIONS.map((opt) => {
                const selected = config.codec === opt.id;
                const available = opt.id === "auto" || supportedCodecs.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!available}
                    data-testid={`${testIdPrefix}-codec-${opt.id}`}
                    title={available ? opt.description : `${opt.label} не поддерживается браузером`}
                    onClick={() => handleCodecChange(opt.id)}
                    className={`rounded-md px-1.5 py-1 text-[10px] font-medium transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                      selected
                        ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50"
                        : "bg-white/[0.05] text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Live WebRTC Stats Telemetry (when actively streaming) */}
      {isStreaming && liveStats && liveStats.width > 0 && (
        <div
          data-testid={`${testIdPrefix}-live-stats`}
          className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-[10px]"
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-emerald-200">
            <Activity className="h-3 w-3 text-emerald-400" />
            {liveStats.width}×{liveStats.height} · {liveStats.fps} fps
            {liveStats.bitrateKbps > 0
              ? ` · ${formatVideoBitrateMbps(liveStats.bitrateKbps * 1000)}`
              : ""}{" "}
            · {liveStats.codec}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-medium ${
              liveStats.limitation === "none"
                ? "bg-emerald-500/20 text-emerald-300"
                : "bg-amber-500/20 text-amber-200"
            }`}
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
                Сеть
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
