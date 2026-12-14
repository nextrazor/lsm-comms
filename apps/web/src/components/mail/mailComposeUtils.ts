import type {
  ExchangeMailImportance,
  ExchangeMailMessageDTO,
  ExchangeMailSettingsDTO,
  ForwardExchangeMailAttachmentRef,
  SendExchangeMailAttachmentInput,
  SendExchangeMailInput,
} from "@lsm/shared/client";
import type { MailComposeInitial } from "../MailPanel";
import { sanitizeEditorHtml } from "./emailSanitizer";

const EMAIL_VALID_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const escComposeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function queryEditorFormatState(): { formats: Record<string, boolean>; fontSize: string } {
  const block =
    typeof document.queryCommandValue === "function"
      ? document.queryCommandValue("formatBlock").replace(/[<>]/g, "").toLowerCase()
      : "";
  const fs =
    typeof document.queryCommandValue === "function" ? document.queryCommandValue("fontSize") : "";
  return {
    fontSize: fs === "2" || fs === "3" || fs === "4" ? fs : "3",
    formats: {
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      underline: document.queryCommandState("underline"),
      strikeThrough: document.queryCommandState("strikeThrough"),
      insertUnorderedList: document.queryCommandState("insertUnorderedList"),
      insertOrderedList: document.queryCommandState("insertOrderedList"),
      justifyLeft: document.queryCommandState("justifyLeft"),
      justifyCenter: document.queryCommandState("justifyCenter"),
      justifyRight: document.queryCommandState("justifyRight"),
      "block:h2": block === "h2",
      "block:blockquote": block === "blockquote",
    },
  };
}

export function computeComposeInitSignature(
  initial: MailComposeInitial | null | undefined,
): string {
  return JSON.stringify([
    initial?.mode,
    initial?.to,
    initial?.cc,
    initial?.bcc,
    initial?.subject,
    initial?.replyToMessageId,
    initial?.draftId,
    initial?.body,
    initial?.bodyHtml?.length ?? 0,
    initial?.importance,
    initial?.attachments?.length ?? 0,
    initial?.existingAttachments?.length ?? 0,
  ]);
}

export function mapSavedDraftAttachments(
  savedMessage: ExchangeMailMessageDTO,
  localAttachments: Array<SendExchangeMailAttachmentInput & { size: number }>,
  sentLocalSnapshot: Set<string>,
): {
  nextExisting: Array<ForwardExchangeMailAttachmentRef & { size: number }>;
  remainingLocal: Array<SendExchangeMailAttachmentInput & { size: number }>;
} | null {
  const nonInline = savedMessage.attachments.filter((a) => !a.isInline);
  if (nonInline.length === 0) return null;
  return {
    nextExisting: nonInline.map((a) => ({
      messageId: savedMessage.id,
      attachmentId: a.attachmentId,
      name: a.name,
      contentType: a.contentType,
      size: a.size,
    })),
    remainingLocal: localAttachments.filter((a) => !sentLocalSnapshot.has(`${a.name}:${a.size}`)),
  };
}

export function mergeUniqueRecipients(prev: string[], picked: string[]): string[] {
  return [...prev, ...picked.filter((e) => !prev.some((x) => x.toLowerCase() === e.toLowerCase()))];
}

export function getComposeModeLabel(
  mode: MailComposeInitial["mode"] | undefined,
  draftId: string | undefined,
): string {
  if (mode === "reply_all") return "Ответ всем";
  if (mode === "reply") return "Ответ";
  if (mode === "forward") return "Пересылка";
  return draftId ? "Черновик" : "Новое письмо";
}

export function mentionsMissingAttachment(subject: string, plainBody: string): boolean {
  return /(?:во вложении|приложил|прикреп|прилагаю|attached|attachment)/i.test(
    `${subject} ${plainBody.replace(/^--\n[\s\S]*$/m, "")}`,
  );
}

export function computeComposeInitialBodies(
  initial: MailComposeInitial | null | undefined,
  st: ExchangeMailSettingsDTO,
): { fullText: string; fullHtml: string; format: "html" | "text" } {
  const hasInitialHtml = Boolean(initial?.bodyHtml?.trim());
  const addSignature =
    !initial?.draftId && !hasInitialHtml && st.signatureEnabled && Boolean(st.signatureText.trim());
  const plainSig = addSignature ? `\n\n--\n${st.signatureText.replace(/<[^>]+>/g, "").trim()}` : "";
  const fullText = `${initial?.body ?? ""}${plainSig}`;
  const fullHtml = hasInitialHtml
    ? sanitizeEditorHtml(initial!.bodyHtml!, st.autoLoadExternalImages)
    : addSignature && st.signatureIsHtml
      ? `${initial?.body ? `<div>${escComposeHtml(initial.body).replace(/\n/g, "<br/>")}</div>` : "<div><br/></div>"}<br/><div>${sanitizeEditorHtml(st.signatureText, false)}</div>`
      : fullText
        ? `<div>${escComposeHtml(fullText).replace(/\n/g, "<br/>")}</div>`
        : "";
  return { fullText, fullHtml, format: hasInitialHtml ? "html" : st.defaultComposeFormat };
}

