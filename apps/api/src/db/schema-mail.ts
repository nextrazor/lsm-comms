import type {
  ExchangeEmailAddressDTO,
  ExchangeMailAttachmentDTO,
  ExchangeMailImportance,
  ExchangeMailInviteInfoDTO,
  ExchangeSystemMailFolder,
  SendExchangeMailInput,
} from "@lsm/shared";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./schema.js";

const pk = () => uuid("id").defaultRandom().primaryKey();
const ts = (n: string) => timestamp(n, { withTimezone: true });
const tsNow = (n: string) => timestamp(n, { withTimezone: true }).defaultNow().notNull();
const txtReq = (n: string) => text(n).notNull();
const bool = (n: string, d: boolean) => boolean(n).notNull().default(d);
const uReq = (n: string) =>
  uuid(n)
    .references(() => users.id, { onDelete: "cascade" })
    .notNull();

export const exchangeMailFolders = pgTable(
  "exchange_mail_folders",
  {
    id: pk(),
    userId: uReq("user_id"),
    folderKey: txtReq("folder_key"),
    ewsFolderId: text("ews_folder_id"),
    ewsChangeKey: text("ews_change_key"),
    name: txtReq("name"),
    kind: text("kind").$type<"system" | "custom">().notNull().default("custom"),
    systemType: text("system_type").$type<ExchangeSystemMailFolder | null>(),
    remoteTotalCount: integer("remote_total_count"),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [uniqueIndex("exchange_mail_folders_unique").on(t.userId, t.folderKey)],
);

export const exchangeMailMessages = pgTable(
  "exchange_mail_messages",
  {
    id: pk(),
    userId: uReq("user_id"),
    folder: txtReq("folder").default("inbox"),
    ewsItemId: txtReq("ews_item_id"),
    ewsChangeKey: text("ews_change_key"),
    conversationId: text("conversation_id"),
    threadKey: txtReq("thread_key").default(""),
    internetMessageId: text("internet_message_id"),
    inReplyTo: text("in_reply_to"),
    subject: txtReq("subject"),
    fromName: text("from_name"),
    fromEmail: text("from_email"),
    replyTo: jsonb("reply_to").$type<ExchangeEmailAddressDTO[]>().notNull().default([]),
    toRecipients: jsonb("to_recipients").$type<ExchangeEmailAddressDTO[]>().notNull().default([]),
    ccRecipients: jsonb("cc_recipients").$type<ExchangeEmailAddressDTO[]>().notNull().default([]),
    bccRecipients: jsonb("bcc_recipients").$type<ExchangeEmailAddressDTO[]>().notNull().default([]),
    bodyPreview: text("body_preview"),
    bodyText: text("body_text"),
    bodyHtml: text("body_html"),
    importance: text("importance").$type<ExchangeMailImportance>().notNull().default("normal"),
    isRead: bool("is_read", false),
    isFlagged: bool("is_flagged", false),
    hasAttachments: bool("has_attachments", false),
    attachments: jsonb("attachments").$type<ExchangeMailAttachmentDTO[]>().notNull().default([]),
    categories: jsonb("categories").$type<string[]>().notNull().default([]),
    meetingInvite: jsonb("meeting_invite").$type<ExchangeMailInviteInfoDTO | null>(),
    receivedAt: ts("received_at").notNull(),
    syncedAt: tsNow("synced_at"),
  },
  (t) => [
    uniqueIndex("exchange_mail_messages_unique").on(t.userId, t.ewsItemId),
    index("exchange_mail_user_folder_recv_idx").on(t.userId, t.folder, t.receivedAt),
    index("exchange_mail_user_folder_read_idx").on(t.userId, t.folder, t.isRead),
    index("exchange_mail_user_flagged_idx").on(t.userId, t.isFlagged, t.receivedAt),
    index("exchange_mail_user_thread_idx").on(t.userId, t.threadKey),
    index("exchange_mail_user_conv_idx").on(t.userId, t.conversationId),
  ],
);

export const exchangeScheduledMail = pgTable(
  "exchange_scheduled_mail",
  {
    id: pk(),
    userId: uReq("user_id"),
    scheduledAt: ts("scheduled_at").notNull(),
    payload: jsonb("payload").$type<SendExchangeMailInput>().notNull(),
    status: text("status").$type<"pending" | "sent" | "failed">().notNull().default("pending"),
    error: text("error"),
    createdAt: tsNow("created_at"),
  },
  (t) => [index("exchange_scheduled_mail_due_idx").on(t.status, t.scheduledAt)],
);
