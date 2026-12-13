import {
  type AgentCapability,
  type AgentMode,
  type AgentSessionStatus,
  type AgentToolProvider,
  type AgentWebhookPayload,
  type AiMessageMetaDTO,
  type AiUsageCostSource,
  type AiUsageOperation,
  type AiUsageServiceType,
  ATTACHMENT_KINDS,
  AUTH_PROVIDERS,
  BREAKOUT_ASSIGNMENT_MODES,
  BREAKOUT_HELP_STATUSES,
  BREAKOUT_SESSION_STATUSES,
  type BreakoutAssignmentMode,
  type BreakoutBroadcastDTO,
  type BreakoutHelpStatus,
  type BreakoutSessionStatus,
  CALL_INVITE_STATUSES,
  CALL_KINDS,
  CALL_STATUSES,
  type ChatFolderConversationType,
  type ChatFolderIcon,
  CLIENT_RELEASE_CHANNELS,
  CLIENT_RELEASE_PLATFORMS,
  CONVERSATION_TYPES,
  DEVICE_PLATFORMS,
  EXCHANGE_ACCOUNT_STATUSES,
  EXCHANGE_AUTH_TYPES,
  type ExchangeCalendarAttendeeDTO,
  type ExchangeEmailAddressDTO,
  type ExchangeMailAttachmentDTO,
  type ExchangeMailImportance,
  type ExchangeMailSettingsDTO,
  type ExchangeSystemMailFolder,
  type GlossaryEntryDTO,
  type LinkPreviewDTO,
  LOBBY_STATUSES,
  MEDIA_LIBRARY_KINDS,
  MEETING_ACCESS_POLICIES,
  MEETING_PARTICIPANT_ROLES,
  MEETING_RSVP_STATUSES,
  MEMBER_ROLES,
  MESSAGE_TYPES,
  type MeetingActionItemDTO,
  type MeetingRecurrenceRule,
  RECORDING_MODES,
  RECORDING_STATUSES,
  SCHEDULED_MESSAGE_STATUSES,
  type TranscriptSource,
  USER_ROLES,
  type WebhookDeliveryStatus,
} from "@lsm/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const pk = () => uuid("id").defaultRandom().primaryKey();
const ts = (n: string) => timestamp(n, { withTimezone: true });
const tsNow = (n: string) => timestamp(n, { withTimezone: true }).defaultNow().notNull();
const txtReq = (n: string) => text(n).notNull();
const bool = (n: string, d: boolean) => boolean(n).notNull().default(d);
const intD = (n: string, d: number) => integer(n).notNull().default(d);
const b64 = (n: string) => bigint(n, { mode: "number" });
const uRef = (n: string, onDelete: "cascade" | "set null" = "cascade") =>
  uuid(n).references(() => users.id, { onDelete });
const uReq = (n: string) => uRef(n, "cascade").notNull();
const convReq = (n = "conversation_id") =>
  uuid(n)
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" });
const callReq = (n = "call_session_id") =>
  uuid(n)
    .notNull()
    .references(() => callSessions.id, { onDelete: "cascade" });

export const userRoleEnum = pgEnum("user_role", [...USER_ROLES]);
export const authProviderEnum = pgEnum("auth_provider", [...AUTH_PROVIDERS]);
export const conversationTypeEnum = pgEnum("conversation_type", [...CONVERSATION_TYPES]);
export const memberRoleEnum = pgEnum("member_role", [...MEMBER_ROLES]);
export const messageTypeEnum = pgEnum("message_type", [...MESSAGE_TYPES]);
export const scheduledMessageStatusEnum = pgEnum("scheduled_message_status", [
  ...SCHEDULED_MESSAGE_STATUSES,
]);
export const callKindEnum = pgEnum("call_kind", [...CALL_KINDS]);
export const callStatusEnum = pgEnum("call_status", [...CALL_STATUSES]);
export const callInviteStatusEnum = pgEnum("call_invite_status", [...CALL_INVITE_STATUSES]);
export const recordingStatusEnum = pgEnum("recording_status", [...RECORDING_STATUSES]);
export const recordingModeEnum = pgEnum("recording_mode", [...RECORDING_MODES]);
export const attachmentKindEnum = pgEnum("attachment_kind", [...ATTACHMENT_KINDS]);
export const lobbyStatusEnum = pgEnum("lobby_status", [...LOBBY_STATUSES]);
export const mediaLibraryKindEnum = pgEnum("media_library_kind", [...MEDIA_LIBRARY_KINDS]);
export const meetingAccessPolicyEnum = pgEnum("meeting_access_policy", [
  ...MEETING_ACCESS_POLICIES,
]);
export const meetingParticipantRoleEnum = pgEnum("meeting_participant_role", [
  ...MEETING_PARTICIPANT_ROLES,
]);
export const meetingRsvpStatusEnum = pgEnum("meeting_rsvp_status", [...MEETING_RSVP_STATUSES]);
export const exchangeAuthTypeEnum = pgEnum("exchange_auth_type", [...EXCHANGE_AUTH_TYPES]);
export const exchangeAccountStatusEnum = pgEnum("exchange_account_status", [
  ...EXCHANGE_ACCOUNT_STATUSES,
]);
export const devicePlatformEnum = pgEnum("device_platform", [...DEVICE_PLATFORMS]);
export const clientReleasePlatformEnum = pgEnum("client_release_platform", [
  ...CLIENT_RELEASE_PLATFORMS,
]);
export const clientReleaseChannelEnum = pgEnum("client_release_channel", [
  ...CLIENT_RELEASE_CHANNELS,
]);
export const breakoutSessionStatusEnum = pgEnum("breakout_session_status", [
  ...BREAKOUT_SESSION_STATUSES,
]);
export const breakoutAssignmentModeEnum = pgEnum("breakout_assignment_mode", [
  ...BREAKOUT_ASSIGNMENT_MODES,
]);
export const breakoutHelpStatusEnum = pgEnum("breakout_help_status", [...BREAKOUT_HELP_STATUSES]);

