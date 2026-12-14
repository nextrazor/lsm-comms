import type {
  ExchangeEmailAddressDTO,
  ExchangeMailAttachmentDTO,
  ExchangeMailFolder,
  ExchangeMailImportance,
  ExchangeMailInviteInfoDTO,
} from "@lsm/shared";
import {
  buildFolderIdXml,
  callEwsSoap,
  type EwsConnectionConfig,
  escapeXml,
  extractBlocks,
  extractTagAttr,
  extractTagText,
  itemIdTag,
  mailboxListXml,
  parseMailboxBlock,
  safeIsoDate,
  stripHtmlToText,
} from "./ews.js";

export {
  ewsCreateMailFolder,
  ewsDeleteMailFolder,
  ewsGetMailMimeContent,
  ewsGetUserOofSettings,
  ewsListMailFolders,
  ewsMarkAllFolderItemsRead,
  ewsRenameMailFolder,
  ewsRespondToMeetingInvite,
  ewsSetMailCategories,
  ewsSetUserOofSettings,
} from "./ews-mail-extra.js";

export interface EwsMailItem {
  ewsItemId: string;
  ewsChangeKey: string | null;
  conversationId: string | null;
  internetMessageId: string | null;
  inReplyTo: string | null;
  folder: ExchangeMailFolder;
  subject: string;
  fromName: string | null;
  fromEmail: string | null;
  replyTo?: ExchangeEmailAddressDTO[];
  toRecipients: ExchangeEmailAddressDTO[];
  ccRecipients: ExchangeEmailAddressDTO[];
  bccRecipients: ExchangeEmailAddressDTO[];
  bodyPreview: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  importance: ExchangeMailImportance;
  isRead: boolean;
  isFlagged: boolean;
  hasAttachments: boolean;
  attachments: ExchangeMailAttachmentDTO[];
  categories?: string[];
  meetingInvite?: ExchangeMailInviteInfoDTO | null;
  internetHeaders?: Array<{ name: string; value: string }>;
  receivedAt: string;
}

interface EwsSendMailAttachmentInput {
  name: string;
  contentType: string;
  contentBase64: string;
  isInline?: boolean;
  contentId?: string;
}

export interface EwsSendMailInput {
  to: string[];
  cc: string[];
  bcc?: string[];
  subject: string;
  body: string;
  isHtml: boolean;
  importance?: ExchangeMailImportance;
  inReplyTo?: string | null;
  saveAsDraft?: boolean;
  requestReadReceipt?: boolean;
  attachments?: EwsSendMailAttachmentInput[];
}

export interface EwsFindMailPageResult {
  items: EwsMailItem[];
  totalItemsInView: number | null;
  includesLastItemInRange: boolean;
  nextOffset: number;
}

export interface EwsAttachmentDownload {
  name: string;
  contentType: string;
  contentBytes: Buffer;
}

function parseFlagged(block: string): boolean {
  const flagBlock = extractBlocks(block, "Flag")[0];
  if (!flagBlock) return false;
  const status = (extractTagText(flagBlock, "FlagStatus") ?? "").trim().toLowerCase();
  return status === "flagged";
}

