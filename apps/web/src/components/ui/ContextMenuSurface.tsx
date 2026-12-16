import { clampContextMenuPosition } from "@lsm/shared/client";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { markOverlayDismissed } from "../../lib/modalDismiss";

export interface ContextMenuPoint {
  x: number;
  y: number;
}

interface ContextMenuSurfaceProps {
  point: ContextMenuPoint;
  onClose: () => void;
  ariaLabel: string;
  testId?: string;
  className?: string;
  /** Touch long-press: dim + blur the page behind the menu and enlarge items to 44px targets. */
  touch?: boolean;
  children: ReactNode;
}

const ITEM_SELECTOR = '[role="menuitem"]:not([disabled])';

/** Only touch long-press menus ignore the trailing synthetic click within 350ms; desktop pointer clicks act at once. */
export function shouldSwallowContextClickCapture(isTouch: boolean, elapsedMs: number): boolean {
  return isTouch && elapsedMs >= 0 && elapsedMs < 350;
}

/** On narrow touch viewports (< 640px), center the long-press menu horizontally for thumb reach. */
export function computeContextMenuLeft(
  clampedLeft: number,
  menuWidth: number,
  viewportWidth: number,
  touch: boolean,
): number {
  return touch && viewportWidth < 640
    ? Math.max(8, Math.round((viewportWidth - menuWidth) / 2))
    : clampedLeft;
}

/**
 * Fixed, portal-mounted Telegram-style menu shell: clamps itself into the viewport, springs in
 * from the pointer, supports Arrow/Home/End navigation and closes on Escape, outside press,
 * page scroll, resize or window blur.
 */
export function ContextMenuSurface({
  point,
  onClose,
  ariaLabel,
  testId,
  className = "",
  touch = false,
  children,
}: ContextMenuSurfaceProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const openedAtRef = useRef(performance.now());
  const touchRef = useRef(touch);
  touchRef.current = touch;

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const vw = window.innerWidth;
    const next = clampContextMenuPosition(
      point.x,
      point.y,
      el.offsetWidth,
      el.offsetHeight,
      vw,
      window.innerHeight,
      8,
    );
    const left = computeContextMenuLeft(next.left, el.offsetWidth, vw, touch);
    setPos((cur) =>
      cur && cur.left === left && cur.top === next.top ? cur : { left, top: next.top },
    );
  }, [point.x, point.y, touch]);

  useLayoutEffect(() => {
    measure();
    ref.current?.focus({ preventScroll: true });
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  useEffect(() => {
    const close = () => onCloseRef.current();
    const inside = (t: EventTarget | null) =>
      t instanceof Node && Boolean(ref.current?.contains(t));
    const swallowClick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (inside(e.target)) return;
      markOverlayDismissed(e.timeStamp);
      // Tapping the dimmed backdrop only dismisses: the trailing click must not hit the chat below.
      if (touchRef.current) {
        document.addEventListener("click", swallowClick, { capture: true, once: true });
        window.setTimeout(() => document.removeEventListener("click", swallowClick, true), 600);
      }
      close();
    };
    const onScroll = (e: Event) => {
      if (!inside(e.target)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []);
    if (items.length === 0) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement as HTMLElement);
    const last = items.length - 1;
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? last
          : e.key === "ArrowDown"
            ? idx < 0 || idx >= last
              ? 0
              : idx + 1
            : idx <= 0
              ? last
              : idx - 1;
    items[next]?.focus();
  };

  return createPortal(
    <>
      {touch && (
        <div aria-hidden="true" className="lsm-context-menu-backdrop animate-lsm-fade-in" />
      )}
      <div
        ref={ref}
        role="menu"
        tabIndex={-1}
        aria-label={ariaLabel}
        data-testid={testId}
        data-ui-popover-root
        onKeyDown={onKeyDown}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onTouchStart={(e) => e.stopPropagation()}
        onClickCapture={(e) => {
          if (
            shouldSwallowContextClickCapture(
              touchRef.current,
              performance.now() - openedAtRef.current,
            )
          ) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        style={{
          left: pos?.left ?? point.x,
          top: pos?.top ?? point.y,
          visibility: pos ? "visible" : "hidden",
          transformOrigin: `${point.x - (pos?.left ?? point.x)}px ${point.y - (pos?.top ?? point.y)}px`,
        }}
        className={`lsm-context-menu animate-lsm-ctx-menu-in fixed z-[120] outline-none ${touch ? "lsm-context-menu-touch" : ""} ${className}`}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}

interface ContextMenuItemProps {
  icon: ReactNode;
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  testId?: string;
  trailing?: ReactNode;
}

export function ContextMenuItem({
  icon,
  label,
  onSelect,
  danger = false,
  disabled = false,
  testId,
  trailing,
}: ContextMenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      data-testid={testId}
      disabled={disabled}
      onClick={onSelect}
      className={`lsm-context-menu-item ${danger ? "lsm-context-menu-item-danger" : ""}`}
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </button>
  );
}

export function ContextMenuSeparator() {
  return <hr className="lsm-context-menu-separator" />;
}
