/**
 * Framework-agnostic focal-point zoom and clamped pan math for meeting video viewports.
 * Transform model: `translate(tx, ty) scale(scale)` around the viewport center.
 */

export const VIDEO_ZOOM_MIN_SCALE = 1;
export const VIDEO_ZOOM_MAX_SCALE = 8;
export const VIDEO_ZOOM_DOUBLE_TAP_SCALE = 2.5;
export const VIDEO_ZOOM_SNAP_EPSILON = 1.03;

const VIDEO_ZOOM_STEPS = [1, 1.5, 2, 3, 4, 6, 8] as const;

export interface VideoZoomTransform {
  scale: number;
  tx: number;
  ty: number;
}

export interface VideoViewportSize {
  width: number;
  height: number;
}

export interface VideoFocalPoint {
  x: number;
  y: number;
}

export const IDENTITY_VIDEO_ZOOM: Readonly<VideoZoomTransform> = Object.freeze({
  scale: VIDEO_ZOOM_MIN_SCALE,
  tx: 0,
  ty: 0,
});

function clampNum(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Clamp video zoom scale to `[VIDEO_ZOOM_MIN_SCALE, VIDEO_ZOOM_MAX_SCALE]`. */
export function clampVideoZoomScale(scale: number): number {
  return clampNum(scale, VIDEO_ZOOM_MIN_SCALE, VIDEO_ZOOM_MAX_SCALE);
}

/** Compute symmetric pan bounds `(±maxX, ±maxY)` for a given zoom scale and viewport size. */
export function computeVideoPanBounds(
  scale: number,
  viewport: VideoViewportSize,
): { maxX: number; maxY: number } {
  const safeScale = clampVideoZoomScale(scale);
  if (safeScale <= VIDEO_ZOOM_MIN_SCALE) return { maxX: 0, maxY: 0 };
  const w = Math.max(0, Number.isFinite(viewport.width) ? viewport.width : 0);
  const h = Math.max(0, Number.isFinite(viewport.height) ? viewport.height : 0);
  return {
    maxX: (w * (safeScale - 1)) / 2,
    maxY: (h * (safeScale - 1)) / 2,
  };
}

/** Clamp zoom scale and pan offsets so the zoomed video stays flush with viewport edges. */
export function clampVideoZoomTransform(
  transform: VideoZoomTransform,
  viewport: VideoViewportSize,
): VideoZoomTransform {
  const scale = clampVideoZoomScale(transform.scale);
  if (scale <= VIDEO_ZOOM_MIN_SCALE) {
    return { scale: VIDEO_ZOOM_MIN_SCALE, tx: 0, ty: 0 };
  }
  const { maxX, maxY } = computeVideoPanBounds(scale, viewport);
  return {
    scale,
    tx: clampNum(transform.tx, -maxX, maxX),
    ty: clampNum(transform.ty, -maxY, maxY),
  };
}

/**
 * Zoom around `focal` (coordinates relative to viewport center), optionally tracking
 * midpoint movement to `nextFocal` (used during 2-finger pinch gestures).
 */
export function zoomVideoAtFocalPoint(
  current: VideoZoomTransform,
  nextScale: number,
  focal: VideoFocalPoint,
  viewport: VideoViewportSize,
  nextFocal?: VideoFocalPoint,
): VideoZoomTransform {
  const targetScale = clampVideoZoomScale(nextScale);
  if (targetScale <= VIDEO_ZOOM_MIN_SCALE) {
    return { scale: VIDEO_ZOOM_MIN_SCALE, tx: 0, ty: 0 };
  }
  const safeCurrentScale = Math.max(VIDEO_ZOOM_MIN_SCALE, current.scale || VIDEO_ZOOM_MIN_SCALE);
  const ratio = targetScale / safeCurrentScale;
  const targetFocal = nextFocal ?? focal;
  const rawTx = targetFocal.x - (focal.x - current.tx) * ratio;
  const rawTy = targetFocal.y - (focal.y - current.ty) * ratio;
  return clampVideoZoomTransform({ scale: targetScale, tx: rawTx, ty: rawTy }, viewport);
}

/** Apply a smooth wheel or trackpad-pinch delta around the cursor focal point. */
export function applyWheelVideoZoom(
  current: VideoZoomTransform,
  deltaY: number,
  isPinchGesture: boolean,
  focal: VideoFocalPoint,
  viewport: VideoViewportSize,
): VideoZoomTransform {
  if (!Number.isFinite(deltaY) || deltaY === 0) return current;
  const clampedDelta = clampNum(deltaY, -240, 240);
  const sensitivity = isPinchGesture ? 0.01 : 0.0024;
  const nextScale = clampVideoZoomScale(current.scale * Math.exp(-clampedDelta * sensitivity));
  if (clampedDelta > 0 && nextScale < VIDEO_ZOOM_SNAP_EPSILON) {
    return { scale: VIDEO_ZOOM_MIN_SCALE, tx: 0, ty: 0 };
  }
  return zoomVideoAtFocalPoint(current, nextScale, focal, viewport);
}

/** Translate an already-zoomed video by `(dx, dy)` while clamping to viewport edges. */
export function panVideoTransform(
  start: VideoZoomTransform,
  dx: number,
  dy: number,
  viewport: VideoViewportSize,
): VideoZoomTransform {
  if (start.scale <= VIDEO_ZOOM_MIN_SCALE) {
    return { scale: VIDEO_ZOOM_MIN_SCALE, tx: 0, ty: 0 };
  }
  return clampVideoZoomTransform(
    {
      scale: start.scale,
      tx: start.tx + (Number.isFinite(dx) ? dx : 0),
      ty: start.ty + (Number.isFinite(dy) ? dy : 0),
    },
    viewport,
  );
}

/** Step zoom to the next or previous preset level around the viewport center. */
export function stepVideoZoom(
  current: VideoZoomTransform,
  direction: "in" | "out",
  viewport: VideoViewportSize,
): VideoZoomTransform {
  const cur = clampVideoZoomScale(current.scale);
  let targetScale: number = cur;
  if (direction === "in") {
    targetScale = VIDEO_ZOOM_STEPS.find((s) => s > cur + 0.05) ?? VIDEO_ZOOM_MAX_SCALE;
  } else {
    const lower = [...VIDEO_ZOOM_STEPS].reverse().find((s) => s < cur - 0.05);
    targetScale = lower ?? VIDEO_ZOOM_MIN_SCALE;
  }
  return zoomVideoAtFocalPoint(current, targetScale, { x: 0, y: 0 }, viewport);
}

/** Toggle between `1×` and `VIDEO_ZOOM_DOUBLE_TAP_SCALE` centered at the tapped point. */
export function toggleDoubleTapVideoZoom(
  current: VideoZoomTransform,
  focal: VideoFocalPoint,
  viewport: VideoViewportSize,
): VideoZoomTransform {
  if (current.scale > 1.05) {
    return { scale: VIDEO_ZOOM_MIN_SCALE, tx: 0, ty: 0 };
  }
  return zoomVideoAtFocalPoint(
    { scale: VIDEO_ZOOM_MIN_SCALE, tx: 0, ty: 0 },
    VIDEO_ZOOM_DOUBLE_TAP_SCALE,
    focal,
    viewport,
  );
}

/** Format zoom factor for HUD pills (e.g. `1×`, `1.5×`, `2.5×`, `8×`). */
export function formatVideoZoomScale(scale: number): string {
  const safe = clampVideoZoomScale(scale);
  const rounded = Math.round(safe * 10) / 10;
  return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)}×`;
}