function parseMailMessageBlocks(xml: string, folder: ExchangeMailFolder): EwsMailItem[] {
  const parseRecipients = (block: string, tag: string) => {
    const rb = extractBlocks(block, tag)[0];
    return rb
      ? extractBlocks(rb, "Mailbox")
          .map(parseMailboxBlock)
          .filter((x): x is ExchangeEmailAddressDTO => Boolean(x))
      : [];
  };
  const parseResponseType = (raw: string | null): "accept" | "tentative" | "decline" | null => {
    const low = (raw ?? "").trim().toLowerCase();
    if (low === "accept") return "accept";
    if (low === "tentative") return "tentative";
    if (low === "decline") return "decline";
    return null;
  };
  return (["Message", "MeetingRequest", "MeetingResponse", "MeetingCancellation"] as const)
    .flatMap((tag) => extractBlocks(xml, tag).map((b) => ({ tag, b })))
    .flatMap(({ tag, b }) => {
      const ewsItemId = extractTagAttr(b, "ItemId", "Id");
      if (!ewsItemId) return [];
      const fromBlock = extractBlocks(b, "From")[0];
      const from = fromBlock ? parseMailboxBlock(fromBlock) : null;
      const attBlock = extractBlocks(b, "Attachments")[0];
      const attachments: ExchangeMailAttachmentDTO[] = attBlock
        ? extractBlocks(attBlock, "FileAttachment").flatMap((a) => {
            const attachmentId = extractTagAttr(a, "AttachmentId", "Id");
            const name = extractTagText(a, "Name");
            if (!attachmentId && !name) return [];
            return [
              {
                attachmentId: attachmentId || name || "attachment",
                name: name || "file",
                contentType: extractTagText(a, "ContentType") || "application/octet-stream",
                size: Number(extractTagText(a, "Size") || 0) || 0,
                isInline: extractTagText(a, "IsInline") === "true",
                contentId: extractTagText(a, "ContentId"),
              },
            ];
          })
        : [];
      const rawBody = extractTagText(b, "Body");
      const bodyType = extractTagAttr(b, "Body", "BodyType");
      const isHtml =
        bodyType?.toLowerCase() === "html" ||
        (!bodyType &&
          Boolean(
            rawBody &&
              /<(?:html|body|div|p|table|br|span|a|img|h[1-6]|ul|ol|blockquote)\b/i.test(rawBody),
          ));
      const bodyText = rawBody ? (isHtml ? stripHtmlToText(rawBody) : rawBody) : null;
      const imp = (extractTagText(b, "Importance") ?? "").toLowerCase();
      const importance: ExchangeMailImportance =
        imp === "high" ? "high" : imp === "low" ? "low" : "normal";
      const recRaw =
        extractTagText(b, "DateTimeReceived") ??
        extractTagText(b, "DateTimeSent") ??
        extractTagText(b, "DateTimeCreated");
      const hdrBlock = extractBlocks(b, "InternetMessageHeaders")[0];
      const internetHeaders = hdrBlock
        ? extractBlocks(hdrBlock, "InternetMessageHeader").flatMap((h) => {
            const name = extractTagAttr(h, "InternetMessageHeader", "HeaderName");
            const value = extractTagText(h, "InternetMessageHeader");
            return name && value !== null ? [{ name, value }] : [];
          })
        : undefined;
      const catBlock = extractBlocks(b, "Categories")[0];
      const categories = catBlock
        ? extractBlocks(catBlock, "String")
            .map((s) => extractTagText(s, "String") || "")
            .filter(Boolean)
        : [];
      const subject = extractTagText(b, "Subject") || "(Без темы)";
      const startRaw = extractTagText(b, "Start");
      const endRaw = extractTagText(b, "End");
      const location = extractTagText(b, "Location");
      const uid = extractTagText(b, "UID");
      const orgBlock = extractBlocks(b, "Organizer")[0];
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
              responseStatus: parseResponseType(extractTagText(b, "MyResponseType")),
              isNative: true,
            }
          : null;
      return [
        {
          ewsItemId,
          ewsChangeKey: extractTagAttr(b, "ItemId", "ChangeKey"),
          conversationId: extractTagAttr(b, "ConversationId", "Id"),
          internetMessageId: extractTagText(b, "InternetMessageId"),
          inReplyTo: extractTagText(b, "InReplyTo"),
          folder,
          subject,
          fromName: from?.name ?? null,
          fromEmail: from?.email ?? null,
          replyTo: parseRecipients(b, "ReplyTo"),
          toRecipients: parseRecipients(b, "ToRecipients"),
          ccRecipients: parseRecipients(b, "CcRecipients"),
          bccRecipients: parseRecipients(b, "BccRecipients"),
          bodyPreview: bodyText ? bodyText.slice(0, 240) : null,
          bodyText,
          bodyHtml: rawBody && isHtml ? rawBody : null,
          importance,
          isRead: extractTagText(b, "IsRead") === "true",
          isFlagged: parseFlagged(b),
          hasAttachments: extractTagText(b, "HasAttachments") === "true" || attachments.length > 0,
          attachments,
          ...(categories.length > 0 ? { categories } : {}),
          ...(meetingInvite ? { meetingInvite } : {}),
          ...(internetHeaders && internetHeaders.length > 0 ? { internetHeaders } : {}),
          receivedAt: safeIsoDate(recRaw),
        },
      ];
    });
}

