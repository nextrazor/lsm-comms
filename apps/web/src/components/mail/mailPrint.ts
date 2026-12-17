import {
  type ExchangeMailAttachmentDTO,
  type ExchangeMailMessageDTO,
  getAttachmentCidLookupKeys,
  selectCidInlineAttachments,
} from "@lsm/shared/client";
import { sanitizeEmailHtml } from "./emailSanitizer";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function printMailThread(
  subject: string,
  messages: ExchangeMailMessageDTO[],
  allowExternalImages = false,
  fetchAttachmentBlobUrl?: (
    messageId: string,
    att: ExchangeMailAttachmentDTO,
  ) => Promise<string | null>,
): Promise<void> {
  if (typeof document === "undefined" || messages.length === 0) return;
  const createdBlobUrls: string[] = [];
  const cidMaps = await Promise.all(
    messages.map(async (m) => {
      const candidates = selectCidInlineAttachments(m.attachments ?? [], m.bodyHtml);
      if (!fetchAttachmentBlobUrl || candidates.length === 0) return undefined;
      const map: Record<string, string> = {};
      await Promise.all(
        candidates.map(async (a) => {
          const url = await fetchAttachmentBlobUrl(m.id, a).catch(() => null);
          if (url) {
            createdBlobUrls.push(url);
            for (const key of getAttachmentCidLookupKeys(a)) {
              if (!map[key]) map[key] = url;
            }
          }
        }),
      );
      return Object.keys(map).length > 0 ? map : undefined;
    }),
  );

  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-same-origin allow-modals");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const cardsHtml = messages
    .map((m, idx) => {
      const sender = m.fromName ? `${m.fromName} <${m.fromEmail || ""}>` : m.fromEmail || "";
      const toStr = m.toRecipients
        .map((r) => (r.name ? `${r.name} <${r.email}>` : r.email))
        .join(", ");
      const ccStr = m.ccRecipients
        .map((r) => (r.name ? `${r.name} <${r.email}>` : r.email))
        .join(", ");
      const dateStr = new Date(m.receivedAt).toLocaleString("ru-RU");
      const bodyHtml = m.bodyHtml
        ? sanitizeEmailHtml(m.bodyHtml, allowExternalImages, false, false, cidMaps[idx]).html
        : `<pre style="white-space:pre-wrap;font-family:inherit;margin:0;">${esc(m.bodyText || m.bodyPreview || "")}</pre>`;
      const attHtml =
        m.attachments && m.attachments.length > 0
          ? `<div class="atts"><strong>Вложения:</strong> ${m.attachments.map((a) => esc(a.name)).join(", ")}</div>`
          : "";
      return `<article class="msg">
        <header class="msg-head">
          <div><strong>От:</strong> ${esc(sender)}</div>
          <div><strong>Дата:</strong> ${esc(dateStr)}</div>
          ${toStr ? `<div><strong>Кому:</strong> ${esc(toStr)}</div>` : ""}
          ${ccStr ? `<div><strong>Копия:</strong> ${esc(ccStr)}</div>` : ""}
        </header>
        <div class="msg-body">${bodyHtml}</div>
        ${attHtml}
      </article>`;
    })
    .join("");

  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src ${allowExternalImages ? "'self' data: cid: blob: https: http:" : "'self' data: cid: blob:"}; font-src data:;`;
  const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><title>${esc(subject)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 24px; line-height: 1.5; font-size: 13px; }
  h1 { font-size: 18px; margin: 0 0 16px; border-bottom: 2px solid #e5e7eb; padding-bottom: 8px; }
  .msg { border: 1px solid #e5e7eb; border-radius: 8px; padding: 14px 16px; margin-bottom: 16px; page-break-inside: avoid; }
  .msg-head { font-size: 12px; color: #4b5563; border-bottom: 1px solid #f3f4f6; padding-bottom: 8px; margin-bottom: 10px; }
  .msg-body img { max-width: 100%; height: auto; }
  .msg-body table { border-collapse: collapse; max-width: 100%; }
  .msg-body td, .msg-body th { border: 1px solid #d1d5db; padding: 4px 8px; }
  .atts { margin-top: 10px; padding-top: 8px; border-top: 1px solid #f3f4f6; font-size: 11px; color: #6b7280; }
</style></head><body><h1>${esc(subject)}</h1>${cardsHtml}</body></html>`;

  const win = iframe.contentWindow;
  if (!win) {
    iframe.remove();
    for (const u of createdBlobUrls) URL.revokeObjectURL(u);
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  window.setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      window.setTimeout(() => {
        iframe.remove();
        for (const u of createdBlobUrls) URL.revokeObjectURL(u);
      }, 1500);
    }
  }, 150);
}
