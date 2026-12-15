import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import {
  computeScrollBottomMetrics,
  getScrollToBottomBehavior,
  observeNearBottomResize,
  type ScrollBottomMetrics,
} from "./scrollAnchor";

export interface UseChatBottomScrollOptions {
  listRef: RefObject<HTMLDivElement | null>;
  listContentRef: RefObject<HTMLDivElement | null>;
  enabled?: boolean;
  hasMoreNewerRef?: { current: boolean };
  canStickExtra?: () => boolean;
  onNearBottom?: () => void;
}

export function useChatBottomScroll({
  listRef,
  listContentRef,
  enabled = true,
  hasMoreNewerRef,
  canStickExtra,
  onNearBottom,
}: UseChatBottomScrollOptions) {
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [scrollToTailNonce, setScrollToTailNonce] = useState(0);

  const isNearBottomRef = useRef(true);
  const stickToBottomUntilRef = useRef(0);
  const smoothScrollUntilRef = useRef(0);
  const userScrolledUpRef = useRef(false);

  const canStickExtraRef = useRef(canStickExtra);
  canStickExtraRef.current = canStickExtra;
  const onNearBottomRef = useRef(onNearBottom);
  onNearBottomRef.current = onNearBottom;

  const resetScrollState = useCallback(() => {
    isNearBottomRef.current = true;
    stickToBottomUntilRef.current = 0;
    smoothScrollUntilRef.current = 0;
    userScrolledUpRef.current = false;
    setShowScrollDown(false);
  }, []);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "auto", stickMs?: number) => {
      const el = listRef.current;
      if (!el) return;
      userScrolledUpRef.current = false;
      const now = Date.now();
      const dur = stickMs ?? (behavior === "smooth" ? 450 : 0);
      if (dur > 0) {
        stickToBottomUntilRef.current = Math.max(stickToBottomUntilRef.current, now + dur);
      }
      if (behavior === "smooth") {
        smoothScrollUntilRef.current = Math.max(smoothScrollUntilRef.current, now + 450);
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      } else {
        el.scrollTop = el.scrollHeight;
      }
      isNearBottomRef.current = true;
      setShowScrollDown(false);
    },
    [listRef],
  );

  const jumpToBottom = useCallback(() => {
    setScrollToTailNonce((n) => n + 1);
    scrollToBottom(getScrollToBottomBehavior(listRef.current), 600);
  }, [listRef, scrollToBottom]);

  const syncScrollMetrics = useCallback(():
    | ({ el: HTMLDivElement; sticking: boolean } & ScrollBottomMetrics)
    | null => {
    const el = listRef.current;
    if (!el || el.clientHeight === 0) return null;
    const now = Date.now();
    const sticking = !userScrolledUpRef.current && now < stickToBottomUntilRef.current;
    const smoothScrolling = !userScrolledUpRef.current && now < smoothScrollUntilRef.current;
    const metrics = computeScrollBottomMetrics(el, {
      hasMoreNewer: Boolean(hasMoreNewerRef?.current),
      sticking,
      smoothScrolling,
    });
    isNearBottomRef.current = metrics.nearBottom;
    if (metrics.distBottom <= 24) userScrolledUpRef.current = false;
    setShowScrollDown((prev) => (prev === metrics.showScrollDown ? prev : metrics.showScrollDown));
    if (metrics.nearBottom) onNearBottomRef.current?.();
    return { el, sticking, ...metrics };
  }, [listRef, hasMoreNewerRef]);

  useEffect(() => {
    const el = listRef.current;
    if (!el || !enabled) return;
    return observeNearBottomResize(
      el,
      listContentRef.current,
      () =>
        isNearBottomRef.current &&
        !hasMoreNewerRef?.current &&
        (canStickExtraRef.current?.() ?? true),
      120,
      () => !userScrolledUpRef.current && Date.now() < stickToBottomUntilRef.current,
      () => {
        userScrolledUpRef.current = true;
        stickToBottomUntilRef.current = 0;
        smoothScrollUntilRef.current = 0;
      },
      syncScrollMetrics,
    );
  }, [enabled, listRef, listContentRef, hasMoreNewerRef, syncScrollMetrics]);

  return {
    showScrollDown,
    setShowScrollDown,
    scrollToTailNonce,
    bumpScrollToTail: useCallback(() => setScrollToTailNonce((n) => n + 1), []),
    isNearBottomRef,
    userScrolledUpRef,
    resetScrollState,
    scrollToBottom,
    jumpToBottom,
    syncScrollMetrics,
  };
}