export async function ewsFindMailMessagesPage(
  config: EwsConnectionConfig,
  folder: ExchangeMailFolder,
  options?: {
    limit?: number;
    offset?: number;
    ewsFolderId?: string | null;
    skipHydrateIds?: Set<string>;
    queryString?: string;
  },
): Promise<EwsFindMailPageResult> {
  const limit = Math.min(100, Math.max(1, options?.limit ?? 40));
  const offset = Math.max(0, options?.offset ?? 0);
  const qsXml = options?.queryString?.trim()
    ? `<m:QueryString>${escapeXml(options.queryString.trim())}</m:QueryString>`
    : "";
  const xml = await callEwsSoap(
    config,
    "FindItem",
    `<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>Default</t:BaseShape><t:AdditionalProperties><t:FieldURI FieldURI="item:Flag" /></t:AdditionalProperties></m:ItemShape><m:IndexedPageItemView MaxEntriesReturned="${limit}" Offset="${offset}" BasePoint="Beginning" /><m:SortOrder><t:FieldOrder Order="Descending"><t:FieldURI FieldURI="item:DateTimeReceived" /></t:FieldOrder></m:SortOrder><m:ParentFolderIds>${buildFolderIdXml(folder, options?.ewsFolderId)}</m:ParentFolderIds>${qsXml}</m:FindItem>`,
  );
  const totalAttr = extractTagAttr(xml, "RootFolder", "TotalItemsInView");
  const totalItemsInView =
    totalAttr !== null && Number.isFinite(Number(totalAttr)) ? Number(totalAttr) : null;
  const includesLastAttr = extractTagAttr(xml, "RootFolder", "IncludesLastItemInRange");
  const summaryItems = parseMailMessageBlocks(xml, folder);
  const includesLastItemInRange =
    includesLastAttr !== null
      ? includesLastAttr.toLowerCase() === "true"
      : totalItemsInView !== null
        ? offset + summaryItems.length >= totalItemsInView
        : summaryItems.length < limit;

  if (summaryItems.length === 0) {
    return { items: [], totalItemsInView, includesLastItemInRange: true, nextOffset: offset };
  }
  const skipIds = options?.skipHydrateIds;
  const toHydrate = summaryItems.filter(
    (s) => !skipIds?.has(s.ewsItemId) && !s.bodyText && !s.bodyHtml,
  );
  const hydratedById = new Map<string, EwsMailItem>();
  for (let i = 0; i < toHydrate.length; i += 25) {
    try {
      for (const full of await ewsGetMailMessagesBatch(
        config,
        toHydrate.slice(i, i + 25).map((m) => m.ewsItemId),
        folder,
      )) {
        hydratedById.set(full.ewsItemId, full);
      }
    } catch {
      /* fallback to FindItem summary */
    }
  }
  return {
    items: summaryItems.map((s) => hydratedById.get(s.ewsItemId) ?? s),
    totalItemsInView,
    includesLastItemInRange,
    nextOffset: offset + summaryItems.length,
  };
}

export async function ewsGetMailMessagesBatch(
  config: EwsConnectionConfig,
  itemIds: string[],
  folder: ExchangeMailFolder,
): Promise<EwsMailItem[]> {
  if (itemIds.length === 0) return [];
  const xml = await callEwsSoap(
    config,
    "GetItem",
    `<m:GetItem><m:ItemShape><t:BaseShape>AllProperties</t:BaseShape><t:BodyType>Best</t:BodyType></m:ItemShape><m:ItemIds>${itemIds.map((id) => `<t:ItemId Id="${escapeXml(id)}" />`).join("")}</m:ItemIds></m:GetItem>`,
    { allowPartialErrors: true },
  );
  return parseMailMessageBlocks(xml, folder);
}

export async function ewsMarkMailRead(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  isRead: boolean,
): Promise<{ changeKey: string | null }> {
  const xml = await callEwsSoap(
    config,
    "UpdateItem",
    `<m:UpdateItem ConflictResolution="AlwaysOverwrite" MessageDisposition="SaveOnly"><m:ItemChanges><t:ItemChange>${itemIdTag(itemId, changeKey)}<t:Updates><t:SetItemField><t:FieldURI FieldURI="message:IsRead" /><t:Message><t:IsRead>${isRead ? "true" : "false"}</t:IsRead></t:Message></t:SetItemField></t:Updates></t:ItemChange></m:ItemChanges></m:UpdateItem>`,
  );
  return { changeKey: extractTagAttr(xml, "ItemId", "ChangeKey") ?? changeKey };
}

