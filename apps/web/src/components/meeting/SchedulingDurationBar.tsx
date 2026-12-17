import {
  clampMeetingDuration,
  DURATION_PRESETS,
  formatDurationRu,
  MEETING_DURATION_OPTIONS,
} from "../../lib/dateTime";

const QUICK_PRESETS = DURATION_PRESETS.filter((p) => p.minutes <= 120);
const QUICK_MINUTES = new Set<number>(QUICK_PRESETS.map((p) => p.minutes));
const EXTRA_DURATION_OPTIONS = MEETING_DURATION_OPTIONS.filter(
  (o) => !QUICK_MINUTES.has(o.minutes),
);

export function SchedulingDurationBar({
  selectedMinutes,
  onChangeDuration,
}: {
  selectedMinutes: number;
  onChangeDuration: (minutes: number) => void;
}) {
  const isQuick = QUICK_MINUTES.has(selectedMinutes);
  const isExtraOption = EXTRA_DURATION_OPTIONS.some((o) => o.minutes === selectedMinutes);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-medium text-fg-muted">Длительность:</span>
      <div className="lsm-segment-track flex min-h-7 flex-wrap items-center gap-0.5 rounded-lg p-0.5">
        {QUICK_PRESETS.map((d) => {
          const active = selectedMinutes === d.minutes;
          return (
            <button
              key={d.minutes}
              type="button"
              aria-pressed={active}
              data-testid={`sa-duration-${d.minutes}`}
              onClick={() => onChangeDuration(d.minutes)}
              className={`h-6 rounded-md px-2 text-[11px] font-medium whitespace-nowrap transition cursor-pointer ${
                active ? "bg-accent text-white shadow-xs" : "text-fg-secondary hover:text-fg"
              }`}
            >
              {d.label}
            </button>
          );
        })}
      </div>
      <select
        aria-label="Выбрать другую длительность (до 24 часов)"
        data-testid="sa-duration-more"
        value={isExtraOption ? String(selectedMinutes) : "more"}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChangeDuration(clampMeetingDuration(v));
        }}
        className={`!min-h-0 h-7 py-0 rounded-lg border pl-2.5 pr-7 text-[11px] font-medium focus:border-accent focus:outline-none ${
          !isQuick
            ? "border-accent/50 bg-accent-soft text-accent"
            : "border-line bg-surface text-fg-secondary"
        }`}
      >
        <option value="more" disabled>
          {isQuick ? "Ещё…" : formatDurationRu(selectedMinutes)}
        </option>
        {EXTRA_DURATION_OPTIONS.map((o) => (
          <option key={o.minutes} value={String(o.minutes)}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
