export const UPDATE_BUBBLE_PILL_WIDTH = 160;
export const UPDATE_BUBBLE_PILL_HEIGHT = 40;
export const UPDATE_BUBBLE_ORB_SIZE = 52;
export const UPDATE_BUBBLE_EXIT_GHOST_MS = 190;
export const UPDATE_BUBBLE_IMPULSE_MS = 560;

export type UpdateBubbleStage =
  | "pill"
  | "downloading"
  | "verifying"
  | "ready"
  | "deferred"
  | "installing"
  | "error";

export type UpdateBubbleTransitionKind =
  | "enter"
  | "pill-to-orb"
  | "orb-to-pill"
  | "to-verifying"
  | "to-ready"
  | "to-deferred"
  | "to-installing"
  | "to-error"
  | "retry"
  | "none";

export interface UpdateBubbleDimensions {
  width: number;
  height: number;
}

export interface UpdateBubbleAnchorPos {
  x: number;
  y: number;
}

export interface AnchoredMorphParams {
  pos: UpdateBubbleAnchorPos;
  prevWidth: number;
  prevHeight: number;
  nextWidth: number;
  nextHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  margin: number;
  bottomMargin?: number;
}

export function resolveDesktopUpdateBubbleStage(
  status: string,
  deferredInstall?: boolean,
): UpdateBubbleStage | null {
  switch (status) {
    case "available":
      return "pill";
    case "downloading":
      return "downloading";
    case "verifying":
      return "verifying";
    case "downloaded":
      return deferredInstall ? "deferred" : "ready";
    case "installing":
      return "installing";
    case "error":
      return "error";
    default:
      return null;
  }
}

export function resolveWebUpdateBubbleStage(status: string): UpdateBubbleStage | null {
  switch (status) {
    case "updating":
      return "verifying";
    case "deferred":
      return "deferred";
    case "loop_blocked":
      return "ready";
    default:
      return null;
  }
}

export function resolveMobileUpdateBubbleStage(
  phase: string,
  deferredInstall?: boolean,
): UpdateBubbleStage | null {
  switch (phase) {
    case "available":
      return "pill";
    case "downloading":
      return "downloading";
    case "ready":
    case "permission_needed":
      return deferredInstall ? "deferred" : "ready";
    case "error":
      return "error";
    default:
      return null;
  }
}

export function getUpdateBubbleDimensions(stage: UpdateBubbleStage): UpdateBubbleDimensions {
  if (stage === "pill") {
    return { width: UPDATE_BUBBLE_PILL_WIDTH, height: UPDATE_BUBBLE_PILL_HEIGHT };
  }
  return { width: UPDATE_BUBBLE_ORB_SIZE, height: UPDATE_BUBBLE_ORB_SIZE };
}

export function resolveUpdateBubbleTransition(
  prev: UpdateBubbleStage | null,
  next: UpdateBubbleStage,
): UpdateBubbleTransitionKind {
  if (prev === null) return "enter";
  if (prev === next) return "none";
  if (next === "error") return "to-error";
  if (next === "ready") return "to-ready";
  if (next === "deferred") return "to-deferred";
  if (next === "installing") return "to-installing";
  if (next === "verifying") return "to-verifying";
  if (next === "pill") return "orb-to-pill";
  return prev === "pill" ? "pill-to-orb" : "retry";
}

export function shouldTriggerUpdateBubbleCelebration(kind: UpdateBubbleTransitionKind): boolean {
  return kind === "to-ready" || kind === "to-deferred";
}

export function shouldTriggerUpdateBubbleErrorShake(kind: UpdateBubbleTransitionKind): boolean {
  return kind === "to-error";
}

/**
 * Keeps a floating pill/orb anchored to its nearest horizontal edge (right edge when on
 * the right half so the pill collapses directly into its download button) and vertically
 * centered while morphing dimensions, clamped inside the viewport bounds.
 */
export function computeAnchoredMorphPosition({
  pos,
  prevWidth,
  prevHeight,
  nextWidth,
  nextHeight,
  viewportWidth,
  viewportHeight,
  margin,
  bottomMargin,
}: AnchoredMorphParams): UpdateBubbleAnchorPos {
  const effectiveBottom = bottomMargin ?? margin;
  const maxX = Math.max(margin, viewportWidth - nextWidth - margin);
  const maxY = Math.max(margin, viewportHeight - nextHeight - effectiveBottom);

  const centerX = pos.x + prevWidth / 2;
  const rawX = centerX >= viewportWidth / 2 ? pos.x + (prevWidth - nextWidth) : pos.x;
  const rawY = pos.y + (prevHeight - nextHeight) / 2;

  return {
    x: Math.max(margin, Math.min(maxX, Math.round(rawX))),
    y: Math.max(margin, Math.min(maxY, Math.round(rawY))),
  };
}