export const users = pgTable(
  "users",
  {
    id: pk(),
    email: text("email"),
    passwordHash: text("password_hash"),
    displayName: txtReq("display_name"),
    fullName: text("full_name"),
    avatarUrl: text("avatar_url"),
    avatarS3Key: text("avatar_s3_key"),
    avatarMimeType: text("avatar_mime_type"),
    jobTitle: text("job_title"),
    phone: text("phone"),
    address: text("address"),
    bio: text("bio"),
    statusText: text("status_text"),
    statusEmoji: text("status_emoji"),
    role: userRoleEnum("role").notNull().default("employee"),
    authProvider: authProviderEnum("auth_provider").notNull().default("local"),
    oidcSubject: text("oidc_subject"),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    isBlocked: bool("is_blocked", false),
    blockedAt: ts("blocked_at"),
    blockedReason: text("blocked_reason"),
    storageQuotaMb: integer("storage_quota_mb"),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    uniqueIndex("users_email_unique").on(t.email),
    uniqueIndex("users_oidc_subject_unique").on(t.oidcSubject),
    index("users_role_blocked_idx").on(t.role, t.isBlocked),
  ],
);

export const conversations = pgTable(
  "conversations",
  {
    id: pk(),
    type: conversationTypeEnum("type").notNull(),
    dmKey: text("dm_key"),
    title: text("title"),
    description: text("description"),
    avatarUrl: text("avatar_url"),
    avatarS3Key: text("avatar_s3_key"),
    avatarMimeType: text("avatar_mime_type"),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    isBroadcast: bool("is_broadcast", false),
    isPublic: bool("is_public", false),
    commentsEnabled: bool("comments_enabled", false),
    isExternalAllowed: bool("is_external_allowed", false),
    createdById: uRef("created_by_id", "set null"),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    uniqueIndex("conversations_dm_key_unique").on(t.dmKey),
    index("conversations_type_public_idx").on(t.type, t.isPublic).where(sql`${t.isPublic} = true`),
  ],
);

export const conversationMembers = pgTable(
  "conversation_members",
  {
    id: pk(),
    conversationId: convReq(),
    userId: uReq("user_id"),
    role: memberRoleEnum("role").notNull().default("member"),
    isPinned: bool("is_pinned", false),
    pinOrder: integer("pin_order"),
    mutedUntil: ts("muted_until"),
    chatMutedUntil: ts("chat_muted_until"),
    chatMutedById: uRef("chat_muted_by_id", "set null"),
    isArchived: bool("is_archived", false),
    markedUnread: bool("marked_unread", false),
    lastReadAt: tsNow("last_read_at"),
    joinedAt: tsNow("joined_at"),
  },
  (t) => [
    uniqueIndex("conv_member_unique").on(t.conversationId, t.userId),
    index("conv_members_user_pin_idx").on(t.userId, t.isPinned, t.pinOrder),
  ],
);

