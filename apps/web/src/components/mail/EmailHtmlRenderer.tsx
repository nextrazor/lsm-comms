import type { ExchangeMailAttachmentDTO } from "@lsm/shared/client";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  Image as ImageIcon,
  Moon,
  Paperclip,
  Sun,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface EmailHtmlRendererProps {
  bodyHtml: string | null;
  bodyText: string | null;
  bodyPreview: string | null;
  attachments?: ExchangeMailAttachmentDTO[];
  hasAttachments?: boolean;
  defaultTheme?: "light" | "dark";
  autoLoadExternalImages?: boolean;
  collapseQuotedText?: boolean;
  messageId: string;
}

const DANGEROUS_TAGS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "applet",
  "form",
  "base",
  "noscript",
  "link",
]);
const isExternalUrl = (url: string) => /^(?:https?:)?\/\//i.test(url.trim());
function isDangerousHref(url: string, isMedia = false): boolean {
  const cleaned = url.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (cleaned.startsWith("javascript:") || cleaned.startsWith("vbscript:")) return true;
  if (cleaned.startsWith("data:"))
    return !isMedia || !/^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,/i.test(cleaned);
  return false;
}
const escFallback = (t: string) =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function stripExternalCssUrls(css: string, onBlocked: () => void): string {
  return css.replace(/url\s*\(\s*([^)]+)\)/gi, (full, inner: string) => {
    const decoded = inner
      .trim()
      .replace(/^['"]|['"]$/g, "")
      .replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex: string) => {
        const cp = parseInt(hex, 16);
        return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      });
    if (/^(?:data:image\/(png|jpe?g|gif|webp);base64,|cid:)/i.test(decoded)) return full;
    onBlocked();
    return "none";
  });
}

