import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  clampSidebarWidth,
  computeSidebarMaxWidth,
  loadSavedSidebarWidth,
  type ResizableSidebarConfig,
  resolveSidebarKeyboardResizeWidth,
  saveSidebarWidth,
} from "./sidebarWidth";

export interface UseResizableSidebarResult {
  active: boolean;
  width: number;
  minWidth: number;
  maxWidth: number;
  isResizing: boolean;
  ariaLabel: string;
  testId: string;
  onPointerDown: (e: ReactPointerEvent<HTMLHRElement>) => void;
  onDoubleClick: () => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLHRElement>) => void;
}

export function useResizableSidebar(opts: {
  config: ResizableSidebarConfig;
  enabled: boolean;
  reservedWidth: number;
  minViewportWidth?: number;
}): UseResizableSidebarResult {
  const { config, enabled, reservedWidth, minViewportWidth = 768 } = opts;
  const [widthsByKey, setWidthsByKey] = useState<Record<string, number>>(() => ({
    [config.storageKey]: loadSavedSidebarWidth(config),
  }));
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280,
  );
  const [isResizing, setIsResizing] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const active = enabled && viewportWidth >= minViewportWidth;
  const preferredWidth = widthsByKey[config.storageKey] ?? loadSavedSidebarWidth(config);
  const maxWidth = computeSidebarMaxWidth(config, { viewportWidth, reservedWidth });
  const width = clampSidebarWidth(preferredWidth, {
    minWidth: config.minWidth,
    defaultWidth: config.defaultWidth,
    maxWidth,
  });

  const configRef = useRef(config);
  configRef.current = config;
  const widthRef = useRef(width);
  widthRef.current = width;
  const maxWidthRef = useRef(maxWidth);
  maxWidthRef.current = maxWidth;
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!active) cleanupDragRef.current?.();
  }, [active]);

  useEffect(() => {
    const key = config.storageKey;
    void key;
    return () => {
      cleanupDragRef.current?.();
    };
  }, [config.storageKey]);

  const setWidthForConfig = useCallback((cfg: ResizableSidebarConfig, next: number) => {
    setWidthsByKey((prev) =>
      prev[cfg.storageKey] === next ? prev : { ...prev, [cfg.storageKey]: next },
    );
  }, []);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLHRElement>) => {
      if (!active || e.button !== 0) return;
      e.preventDefault();
      cleanupDragRef.current?.();

      const cfg = configRef.current;
      const startX = e.clientX;
      const startWidth = widthRef.current;
      let latestWidth = startWidth;
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      setIsResizing(true);

      const handleMove = (ev: PointerEvent) => {
        const next = clampSidebarWidth(startWidth + (ev.clientX - startX), {
          minWidth: cfg.minWidth,
          defaultWidth: cfg.defaultWidth,
          maxWidth: maxWidthRef.current,
        });
        latestWidth = next;
        setWidthForConfig(cfg, next);
      };

      const finish = (persist: boolean) => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        window.removeEventListener("pointercancel", handleCancel);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        cleanupDragRef.current = null;
        setIsResizing(false);
        if (persist) saveSidebarWidth(cfg, latestWidth);
      };

      const handleUp = () => finish(true);
      const handleCancel = () => finish(true);

      cleanupDragRef.current = () => finish(false);
      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
      window.addEventListener("pointercancel", handleCancel);
    },
    [active, setWidthForConfig],
  );

  const onDoubleClick = useCallback(() => {
    if (!active) return;
    const cfg = configRef.current;
    setWidthForConfig(cfg, cfg.defaultWidth);
    saveSidebarWidth(cfg, cfg.defaultWidth);
  }, [active, setWidthForConfig]);

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLHRElement>) => {
      if (!active) return;
      const cfg = configRef.current;
      const next = resolveSidebarKeyboardResizeWidth(widthRef.current, e.key, e.shiftKey, {
        minWidth: cfg.minWidth,
        defaultWidth: cfg.defaultWidth,
        maxWidth: maxWidthRef.current,
      });
      if (next === null) return;
      e.preventDefault();
      setWidthForConfig(cfg, next);
      saveSidebarWidth(cfg, next);
    },
    [active, setWidthForConfig],
  );

  return {
    active,
    width,
    minWidth: config.minWidth,
    maxWidth,
    isResizing,
    ariaLabel: config.ariaLabel,
    testId: config.testId,
    onPointerDown,
    onDoubleClick,
    onKeyDown,
  };
}

export function SidebarResizeHandle({
  active,
  width,
  minWidth,
  maxWidth,
  isResizing,
  ariaLabel,
  testId,
  onPointerDown,
  onDoubleClick,
  onKeyDown,
}: UseResizableSidebarResult) {
  if (!active) return null;
  return (
    <hr
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      data-testid={testId}
      data-resizing={isResizing ? "true" : "false"}
      title="Перетащите, чтобы изменить ширину · двойной клик — сбросить"
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      className={`absolute inset-y-0 -right-[3px] z-20 m-0 hidden h-full w-[7px] cursor-col-resize select-none touch-none items-center justify-center border-0 bg-transparent focus:outline-none md:flex after:block after:h-full after:w-[2px] after:rounded-full after:transition-colors after:duration-150 ${
        isResizing
          ? "after:bg-accent"
          : "after:bg-transparent hover:after:bg-accent/60 focus-visible:after:bg-accent"
      }`}
    />
  );
}
