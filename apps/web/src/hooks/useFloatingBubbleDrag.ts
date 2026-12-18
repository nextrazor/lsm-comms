import { computeAnchoredMorphPosition } from "@lsm/shared/client";
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

export interface FloatingBubblePosition {
  x: number;
  y: number;
}

export interface UseFloatingBubbleDragOptions {
  fallbackWidth?: number;
  fallbackHeight?: number;
  margin?: number;
  storageKey?: string;
  defaultTop?: number;
  defaultRight?: number;
}

const DRAG_THRESHOLD_PX = 5;

function clampPosition(
  pos: FloatingBubblePosition,
  width: number,
  height: number,
  margin: number,
): FloatingBubblePosition {
  if (typeof window === "undefined") return pos;
  const maxX = Math.max(margin, window.innerWidth - width - margin);
  const maxY = Math.max(margin, window.innerHeight - height - margin);
  return {
    x: Math.max(margin, Math.min(maxX, Math.round(pos.x))),
    y: Math.max(margin, Math.min(maxY, Math.round(pos.y))),
  };
}

function loadSavedPosition(
  storageKey: string | undefined,
  width: number,
  height: number,
  margin: number,
): FloatingBubblePosition | null {
  if (!storageKey || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof parsed.x !== "number" || typeof parsed.y !== "number") return null;
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
    return clampPosition({ x: parsed.x, y: parsed.y }, width, height, margin);
  } catch {
    return null;
  }
}

/**
 * Pointer-driven drag positioning for a floating pill/orb indicator with dynamic size
 * clamping, localStorage persistence, and click-vs-drag disambiguation.
 * Tracks drags on `window` so child buttons keep reliable native click delivery.
 */
export function useFloatingBubbleDrag(options: UseFloatingBubbleDragOptions = {}) {
  const fallbackWidth = options.fallbackWidth ?? 52;
  const fallbackHeight = options.fallbackHeight ?? 52;
  const margin = options.margin ?? 12;
  const storageKey = options.storageKey;
  const defaultTop = options.defaultTop ?? 56;
  const defaultRight = options.defaultRight ?? 16;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<FloatingBubblePosition | null>(() =>
    loadSavedPosition(storageKey, fallbackWidth, fallbackHeight, margin),
  );
  const [dragging, setDragging] = useState(false);

  const suppressClickRef = useRef(false);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const prevSizeRef = useRef({ width: fallbackWidth, height: fallbackHeight });

  const measureSize = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    return {
      width: rect && rect.width > 0 ? rect.width : fallbackWidth,
      height: rect && rect.height > 0 ? rect.height : fallbackHeight,
    };
  }, [fallbackHeight, fallbackWidth]);

  // Keep user-dragged position smoothly anchored to the nearest horizontal edge
  // and vertical midpoint whenever the pill/orb morphs dimensions.
  useEffect(() => {
    const prevSize = prevSizeRef.current;
    prevSizeRef.current = { width: fallbackWidth, height: fallbackHeight };
    if (
      typeof window === "undefined" ||
      (prevSize.width === fallbackWidth && prevSize.height === fallbackHeight)
    ) {
      return;
    }
    setPos((prev) => {
      if (!prev) return null;
      return computeAnchoredMorphPosition({
        pos: prev,
        prevWidth: prevSize.width,
        prevHeight: prevSize.height,
        nextWidth: fallbackWidth,
        nextHeight: fallbackHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        margin,
      });
    });
  }, [fallbackHeight, fallbackWidth, margin]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const reclamp = () => {
      const { width, height } = measureSize();
      setPos((prev) => (prev ? clampPosition(prev, width, height, margin) : null));
    };
    window.addEventListener("resize", reclamp);
    return () => window.removeEventListener("resize", reclamp);
  }, [margin, measureSize]);

  useEffect(() => () => cleanupDragRef.current?.(), []);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || typeof window === "undefined") return;
      cleanupDragRef.current?.();
      const host = containerRef.current ?? e.currentTarget;
      const rect = host.getBoundingClientRect();
      const drag = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        originX: rect.left,
        originY: rect.top,
        width: rect.width,
        height: rect.height,
        moved: false,
      };
      suppressClickRef.current = false;

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== drag.pointerId) return;
        const dx = ev.clientX - drag.startClientX;
        const dy = ev.clientY - drag.startClientY;
        if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        drag.moved = true;
        suppressClickRef.current = true;
        setDragging(true);
        setPos(
          clampPosition(
            { x: drag.originX + dx, y: drag.originY + dy },
            drag.width,
            drag.height,
            margin,
          ),
        );
      };

      const onFinish = (ev: PointerEvent) => {
        if (ev.pointerId !== drag.pointerId) return;
        cleanup();
        setDragging(false);
        if (drag.moved && storageKey) {
          const next = clampPosition(
            {
              x: drag.originX + (ev.clientX - drag.startClientX),
              y: drag.originY + (ev.clientY - drag.startClientY),
            },
            drag.width,
            drag.height,
            margin,
          );
          try {
            window.localStorage.setItem(storageKey, JSON.stringify(next));
          } catch {
            /* ignore storage quota */
          }
        }
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onFinish);
        window.removeEventListener("pointercancel", onFinish);
        if (cleanupDragRef.current === cleanup) cleanupDragRef.current = null;
      };

      cleanupDragRef.current = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onFinish);
      window.addEventListener("pointercancel", onFinish);
    },
    [margin, storageKey],
  );

  const consumeSuppressedClick = useCallback((): boolean => {
    if (!suppressClickRef.current) return false;
    suppressClickRef.current = false;
    return true;
  }, []);

  const positionStyle = pos
    ? { left: `${pos.x}px`, top: `${pos.y}px` }
    : { top: `${defaultTop}px`, right: `${defaultRight}px` };

  return {
    containerRef,
    dragging,
    positionStyle,
    consumeSuppressedClick,
    dragHandlers: {
      onPointerDown,
    },
  };
}
