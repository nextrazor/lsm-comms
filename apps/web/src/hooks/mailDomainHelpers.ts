import {
  buildDraftComposeInitial,
  buildMeetingDraftFromMail,
  buildQuickReplySendPayload as buildQuickReplySendPayloadShared,
  buildReplyComposeInitial,
  type ExchangeMailMessageDTO,
  formatBulkMailToastLabel,
  getAttachmentCidLookupKeys,
  getExchangeMailAttachmentUrl,
  resolveMailFolderName,
  resolveReplyRecipients,
  restoreComposeInitialFromPayload,
  type SendExchangeMailInput,
  selectCidInlineAttachments,
} from "@lsm/shared/client";
import type { MailComposeInitial } from "../components/MailPanel";
import { sanitizeEditorHtml } from "../components/mail/emailSanitizer";

export {
  buildMeetingDraftFromMail,
  buildReplyComposeInitial,
  formatBulkMailToastLabel,
  resolveMailFolderName,
  resolveReplyRecipients,
  restoreComposeInitialFromPayload,
};

export async function hydrateDraftComposeInitial(
  token: string | null,
  msg: ExchangeMailMessageDTO,
): Promise<MailComposeInitial> {
  const base = buildDraftComposeInitial(msg);
  if (!token || !base.bodyHtml || !/cid:/i.test(base.bodyHtml)) return base;
  const inlineAtts = selectCidInlineAttachments(msg.attachments ?? [], base.bodyHtml);
  if (inlineAtts.length === 0) return base;
  let html = base.bodyHtml;
  await Promise.all(
    inlineAtts.map(async (att) => {
      try {
        const resp = await fetch(
          getExchangeMailAttachmentUrl(msg.id, att.attachmentId, null, false),
          {
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        if (!resp.ok) return;
        const blob = await resp.blob();
        const dataUrl = await new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        });
        if (!dataUrl) return;
        for (const rawKey of getAttachmentCidLookupKeys(att)) {
          const cidKey = rawKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          html = html.replace(new RegExp(`cid:<?${cidKey}>?`, "gi"), dataUrl);
          const encodedKey = encodeURIComponent(rawKey).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (encodedKey !== cidKey) {
            html = html.replace(new RegExp(`cid:<?${encodedKey}>?`, "gi"), dataUrl);
          }
        }
      } catch {
        /* keep original cid if fetch fails */
      }
    }),
  );
  return { ...base, bodyHtml: html };
}

export function buildQuickReplySendPayload(
  opts: Omit<Parameters<typeof buildQuickReplySendPayloadShared>[0], "sanitizeHtml">,
): SendExchangeMailInput {
  return buildQuickReplySendPayloadShared({ ...opts, sanitizeHtml: sanitizeEditorHtml });
}
