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
} from "./ews.js";
import { parseMailMessageBlocks } from "./ews-mail-parse.js";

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
  receivedAt: string | null;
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
  const sortXml =
    folder === "drafts"
      ? `<t:FieldOrder Order="Descending"><t:FieldURI FieldURI="item:DateTimeCreated" /></t:FieldOrder><t:FieldOrder Order="Descending"><t:FieldURI FieldURI="item:LastModifiedTime" /></t:FieldOrder>`
      : `<t:FieldOrder Order="Descending"><t:FieldURI FieldURI="item:DateTimeSent" /></t:FieldOrder><t:FieldOrder Order="Descending"><t:FieldURI FieldURI="item:DateTimeCreated" /></t:FieldOrder><t:FieldOrder Order="Descending"><t:FieldURI FieldURI="item:DateTimeReceived" /></t:FieldOrder>`;
  const xml = await callEwsSoap(
    config,
    "FindItem",
    `<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>Default</t:BaseShape><t:AdditionalProperties><t:FieldURI FieldURI="item:Flag" /><t:FieldURI FieldURI="item:DateTimeSent" /><t:FieldURI FieldURI="item:DateTimeCreated" /><t:FieldURI FieldURI="item:DateTimeReceived" /><t:FieldURI FieldURI="item:LastModifiedTime" /></t:AdditionalProperties></m:ItemShape><m:IndexedPageItemView MaxEntriesReturned="${limit}" Offset="${offset}" BasePoint="Beginning" /><m:SortOrder>${sortXml}</m:SortOrder><m:ParentFolderIds>${buildFolderIdXml(folder, options?.ewsFolderId)}</m:ParentFolderIds>${qsXml}</m:FindItem>`,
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
    (s) => (!skipIds?.has(s.ewsItemId) && !s.bodyText && !s.bodyHtml) || !s.receivedAt,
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
    items: summaryItems.map((s) => {
      const full = hydratedById.get(s.ewsItemId);
      return full ? { ...full, receivedAt: full.receivedAt ?? s.receivedAt } : s;
    }),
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
  const cidByPayload = new Map<string, string>();
  let seq = 0;
  const rewritten = html.replace(
    /src=(["'])(data:(image\/(?:png|jpeg|jpg|gif|webp|bmp|avif));base64,([A-Za-z0-9+/=\r\n]+))\1/gi,
    (_m, quote: string, _full: string, mime: string, b64: string) => {
      const cleanB64 = b64.replace(/\s+/g, "");
      const normMime = mime.toLowerCase() === "image/jpg" ? "image/jpeg" : mime.toLowerCase();
      const key = `${normMime}:${cleanB64}`;
      const existing = cidByPayload.get(key);
      if (existing) return `src=${quote}cid:${existing}${quote}`;
      seq += 1;
      const ext = normMime.split("/")[1]?.replace("jpeg", "jpg") || "png";
      const cid = `inline-${Date.now()}-${seq}@lsm.comms`;
      cidByPayload.set(key, cid);
      inlineAttachments.push({
        name: `image-${seq}.${ext}`,
        contentType: normMime,
        contentBase64: cleanB64,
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
