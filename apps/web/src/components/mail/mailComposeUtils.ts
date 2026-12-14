import {
  buildComposeSendPayload as buildComposeSendPayloadShared,
  computeComposeInitialBodies as computeComposeInitialBodiesShared,
  computeComposeInitSignature,
  type ExchangeMailSettingsDTO,
  escComposeHtml,
  getComposeModeLabel,
  mapSavedDraftAttachments,
  mentionsMissingAttachment,
  mergeUniqueRecipients,
  type SendExchangeMailInput,
  validateComposeInputs,
} from "@lsm/shared/client";
import type { MailComposeInitial } from "../MailPanel";
import { sanitizeEditorHtml } from "./emailSanitizer";

export {
  computeComposeInitSignature,
  escComposeHtml,
  getComposeModeLabel,
  mapSavedDraftAttachments,
  mentionsMissingAttachment,
  mergeUniqueRecipients,
  validateComposeInputs,
};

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

export function buildComposeSendPayload(
  opts: Omit<Parameters<typeof buildComposeSendPayloadShared>[0], "sanitizeHtml">,
): SendExchangeMailInput {
  return buildComposeSendPayloadShared({ ...opts, sanitizeHtml: sanitizeEditorHtml });
}
