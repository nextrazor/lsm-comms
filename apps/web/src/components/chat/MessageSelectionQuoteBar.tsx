import { type ChatMessageDTO, normalizeReplyQuote } from "@lsm/shared/client";
import { Copy, Quote } from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import { createPortal } from "react-dom";

interface SelectionQuotePopupState {
  messageId: string;
  quoteText: string;
  x: number;
  y: number;
}

export interface MessageSelectionQuoteBarProps {
  containerRef: RefObject<HTMLElement | null>;
  messages: readonly ChatMessageDTO[];
  canPost: boolean;
  onQuoteMessage: (msg: ChatMessageDTO, quoteText: string) => void;
}

/**
 * Telegram-style floating pill that appears when the user highlights a fragment inside any
 * message bubble: one click quotes the exact selected excerpt in the composer reply banner.
 */
export function MessageSelectionQuoteBar({
  containerRef,
  messages,
  canPost,
  onQuoteMessage,
}: MessageSelectionQuoteBarProps) {
  const [popup, setPopup] = useState<SelectionQuotePopupState | null>(null);

  useEffect(() => {
    const readSelection = () => {
      const container = containerRef.current;
      if (!container) return setPopup(null);
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return setPopup(null);

      const anchorEl =
        sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
      const focusEl =
        sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement;
      if (!anchorEl || !focusEl) return setPopup(null);
      if (!container.contains(anchorEl) || !container.contains(focusEl)) return setPopup(null);

      const anchorRow = anchorEl.closest<HTMLElement>("[data-message-id]");
      const focusRow = focusEl.closest<HTMLElement>("[data-message-id]");
      if (!anchorRow || !focusRow || anchorRow !== focusRow) return setPopup(null);
      if (!anchorEl.closest("[data-message-text]") && !focusEl.closest("[data-message-text]")) {
        return setPopup(null);
      }

      const messageId = anchorRow.getAttribute("data-message-id");
      const quoteText = normalizeReplyQuote(sel.toString());
      if (!messageId || !quoteText) return setPopup(null);

      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return setPopup(null);

      setPopup({
        messageId,
        quoteText,
        x: Math.max(84, Math.min(rect.left + rect.width / 2, window.innerWidth - 84)),
        y: Math.max(48, rect.top - 8),
      });
    };

    let timer: number | null = null;
    const scheduleRead = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(readSelection, 40);
    };
    const hideOnScroll = () => setPopup(null);

    document.addEventListener("selectionchange", scheduleRead);
    document.addEventListener("mouseup", scheduleRead);
    window.addEventListener("scroll", hideOnScroll, true);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("selectionchange", scheduleRead);
      document.removeEventListener("mouseup", scheduleRead);
      window.removeEventListener("scroll", hideOnScroll, true);
    };
  }, [containerRef]);

  if (!popup || typeof document === "undefined") return null;
  const targetMsg = messages.find((m) => m.id === popup.messageId && !m.deletedAt);
  if (!targetMsg) return null;

  return createPortal(
    <div
      data-testid="selection-quote-bar"
      style={{ left: `${popup.x}px`, top: `${popup.y}px` }}
      className="lsm-floating-surface animate-lsm-pop fixed z-[80] flex -translate-x-1/2 -translate-y-full items-center gap-0.5 rounded-xl border border-line-strong bg-surface-elevated p-1 text-xs text-fg shadow-xl backdrop-blur-md"
    >
      {canPost && (
        <button
          type="button"
          data-testid="selection-quote-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onQuoteMessage(targetMsg, popup.quoteText);
            window.getSelection()?.removeAllRanges();
            setPopup(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium text-accent transition-colors hover:bg-accent-soft"
        >
          <Quote className="h-3.5 w-3.5" />
          <span>Цитировать</span>
        </button>
      )}
      <button
        type="button"
        data-testid="selection-copy-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          void navigator.clipboard?.writeText(popup.quoteText);
          window.getSelection()?.removeAllRanges();
          setPopup(null);
        }}
        className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg"
      >
        <Copy className="h-3.5 w-3.5" />
        <span>Копировать</span>
      </button>
    </div>,
    document.body,
  );
}
