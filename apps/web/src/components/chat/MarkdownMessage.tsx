import {
  type AiMessageSourceDTO,
  formatDateEntityDisplay,
  formatLatexToUnicode,
  type LinkPreviewDTO,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
  parseMessageMarkdown,
} from "@lsm/shared/client";
import { Calendar, Check, Copy, ExternalLink } from "lucide-react";
import {
  Fragment,
  memo,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { interceptInviteLinkClick } from "../../lib/inviteLinkIntercept";
import { isSafeHttpUrl } from "../../lib/uiHelpers";
import { useDismissible } from "../ui/Primitives";
import {
  CitationBadgeView,
  CodeBlockView,
  InteractiveCheckItem,
  useTransientCopied,
} from "./MarkdownCodeBlock";

function SpoilerSpan({ children }: { children: ReactNode }) {
  const [revealed, setRevealed] = useState(false);
  const toggle = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setRevealed((prev) => !prev);
  };
  return (
    <button
      type="button"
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
      className={`inline cursor-pointer rounded px-1 py-0.25 text-left transition-all duration-150 [box-decoration-break:clone] ${
        revealed ? "bg-accent-soft" : "bg-line-strong hover:opacity-90"
      }`}
    >
      <span
        className={`transition-all duration-150 ${revealed ? "blur-0 opacity-100" : "blur-[5px] opacity-65 select-none"}`}
      >
        {children}
      </span>
    </button>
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
  const [coords, setCoords] = useState({ left: 0, top: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const display = useMemo(() => formatDateEntityDisplay(iso), [iso]);
  const [copied, copy] = useTransientCopied(display.full);
  const dismissRefs = useMemo(() => [triggerRef, popoverRef], []);
  useDismissible(open, () => setOpen(false), dismissRefs);

  const handleToggle = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (open) return setOpen(false);
    const rect = e.currentTarget.getBoundingClientRect();
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - 276));
    const top =
      rect.bottom + 138 > window.innerHeight ? Math.max(12, rect.top - 120) : rect.bottom + 6;
    setCoords({ left, top });
    setOpen(true);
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
            : "border-accent/75 text-accent hover:bg-accent-soft"
        }`}
      >
        <time dateTime={iso}>{label}</time>
      </button>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={display.full}
            data-testid="markdown-date-popover"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key !== "Escape") e.stopPropagation();
            }}
            style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
            className="lsm-floating-surface animate-lsm-pop fixed z-[80] w-[264px] rounded-xl border border-line-strong bg-surface-elevated p-3 text-xs text-fg shadow-2xl backdrop-blur-md"
          >
            <div className="flex items-start gap-2">
              <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <div className="min-w-0 flex-1">
                <div className="font-medium leading-snug capitalize">{display.full}</div>
                {display.relative && (
                  <div className="mt-0.5 text-[11px] text-fg-muted">{display.relative}</div>
                )}
              </div>
            </div>
            <div className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-line pt-2">
              <button
                type="button"
                data-testid="markdown-date-copy-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  void copy();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium transition hover:bg-surface-hover"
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

type RenderOpts = {
  isOutgoing: boolean;
  currentUserName?: string;
  inQuote?: boolean;
  sources?: AiMessageSourceDTO[];
  persistSeed?: string;
};

function renderInlineNodes(
  nodes: MarkdownInlineNode[],
  opts: RenderOpts,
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
                ? "font-mono text-[0.86em] break-words [overflow-wrap:anywhere] text-fg"
                : "rounded px-1.5 py-px font-mono text-[0.85em] border border-line bg-tint-strong text-fg [box-decoration-break:clone]"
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
        return <SpoilerSpan key={key}>{renderInlineNodes(node.children, opts, key)}</SpoilerSpan>;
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
        const inner = node.children ? renderInlineNodes(node.children, opts, key) : node.label;
        if (!isSafeHttpUrl(node.url)) return <Fragment key={key}>{inner}</Fragment>;
        return (
          <a
            key={key}
            href={node.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.stopPropagation();
              interceptInviteLinkClick(e, node.url);
            }}
            className={`break-words underline underline-offset-2 transition-colors ${
              opts.isOutgoing
                ? "text-sky-100 decoration-sky-200/60 hover:text-white"
                : "text-accent decoration-accent/50 hover:opacity-85"
            }`}
          >
            {inner}
          </a>
        );
      }
      case "mention": {
        const currentFirst = opts.currentUserName?.trim().split(/\s+/)[0]?.toLowerCase();
        const isSelf = Boolean(currentFirst && node.target.toLowerCase() === currentFirst);
        const cls = node.isAi
          ? "bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border border-indigo-500/30"
          : node.isAll
            ? "bg-amber-500/15 text-amber-700 dark:text-amber-200 border border-amber-500/30"
            : isSelf
              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-200 border border-emerald-500/30"
              : opts.isOutgoing
                ? "bg-white/20 text-white"
                : "bg-sky-500/15 text-sky-700 dark:text-sky-300";
        return (
          <span key={key} className={`inline-block rounded px-1 py-0.25 font-medium ${cls}`}>
            {node.raw}
          </span>
        );
      }
      case "citation": {
        const src = opts.sources?.find((s) => s.index === node.index);
        if (src && isSafeHttpUrl(src.url)) {
          return <CitationBadgeView key={key} index={node.index} source={src} />;
        }
        return (
          <span
            key={key}
            className="mx-0.5 inline-flex -translate-y-0.5 items-center justify-center rounded-full border border-line-strong bg-tint px-1.5 py-0.25 align-baseline font-mono text-[10px] font-semibold leading-none text-fg-secondary"
          >
            {node.index}
          </span>
        );
      }
      case "math":
        return (
          <span
            key={key}
            title={node.tex}
            data-testid="markdown-math-inline"
            className="mx-0.5 inline-block rounded border border-line bg-tint px-1.5 py-0.25 font-serif text-[0.95em] italic tracking-wide text-fg"
          >
            {formatLatexToUnicode(node.tex)}
          </span>
        );
      default:
        return null;
    }
  });
}

const HEADING_CLASSES: Record<1 | 2 | 3 | 4, string> = {
  1: "mt-2.5 mb-1.5 border-b border-line pb-1 text-[15px] font-bold tracking-tight text-fg",
  2: "mt-2.5 mb-1 text-[14px] font-semibold tracking-tight text-fg",
  3: "mt-2 mb-0.5 text-[13px] font-semibold text-fg",
  4: "mt-1.5 mb-0.5 text-[12px] font-semibold uppercase tracking-wide text-fg-secondary",
};

const ALIGN_CLASS: Record<"left" | "center" | "right", string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

function extractPlainText(nodes: MarkdownInlineNode[]): string {
  return nodes
    .map((n) => {
      if (n.type === "text") return n.text;
      if (n.type === "code") return n.code;
      if (n.type === "citation") return `[${n.index}]`;
      if (n.type === "math") return formatLatexToUnicode(n.tex);
      if (n.type === "date") return n.label;
      if (n.type === "mention") return n.raw;
      if (n.type === "link") return n.label || n.url;
      return extractPlainText(n.children);
    })
    .join("");
}

function renderBlockNodes(
  blocks: MarkdownBlockNode[],
  opts: RenderOpts,
  keyPrefix: string,
): ReactNode[] {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-b${idx}`;
    if (block.type === "code_block")
      return <CodeBlockView key={key} language={block.language} code={block.code} />;
    if (block.type === "math_block")
      return (
        <div
          key={key}
          title={block.tex}
          data-testid="markdown-math-block"
          className="my-2 overflow-x-auto rounded-xl border border-line bg-surface-subtle px-4 py-3 text-center font-serif text-[15px] italic tracking-wide text-fg"
        >
          {formatLatexToUnicode(block.tex)}
        </div>
      );
    if (block.type === "heading") {
      const cls = HEADING_CLASSES[block.level];
      const headingContent = renderInlineNodes(block.children, opts, key);
      if (block.level === 1)
        return (
          <h2 key={key} className={cls}>
            {headingContent}
          </h2>
        );
      if (block.level === 2)
        return (
          <h3 key={key} className={cls}>
            {headingContent}
          </h3>
        );
      if (block.level === 3)
        return (
          <h4 key={key} className={cls}>
            {headingContent}
          </h4>
        );
      return (
        <h5 key={key} className={cls}>
          {headingContent}
        </h5>
      );
    }
    if (block.type === "hr") {
      return <hr key={key} className="my-2 border-0 border-t border-line" />;
    }
    if (block.type === "list") {
      const hasCheckboxes = block.items.some((it) => typeof it.checked === "boolean");
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag
          key={key}
          className={`my-1.5 space-y-1 ${hasCheckboxes ? "list-none pl-0.5" : block.ordered ? "list-decimal pl-5" : "list-disc pl-5"}`}
        >
          {block.items.map((item, itemIdx) => {
            const itemKey = `${key}-i${itemIdx}`;
            if (typeof item.checked === "boolean") {
              return (
                <InteractiveCheckItem
                  key={itemKey}
                  initialChecked={item.checked}
                  persistKey={opts.persistSeed ? `${opts.persistSeed}-${itemKey}` : undefined}
                >
                  {renderInlineNodes(item.children, opts, itemKey)}
                </InteractiveCheckItem>
              );
            }
            return (
              <li
                key={itemKey}
                className="break-words [overflow-wrap:anywhere] leading-relaxed marker:text-fg-muted"
              >
                {renderInlineNodes(item.children, opts, itemKey)}
              </li>
            );
          })}
        </Tag>
      );
    }
    if (block.type === "table") {
      const seenHead = new Map<string, number>();
      const seenRow = new Map<string, number>();
      return (
        <div
          key={key}
          data-testid="markdown-table"
          className="lsm-scroll my-2 max-w-full overflow-x-auto rounded-xl border border-line bg-surface-subtle/70"
        >
          <table className="w-full min-w-[280px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-line bg-tint">
                {block.headers.map((headCells, colIdx) => {
                  const align = block.alignments[colIdx];
                  const sig = extractPlainText(headCells).slice(0, 20);
                  const count = (seenHead.get(sig) ?? 0) + 1;
                  seenHead.set(sig, count);
                  const hk = `${key}-h-${sig}-${count}`;
                  return (
                    <th
                      key={hk}
                      className={`px-2.5 py-2 font-semibold text-fg ${align ? ALIGN_CLASS[align] : "text-left"}`}
                    >
                      {renderInlineNodes(headCells, opts, hk)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {block.rows.map((row) => {
                const rowSig = row.map((c) => extractPlainText(c).slice(0, 12)).join("|");
                const rCount = (seenRow.get(rowSig) ?? 0) + 1;
                seenRow.set(rowSig, rCount);
                const rk = `${key}-r-${rowSig}-${rCount}`;
                const seenCell = new Map<string, number>();
                return (
                  <tr key={rk} className="transition-colors hover:bg-tint">
                    {row.map((cell, colIdx) => {
                      const align = block.alignments[colIdx];
                      const cSig = extractPlainText(cell).slice(0, 16);
                      const cCount = (seenCell.get(cSig) ?? 0) + 1;
                      seenCell.set(cSig, cCount);
                      const ck = `${rk}-c-${cSig}-${cCount}`;
                      return (
                        <td
                          key={ck}
                          className={`px-2.5 py-2 align-top text-fg-secondary break-words [overflow-wrap:anywhere] ${align ? ALIGN_CLASS[align] : "text-left"}`}
                        >
                          {renderInlineNodes(cell, opts, ck)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }
    if (block.type === "blockquote") {
      return (
        <blockquote
          key={key}
          className="my-1.5 space-y-1 rounded-r-lg border-l-2 border-accent/60 bg-tint py-1.5 pl-2.5 pr-2.5 text-fg opacity-95"
        >
          {renderBlockNodes(block.children, { ...opts, inQuote: true }, key)}
        </blockquote>
      );
    }
    if (block.type === "paragraph") {
      return (
        <p
          key={key}
          className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed"
        >
          {renderInlineNodes(block.children, opts, key)}
        </p>
      );
    }
    return null;
  });
}

export interface MarkdownMessageProps {
  content: string;
  linkPreviews?: LinkPreviewDTO[];
  sources?: AiMessageSourceDTO[];
  isOutgoing?: boolean;
  currentUserName?: string;
  className?: string;
}

export const MarkdownMessage = memo(function MarkdownMessage({
  content,
  linkPreviews,
  sources,
  isOutgoing = false,
  currentUserName,
  className = "",
}: MarkdownMessageProps) {
  const blocks = useMemo(() => parseMessageMarkdown(content), [content]);
  const safePreviews = useMemo(
    () => (linkPreviews ?? []).filter((lp) => isSafeHttpUrl(lp.url)),
    [linkPreviews],
  );

  const persistSeed = useMemo(() => {
    let h = 2166136261;
    for (let i = 0; i < Math.min(content.length, 256); i += 1) {
      h ^= content.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${(h >>> 0).toString(36)}-${content.length}`;
  }, [content]);

  return (
    <div data-message-text="" className={`min-w-0 max-w-full space-y-1.5 ${className}`}>
      {blocks.length > 0 ? (
        <div className="min-w-0 max-w-full space-y-1">
          {renderBlockNodes(blocks, { isOutgoing, currentUserName, sources, persistSeed }, "md")}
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
                onClick={(e) => interceptInviteLinkClick(e, preview.url)}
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
                      decoding="async"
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
