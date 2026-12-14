import type {
  BulkExchangeMailAction,
  ExchangeMailFolder,
  ExchangeMailFolderDTO,
  ExchangeMailMessageDTO,
  ExchangeMailSettingsDTO,
  ForwardExchangeMailAttachmentRef,
  PublicUser,
  SendExchangeMailAttachmentInput,
  SendExchangeMailInput,
} from "@lsm/shared/client";
import type { MailComposeInitial } from "../components/MailPanel";
import { sanitizeEditorHtml } from "../components/mail/emailSanitizer";
import type { MeetingModalDraft } from "./useCalendarDomain";

const escHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function dedupeEmails(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const c = raw.trim();
    if (c && !seen.has(c.toLowerCase())) {
      seen.add(c.toLowerCase());
      out.push(c);
    }
  }
  return out;
}

export function resolveReplyRecipients(
  msg: ExchangeMailMessageDTO,
  mode: "reply" | "reply_all" | "forward",
  myEmail: string,
): { to: string[]; cc: string[]; subject: string } {
  const myLower = myEmail.toLowerCase();
  if (mode === "forward") {
    return {
      to: [],
      cc: [],
      subject: /^(?:fwd|fw|пересл):/i.test(msg.subject) ? msg.subject : `Fwd: ${msg.subject}`,
    };
  }
  const subject = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`;
  const replyToPrimary = msg.replyTo?.find((r) => r.email)?.email || "";
  const sender = replyToPrimary || msg.fromEmail || "";
  if (mode === "reply") {
    const to =
      sender && sender.toLowerCase() !== myLower
        ? [sender]
        : dedupeEmails(msg.toRecipients.map((r) => r.email));
    return { to, cc: [], subject };
  }
  let to = dedupeEmails(
    [...(sender ? [sender] : []), ...msg.toRecipients.map((r) => r.email)].filter(
      (e) => e.toLowerCase() !== myLower,
    ),
  );
  const toLower = new Set(to.map((e) => e.toLowerCase()));
  const cc = dedupeEmails(
    msg.ccRecipients
      .map((r) => r.email)
      .filter((e) => e.toLowerCase() !== myLower && !toLower.has(e.toLowerCase())),
  );
  if (to.length === 0 && sender) to = [sender];
  return { to, cc, subject };
}

function toExistingAttachments(
  msg: ExchangeMailMessageDTO,
): Array<ForwardExchangeMailAttachmentRef & { size: number }> {
  return (msg.attachments ?? [])
    .filter((a) => !a.isInline)
    .map((a) => ({
      messageId: msg.id,
      attachmentId: a.attachmentId,
      name: a.name,
      contentType: a.contentType,
      size: a.size,
    }));
}

export function buildReplyComposeInitial(
  msg: ExchangeMailMessageDTO,
  mode: "reply" | "reply_all" | "forward",
  myEmail: string,
  carryOver?: {
    bodyText?: string;
    attachments?: Array<SendExchangeMailAttachmentInput & { size: number }>;
  },
): MailComposeInitial {
  const { to, cc, subject } = resolveReplyRecipients(msg, mode, myEmail);
  const headerLabel = mode === "forward" ? "Пересылаемое сообщение" : "Исходное сообщение";
  const quotedText = [
    `--- ${headerLabel} ---`,
    `От: ${msg.fromName ? `${msg.fromName} <${msg.fromEmail || ""}>` : msg.fromEmail || ""}`,
    `Дата: ${new Date(msg.receivedAt).toLocaleString("ru-RU")}`,
    `Тема: ${msg.subject}`,
    ...(msg.toRecipients.length > 0
      ? [`Кому: ${msg.toRecipients.map((r) => r.email).join(", ")}`]
      : []),
    "",
    msg.bodyText || msg.bodyPreview || "",
  ].join("\n");

  return {
    mode,
    to,
    cc,
    bcc: [],
    subject,
    body: carryOver?.bodyText ?? "",
    attachments: carryOver?.attachments,
    existingAttachments: mode === "forward" ? toExistingAttachments(msg) : undefined,
    quotedHtml: msg.bodyHtml,
    quotedText,
    replyToMessageId: msg.id,
  };
}

function buildDraftComposeInitial(msg: ExchangeMailMessageDTO): MailComposeInitial {
  return {
    mode: "new",
    draftId: msg.id,
    to: msg.toRecipients.map((r) => r.email).filter(Boolean),
    cc: msg.ccRecipients.map((r) => r.email).filter(Boolean),
    bcc: msg.bccRecipients.map((r) => r.email).filter(Boolean),
    subject: msg.subject === "(Без темы)" ? "" : msg.subject,
    body: msg.bodyText || msg.bodyPreview || "",
    bodyHtml: msg.bodyHtml ?? null,
    importance: msg.importance,
    existingAttachments: toExistingAttachments(msg),
  };
}

export async function hydrateDraftComposeInitial(
  token: string | null,
  msg: ExchangeMailMessageDTO,
): Promise<MailComposeInitial> {
  const base = buildDraftComposeInitial(msg);
  if (!token || !base.bodyHtml || !/cid:/i.test(base.bodyHtml)) return base;
  const inlineAtts = (msg.attachments ?? []).filter((a) => a.isInline && a.contentId);
  if (inlineAtts.length === 0) return base;
  let html = base.bodyHtml;
  await Promise.all(
    inlineAtts.map(async (att) => {
      try {
        const resp = await fetch(
          `/api/v1/exchange/mail/${msg.id}/attachments/${encodeURIComponent(att.attachmentId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!resp.ok) return;
        const blob = await resp.blob();
        const dataUrl = await new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        });
        if (!dataUrl || !att.contentId) return;
        const cidKey = att.contentId.replace(/^<|>$/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        html = html.replace(new RegExp(`cid:<?${cidKey}>?`, "gi"), dataUrl);
      } catch {
        /* keep original cid if fetch fails */
      }
    }),
  );
  return { ...base, bodyHtml: html };
}

