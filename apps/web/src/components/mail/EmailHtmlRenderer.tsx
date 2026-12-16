import type { ExchangeMailAttachmentDTO, ExchangeMailInviteInfoDTO } from "@lsm/shared/client";
import { ChevronDown, ChevronUp, Image as ImageIcon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { interceptAppLinkClick } from "../../lib/inviteLinkIntercept";
import { adaptEmailDocumentForDarkMode } from "./emailDarkMode";
import { buildIframeSrcDoc, sanitizeEmailHtml, splitPlainTextQuote } from "./emailSanitizer";
import { EmailAttachmentsBar, MailInviteCard } from "./MailInviteCard";

export interface EmailHtmlRendererProps {
  bodyHtml: string | null;
  bodyText: string | null;
  bodyPreview: string | null;
  subject?: string;
  organizer?: string | null;
  fromEmail?: string | null;
  trustedSender?: boolean;
  attachments?: ExchangeMailAttachmentDTO[];
  hasAttachments?: boolean;
  meetingInvite?: ExchangeMailInviteInfoDTO | null;
  defaultTheme?: "auto" | "light" | "dark";
  themeOverride?: "light" | "dark" | null;
  viewModeOverride?: "html" | "text" | null;
  autoLoadExternalImages?: boolean;
  collapseQuotedText?: boolean;
  messageId: string;
  getAttachmentUrl?: (messageId: string, attachmentId: string, download?: boolean) => string;
  onDownloadAttachment?: (messageId: string, att: ExchangeMailAttachmentDTO) => Promise<void>;
  onFetchAttachmentBlobUrl?: (
    messageId: string,
    att: ExchangeMailAttachmentDTO,
  ) => Promise<string | null>;
  onTrustImageSender?: (email: string) => void;
  onComposeToEmail?: (email: string) => void;
  onAddInviteToCalendar?: () => void;
  onLoadInviteInfo?: (
    messageId: string,
    attachmentId: string,
  ) => Promise<ExchangeMailInviteInfoDTO | null>;
  onRsvpInvite?: (messageId: string, response: "accept" | "tentative" | "decline") => Promise<void>;
}

function renderLinkifiedText(text: string, onComposeToEmail?: (email: string) => void) {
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
            onClick={(e) => interceptAppLinkClick(e, p)}
            className="text-accent underline decoration-accent/40 hover:opacity-85 break-all"
          >
            {p}
          </a>,
        );
      } else if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(p)) {
        parts.push(
          onComposeToEmail ? (
            <button
              key={partKey}
              type="button"
              onClick={() => onComposeToEmail(p)}
              className="text-accent underline decoration-accent/40 hover:opacity-85"
            >
              {p}
            </button>
          ) : (
            <a
              key={partKey}
              href={`mailto:${p}`}
              className="text-accent underline decoration-accent/40 hover:opacity-85"
            >
              {p}
            </a>
          ),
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

function useDocumentTheme(): "light" | "dark" {
  const [appTheme, setAppTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-theme") === "light"
      ? "light"
      : "dark",
  );
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const read = () =>
      setAppTheme(
        document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark",
      );
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  return appTheme;
}

export function EmailHtmlRenderer({
  bodyHtml,
  bodyText,
  bodyPreview,
  subject,
  organizer,
  fromEmail,
  trustedSender = false,
  attachments = [],
  hasAttachments = false,
  meetingInvite = null,
  defaultTheme = "auto",
  themeOverride = null,
  viewModeOverride = null,
  autoLoadExternalImages = false,
  collapseQuotedText = true,
  messageId,
  getAttachmentUrl,
  onDownloadAttachment,
  onFetchAttachmentBlobUrl,
  onTrustImageSender,
  onComposeToEmail,
  onAddInviteToCalendar,
  onLoadInviteInfo,
  onRsvpInvite,
}: EmailHtmlRendererProps) {
  const appTheme = useDocumentTheme();
  const hasHtml = Boolean(bodyHtml?.trim());
  const effectiveAutoImages = autoLoadExternalImages || trustedSender;
  const [imagesAllowed, setImagesAllowed] = useState(effectiveAutoImages);
  const [showQuoted, setShowQuoted] = useState(!collapseQuotedText);
  const [iframeHeight, setIframeHeight] = useState(140);
  const [iframeReady, setIframeReady] = useState(true);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const roRef = useRef<ResizeObserver | null>(null);

  const viewMode: "html" | "text" = viewModeOverride ?? (hasHtml ? "html" : "text");
  const resolvedDefault: "light" | "dark" = defaultTheme === "auto" ? appTheme : defaultTheme;
  const effectiveTheme: "light" | "dark" = themeOverride ?? resolvedDefault;

  const lastSyncedPropsRef = useRef({
    messageId,
    effectiveAutoImages,
    collapseQuotedText,
  });
  useEffect(() => {
    const prev = lastSyncedPropsRef.current;
    const messageChanged = prev.messageId !== messageId;
    if (messageChanged || prev.effectiveAutoImages !== effectiveAutoImages) {
      setImagesAllowed(effectiveAutoImages);
    }
    if (messageChanged || prev.collapseQuotedText !== collapseQuotedText) {
      setShowQuoted(!collapseQuotedText);
    }
    lastSyncedPropsRef.current = {
      messageId,
      effectiveAutoImages,
      collapseQuotedText,
    };
  }, [messageId, effectiveAutoImages, collapseQuotedText]);

  const [cidBlobMap, setCidBlobMap] = useState<Record<string, string> | undefined>(undefined);

  useEffect(() => {
    const cidAtts = attachments.filter((a) => Boolean(a.contentId?.trim()));
    if (cidAtts.length === 0 || !onFetchAttachmentBlobUrl) {
      setCidBlobMap(undefined);
      return;
    }
    let active = true;
    const createdUrls: string[] = [];
    void (async () => {
      const map: Record<string, string> = {};
      await Promise.all(
        cidAtts.map(async (a) => {
          const key = a.contentId!.trim().replace(/^<|>$/g, "").toLowerCase();
          if (!key) return;
          const url = await onFetchAttachmentBlobUrl(messageId, a).catch(() => null);
          if (url) {
            createdUrls.push(url);
            map[key] = url;
          }
        }),
      );
      if (active) {
        setCidBlobMap(Object.keys(map).length > 0 ? map : undefined);
      } else {
        for (const u of createdUrls) URL.revokeObjectURL(u);
      }
    })();
    return () => {
      active = false;
      for (const u of createdUrls) URL.revokeObjectURL(u);
    };
  }, [attachments, messageId, onFetchAttachmentBlobUrl]);

  const cidMap = useMemo(() => {
    if (cidBlobMap) return cidBlobMap;
    if (onFetchAttachmentBlobUrl || !getAttachmentUrl) return undefined;
    const map: Record<string, string> = {};
    let count = 0;
    for (const a of attachments) {
      if (a.contentId) {
        const key = a.contentId.trim().replace(/^<|>$/g, "").toLowerCase();
        if (key) {
          map[key] = getAttachmentUrl(messageId, a.attachmentId, false);
          count += 1;
        }
      }
    }
    return count > 0 ? map : undefined;
  }, [cidBlobMap, onFetchAttachmentBlobUrl, attachments, getAttachmentUrl, messageId]);

  const sanitized = useMemo(
    () =>
      bodyHtml
        ? sanitizeEmailHtml(bodyHtml, imagesAllowed, !showQuoted, effectiveTheme === "dark", cidMap)
        : { html: "", blockedExternalImages: 0, hasQuotedBlock: false },
    [bodyHtml, imagesAllowed, showQuoted, effectiveTheme, cidMap],
  );
  const srcDoc = useMemo(
    () =>
      hasHtml && viewMode === "html"
        ? buildIframeSrcDoc(sanitized.html, effectiveTheme, imagesAllowed)
        : "",
    [hasHtml, viewMode, sanitized.html, effectiveTheme, imagesAllowed],
  );

  const measureIframe = useCallback(() => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc?.body) return;
      const m = Math.max(
        doc.body.scrollHeight,
        Math.ceil(doc.body.getBoundingClientRect().height),
        64,
      );
      setIframeHeight(Math.min(Math.max(m + 8, 64), 20000));
    } catch {
      return;
    }
  }, []);

  const syncIframeDocument = useCallback(() => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (doc?.body && effectiveTheme === "dark") {
        adaptEmailDocumentForDarkMode(doc);
      }
    } catch {
      setIframeReady(true);
      return;
    }
    measureIframe();
    setIframeReady(true);
  }, [effectiveTheme, measureIframe]);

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
    } catch {
      return;
    }
  }, [measureIframe]);

  useEffect(() => {
    if (viewMode !== "html" || !hasHtml || !srcDoc) return;
    if (effectiveTheme === "dark") setIframeReady(false);
    const t = window.setTimeout(() => {
      syncIframeDocument();
      attachRo();
    }, 90);
    return () => {
      window.clearTimeout(t);
      roRef.current?.disconnect();
      roRef.current = null;
    };
  }, [srcDoc, viewMode, hasHtml, effectiveTheme, syncIframeDocument, attachRo]);

  const plainSplit = useMemo(
    () => splitPlainTextQuote(bodyText || bodyPreview || ""),
    [bodyText, bodyPreview],
  );
  const visibleAtts = attachments.filter((a) => !a.isInline);
  const showBlockedBanner =
    hasHtml && sanitized.blockedExternalImages > 0 && !imagesAllowed && viewMode === "html";
  const seamlessLight = appTheme === "light" && effectiveTheme === "light";

  const downloadAllAttachments = () => {
    if (onDownloadAttachment) {
      visibleAtts.forEach((att, idx) => {
        window.setTimeout(() => void onDownloadAttachment(messageId, att), idx * 250);
      });
      return;
    }
    if (!getAttachmentUrl) return;
    visibleAtts.forEach((att, idx) => {
      const url = getAttachmentUrl(messageId, att.attachmentId, true);
      if (!url) return;
      window.setTimeout(() => {
        const a = document.createElement("a");
        a.href = url;
        a.download = att.name;
        a.rel = "noopener noreferrer";
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, idx * 250);
    });
  };

  const icsAttachment = useMemo(
    () =>
      attachments.find(
        (a) =>
          a.name.toLowerCase().endsWith(".ics") ||
          a.contentType.toLowerCase().includes("text/calendar"),
      ) ?? null,
    [attachments],
  );

  return (
    <div data-testid={`email-renderer-${messageId}`} className="space-y-2.5">
      {(meetingInvite || icsAttachment) && (
        <MailInviteCard
          messageId={messageId}
          attachment={icsAttachment}
          nativeInvite={meetingInvite}
          subject={subject}
          organizer={organizer}
          downloadUrl={
            icsAttachment
              ? getAttachmentUrl?.(messageId, icsAttachment.attachmentId, true)
              : undefined
          }
          onDownloadAttachment={onDownloadAttachment}
          onAddToCalendar={onAddInviteToCalendar}
          onLoadInviteInfo={onLoadInviteInfo}
          onRsvpInvite={onRsvpInvite}
        />
      )}
      {showBlockedBanner && (
        <div
          data-testid="email-blocked-images-banner"
          className="inline-flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200"
        >
          <span className="inline-flex items-center gap-1.5">
            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>Внешние изображения скрыты ({sanitized.blockedExternalImages})</span>
          </span>
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="email-load-images-btn"
              onClick={() => setImagesAllowed(true)}
              className="rounded bg-amber-500/25 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-500/40 transition"
            >
              Показать
            </button>
            {fromEmail && onTrustImageSender && (
              <button
                type="button"
                data-testid="email-trust-sender-btn"
                onClick={() => {
                  setImagesAllowed(true);
                  onTrustImageSender(fromEmail);
                }}
                className="rounded border border-amber-400/30 px-2 py-0.5 font-medium text-amber-200 hover:bg-amber-500/20 transition"
              >
                Всегда для отправителя
              </button>
            )}
          </span>
        </div>
      )}

      {hasHtml && viewMode === "html" ? (
        <div
          className={`overflow-hidden rounded-xl transition ${
            seamlessLight
              ? "bg-white"
              : effectiveTheme === "light"
                ? "border border-slate-200 bg-white"
                : "border border-white/[0.06] bg-[#131720]"
          }`}
        >
          <iframe
            ref={iframeRef}
            data-testid={`email-html-iframe-${messageId}`}
            title={`Письмо ${messageId}`}
            sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            srcDoc={srcDoc}
            onLoad={() => {
              syncIframeDocument();
              attachRo();
            }}
            style={{ height: `${iframeHeight}px`, opacity: iframeReady ? 1 : 0 }}
            className="block w-full border-0 transition-opacity duration-75"
          />
          {sanitized.hasQuotedBlock && (
            <div
              className={`border-t px-4 py-1.5 ${
                effectiveTheme === "light"
                  ? "border-slate-100 bg-slate-50/70"
                  : "border-white/[0.06] bg-white/[0.02]"
              }`}
            >
              <button
                type="button"
                data-testid="email-toggle-quote-btn"
                onClick={() => setShowQuoted((s) => !s)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                  effectiveTheme === "light"
                    ? "bg-slate-200/75 text-slate-700 hover:bg-slate-300/80"
                    : "bg-white/10 text-slate-300 hover:bg-white/15"
                }`}
              >
                {showQuoted ? (
                  <>
                    <ChevronUp className="h-3 w-3" />
                    Скрыть цитату
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3 w-3" />
                    ••• Показать цитируемый текст
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div
          data-testid={`email-text-body-${messageId}`}
          className="rounded-xl bg-surface-subtle/70 px-4 py-3.5 text-sm leading-relaxed text-slate-200 break-words"
        >
          {plainSplit.main ? (
            <div className="space-y-0.5">
              {renderLinkifiedText(plainSplit.main, onComposeToEmail)}
            </div>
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
                {showQuoted ? (
                  <>
                    <ChevronUp className="h-3 w-3" />
                    Скрыть цитату
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3 w-3" />
                    ••• Показать цитируемый текст
                  </>
                )}
              </button>
              {showQuoted && (
                <div className="mt-2.5 rounded-lg border-l-2 border-sky-500/40 bg-white/[0.02] p-3 text-xs text-slate-400 space-y-0.5">
                  {renderLinkifiedText(plainSplit.quoted, onComposeToEmail)}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <EmailAttachmentsBar
        messageId={messageId}
        visibleAtts={visibleAtts}
        hasAttachments={hasAttachments}
        getAttachmentUrl={getAttachmentUrl}
        onDownloadAttachment={onDownloadAttachment}
        onFetchAttachmentBlobUrl={onFetchAttachmentBlobUrl}
        onDownloadAll={downloadAllAttachments}
      />
    </div>
  );
}
