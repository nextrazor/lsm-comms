import { ChevronDown, ChevronUp } from "lucide-react";
import { type ReactNode, useState } from "react";

/** Telegram-style collapsible quote block (`>> ...`): clamps to 3 lines when collapsed. */
export function ExpandableQuoteBlock({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <blockquote
      data-testid="markdown-expandable-quote"
      data-expanded={expanded ? "true" : "false"}
      className="my-1.5 rounded-r-lg border-l-2 border-accent bg-tint py-1.5 pl-2.5 pr-2.5 text-fg opacity-95"
    >
      <div className={expanded ? "space-y-1" : "max-h-[4.6em] overflow-hidden space-y-1"}>
        {children}
      </div>
      <button
        type="button"
        data-testid="markdown-expandable-quote-toggle"
        onClick={(e) => {
          e.stopPropagation();
          setExpanded((v) => !v);
        }}
        className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-accent transition-opacity hover:opacity-80"
      >
        {expanded ? (
          <>
            <ChevronUp className="h-3 w-3" />
            <span>Свернуть цитату</span>
          </>
        ) : (
          <>
            <ChevronDown className="h-3 w-3" />
            <span>Развернуть цитату</span>
          </>
        )}
      </button>
    </blockquote>
  );
}
