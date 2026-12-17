import {
  type ExchangeEmailAddressDTO,
  type ExchangeMailAttachmentDTO,
  type ExchangeMailFolder,
  type ExchangeMailImportance,
  type ExchangeMailInviteInfoDTO,
  extractCidReferencesFromHtml,
  getAttachmentCidLookupKeys,
} from "@lsm/shared";
import {
  extractBlocks,
  extractTagAttr,
  extractTagText,
  parseMailboxBlock,
  safeIsoDate,
  stripHtmlToText,
} from "./ews.js";
import type { EwsMailItem } from "./ews-mail.js";

const MESSAGE_TAG_NAMES = [
  "Message",
  "MeetingRequest",
  "MeetingResponse",
  "MeetingCancellation",
] as const;

interface XmlBlockRange {
  start: number;
  end: number;
  xml: string;
}

function findTopLevelXmlRanges(xml: string, localName: string): XmlBlockRange[] {
  const tagRe = new RegExp(`<(/?)(?:[a-zA-Z0-9_-]+:)?${localName}(?=\\s|>|/>)([^>]*?)>`, "g");
  const out: XmlBlockRange[] = [];
  let depth = 0;
  let startIdx = -1;
  for (const m of xml.matchAll(tagRe)) {
    const isClosing = m[1] === "/";
    const attrs = m[2] ?? "";
    const isSelfClosing = !isClosing && attrs.trimEnd().endsWith("/");
    if (isSelfClosing) continue;
    if (!isClosing) {
      if (depth === 0) startIdx = m.index ?? 0;
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0 && startIdx >= 0) {
        const endIdx = (m.index ?? 0) + m[0].length;
        out.push({ start: startIdx, end: endIdx, xml: xml.slice(startIdx, endIdx) });
        startIdx = -1;
      }
    }
  }
  return out;
}

/** Extract top-level XML elements by local name without truncating on nested elements of the same name. */
export function extractTopLevelXmlBlocks(xml: string, localName: string): string[] {
  return findTopLevelXmlRanges(xml, localName).map((r) => r.xml);
}

/** Strip top-level subtrees (e.g. `<t:Attachments>`) so parent tags are not shadowed by nested item attachments. */
function stripXmlSubtree(xml: string, localName: string): string {
  const ranges = findTopLevelXmlRanges(xml, localName);
  if (ranges.length === 0) return xml;
  let out = "";
  let cursor = 0;
  for (const r of ranges) {
    out += xml.slice(cursor, r.start);
    cursor = r.end;
  }
  out += xml.slice(cursor);
  return out;
}

/** Parse a timestamp string to ISO, returning null for empty, invalid, or Exchange sentinel dates. */
export function parseValidMailIsoDate(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  if (!Number.isFinite(d.getTime())) return null;
  if (d.getUTCFullYear() < 1971) return null;
  return d.toISOString();
}

/**
 * Resolve email date by priority: DateTimeSent -> DateTimeCreated -> DateTimeReceived ->
 * RFC 2822 Date header -> LastModifiedTime. Never invents a fallback current timestamp.
 */
export function resolveEwsMailDateIso(
  metaBlock: string,
  internetHeaders?: Array<{ name: string; value: string }>,
): string | null {
  const rfcDateHeader = internetHeaders?.find((h) => h.name.trim().toLowerCase() === "date")?.value;
  const candidates = [
    extractTagText(metaBlock, "DateTimeSent"),
    extractTagText(metaBlock, "DateTimeCreated"),
    extractTagText(metaBlock, "DateTimeReceived"),
    rfcDateHeader,
    extractTagText(metaBlock, "LastModifiedTime"),
  ];
  for (const raw of candidates) {
    const iso = parseValidMailIsoDate(raw);
    if (iso) return iso;
  }
  return null;
}

function parseFlagged(block: string): boolean {
  const flagBlock = extractBlocks(block, "Flag")[0];
  if (!flagBlock) return false;
  const status = (extractTagText(flagBlock, "FlagStatus") ?? "").trim().toLowerCase();
  return status === "flagged";
}

function parseRecipients(block: string, tag: string): ExchangeEmailAddressDTO[] {
  const rb = extractBlocks(block, tag)[0];
  return rb
    ? extractBlocks(rb, "Mailbox")
        .map(parseMailboxBlock)
        .filter((x): x is ExchangeEmailAddressDTO => Boolean(x))
    : [];
}

function parseResponseType(raw: string | null): "accept" | "tentative" | "decline" | null {
  const low = (raw ?? "").trim().toLowerCase();
  if (low === "accept") return "accept";
  if (low === "tentative") return "tentative";
  if (low === "decline") return "decline";
  return null;
}

