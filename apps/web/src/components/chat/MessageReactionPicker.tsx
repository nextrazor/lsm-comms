import { QUICK_CHAT_REACTIONS } from "@lsm/shared/client";
import { Plus } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { recordRecentEmoji } from "../../lib/emojiStorage";
import { EmojiGlyph } from "../EmojiRenderer";

const FullEmojiPicker = lazy(() =>
  import("../FullEmojiPicker").then((m) => ({ default: m.FullEmojiPicker })),
);

interface MessageReactionPickerProps {
  messageId: string;
  isOutgoing: boolean;
  quickReactions?: readonly string[];
  onToggleReaction: (messageId: string, emoji: string) => void;
  /** Called on a press outside the strip (the per-row react button toggles on its own). */
  onDismiss: () => void;
}

/** Inline quick-reaction strip anchored above a bubble, with an expandable full emoji picker. */
export function MessageReactionPicker({
  messageId,
  isOutgoing,
  quickReactions = QUICK_CHAT_REACTIONS,
  onToggleReaction,
  onDismiss,
}: MessageReactionPickerProps) {
  const [showFull, setShowFull] = useState(false);
  const [placement, setPlacement] = useState<"top" | "bottom">("top");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t && !rootRef.current?.contains(t) && !t.closest('[data-testid="react-picker-btn"]'))
        onDismissRef.current();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const fullPickerNode = showFull ? (
    <Suspense fallback={null}>
      <FullEmojiPicker
        compact
        onSelect={(emoji) => {
          setShowFull(false);
          onToggleReaction(messageId, emoji);
        }}
        onClose={() => setShowFull(false)}
      />
    </Suspense>
  ) : null;

  return (
    <div
      ref={rootRef}
      data-testid="reaction-picker-popover"
      className={`absolute bottom-full mb-1.5 z-30 flex flex-col ${isOutgoing ? "right-0 items-end" : "left-0 items-start"}`}
    >
      {placement === "top" && fullPickerNode && (
        <div className="mb-1.5 animate-lsm-pop">{fullPickerNode}</div>
      )}
      <div className="lsm-context-menu animate-lsm-ctx-menu-in inline-flex items-center gap-0.5 !rounded-full px-1.5 py-1">
        {quickReactions.map((emoji) => (
          <button
            key={emoji}
            type="button"
            data-testid={`react-emoji-${emoji}`}
            onClick={() => {
              recordRecentEmoji(emoji);
              onToggleReaction(messageId, emoji);
            }}
            className="lsm-context-menu-reaction"
          >
            <EmojiGlyph emoji={emoji} size={22} animateOnHover />
          </button>
        ))}
        <button
          type="button"
          data-testid="react-more-emoji-btn"
          title="Все эмодзи"
          aria-label="Выбрать любую реакцию из полного набора эмодзи"
          aria-expanded={showFull}
          onClick={() =>
            setShowFull((prev) => {
              const next = !prev;
              if (next && rootRef.current)
                setPlacement(rootRef.current.getBoundingClientRect().top < 360 ? "bottom" : "top");
              return next;
            })
          }
          className={`lsm-context-menu-reaction lsm-context-menu-reaction-more ${showFull ? "is-active" : ""}`}
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
      {placement === "bottom" && fullPickerNode && (
        <div className="absolute top-full mt-1.5 z-40 animate-lsm-pop">{fullPickerNode}</div>
      )}
    </div>
  );
}
