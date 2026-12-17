import type { ReactNode } from "react";

export function MeetingSettingToggleRow({
  icon,
  title,
  description,
  checked,
  onChange,
  testId,
  activeTrackClass = "bg-accent",
  focusRingClass = "peer-focus-visible:ring-accent",
}: {
  icon?: ReactNode;
  title: ReactNode;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  testId: string;
  activeTrackClass?: string;
  focusRingClass?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-line/70 bg-surface px-3 py-2.5">
      <div className="space-y-0.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-fg">
          {icon}
          <span>{title}</span>
        </div>
        <div className="text-[11px] text-fg-muted">{description}</div>
      </div>
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input
          type="checkbox"
          data-testid={testId}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
        />
        <span
          aria-hidden="true"
          className={`pointer-events-none inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors peer-focus-visible:ring-2 ${focusRingClass} ${
            checked
              ? `justify-end ${activeTrackClass}`
              : "justify-start border border-line-strong bg-tint-strong"
          }`}
        >
          <span
            className={`h-4 w-4 rounded-full shadow-xs ${
              checked ? "bg-white" : "bg-white dark:bg-slate-400"
            }`}
          />
        </span>
      </span>
    </label>
  );
}
