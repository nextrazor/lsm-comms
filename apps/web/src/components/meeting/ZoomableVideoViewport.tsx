import {
  applyWheelVideoZoom,
  formatVideoZoomScale,
  IDENTITY_VIDEO_ZOOM,
  panVideoTransform,
  stepVideoZoom,
  toggleDoubleTapVideoZoom,
  VIDEO_ZOOM_MAX_SCALE,
  VIDEO_ZOOM_MIN_SCALE,
  VIDEO_ZOOM_SNAP_EPSILON,
  type VideoFocalPoint,
  type VideoViewportSize,
  type VideoZoomTransform,
  zoomVideoAtFocalPoint,
} from "@lsm/shared/client";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

interface PointerPoint {
  x: number;
  y: number;
}

function isZoomIgnoredTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      '[data-zoom-ignore="true"], [role="toolbar"], button, input, select, textarea, a',
    ),
  );
}

function normalizeWheelDeltaY(e: WheelEvent): number {
  if (e.deltaMode === 1) return e.deltaY * 16;
  if (e.deltaMode === 2) return e.deltaY * 120;
  return e.deltaY;
}

export function ZoomableVideoViewport({
  children,
  enabled = true,
  resetKey,
  className = "",
  controlsClassName = "bottom-3.5 right-3.5",
  showIdleControls = false,
  onUnzoomedDoubleClick,
  testIdPrefix = "video",
}: {
  children: ReactNode;
  enabled?: boolean;
  resetKey?: string;
  className?: string;
  controlsClassName?: string;
  showIdleControls?: boolean;
  onUnzoomedDoubleClick?: () => void;
  testIdPrefix?: string;
}) {
  const containerRef = useRef<HTMLElement | null>(null);
  const [transform, setTransform] = useState<VideoZoomTransform>(IDENTITY_VIDEO_ZOOM);
  const [isDragging, setIsDragging] = useState(false);
  const transformRef = useRef(transform);
  transformRef.current = transform;

  const pointersRef = useRef<Map<number, PointerPoint>>(new Map());
  const panStartRef = useRef<{ x: number; y: number; transform: VideoZoomTransform } | null>(null);
  const pinchStartRef = useRef<{
    dist: number;
    focal: VideoFocalPoint;
    transform: VideoZoomTransform;
  } | null>(null);

  const commitTransform = useCallback((next: VideoZoomTransform) => {
    transformRef.current = next;
    setTransform(next);
  }, []);

  const getViewportAndFocal = useCallback(
    (clientX: number, clientY: number): { viewport: VideoViewportSize; focal: VideoFocalPoint } => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        return { viewport: { width: 0, height: 0 }, focal: { x: 0, y: 0 } };
      }
      return {
        viewport: { width: rect.width, height: rect.height },
        focal: {
          x: clientX - rect.left - rect.width / 2,
          y: clientY - rect.top - rect.height / 2,
        },
      };
    },
    [],
  );

  const getViewport = useCallback((): VideoViewportSize => {
    const rect = containerRef.current?.getBoundingClientRect();
    return rect ? { width: rect.width, height: rect.height } : { width: 0, height: 0 };
  }, []);

  const resetToken = `${resetKey ?? ""}:${enabled ? "1" : "0"}`;
  useEffect(() => {
    void resetToken;
    commitTransform(IDENTITY_VIDEO_ZOOM);
    pointersRef.current.clear();
    panStartRef.current = null;
    pinchStartRef.current = null;
    setIsDragging(false);
  }, [resetToken, commitTransform]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !enabled) return;
    const onWheel = (e: WheelEvent) => {
      if (isZoomIgnoredTarget(e.target)) return;
      if (Math.abs(e.deltaY) < 0.01) return;
      e.preventDefault();
      e.stopPropagation();
      const { viewport, focal } = getViewportAndFocal(e.clientX, e.clientY);
      const next = applyWheelVideoZoom(
        transformRef.current,
        normalizeWheelDeltaY(e),
        e.ctrlKey,
        focal,
        viewport,
      );
      commitTransform(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [enabled, getViewportAndFocal, commitTransform]);

  const startPinchFromActivePointers = useCallback(() => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2) return;
    const p1 = pts[0]!;
    const p2 = pts[1]!;
    const dist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    const { focal } = getViewportAndFocal((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
    pinchStartRef.current = { dist, focal, transform: transformRef.current };
    panStartRef.current = null;
    setIsDragging(false);
  }, [getViewportAndFocal]);

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || isZoomIgnoredTarget(e.target)) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or detached pointer */
    }
    if (pointersRef.current.size >= 2) {
      startPinchFromActivePointers();
      return;
    }
    if (transformRef.current.scale > 1.01) {
      panStartRef.current = { x: e.clientX, y: e.clientY, transform: transformRef.current };
      setIsDragging(true);
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || !pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size >= 2) {
      if (!pinchStartRef.current) {
        startPinchFromActivePointers();
        return;
      }
      const pts = Array.from(pointersRef.current.values());
      const p1 = pts[0]!;
      const p2 = pts[1]!;
      const curDist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const { viewport, focal: curFocal } = getViewportAndFocal(
        (p1.x + p2.x) / 2,
        (p1.y + p2.y) / 2,
      );
      const nextScale =
        pinchStartRef.current.transform.scale * (curDist / pinchStartRef.current.dist);
      commitTransform(
        zoomVideoAtFocalPoint(
          pinchStartRef.current.transform,
          nextScale,
          pinchStartRef.current.focal,
          viewport,
          curFocal,
        ),
      );
      return;
    }
    if (panStartRef.current && transformRef.current.scale > 1.01) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      commitTransform(panVideoTransform(panStartRef.current.transform, dx, dy, getViewport()));
    }
  };

  const onPointerUpOrCancel = (e: ReactPointerEvent<HTMLElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.delete(e.pointerId);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    if (pointersRef.current.size >= 2) {
      startPinchFromActivePointers();
      return;
    }
    pinchStartRef.current = null;
    if (pointersRef.current.size === 1 && transformRef.current.scale > 1.01) {
      const remaining = Array.from(pointersRef.current.values())[0]!;
      panStartRef.current = { x: remaining.x, y: remaining.y, transform: transformRef.current };
      setIsDragging(true);
      return;
    }
    panStartRef.current = null;
    setIsDragging(false);
    if (transformRef.current.scale < VIDEO_ZOOM_SNAP_EPSILON) {
      commitTransform(IDENTITY_VIDEO_ZOOM);
    }
  };

  const isZoomed = transform.scale > 1.01;

  return (
    <section
      ref={containerRef}
      aria-label="Видео с масштабированием"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUpOrCancel}
      onPointerCancel={onPointerUpOrCancel}
      onDoubleClick={(e) => {
        if (!enabled || isZoomIgnoredTarget(e.target)) return;
        if (onUnzoomedDoubleClick) {
          if (isZoomed) {
            e.stopPropagation();
            commitTransform(IDENTITY_VIDEO_ZOOM);
          } else {
            onUnzoomedDoubleClick();
          }
          return;
        }
        e.stopPropagation();
        const { viewport, focal } = getViewportAndFocal(e.clientX, e.clientY);
        commitTransform(toggleDoubleTapVideoZoom(transformRef.current, focal, viewport));
      }}
      style={enabled ? { touchAction: "none" } : undefined}
      className={`group/zoom relative h-full w-full overflow-hidden ${isZoomed ? (isDragging ? "cursor-grabbing" : "cursor-grab") : ""} ${className}`}
    >
      <div
        className="h-full w-full"
        style={{
          transform: `translate3d(${transform.tx}px, ${transform.ty}px, 0) scale(${transform.scale})`,
          transformOrigin: "center center",
          willChange: isZoomed ? "transform" : undefined,
        }}
      >
        {children}
      </div>

      {enabled && (isZoomed || showIdleControls) && (
        <div
          role="toolbar"
          aria-label="Масштаб видео"
          data-zoom-ignore="true"
          data-testid={`${testIdPrefix}-zoom-controls`}
          data-zoom-scale={transform.scale.toFixed(2)}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key !== "Escape") e.stopPropagation();
          }}
          className={`absolute z-20 inline-flex items-center gap-0.5 rounded-lg border border-white/15 bg-surface/85 p-0.5 text-xs text-zinc-100 shadow-lg backdrop-blur-md transition-opacity ${controlsClassName} ${isZoomed ? "opacity-100" : "opacity-0 group-hover/zoom:opacity-100 focus-within:opacity-100"}`}
        >
          <button
            type="button"
            data-testid={`${testIdPrefix}-zoom-out-btn`}
            disabled={transform.scale <= VIDEO_ZOOM_MIN_SCALE + 0.01}
            onClick={() =>
              commitTransform(stepVideoZoom(transformRef.current, "out", getViewport()))
            }
            title="Уменьшить масштаб"
            aria-label="Уменьшить масштаб"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-zinc-200 transition hover:bg-white/10 disabled:opacity-35 cursor-pointer"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid={`${testIdPrefix}-zoom-reset-btn`}
            disabled={!isZoomed}
            onClick={() => commitTransform(IDENTITY_VIDEO_ZOOM)}
            title={isZoomed ? "Сбросить масштаб (1×)" : "Масштаб 1× (колёсико мыши или pinch)"}
            aria-label={
              isZoomed ? `Сбросить масштаб ${formatVideoZoomScale(transform.scale)}` : "Масштаб 1×"
            }
            className={`inline-flex h-6 min-w-[42px] items-center justify-center gap-1 rounded-md px-1.5 font-mono text-[11px] font-semibold transition ${isZoomed ? "cursor-pointer bg-sky-500/20 text-sky-200 hover:bg-sky-500/30" : "cursor-default text-zinc-300"}`}
          >
            <span>{formatVideoZoomScale(transform.scale)}</span>
            {isZoomed && <RotateCcw className="h-2.5 w-2.5" />}
          </button>
          <button
            type="button"
            data-testid={`${testIdPrefix}-zoom-in-btn`}
            disabled={transform.scale >= VIDEO_ZOOM_MAX_SCALE - 0.01}
            onClick={() =>
              commitTransform(stepVideoZoom(transformRef.current, "in", getViewport()))
            }
            title="Увеличить масштаб"
            aria-label="Увеличить масштаб"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-zinc-200 transition hover:bg-white/10 disabled:opacity-35 cursor-pointer"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </section>
  );
}