/** Parse EWS FindItem/GetItem message blocks into `EwsMailItem[]`, preserving response order. */
export function parseMailMessageBlocks(xml: string, folder: ExchangeMailFolder): EwsMailItem[] {
  const itemsRoot = extractTopLevelXmlBlocks(xml, "Items")[0] ?? xml;
  const taggedBlocks = MESSAGE_TAG_NAMES.flatMap((tag) =>
    findTopLevelXmlRanges(itemsRoot, tag).map((range) => ({ tag, range })),
  ).sort((a, b) => a.range.start - b.range.start);

  return taggedBlocks.flatMap(({ tag, range }) => {
    const b = range.xml;
    const meta = stripXmlSubtree(b, "Attachments");
    const ewsItemId = extractTagAttr(meta, "ItemId", "Id");
    if (!ewsItemId) return [];

    const fromBlock = extractBlocks(meta, "From")[0];
    const from = fromBlock ? parseMailboxBlock(fromBlock) : null;
    const rawBody = extractTagText(meta, "Body");
    const bodyType = extractTagAttr(meta, "Body", "BodyType");
    const isHtml =
      bodyType?.toLowerCase() === "html" ||
      (!bodyType &&
        Boolean(
          rawBody &&
            /<(?:html|body|div|p|table|br|span|a|img|h[1-6]|ul|ol|blockquote)\b/i.test(rawBody),
        ));
    const cidRefs = new Set(rawBody && isHtml ? extractCidReferencesFromHtml(rawBody) : []);
    const cidLocalRefs = new Set(
      Array.from(cidRefs).map((r) => (r.includes("@") ? r.slice(0, r.indexOf("@")) : r)),
    );
    const attBlock = extractTopLevelXmlBlocks(b, "Attachments")[0];
    const attachments: ExchangeMailAttachmentDTO[] = attBlock
      ? extractBlocks(attBlock, "FileAttachment").flatMap((a) => {
          const attachmentId = extractTagAttr(a, "AttachmentId", "Id");
          const name = extractTagText(a, "Name");
          if (!attachmentId && !name) return [];
          const contentId =
            extractTagText(a, "ContentId")?.trim() ||
            extractTagText(a, "ContentLocation")?.trim() ||
            null;
          const contentType = extractTagText(a, "ContentType") || "application/octet-stream";
          const attName = name || "file";
          const referencedInHtml =
            cidRefs.size > 0 &&
            getAttachmentCidLookupKeys({ contentId, name: attName, contentType }).some(
              (k) => cidRefs.has(k) || cidLocalRefs.has(k),
            );
          return [
            {
              attachmentId: attachmentId || name || "attachment",
              name: attName,
              contentType,
              size: Number(extractTagText(a, "Size") || 0) || 0,
              isInline: extractTagText(a, "IsInline") === "true" || referencedInHtml,
              contentId,
            },
          ];
        })
      : [];
    const bodyText = rawBody ? (isHtml ? stripHtmlToText(rawBody) : rawBody) : null;
    const imp = (extractTagText(meta, "Importance") ?? "").toLowerCase();
    const importance: ExchangeMailImportance =
      imp === "high" ? "high" : imp === "low" ? "low" : "normal";

    const hdrBlock = extractBlocks(meta, "InternetMessageHeaders")[0];
    const internetHeaders = hdrBlock
      ? extractBlocks(hdrBlock, "InternetMessageHeader").flatMap((h) => {
          const name = extractTagAttr(h, "InternetMessageHeader", "HeaderName");
          const value = extractTagText(h, "InternetMessageHeader");
          return name && value !== null ? [{ name, value }] : [];
        })
      : undefined;

    const catBlock = extractBlocks(meta, "Categories")[0];
    const categories = catBlock
      ? extractBlocks(catBlock, "String")
          .map((s) => extractTagText(s, "String") || "")
          .filter(Boolean)
      : [];

    const subject = extractTagText(meta, "Subject") || "(Без темы)";
    const startRaw = extractTagText(meta, "Start");
    const endRaw = extractTagText(meta, "End");
    const location = extractTagText(meta, "Location");
    const uid = extractTagText(meta, "UID");
    const orgBlock = extractBlocks(meta, "Organizer")[0];
    const org = orgBlock ? parseMailboxBlock(orgBlock) : null;
    const meetingInvite: ExchangeMailInviteInfoDTO | null =
      tag === "MeetingRequest" || (startRaw && (endRaw || location || uid))
        ? {
            summary: subject,
            start: startRaw ? safeIsoDate(startRaw) : null,
            end: endRaw ? safeIsoDate(endRaw) : null,
            location: location || null,
            organizer: org?.email || org?.name || from?.email || from?.name || null,
            uid: uid || null,
            responseStatus: parseResponseType(extractTagText(meta, "MyResponseType")),
            isNative: true,
          }
        : null;

    return [
      {
        ewsItemId,
        ewsChangeKey: extractTagAttr(meta, "ItemId", "ChangeKey"),
        conversationId: extractTagAttr(meta, "ConversationId", "Id"),
        internetMessageId: extractTagText(meta, "InternetMessageId"),
        inReplyTo: extractTagText(meta, "InReplyTo"),
        folder,
        subject,
        fromName: from?.name ?? null,
        fromEmail: from?.email ?? null,
        replyTo: parseRecipients(meta, "ReplyTo"),
        toRecipients: parseRecipients(meta, "ToRecipients"),
        ccRecipients: parseRecipients(meta, "CcRecipients"),
        bccRecipients: parseRecipients(meta, "BccRecipients"),
        bodyPreview: bodyText ? bodyText.slice(0, 240) : null,
        bodyText,
        bodyHtml: rawBody && isHtml ? rawBody : null,
        importance,
        isRead: extractTagText(meta, "IsRead") === "true",
        isFlagged: parseFlagged(meta),
        hasAttachments: extractTagText(meta, "HasAttachments") === "true" || attachments.length > 0,
        attachments,
        ...(categories.length > 0 ? { categories } : {}),
        ...(meetingInvite ? { meetingInvite } : {}),
        ...(internetHeaders && internetHeaders.length > 0 ? { internetHeaders } : {}),
        receivedAt: resolveEwsMailDateIso(meta, internetHeaders),
      },
    ];
  });
}
