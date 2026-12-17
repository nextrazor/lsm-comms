import {
  buildAuthAssetUrl,
  type ChatMessageDTO,
  isRedundantAttachmentCaption,
} from "@lsm/shared/client";

export interface LightboxMediaItem {
  url: string;
  title: string;
  caption?: string | null;
  senderName?: string | null;
  createdAt?: string | null;
}

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface PanBounds {
  maxX: number;
  maxY: number;
}

export interface ZoomTransform {
  scale: number;
  tx: number;
  ty: number;
}

export const LIGHTBOX_MIN_SCALE = 1;
export const LIGHTBOX_MAX_SCALE = 4;
export const LIGHTBOX_DOUBLE_TAP_SCALE = 2.5;
const LIGHTBOX_CHROME_VERTICAL_RESERVE = 152;
const LIGHTBOX_ZOOM_STEPS = [1, 2, 3, 4] as const;

/** Distance between first two active touch points for pinch zoom tracking. */
export function computeTouchDistance(
  touches: ReadonlyArray<{ pageX: number; pageY: number }>,
): number {
  const a = touches[0];
  const b = touches[1];
  if (!a || !b) return 0;
  return Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
}

/** Subtracts fixed top/bottom chrome heights so 1x fit leaves top & bottom edges unobstructed. */
export function computeChromeSafeHeight(
  stageH: number,
  reserve = LIGHTBOX_CHROME_VERTICAL_RESERVE,
): number {
  return Math.max(120, Math.round(stageH - reserve));
}

/** Steps zoom cleanly between `[1, 2, 3, 4]` clamped to `[LIGHTBOX_MIN_SCALE, LIGHTBOX_MAX_SCALE]`. */
export function computeSteppedZoomScale(currentScale: number, delta: -1 | 1): number {
  const s = Math.max(LIGHTBOX_MIN_SCALE, Math.min(LIGHTBOX_MAX_SCALE, currentScale));
  if (delta > 0) {
    return LIGHTBOX_ZOOM_STEPS.find((step) => step > s + 0.08) ?? LIGHTBOX_MAX_SCALE;
  }
  const reversed = [...LIGHTBOX_ZOOM_STEPS].reverse();
  return reversed.find((step) => step < s - 0.08) ?? LIGHTBOX_MIN_SCALE;
}

/** Computes aspect-fitted image box inside the viewport without distortion. */
export function computeFittedImageSize(
  naturalW: number,
  naturalH: number,
  viewportW: number,
  viewportH: number,
): ImageDimensions {
  const safeVw = Math.max(1, viewportW);
  const safeVh = Math.max(1, viewportH);
  if (!Number.isFinite(naturalW) || !Number.isFinite(naturalH) || naturalW <= 0 || naturalH <= 0) {
    return { width: safeVw, height: safeVh };
  }
  const ratio = Math.min(safeVw / naturalW, safeVh / naturalH);
  return {
    width: Math.max(1, Math.round(naturalW * ratio)),
    height: Math.max(1, Math.round(naturalH * ratio)),
  };
}

/**
 * Computes symmetrical horizontal and vertical pan bounds for a scaled image centered
 * inside `(viewportW, viewportH)`. Both axes expand independently once the scaled image
 * exceeds the viewport on that axis, so tall portrait images pan cleanly to top & bottom.
 */
export function computePanBounds(
  baseW: number,
  baseH: number,
  viewportW: number,
  viewportH: number,
  scale: number,
): PanBounds {
  const safeScale = Math.max(LIGHTBOX_MIN_SCALE, scale);
  return {
    maxX: Math.max(0, (Math.max(0, baseW) * safeScale - Math.max(0, viewportW)) / 2),
    maxY: Math.max(0, (Math.max(0, baseH) * safeScale - Math.max(0, viewportH)) / 2),
  };
}

/** Clamps 2D pan offset within `[-maxX, maxX]` and `[-maxY, maxY]`. */
export function clampPanOffset(
  tx: number,
  ty: number,
  bounds: PanBounds,
): { tx: number; ty: number } {
  const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
  return {
    tx: clamp(Number.isFinite(tx) ? tx : 0, bounds.maxX),
    ty: clamp(Number.isFinite(ty) ? ty : 0, bounds.maxY),
  };
}

