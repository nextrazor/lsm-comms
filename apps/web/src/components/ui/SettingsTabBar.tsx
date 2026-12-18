import { BellRing, Server, SlidersHorizontal, User } from "lucide-react";
import { type KeyboardEvent, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  getNextSettingsTabByKey,
  getVisibleSettingsSections,
  type SettingsHubSection,
} from "../../lib/settingsHubTransition";

export type { SettingsHubSection };

const SECTION_META: Record<SettingsHubSection, { label: string; Icon: typeof User }> = {
  profile: { label: "Профиль", Icon: User },
  media: { label: "Аудио и видео", Icon: SlidersHorizontal },
  notifications: { label: "Уведомления", Icon: BellRing },
  exchange: { label: "Exchange", Icon: Server },
};

interface SliderRect {
  left: number;
  width: number;
}

export function SettingsTabBar({
  active,
  onSelect,
  showExchange = true,
}: {
  active: SettingsHubSection;
  onSelect?: (section: SettingsHubSection) => void;
  showExchange?: boolean;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Partial<Record<SettingsHubSection, HTMLButtonElement | null>>>({});
  const hasMeasuredRef = useRef(false);
  const [slider, setSlider] = useState<SliderRect | null>(null);
  const [animated, setAnimated] = useState(false);

  const visibleSections = useMemo(() => getVisibleSettingsSections(showExchange), [showExchange]);

  const measureActive = useCallback(
    (animateNext: boolean) => {
      const btn = tabRefs.current[active];
      if (!btn) return;
      const next: SliderRect = {
        left: btn.offsetLeft,
        width: btn.offsetWidth,
      };
      setSlider((prev) =>
        prev && prev.left === next.left && prev.width === next.width ? prev : next,
      );
      if (hasMeasuredRef.current && animateNext) {
        setAnimated(true);
      } else {
        hasMeasuredRef.current = true;
      }
    },
    [active],
  );

  useLayoutEffect(() => {
    measureActive(true);
    const btn = tabRefs.current[active];
    btn?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
  }, [active, measureActive]);

  useLayoutEffect(() => {
    if (animated || !slider) return;
    const raf = requestAnimationFrame(() => setAnimated(true));
    return () => cancelAnimationFrame(raf);
  }, [animated, slider]);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measureActive(false));
    ro.observe(track);
    for (const id of visibleSections) {
      const btn = tabRefs.current[id];
      if (btn) ro.observe(btn);
    }
    return () => ro.disconnect();
  }, [visibleSections, measureActive]);

  if (!onSelect) return null;

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = getNextSettingsTabByKey(visibleSections, active, e.key);
    if (!next) return;
    e.preventDefault();
    onSelect(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div
      data-testid="settings-hub-tabs"
      className="border-b border-line bg-surface-subtle/50 px-3 sm:px-5 py-2 shrink-0 overflow-x-auto lsm-scroll"
    >
      <div
        ref={trackRef}
        role="tablist"
        aria-label="Разделы настроек"
        className="lsm-segment-track relative flex w-max min-w-full sm:w-full items-center gap-1 rounded-xl p-1"
      >
        {slider && (
          <span
            aria-hidden="true"
            data-testid="settings-hub-slider"
            className={`lsm-segment-active lsm-segment-slider pointer-events-none absolute top-1 bottom-1 left-0 z-0 rounded-lg ${animated ? "" : "lsm-segment-slider-instant"}`}
            style={{
              width: `${slider.width}px`,
              transform: `translate3d(${slider.left}px, 0, 0)`,
            }}
          />
        )}
        {visibleSections.map((id) => {
          const { label, Icon } = SECTION_META[id];
          const isActive = active === id;
          return (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              data-testid={`settings-hub-tab-${id}`}
              onClick={() => onSelect(id)}
              onKeyDown={handleKeyDown}
              className={`relative z-10 flex shrink-0 sm:flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold transition-colors duration-200 ${
                isActive
                  ? slider
                    ? "text-fg dark:text-white"
                    : "lsm-segment-active"
                  : "text-fg-muted hover:text-fg"
              }`}
            >
              <Icon
                className={`h-3.5 w-3.5 shrink-0 transition-colors duration-200 ${isActive ? "text-accent" : ""}`}
              />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
