import type { ReactNode } from "react";

export function volumeBadgeTone(val: number, zeroDanger = false): string {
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
