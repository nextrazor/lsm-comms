import type { MailMeetingDraft, MeetingModalDraft } from "./calendar-utils.js";
import type {
  BulkExchangeMailAction,
  ExchangeMailFolder,
  ExchangeMailFolderDTO,
  ExchangeMailImportance,
  ExchangeMailMessageDTO,
  ExchangeMailSettingsDTO,
  ForwardExchangeMailAttachmentRef,
  PublicUser,
  SendExchangeMailAttachmentInput,
  SendExchangeMailInput,
} from "./types.js";

export { formatMailCardDate, formatMailListDate } from "./date-time.js";
export type { MailMeetingDraft, MeetingModalDraft };

export const PRESET_MAIL_CATEGORIES = [
  "Срочно",
  "В работе",
  "Финансы",
  "Клиенты",
  "Личное",
] as const;

export type SizedMailAttachment = SendExchangeMailAttachmentInput & { size: number };
export type SizedExistingMailAttachment = ForwardExchangeMailAttachmentRef & { size: number };

export interface MailThreadGroup {
  threadKey: string;
  messages: ExchangeMailMessageDTO[];
  latest: ExchangeMailMessageDTO;
  unreadCount: number;
  isFlagged: boolean;
  hasAttachments: boolean;
  hasHighImportance: boolean;
  participants: string[];
  participantsSummary: string;
}

export interface MailComposeInitial {
  mode?: "new" | "reply" | "reply_all" | "forward";
  draftId?: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  body?: string;
  bodyHtml?: string | null;
  importance?: ExchangeMailImportance;
  requestReadReceipt?: boolean;
  attachments?: SizedMailAttachment[];
  existingAttachments?: SizedExistingMailAttachment[];
  quotedHtml?: string | null;
  quotedText?: string | null;
  replyToMessageId?: string;
}

export type MailComposeInitialDraft = MailComposeInitial;
export type MailHtmlSanitizer = (rawHtml: string, allowExternalImages: boolean) => string;

interface ComposeMessageFields {
  toList: string[];
  ccList: string[];
  bccList: string[];
  subject: string;
  currentPlain: string;
  currentHtml: string;
  isHtml: boolean;
}