export const chatFolders = pgTable(
  "chat_folders",
  {
    id: pk(),
    userId: uReq("user_id"),
    name: txtReq("name"),
    icon: text("icon").$type<ChatFolderIcon>().notNull().default("folder"),
    position: intD("position", 0),
    includeTypes: jsonb("include_types")
      .$type<ChatFolderConversationType[]>()
      .notNull()
      .default([]),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [index("chat_folders_user_pos_idx").on(t.userId, t.position)],
);

export const chatFolderItems = pgTable(
  "chat_folder_items",
  {
    id: pk(),
    folderId: uuid("folder_id")
      .notNull()
      .references(() => chatFolders.id, { onDelete: "cascade" }),
    conversationId: convReq(),
    addedAt: tsNow("added_at"),
  },
  (t) => [
    uniqueIndex("chat_folder_item_unique").on(t.folderId, t.conversationId),
    index("chat_folder_items_conv_idx").on(t.conversationId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: pk(),
    conversationId: convReq(),
    senderId: uRef("sender_id", "set null"),
    senderName: txtReq("sender_name"),
    senderRole: userRoleEnum("sender_role").notNull().default("employee"),
    type: messageTypeEnum("type").notNull().default("text"),
    content: txtReq("content"),
    replyToId: uuid("reply_to_id"),
    threadRootId: uuid("thread_root_id"),
    pinnedAt: ts("pinned_at"),
    editedAt: ts("edited_at"),
    deletedAt: ts("deleted_at"),
    deletedById: uRef("deleted_by_id", "set null"),
    forwardedFromMessageId: uuid("forwarded_from_message_id"),
    forwardedFromSenderName: text("forwarded_from_sender_name"),
    forwardedFromChatTitle: text("forwarded_from_chat_title"),
    linkPreviews: jsonb("link_previews").$type<LinkPreviewDTO[]>().notNull().default([]),
    aiMeta: jsonb("ai_meta").$type<AiMessageMetaDTO | null>().default(null),
    pollId: text("poll_id"),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    index("messages_conv_created_id_idx").on(t.conversationId, t.createdAt, t.id),
    index("messages_conv_thread_created_idx").on(
      t.conversationId,
      t.threadRootId,
      t.createdAt,
      t.id,
    ),
    index("messages_sender_idx").on(t.senderId),
    index("messages_conv_type_idx").on(t.conversationId, t.type),
    index("messages_conv_pinned_idx").on(t.conversationId, t.pinnedAt),
    index("messages_poll_idx").on(t.pollId),
    index("messages_content_trgm_idx").using("gin", t.content.op("gin_trgm_ops")),
  ],
);

export const polls = pgTable(
  "polls",
  {
    id: pk(),
    conversationId: convReq(),
    createdById: uRef("created_by_id", "set null"),
    question: txtReq("question"),
    allowMultiple: bool("allow_multiple", false),
    isAnonymous: bool("is_anonymous", false),
    closedAt: ts("closed_at"),
    createdAt: tsNow("created_at"),
  },
  (t) => [index("polls_conv_idx").on(t.conversationId)],
);

export const pollOptions = pgTable(
  "poll_options",
  {
    id: pk(),
    pollId: uuid("poll_id")
      .notNull()
      .references(() => polls.id, { onDelete: "cascade" }),
    position: intD("position", 0),
    text: txtReq("text"),
  },
  (t) => [index("poll_options_poll_pos_idx").on(t.pollId, t.position)],
);

export const pollVotes = pgTable(
  "poll_votes",
  {
    id: pk(),
    pollId: uuid("poll_id")
      .notNull()
      .references(() => polls.id, { onDelete: "cascade" }),
    optionId: uuid("option_id")
      .notNull()
      .references(() => pollOptions.id, { onDelete: "cascade" }),
    userId: uReq("user_id"),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    uniqueIndex("poll_votes_unique").on(t.pollId, t.optionId, t.userId),
    index("poll_votes_poll_idx").on(t.pollId),
  ],
);

export const personalMessagePins = pgTable(
  "personal_message_pins",
  {
    id: pk(),
    conversationId: convReq(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: uReq("user_id"),
    pinnedAt: tsNow("pinned_at"),
  },
  (t) => [
    uniqueIndex("personal_pin_unique").on(t.messageId, t.userId),
    index("personal_pins_conv_user_idx").on(t.conversationId, t.userId),
  ],
);

export const reactions = pgTable(
  "reactions",
  {
    id: pk(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: uReq("user_id"),
    emoji: txtReq("emoji"),
    createdAt: tsNow("created_at"),
  },
  (t) => [uniqueIndex("reaction_unique").on(t.messageId, t.userId, t.emoji)],
);

export const callSessions = pgTable(
  "call_sessions",
  {
    id: pk(),
    conversationId: convReq(),
    kind: callKindEnum("kind").notNull().default("meeting"),
    title: txtReq("title"),
    description: text("description"),
    inviteSlug: txtReq("invite_slug"),
    livekitRoomName: txtReq("livekit_room_name"),
    status: callStatusEnum("status").notNull().default("active"),
    scheduledAt: ts("scheduled_at"),
    durationMinutes: intD("duration_minutes", 60),
    timezone: txtReq("timezone").default("UTC"),
    recurrence: jsonb("recurrence").$type<MeetingRecurrenceRule | null>(),
    allowExternalGuests: bool("allow_external_guests", true),
    lobbyEnabled: bool("lobby_enabled", false),
    breakoutRoomsEnabled: bool("breakout_rooms_enabled", false),
    recordingMode: recordingModeEnum("recording_mode").notNull().default("audio_video"),
    recordingLayout: txtReq("recording_layout").default("smart"),
    recordingAccess: meetingAccessPolicyEnum("recording_access").notNull().default("participants"),
    recordingAccessUserIds: jsonb("recording_access_user_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    transcriptAccess: meetingAccessPolicyEnum("transcript_access")
      .notNull()
      .default("participants"),
    transcriptAccessUserIds: jsonb("transcript_access_user_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    externalAttendeeEmails: jsonb("external_attendee_emails")
      .$type<string[]>()
      .notNull()
      .default([]),
    createdById: uRef("created_by_id", "set null"),
    createdAt: tsNow("created_at"),
    endedAt: ts("ended_at"),
  },
  (t) => [
    uniqueIndex("call_sessions_slug_unique").on(t.inviteSlug),
    uniqueIndex("call_sessions_room_unique").on(t.livekitRoomName),
    index("call_sessions_conv_idx").on(t.conversationId),
    index("call_sessions_creator_idx").on(t.createdById),
    index("call_sessions_kind_status_created_idx").on(t.kind, t.status, t.createdAt),
    index("call_sessions_kind_scheduled_idx")
      .on(t.kind, t.scheduledAt)
      .where(sql`${t.scheduledAt} IS NOT NULL`),
  ],
);

export const meetingParticipants = pgTable(
  "meeting_participants",
  {
    id: pk(),
    callSessionId: callReq(),
    userId: uReq("user_id"),
    role: meetingParticipantRoleEnum("role").notNull().default("participant"),
    rsvpStatus: meetingRsvpStatusEnum("rsvp_status").notNull().default("pending"),
    addedAt: tsNow("added_at"),
  },
  (t) => [
    uniqueIndex("meeting_participant_unique").on(t.callSessionId, t.userId),
    index("meeting_participants_user_idx").on(t.userId),
  ],
);

export const callInvites = pgTable(
  "call_invites",
  {
    id: pk(),
    callSessionId: callReq(),
    inviterId: uReq("inviter_id"),
    inviteeId: uReq("invitee_id"),
    withVideo: bool("with_video", true),
    status: callInviteStatusEnum("status").notNull().default("ringing"),
    createdAt: tsNow("created_at"),
    respondedAt: ts("responded_at"),
  },
  (t) => [
    index("call_invites_session_idx").on(t.callSessionId),
    index("call_invites_invitee_status_idx").on(t.inviteeId, t.status),
    index("call_invites_ringing_created_idx").on(t.createdAt).where(sql`${t.status} = 'ringing'`),
  ],
);

export const meetingOccurrenceOverrides = pgTable(
  "meeting_occurrence_overrides",
  {
    id: pk(),
    callSessionId: callReq(),
    originalStartAt: ts("original_start_at").notNull(),
    occurrenceIndex: integer("occurrence_index").notNull(),
    isCancelled: bool("is_cancelled", false),
    overrideStartAt: ts("override_start_at"),
    overrideDurationMinutes: integer("override_duration_minutes"),
    overrideTitle: text("override_title"),
    overrideDescription: text("override_description"),
    updatedById: uRef("updated_by_id", "set null"),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [uniqueIndex("meeting_occ_override_unique").on(t.callSessionId, t.originalStartAt)],
);

export const recordings = pgTable(
  "recordings",
  {
    id: pk(),
    callSessionId: callReq(),
    egressId: txtReq("egress_id"),
    mode: recordingModeEnum("mode").notNull().default("audio_video"),
    layout: txtReq("layout").default("smart"),
    status: recordingStatusEnum("status").notNull().default("starting"),
    s3Key: txtReq("s3_key"),
    sizeBytes: b64("size_bytes"),
    durationSec: integer("duration_sec"),
    startedById: uRef("started_by_id", "set null"),
    createdAt: tsNow("created_at"),
    completedAt: ts("completed_at"),
  },
  (t) => [
    index("recordings_session_status_idx").on(t.callSessionId, t.status, t.createdAt),
    index("recordings_started_by_idx").on(t.startedById),
    index("recordings_egress_id_idx").on(t.egressId).where(sql`${t.egressId} IS NOT NULL`),
  ],
);

export const aiAgents = pgTable(
  "ai_agents",
  {
    id: pk(),
    slug: txtReq("slug"),
    displayName: txtReq("display_name"),
    avatarUrl: text("avatar_url"),
    webhookUrl: txtReq("webhook_url"),
    webhookSecret: txtReq("webhook_secret"),
    capabilities: jsonb("capabilities").$type<AgentCapability[]>().notNull(),
    defaultMode: text("default_mode").$type<AgentMode>().notNull().default("passive_notetaker"),
    enabled: bool("enabled", true),
    createdAt: tsNow("created_at"),
  },
  (t) => [uniqueIndex("ai_agents_slug_unique").on(t.slug)],
);

export const aiAgentSessions = pgTable(
  "ai_agent_sessions",
  {
    id: pk(),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => aiAgents.id, { onDelete: "cascade" }),
    callSessionId: callReq(),
    mode: text("mode").$type<AgentMode>().notNull().default("passive_notetaker"),
    status: text("status").$type<AgentSessionStatus>().notNull().default("requested"),
    livekitIdentity: txtReq("livekit_identity"),
    createdAt: tsNow("created_at"),
    endedAt: ts("ended_at"),
  },
  (t) => [
    index("ai_agent_sessions_call_status_idx").on(t.callSessionId, t.status, t.createdAt),
    index("ai_agent_sessions_agent_idx").on(t.agentId),
  ],
);

export const attachments = pgTable(
  "attachments",
  {
    id: pk(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    conversationId: convReq(),
    s3Key: txtReq("s3_key"),
    fileName: txtReq("file_name"),
    mimeType: txtReq("mime_type"),
    sizeBytes: integer("size_bytes").notNull(),
    kind: attachmentKindEnum("kind").notNull(),
    durationSec: integer("duration_sec"),
    waveform: jsonb("waveform").$type<number[] | null>(),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    index("attachments_message_idx").on(t.messageId),
    index("attachments_conv_idx").on(t.conversationId),
    index("attachments_s3_key_idx").on(t.s3Key),
    index("attachments_conv_kind_idx").on(t.conversationId, t.kind),
    index("attachments_file_name_trgm_idx").using("gin", t.fileName.op("gin_trgm_ops")),
  ],
);

export const scheduledMessages = pgTable(
  "scheduled_messages",
  {
    id: pk(),
    conversationId: convReq(),
    senderId: uReq("sender_id"),
    senderName: txtReq("sender_name"),
    senderRole: userRoleEnum("sender_role").notNull().default("employee"),
    type: messageTypeEnum("type").notNull().default("text"),
    content: txtReq("content"),
    replyToId: uuid("reply_to_id"),
    scheduledFor: ts("scheduled_for").notNull(),
    status: scheduledMessageStatusEnum("status").notNull().default("pending"),
    sentMessageId: uuid("sent_message_id").references(() => messages.id, { onDelete: "set null" }),
    createdAt: tsNow("created_at"),
    sentAt: ts("sent_at"),
  },
  (t) => [
    index("scheduled_messages_pending_idx").on(t.status, t.scheduledFor),
    index("scheduled_messages_conv_sender_idx").on(t.conversationId, t.senderId, t.status),
  ],
);

export const lobbyRequests = pgTable(
  "lobby_requests",
  {
    id: pk(),
    callSessionId: callReq(),
    displayName: txtReq("display_name"),
    waitingTokenHash: txtReq("waiting_token_hash"),
    status: lobbyStatusEnum("status").notNull().default("waiting"),
    guestIdentity: text("guest_identity"),
    createdAt: tsNow("created_at"),
    resolvedAt: ts("resolved_at"),
  },
  (t) => [index("lobby_requests_session_status_idx").on(t.callSessionId, t.status, t.createdAt)],
);

export const externalChatInvites = pgTable(
  "external_chat_invites",
  {
    id: pk(),
    token: txtReq("token"),
    inviterId: uReq("inviter_id"),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    label: text("label"),
    usedByUserId: uRef("used_by_user_id", "set null"),
    usedAt: ts("used_at"),
    expiresAt: ts("expires_at").notNull(),
    createdAt: tsNow("created_at"),
  },
  (t) => [uniqueIndex("external_invites_token_unique").on(t.token)],
);

export const mediaLibraryItems = pgTable(
  "media_library_items",
  {
    id: pk(),
    kind: mediaLibraryKindEnum("kind").notNull(),
    packName: txtReq("pack_name").default("Корпоративный"),
    title: txtReq("title"),
    s3Key: txtReq("s3_key"),
    mimeType: txtReq("mime_type"),
    createdById: uRef("created_by_id", "set null"),
    createdAt: tsNow("created_at"),
  },
  (t) => [index("media_library_items_created_idx").on(t.createdAt)],
);

export const calendarFeedTokens = pgTable(
  "calendar_feed_tokens",
  {
    id: pk(),
    userId: uReq("user_id"),
    token: txtReq("token"),
    createdAt: tsNow("created_at"),
    rotatedAt: tsNow("rotated_at"),
  },
  (t) => [
    uniqueIndex("calendar_feed_tokens_user_unique").on(t.userId),
    uniqueIndex("calendar_feed_tokens_token_unique").on(t.token),
  ],
);

export const exchangeAccounts = pgTable(
  "exchange_accounts",
  {
    id: pk(),
    userId: uReq("user_id"),
    ewsUrl: txtReq("ews_url"),
    email: txtReq("email"),
    username: txtReq("username"),
    encryptedPassword: txtReq("encrypted_password"),
    authType: exchangeAuthTypeEnum("auth_type").notNull().default("auto"),
    allowSelfSignedTls: bool("allow_self_signed_tls", true),
    syncCalendarEnabled: bool("sync_calendar_enabled", true),
    pushMeetingsEnabled: bool("push_meetings_enabled", true),
    syncMailEnabled: bool("sync_mail_enabled", true),
    mailSettings: jsonb("mail_settings")
      .$type<Partial<ExchangeMailSettingsDTO>>()
      .notNull()
      .default({}),
    status: exchangeAccountStatusEnum("status").notNull().default("connected"),
    lastError: text("last_error"),
    lastCalendarSyncAt: ts("last_calendar_sync_at"),
    lastMailSyncAt: ts("last_mail_sync_at"),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    uniqueIndex("exchange_accounts_user_unique").on(t.userId),
    index("exchange_accounts_email_idx").on(t.email),
    index("exchange_accounts_status_idx").on(t.status),
  ],
);

export const exchangeMeetingLinks = pgTable(
  "exchange_meeting_links",
  {
    id: pk(),
    callSessionId: callReq(),
    userId: uReq("user_id"),
    ewsItemId: txtReq("ews_item_id"),
    ewsChangeKey: text("ews_change_key"),
    syncStatus: txtReq("sync_status").default("synced"),
    lastError: text("last_error"),
    lastSyncedAt: tsNow("last_synced_at"),
  },
  (t) => [
    uniqueIndex("exchange_meeting_links_unique").on(t.callSessionId, t.userId),
    index("exchange_meeting_links_user_idx").on(t.userId),
  ],
);

export const exchangeExternalEvents = pgTable(
  "exchange_external_events",
  {
    id: pk(),
    userId: uReq("user_id"),
    ewsItemId: txtReq("ews_item_id"),
    ewsChangeKey: text("ews_change_key"),
    subject: txtReq("subject"),
    bodyPreview: text("body_preview"),
    location: text("location"),
    organizerName: text("organizer_name"),
    organizerEmail: text("organizer_email"),
    startAt: ts("start_at").notNull(),
    endAt: ts("end_at").notNull(),
    isAllDay: bool("is_all_day", false),
    isRecurring: bool("is_recurring", false),
    isCancelled: bool("is_cancelled", false),
    myResponseType: text("my_response_type"),
    attendees: jsonb("attendees").$type<ExchangeCalendarAttendeeDTO[]>().notNull().default([]),
    syncedAt: tsNow("synced_at"),
  },
  (t) => [
    uniqueIndex("exchange_external_events_unique").on(t.userId, t.ewsItemId),
    index("exchange_ext_events_user_time_idx").on(t.userId, t.startAt, t.endAt),
  ],
);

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
    toRecipients: jsonb("to_recipients").$type<ExchangeEmailAddressDTO[]>().notNull().default([]),
    ccRecipients: jsonb("cc_recipients").$type<ExchangeEmailAddressDTO[]>().notNull().default([]),
    bccRecipients: jsonb("bcc_recipients").$type<ExchangeEmailAddressDTO[]>().notNull().default([]),
    bodyPreview: text("body_preview"),
    bodyText: text("body_text"),
    bodyHtml: text("body_html"),
    importance: text("importance").$type<ExchangeMailImportance>().notNull().default("normal"),
    isRead: bool("is_read", false),
    hasAttachments: bool("has_attachments", false),
    attachments: jsonb("attachments").$type<ExchangeMailAttachmentDTO[]>().notNull().default([]),
    receivedAt: ts("received_at").notNull(),
    syncedAt: tsNow("synced_at"),
  },
  (t) => [
    uniqueIndex("exchange_mail_messages_unique").on(t.userId, t.ewsItemId),
    index("exchange_mail_user_folder_recv_idx").on(t.userId, t.folder, t.receivedAt),
    index("exchange_mail_user_folder_read_idx").on(t.userId, t.folder, t.isRead),
    index("exchange_mail_user_thread_idx").on(t.userId, t.threadKey),
    index("exchange_mail_user_conv_idx").on(t.userId, t.conversationId),
  ],
);

export const pushVapidKeys = pgTable("push_vapid_keys", {
  id: txtReq("id").primaryKey(),
  publicKey: txtReq("public_key"),
  privateKey: txtReq("private_key"),
  subject: txtReq("subject"),
  createdAt: tsNow("created_at"),
});

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: pk(),
    userId: uReq("user_id"),
    endpoint: txtReq("endpoint"),
    p256dh: txtReq("p256dh"),
    auth: txtReq("auth"),
    deviceLabel: txtReq("device_label").default("Браузер"),
    userAgent: text("user_agent"),
    notifyMessages: bool("notify_messages", true),
    notifyCalls: bool("notify_calls", true),
    notifyMail: bool("notify_mail", true),
    privacyHideContent: bool("privacy_hide_content", false),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
    lastSuccessAt: ts("last_success_at"),
    lastErrorAt: ts("last_error_at"),
  },
  (t) => [
    uniqueIndex("push_subscriptions_endpoint_unique").on(t.endpoint),
    index("push_subscriptions_user_idx").on(t.userId),
  ],
);

export const systemSettings = pgTable("system_settings", {
  id: txtReq("id").primaryKey(),
  maxAttachmentMb: intD("max_attachment_mb", 50),
  defaultUserStorageQuotaMb: intD("default_user_storage_quota_mb", 2048),
  globalStorageQuotaGb: intD("global_storage_quota_gb", 25),
  allowAudioVideoRecording: bool("allow_audio_video_recording", true),
  maxRecordingDurationMinutes: intD("max_recording_duration_minutes", 180),
  updatedById: uRef("updated_by_id", "set null"),
  updatedAt: tsNow("updated_at"),
});

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: pk(),
    actorId: uRef("actor_id", "set null"),
    actorName: txtReq("actor_name"),
    actorRole: txtReq("actor_role").default("system"),
    action: txtReq("action"),
    targetType: text("target_type"),
    targetId: text("target_id"),
    summary: txtReq("summary"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text("ip_address"),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    index("audit_logs_created_idx").on(t.createdAt),
    index("audit_logs_action_created_idx").on(t.action, t.createdAt),
  ],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: pk(),
    dedupeKey: text("dedupe_key"),
    agentId: uuid("agent_id")
      .notNull()
      .references(() => aiAgents.id, { onDelete: "cascade" }),
    callSessionId: uuid("call_session_id").references(() => callSessions.id, {
      onDelete: "set null",
    }),
    event: txtReq("event"),
    pathSuffix: txtReq("path_suffix"),
    payload: jsonb("payload").$type<AgentWebhookPayload>().notNull(),
    status: text("status").$type<WebhookDeliveryStatus>().notNull().default("pending"),
    attempts: intD("attempts", 0),
    maxAttempts: intD("max_attempts", 5),
    lastStatusCode: integer("last_status_code"),
    lastError: text("last_error"),
    nextRetryAt: ts("next_retry_at"),
    deliveredAt: ts("delivered_at"),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    uniqueIndex("webhook_deliveries_dedupe_unique").on(t.dedupeKey),
    index("webhook_deliveries_retry_idx").on(t.status, t.nextRetryAt),
    index("webhook_deliveries_created_idx").on(t.createdAt),
  ],
);

export const deviceTokens = pgTable(
  "device_tokens",
  {
    id: pk(),
    userId: uReq("user_id"),
    platform: devicePlatformEnum("platform").notNull(),
    token: txtReq("token"),
    deviceLabel: txtReq("device_label").default("Device"),
    appVersion: text("app_version"),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [uniqueIndex("device_tokens_user_token_unique").on(t.userId, t.token)],
);

export const clientReleases = pgTable(
  "client_releases",
  {
    id: pk(),
    platform: clientReleasePlatformEnum("platform").notNull(),
    channel: clientReleaseChannelEnum("channel").notNull().default("stable"),
    version: txtReq("version"),
    versionCode: intD("version_code", 1),
    minSupportedVersion: text("min_supported_version"),
    mandatory: bool("mandatory", false),
    releaseNotes: txtReq("release_notes").default(""),
    fileName: txtReq("file_name"),
    s3Key: txtReq("s3_key"),
    sizeBytes: b64("size_bytes").notNull(),
    sha256: txtReq("sha256"),
    sha512Base64: txtReq("sha512_base64"),
    contentType: txtReq("content_type").default("application/octet-stream"),
    isActive: bool("is_active", true),
    publishedById: uRef("published_by_id", "set null"),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    uniqueIndex("client_releases_platform_channel_version_unique").on(
      t.platform,
      t.channel,
      t.version,
    ),
  ],
);

export const meetingTranscriptSegments = pgTable(
  "meeting_transcript_segments",
  {
    id: pk(),
    callSessionId: callReq(),
    speakerUserId: uRef("speaker_user_id", "set null"),
    speakerIdentity: txtReq("speaker_identity"),
    speakerName: txtReq("speaker_name"),
    text: txtReq("text"),
    source: text("source").$type<TranscriptSource>().notNull().default("client_webspeech"),
    language: txtReq("language").default("ru"),
    isFinal: bool("is_final", true),
    confidence: integer("confidence_bp"),
    wakeWordDetected: bool("wake_word_detected", false),
    wakeCommand: text("wake_command"),
    startedAt: tsNow("started_at"),
    endedAt: tsNow("ended_at"),
    createdAt: tsNow("created_at"),
  },
  (t) => [index("meeting_transcript_session_created_idx").on(t.callSessionId, t.createdAt)],
);

export const aiAgentConfigs = pgTable("ai_agent_configs", {
  id: txtReq("id").primaryKey(),
  configJson: jsonb("config_json").$type<Record<string, unknown>>().notNull().default({}),
  glossary: jsonb("glossary").$type<GlossaryEntryDTO[]>().notNull().default([]),
  encryptedSecrets: text("encrypted_secrets"),
  oauthExpiresAt: ts("oauth_expires_at"),
  updatedById: uRef("updated_by_id", "set null"),
  updatedAt: tsNow("updated_at"),
});

export const meetingAiInsights = pgTable("meeting_ai_insights", {
  callSessionId: callReq().primaryKey(),
  summary: txtReq("summary").default(""),
  decisions: jsonb("decisions").$type<string[]>().notNull().default([]),
  actionItems: jsonb("action_items").$type<MeetingActionItemDTO[]>().notNull().default([]),
  openQuestions: jsonb("open_questions").$type<string[]>().notNull().default([]),
  updatedAt: tsNow("updated_at"),
});

export const aiAgentToolLogs = pgTable(
  "ai_agent_tool_logs",
  {
    id: pk(),
    callSessionId: uuid("call_session_id").references(() => callSessions.id, {
      onDelete: "set null",
    }),
    agentSessionId: uuid("agent_session_id").references(() => aiAgentSessions.id, {
      onDelete: "set null",
    }),
    agentId: uuid("agent_id").references(() => aiAgents.id, { onDelete: "set null" }),
    toolName: txtReq("tool_name"),
    provider: text("provider").$type<AgentToolProvider>().notNull(),
    status: text("status").$type<"ok" | "error">().notNull(),
    summary: txtReq("summary"),
    url: text("url"),
    inputJson: jsonb("input_json").$type<Record<string, unknown>>().notNull().default({}),
    outputJson: jsonb("output_json").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: tsNow("created_at"),
  },
  (t) => [index("ai_agent_tool_logs_session_idx").on(t.callSessionId, t.createdAt)],
);

export const aiAgentUsageLogs = pgTable(
  "ai_agent_usage_logs",
  {
    id: pk(),
    agentId: uuid("agent_id").references(() => aiAgents.id, { onDelete: "set null" }),
    callSessionId: uuid("call_session_id").references(() => callSessions.id, {
      onDelete: "set null",
    }),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    serviceType: text("service_type").$type<AiUsageServiceType>().notNull(),
    operation: text("operation").$type<AiUsageOperation>().notNull().default("other"),
    provider: txtReq("provider"),
    model: txtReq("model").default(""),
    status: text("status").$type<"ok" | "error">().notNull().default("ok"),
    inputTokens: intD("input_tokens", 0),
    outputTokens: intD("output_tokens", 0),
    cachedTokens: intD("cached_tokens", 0),
    totalTokens: intD("total_tokens", 0),
    audioDurationMs: intD("audio_duration_ms", 0),
    charactersCount: intD("characters_count", 0),
    latencyMs: intD("latency_ms", 0),
    costMicroUsd: b64("cost_micro_usd").notNull().default(0),
    costSource: text("cost_source").$type<AiUsageCostSource>().notNull().default("estimated"),
    errorMessage: text("error_message"),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    index("ai_agent_usage_created_idx").on(t.createdAt),
    index("ai_agent_usage_service_created_idx").on(t.serviceType, t.createdAt),
    index("ai_agent_usage_call_created_idx").on(t.callSessionId, t.createdAt),
  ],
);

export const breakoutSessions = pgTable(
  "breakout_sessions",
  {
    id: pk(),
    callSessionId: callReq(),
    status: breakoutSessionStatusEnum("status")
      .$type<BreakoutSessionStatus>()
      .notNull()
      .default("draft"),
    assignmentMode: breakoutAssignmentModeEnum("assignment_mode")
      .$type<BreakoutAssignmentMode>()
      .notNull()
      .default("automatic"),
    allowSelfSelect: bool("allow_self_select", false),
    allowReturnToMain: bool("allow_return_to_main", true),
    autoMoveParticipants: bool("auto_move_participants", true),
    durationMinutes: integer("duration_minutes"),
    countdownSeconds: intD("countdown_seconds", 30),
    openedAt: ts("opened_at"),
    autoCloseAt: ts("auto_close_at"),
    closingStartedAt: ts("closing_started_at"),
    closingEndsAt: ts("closing_ends_at"),
    closedAt: ts("closed_at"),
    lastBroadcast: jsonb("last_broadcast").$type<BreakoutBroadcastDTO | null>(),
    createdById: uRef("created_by_id", "set null"),
    createdAt: tsNow("created_at"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    index("breakout_sessions_call_status_idx").on(t.callSessionId, t.status),
    uniqueIndex("breakout_sessions_one_active_per_call_idx")
      .on(t.callSessionId)
      .where(sql`${t.status} IN ('draft', 'open', 'closing')`),
    index("breakout_sessions_auto_close_idx")
      .on(t.autoCloseAt)
      .where(sql`${t.status} = 'open' AND ${t.autoCloseAt} IS NOT NULL`),
    index("breakout_sessions_closing_ends_idx")
      .on(t.closingEndsAt)
      .where(sql`${t.status} = 'closing'`),
  ],
);

export const breakoutRooms = pgTable(
  "breakout_rooms",
  {
    id: pk(),
    breakoutSessionId: uuid("breakout_session_id")
      .notNull()
      .references(() => breakoutSessions.id, { onDelete: "cascade" }),
    callSessionId: callReq(),
    name: txtReq("name"),
    sortOrder: intD("sort_order", 0),
    livekitRoomName: txtReq("livekit_room_name"),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    uniqueIndex("breakout_rooms_lk_unique").on(t.livekitRoomName),
    index("breakout_rooms_session_order_idx").on(t.breakoutSessionId, t.sortOrder),
    index("breakout_rooms_call_idx").on(t.callSessionId),
  ],
);

export const breakoutAssignments = pgTable(
  "breakout_assignments",
  {
    id: pk(),
    breakoutSessionId: uuid("breakout_session_id")
      .notNull()
      .references(() => breakoutSessions.id, { onDelete: "cascade" }),
    breakoutRoomId: uuid("breakout_room_id").references(() => breakoutRooms.id, {
      onDelete: "set null",
    }),
    participantIdentity: txtReq("participant_identity"),
    userId: uRef("user_id", "set null"),
    displayName: txtReq("display_name"),
    isExternal: bool("is_external", false),
    currentRoomId: uuid("current_room_id").references(() => breakoutRooms.id, {
      onDelete: "set null",
    }),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [
    uniqueIndex("breakout_assignments_session_identity_unique").on(
      t.breakoutSessionId,
      t.participantIdentity,
    ),
    index("breakout_assignments_room_idx").on(t.breakoutRoomId),
    index("breakout_assignments_current_room_idx").on(t.currentRoomId),
  ],
);

export const breakoutHelpRequests = pgTable(
  "breakout_help_requests",
  {
    id: pk(),
    breakoutSessionId: uuid("breakout_session_id")
      .notNull()
      .references(() => breakoutSessions.id, { onDelete: "cascade" }),
    breakoutRoomId: uuid("breakout_room_id")
      .notNull()
      .references(() => breakoutRooms.id, { onDelete: "cascade" }),
    requesterIdentity: txtReq("requester_identity"),
    requesterName: txtReq("requester_name"),
    status: breakoutHelpStatusEnum("status").$type<BreakoutHelpStatus>().notNull().default("open"),
    resolvedById: uRef("resolved_by_id", "set null"),
    createdAt: tsNow("created_at"),
    resolvedAt: ts("resolved_at"),
  },
  (t) => [index("breakout_help_session_status_idx").on(t.breakoutSessionId, t.status)],
);

export const conversationRestrictions = pgTable(
  "conversation_restrictions",
  {
    conversationId: convReq(),
    userId: uReq("user_id"),
    restrictedRole: txtReq("restricted_role").default("member"),
    chatMutedUntil: ts("chat_muted_until"),
    updatedById: uuid("updated_by_id"),
    updatedAt: tsNow("updated_at"),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.userId] })],
);

export const userNotifications = pgTable(
  "user_notifications",
  {
    id: pk(),
    userId: uReq("user_id"),
    type: txtReq("type"),
    title: txtReq("title"),
    body: txtReq("body").default(""),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    readAt: ts("read_at"),
    createdAt: tsNow("created_at"),
  },
  (t) => [
    index("user_notifications_user_created_idx").on(t.userId, t.createdAt),
    index("user_notifications_unread_idx").on(t.userId).where(sql`${t.readAt} IS NULL`),
  ],
);
export * from "./schema-plushkin.js";