export function restoreComposeInitialFromPayload(
  payload: SendExchangeMailInput,
): MailComposeInitial {
  let restoredHtml = payload.isHtml ? payload.body : null;
  const regularAtts: Array<SendExchangeMailAttachmentInput & { size: number }> = [];
  for (const a of payload.attachments ?? []) {
    if (a.isInline && a.contentId && restoredHtml) {
      const cidKey = a.contentId.replace(/^<|>$/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const dataUrl = `data:${a.contentType};base64,${a.contentBase64}`;
      restoredHtml = restoredHtml.replace(new RegExp(`cid:<?${cidKey}>?`, "gi"), dataUrl);
    } else {
      regularAtts.push({ ...a, size: Math.round((a.contentBase64.length * 3) / 4) });
    }
  }
  const plainFallback = payload.isHtml
    ? (restoredHtml || payload.body)
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(?:p|div|li|tr)>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .trim()
    : payload.body;
  return {
    mode: payload.replyMode,
    draftId: payload.draftId,
    to: payload.to,
    cc: payload.cc,
    bcc: payload.bcc,
    subject: payload.subject,
    body: plainFallback,
    bodyHtml: restoredHtml,
    importance: payload.importance,
    requestReadReceipt: payload.requestReadReceipt,
    replyToMessageId: payload.replyToMessageId,
    attachments: regularAtts.length > 0 ? regularAtts : undefined,
    existingAttachments: payload.forwardAttachments?.map((a) => ({ ...a, size: 0 })),
  };
}

export function buildQuickReplySendPayload(opts: {
  targetMessage: ExchangeMailMessageDTO;
  mode: "reply" | "reply_all";
  bodyText: string;
  attachments: SendExchangeMailAttachmentInput[];
  myEmail: string;
  mailSettings: ExchangeMailSettingsDTO;
}): SendExchangeMailInput {
  const { targetMessage, mode, bodyText, attachments, myEmail, mailSettings } = opts;
  const { to, cc, subject } = resolveReplyRecipients(targetMessage, mode, myEmail);
  const isHtml = mailSettings.defaultComposeFormat === "html";
  const hasSig = Boolean(mailSettings.signatureEnabled && mailSettings.signatureText.trim());
  const replyInitial = buildReplyComposeInitial(targetMessage, mode, myEmail);

  let finalBody: string;
  if (isHtml) {
    const htmlSig = hasSig
      ? mailSettings.signatureIsHtml
        ? `<br/><div class="lsm-sig">${sanitizeEditorHtml(mailSettings.signatureText.trim(), false)}</div>`
        : `<br/><div>--<br/>${escHtml(mailSettings.signatureText.trim()).replace(/\n/g, "<br/>")}</div>`
      : "";
    const htmlMain = `<div>${escHtml(bodyText).replace(/\n/g, "<br/>")}</div>${htmlSig}`;
    finalBody =
      mailSettings.includeQuoteOnReply && replyInitial.quotedText
        ? `${htmlMain}<br/><blockquote type="cite" class="gmail_quote" style="margin:8px 0 0 0;border-left:3px solid #cbd5e1;padding-left:12px;color:#475569;">${escHtml(replyInitial.quotedText).replace(/\n/g, "<br/>")}</blockquote>`
        : htmlMain;
  } else {
    const plainSig = hasSig
      ? `\n\n--\n${mailSettings.signatureText.replace(/<[^>]+>/g, "").trim()}`
      : "";
    const mainText = `${bodyText}${plainSig}`;
    finalBody =
      mailSettings.includeQuoteOnReply && replyInitial.quotedText
        ? `${mainText}\n\n${replyInitial.quotedText}`
        : mainText;
  }

  return {
    to: to.length > 0 ? to : [myEmail],
    cc,
    bcc: [],
    subject,
    body: finalBody,
    isHtml,
    importance: "normal",
    replyToMessageId: targetMessage.id,
    replyMode: mode,
    attachments: attachments.length > 0 ? attachments : undefined,
  };
}

export function resolveMailFolderName(
  folders: ExchangeMailFolderDTO[],
  targetFolder?: ExchangeMailFolder,
): string {
  if (!targetFolder) return "";
  return (
    folders.find((f) => f.id === targetFolder)?.name ??
    (targetFolder === "archive" ? "Архив" : targetFolder === "junkemail" ? "Спам" : targetFolder)
  );
}

export function formatBulkMailToastLabel(opts: {
  action: BulkExchangeMailAction;
  mailFolder: ExchangeMailFolder;
  updatedCount: number;
  destName: string;
  syncedToServer?: boolean;
}): string {
  const { action, mailFolder, updatedCount, destName, syncedToServer } = opts;
  const base =
    action === "delete"
      ? mailFolder === "deleteditems"
        ? `Удалено навсегда: ${updatedCount}`
        : `В корзине: ${updatedCount}`
      : action === "move"
        ? `Перемещено в «${destName}»: ${updatedCount}`
        : action === "read"
          ? `Отмечено прочитанными: ${updatedCount}`
          : action === "unread"
            ? `Отмечено непрочитанными: ${updatedCount}`
            : action === "flag"
              ? `Отмечено флажком: ${updatedCount}`
              : `Флажок снят: ${updatedCount}`;
  return syncedToServer === false ? `${base} (локально: Exchange недоступен)` : base;
}

export function buildMeetingDraftFromMail(
  msg: ExchangeMailMessageDTO,
  directoryUsers: PublicUser[],
  currentUserId?: string,
): MeetingModalDraft {
  const candidateEmails = new Set(
    [
      msg.fromEmail,
      ...msg.toRecipients.map((r) => r.email),
      ...msg.ccRecipients.map((r) => r.email),
    ]
      .filter((e): e is string => Boolean(e))
      .map((e) => e.toLowerCase()),
  );
  const matchedIds = directoryUsers
    .filter((u) => u.id !== currentUserId && u.email && candidateEmails.has(u.email.toLowerCase()))
    .map((u) => u.id);
  return {
    title: msg.subject.replace(/^(re|fwd):\s*/i, "").slice(0, 120),
    description: msg.bodyPreview ? `По письму: ${msg.bodyPreview}` : undefined,
    participantIds: matchedIds,
  };
}
