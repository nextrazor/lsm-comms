import {
  applySignatureToHtmlBody,
  applySignatureToPlainBody,
  buildComposeSendPayload as buildComposeSendPayloadShared,
  computeComposeInitialBodies as computeComposeInitialBodiesShared,
  computeComposeInitSignature,
  detectSignatureIdInHtml,
  type ExchangeMailSettingsDTO,
  escComposeHtml,
  getComposeModeLabel,
  getNormalizedMailSignatures,
  type MailSignatureDTO,
  mapSavedDraftAttachments,
  mentionsMissingAttachment,
  mergeUniqueRecipients,
  resolveDefaultMailSignature,
  type SendExchangeMailInput,
  validateComposeInputs,
} from "@lsm/shared/client";
import type { MailComposeInitial } from "../MailPanel";
import { sanitizeEditorHtml } from "./emailSanitizer";

export {
  computeComposeInitSignature,
  detectSignatureIdInHtml,
  escComposeHtml,
  getComposeModeLabel,
  getNormalizedMailSignatures,
  mapSavedDraftAttachments,
  mentionsMissingAttachment,
  mergeUniqueRecipients,
  resolveDefaultMailSignature,
};

export function applyComposeSignature(opts: {
  composeFormat: "html" | "text";
  currentHtml: string;
  currentPlain: string;
  signature: MailSignatureDTO | null;
}): { nextHtml: string; nextPlain: string } {
  if (opts.composeFormat === "html") {
    const nextHtml = applySignatureToHtmlBody(opts.currentHtml, opts.signature, sanitizeEditorHtml);
    return { nextHtml, nextPlain: applySignatureToPlainBody(opts.currentPlain, opts.signature) };
  }
  const nextPlain = applySignatureToPlainBody(opts.currentPlain, opts.signature);
  return { nextHtml: opts.currentHtml, nextPlain };
}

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

export function computeComposeInitialBodies(
  initial: MailComposeInitial | null | undefined,
  st: ExchangeMailSettingsDTO,
): { fullText: string; fullHtml: string; format: "html" | "text" } {
  return computeComposeInitialBodiesShared(initial, st, sanitizeEditorHtml);
}

function buildComposeSendPayload(
  opts: Omit<Parameters<typeof buildComposeSendPayloadShared>[0], "sanitizeHtml">,
): SendExchangeMailInput {
  return buildComposeSendPayloadShared({ ...opts, sanitizeHtml: sanitizeEditorHtml });
}

export function prepareComposeSubmission(
  opts: Omit<Parameters<typeof buildComposeSendPayloadShared>[0], "sanitizeHtml"> & {
    allowEmptySubject: boolean;
  },
): { payload: SendExchangeMailInput | null; error?: string; warnNoSubject?: boolean } {
  if (!opts.saveAsDraft) {
    const check = validateComposeInputs({
      toList: opts.toList,
      ccList: opts.ccList,
      bccList: opts.bccList,
      subject: opts.subject,
      currentPlain: opts.currentPlain,
      currentHtml: opts.currentHtml,
      isHtml: opts.isHtml,
      hasQuotedText: Boolean(opts.quotedText),
      attachmentsCount: opts.attachments.length + opts.existingAttachments.length,
      allowEmptySubject: opts.allowEmptySubject,
    });
    if (check.error) return { payload: null, error: check.error };
    if (check.warnNoSubject) return { payload: null, warnNoSubject: true };
  }
  return { payload: buildComposeSendPayload(opts) };
}
