import { useCallback, useEffect, useRef, useState } from "react";
import { computeRailScrollIndicators, type RailScrollIndicators } from "./navRailHelpers";

export function useRailScrollIndicators(depsKey: string, activeNavTestId?: string) {
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const [indicators, setIndicators] = useState<RailScrollIndicators>({
    canScrollUp: false,
    canScrollDown: false,
  });

  const syncScrollIndicators = useCallback(() => {
    const el = scrollAreaRef.current;
    if (!el) return;
    const next = computeRailScrollIndicators(el.scrollTop, el.clientHeight, el.scrollHeight);
    setIndicators((prev) =>
      prev.canScrollUp === next.canScrollUp && prev.canScrollDown === next.canScrollDown
        ? prev
        : next,
    );
  }, []);

  useEffect(() => {
    void depsKey;
    syncScrollIndicators();
    const el = scrollAreaRef.current;
    if (!el) return;
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", syncScrollIndicators);
      return () => window.removeEventListener("resize", syncScrollIndicators);
    }
    const observer = new ResizeObserver(syncScrollIndicators);
    observer.observe(el);
    return () => observer.disconnect();
  }, [syncScrollIndicators, depsKey]);

  useEffect(() => {
    if (!activeNavTestId) return;
    const activeBtn = scrollAreaRef.current?.querySelector<HTMLElement>(
      `[data-testid="${activeNavTestId}"]`,
    );
    activeBtn?.scrollIntoView({ block: "nearest" });
  }, [activeNavTestId]);

  return { scrollAreaRef, indicators, syncScrollIndicators };
}
