import {
  Fragment,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Calendar, Check, Copy, ExternalLink } from "lucide-react";
import {
  formatDateEntityDisplay,
  parseMessageMarkdown,
  type LinkPreviewDTO,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
} from "@lsm/shared";
import { isSafeHttpUrl } from "../../lib/uiHelpers";

function CodeBlockView({ language, code }: { language: string | null; code: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 2000);
    } catch {
      // ignore clipboard restrictions
    }
  }

  return (
    <div
      data-testid="markdown-code-block"
      className="lsm-cinema-dark my-1.5 w-full min-w-0 max-w-full overflow-hidden rounded-xl border border-white/10 bg-[#0b121b] text-slate-100"
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.04] px-3 py-1.5">
        <span className="truncate font-mono text-[10px] font-medium uppercase tracking-wider text-slate-400">
          {language || "code"}
        </span>
        <button
          type="button"
          data-testid="copy-code-btn"
          onClick={() => void handleCopy()}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-slate-200 transition-colors hover:bg-white/15 hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span>Скопировано</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Копировать код</span>
            </>
          )}
        </button>
      </div>
      <div className="relative">
        <pre className="lsm-scroll max-w-full overflow-x-auto pl-3 pr-7 py-2.5 font-mono text-xs leading-relaxed text-slate-100">
          <code>{code}</code>
        </pre>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-[#0b121b] to-transparent"
        />
      </div>
    </div>
  );
}

function SpoilerSpan({ children }: { children: ReactNode }) {
  const [revealed, setRevealed] = useState(false);

  const toggle = (e: ReactMouseEvent | KeyboardEvent) => {
    e.stopPropagation();
    setRevealed((prev) => !prev);
  };

  return (
    <span
      role="button"
      tabIndex={0}
      data-testid="markdown-spoiler"
      data-revealed={revealed ? "true" : "false"}
      aria-pressed={revealed}
      aria-label={
        revealed
          ? "Скрытый текст раскрыт, нажмите чтобы скрыть"
          : "Скрытый текст, нажмите чтобы показать"
      }
      title={revealed ? "Нажмите, чтобы скрыть" : "Нажмите, чтобы показать скрытый текст"}
      onClick={toggle}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggle(e);
        }
      }}
      className={`inline cursor-pointer rounded px-1 py-0.25 transition-all duration-150 [box-decoration-break:clone] ${
        revealed
          ? "bg-[var(--lsm-accent-soft)]"
          : "bg-[var(--lsm-border-strong)] hover:opacity-90"
      }`}
    >
      <span
        className={`transition-all duration-150 ${
          revealed ? "blur-0 opacity-100" : "blur-[5px] opacity-65 select-none"
        }`}
      >
        {children}
      </span>
    </span>
  );
}

function DateEntitySpan({
  iso,
  label,
  isOutgoing,
}: {
  iso: string;
  label: string;
  isOutgoing: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);

  const display = useMemo(() => formatDateEntityDisplay(iso), [iso]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: globalThis.MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const handleToggle = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (open) {
      setOpen(false);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const width = 264;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const top = rect.bottom + 8 + 130 > window.innerHeight ? Math.max(12, rect.top - 120) : rect.bottom + 6;
    setCoords({ left, top });
    setOpen(true);
  };

  const handleCopy = async (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(display.full);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="markdown-date-entity"
        title={display.full}
        onClick={handleToggle}
        className={`inline cursor-pointer rounded px-0.5 text-left border-b border-dotted transition-colors ${
          isOutgoing
            ? "border-sky-200/75 hover:bg-white/15"
            : "border-[var(--lsm-accent)]/75 text-[var(--lsm-accent)] hover:bg-[var(--lsm-accent-soft)]"
        }`}
      >
        <time dateTime={iso}>{label}</time>
      </button>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            data-testid="markdown-date-popover"
            onClick={(e) => e.stopPropagation()}
            style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
            className="lsm-floating-surface animate-lsm-pop fixed z-[80] w-[264px] rounded-xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface-elevated)] p-3 text-xs text-[var(--lsm-text)] shadow-2xl backdrop-blur-md"
          >
            <div className="flex items-start gap-2">
              <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-[var(--lsm-accent)]" />
              <div className="min-w-0 flex-1">
                <div className="font-medium leading-snug capitalize">{display.full}</div>
                {display.relative && (
                  <div className="mt-0.5 text-[11px] text-[var(--lsm-text-muted)]">
                    {display.relative}
                  </div>
                )}
              </div>
            </div>
            <div className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-[var(--lsm-border)] pt-2">
              <button
                type="button"
                data-testid="markdown-date-copy-btn"
                onClick={(e) => void handleCopy(e)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--lsm-surface-hover)]"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    <span>Скопировано</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Копировать</span>
                  </>
                )}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function renderInlineNodes(
  nodes: MarkdownInlineNode[],
  opts: { isOutgoing: boolean; currentUserName?: string; inQuote?: boolean },
  keyPrefix: string,
): ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case "text":
        return <Fragment key={key}>{node.text}</Fragment>;

      case "code":
        return (
          <code
            key={key}
            className={
              opts.inQuote
                ? "font-mono text-[0.86em] break-words [overflow-wrap:anywhere] text-[var(--lsm-text)]"
                : "rounded px-1.5 py-0.5 font-mono text-[0.85em] border border-white/[0.08] bg-black/15 text-[var(--lsm-text)] [box-decoration-break:clone]"
            }
          >
            {node.code}
          </code>
        );

      case "bold":
        return (
          <strong key={key} className="font-semibold">
            {renderInlineNodes(node.children, opts, key)}
          </strong>
        );

      case "italic":
        return (
          <em key={key} className="italic">
            {renderInlineNodes(node.children, opts, key)}
          </em>
        );

      case "underline":
        return (
          <u key={key} className="underline underline-offset-2">
            {renderInlineNodes(node.children, opts, key)}
          </u>
        );

      case "strike":
        return (
          <del key={key} className="line-through opacity-80">
            {renderInlineNodes(node.children, opts, key)}
          </del>
        );

      case "spoiler":
        return (
          <SpoilerSpan key={key}>
            {renderInlineNodes(node.children, opts, key)}
          </SpoilerSpan>
        );

      case "date":
        return (
          <DateEntitySpan
            key={key}
            iso={node.iso}
            label={node.label}
            isOutgoing={opts.isOutgoing}
          />
        );

      case "link": {
        if (!isSafeHttpUrl(node.url)) {
          return (
            <Fragment key={key}>
              {node.children ? renderInlineNodes(node.children, opts, key) : node.label}
            </Fragment>
          );
        }
        return (
          <a
            key={key}
            href={node.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={`break-words underline underline-offset-2 transition-colors ${
              opts.isOutgoing
                ? "text-sky-100 decoration-sky-200/60 hover:text-white"
                : "text-sky-300 decoration-sky-400/50 hover:text-sky-200"
            }`}
          >
            {node.children ? renderInlineNodes(node.children, opts, key) : node.label}
          </a>
        );
      }

      case "mention": {
        const currentFirst = opts.currentUserName?.trim().split(/\s+/)[0]?.toLowerCase();
        const isSelf = Boolean(
          currentFirst && node.target.toLowerCase() === currentFirst,
        );
        const mentionClass = node.isAi
          ? "bg-indigo-500/25 text-indigo-200 border border-indigo-400/35"
          : node.isAll
            ? "bg-amber-500/20 text-amber-200 border border-amber-400/30"
            : isSelf
              ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/30"
              : opts.isOutgoing
                ? "bg-white/20 text-white"
                : "bg-sky-500/15 text-sky-300";

        return (
          <span
            key={key}
            className={`inline-block rounded px-1 py-0.25 font-medium ${mentionClass}`}
          >
            {node.raw}
          </span>
        );
      }

      default:
        return null;
    }
  });
}

