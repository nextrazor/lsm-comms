import type { ReactNode } from "react";
import { Button } from "./ui/Primitives";

type EmptyStateTone = "sky" | "emerald" | "violet" | "amber" | "slate";
interface EmptyStateAction {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  disabled?: boolean;
  testId?: string;
}
export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  primaryAction?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  children?: ReactNode;
  tone?: EmptyStateTone;
  compact?: boolean;
  className?: string;
  testId?: string;
}

const TONE_STYLES: Record<EmptyStateTone, { halo: string; ring: string; iconText: string }> = {
  sky: {
    halo: "from-sky-500/25 via-blue-500/15 to-cyan-500/10",
    ring: "border-sky-400/25 bg-sky-500/12",
    iconText: "text-sky-400",
  },
  emerald: {
    halo: "from-emerald-500/25 via-teal-500/15 to-cyan-500/10",
    ring: "border-emerald-400/25 bg-emerald-500/12",
    iconText: "text-emerald-400",
  },
  violet: {
    halo: "from-violet-500/25 via-indigo-500/15 to-fuchsia-500/10",
    ring: "border-violet-400/25 bg-violet-500/12",
    iconText: "text-violet-400",
  },
  amber: {
    halo: "from-amber-500/25 via-orange-500/15 to-yellow-500/10",
    ring: "border-amber-400/25 bg-amber-500/12",
    iconText: "text-amber-400",
  },
  slate: {
    halo: "from-slate-400/20 via-slate-500/12 to-slate-600/5",
    ring: "border-white/12 bg-white/[0.06]",
    iconText: "text-slate-300",
  },
};

export function EmptyState({
  icon,
  title,
  description,
  primaryAction,
  secondaryAction,
  children,
  tone = "sky",
  compact = false,
  className = "",
  testId = "empty-state",
}: EmptyStateProps) {
  const palette = TONE_STYLES[tone];
  return (
    <div
      data-testid={testId}
      className={`animate-lsm-fade-in flex flex-col items-center justify-center rounded-2xl border border-line bg-surface/80 text-center shadow-lg backdrop-blur-sm ${compact ? "px-4 py-6" : "mx-auto max-w-md px-6 py-8"} ${className}`}
    >
      {icon && (
        <div className={`relative flex items-center justify-center ${compact ? "mb-3" : "mb-4"}`}>
          <div
            aria-hidden="true"
            className={`absolute -inset-2.5 rounded-full bg-gradient-to-br blur-md opacity-90 ${palette.halo}`}
          />
          <div
            className={`relative flex items-center justify-center rounded-2xl border shadow-inner ${compact ? "h-11 w-11" : "h-14 w-14"} ${palette.ring} ${palette.iconText}`}
          >
            {icon}
          </div>
        </div>
      )}
      <h3 className={`font-semibold tracking-tight text-fg ${compact ? "text-sm" : "text-base"}`}>
        {title}
      </h3>
      {description && (
        <p
          className={`mt-1.5 max-w-sm leading-relaxed text-fg-muted ${compact ? "text-xs" : "text-xs sm:text-sm"}`}
        >
          {description}
        </p>
      )}
      {children && <div className="mt-4 w-full">{children}</div>}
      {(primaryAction || secondaryAction) && (
        <div
          className={`flex flex-wrap items-center justify-center gap-2.5 ${compact ? "mt-4" : "mt-5"}`}
        >
          {primaryAction && (
            <Button
              variant="primary"
              size="md"
              data-testid={primaryAction.testId}
              disabled={primaryAction.disabled}
              onClick={primaryAction.onClick}
              icon={primaryAction.icon}
            >
              {primaryAction.label}
            </Button>
          )}
          {secondaryAction && (
            <Button
              variant="secondary"
              size="md"
              data-testid={secondaryAction.testId}
              disabled={secondaryAction.disabled}
              onClick={secondaryAction.onClick}
              icon={secondaryAction.icon}
            >
              {secondaryAction.label}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
