import { type ReactNode, useId } from "react";

interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** Accessible name when the switch is not wrapped by `SwitchField`. */
  ariaLabel?: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  id?: string;
  testId?: string;
  size?: "sm" | "md";
}

const TRACK = {
  sm: "h-5 w-9",
  md: "h-6 w-11",
} as const;
const THUMB = {
  sm: { base: "h-4 w-4", on: "translate-x-4" },
  md: { base: "h-5 w-5", on: "translate-x-5" },
} as const;

/** Themed iOS/Telegram-style toggle: `role="switch"` + `aria-checked`, works in dark and light. */
function Switch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  id,
  testId,
  size = "sm",
}: SwitchProps) {
  const thumb = THUMB[size];
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      data-testid={testId}
      data-state={checked ? "on" : "off"}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex shrink-0 cursor-pointer items-center rounded-full border p-px transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50 ${TRACK[size]} ${checked ? "border-transparent bg-accent" : "border-line-strong bg-tint-strong"}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block rounded-full bg-white shadow-sm ring-1 ring-black/5 transition-transform duration-200 ease-out ${thumb.base} ${checked ? thumb.on : "translate-x-0"}`}
      />
    </button>
  );
}

export interface SwitchFieldProps extends Omit<SwitchProps, "ariaLabel" | "ariaLabelledBy" | "id"> {
  label: ReactNode;
  description?: ReactNode;
  className?: string;
}

/** Label + optional helper text on the left, switch on the right; clicking the label toggles. */
export function SwitchField({ label, description, className = "", ...rest }: SwitchFieldProps) {
  const id = useId();
  const hasDescription = description !== undefined && description !== null && description !== "";
  const descId = hasDescription ? `${id}-desc` : undefined;
  return (
    <div className={`flex items-start justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <label
          htmlFor={id}
          id={`${id}-label`}
          className={`block text-xs font-medium text-fg ${rest.disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
        >
          {label}
        </label>
        {hasDescription ? (
          <div id={descId} className="mt-0.5 text-xs leading-snug text-fg-secondary">
            {description}
          </div>
        ) : null}
      </div>
      <Switch {...rest} id={id} ariaLabelledBy={`${id}-label`} ariaDescribedBy={descId} />
    </div>
  );
}
