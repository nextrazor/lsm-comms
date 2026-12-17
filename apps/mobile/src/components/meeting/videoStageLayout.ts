/** Width of the right-hand vertical participant filmstrip during a mobile meeting. */
export function computeSideStripWidth(viewportWidth: number): number {
  return viewportWidth >= 600 ? 136 : 96;
}

/** Height of each participant tile inside the vertical side strip. */
export function computeSideStripTileHeight(viewportWidth: number): number {
  return viewportWidth >= 600 ? 96 : 82;
}

/** Whether the side participant strip should be rendered in screen-share or speaker mode. */
export function shouldShowSideStrip(opts: {
  participantCount: number;
  stripHidden: boolean;
  screenFullscreen: boolean;
  isMainZoomed: boolean;
}): boolean {
  if (opts.participantCount <= 0) return false;
  if (opts.stripHidden || opts.screenFullscreen || opts.isMainZoomed) return false;
  return true;
}

/** Whether the floating expand tab should be shown when the user hid the side strip. */
export function shouldShowExpandStripTab(opts: {
  participantCount: number;
  stripHidden: boolean;
  screenFullscreen: boolean;
  isMainZoomed: boolean;
}): boolean {
  if (opts.participantCount <= 0) return false;
  if (!opts.stripHidden || opts.screenFullscreen || opts.isMainZoomed) return false;
  return true;
}
