import { Check, ChevronDown } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { formatDurationRu, MEETING_DURATION_OPTIONS } from "../../lib/dateTime";
import { useDismissible } from "../ui/Primitives";

export interface DurationPopoverInputProps {
  inputId: string;
  presetsBtnTestId: string;
  optionTestIdPrefix: string;
  listboxId: string;
  durationMinutes: number;
  onSelectDurationPreset: (minutes: number) => void;
}

/** Formatted duration dropdown trigger (`5 мин`..`24 часа`) with keyboard-accessible 14-preset listbox popover. */
export function DurationPopoverInput({
  inputId,
  presetsBtnTestId,
  optionTestIdPrefix,
  listboxId,
  durationMinutes,
  onSelectDurationPreset,
}: DurationPopoverInputProps) {
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const presetsRef = useRef<HTMLDivElement>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useDismissible(presetsOpen, () => {
    const restoreFocus = Boolean(presetsRef.current?.contains(document.activeElement));
    setPresetsOpen(false);
    if (restoreFocus) triggerBtnRef.current?.focus();
  }, [presetsRef]);

  useEffect(() => {
    if (!presetsOpen) return;
    const onFocusIn = (e: FocusEvent) => {
      if (presetsRef.current && !presetsRef.current.contains(e.target as Node | null)) {
        setPresetsOpen(false);
      }
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [presetsOpen]);

  const togglePresetsPopover = () => {
    if (!presetsOpen && presetsRef.current) {
      const rect = presetsRef.current.getBoundingClientRect();
      const scrollHost = presetsRef.current.closest(".lsm-scroll");
      const hostRect = scrollHost?.getBoundingClientRect();
      const hostBottom = hostRect ? hostRect.bottom : window.innerHeight;
      const hostTop = hostRect ? hostRect.top : 0;
      const spaceBelow = hostBottom - rect.bottom;
      const spaceAbove = rect.top - hostTop;
      setOpenUpward(spaceBelow < 310 && spaceAbove > spaceBelow);
      setPresetsOpen(true);
      requestAnimationFrame(() => {
        const activeIdx = MEETING_DURATION_OPTIONS.findIndex((o) => o.minutes === durationMinutes);
        optionRefs.current[Math.max(activeIdx, 0)]?.focus();
      });
    } else {
      setPresetsOpen(false);
    }
  };

  const handleOptionKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const count = MEETING_DURATION_OPTIONS.length;
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % count;
    else if (e.key === "ArrowLeft") next = (idx - 1 + count) % count;
    else if (e.key === "ArrowDown") next = (idx + 2) % count;
    else if (e.key === "ArrowUp") next = (idx - 2 + count) % count;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = count - 1;
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setPresetsOpen(false);
      triggerBtnRef.current?.focus();
      return;
    } else if (e.key === "Tab") {
      setPresetsOpen(false);
      return;
    }
    if (next >= 0) {
      e.preventDefault();
      optionRefs.current[next]?.focus();
    }
  };

  return (
    <div ref={presetsRef} className="relative">
      <button
        ref={triggerBtnRef}
        id={inputId}
        type="button"
        data-testid={presetsBtnTestId}
        data-duration-minutes={String(durationMinutes)}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-expanded={presetsOpen}
        aria-label={`Длительность: ${formatDurationRu(durationMinutes)}. Выбрать из списка`}
        onClick={togglePresetsPopover}
        className="flex h-8 w-full items-center justify-between gap-2 rounded-xl border border-line-strong bg-surface px-3 text-[13px] font-medium text-fg tabular-nums hover:border-accent/50 focus-visible:border-accent focus-visible:outline-none transition cursor-pointer"
      >
        <span className="truncate">{formatDurationRu(durationMinutes)}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-fg-muted transition-transform ${presetsOpen ? "rotate-180" : ""}`}
        />
      </button>

      {presetsOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Выбор длительности встречи"
          className={`lsm-scroll absolute right-0 z-40 max-h-[min(320px,calc(100vh-140px))] w-60 overflow-y-auto rounded-xl border border-line-strong bg-surface p-2 shadow-2xl ${
            openUpward ? "bottom-full mb-1.5" : "top-full mt-1.5"
          }`}
        >
          <div className="px-1.5 pb-1.5 text-[11px] font-medium text-fg-muted">
            Длительность (до 24 часов)
          </div>
          <div className="grid grid-cols-2 gap-1">
            {MEETING_DURATION_OPTIONS.map((opt, idx) => {
              const active = durationMinutes === opt.minutes;
              return (
                <button
                  key={opt.minutes}
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={active}
                  tabIndex={-1}
                  data-testid={`${optionTestIdPrefix}${opt.minutes}`}
                  onKeyDown={(e) => handleOptionKeyDown(e, idx)}
                  onClick={() => {
                    onSelectDurationPreset(opt.minutes);
                    setPresetsOpen(false);
                    triggerBtnRef.current?.focus();
                  }}
                  className={`flex h-8 items-center justify-between rounded-lg px-2.5 text-xs transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    active
                      ? "bg-accent-soft font-semibold text-accent"
                      : "font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg"
                  }`}
                >
                  <span>{opt.label}</span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
