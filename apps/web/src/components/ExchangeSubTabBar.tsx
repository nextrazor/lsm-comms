import { Link2, Mail } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

export type ExchangeSubTab = "ews" | "ics";

const SUB_TABS: readonly { id: ExchangeSubTab; label: string; Icon: typeof Mail }[] = [
  { id: "ews", label: "On-Premise Exchange (EWS)", Icon: Mail },
  { id: "ics", label: "Подписка Outlook (.ics / webcal)", Icon: Link2 },
];

export function ExchangeSubTabBar({
  active,
  connected,
  onSelect,
}: {
  active: ExchangeSubTab;
  connected: boolean;
  onSelect: (tab: ExchangeSubTab) => void;
}) {
  const tabRefs = useRef<Partial<Record<ExchangeSubTab, HTMLButtonElement | null>>>({});
  const [underline, setUnderline] = useState<{ left: number; width: number } | null>(null);
  const [animated, setAnimated] = useState(false);

  useLayoutEffect(() => {
    const btn = tabRefs.current[active];
    if (!btn) return;
    setUnderline({ left: btn.offsetLeft, width: btn.offsetWidth });
  }, [active]);

  useLayoutEffect(() => {
    if (animated || !underline) return;
    const raf = requestAnimationFrame(() => setAnimated(true));
    return () => cancelAnimationFrame(raf);
  }, [animated, underline]);

  return (
    <div className="relative flex items-center gap-4 sm:gap-5 border-b border-line bg-surface px-3.5 sm:px-5 pt-1 shrink-0 overflow-x-auto lsm-scroll">
      {SUB_TABS.map(({ id, label, Icon }) => {
        const isActive = active === id;
        return (
          <button
            key={id}
            ref={(el) => {
              tabRefs.current[id] = el;
            }}
            type="button"
            data-testid={`exchange-tab-${id}`}
            onClick={() => onSelect(id)}
            className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap py-2 text-xs transition-colors duration-200 ${
              isActive ? "text-fg font-semibold" : "font-medium text-fg-muted hover:text-fg"
            }`}
          >
            <Icon
              className={`h-3.5 w-3.5 transition-colors duration-200 ${isActive ? "text-accent" : "text-fg-muted"}`}
            />
            {label}
            {id === "ews" && connected && <span className="h-2 w-2 rounded-full bg-emerald-400" />}
          </button>
        );
      })}
      {underline && (
        <span
          aria-hidden="true"
          data-testid="exchange-subtab-slider"
          className={`lsm-segment-slider pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-accent ${animated ? "" : "lsm-segment-slider-instant"}`}
          style={{
            width: `${underline.width}px`,
            transform: `translate3d(${underline.left}px, 0, 0)`,
          }}
        />
      )}
    </div>
  );
}