/** Computes double-tap target transform centered on `(tapX, tapY)` in viewport coordinates. */
export function computeDoubleTapZoomTarget(
  tapX: number,
  tapY: number,
  baseW: number,
  baseH: number,
  viewportW: number,
  viewportH: number,
  currentScale: number,
  targetZoomScale = LIGHTBOX_DOUBLE_TAP_SCALE,
): ZoomTransform {
  if (currentScale > 1.05) {
    return { scale: LIGHTBOX_MIN_SCALE, tx: 0, ty: 0 };
  }
  const nextScale = Math.max(LIGHTBOX_MIN_SCALE, Math.min(LIGHTBOX_MAX_SCALE, targetZoomScale));
  const cx = viewportW / 2;
  const cy = viewportH / 2;
  const rawTx = (cx - tapX) * (nextScale - 1);
  const rawTy = (cy - tapY) * (nextScale - 1);
  const clamped = clampPanOffset(
    rawTx,
    rawTy,
    computePanBounds(baseW, baseH, viewportW, viewportH, nextScale),
  );
  return { scale: nextScale, tx: clamped.tx, ty: clamped.ty };
}

/** Computes cross-platform pinch-to-zoom scale & clamped pan transform. */
export function computePinchTransform(
  startScale: number,
  startTx: number,
  startTy: number,
  startDist: number,
  curDist: number,
  baseW: number,
  baseH: number,
  viewportW: number,
  viewportH: number,
): ZoomTransform {
  if (!Number.isFinite(startDist) || startDist <= 0 || !Number.isFinite(curDist) || curDist <= 0) {
    const clamped = clampPanOffset(
      startTx,
      startTy,
      computePanBounds(baseW, baseH, viewportW, viewportH, startScale),
    );
    return { scale: startScale, ...clamped };
  }
  const rawScale = startScale * (curDist / startDist);
  const scale = Math.max(LIGHTBOX_MIN_SCALE, Math.min(LIGHTBOX_MAX_SCALE, rawScale));
  if (scale <= 1.01) {
    return { scale: LIGHTBOX_MIN_SCALE, tx: 0, ty: 0 };
  }
  const ratio = startScale > 0 ? scale / startScale : 1;
  const clamped = clampPanOffset(
    startTx * ratio,
    startTy * ratio,
    computePanBounds(baseW, baseH, viewportW, viewportH, scale),
  );
  return { scale, ...clamped };
}

/** Collects all non-deleted image attachments in chronological feed order for swipe gallery. */
export function collectFeedImageItems(
  messages: readonly ChatMessageDTO[],
  serverUrl: string,
  token: string,
): LightboxMediaItem[] {
  const items: LightboxMediaItem[] = [];
  for (const msg of messages) {
    if (msg.deletedAt || !msg.attachments?.length) continue;
    const rawCaption = msg.content?.trim() || null;
    const caption = rawCaption && !isRedundantAttachmentCaption(msg) ? rawCaption : null;
    for (const att of msg.attachments) {
      if (att.kind !== "image") continue;
      items.push({
        url: buildAuthAssetUrl(serverUrl, att.url, token),
        title: att.fileName,
        caption,
        senderName: msg.senderName,
        createdAt: msg.createdAt,
      });
    }
  }
  return items;
}

export function resolveLightboxOpenTarget(
  clickedUrl: string,
  clickedTitle: string,
  gallery: readonly LightboxMediaItem[],
): { items: LightboxMediaItem[]; initialIndex: number } {
  const idx = gallery.findIndex((item) => item.url === clickedUrl);
  if (idx >= 0) {
    return { items: [...gallery], initialIndex: idx };
  }
  return {
    items: [{ url: clickedUrl, title: clickedTitle }],
    initialIndex: 0,
  };
}

/** Hides the lightbox caption/gallery footer when zoomed in so zoomed pixels stay unobstructed. */
export function shouldShowLightboxBottomBar(opts: {
  chromeVisible: boolean;
  zoomed: boolean;
  hasCaption: boolean;
  totalCount: number;
}): boolean {
  return Boolean(opts.chromeVisible && !opts.zoomed && (opts.hasCaption || opts.totalCount > 1));
}
