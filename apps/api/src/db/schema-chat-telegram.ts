import type { BotCommandDTO, ChatBotKind, JoinRequestStatus } from "@lsm/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { callSessions, conversations, users } from "./schema.js";

const pk = () => uuid("id").defaultRandom().primaryKey();
const ts = (n: string) => timestamp(n, { withTimezone: true });
const tsNow = (n: string) => timestamp(n, { withTimezone: true }).defaultNow().notNull();

export const conversationTopics = pgTable(
  "conversation_topics",
  {
    id: pk(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    iconEmoji: text("icon_emoji").notNull().default("💬"),
    iconColor: text("icon_color").notNull().default("#3b82f6"),
    isGeneral: boolean("is_general").notNull().default(false),
    isPinned: boolean("is_pinned").notNull().default(false),
    isClosed: boolean("is_closed").notNull().default(false),
    messageCount: integer("message_count").notNull().default(0),
    lastMessageId: uuid("last_message_id"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    lastMessageAt: ts("last_message_at"),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    index("conv_topics_conv_pin_last_idx").on(t.conversationId, t.isPinned, t.lastMessageAt),
    uniqueIndex("conv_topics_general_unique")
      .on(t.conversationId)
      .where(sql`${t.isGeneral} = true`),
  ],
);

export const conversationTopicReads = pgTable(
  "conversation_topic_reads",
  {
    topicId: uuid("topic_id")
      .notNull()
      .references(() => conversationTopics.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lastReadAt: tsNow("last_read_at"),
  },
  (t) => [
    primaryKey({ columns: [t.topicId, t.userId] }),
    index("conv_topic_reads_user_idx").on(t.userId),
  ],
);

export const conversationTopicPreferences = pgTable(
  "conversation_topic_preferences",
  {
    topicId: uuid("topic_id")
      .notNull()
      .references(() => conversationTopics.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mutedUntil: ts("muted_until"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    primaryKey({ columns: [t.topicId, t.userId] }),
    index("conv_topic_prefs_user_idx").on(t.userId),
  ],
);

export const conversationInviteLinks = pgTable(
  "conversation_invite_links",
  {
    id: pk(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    label: text("label"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    requiresApproval: boolean("requires_approval").notNull().default(false),
    expiresAt: ts("expires_at"),
    maxUses: integer("max_uses"),
    useCount: integer("use_count").notNull().default(0),
    revokedAt: ts("revoked_at"),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    uniqueIndex("conv_invite_links_code_unique").on(t.code),
    index("conv_invite_links_conv_idx").on(t.conversationId),
  ],
);

export const conversationJoinRequests = pgTable(
  "conversation_join_requests",
  {
    id: pk(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    inviteLinkId: uuid("invite_link_id").references(() => conversationInviteLinks.id, {
      onDelete: "set null",
    }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status").$type<JoinRequestStatus>().notNull().default("pending"),
    reviewedById: uuid("reviewed_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: tsNow("created_at"),
    reviewedAt: ts("reviewed_at"),
  },
  (t) => [
    uniqueIndex("conv_join_req_conv_user_unique").on(t.conversationId, t.userId),
    index("conv_join_req_conv_status_idx").on(t.conversationId, t.status),
  ],
);

export const chatBots = pgTable(
  "chat_bots",
  {
    id: pk(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    username: text("username").notNull(),
    displayName: text("display_name").notNull(),
    description: text("description"),
    avatarUrl: text("avatar_url"),
    kind: text("kind").$type<ChatBotKind>().notNull().default("webhook"),
    webhookUrl: text("webhook_url"),
    webhookSecret: text("webhook_secret"),
    tokenHash: text("token_hash"),
    tokenPrefix: text("token_prefix"),
    commands: jsonb("commands").$type<BotCommandDTO[]>().notNull().default([]),
    isPublic: boolean("is_public").notNull().default(false),
    isEnabled: boolean("is_enabled").notNull().default(true),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    uniqueIndex("chat_bots_user_unique").on(t.userId),
    uniqueIndex("chat_bots_username_unique").on(t.username),
    uniqueIndex("chat_bots_token_hash_unique")
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} IS NOT NULL`),
    index("chat_bots_public_enabled_idx").on(t.isPublic, t.isEnabled),
  ],
);

export const conversationBots = pgTable(
  "conversation_bots",
  {
    id: pk(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    botId: uuid("bot_id")
      .notNull()
      .references(() => chatBots.id, { onDelete: "cascade" }),
    addedById: uuid("added_by_id").references(() => users.id, { onDelete: "set null" }),
    receiveAllMessages: boolean("receive_all_messages").notNull().default(false),
    canPost: boolean("can_post").notNull().default(true),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    uniqueIndex("conv_bots_conv_bot_unique").on(t.conversationId, t.botId),
    index("conv_bots_bot_idx").on(t.botId),
  ],
);

export const conversationVideoChats = pgTable(
  "conversation_video_chats",
  {
    id: pk(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    callSessionId: uuid("call_session_id")
      .notNull()
      .references(() => callSessions.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    startedById: uuid("started_by_id").references(() => users.id, { onDelete: "set null" }),
    startedByName: text("started_by_name"),
    withVideo: boolean("with_video").notNull().default(true),
    status: text("status").$type<"active" | "ended">().notNull().default("active"),
    startedAt: tsNow("started_at"),
    endedAt: ts("ended_at"),
  },
  (t) => [
    uniqueIndex("conv_video_chats_call_unique").on(t.callSessionId),
    index("conv_video_chats_conv_status_idx").on(t.conversationId, t.status),
    uniqueIndex("conv_video_chats_one_active_unique")
      .on(t.conversationId)
      .where(sql`${t.status} = 'active'`),
    index("conv_video_chats_active_started_idx")
      .on(t.startedAt, t.id)
      .where(sql`${t.status} = 'active'`),
  ],
);

export const conversationRestrictions = pgTable(
  "conversation_restrictions",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restrictedRole: text("restricted_role").notNull().default("member"),
    chatMutedUntil: ts("chat_muted_until"),
    bannedAt: ts("banned_at"),
    updatedById: uuid("updated_by_id"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] })],
);
