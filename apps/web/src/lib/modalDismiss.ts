import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useModalA11y } from "./useModalA11y";

export const BACKDROP_DRAG_TOLERANCE_PX = 8;

export interface BackdropPointerStart {
  x: number;
  y: number;
  dismissSeq: number;
}

export interface BackdropPointerEventLike {
  target: unknown;
  currentTarget: unknown;
  button?: number;
  clientX: number;
  clientY: number;
  defaultPrevented?: boolean;
  timeStamp?: number;
}

let overlayDismissSeq = 0;
let lastDismissedEventTimeStamp: number | null = null;

/**
 * Called by popovers (`useDismissible`) and context menus (`ContextMenuSurface`)
 * when an outside press dismisses them, so the same click does not also close
 * an enclosing modal dialog.
 */
export function markOverlayDismissed(eventTimeStamp?: number): void {
  overlayDismissSeq += 1;
  if (typeof eventTimeStamp === "number" && Number.isFinite(eventTimeStamp)) {
    lastDismissedEventTimeStamp = eventTimeStamp;
  }
}

export function resetOverlayDismissStateForTest(): void {
  overlayDismissSeq = 0;
  lastDismissedEventTimeStamp = null;
}

function isTimeStampConsumedByOverlay(timeStamp?: number): boolean {
  return (
    typeof timeStamp === "number" &&
    lastDismissedEventTimeStamp !== null &&
    timeStamp === lastDismissedEventTimeStamp
  );
}

/**
 * Pure state machine ensuring modal backdrop clicks only dismiss when the user
 * intentionally pressed AND released the primary button directly on the backdrop
 * scrim without dragging, selecting text out of the dialog, or dismissing an
 * inner popover/context menu on the same gesture.
 */
export class BackdropDismissTracker {
  private armed: BackdropPointerStart | null = null;

  handlePointerDown(e: BackdropPointerEventLike, enabled: boolean): void {
    this.armed = null;
    if (!enabled || e.defaultPrevented) return;
    if (e.target !== e.currentTarget) return;
    if (typeof e.button === "number" && e.button !== 0) return;
    if (isTimeStampConsumedByOverlay(e.timeStamp)) return;
    this.armed = {
      x: e.clientX,
      y: e.clientY,
      dismissSeq: overlayDismissSeq,
    };
  }

  handlePointerUp(e: BackdropPointerEventLike): void {
    if (!this.armed) return;
    if (e.target !== e.currentTarget) {
      this.armed = null;
    }
  }

  handleClick(e: BackdropPointerEventLike, enabled: boolean): boolean {
    const start = this.armed;
    this.armed = null;
    if (!enabled || e.defaultPrevented || !start) return false;
    if (e.target !== e.currentTarget) return false;
    if (overlayDismissSeq !== start.dismissSeq) return false;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > BACKDROP_DRAG_TOLERANCE_PX) {
      return false;
    }
    return true;
  }

  reset(): void {
    this.armed = null;
  }
}

export interface UseBackdropCloseOptions {
  open: boolean;
  enabled?: boolean;
  onClose: () => void;
}

export function useBackdropClose({ open, enabled = true, onClose }: UseBackdropCloseOptions) {
  const trackerRef = useRef<BackdropDismissTracker | null>(null);
  if (!trackerRef.current) {
    trackerRef.current = new BackdropDismissTracker();
  }
  const latestRef = useRef({ enabled, onClose });
  latestRef.current = { enabled, onClose };

  useEffect(() => {
    if (!open) {
      trackerRef.current?.reset();
      return;
    }
    const handleWindowBlur = () => trackerRef.current?.reset();
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("blur", handleWindowBlur);
      trackerRef.current?.reset();
    };
  }, [open]);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    trackerRef.current?.handlePointerDown(
      {
        target: e.target,
        currentTarget: e.currentTarget,
        button: e.button,
        clientX: e.clientX,
        clientY: e.clientY,
        defaultPrevented: e.defaultPrevented,
        timeStamp: e.nativeEvent.timeStamp,
      },
      latestRef.current.enabled,
    );
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLElement>) => {
    trackerRef.current?.handlePointerUp({
      target: e.target,
      currentTarget: e.currentTarget,
      button: e.button,
      clientX: e.clientX,
      clientY: e.clientY,
      defaultPrevented: e.defaultPrevented,
      timeStamp: e.nativeEvent.timeStamp,
    });
  }, []);

  const onPointerCancel = useCallback(() => {
    trackerRef.current?.reset();
  }, []);

  const onClick = useCallback((e: React.MouseEvent<HTMLElement>) => {
    const shouldClose = trackerRef.current?.handleClick(
      {
        target: e.target,
        currentTarget: e.currentTarget,
        button: e.button,
        clientX: e.clientX,
        clientY: e.clientY,
        defaultPrevented: e.defaultPrevented,
        timeStamp: e.nativeEvent.timeStamp,
      },
      latestRef.current.enabled,
    );
    if (shouldClose) latestRef.current.onClose();
  }, []);

  return { onPointerDown, onPointerUp, onPointerCancel, onClick };
}

interface UseModalCloseGuardOptions {
  open: boolean;
  dirty: boolean;
  disabled?: boolean;
  onClose: () => void;
}

interface ModalCloseGuardState {
  confirmOpen: boolean;
  requestClose: () => void;
  cancelClose: () => void;
  confirmDiscard: () => void;
}

function useModalCloseGuard({
  open,
  dirty,
  disabled = false,
  onClose,
}: UseModalCloseGuardOptions): ModalCloseGuardState {
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (!open || !dirty) setConfirmOpen(false);
  }, [open, dirty]);

  const requestClose = useCallback(() => {
    if (disabled) return;
    if (dirty) {
      setConfirmOpen(true);
      return;
    }
    onClose();
  }, [disabled, dirty, onClose]);

  const cancelClose = useCallback(() => {
    setConfirmOpen(false);
  }, []);

  const confirmDiscard = useCallback(() => {
    setConfirmOpen(false);
    onClose();
  }, [onClose]);

  return { confirmOpen, requestClose, cancelClose, confirmDiscard };
}

/**
 * Captures a baseline signature after `useLayoutEffect` form initialization
 * completes when a modal opens, then reports `true` whenever the current form
 * signature differs from that baseline.
 */
export function useLayoutDirtySnapshot(
  open: boolean,
  resetKey: string,
  signature: string,
): boolean {
  const baselineRef = useRef<{ key: string; sig: string } | null>(null);
  const latestSigRef = useRef(signature);
  latestSigRef.current = signature;

  useEffect(() => {
    if (!open) {
      baselineRef.current = null;
      return;
    }
    baselineRef.current = { key: resetKey, sig: latestSigRef.current };
  }, [open, resetKey]);

  if (!open || baselineRef.current === null || baselineRef.current.key !== resetKey) {
    return false;
  }
  return signature !== baselineRef.current.sig;
}

export interface UseGuardedModalOptions {
  open: boolean;
  dirty: boolean;
  disabled?: boolean;
  onClose: () => void;
  containerRef: RefObject<HTMLElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

export function useGuardedModal({
  open,
  dirty,
  disabled = false,
  onClose,
  containerRef,
  initialFocusRef,
}: UseGuardedModalOptions) {
  const guard = useModalCloseGuard({ open, dirty, disabled, onClose });
  useModalA11y({ open, onClose: guard.requestClose, containerRef, initialFocusRef, disabled });
  const backdropHandlers = useBackdropClose({
    open,
    enabled: !disabled,
    onClose: guard.requestClose,
  });
  return { ...guard, backdropHandlers };
}
