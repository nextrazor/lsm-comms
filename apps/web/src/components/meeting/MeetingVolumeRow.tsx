import { Volume2, VolumeX } from "lucide-react";
import type { ReactNode } from "react";
import {
  SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT,
  SCREEN_AUDIO_VOLUME_MAX_PERCENT,
  SCREEN_AUDIO_VOLUME_MIN_PERCENT,
} from "../../lib/participantAudioVolume";

export function ScreenShareAudioToolbar({
  isOwn,
  value,
  onToggleMute,
  onChange,
}: {
  isOwn: boolean;
  value: number;
  onToggleMute: () => void;
  onChange: (next: number) => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label={isOwn ? "Громкость звука моего стрима" : "Громкость звука стрима"}
      data-testid="screen-share-audio-volume-control"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== "Escape") e.stopPropagation();
      }}
      className="absolute bottom-3.5 left-3.5 z-20 flex items-center gap-2 rounded-xl border border-white/15 bg-surface/85 px-2.5 py-1.5 text-xs text-zinc-100 shadow-lg backdrop-blur-md"
    >
      <button
        type="button"
        data-testid="screen-share-audio-mute-btn"
        onClick={onToggleMute}
        title={value === 0 ? "Включить звук стрима" : "Выключить звук стрима"}
        aria-label={value === 0 ? "Включить звук стрима" : "Выключить звук стрима"}
        className={`rounded-md p-1 transition cursor-pointer ${value === 0 ? "bg-rose-500/20 text-rose-300 hover:bg-rose-500/30" : "text-sky-300 hover:bg-white/10"}`}
      >
        {value === 0 ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
      </button>
      <span className="hidden sm:inline text-[11px] font-medium text-zinc-300 whitespace-nowrap">
        {isOwn ? "Звук стрима (для всех)" : "Звук стрима (для меня)"}
      </span>
      <input
        type="range"
        data-testid="screen-share-audio-volume-slider"
        aria-label={
          isOwn ? "Громкость звука моего стрима для всех" : "Громкость звука стрима для меня"
        }
        min={SCREEN_AUDIO_VOLUME_MIN_PERCENT}
        max={SCREEN_AUDIO_VOLUME_MAX_PERCENT}
        step={5}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-24 sm:w-28 cursor-pointer appearance-none rounded-lg bg-white/20 accent-sky-400"
      />
      <button
        type="button"
        data-testid="screen-share-audio-volume-value"
        onClick={() => onChange(SCREEN_AUDIO_VOLUME_DEFAULT_PERCENT)}
        title="Сбросить громкость стрима на 100%"
        className={`min-w-[38px] rounded px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold transition cursor-pointer ${volumeBadgeTone(value, true)}`}
      >
        {value}%
      </button>
    </div>
  );
}

function volumeBadgeTone(val: number, zeroDanger = false): string {
  if (zeroDanger && val === 0) return "bg-rose-500/20 text-rose-300";
  if (val > 100) return "bg-amber-500/20 text-amber-300";
  if (val < 100) return "bg-sky-500/20 text-sky-300";
  return "bg-white/10 text-zinc-300";
}

export function MeetingVolumeRow({
  icon,
  label,
  labelClassName = "text-zinc-400",
  valueTestId,
  sliderTestId,
  ariaLabel,
  value,
  min,
  max,
  defaultValue,
  onChange,
  onPointerUp,
  disabled,
  accentClass = "accent-sky-400",
  badgeClassName,
  zeroDanger = false,
  footer,
}: {
  icon: ReactNode;
  label: string;
  labelClassName?: string;
  valueTestId?: string;
  sliderTestId: string;
  ariaLabel: string;
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  onChange: (val: number) => void;
  onPointerUp?: (val: number) => void;
  disabled?: boolean;
  accentClass?: string;
  badgeClassName?: string;
  zeroDanger?: boolean;
  footer?: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <div className={`flex items-center justify-between gap-2 text-[10px] ${labelClassName}`}>
        <span className="inline-flex items-center gap-1 font-medium">
          {icon}
          {label}
        </span>
        <button
          type="button"
          data-testid={valueTestId}
          onClick={() => onChange(defaultValue)}
          title={`Сбросить на ${defaultValue}%`}
          className={`rounded px-1.5 py-0 font-mono text-[10px] font-semibold cursor-pointer ${badgeClassName ?? volumeBadgeTone(value, zeroDanger)}`}
        >
          {value}%
        </button>
      </div>
      <input
        type="range"
        data-testid={sliderTestId}
        aria-label={ariaLabel}
        min={min}
        max={max}
        step={5}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onPointerUp ? (e) => onPointerUp(Number(e.currentTarget.value)) : undefined}
        className={`h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-white/12 disabled:opacity-40 ${accentClass}`}
      />
      {footer}
    </div>
  );
}

export function GridPaginationBar({
  safePage,
  totalPages,
  onPrev,
  onNext,
}: {
  safePage: number;
  totalPages: number;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="flex items-center justify-center gap-2 text-xs text-zinc-400">
      <button
        type="button"
        disabled={safePage === 0}
        onClick={onPrev}
        className="rounded-full bg-white/[0.08] px-3 py-1 hover:bg-white/[0.14] disabled:opacity-40 transition cursor-pointer"
      >
        Назад
      </button>
      <span className="tabular-nums">
        Страница {safePage + 1} / {totalPages}
      </span>
      <button
        type="button"
        disabled={safePage >= totalPages - 1}
        onClick={onNext}
        className="rounded-full bg-white/[0.08] px-3 py-1 hover:bg-white/[0.14] disabled:opacity-40 transition cursor-pointer"
      >
        Вперед
      </button>
    </div>
  );
}
