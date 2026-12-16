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
  size?: number;
  margin?: number;
  storageKey?: string;
  defaultTop?: number;
  defaultRight?: number;
}

const DRAG_THRESHOLD_PX = 5;

function clampPosition(
  pos: FloatingBubblePosition,
  size: number,
  margin: number,
): FloatingBubblePosition {
  if (typeof window === "undefined") return pos;
  const maxX = Math.max(margin, window.innerWidth - size - margin);
  const maxY = Math.max(margin, window.innerHeight - size - margin);
  return {
    x: Math.max(margin, Math.min(maxX, Math.round(pos.x))),
    y: Math.max(margin, Math.min(maxY, Math.round(pos.y))),
  };
}

function loadSavedPosition(
  storageKey: string | undefined,
  size: number,
  margin: number,
): FloatingBubblePosition | null {
  if (!storageKey || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof parsed.x !== "number" || typeof parsed.y !== "number") return null;
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
    return clampPosition({ x: parsed.x, y: parsed.y }, size, margin);
  } catch {
    return null;
  }
}

/**
 * Pointer-driven drag positioning for a floating circular bubble with viewport clamping,
 * localStorage persistence, and click-vs-drag disambiguation.
 */
export function useFloatingBubbleDrag(options: UseFloatingBubbleDragOptions = {}) {
  const size = options.size ?? 56;
  const margin = options.margin ?? 12;
  const storageKey = options.storageKey;
  const defaultTop = options.defaultTop ?? 56;
  const defaultRight = options.defaultRight ?? 16;

  const [pos, setPos] = useState<FloatingBubblePosition | null>(() =>
    loadSavedPosition(storageKey, size, margin),
  );
  const [dragging, setDragging] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => {
      setPos((prev) => (prev ? clampPosition(prev, size, margin) : null));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [size, margin]);

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: rect.left,
      originY: rect.top,
      moved: false,
    };
    suppressClickRef.current = false;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore synthetic events without capture support */
    }
  }, []);

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      suppressClickRef.current = true;
      setDragging(true);
      setPos(clampPosition({ x: drag.originX + dx, y: drag.originY + dy }, size, margin));
    },
    [size, margin],
  );

  const finishDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      dragRef.current = null;
      setDragging(false);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        /* ignore */
      }
      if (drag.moved && storageKey && typeof window !== "undefined") {
        const next = clampPosition(
          {
            x: drag.originX + (e.clientX - drag.startClientX),
            y: drag.originY + (e.clientY - drag.startClientY),
          },
          size,
          margin,
        );
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          /* ignore storage quota */
        }
      }
    },
    [margin, size, storageKey],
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
    dragging,
    positionStyle,
    consumeSuppressedClick,
    dragHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishDrag,
      onPointerCancel: finishDrag,
    },
  };
}
