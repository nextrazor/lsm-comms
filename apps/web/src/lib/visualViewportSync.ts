import { useEffect } from "react";

export interface VisualViewportInput {
  innerHeight: number;
  vvHeight: number;
  vvOffsetTop: number;
  vvScale: number;
  isCoarsePointer: boolean;
}

export interface VisualViewportState {
  cssHeightPx: number | null;
  keyboardOpen: boolean;
  shouldResetScroll: boolean;
}

const KEYBOARD_OPEN_DELTA_PX = 100;
const MIN_VIEWPORT_HEIGHT_PX = 200;
const PINCH_ZOOM_THRESHOLD = 1.02;

/**
 * Computes mobile viewport CSS overrides from `window.visualViewport` metrics.
 * On iOS Safari / PWA and Android WebViews that ignore `interactive-widget=resizes-content`,
 * `100dvh` does not shrink when the soft keyboard opens — syncing `--lsm-vh` to
 * `visualViewport.height` keeps chat composers and modals visible above the keyboard.
 */
export function computeVisualViewportState(input: VisualViewportInput): VisualViewportState {
  const { innerHeight, vvHeight, vvOffsetTop, vvScale, isCoarsePointer } = input;
  if (
    !Number.isFinite(innerHeight) ||
    !Number.isFinite(vvHeight) ||
    vvHeight < MIN_VIEWPORT_HEIGHT_PX
  ) {
    return { cssHeightPx: null, keyboardOpen: false, shouldResetScroll: false };
  }
  if (Number.isFinite(vvScale) && vvScale > PINCH_ZOOM_THRESHOLD) {
    return { cssHeightPx: null, keyboardOpen: false, shouldResetScroll: false };
  }

  const keyboardDelta = innerHeight - vvHeight;
  const keyboardOpen = keyboardDelta >= KEYBOARD_OPEN_DELTA_PX;
  const shouldSyncHeight = keyboardOpen || (isCoarsePointer && Math.abs(keyboardDelta) > 2);

  return {
    cssHeightPx: shouldSyncHeight ? Math.round(vvHeight) : null,
    keyboardOpen,
    shouldResetScroll: keyboardOpen && Number.isFinite(vvOffsetTop) && vvOffsetTop > 0,
  };
}

/**
 * Keeps `--lsm-vh` and `data-keyboard-open` synced to `window.visualViewport`
 * so mobile browsers never hide inputs beneath the virtual keyboard.
 */
export function useVisualViewportSync(): void {
  useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) return;
    const vv = window.visualViewport;
    const root = document.documentElement;
    const coarseMq =
      typeof window.matchMedia === "function" ? window.matchMedia("(pointer: coarse)") : null;

    let rafId = 0;

    const sync = () => {
      rafId = 0;
      const state = computeVisualViewportState({
        innerHeight: window.innerHeight,
        vvHeight: vv.height,
        vvOffsetTop: vv.offsetTop,
        vvScale: vv.scale,
        isCoarsePointer: Boolean(coarseMq?.matches),
      });

      if (state.cssHeightPx !== null) {
        root.style.setProperty("--lsm-vh", `${state.cssHeightPx}px`);
        root.dataset.lsmVhActive = "true";
      } else {
        root.style.removeProperty("--lsm-vh");
        delete root.dataset.lsmVhActive;
      }

      if (state.keyboardOpen) {
        root.dataset.keyboardOpen = "true";
        if (state.shouldResetScroll) {
          window.scrollTo(0, 0);
        }
      } else {
        delete root.dataset.keyboardOpen;
      }
    };

    const scheduleSync = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(sync);
    };

    sync();
    vv.addEventListener("resize", scheduleSync);
    vv.addEventListener("scroll", scheduleSync);
    window.addEventListener("resize", scheduleSync);
    window.addEventListener("orientationchange", scheduleSync);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      vv.removeEventListener("resize", scheduleSync);
      vv.removeEventListener("scroll", scheduleSync);
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("orientationchange", scheduleSync);
      root.style.removeProperty("--lsm-vh");
      delete root.dataset.lsmVhActive;
      delete root.dataset.keyboardOpen;
    };
  }, []);
}