function renderBlockNodes(
  blocks: MarkdownBlockNode[],
  opts: { isOutgoing: boolean; currentUserName?: string; inQuote?: boolean },
  keyPrefix: string,
): ReactNode[] {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-b${idx}`;
    switch (block.type) {
      case "code_block":
        return <CodeBlockView key={key} language={block.language} code={block.code} />;

      case "blockquote":
        return (
          <blockquote
            key={key}
            className="my-1.5 space-y-1 rounded-r-lg border-l-2 border-[var(--lsm-accent)]/60 bg-black/15 py-1.5 pl-2.5 pr-2.5 text-[var(--lsm-text)] opacity-90"
          >
            {renderBlockNodes(block.children, { ...opts, inQuote: true }, key)}
          </blockquote>
        );

      case "paragraph":
        return (
          <p
            key={key}
            className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed"
          >
            {renderInlineNodes(block.children, opts, key)}
          </p>
        );

      default:
        return null;
    }
  });
}

export interface MarkdownMessageProps {
  content: string;
  linkPreviews?: LinkPreviewDTO[];
  isOutgoing?: boolean;
  currentUserName?: string;
  className?: string;
}

export const MarkdownMessage = memo(function MarkdownMessage({
  content,
  linkPreviews,
  isOutgoing = false,
  currentUserName,
  className = "",
}: MarkdownMessageProps) {
  const blocks = useMemo(() => parseMessageMarkdown(content), [content]);
  const safePreviews = useMemo(
    () => (linkPreviews ?? []).filter((lp) => isSafeHttpUrl(lp.url)),
    [linkPreviews],
  );

  return (
    <div className={`min-w-0 max-w-full space-y-1.5 ${className}`}>
      {blocks.length > 0 ? (
        <div className="min-w-0 max-w-full space-y-1">
          {renderBlockNodes(blocks, { isOutgoing, currentUserName }, "md")}
        </div>
      ) : content ? (
        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed">
          {content}
        </p>
      ) : null}

      {safePreviews.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {safePreviews.map((preview) => {
            const safeImage = isSafeHttpUrl(preview.imageUrl) ? preview.imageUrl : null;
            return (
              <a
                key={preview.url}
                href={preview.url}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="link-preview-card"
                className={`block overflow-hidden rounded-xl border border-l-2 p-2.5 transition-colors ${
                  isOutgoing
                    ? "border-white/15 border-l-sky-200 bg-black/20 hover:bg-black/30"
                    : "border-white/10 border-l-sky-400 bg-black/25 hover:bg-black/35"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="min-w-0 flex-1">
                    {preview.siteName && (
                      <div className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                        <span className="truncate">{preview.siteName}</span>
                        <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-75" />
                      </div>
                    )}
                    <div className="line-clamp-2 text-xs font-semibold text-slate-100">
                      {preview.title || preview.url}
                    </div>
                    {preview.description && (
                      <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-300/90">
                        {preview.description}
                      </div>
                    )}
                  </div>
                  {safeImage && (
                    <img
                      src={safeImage}
                      alt={preview.title || "Предпросмотр"}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-14 w-14 shrink-0 rounded-lg border border-white/10 object-cover bg-black/30"
                    />
                  )}
                </div>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
});