export function validateComposeInputs(opts: {
  toList: string[];
  ccList: string[];
  bccList: string[];
  subject: string;
  currentPlain: string;
  currentHtml: string;
  isHtml: boolean;
  hasQuotedText: boolean;
  attachmentsCount: number;
  allowEmptySubject: boolean;
}): { error?: string; warnNoSubject?: boolean } {
  if (!opts.toList.length) return { error: "Укажите хотя бы одного получателя" };
  const badAddr = [...opts.toList, ...opts.ccList, ...opts.bccList].find(
    (e) => !EMAIL_VALID_RE.test(e),
  );
  if (badAddr) return { error: `Некорректный email адрес: «${badAddr}»` };
  if (!opts.subject.trim() && !opts.allowEmptySubject) return { warnNoSubject: true };
  const hasInlineImage = opts.isHtml && /<img\b/i.test(opts.currentHtml);
  if (!opts.currentPlain && !hasInlineImage && !opts.hasQuotedText && opts.attachmentsCount === 0) {
    return { error: "Введите текст письма" };
  }
  return {};
}

function extractClientInlineImages(html: string): {
  html: string;
  inlineAttachments: SendExchangeMailAttachmentInput[];
} {
  const inlineAttachments: SendExchangeMailAttachmentInput[] = [];
  let idx = 0;
  const rewritten = html.replace(
    /src=(["'])data:(image\/(?:png|jpe?g|gif|webp));base64,([A-Za-z0-9+/=\r\n]+)\1/gi,
    (_m, q: string, mime: string, b64: string) => {
      idx += 1;
      const ext = mime.split("/")[1]?.replace("jpeg", "jpg") || "png";
      const contentId = `lsm-inline-${Date.now()}-${idx}@lsm.local`;
      inlineAttachments.push({
        name: `inline-${idx}.${ext}`,
        contentType: mime.toLowerCase(),
        contentBase64: b64.replace(/\s+/g, ""),
        isInline: true,
        contentId,
      });
      return `src=${q}cid:${contentId}${q}`;
    },
  );
  return { html: rewritten, inlineAttachments };
}

export function buildComposeSendPayload(opts: {
  toList: string[];
  ccList: string[];
  bccList: string[];
  subject: string;
  currentPlain: string;
  currentHtml: string;
  isHtml: boolean;
  importance: ExchangeMailImportance;
  includeQuote: boolean;
  quotedHtml?: string | null;
  quotedText?: string | null;
  replyToMessageId?: string;
  replyMode?: "new" | "reply" | "reply_all" | "forward";
  saveAsDraft: boolean;
  draftId?: string;
  requestReadReceipt?: boolean;
  attachments: Array<SendExchangeMailAttachmentInput & { size: number }>;
  existingAttachments: Array<ForwardExchangeMailAttachmentRef & { size: number }>;
}): SendExchangeMailInput {
  let finalBody = opts.isHtml
    ? sanitizeEditorHtml(
        opts.currentHtml || escComposeHtml(opts.currentPlain).replace(/\n/g, "<br/>"),
        true,
      )
    : opts.currentPlain;

  const extractedInline = opts.isHtml
    ? extractClientInlineImages(finalBody)
    : { html: finalBody, inlineAttachments: [] };
  finalBody = extractedInline.html;

  if (opts.includeQuote && (opts.quotedHtml || opts.quotedText)) {
    if (opts.isHtml) {
      const qb = opts.quotedHtml
        ? sanitizeEditorHtml(opts.quotedHtml, true)
        : `<pre style="font-family:inherit;white-space:pre-wrap;margin:0">${escComposeHtml(opts.quotedText || "")}</pre>`;
      finalBody = `<div>${finalBody}</div><br/><blockquote type="cite" class="gmail_quote" style="margin:8px 0 0 0;border-left:3px solid #cbd5e1;padding-left:12px;color:#475569;">${qb}</blockquote>`;
    } else {
      finalBody = `${finalBody}\n\n${opts.quotedText || ""}`;
    }
  }

  const combinedAttachments: SendExchangeMailAttachmentInput[] = [
    ...opts.attachments.map(({ name, contentType, contentBase64 }) => ({
      name,
      contentType,
      contentBase64,
    })),
    ...extractedInline.inlineAttachments,
  ];

  return {
    to: opts.toList,
    cc: opts.ccList,
    bcc: opts.bccList,
    subject: opts.subject.trim() || (opts.saveAsDraft ? "" : "(Без темы)"),
    body: finalBody,
    isHtml: opts.isHtml,
    importance: opts.importance,
    replyToMessageId: opts.replyToMessageId,
    replyMode: opts.replyMode ?? "new",
    saveAsDraft: opts.saveAsDraft,
    draftId: opts.draftId,
    requestReadReceipt: opts.requestReadReceipt || undefined,
    attachments: combinedAttachments.length > 0 ? combinedAttachments : undefined,
    forwardAttachments:
      opts.existingAttachments.length > 0
        ? opts.existingAttachments.map(({ messageId, attachmentId, name, contentType }) => ({
            messageId,
            attachmentId,
            name,
            contentType,
          }))
        : undefined,
  };
}
