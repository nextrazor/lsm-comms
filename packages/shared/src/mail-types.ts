import type * as C from "./constants.js";

export type ExchangeMailFolder = string;
export type ExchangeSystemMailFolder = (typeof C.SYSTEM_MAIL_FOLDERS)[number];
export type ExchangeMailImportance = (typeof C.EXCHANGE_MAIL_IMPORTANCES)[number];
export type ExchangeMailFilter = "all" | "unread" | "flagged" | "attachments";
export type ExchangeMailSort = "newest" | "oldest";

export interface MailSignatureDTO {
  id: string;
  name: string;
  html: string;
  isHtml: boolean;
}

export interface ExchangeMailSettingsDTO {
  groupByConversation: boolean;
  defaultReplyAction: "reply" | "reply_all";
  includeQuoteOnReply: boolean;
  collapseQuotedText: boolean;
  defaultComposeFormat: "html" | "text";
  autoLoadExternalImages: boolean;
  readerTheme: "auto" | "light" | "dark";
  markReadOnOpen: boolean;
  signatureEnabled: boolean;
  signatureText: string;
  signatureIsHtml?: boolean;
  signatures?: MailSignatureDTO[];
  defaultNewSignatureId?: string | null;
  defaultReplySignatureId?: string | null;
  undoSendSeconds?: number;
  trustedImageSenders?: string[];
  listDensity?: "comfortable" | "compact";
}

export interface SendExchangeMailAttachmentInput {
  name: string;
  contentType: string;
  contentBase64: string;
  isInline?: boolean;
  contentId?: string;
}

export interface ExchangeOofSettingsDTO {
  state: "Disabled" | "Enabled" | "Scheduled";
  startTime: string | null;
  endTime: string | null;
  internalReply: string;
  externalReply: string;
}

export interface ExchangeMailInviteInfoDTO {
  summary: string | null;
  start: string | null;
  end: string | null;
  location: string | null;
  organizer: string | null;
  uid: string | null;
  responseStatus?: "accept" | "tentative" | "decline" | null;
  isNative?: boolean;
}

export interface ForwardExchangeMailAttachmentRef {
  messageId: string;
  attachmentId: string;
  name: string;
  contentType: string;
}

export interface SendExchangeMailInput {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  isHtml: boolean;
  importance: ExchangeMailImportance;
  replyToMessageId?: string;
  replyMode: "new" | "reply" | "reply_all" | "forward";
  saveAsDraft?: boolean;
  draftId?: string;
  requestReadReceipt?: boolean;
  scheduledAt?: string;
  attachments?: SendExchangeMailAttachmentInput[];
  forwardAttachments?: ForwardExchangeMailAttachmentRef[];
}

export interface ExchangeScheduledMailDTO {
  id: string;
  scheduledAt: string;
  subject: string;
  to: string[];
  cc: string[];
  status: "pending" | "sent" | "failed";
  error: string | null;
  createdAt: string;
}

export interface ExchangeEmailAddressDTO {
  name: string;
  email: string;
}

export interface ExchangeMailAttachmentDTO {
  attachmentId: string;
  name: string;
  contentType: string;
  size: number;
  isInline: boolean;
  contentId?: string | null;
}

export interface ExchangeMailFolderDTO {
  id: string;
  ewsFolderId: string | null;
  name: string;
  kind: "system" | "custom";
  systemType: ExchangeSystemMailFolder | null;
  unreadCount: number;
  totalCount: number;
  remoteTotalCount?: number | null;
}

export interface ExchangeMailMessageDTO {
  id: string;
  folder: ExchangeMailFolder;
  ewsItemId: string;
  conversationId: string | null;
  threadKey: string;
  internetMessageId: string | null;
  inReplyTo: string | null;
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

export interface ExchangeMailListResponse {
  folder: ExchangeMailFolder;
  unreadInboxCount: number;
  flaggedCount: number;
  totalCount: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  remoteTotalCount: number | null;
  hasMoreOnServer: boolean;
  threadCounts?: Record<string, number>;
  messages: ExchangeMailMessageDTO[];
}

export interface ExchangeMailLoadMoreResponse {
  folder: ExchangeMailFolder;
  loadedCount: number;
  totalCount: number;
  remoteTotalCount: number | null;
  hasMoreOnServer: boolean;
}

export type BulkExchangeMailAction = "read" | "unread" | "flag" | "unflag" | "move" | "delete";

export interface BulkExchangeMailActionInput {
  ids: string[];
  threadKeys?: string[];
  scopeFolder?: ExchangeMailFolder;
  action: BulkExchangeMailAction;
  targetFolder?: ExchangeMailFolder;
}

export interface SearchServerExchangeMailResponse {
  query: string;
  syncedCount: number;
  messages: ExchangeMailMessageDTO[];
}
