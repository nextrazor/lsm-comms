import {
  type AiMessageSourceDTO,
  extensionForCodeLang,
  type HighlightToken,
  renderMermaidToSvg,
  tokenizeCodeBlock,
} from "@lsm/shared/client";
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Globe,
  Maximize2,
  WrapText,
  X,
} from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

const TOKEN_CLASSES: Record<HighlightToken["kind"], string> = {
  plain: "text-fg",
  keyword: "font-medium text-violet-600 dark:text-violet-400",
  string: "text-emerald-700 dark:text-emerald-300",
  comment: "italic text-fg-dim",
  number: "text-amber-700 dark:text-amber-300",
  type: "text-sky-700 dark:text-sky-300",
  fn: "text-indigo-700 dark:text-sky-200",
};

export function useTransientCopied(text: string): [boolean, () => Promise<void>] {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 2000);
    } catch {
      /* ignore clipboard errors */
    }
  };
  return [copied, copy];
}

const PREVIEW_CSP =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\">";

function readDocumentTheme(): "dark" | "light" {
  return typeof document !== "undefined" && document.documentElement.dataset.theme === "light"
    ? "light"
    : "dark";
}

function useDocumentTheme(): "dark" | "light" {
  const [theme, setTheme] = useState<"dark" | "light">(readDocumentTheme);
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const obs = new MutationObserver(() => setTheme(readDocumentTheme()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  return theme;
}

function buildSandboxedPreviewDoc(
  language: string | null,
  code: string,
  theme: "dark" | "light",
): string | null {
  const norm = (language ?? "").trim().toLowerCase();
  const bg = theme === "light" ? "#f8fafc" : "#0d111a";
  if (norm === "mermaid") {
    const svg = renderMermaidToSvg(code, theme);
    if (!svg) return null;
    return `<!doctype html><html><head><meta charset="utf-8">${PREVIEW_CSP}</head><body style="margin:0;padding:14px;display:flex;align-items:center;justify-content:center;background:${bg};min-height:140px">${svg}</body></html>`;
  }
  if (norm === "svg" || (norm === "xml" && code.trim().startsWith("<svg"))) {
    const cleanSvg = code
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/\son[a-z]+\s*=/gi, " data-blocked=");
    return `<!doctype html><html><head><meta charset="utf-8">${PREVIEW_CSP}</head><body style="margin:0;padding:12px;display:flex;align-items:center;justify-content:center;background:${bg};color:${theme === "light" ? "#0f172a" : "#f8fafc"};min-height:140px;font-family:system-ui,sans-serif">${cleanSvg}</body></html>`;
  }
  if (norm === "html") {
    const cleanHtml = code.replace(/<script[\s\S]*?<\/script>/gi, "");
    return `<!doctype html><html><head><meta charset="utf-8">${PREVIEW_CSP}<style>body{margin:12px;font-family:system-ui,sans-serif;color:#0f172a;background:#fff}</style></head><body>${cleanHtml}</body></html>`;
  }
  return null;
}

export function CodeBlockView({ language, code }: { language: string | null; code: string }) {
  const [copied, copy] = useTransientCopied(code);
  const [wrapped, setWrapped] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const theme = useDocumentTheme();
  const normLang = (language ?? "").trim().toLowerCase();
  const isMermaid = normLang === "mermaid";
  const isAutoPreview = isMermaid || normLang === "svg";
  const previewDoc = useMemo(
    () => buildSandboxedPreviewDoc(language, code, theme),
    [language, code, theme],
  );
  const [previewMode, setPreviewMode] = useState(() => isAutoPreview && Boolean(previewDoc));
  const highlightedLines = useMemo(
    () =>
      tokenizeCodeBlock(code, language).map((rawTokens, i) => {
        const seen = new Map<string, number>();
        const tokens = rawTokens.map((tok) => {
          const sig = `${tok.kind}:${tok.text.slice(0, 12)}`;
          const c = (seen.get(sig) ?? 0) + 1;
          seen.set(sig, c);
          return { ...tok, id: `${i + 1}-${sig}-${c}` };
        });
        return { lineNo: i + 1, tokens };
      }),
    [code, language],
  );

  const handleDownload = () => {
    try {
      const ext = extensionForCodeLang(language);
      const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `plushkin-snippet.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      /* ignore download errors */
    }
  };

  return (
    <div
      data-testid="markdown-code-block"
      className="my-2 w-full min-w-0 max-w-full overflow-hidden rounded-xl border border-line-strong bg-surface-subtle text-fg shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line bg-tint px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-fg-secondary">
            {language || "code"}
          </span>
          <span className="hidden sm:inline whitespace-nowrap font-mono text-[10px] text-fg-muted">
            {highlightedLines.length} стр.
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {previewDoc && (
            <button
              type="button"
              data-testid="code-preview-toggle"
              aria-pressed={previewMode}
              onClick={() => setPreviewMode((p) => !p)}
              title={previewMode ? "Показать исходный код" : "Показать визуальный превью"}
              className={`inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium transition-colors ${previewMode ? "border-accent/45 bg-accent-soft text-accent" : "border-line bg-surface text-fg-secondary hover:text-fg"}`}
            >
              {previewMode ? <Code2 className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
              <span>{previewMode ? "Код" : "Превью"}</span>
            </button>
          )}
          {previewDoc && previewMode && (
            <button
              type="button"
              data-testid="code-preview-expand"
              onClick={() => setFullscreen(true)}
              title="Развернуть превью на весь экран"
              aria-label="Развернуть превью на весь экран"
              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-line bg-surface text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
          )}
          {!previewMode && (
            <button
              type="button"
              onClick={() => setWrapped((w) => !w)}
              title={wrapped ? "Отключить перенос строк" : "Включить перенос строк"}
              aria-label={wrapped ? "Отключить перенос строк" : "Включить перенос строк"}
              aria-pressed={wrapped}
              className={`inline-flex h-8 w-8 sm:h-6 sm:w-6 items-center justify-center rounded-md border transition-colors ${wrapped ? "border-line-strong bg-tint-strong text-fg" : "border-line bg-surface text-fg-muted hover:text-fg"}`}
            >
              <WrapText className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
            </button>
          )}
          <button
            type="button"
            data-testid="download-code-btn"
            onClick={handleDownload}
            title="Скачать фрагмент кода"
            aria-label="Скачать фрагмент кода"
            className="inline-flex h-8 w-8 sm:h-6 sm:w-6 items-center justify-center rounded-md border border-line bg-surface text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
          >
            <Download className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
          </button>
          <button
            type="button"
            data-testid="copy-code-btn"
            title={copied ? "Скопировано" : "Копировать код"}
            aria-label={copied ? "Скопировано" : "Копировать код"}
            onClick={() => void copy()}
            className="inline-flex h-8 sm:h-6 shrink-0 items-center gap-1 rounded-md border border-line-strong bg-surface px-2.5 sm:px-2 text-[10.5px] font-medium text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-500" />
                <span className="hidden sm:inline">Скопировано</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span className="hidden sm:inline">Копировать</span>
              </>
            )}
          </button>
        </div>
      </div>
      {previewMode && previewDoc ? (
        <iframe
          data-testid={isMermaid ? "markdown-mermaid-preview" : "markdown-artifact-preview"}
          title={`Превью ${language || "artifact"}`}
          sandbox=""
          srcDoc={previewDoc}
          className={`${isMermaid ? (theme === "light" ? "h-52 bg-slate-50" : "h-52 bg-[#0d111a]") : normLang === "svg" ? (theme === "light" ? "h-80 bg-slate-50" : "h-80 bg-[#0d111a]") : "h-64 bg-white"} w-full border-0`}
        />
      ) : (
        <pre
          className={`lsm-scroll max-w-full overflow-x-auto px-3 py-2.5 font-mono text-xs leading-relaxed ${wrapped ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]" : "whitespace-pre"}`}
        >
          <code>
            {highlightedLines.map((row) => (
              <div key={`ln-${row.lineNo}`} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="w-5 shrink-0 select-none text-right text-[10.5px] text-fg-dim/70"
                >
                  {row.lineNo}
                </span>
                <span className="min-w-0 flex-1">
                  {row.tokens.length === 0
                    ? "\n"
                    : row.tokens.map((tok) => (
                        <span key={tok.id} className={TOKEN_CLASSES[tok.kind]}>
                          {tok.text}
                        </span>
                      ))}
                </span>
              </div>
            ))}
          </code>
        </pre>
      )}
      {fullscreen && previewDoc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Полноэкранный превью"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
        >
          <div className="flex h-[82vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
              <span className="font-mono text-xs font-semibold uppercase text-fg-secondary">
                {language || "artifact"} · Превью
              </span>
              <button
                type="button"
                onClick={() => setFullscreen(false)}
                aria-label="Закрыть превью"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-tint text-fg-secondary hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <iframe
              title={`Полноэкранный превью ${language || "artifact"}`}
              sandbox=""
              srcDoc={previewDoc}
              className="h-full w-full flex-1 border-0"
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function InteractiveCheckItem({
  initialChecked,
  persistKey,
  children,
}: {
  initialChecked: boolean;
  persistKey?: string;
  children: ReactNode;
}) {
  const [checked, setChecked] = useState(() => {
    if (!persistKey || typeof window === "undefined") return initialChecked;
    try {
      const saved = window.localStorage.getItem(`lsm.chk.${persistKey}`);
      if (saved === "1") return true;
      if (saved === "0") return false;
    } catch {
      /* ignore storage errors */
    }
    return initialChecked;
  });
  const toggle = () => {
    setChecked((prev) => {
      const next = !prev;
      if (persistKey && typeof window !== "undefined") {
        try {
          window.localStorage.setItem(`lsm.chk.${persistKey}`, next ? "1" : "0");
        } catch {
          /* ignore storage errors */
        }
      }
      return next;
    });
  };
  return (
    <li className="flex items-start gap-2 leading-relaxed">
      <button
        type="button"
        aria-pressed={checked}
        onClick={(e) => {
          e.stopPropagation();
          toggle();
        }}
        title={checked ? "Снять отметку" : "Отметить выполненным"}
        className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
          checked
            ? "border-emerald-500/70 bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
            : "border-line-strong bg-tint text-transparent hover:border-accent"
        }`}
      >
        <Check className="h-2.5 w-2.5" />
      </button>
      <span
        className={`min-w-0 flex-auto break-words [overflow-wrap:anywhere] transition-opacity ${
          checked ? "line-through opacity-60" : ""
        }`}
      >
        {children}
      </span>
    </li>
  );
}

export function CitationBadgeView({
  index,
  source,
}: {
  index: number;
  source: AiMessageSourceDTO;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-block">
      <a
        href={source.url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        data-testid={`ai-citation-${index}`}
        className="mx-0.5 inline-flex -translate-y-0.5 items-center justify-center rounded-full border border-accent/40 bg-accent-soft px-1.5 py-0.25 align-baseline font-mono text-[10px] font-semibold leading-none text-accent transition-colors hover:bg-accent hover:text-white"
      >
        {index}
      </a>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-1/2 z-40 mb-1.5 block w-64 -translate-x-1/2 rounded-xl border border-line-strong bg-surface p-2.5 text-left shadow-xl"
        >
          <span className="flex items-center gap-1.5 text-[10px] font-semibold text-accent">
            <Globe className="h-3 w-3 shrink-0" />
            <span className="truncate">{source.domain}</span>
            <ExternalLink className="ml-auto h-2.5 w-2.5 shrink-0 opacity-70" />
          </span>
          <span className="mt-1 block text-xs font-semibold leading-snug text-fg">
            {source.title}
          </span>
          {source.snippet && (
            <span className="mt-1 block line-clamp-3 text-[11px] leading-relaxed text-fg-secondary">
              {source.snippet}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

export function SpoilerSpan({ children }: { children: ReactNode }) {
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
