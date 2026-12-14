import type { ExchangeMailFolder, ExchangeOofSettingsDTO } from "@lsm/shared";
import {
  buildFolderIdXml,
  callEwsSoap,
  type EwsConnectionConfig,
  escapeXml,
  extractBlocks,
  extractTagAttr,
  extractTagText,
  itemIdTag,
  stripHtmlToText,
} from "./ews.js";

export interface EwsMailFolderItem {
  ewsFolderId: string;
  ewsChangeKey: string | null;
  displayName: string;
  totalCount: number;
  unreadCount: number;
}

export async function ewsListMailFolders(
  config: EwsConnectionConfig,
): Promise<EwsMailFolderItem[]> {
  const xml = await callEwsSoap(
    config,
    "FindFolder",
    `<m:FindFolder Traversal="Deep"><m:FolderShape><t:BaseShape>Default</t:BaseShape><t:AdditionalProperties><t:FieldURI FieldURI="folder:ParentFolderId" /></t:AdditionalProperties></m:FolderShape><m:ParentFolderIds><t:DistinguishedFolderId Id="msgfolderroot" /></m:ParentFolderIds></m:FindFolder>`,
  );
  const raw = extractBlocks(xml, "Folder").flatMap((b) => {
    const ewsFolderId = extractTagAttr(b, "FolderId", "Id");
    const displayName = extractTagText(b, "DisplayName");
    const fc = extractTagText(b, "FolderClass");
    if (!ewsFolderId || !displayName || (fc && !fc.toLowerCase().startsWith("ipf.note"))) return [];
    return [
      {
        ewsFolderId,
        ewsChangeKey: extractTagAttr(b, "FolderId", "ChangeKey"),
        parentFolderId: extractTagAttr(b, "ParentFolderId", "Id"),
        displayName,
        totalCount: Number(extractTagText(b, "TotalCount") || 0) || 0,
        unreadCount: Number(extractTagText(b, "UnreadCount") || 0) || 0,
      },
    ];
  });
  const byId = new Map(raw.map((f) => [f.ewsFolderId, f]));
  return raw.map(({ parentFolderId, ...f }) => {
    const chain = [f.displayName];
    const visited = new Set([f.ewsFolderId]);
    let curParent = parentFolderId;
    while (curParent && !visited.has(curParent)) {
      visited.add(curParent);
      const p = byId.get(curParent);
      if (!p) break;
      chain.unshift(p.displayName);
      curParent = p.parentFolderId;
    }
    return { ...f, displayName: chain.join(" / ") };
  });
}

export async function ewsCreateMailFolder(
  config: EwsConnectionConfig,
  displayName: string,
  parentEwsFolderId?: string | null,
): Promise<{ ewsFolderId: string | null; ewsChangeKey: string | null }> {
  const parentXml = parentEwsFolderId
    ? `<t:FolderId Id="${escapeXml(parentEwsFolderId)}" />`
    : `<t:DistinguishedFolderId Id="msgfolderroot" />`;
  const xml = await callEwsSoap(
    config,
    "CreateFolder",
    `<m:CreateFolder><m:ParentFolderId>${parentXml}</m:ParentFolderId><m:Folders><t:Folder><t:DisplayName>${escapeXml(displayName)}</t:DisplayName></t:Folder></m:Folders></m:CreateFolder>`,
  );
  return {
    ewsFolderId: extractTagAttr(xml, "FolderId", "Id"),
    ewsChangeKey: extractTagAttr(xml, "FolderId", "ChangeKey"),
  };
}

export async function ewsRenameMailFolder(
  config: EwsConnectionConfig,
  folderId: string,
  changeKey: string | null,
  displayName: string,
): Promise<{ ewsChangeKey: string | null }> {
  const ck = changeKey ? ` ChangeKey="${escapeXml(changeKey)}"` : "";
  const xml = await callEwsSoap(
    config,
    "UpdateFolder",
    `<m:UpdateFolder><m:FolderChanges><t:FolderChange><t:FolderId Id="${escapeXml(folderId)}"${ck} /><t:Updates><t:SetFolderField><t:FieldURI FieldURI="folder:DisplayName" /><t:Folder><t:DisplayName>${escapeXml(displayName)}</t:DisplayName></t:Folder></t:SetFolderField></t:Updates></t:FolderChange></m:FolderChanges></m:UpdateFolder>`,
  );
  return { ewsChangeKey: extractTagAttr(xml, "FolderId", "ChangeKey") ?? changeKey };
}

export async function ewsDeleteMailFolder(
  config: EwsConnectionConfig,
  folderId: string,
): Promise<void> {
  await callEwsSoap(
    config,
    "DeleteFolder",
    `<m:DeleteFolder DeleteType="MoveToDeletedItems"><m:FolderIds><t:FolderId Id="${escapeXml(folderId)}" /></m:FolderIds></m:DeleteFolder>`,
  );
}