export function sanitizeEmailHtml(
  rawHtml: string,
  allowExternalImages: boolean,
  collapseQuotes: boolean,
) {
  let blockedExternalImages = 0;
  let hasQuotedBlock = false;
  try {
    const doc = new DOMParser().parseFromString(rawHtml, "text/html");
    doc.querySelectorAll("meta").forEach((m) => {
      const he = m.getAttribute("http-equiv")?.toLowerCase();
      if (he === "refresh" || he === "content-security-policy") m.remove();
    });
    doc.querySelectorAll("style").forEach((s) => {
      let css = (s.textContent || "")
        .replace(/@import[^;]*;?/gi, "")
        .replace(/expression\s*\([^)]*\)/gi, "");
      if (!allowExternalImages)
        css = stripExternalCssUrls(css, () => {
          blockedExternalImages += 1;
        });
      s.textContent = css;
    });
    for (const el of Array.from(doc.body.querySelectorAll("*"))) {
      const tag = el.tagName.toLowerCase();
      if (DANGEROUS_TAGS.has(tag)) {
        el.remove();
        continue;
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value;
        if (name.startsWith("on") || name === "srcdoc" || name === "formaction") {
          el.removeAttribute(attr.name);
          continue;
        }
        if (
          (name === "href" || name === "xlink:href" || name === "action") &&
          isDangerousHref(val, false)
        ) {
          el.removeAttribute(attr.name);
          continue;
        }
        if (
          (name === "src" || name === "poster" || name === "background") &&
          isDangerousHref(val, true)
        ) {
          el.removeAttribute(attr.name);
          continue;
        }
        if (name === "style" && !allowExternalImages && /url\s*\(/i.test(val))
          el.setAttribute(
            "style",
            stripExternalCssUrls(val, () => {
              blockedExternalImages += 1;
            }),
          );
      }
      if (tag === "a" || tag === "area") {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
      if (tag === "img") {
        const src = el.getAttribute("src") || "";
        if (!allowExternalImages && isExternalUrl(src)) {
          blockedExternalImages += 1;
          el.setAttribute("data-blocked-src", src);
          el.removeAttribute("src");
          el.setAttribute("alt", el.getAttribute("alt") || "Изображение скрыто");
          el.classList.add("lsm-blocked-img");
        }
      }
      if (
        el.classList.contains("gmail_quote") ||
        el.classList.contains("yahoo_quoted") ||
        el.id === "divRplyFwdMsg" ||
        el.id === "appendonsend" ||
        (tag === "blockquote" && el.getAttribute("type") === "cite")
      ) {
        hasQuotedBlock = true;
        if (collapseQuotes) el.classList.add("lsm-quoted-hidden");
      }
    }
    const styles = Array.from(doc.head.querySelectorAll("style"))
      .map((s) => `<style>${s.textContent || ""}</style>`)
      .join("\n");
    return { html: `${styles}${doc.body.innerHTML}`, blockedExternalImages, hasQuotedBlock };
  } catch {
    return {
      html: `<pre style="white-space:pre-wrap;font-family:inherit;margin:0">${escFallback(rawHtml)}</pre>`,
      blockedExternalImages: 0,
      hasQuotedBlock: false,
    };
  }
}

function buildIframeSrcDoc(
  sanitizedHtml: string,
  theme: "light" | "dark",
  allowExternalImages: boolean,
): string {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src ${allowExternalImages ? "data: cid: blob: https: http:" : "data: cid: blob:"}; font-src ${allowExternalImages ? "data: https: http:" : "data:"};`;
  const themeCss =
    theme === "dark"
      ? `html,body{background-color:#131c26!important;color:#e2e8f0!important}a{color:#60a5fa!important}blockquote{border-left:3px solid #3390ec!important;margin:10px 0!important;padding:6px 12px!important;color:#94a3b8!important;background:rgba(255,255,255,.03)!important}hr{border:none;border-top:1px solid rgba(255,255,255,.12)}table{border-color:rgba(255,255,255,.14)!important}pre,code{background:rgba(255,255,255,.06)!important;color:#e2e8f0!important}`
      : `html,body{background-color:#fff;color:#1e293b}a{color:#2563eb}blockquote{border-left:3px solid #cbd5e1;margin:10px 0;padding:6px 12px;color:#475569}hr{border:none;border-top:1px solid #e2e8f0}pre,code{background:#f1f5f9;color:#0f172a}`;
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"/><meta http-equiv="Content-Security-Policy" content="${csp}"/><meta name="viewport" content="width=device-width,initial-scale=1"/><style>*{box-sizing:border-box}html,body{margin:0;padding:0;height:auto;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,Arial,sans-serif;font-size:14px;line-height:1.6;overflow-wrap:break-word;word-wrap:break-word;overflow-x:auto}body{padding:18px 20px;overflow-y:visible}img{max-width:100%;height:auto}img.lsm-blocked-img{display:inline-block;padding:4px 8px;border:1px dashed #94a3b8;border-radius:6px;font-size:11px;color:#64748b;background:rgba(148,163,184,.12)}table{max-width:100%;border-collapse:collapse}pre{white-space:pre-wrap;padding:10px 12px;border-radius:8px;font-size:12.5px}.lsm-quoted-hidden{display:none!important}${themeCss}</style></head><body>${sanitizedHtml}</body></html>`;
}

function splitPlainTextQuote(text: string): { main: string; quoted: string | null } {
  for (const re of [
    /\n-{2,}\s*(?:Исходное сообщение|Original Message|Пересылаемое сообщение|Forwarded message)[\s\S]*$/i,
    /\n(?:From|От):\s+.+\n(?:Sent|Date|Отправлено|Дата):\s+[\s\S]*$/i,
    /\nOn .+ wrote:\s*\n[\s\S]*$/i,
    /\n\d{1,2}[./-]\d{1,2}[./-]\d{2,4}.+написал\(а\):[\s\S]*$/i,
  ]) {
    const m = re.exec(text);
    if (m && m.index > 0)
      return { main: text.slice(0, m.index).trimEnd(), quoted: text.slice(m.index).trimStart() };
  }
  return { main: text, quoted: null };
}

function renderLinkifiedText(text: string) {
  const tokenRe = /(https?:\/\/[^\s<>()]+|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
  const renderedLines: ReactNode[] = [];
  let lineOffset = 0;
  for (const line of text.split("\n")) {
    const lineKey = `line-${lineOffset}`;
    lineOffset += line.length + 1;
    const qm = /^(>+)\s?(.*)$/.exec(line);
    const content = qm ? (qm[2] ?? "") : line;
    const depth = qm ? Math.min(3, qm[1]?.length ?? 1) : 0;
    const parts: ReactNode[] = [];
    let partSeq = 0;
    for (const p of content.split(tokenRe)) {
      partSeq += 1;
      const partKey = `${lineKey}-tok-${partSeq}`;
      if (/^https?:\/\//i.test(p)) {
        parts.push(
          <a
            key={partKey}
            href={p}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sky-400 underline decoration-sky-400/40 hover:text-sky-300 break-all"
          >
            {p}
          </a>,
        );
      } else if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(p)) {
        parts.push(
          <a
            key={partKey}
            href={`mailto:${p}`}
            className="text-sky-400 underline decoration-sky-400/40 hover:text-sky-300"
          >
            {p}
          </a>,
        );
      } else {
        parts.push(<span key={partKey}>{p}</span>);
      }
    }
    renderedLines.push(
      depth > 0 ? (
        <div
          key={lineKey}
          style={{ marginLeft: `${(depth - 1) * 10}px` }}
          className="border-l-2 border-sky-500/40 pl-3 text-slate-400"
        >
          {parts.length ? parts : "\u00A0"}
        </div>
      ) : (
        <div key={lineKey} className="min-h-[1.25em]">
          {parts.length ? parts : "\u00A0"}
        </div>
      ),
    );
  }
  return renderedLines;
}

const fmtBytes = (b: number) =>
  !b || b <= 0
    ? ""
    : b < 1024
      ? `${b} Б`
      : b < 1024 * 1024
        ? `${(b / 1024).toFixed(1)} КБ`
        : `${(b / (1024 * 1024)).toFixed(1)} МБ`;

export function EmailHtmlRenderer({
  bodyHtml,
  bodyText,
  bodyPreview,
  attachments = [],
  hasAttachments = false,
  defaultTheme = "light",
  autoLoadExternalImages = false,
  collapseQuotedText = true,
  messageId,
}: EmailHtmlRendererProps) {
  const hasHtml = Boolean(bodyHtml?.trim());
  const [viewMode, setViewMode] = useState<"html" | "text">(hasHtml ? "html" : "text");
  const [theme, setTheme] = useState<"light" | "dark">(defaultTheme);
  const [imagesAllowed, setImagesAllowed] = useState(autoLoadExternalImages);
  const [showQuoted, setShowQuoted] = useState(!collapseQuotedText);
  const [iframeHeight, setIframeHeight] = useState(180);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const roRef = useRef<ResizeObserver | null>(null);

  useEffect(() => setTheme(defaultTheme), [defaultTheme]);
  const lastSyncedPropsRef = useRef({
    messageId,
    autoLoadExternalImages,
    collapseQuotedText,
    hasHtml,
  });
  useEffect(() => {
    const prev = lastSyncedPropsRef.current;
    const messageChanged = prev.messageId !== messageId;
    if (messageChanged || prev.autoLoadExternalImages !== autoLoadExternalImages) {
      setImagesAllowed(autoLoadExternalImages);
    }
    if (messageChanged || prev.collapseQuotedText !== collapseQuotedText) {
      setShowQuoted(!collapseQuotedText);
    }
    if (messageChanged || prev.hasHtml !== hasHtml) {
      setViewMode(hasHtml ? "html" : "text");
    }
    lastSyncedPropsRef.current = {
      messageId,
      autoLoadExternalImages,
      collapseQuotedText,
      hasHtml,
    };
  }, [messageId, autoLoadExternalImages, collapseQuotedText, hasHtml]);

  const sanitized = useMemo(
    () =>
      bodyHtml
        ? sanitizeEmailHtml(bodyHtml, imagesAllowed, !showQuoted)
        : { html: "", blockedExternalImages: 0, hasQuotedBlock: false },
    [bodyHtml, imagesAllowed, showQuoted],
  );
  const srcDoc = useMemo(
    () =>
      hasHtml && viewMode === "html" ? buildIframeSrcDoc(sanitized.html, theme, imagesAllowed) : "",
    [hasHtml, viewMode, sanitized.html, theme, imagesAllowed],
  );

  const measureIframe = useCallback(() => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc?.body) return;
      const m = Math.max(
        doc.body.scrollHeight,
        Math.ceil(doc.body.getBoundingClientRect().height),
        80,
      );
      setIframeHeight(Math.min(Math.max(m + 16, 80), 20000));
    } catch {}
  }, []);

  const attachRo = useCallback(() => {
    roRef.current?.disconnect();
    roRef.current = null;
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc?.body) return;
      if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(measureIframe);
        ro.observe(doc.body);
        roRef.current = ro;
      }
      for (const img of doc.querySelectorAll("img")) {
        if (!img.complete) {
          img.addEventListener("load", measureIframe, { once: true });
          img.addEventListener("error", measureIframe, { once: true });
        }
      }
    } catch {}
  }, [measureIframe]);

  useEffect(() => {
    if (viewMode !== "html" || !hasHtml || !srcDoc) return;
    const t = window.setTimeout(() => {
      measureIframe();
      attachRo();
    }, 120);
    return () => {
      window.clearTimeout(t);
      roRef.current?.disconnect();
      roRef.current = null;
    };
  }, [srcDoc, viewMode, hasHtml, measureIframe, attachRo]);

  const plainSplit = useMemo(
    () => splitPlainTextQuote(bodyText || bodyPreview || ""),
    [bodyText, bodyPreview],
  );
  const visibleAtts = attachments.filter((a) => !a.isInline);
  const quoteBtnLabel = showQuoted ? (
    <>
      <ChevronUp className="h-3 w-3" />
      Скрыть цитируемый текст
    </>
  ) : (
    <>
      <ChevronDown className="h-3 w-3" />
      ••• Показать цитируемый текст
    </>
  );

  return (
    <div data-testid={`email-renderer-${messageId}`} className="space-y-2.5">
      {hasHtml && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5">
            {sanitized.blockedExternalImages > 0 && !imagesAllowed && viewMode === "html" && (
              <div
                data-testid="email-blocked-images-banner"
                className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-amber-200"
              >
                <ImageIcon className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>Внешние изображения скрыты ({sanitized.blockedExternalImages})</span>
                <button
                  type="button"
                  data-testid="email-load-images-btn"
                  onClick={() => setImagesAllowed(true)}
                  className="rounded bg-amber-500/25 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-500/40 transition"
                >
                  Показать
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 ml-auto">
            {viewMode === "html" && (
              <button
                type="button"
                data-testid="email-theme-toggle-btn"
                onClick={() => setTheme((p) => (p === "light" ? "dark" : "light"))}
                title={
                  theme === "light"
                    ? "Переключить лист на тёмную тему"
                    : "Переключить лист на светлую тему"
                }
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2 py-1 text-slate-300 hover:text-white transition"
              >
                {theme === "light" ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}
                <span>{theme === "light" ? "Тёмный фон" : "Светлый лист"}</span>
              </button>
            )}
            <button
              type="button"
              data-testid="email-mode-toggle-btn"
              onClick={() => setViewMode((m) => (m === "html" ? "text" : "html"))}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2 py-1 text-slate-300 hover:text-white transition"
            >
              {viewMode === "html" ? (
                <>
                  <FileText className="h-3 w-3" />
                  <span>Только текст</span>
                </>
              ) : (
                <>
                  <Eye className="h-3 w-3" />
                  <span>HTML-версия</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {hasHtml && viewMode === "html" ? (
        <div
          className={`overflow-hidden rounded-xl border ${theme === "light" ? "border-white/15 bg-white shadow-sm" : "border-white/[0.08] bg-surface-subtle"}`}
        >
          <iframe
            ref={iframeRef}
            data-testid={`email-html-iframe-${messageId}`}
            title={`Письмо ${messageId}`}
            sandbox="allow-same-origin allow-popups"
            srcDoc={srcDoc}
            onLoad={() => {
              measureIframe();
              attachRo();
            }}
            style={{ height: `${iframeHeight}px` }}
            className="block w-full border-0"
          />
          {sanitized.hasQuotedBlock && (
            <div
              className={`border-t px-4 py-1.5 ${theme === "light" ? "border-slate-200 bg-slate-50" : "border-white/[0.06] bg-surface"}`}
            >
              <button
                type="button"
                data-testid="email-toggle-quote-btn"
                onClick={() => setShowQuoted((s) => !s)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${theme === "light" ? "bg-slate-200/80 text-slate-700 hover:bg-slate-300/80" : "bg-white/10 text-slate-300 hover:bg-white/15"}`}
              >
                {quoteBtnLabel}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div
          data-testid={`email-text-body-${messageId}`}
          className="rounded-xl border border-white/[0.06] bg-surface-subtle/90 p-4 text-sm leading-relaxed text-slate-200 break-words"
        >
          {plainSplit.main ? (
            <div className="space-y-0.5">{renderLinkifiedText(plainSplit.main)}</div>
          ) : (
            <span className="text-slate-500">(Пустое сообщение)</span>
          )}
          {plainSplit.quoted && (
            <div className="mt-3 pt-2 border-t border-white/[0.06]">
              <button
                type="button"
                data-testid="email-toggle-quote-btn"
                onClick={() => setShowQuoted((s) => !s)}
                className="inline-flex items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/[0.12] transition"
              >
                {quoteBtnLabel}
              </button>
              {showQuoted && (
                <div className="mt-2.5 rounded-lg border-l-2 border-sky-500/40 bg-white/[0.02] p-3 text-xs text-slate-400 space-y-0.5">
                  {renderLinkifiedText(plainSplit.quoted)}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {(visibleAtts.length > 0 || hasAttachments) && (
        <div
          data-testid="email-attachments-bar"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] bg-surface-subtle px-3 py-2"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
            <Paperclip className="h-3.5 w-3.5 text-sky-400" />
            Вложения:
          </span>
          {visibleAtts.length > 0 ? (
            visibleAtts.map((att) => (
              <span
                key={att.attachmentId}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-xs text-slate-200"
              >
                <span className="max-w-[200px] truncate font-medium">{att.name}</span>
                {att.size > 0 && (
                  <span className="text-[10px] text-slate-400">{fmtBytes(att.size)}</span>
                )}
              </span>
            ))
          ) : (
            <span className="text-xs text-slate-400">Есть вложения на сервере Exchange</span>
          )}
        </div>
      )}
    </div>
  );
}
