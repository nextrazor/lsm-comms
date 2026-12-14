import { type RefObject, useEffect, useId, useRef } from "react";
import { BackPriority, webBackManager } from "./mobileBackNav";

const modalStack: string[] = [];
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(",");

function isElementVisible(el: HTMLElement): boolean {
  if (el.closest('[aria-hidden="true"], [inert]')) return false;
  const style = window.getComputedStyle(el);
  return (
    style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0
  );
}

const getFocusableElements = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("disabled") && isElementVisible(el),
  );

function pushModalToStack(id: string): void {
  const idx = modalStack.indexOf(id);
  if (idx !== -1) modalStack.splice(idx, 1);
  modalStack.push(id);
}
function removeModalFromStack(id: string): void {
  const idx = modalStack.indexOf(id);
  if (idx !== -1) modalStack.splice(idx, 1);
}

const isTopmostModal = (id: string) =>
  modalStack.length > 0 && modalStack[modalStack.length - 1] === id;
export const getOpenModalCount = () => modalStack.length;

export interface UseModalA11yOptions {
  open: boolean;
  onClose: () => void;
  containerRef?: RefObject<HTMLElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
  disabled?: boolean;
  trapFocus?: boolean;
  restoreFocus?: boolean;
  id?: string;
}

export function useModalA11y({
  open,
  onClose,
  containerRef,
  initialFocusRef,
  disabled = false,
  trapFocus = true,
  restoreFocus = true,
  id,
}: UseModalA11yOptions): { modalId: string } {
  const generatedId = useId();
  const modalId = id ?? generatedId;
  const refs = useRef({
    onClose,
    disabled,
    trapFocus,
    restoreFocus,
    containerRef,
    initialFocusRef,
  });
  refs.current = { onClose, disabled, trapFocus, restoreFocus, containerRef, initialFocusRef };

  useEffect(() => {
    if (!open || typeof window === "undefined" || typeof document === "undefined") return;
    const prevActive =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pushModalToStack(modalId);

    const focusContainer = (container: HTMLElement) => {
      if (!container.hasAttribute("tabindex")) container.setAttribute("tabindex", "-1");
      container.focus({ preventScroll: true });
    };

    const rafId = window.requestAnimationFrame(() => {
      if (!isTopmostModal(modalId)) return;
      const preferred = refs.current.initialFocusRef?.current;
      if (preferred && isElementVisible(preferred)) {
        if (document.activeElement !== preferred) preferred.focus({ preventScroll: true });
        return;
      }
      const container = refs.current.containerRef?.current;
      if (!container || (document.activeElement && container.contains(document.activeElement)))
        return;
      const focusables = getFocusableElements(container);
      if (focusables.length > 0) focusables[0]!.focus({ preventScroll: true });
      else focusContainer(container);
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostModal(modalId)) return;
      if (event.key === "Escape") {
        if (refs.current.disabled || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        refs.current.onClose();
        return;
      }
      if (event.key === "Tab" && refs.current.trapFocus && !event.defaultPrevented) {
        const container = refs.current.containerRef?.current;
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          event.preventDefault();
          focusContainer(container);
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (!active || !container.contains(active)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus({ preventScroll: true });
          return;
        }
        if (event.shiftKey ? active === first || active === container : active === last) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus({ preventScroll: true });
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    const unregisterBack = webBackManager.register(
      () => {
        if (!isTopmostModal(modalId) || refs.current.disabled) return false;
        refs.current.onClose();
        return true;
      },
      { priority: BackPriority.MODAL },
    );
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", handleKeyDown);
      unregisterBack();
      removeModalFromStack(modalId);
      if (refs.current.restoreFocus && prevActive?.isConnected) {
        const container = refs.current.containerRef?.current;
        const active = document.activeElement;
        if (
          !active ||
          active === document.body ||
          (container ? container.contains(active) : true)
        ) {
          try {
            prevActive.focus({ preventScroll: true });
          } catch {
            /* ignore */
          }
        }
      }
    };
  }, [open, modalId]);

  return { modalId };
}
