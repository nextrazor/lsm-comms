export interface TilePopoverAnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface TilePopoverCoords {
  left: number;
  top: number;
}

/**
 * Computes viewport-clamped `position: fixed` coordinates for a participant tile's
 * sound settings popover so it never clips inside `overflow-hidden` cards or scrollable side strips.
 */
export function computeTilePopoverPosition(
  anchor: TilePopoverAnchorRect,
  popoverWidth: number,
  popoverHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
  gap = 6,
): TilePopoverCoords {
  const safeW = Math.max(0, Number.isFinite(popoverWidth) ? popoverWidth : 0);
  const safeH = Math.max(0, Number.isFinite(popoverHeight) ? popoverHeight : 0);
  const vw = Math.max(margin * 2, Number.isFinite(viewportWidth) ? viewportWidth : 0);
  const vh = Math.max(margin * 2, Number.isFinite(viewportHeight) ? viewportHeight : 0);

  const maxLeft = Math.max(margin, vw - safeW - margin);
  const preferredLeft = anchor.right - safeW;
  const left = Math.min(maxLeft, Math.max(margin, Math.round(preferredLeft)));

  const belowTop = anchor.bottom + gap;
  const aboveTop = anchor.top - gap - safeH;
  const fitsBelow = belowTop + safeH <= vh - margin;
  const fitsAbove = aboveTop >= margin;

  let rawTop: number;
  if (fitsBelow) {
    rawTop = belowTop;
  } else if (fitsAbove) {
    rawTop = aboveTop;
  } else {
    const spaceBelow = vh - margin - belowTop;
    const spaceAbove = anchor.top - gap - margin;
    rawTop = spaceAbove > spaceBelow ? aboveTop : belowTop;
  }

  const maxTop = Math.max(margin, vh - safeH - margin);
  const top = Math.min(maxTop, Math.max(margin, Math.round(rawTop)));
  return { left, top };
}