export async function ewsGetUserOofSettings(
  config: EwsConnectionConfig,
  email: string,
): Promise<ExchangeOofSettingsDTO> {
  const xml = await callEwsSoap(
    config,
    "GetUserOofSettings",
    `<m:GetUserOofSettingsRequest><t:Mailbox><t:Address>${escapeXml(email)}</t:Address></t:Mailbox></m:GetUserOofSettingsRequest>`,
  );
  const rawState = (extractTagText(xml, "OofState") || "Disabled").trim();
  const state: ExchangeOofSettingsDTO["state"] =
    rawState === "Enabled" || rawState === "Scheduled" ? rawState : "Disabled";
  const internalBlock = extractBlocks(xml, "InternalReply")[0] || "";
  const externalBlock = extractBlocks(xml, "ExternalReply")[0] || "";
  const durationBlock = extractBlocks(xml, "Duration")[0] || "";
  return {
    state,
    startTime: extractTagText(durationBlock, "StartTime") || null,
    endTime: extractTagText(durationBlock, "EndTime") || null,
    internalReply: stripHtmlToText(extractTagText(internalBlock, "Message") || ""),
    externalReply: stripHtmlToText(extractTagText(externalBlock, "Message") || ""),
  };
}

export async function ewsSetUserOofSettings(
  config: EwsConnectionConfig,
  email: string,
  settings: ExchangeOofSettingsDTO,
): Promise<void> {
  const durationXml =
    settings.state === "Scheduled" && settings.startTime && settings.endTime
      ? `<t:Duration><t:StartTime>${escapeXml(settings.startTime)}</t:StartTime><t:EndTime>${escapeXml(settings.endTime)}</t:EndTime></t:Duration>`
      : "";
  await callEwsSoap(
    config,
    "SetUserOofSettings",
    `<m:SetUserOofSettingsRequest><t:Mailbox><t:Address>${escapeXml(email)}</t:Address></t:Mailbox><t:UserOofSettings><t:OofState>${settings.state}</t:OofState><t:ExternalAudience>All</t:ExternalAudience>${durationXml}<t:InternalReply><t:Message>${escapeXml(settings.internalReply)}</t:Message></t:InternalReply><t:ExternalReply><t:Message>${escapeXml(settings.externalReply)}</t:Message></t:ExternalReply></t:UserOofSettings></m:SetUserOofSettingsRequest>`,
  );
}

export async function ewsRespondToMeetingInvite(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  response: "accept" | "tentative" | "decline",
): Promise<void> {
  const tagMap = {
    accept: "AcceptItem",
    tentative: "TentativelyAcceptItem",
    decline: "DeclineItem",
  } as const;
  const tag = tagMap[response];
  const ck = changeKey ? ` ChangeKey="${escapeXml(changeKey)}"` : "";
  await callEwsSoap(
    config,
    "CreateItem",
    `<m:CreateItem MessageDisposition="SendAndSaveCopy"><m:Items><t:${tag}><t:ReferenceItemId Id="${escapeXml(itemId)}"${ck} /></t:${tag}></m:Items></m:CreateItem>`,
  );
}

export async function ewsGetMailMimeContent(
  config: EwsConnectionConfig,
  itemId: string,
): Promise<Buffer | null> {
  const xml = await callEwsSoap(
    config,
    "GetItem",
    `<m:GetItem><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:IncludeMimeContent>true</t:IncludeMimeContent></m:ItemShape><m:ItemIds><t:ItemId Id="${escapeXml(itemId)}" /></m:ItemIds></m:GetItem>`,
  );
  const b64 = extractTagText(xml, "MimeContent");
  if (!b64) return null;
  const buf = Buffer.from(b64.replace(/\s+/g, ""), "base64");
  return buf.length > 0 ? buf : null;
}

export async function ewsSetMailCategories(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  categories: string[],
): Promise<{ changeKey: string | null }> {
  const catXml =
    categories.length > 0
      ? `<t:SetItemField><t:FieldURI FieldURI="item:Categories" /><t:Message><t:Categories>${categories.map((c) => `<t:String>${escapeXml(c)}</t:String>`).join("")}</t:Categories></t:Message></t:SetItemField>`
      : `<t:DeleteItemField><t:FieldURI FieldURI="item:Categories" /></t:DeleteItemField>`;
  const xml = await callEwsSoap(
    config,
    "UpdateItem",
    `<m:UpdateItem MessageDisposition="SaveOnly" ConflictResolution="AlwaysOverwrite"><m:ItemChanges><t:ItemChange>${itemIdTag(itemId, changeKey)}<t:Updates>${catXml}</t:Updates></t:ItemChange></m:ItemChanges></m:UpdateItem>`,
  );
  return { changeKey: extractTagAttr(xml, "ItemId", "ChangeKey") ?? changeKey };
}

export async function ewsMarkAllFolderItemsRead(
  config: EwsConnectionConfig,
  folder: ExchangeMailFolder,
  ewsFolderId?: string | null,
): Promise<void> {
  await callEwsSoap(
    config,
    "MarkAllItemsAsRead",
    `<m:MarkAllItemsAsRead><m:ReadFlag>true</m:ReadFlag><m:SuppressReadReceipts>true</m:SuppressReadReceipts><m:FolderIds>${buildFolderIdXml(folder, ewsFolderId)}</m:FolderIds></m:MarkAllItemsAsRead>`,
  );
}