const EMAIL_VALID_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const stripUnsafeMailHtml: MailHtmlSanitizer = (rawHtml) =>
  rawHtml
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<(script|style|iframe|object|embed|applet|form|noscript|svg|math|template|head)\b[^>]*>[\s\S]*?<\/\1>/gi,
      "",
    )
    .replace(/<(meta|link|base)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /\b(href|src|xlink:href|action|formaction)\s*=\s*(["'])\s*(?:javascript|vbscript):[^"']*\2/gi,
      "",
    );

export const escComposeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const nlToBr = (s: string): string => escComposeHtml(s).replace(/\n/g, "<br/>");
const plainSignature = (raw: string): string => `\n\n--\n${raw.replace(/<[^>]+>/g, "").trim()}`;
const wrapQuoteHtml = (mainHtml: string, quotedInnerHtml: string): string =>
  `${mainHtml}<br/><blockquote type="cite" class="gmail_quote" style="margin:8px 0 0 0;border-left:3px solid #cbd5e1;padding-left:12px;color:#475569;">${quotedInnerHtml}</blockquote>`;

function dedupeStrings(list: string[]): string[] {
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

export function groupMailMessagesIntoThreads(
  messages: ExchangeMailMessageDTO[],
  sort: "newest" | "oldest" = "newest",
): MailThreadGroup[] {
  const byKey = new Map<string, ExchangeMailMessageDTO[]>();
  for (const m of messages) {
    const k = m.threadKey || `msg:${m.id}`;
    const list = byKey.get(k);
    if (list) list.push(m);
    else byKey.set(k, [m]);
  }
  return [...byKey.entries()]
    .map(([threadKey, list]) => {
      const sorted = [...list].sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
      const latest = sorted[sorted.length - 1]!;
      const participants = dedupeStrings(
        [latest, ...sorted.slice(0, -1).reverse()].map(
          (m) => m.fromName || m.fromEmail || "Отправитель",
        ),
      );
      const participantsSummary =
        participants.length <= 2
          ? participants.join(", ")
          : `${participants[0]}, ${participants[1]} +${participants.length - 2}`;
      return {
        threadKey,
        messages: sorted,
        latest,
        unreadCount: sorted.filter((m) => !m.isRead).length,
        isFlagged: sorted.some((m) => m.isFlagged),
        hasAttachments: sorted.some((m) => m.hasAttachments),
        hasHighImportance: sorted.some((m) => m.importance === "high"),
        participants,
        participantsSummary,
      };
    })
    .sort((a, b) => {
      const diff = Date.parse(b.latest.receivedAt) - Date.parse(a.latest.receivedAt);
      return sort === "oldest" ? -diff : diff;
    });
}

export function formatAttachmentBytes(b: number): string {
  if (!b || b <= 0) return "";
  if (b < 1024) return `${b} Б`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} КБ`;
  return `${(b / (1024 * 1024)).toFixed(1)} МБ`;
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
  const sender = msg.replyTo?.find((r) => r.email)?.email || msg.fromEmail || "";
  if (mode === "reply") {
    const to =
      sender && sender.toLowerCase() !== myLower
        ? [sender]
        : dedupeStrings(msg.toRecipients.map((r) => r.email));
    return { to, cc: [], subject };
  }
  let to = dedupeStrings(
    [...(sender ? [sender] : []), ...msg.toRecipients.map((r) => r.email)].filter(
      (e) => e.toLowerCase() !== myLower,
    ),
  );
  const toLower = new Set(to.map((e) => e.toLowerCase()));
  const cc = dedupeStrings(
    msg.ccRecipients
      .map((r) => r.email)
      .filter((e) => e.toLowerCase() !== myLower && !toLower.has(e.toLowerCase())),
  );
  if (to.length === 0 && sender) to = [sender];
  return { to, cc, subject };
}

function toExistingAttachments(msg: ExchangeMailMessageDTO): SizedExistingMailAttachment[] {
  return (msg.attachments ?? [])
    .filter((a) => !a.isInline)
    .map(({ attachmentId, name, contentType, size }) => ({
      messageId: msg.id,
      attachmentId,
      name,
      contentType,
      size,
    }));
}

export function buildReplyComposeInitial(
  msg: ExchangeMailMessageDTO,
  mode: "reply" | "reply_all" | "forward",
  myEmail: string,
  carryOver?: { bodyText?: string; attachments?: SizedMailAttachment[] },
): MailComposeInitial {
  const { to, cc, subject } = resolveReplyRecipients(msg, mode, myEmail);
  const headerLabel = mode === "forward" ? "Пересылаемое сообщение" : "Исходное сообщение";
  const toLine = msg.toRecipients.map((r) => r.email).join(", ");
  const quotedText = [
    `--- ${headerLabel} ---`,
    `От: ${msg.fromName ? `${msg.fromName} <${msg.fromEmail || ""}>` : msg.fromEmail || ""}`,
    `Дата: ${new Date(msg.receivedAt).toLocaleString("ru-RU")}`,
    `Тема: ${msg.subject}`,
    ...(toLine ? [`Кому: ${toLine}`] : []),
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

export function buildDraftComposeInitial(msg: ExchangeMailMessageDTO): MailComposeInitial {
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

export function restoreComposeInitialFromPayload(
  payload: SendExchangeMailInput,
): MailComposeInitial {
  let restoredHtml = payload.isHtml ? payload.body : null;
  const regularAtts: SizedMailAttachment[] = [];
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
  sanitizeHtml?: MailHtmlSanitizer;
}): SendExchangeMailInput {
  const { targetMessage, mode, bodyText, attachments, myEmail, mailSettings } = opts;
  const sanitize = opts.sanitizeHtml ?? stripUnsafeMailHtml;
  const { to, cc, subject } = resolveReplyRecipients(targetMessage, mode, myEmail);
  const isHtml = mailSettings.defaultComposeFormat === "html";
  const hasSig = Boolean(mailSettings.signatureEnabled && mailSettings.signatureText.trim());
  const { quotedText } = buildReplyComposeInitial(targetMessage, mode, myEmail);
  let finalBody: string;
  if (isHtml) {
    const htmlSig = hasSig
      ? mailSettings.signatureIsHtml
        ? `<br/><div class="lsm-sig">${sanitize(mailSettings.signatureText.trim(), false)}</div>`
        : `<br/><div>--<br/>${nlToBr(mailSettings.signatureText.trim())}</div>`
      : "";
    const htmlMain = `<div>${nlToBr(bodyText)}</div>${htmlSig}`;
    finalBody =
      mailSettings.includeQuoteOnReply && quotedText
        ? wrapQuoteHtml(htmlMain, nlToBr(quotedText))
        : htmlMain;
  } else {
    const mainText = `${bodyText}${hasSig ? plainSignature(mailSettings.signatureText) : ""}`;
    finalBody =
      mailSettings.includeQuoteOnReply && quotedText ? `${mainText}\n\n${quotedText}` : mainText;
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
  const labels: Record<BulkExchangeMailAction, string> = {
    delete:
      mailFolder === "deleteditems"
        ? `Удалено навсегда: ${updatedCount}`
        : `В корзине: ${updatedCount}`,
    move: `Перемещено в «${destName}»: ${updatedCount}`,
    read: `Отмечено прочитанными: ${updatedCount}`,
    unread: `Отмечено непрочитанными: ${updatedCount}`,
    flag: `Отмечено флажком: ${updatedCount}`,
    unflag: `Флажок снят: ${updatedCount}`,
  };
  const base = labels[action];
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
  const participantIds = directoryUsers
    .filter((u) => u.id !== currentUserId && u.email && candidateEmails.has(u.email.toLowerCase()))
    .map((u) => u.id);
  return {
    title: msg.subject.replace(/^(re|fwd):\s*/i, "").slice(0, 120),
    description: msg.bodyPreview ? `По письму: ${msg.bodyPreview}` : undefined,
    participantIds,
  };
}

export function computeComposeInitSignature(i: MailComposeInitial | null | undefined): string {
  const head = [i?.mode, i?.to, i?.cc, i?.bcc, i?.subject, i?.replyToMessageId, i?.draftId];
  const tail = [i?.body, i?.bodyHtml?.length ?? 0, i?.importance, i?.attachments?.length ?? 0];
  return JSON.stringify([...head, ...tail, i?.existingAttachments?.length ?? 0]);
}

export function mapSavedDraftAttachments(
  savedMessage: ExchangeMailMessageDTO,
  localAttachments: SizedMailAttachment[],
  sentLocalSnapshot: Set<string>,
): { nextExisting: SizedExistingMailAttachment[]; remainingLocal: SizedMailAttachment[] } | null {
  const nonInline = savedMessage.attachments.filter((a) => !a.isInline);
  if (nonInline.length === 0) return null;
  return {
    nextExisting: nonInline.map(({ attachmentId, name, contentType, size }) => ({
      messageId: savedMessage.id,
      attachmentId,
      name,
      contentType,
      size,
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
  sanitizeHtml: MailHtmlSanitizer = stripUnsafeMailHtml,
): { fullText: string; fullHtml: string; format: "html" | "text" } {
  const hasInitialHtml = Boolean(initial?.bodyHtml?.trim());
  const addSignature =
    !initial?.draftId && !hasInitialHtml && st.signatureEnabled && Boolean(st.signatureText.trim());
  const plainSig = addSignature ? plainSignature(st.signatureText) : "";
  const fullText = `${initial?.body ?? ""}${plainSig}`;
  const fullHtml = hasInitialHtml
    ? sanitizeHtml(initial!.bodyHtml!, st.autoLoadExternalImages)
    : addSignature && st.signatureIsHtml
      ? `${initial?.body ? `<div>${nlToBr(initial.body)}</div>` : "<div><br/></div>"}<br/><div>${sanitizeHtml(st.signatureText, false)}</div>`
      : fullText
        ? `<div>${nlToBr(fullText)}</div>`
        : "";
  return { fullText, fullHtml, format: hasInitialHtml ? "html" : st.defaultComposeFormat };
}

export function validateComposeInputs(
  opts: ComposeMessageFields & {
    hasQuotedText: boolean;
    attachmentsCount: number;
    allowEmptySubject: boolean;
  },
): { error?: string; warnNoSubject?: boolean } {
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

export function buildComposeSendPayload(
  opts: ComposeMessageFields & {
    importance: ExchangeMailImportance;
    includeQuote: boolean;
    quotedHtml?: string | null;
    quotedText?: string | null;
    replyToMessageId?: string;
    replyMode?: "new" | "reply" | "reply_all" | "forward";
    saveAsDraft: boolean;
    draftId?: string;
    requestReadReceipt?: boolean;
    attachments: SizedMailAttachment[];
    existingAttachments: SizedExistingMailAttachment[];
    sanitizeHtml?: MailHtmlSanitizer;
  },
): SendExchangeMailInput {
  const sanitize = opts.sanitizeHtml ?? stripUnsafeMailHtml;
  const rawHtml = opts.isHtml
    ? sanitize(opts.currentHtml || nlToBr(opts.currentPlain), true)
    : opts.currentPlain;
  const extracted = opts.isHtml
    ? extractClientInlineImages(rawHtml)
    : { html: rawHtml, inlineAttachments: [] };
  let finalBody = extracted.html;
  if (opts.includeQuote && (opts.quotedHtml || opts.quotedText)) {
    if (opts.isHtml) {
      const qb = opts.quotedHtml
        ? sanitize(opts.quotedHtml, true)
        : `<pre style="font-family:inherit;white-space:pre-wrap;margin:0">${escComposeHtml(opts.quotedText || "")}</pre>`;
      finalBody = wrapQuoteHtml(`<div>${finalBody}</div>`, qb);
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
    ...extracted.inlineAttachments,
  ];
  const forwardAttachments =
    opts.existingAttachments.length > 0
      ? opts.existingAttachments.map(({ messageId, attachmentId, name, contentType }) => ({
          messageId,
          attachmentId,
          name,
          contentType,
        }))
      : undefined;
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
    forwardAttachments,
  };
}

export function splitPlainTextQuote(text: string): { main: string; quoted: string | null } {
  for (const re of [
    /\n-{2,}\s*(?:Исходное сообщение|Original Message|Пересылаемое сообщение|Forwarded message)[\s\S]*$/i,
    /\n(?:From|От):\s+.+\n(?:Sent|Date|Отправлено|Дата):\s+[\s\S]*$/i,
    /\nOn .+ wrote:\s*\n[\s\S]*$/i,
    /\n\d{1,2}[./-]\d{1,2}[./-]\d{2,4}.+написал\(а\):[\s\S]*$/i,
  ]) {
    const m = re.exec(text);
    if (m && m.index > 0) {
      return { main: text.slice(0, m.index).trimEnd(), quoted: text.slice(m.index).trimStart() };
    }
  }
  return { main: text, quoted: null };
}
