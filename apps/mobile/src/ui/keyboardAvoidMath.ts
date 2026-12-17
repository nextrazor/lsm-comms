export interface KeyboardAvoidMetrics {
  containerY: number;
  containerHeight: number;
  keyboardScreenY: number;
  keyboardHeight: number;
  screenHeight: number;
  bottomInset: number;
  extraOffset?: number;
}

export interface KeyboardFrameLike {
  height: number;
  screenY: number;
}

const MIN_VISIBLE_CONTENT_HEIGHT = 80;
const STALE_SCREEN_Y_EPSILON = 10;

/**
 * Returns true when a keyboard frame actually represents a hidden or dismissed
 * soft keyboard (e.g., iOS `keyboardWillChangeFrame` animating off-screen where
 * `screenY >= screenHeight - 10` while `height` is still > 0).
 */
export function isKeyboardFrameHidden(
  frame: KeyboardFrameLike | null | undefined,
  screenHeight: number,
  isIos: boolean,
): boolean {
  if (!frame || !Number.isFinite(frame.height) || frame.height <= 0) {
    return true;
  }
  if (
    isIos &&
    Number.isFinite(frame.screenY) &&
    Number.isFinite(screenHeight) &&
    screenHeight > 0 &&
    frame.screenY >= screenHeight - STALE_SCREEN_Y_EPSILON
  ) {
    return true;
  }
  return false;
}

/**
 * Reconciles `Keyboard.isVisible()` and `Keyboard.metrics()` after app foregrounding,
 * native pickers closing, or orientation changes. Returns `null` when hidden.
 */
export function reconcileKeyboardFrame(
  isVisible: boolean,
  metrics: KeyboardFrameLike | null | undefined,
  screenHeight: number,
  isIos: boolean,
): KeyboardFrameLike | null {
  if (!isVisible || !metrics) return null;
  if (isKeyboardFrameHidden(metrics, screenHeight, isIos)) return null;
  return { height: metrics.height, screenY: metrics.screenY };
}

/**
 * Computes exact bottom padding needed so a container's bottom edge sits flush
 * above the soft keyboard on iOS, Android <=14 (adjustResize), and Android 15+
 * (enforced edge-to-edge where adjustResize does not shrink the root view).
 *
 * Uses window coordinates (`measureInWindow`) so nested screens (inside Modals,
 * SafeAreaViews, or banners) avoid keyboard overlap without double-padding.
 */
export function computeKeyboardAvoidPadding(metrics: KeyboardAvoidMetrics): number {
  const {
    containerY,
    containerHeight,
    keyboardScreenY,
    keyboardHeight,
    screenHeight,
    bottomInset,
    extraOffset = 0,
  } = metrics;

  if (!Number.isFinite(keyboardHeight) || keyboardHeight <= 0) {
    return 0;
  }

  // Some Android ROMs leave mVisibleViewArea.bottom equal to screenHeight even
  // when WindowInsetsCompat.Type.ime() reports a valid keyboard height.
  const hasValidScreenY =
    Number.isFinite(keyboardScreenY) &&
    keyboardScreenY > 0 &&
    (screenHeight <= 0 || keyboardScreenY < screenHeight - STALE_SCREEN_Y_EPSILON);

  const effectiveKeyboardTop = hasValidScreenY
    ? keyboardScreenY
    : Math.max(0, screenHeight - bottomInset - keyboardHeight);

  if (Number.isFinite(containerHeight) && containerHeight > 0) {
    const containerBottom = containerY + containerHeight;
    const overlap = containerBottom - effectiveKeyboardTop + extraOffset;
    if (overlap <= 0) return 0;
    const maxAllowed =
      containerHeight > MIN_VISIBLE_CONTENT_HEIGHT
        ? containerHeight - MIN_VISIBLE_CONTENT_HEIGHT
        : containerHeight;
    return Math.round(Math.min(overlap, maxAllowed));
  }

  const fallback = keyboardHeight - bottomInset + extraOffset;
  return fallback > 0 ? Math.round(fallback) : 0;
}

export function canSubmitInputText(text: string, disabled?: boolean): boolean {
  return !disabled && text.trim().length > 0;
}
