import assert from "node:assert/strict";
import test from "node:test";
import {
  applyWheelVideoZoom,
  clampVideoZoomScale,
  computeVideoPanBounds,
  formatVideoZoomScale,
  IDENTITY_VIDEO_ZOOM,
  panVideoTransform,
  stepVideoZoom,
  toggleDoubleTapVideoZoom,
  VIDEO_ZOOM_MAX_SCALE,
  VIDEO_ZOOM_MIN_SCALE,
  zoomVideoAtFocalPoint,
} from "../src/video-zoom.js";

test("video-zoom clamps scale, pan bounds, and keeps focal point stationary", () => {
  assert.equal(clampVideoZoomScale(0.2), VIDEO_ZOOM_MIN_SCALE);
  assert.equal(clampVideoZoomScale(15), VIDEO_ZOOM_MAX_SCALE);
  assert.equal(clampVideoZoomScale(Number.NaN), VIDEO_ZOOM_MIN_SCALE);

  const viewport = { width: 1000, height: 600 };
  assert.deepEqual(computeVideoPanBounds(1, viewport), { maxX: 0, maxY: 0 });
  assert.deepEqual(computeVideoPanBounds(3, viewport), { maxX: 1000, maxY: 600 });

  // Focal point at (100, -50) zoomed from 1x to 3x must still map (pX, pY) -> (100, -50)
  const focal = { x: 100, y: -50 };
  const zoomed = zoomVideoAtFocalPoint(IDENTITY_VIDEO_ZOOM, 3, focal, viewport);
  assert.equal(zoomed.scale, 3);
  assert.equal(zoomed.tx, -200);
  assert.equal(zoomed.ty, 100);

  // Pinch tracking midpoint movement from (100, -50) to (140, -10) while scaling 1x -> 2x
  const pinched = zoomVideoAtFocalPoint(IDENTITY_VIDEO_ZOOM, 2, focal, viewport, {
    x: 140,
    y: -10,
  });
  assert.equal(pinched.scale, 2);
  assert.equal(pinched.tx, -60);
  assert.equal(pinched.ty, 90);
});

test("video-zoom handles mouse wheel, trackpad pinch, pan clamping, steps, double tap, and formatting", () => {
  const viewport = { width: 800, height: 400 };
  const wIn = applyWheelVideoZoom(IDENTITY_VIDEO_ZOOM, -120, false, { x: 0, y: 0 }, viewport);
  assert.ok(wIn.scale > 1.2 && wIn.scale < 2);

  // Trackpad pinch (ctrlKey=true) zooms smoothly and snaps back to 1x when close to 1
  const pinchIn = applyWheelVideoZoom(IDENTITY_VIDEO_ZOOM, -80, true, { x: 50, y: 20 }, viewport);
  assert.ok(pinchIn.scale > 2);
  const nearOne = applyWheelVideoZoom(
    { scale: 1.05, tx: 10, ty: 5 },
    10,
    true,
    { x: 0, y: 0 },
    viewport,
  );
  assert.deepEqual(nearOne, IDENTITY_VIDEO_ZOOM);

  // Pan clamps within viewport bounds
  const panned = panVideoTransform({ scale: 2, tx: 0, ty: 0 }, 9999, -9999, viewport);
  assert.deepEqual(panned, { scale: 2, tx: 400, ty: -200 });
  assert.deepEqual(panVideoTransform(IDENTITY_VIDEO_ZOOM, 50, 50, viewport), IDENTITY_VIDEO_ZOOM);

  // Steps & double-tap toggle up to 8x
  let cur = IDENTITY_VIDEO_ZOOM;
  for (let i = 0; i < 8; i += 1) cur = stepVideoZoom(cur, "in", viewport);
  assert.equal(cur.scale, VIDEO_ZOOM_MAX_SCALE);
  assert.equal(formatVideoZoomScale(cur.scale), "8×");
  const steppedDown = stepVideoZoom(cur, "out", viewport);
  assert.equal(steppedDown.scale, 6);

  const dtIn = toggleDoubleTapVideoZoom(IDENTITY_VIDEO_ZOOM, { x: 100, y: 50 }, viewport);
  assert.equal(dtIn.scale, 2.5);
  assert.equal(formatVideoZoomScale(dtIn.scale), "2.5×");
  assert.deepEqual(toggleDoubleTapVideoZoom(dtIn, { x: 0, y: 0 }, viewport), IDENTITY_VIDEO_ZOOM);
});