export async function ewsSetMailFlag(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  isFlagged: boolean,
): Promise<{ changeKey: string | null }> {
  const xml = await callEwsSoap(
    config,
    "UpdateItem",
    `<m:UpdateItem ConflictResolution="AlwaysOverwrite" MessageDisposition="SaveOnly"><m:ItemChanges><t:ItemChange>${itemIdTag(itemId, changeKey)}<t:Updates><t:SetItemField><t:FieldURI FieldURI="item:Flag" /><t:Message><t:Flag><t:FlagStatus>${isFlagged ? "Flagged" : "NotFlagged"}</t:FlagStatus></t:Flag></t:Message></t:SetItemField></t:Updates></t:ItemChange></m:ItemChanges></m:UpdateItem>`,
  );
  return { changeKey: extractTagAttr(xml, "ItemId", "ChangeKey") ?? changeKey };
}

export async function ewsGetAttachment(
  config: EwsConnectionConfig,
  attachmentId: string,
): Promise<EwsAttachmentDownload> {
  const xml = await callEwsSoap(
    config,
    "GetAttachment",
    `<m:GetAttachment><m:AttachmentIds><t:AttachmentId Id="${escapeXml(attachmentId)}" /></m:AttachmentIds></m:GetAttachment>`,
  );
  const block = extractBlocks(xml, "FileAttachment")[0];
  if (!block) throw new Error("Вложение не найдено на сервере Exchange");
  const name = extractTagText(block, "Name") || "attachment";
  const contentType = extractTagText(block, "ContentType") || "application/octet-stream";
  const contentBase64 = extractTagText(block, "Content") || "";
  return {
    name,
    contentType,
    contentBytes: Buffer.from(contentBase64, "base64"),
  };
}

