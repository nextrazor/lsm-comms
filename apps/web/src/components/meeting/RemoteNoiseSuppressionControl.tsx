import { Shield } from "lucide-react";
import {
  DEFAULT_NOISE_SUPPRESSION,
  type NoiseSuppressionConfig,
  type NoiseSuppressionMode,
  sanitizeNoiseSuppressionConfig,
} from "../../lib/mediaPrefs";

const REMOTE_NS_MODES: Array<{ id: NoiseSuppressionMode; label: string }> = [
  { id: "off", label: "Выкл" },
  { id: "standard", label: "Стандарт" },
  { id: "enhanced", label: "Усиленный" },
];

export function RemoteNoiseSuppressionControl({
  value,
  disabled = false,
  testIdPrefix,
  participantName,
  compact = false,
  onChange,
}: {
  value?: NoiseSuppressionConfig;
  disabled?: boolean;
  testIdPrefix: string;
  participantName: string;
  compact?: boolean;
  onChange: (next: NoiseSuppressionConfig, immediate?: boolean) => void;
}) {
  const safe = sanitizeNoiseSuppressionConfig(value ?? DEFAULT_NOISE_SUPPRESSION);

  return (
    <div data-testid={`${testIdPrefix}-section`} className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-medium text-amber-200">
          <Shield className="h-3 w-3 shrink-0 text-amber-400" />
          Шумодав участника
        </span>
        {safe.mode === "enhanced" && (
          <span
            data-testid={`${testIdPrefix}-strength-value`}
            className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-200"
          >
            {safe.strength}%
          </span>
        )}
      </div>
      <div className="grid grid-cols-3 gap-1">
        {REMOTE_NS_MODES.map((m) => {
          const active = safe.mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              disabled={disabled}
              data-testid={`${testIdPrefix}-${m.id}`}
              aria-pressed={active}
              aria-label={`Шумоподавление ${participantName}: ${m.label}`}
              onClick={() => onChange({ ...safe, mode: m.id }, true)}
              className={`min-w-0 truncate rounded-md border px-1.5 py-1 text-[10px] font-medium transition cursor-pointer disabled:opacity-40 ${
                active
                  ? "border-amber-400/60 bg-amber-500/25 text-amber-100 font-semibold"
                  : "border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1]"
              }`}
            >
              {m.label}
            </button>
          );
        })}
      </div>
      {safe.mode === "enhanced" && (
        <div className="space-y-0.5 pt-0.5">
          <input
            type="range"
            disabled={disabled}
            data-testid={`${testIdPrefix}-strength-slider`}
            aria-label={`Интенсивность шумоподавления ${participantName}`}
            min={0}
            max={100}
            step={5}
            value={safe.strength}
            onChange={(e) => onChange({ ...safe, strength: Number(e.target.value) }, false)}
            onPointerUp={(e) =>
              onChange({ ...safe, strength: Number(e.currentTarget.value) }, true)
            }
            className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-white/15 accent-amber-400 disabled:opacity-40"
          />
        </div>
      )}
      {!compact && (
        <div className="flex justify-between text-[10px] text-zinc-500">
          <span>{safe.mode === "enhanced" ? "0%" : ""}</span>
          <span>Меняет настройку участника</span>
          <span>{safe.mode === "enhanced" ? "100%" : ""}</span>
        </div>
      )}
    </div>
  );
}