function extractInlineDataImages(html: string): {
  html: string;
  inlineAttachments: EwsSendMailAttachmentInput[];
} {
  const inlineAttachments: EwsSendMailAttachmentInput[] = [];
  let seq = 0;
  const rewritten = html.replace(
    /src=(["'])(data:(image\/(?:png|jpeg|jpg|gif|webp));base64,([A-Za-z0-9+/=]+))\1/gi,
    (_m, quote: string, _full: string, mime: string, b64: string) => {
      seq += 1;
      const ext = mime.split("/")[1]?.replace("jpeg", "jpg") || "png";
      const cid = `inline-${Date.now()}-${seq}@lsm.comms`;
      inlineAttachments.push({
        name: `image-${seq}.${ext}`,
        contentType: mime.toLowerCase(),
        contentBase64: b64,
        isInline: true,
        contentId: cid,
      });
      return `src=${quote}cid:${cid}${quote}`;
    },
  );
  return { html: rewritten, inlineAttachments };
}

export async function ewsSendMail(
  config: EwsConnectionConfig,
  input: EwsSendMailInput,
): Promise<{ itemId: string | null; attachments: ExchangeMailAttachmentDTO[] }> {
  const impMap: Record<ExchangeMailImportance, string> = {
    low: "Low",
    normal: "Normal",
    high: "High",
  };
  let bodyContent = input.body;
  const allAttachments: EwsSendMailAttachmentInput[] = [...(input.attachments ?? [])];
  if (input.isHtml && bodyContent.includes("data:image/")) {
    const extracted = extractInlineDataImages(bodyContent);
    bodyContent = extracted.html;
    allAttachments.push(...extracted.inlineAttachments);
  }
  const toXml =
    input.to.length > 0 ? `<t:ToRecipients>${mailboxListXml(input.to)}</t:ToRecipients>` : "";
  const ccXml =
    input.cc.length > 0 ? `<t:CcRecipients>${mailboxListXml(input.cc)}</t:CcRecipients>` : "";
  const bccXml = input.bcc?.length
    ? `<t:BccRecipients>${mailboxListXml(input.bcc)}</t:BccRecipients>`
    : "";
  const hasFiles = allAttachments.length > 0;
  const disposition = input.saveAsDraft || hasFiles ? "SaveOnly" : "SendAndSaveCopy";
  const folderId = input.saveAsDraft || hasFiles ? "drafts" : "sentitems";
  const readReceiptXml = input.requestReadReceipt
    ? `<t:IsReadReceiptRequested>true</t:IsReadReceiptRequested>`
    : "";
  const xml = await callEwsSoap(
    config,
    "CreateItem",
    `<m:CreateItem MessageDisposition="${disposition}"><m:SavedItemFolderId><t:DistinguishedFolderId Id="${folderId}" /></m:SavedItemFolderId><m:Items><t:Message><t:Subject>${escapeXml(input.subject)}</t:Subject><t:Body BodyType="${input.isHtml ? "HTML" : "Text"}">${escapeXml(bodyContent)}</t:Body>${input.importance ? `<t:Importance>${impMap[input.importance]}</t:Importance>` : ""}${input.inReplyTo ? `<t:InReplyTo>${escapeXml(input.inReplyTo)}</t:InReplyTo>` : ""}${readReceiptXml}${toXml}${ccXml}${bccXml}</t:Message></m:Items></m:CreateItem>`,
  );
  const itemId = extractTagAttr(xml, "ItemId", "Id");
  let changeKey = extractTagAttr(xml, "ItemId", "ChangeKey");
  const createdAttachments: ExchangeMailAttachmentDTO[] = [];

  if (hasFiles && itemId) {
    const attXml = allAttachments
      .map((a) => {
        const cleanB64 = a.contentBase64.replace(/\s+/g, "");
        if (!/^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
          throw new Error(`Invalid base64 payload for attachment "${a.name}"`);
        }
        return `<t:FileAttachment><t:Name>${escapeXml(a.name)}</t:Name><t:ContentType>${escapeXml(a.contentType || "application/octet-stream")}</t:ContentType>${a.contentId ? `<t:ContentId>${escapeXml(a.contentId)}</t:ContentId>` : ""}${a.isInline ? `<t:IsInline>true</t:IsInline>` : ""}<t:Content>${escapeXml(cleanB64)}</t:Content></t:FileAttachment>`;
      })
      .join("");
    const attResp = await callEwsSoap(
      config,
      "CreateAttachment",
      `<m:CreateAttachment><m:ParentItemId Id="${escapeXml(itemId)}"${changeKey ? ` ChangeKey="${escapeXml(changeKey)}"` : ""} /><m:Attachments>${attXml}</m:Attachments></m:CreateAttachment>`,
    );
    const attIds = extractBlocks(attResp, "AttachmentId");
    allAttachments.forEach((a, idx) => {
      const attId = attIds[idx] ? extractTagAttr(attIds[idx]!, "AttachmentId", "Id") : null;
      const rootCk = attIds[idx]
        ? extractTagAttr(attIds[idx]!, "AttachmentId", "RootItemChangeKey")
        : null;
      if (rootCk) changeKey = rootCk;
      createdAttachments.push({
        attachmentId: attId || `att-${idx}`,
        name: a.name,
        contentType: a.contentType || "application/octet-stream",
        size: Buffer.byteLength(a.contentBase64, "base64"),
        isInline: Boolean(a.isInline),
        contentId: a.contentId ?? null,
      });
    });

    if (!input.saveAsDraft) {
      await callEwsSoap(
        config,
        "SendItem",
        `<m:SendItem SaveItemToFolder="true"><m:ItemIds>${itemIdTag(itemId, changeKey)}</m:ItemIds><m:SavedItemFolderId><t:DistinguishedFolderId Id="sentitems" /></m:SavedItemFolderId></m:SendItem>`,
      );
    }
  }

  return { itemId, attachments: createdAttachments };
}

export async function ewsMoveMailItem(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  targetFolderKey: string,
  targetEwsFolderId?: string | null,
): Promise<{ itemId: string; changeKey: string | null }> {
  const xml = await callEwsSoap(
    config,
    "MoveItem",
    `<m:MoveItem><m:ToFolderId>${buildFolderIdXml(targetFolderKey, targetEwsFolderId)}</m:ToFolderId><m:ItemIds>${itemIdTag(itemId, changeKey)}</m:ItemIds></m:MoveItem>`,
  );
  return {
    itemId: extractTagAttr(xml, "ItemId", "Id") ?? itemId,
    changeKey: extractTagAttr(xml, "ItemId", "ChangeKey") ?? changeKey,
  };
}

export async function ewsDeleteMailItem(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  hardDelete = false,
): Promise<void> {
  await callEwsSoap(
    config,
    "DeleteItem",
    `<m:DeleteItem DeleteType="${hardDelete ? "HardDelete" : "MoveToDeletedItems"}"><m:ItemIds>${itemIdTag(itemId, changeKey)}</m:ItemIds></m:DeleteItem>`,
  );
}
