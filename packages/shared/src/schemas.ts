import { z } from "zod";
import {
  AGENT_CAPABILITIES,
  AGENT_HEARTBEAT_DECISIONS,
  AGENT_MODES,
  AGENT_POOL_MODES,
  AGENT_SESSION_STATUSES,
  AGENT_SPEECH_PRIORITIES,
  AGENT_TOOL_PROVIDERS,
  AI_USAGE_COST_SOURCES,
  AI_USAGE_OPERATIONS,
  AI_USAGE_RANGES,
  AI_USAGE_SERVICE_TYPES,
  ATLASSIAN_AUTH_TYPES,
  ATLASSIAN_DEPLOYMENTS,
  ATTACHMENT_KINDS,
  AUDIO_VOLUME_MAX_PERCENT,
  AUDIO_VOLUME_MIN_PERCENT,
  AUTH_PROVIDERS,
  AVAILABILITY_BUSY_TYPES,
  AVAILABILITY_SOURCES,
  BREAKOUT_ASSIGNMENT_MODES,
  BREAKOUT_HELP_STATUSES,
  BREAKOUT_SESSION_STATUSES,
  CHAT_FOLDER_CONVERSATION_TYPES,
  CHAT_FOLDER_ICONS,
  CLIENT_MESSAGE_TYPES,
  CLIENT_RELEASE_CHANNELS,
  CLIENT_RELEASE_PLATFORMS,
  CLIENT_STT_MODES,
  CONVERSATION_TYPES,
  DEVICE_PLATFORMS,
  EXCHANGE_ACCOUNT_STATUSES,
  EXCHANGE_AUTH_TYPES,
  EXCHANGE_MAIL_IMPORTANCES,
  EXCHANGE_NOTIFY_MODES,
  LLM_PROVIDER_TYPES,
  LOBBY_STATUSES,
  MEDIA_LIBRARY_KINDS,
  MEETING_ACCESS_POLICIES,
  MEETING_ACTION_ITEM_STATUSES,
  MEETING_PARTICIPANT_ROLES,
  MEETING_RSVP_STATUSES,
  MEMBER_ROLES,
  MESSAGE_TYPES,
  OAUTH_API_PROTOCOLS,
  OAUTH_PROVIDER_PRESETS,
  PIN_SCOPES,
  PRESENCE_STATUSES,
  RECORDING_LAYOUTS,
  RECORDING_MODES,
  RECURRENCE_END_TYPES,
  RECURRENCE_FREQUENCIES,
  SERVER_STT_ENGINES,
  SPEAKER_PRIVILEGE_TIERS,
  SYSTEM_MAIL_FOLDERS,
  TRANSCRIPT_EXPORT_FORMATS,
  TRANSCRIPT_SOURCES,
  TTS_ENGINES,
  USER_NOTIFICATION_TYPES,
  USER_ROLES,
  WEB_SEARCH_PROVIDERS,
  WEBHOOK_DELIVERY_STATUSES,
  normalizeExchangeServerUrl,
} from "./constants.js";

export * from "./constants.js";
export * from "./types.js";

export const uuidSchema = z.string().uuid();

const trimStr = (min: number, max: number, msg?: string) =>
  z.string().trim().min(min, msg).max(max);
const optTrimStr = (max: number) => z.string().trim().max(max).optional();
const optSecretStr = () => z.string().max(1000).nullable().optional();

// --- Auth & Users ---

export const authProviderSchema = z.enum(AUTH_PROVIDERS);
export const userRoleSchema = z.enum(USER_ROLES);

export const registerSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  displayName: trimStr(2, 80),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
});

export const updateProfileSchema = z.object({
  displayName: trimStr(2, 80).optional(),
  fullName: z.string().trim().max(160).nullable().optional(),
  jobTitle: z.string().trim().max(120).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  bio: z.string().trim().max(500).nullable().optional(),
  statusText: z.string().trim().max(120).nullable().optional(),
  statusEmoji: z.string().trim().max(16).nullable().optional(),
});

export const updateUserTagsSchema = z.object({
  tags: z.array(trimStr(1, 32)).max(20),
});

export const adminResetPasswordSchema = z.object({
  newPassword: z.string().min(8).max(128),
});

// --- Meetings & Calls ---

export const meetingAccessPolicySchema = z.enum(MEETING_ACCESS_POLICIES);
export const meetingParticipantRoleSchema = z.enum(MEETING_PARTICIPANT_ROLES);
export const meetingRsvpStatusSchema = z.enum(MEETING_RSVP_STATUSES);
export const recurrenceFrequencySchema = z.enum(RECURRENCE_FREQUENCIES);
export const recurrenceEndTypeSchema = z.enum(RECURRENCE_END_TYPES);
export const recordingModeSchema = z.enum(RECORDING_MODES);
export const recordingLayoutSchema = z.enum(RECORDING_LAYOUTS);
export const exchangeNotifyModeSchema = z.enum(EXCHANGE_NOTIFY_MODES);
export const lobbyStatusSchema = z.enum(LOBBY_STATUSES);

export const meetingRecurrenceSchema = z.object({
  frequency: recurrenceFrequencySchema.default("none"),
  interval: z.number().int().min(1).max(52).default(1),
  byWeekday: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  endType: recurrenceEndTypeSchema.default("never"),
  until: z.string().datetime().nullable().optional(),
  count: z.number().int().min(1).max(365).nullable().optional(),
});

export const startRecordingSchema = z.object({
  mode: recordingModeSchema.optional(),
  layout: recordingLayoutSchema.optional(),
});

export const updateRecordingLayoutSchema = z.object({
  layout: recordingLayoutSchema,
});

// Undefaulted fields shared between createMeetingSchema and updateMeetingSchema
// so updateMeetingSchema.partial() leaves omitted fields undefined.
const meetingMutableFields = {
  title: trimStr(1, 120),
  description: z.string().trim().max(2000).nullable(),
  scheduledAt: z.string().datetime().nullable(),
  durationMinutes: z.number().int().min(5).max(1440),
  timezone: trimStr(1, 64),
  recurrence: meetingRecurrenceSchema.nullable(),
  participantIds: z.array(uuidSchema).max(200),
  moderatorUserIds: z.array(uuidSchema).max(50),
  externalAttendeeEmails: z.array(z.string().trim().email()).max(100),
  allowExternalGuests: z.boolean(),
  lobbyEnabled: z.boolean(),
  breakoutRoomsEnabled: z.boolean(),
  recordingMode: recordingModeSchema,
  recordingLayout: recordingLayoutSchema,
  recordingAccess: meetingAccessPolicySchema,
  recordingAccessUserIds: z.array(uuidSchema).max(200),
  transcriptAccess: meetingAccessPolicySchema,
  transcriptAccessUserIds: z.array(uuidSchema).max(200),
};

export const createMeetingSchema = z.object({
  title: meetingMutableFields.title,
  description: meetingMutableFields.description.optional(),
  scheduledAt: meetingMutableFields.scheduledAt.optional(),
  durationMinutes: meetingMutableFields.durationMinutes.default(60),
  timezone: meetingMutableFields.timezone.default("UTC"),
  recurrence: meetingMutableFields.recurrence.optional(),
  participantIds: meetingMutableFields.participantIds.default([]),
  moderatorUserIds: meetingMutableFields.moderatorUserIds.optional(),
  externalAttendeeEmails: meetingMutableFields.externalAttendeeEmails.default([]),
  allowExternalGuests: meetingMutableFields.allowExternalGuests.default(true),
  lobbyEnabled: meetingMutableFields.lobbyEnabled.default(false),
  breakoutRoomsEnabled: meetingMutableFields.breakoutRoomsEnabled.default(false),
  recordingMode: meetingMutableFields.recordingMode.default("audio_video"),
  recordingLayout: meetingMutableFields.recordingLayout.default("smart"),
  recordingAccess: meetingMutableFields.recordingAccess.default("participants"),
  recordingAccessUserIds: meetingMutableFields.recordingAccessUserIds.default([]),
  transcriptAccess: meetingMutableFields.transcriptAccess.default("participants"),
  transcriptAccessUserIds: meetingMutableFields.transcriptAccessUserIds.default([]),
  syncToExchange: z.boolean().optional(),
  ringParticipants: z.boolean().optional(),
});

export const updateMeetingSchema = z.object(meetingMutableFields).partial().extend({
  notifyAttendees: exchangeNotifyModeSchema.optional(),
  ringAdded: z.boolean().optional(),
});

export const joinGuestSchema = z.object({
  displayName: trimStr(1, 80),
});

export const updateMeetingOccurrenceSchema = z.object({
  originalStartAt: z.string().datetime(),
  occurrenceIndex: z.number().int().min(0).max(5000),
  newStartAt: z.string().datetime().optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  title: trimStr(1, 120).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  notifyAttendees: exchangeNotifyModeSchema.default("auto"),
});

export const cancelMeetingOccurrenceSchema = z.object({
  originalStartAt: z.string().datetime(),
  occurrenceIndex: z.number().int().min(0).max(5000),
  notifyAttendees: exchangeNotifyModeSchema.default("auto"),
});

export const updateMeetingRsvpSchema = z.object({
  status: meetingRsvpStatusSchema,
});

export const moderateMeetingSchema = z.object({
  action: z.enum([
    "mute_participant",
    "mute_video",
    "mute_all",
    "kick_participant",
    "set_participant_mic_volume",
    "set_all_mic_volume",
  ]),
  identity: z.string().min(1).optional(),
  volumePercent: z
    .number()
    .int()
    .min(AUDIO_VOLUME_MIN_PERCENT)
    .max(AUDIO_VOLUME_MAX_PERCENT)
    .optional(),
});

export const updateMeetingParticipantRoleSchema = z.object({
  role: z.enum(["moderator", "participant"]),
});

// --- Breakout Rooms ---

export const breakoutSessionStatusSchema = z.enum(BREAKOUT_SESSION_STATUSES);
export const breakoutAssignmentModeSchema = z.enum(BREAKOUT_ASSIGNMENT_MODES);
export const breakoutHelpStatusSchema = z.enum(BREAKOUT_HELP_STATUSES);

const breakoutOptionsFields = {
  assignmentMode: breakoutAssignmentModeSchema,
  allowSelfSelect: z.boolean(),
  allowReturnToMain: z.boolean(),
  autoMoveParticipants: z.boolean(),
  durationMinutes: z.number().int().min(1).max(240).nullable(),
  countdownSeconds: z.number().int().min(0).max(300),
};

export const updateBreakoutOptionsSchema = z.object(breakoutOptionsFields).partial();

export const createBreakoutSessionSchema = z.object({
  roomCount: z.number().int().min(1).max(20).default(2),
  roomNames: z.array(trimStr(1, 60)).max(20).optional(),
  assignmentMode: breakoutOptionsFields.assignmentMode.default("automatic"),
  allowSelfSelect: breakoutOptionsFields.allowSelfSelect.optional(),
  allowReturnToMain: breakoutOptionsFields.allowReturnToMain.default(true),
  autoMoveParticipants: breakoutOptionsFields.autoMoveParticipants.default(true),
  durationMinutes: breakoutOptionsFields.durationMinutes.optional(),
  countdownSeconds: breakoutOptionsFields.countdownSeconds.default(30),
  includeManagersInAutoAssign: z.boolean().default(false),
  openImmediately: z.boolean().default(false),
});

export const renameBreakoutRoomSchema = z.object({ name: trimStr(1, 60) });
export const addBreakoutRoomSchema = renameBreakoutRoomSchema.partial();

export const assignBreakoutParticipantsSchema = z.object({
  assignments: z
    .array(
      z.object({
        identity: trimStr(1, 128),
        roomId: uuidSchema.nullable(),
      }),
    )
    .min(1)
    .max(300),
});

export const autoAssignBreakoutSchema = z.object({
  onlyUnassigned: z.boolean().default(false),
  includeManagers: z.boolean().default(false),
});

export const closeBreakoutSessionSchema = z.object({
  immediate: z.boolean().default(false),
});

export const joinBreakoutRoomSchema = z.object({
  roomId: uuidSchema.nullable(),
});

export const broadcastBreakoutSchema = z.object({
  message: trimStr(1, 500),
});

export const requestBreakoutHelpSchema = z.object({
  roomId: uuidSchema.optional(),
});

// --- Persistent Chat ---

export const attachmentKindSchema = z.enum(ATTACHMENT_KINDS);
export const pinScopeSchema = z.enum(PIN_SCOPES);
export const messageTypeSchema = z.enum(MESSAGE_TYPES);
export const clientMessageTypeSchema = z.enum(CLIENT_MESSAGE_TYPES);
export const presenceStatusSchema = z.enum(PRESENCE_STATUSES);

export const toggleReactionSchema = z.object({
  emoji: trimStr(1, 32),
});

export const pinMessageSchema = z.object({
  pinned: z.boolean().optional(),
  scope: pinScopeSchema.default("all"),
});

export const sendMessageSchema = z.object({
  content: trimStr(1, 8000),
  type: clientMessageTypeSchema.default("text"),
  replyToId: uuidSchema.optional(),
  threadRootId: uuidSchema.optional(),
});

export const createScheduledMessageSchema = z.object({
  content: trimStr(1, 8000),
  type: clientMessageTypeSchema.default("text"),
  replyToId: uuidSchema.optional(),
  scheduledFor: z.string().datetime(),
});

export const updateScheduledMessageSchema = z
  .object({
    content: trimStr(1, 8000).optional(),
    scheduledFor: z.string().datetime().optional(),
  })
  .refine((d) => d.content !== undefined || d.scheduledFor !== undefined, {
    message: "At least one of content or scheduledFor must be provided",
  });

export const editMessageSchema = z.object({
  content: trimStr(1, 8000),
});

export const cleanMessagesSchema = z
  .object({
    mode: z.enum(["selected", "by_user", "last_n", "all"]),
    messageIds: z.array(uuidSchema).min(1).max(200).optional(),
    targetUserId: uuidSchema.optional(),
    count: z.number().int().min(1).max(200).optional(),
    threadRootId: uuidSchema.nullable().optional(),
  })
  .refine(
    (d) =>
      (d.mode === "selected" && Boolean(d.messageIds?.length)) ||
      (d.mode === "by_user" && Boolean(d.targetUserId)) ||
      (d.mode === "last_n" && Boolean(d.count)) ||
      d.mode === "all",
    { message: "Invalid clean messages parameters for the chosen mode" },
  );

export const forwardMessagesSchema = z.object({
  messageIds: z.array(uuidSchema).min(1).max(20),
  targetConversationIds: z.array(uuidSchema).min(1).max(10),
});

export const createPollSchema = z.object({
  question: trimStr(1, 300),
  options: z.array(trimStr(1, 140)).min(2).max(10),
  allowMultiple: z.boolean().default(false),
  isAnonymous: z.boolean().default(false),
});

export const votePollSchema = z.object({
  optionIds: z.array(uuidSchema).max(10),
  mode: z.enum(["toggle", "replace"]).optional(),
});

// --- AI Agent Connector v1 & Conversations ---

export const agentCapabilitySchema = z.enum(AGENT_CAPABILITIES);
export const speakerPrivilegeTierSchema = z.enum(SPEAKER_PRIVILEGE_TIERS);
export const agentModeSchema = z.enum(AGENT_MODES);
export const agentSessionStatusSchema = z.enum(AGENT_SESSION_STATUSES);

export const registerAgentSchema = z.object({
  slug: z.string().trim().min(2).max(64).regex(/^[a-z0-9-]+$/),
  displayName: trimStr(2, 80),
  avatarUrl: z.string().url().optional(),
  webhookUrl: z.string().url(),
  webhookSecret: z.string().min(16).max(256),
  capabilities: z.array(agentCapabilitySchema).min(1),
  defaultMode: agentModeSchema.default("passive_notetaker"),
});

export const inviteAgentSchema = z.object({
  mode: agentModeSchema.optional(),
});

export const agentStatusUpdateSchema = z.object({
  status: agentSessionStatusSchema,
  detail: z.string().max(300).optional(),
});

export const conversationTypeSchema = z.enum(CONVERSATION_TYPES);
export const memberRoleSchema = z.enum(MEMBER_ROLES);
export const mediaLibraryKindSchema = z.enum(MEDIA_LIBRARY_KINDS);

export const createDmSchema = z.object({
  targetUserId: uuidSchema,
});

export const createExternalInviteSchema = z.object({
  label: optTrimStr(80),
});

export const acceptExternalInviteSchema = z.object({
  displayName: trimStr(2, 80),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
});

export const createGroupSchema = z.object({
  title: trimStr(1, 100),
  description: optTrimStr(300),
  tags: z.array(trimStr(1, 32)).max(20).optional(),
  memberIds: z.array(uuidSchema).default([]),
  isExternalAllowed: z.boolean().default(false),
});

export const createChannelSchema = z.object({
  title: trimStr(1, 100),
  description: optTrimStr(300),
  tags: z.array(trimStr(1, 32)).max(20).optional(),
  isBroadcast: z.boolean().default(true),
  isPublic: z.boolean().default(true),
  commentsEnabled: z.boolean().default(false),
  memberIds: z.array(uuidSchema).default([]),
});

export const addMembersSchema = z.object({
  userIds: z.array(uuidSchema).min(1),
});

export const updateMemberRoleSchema = z.object({
  role: memberRoleSchema,
});

export const muteConversationMemberSchema = z
  .object({
    durationMinutes: z.number().int().min(1).max(525600).optional(),
    forever: z.boolean().optional(),
    unmute: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.unmute === true ||
      d.forever === true ||
      (typeof d.durationMinutes === "number" && d.durationMinutes >= 1),
    { message: "Specify durationMinutes, forever: true, or unmute: true" },
  );

export const updateConversationSchema = z
  .object({
    title: trimStr(1, 100).optional(),
    description: z.string().trim().max(300).nullable().optional(),
    tags: z.array(trimStr(1, 32)).max(20).optional(),
    isBroadcast: z.boolean().optional(),
    isPublic: z.boolean().optional(),
    commentsEnabled: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.title !== undefined ||
      d.description !== undefined ||
      d.tags !== undefined ||
      d.isBroadcast !== undefined ||
      d.isPublic !== undefined ||
      d.commentsEnabled !== undefined,
    { message: "At least one field must be provided" },
  );

export const updateConversationPreferencesSchema = z
  .object({
    mutedUntil: z.string().datetime().nullable().optional(),
    isArchived: z.boolean().optional(),
    markedUnread: z.boolean().optional(),
  })
  .refine(
    (d) => d.mutedUntil !== undefined || d.isArchived !== undefined || d.markedUnread !== undefined,
    { message: "At least one preference field must be provided" },
  );

export const startDirectCallSchema = z.object({
  withVideo: z.boolean().default(true),
});

export const inviteToCallSchema = z.object({
  userIds: z.array(uuidSchema).min(1).max(20),
  withVideo: z.boolean().default(true),
});

// --- Chat Folders ---

export const chatFolderConversationTypeSchema = z.enum(CHAT_FOLDER_CONVERSATION_TYPES);
export const chatFolderIconSchema = z.enum(CHAT_FOLDER_ICONS);

const chatFolderMutableFields = {
  name: trimStr(1, 40),
  icon: chatFolderIconSchema,
  includeTypes: z.array(chatFolderConversationTypeSchema).max(3),
  conversationIds: z.array(uuidSchema).max(500),
};

export const createChatFolderSchema = z.object({
  name: chatFolderMutableFields.name,
  icon: chatFolderMutableFields.icon.default("folder"),
  includeTypes: chatFolderMutableFields.includeTypes.default([]),
  conversationIds: chatFolderMutableFields.conversationIds.default([]),
});

export const updateChatFolderSchema = z
  .object({
    ...chatFolderMutableFields,
    position: z.number().int().min(0).max(1000),
  })
  .partial();

export const setConversationFoldersSchema = z.object({
  folderIds: z.array(uuidSchema).max(50),
});

export const pinConversationSchema = z.object({
  pinned: z.boolean(),
});

export const reorderPinnedConversationsSchema = z.object({
  conversationIds: z.array(uuidSchema).max(100),
});

// --- Exchange (EWS) & Mail ---

export const exchangeAuthTypeSchema = z.enum(EXCHANGE_AUTH_TYPES);
export const exchangeAccountStatusSchema = z.enum(EXCHANGE_ACCOUNT_STATUSES);
export const exchangeSystemMailFolderSchema = z.enum(SYSTEM_MAIL_FOLDERS);
export const exchangeMailFolderSchema = trimStr(1, 160);
export const exchangeMailImportanceSchema = z.enum(EXCHANGE_MAIL_IMPORTANCES);

export const exchangeMailSettingsSchema = z.object({
  groupByConversation: z.boolean().default(true),
  defaultReplyAction: z.enum(["reply", "reply_all"]).default("reply"),
  includeQuoteOnReply: z.boolean().default(true),
  collapseQuotedText: z.boolean().default(true),
  defaultComposeFormat: z.enum(["html", "text"]).default("html"),
  autoLoadExternalImages: z.boolean().default(false),
  readerTheme: z.enum(["light", "dark"]).default("light"),
  markReadOnOpen: z.boolean().default(true),
  signatureEnabled: z.boolean().default(false),
  signatureText: z.string().max(2000).default(""),
});

export const createExchangeMailFolderSchema = z.object({
  name: trimStr(1, 80, "Введите название папки"),
});
export const updateExchangeMailFolderSchema = createExchangeMailFolderSchema;

export const moveExchangeMailSchema = z.object({
  targetFolder: exchangeMailFolderSchema,
});

export const connectExchangeSchema = z.object({
  ewsUrl: trimStr(3, 300, "Укажите адрес сервера Exchange (например, mail.company.local)").transform(
    (val, ctx) => {
      try {
        const normalized = normalizeExchangeServerUrl(val);
        const parsed = new URL(normalized);
        if (
          (!parsed.hostname || !parsed.hostname.includes(".")) &&
          parsed.hostname !== "localhost" &&
          !/^\d+\.\d+\.\d+\.\d+$/.test(parsed.hostname)
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Укажите корректное доменное имя сервера (например, mail.company.local)",
          });
          return z.NEVER;
        }
        return normalized;
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Некорректный адрес сервера Exchange",
        });
        return z.NEVER;
      }
    },
  ),
  email: z.string().trim().email(),
  username: trimStr(1, 200),
  password: z.string().min(1).max(256).optional(),
  authType: exchangeAuthTypeSchema.default("auto"),
  allowSelfSignedTls: z.boolean().default(true),
  syncCalendarEnabled: z.boolean().default(true),
  pushMeetingsEnabled: z.boolean().default(true),
  syncMailEnabled: z.boolean().default(true),
});

export const sendExchangeMailSchema = z.object({
  to: z.array(z.string().trim().email()).min(1).max(50),
  cc: z.array(z.string().trim().email()).max(50).default([]),
  bcc: z.array(z.string().trim().email()).max(50).default([]),
  subject: trimStr(1, 300),
  body: z.string().min(1).max(250_000),
  isHtml: z.boolean().default(false),
  importance: exchangeMailImportanceSchema.default("normal"),
  replyToMessageId: uuidSchema.optional(),
  replyMode: z.enum(["new", "reply", "reply_all", "forward"]).default("new"),
  saveAsDraft: z.boolean().optional(),
});

export const markExchangeMailReadSchema = z.object({
  isRead: z.boolean(),
});

// --- Scheduling Assistant & AI Meeting Draft ---

export const availabilityBusyTypeSchema = z.enum(AVAILABILITY_BUSY_TYPES);
export const availabilitySourceSchema = z.enum(AVAILABILITY_SOURCES);

const baseAvailabilityFields = {
  userIds: z.array(uuidSchema).max(50).default([]),
  emails: z.array(z.string().trim().email()).max(30).default([]),
  includeOrganizer: z.boolean().default(true),
  slotStepMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).default(30),
  proposedStartAt: z.string().datetime().nullable().optional(),
  excludeMeetingId: uuidSchema.nullable().optional(),
  excludeOccurrenceStartAt: z.string().datetime().nullable().optional(),
  forceRefresh: z.boolean().default(false),
};

export const calendarAvailabilityQuerySchema = z.object({
  ...baseAvailabilityFields,
  from: z.string().datetime(),
  to: z.string().datetime(),
  durationMinutes: z.number().int().min(5).max(1440).default(60),
  timezone: trimStr(1, 64).default("UTC"),
});

export const aiMeetingDraftStateSchema = z.object({
  title: optTrimStr(120),
  description: optTrimStr(2000),
  dateStr: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  timeStr: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  participantIds: z.array(uuidSchema).max(200).optional(),
  moderatorUserIds: z.array(uuidSchema).max(50).optional(),
  externalAttendeeEmails: z.array(z.string().trim().email()).max(100).optional(),
  matchedTags: z.array(z.string().trim().max(64)).max(50).optional(),
  recurrence: meetingRecurrenceSchema.nullable().optional(),
  allowExternalGuests: z.boolean().optional(),
});

export const aiMeetingDraftHistoryItemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  text: trimStr(1, 1000),
});

export const aiMeetingDraftRequestSchema = z.object({
  prompt: trimStr(2, 2000),
  timezone: trimStr(1, 64).default("UTC"),
  referenceNowIso: z.string().datetime().optional(),
  preferFreeSlot: z.boolean().default(true),
  currentDraft: aiMeetingDraftStateSchema.nullable().optional(),
  history: z.array(aiMeetingDraftHistoryItemSchema).max(20).optional(),
});

// --- Web Push ---

const pushPreferencesFields = {
  deviceLabel: trimStr(1, 120),
  notifyMessages: z.boolean(),
  notifyCalls: z.boolean(),
  notifyMail: z.boolean(),
  privacyHideContent: z.boolean(),
};

export const updatePushPreferencesSchema = z.object(pushPreferencesFields).partial();

export const upsertPushSubscriptionSchema = updatePushPreferencesSchema.extend({
  endpoint: z.string().url().max(2048),
  keys: z.object({
    p256dh: z.string().min(16).max(512),
    auth: z.string().min(8).max(256),
  }),
});

export const deletePushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(2048).optional(),
  id: uuidSchema.optional(),
});

// --- Admin, Device Tokens & Releases ---

export const webhookDeliveryStatusSchema = z.enum(WEBHOOK_DELIVERY_STATUSES);
export const devicePlatformSchema = z.enum(DEVICE_PLATFORMS);
export const clientReleasePlatformSchema = z.enum(CLIENT_RELEASE_PLATFORMS);
export const clientReleaseChannelSchema = z.enum(CLIENT_RELEASE_CHANNELS);

export const adminUpdateUserSchema = z.object({
  role: z.enum(["admin", "employee", "guest"]).optional(),
  isBlocked: z.boolean().optional(),
  blockedReason: z.string().trim().max(240).nullable().optional(),
  storageQuotaMb: z.number().int().min(1).max(1_000_000).nullable().optional(),
  tags: z.array(trimStr(1, 32)).max(20).optional(),
});

export const updateSystemSettingsSchema = z.object({
  maxAttachmentMb: z.number().int().min(1).max(500).optional(),
  defaultUserStorageQuotaMb: z.number().int().min(10).max(1_000_000).optional(),
  globalStorageQuotaGb: z.number().int().min(1).max(100_000).optional(),
  allowAudioVideoRecording: z.boolean().optional(),
  maxRecordingDurationMinutes: z.number().int().min(5).max(1440).optional(),
});

export const adminUpdateAgentSchema = z.object({
  displayName: trimStr(2, 80).optional(),
  webhookUrl: z.string().url().optional(),
  webhookSecret: z.string().min(16).max(256).optional(),
  capabilities: z.array(agentCapabilitySchema).min(1).optional(),
  defaultMode: agentModeSchema.optional(),
  enabled: z.boolean().optional(),
});

export const registerDeviceTokenSchema = z.object({
  platform: devicePlatformSchema,
  token: trimStr(8, 512),
  deviceLabel: optTrimStr(120),
  appVersion: optTrimStr(40),
});

export const deleteDeviceTokenSchema = z.object({
  token: optTrimStr(512),
  id: uuidSchema.optional(),
});

export const semverStringSchema = z
  .string()
  .trim()
  .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "Expected SemVer format (e.g. 0.2.0)");

export const updateClientReleaseSchema = z.object({
  isActive: z.boolean().optional(),
  mandatory: z.boolean().optional(),
  minSupportedVersion: semverStringSchema.nullable().optional(),
  releaseNotes: z.string().max(10000).optional(),
});

// --- AI Agent Transcripts, Insights, Config & Connector ---

export const transcriptSourceSchema = z.enum(TRANSCRIPT_SOURCES);
export const ttsEngineSchema = z.enum(TTS_ENGINES);
export const agentSpeechPrioritySchema = z.enum(AGENT_SPEECH_PRIORITIES);
export const agentToolProviderSchema = z.enum(AGENT_TOOL_PROVIDERS);
export const agentHeartbeatDecisionSchema = z.enum(AGENT_HEARTBEAT_DECISIONS);
export const meetingActionItemStatusSchema = z.enum(MEETING_ACTION_ITEM_STATUSES);
export const transcriptExportFormatSchema = z.enum(TRANSCRIPT_EXPORT_FORMATS);

export const submitTranscriptAudioChunkSchema = z.object({
  audioBase64: z.string().min(64).max(3_200_000),
  mimeType: trimStr(3, 64).default("audio/wav"),
  language: trimStr(2, 16).default("ru"),
  startedAt: z.string().datetime().optional(),
  endedAt: z.string().datetime().optional(),
  source: z.enum(["server_stt", "client_mobile"]).default("server_stt"),
  forceDirect: z.boolean().optional(),
});

export const submitTranscriptUtteranceSchema = z.object({
  text: trimStr(1, 4000),
  isFinal: z.boolean().default(true),
  source: transcriptSourceSchema.default("client_webspeech"),
  language: trimStr(2, 16).default("ru"),
  confidence: z.number().min(0).max(1).nullable().optional(),
  startedAt: z.string().datetime().optional(),
  endedAt: z.string().datetime().optional(),
  clientSegmentId: optTrimStr(128),
  forceDirect: z.boolean().optional(),
});

export const roomFloorUpdateSchema = z.object({
  speakingIdentities: z.array(trimStr(1, 128)).max(100),
  bargeIn: z.boolean().default(false),
});

export const switchAgentModeSchema = z.object({
  mode: agentModeSchema,
});

export const connectorSpeechSchema = z.object({
  speechId: trimStr(1, 128).optional(),
  text: trimStr(1, 4000),
  chatText: trimStr(1, 8000).optional(),
  alsoPostToChat: z.boolean().default(true),
  priority: agentSpeechPrioritySchema.default("direct"),
  ttsEngine: ttsEngineSchema.default("client_browser"),
  deliveredViaLivekit: z.boolean().optional(),
  audioBase64: z.string().max(4_000_000).nullable().optional(),
  audioMimeType: z.string().trim().max(64).nullable().optional(),
  replyToSpeaker: z.string().trim().max(120).nullable().optional(),
});

export const agentToolExecutionSchema = z.object({
  toolName: trimStr(1, 80),
  provider: agentToolProviderSchema,
  status: z.enum(["ok", "error"]),
  summary: trimStr(1, 1000),
  url: z.string().url().nullable().optional(),
  input: z.record(z.unknown()).optional(),
  output: z.record(z.unknown()).optional(),
});

export const connectorHeartbeatSchema = z.object({
  tickNumber: z.number().int().min(1),
  summary: z.string().max(4000),
  decision: agentHeartbeatDecisionSchema,
  confidence: z.number().min(0).max(1),
  reason: z.string().max(500).default(""),
  activeSpeakers: z.array(z.string().max(120)).max(50).default([]),
  utteranceCount: z.number().int().min(0).default(0),
  toolCallsCount: z.number().int().min(0).default(0),
});

export const agentToolProgressSchema = z.object({
  callSessionId: uuidSchema.optional(),
  toolName: trimStr(1, 80),
  provider: trimStr(1, 40),
  label: trimStr(1, 240),
  status: z.enum(["running", "done", "error"]),
});

export const meetingActionItemSchema = z.object({
  id: trimStr(1, 128),
  text: trimStr(1, 1000),
  assigneeName: z.string().trim().max(160).nullable().optional(),
  dueDate: z.string().trim().max(64).nullable().optional(),
  status: meetingActionItemStatusSchema.default("open"),
  jiraKey: z.string().trim().max(64).nullable().optional(),
  jiraUrl: z.string().trim().max(500).nullable().optional(),
});

export const upsertMeetingInsightsActionItemSchema = meetingActionItemSchema.extend({
  id: trimStr(1, 128).optional(),
});

export const upsertMeetingInsightsSchema = z.object({
  summary: z.string().max(16000).default(""),
  decisions: z.array(z.string().trim().max(1000)).max(100).default([]),
  actionItems: z.array(upsertMeetingInsightsActionItemSchema).max(100).default([]),
  openQuestions: z.array(z.string().trim().max(1000)).max(100).default([]),
});
export type UpsertMeetingInsightsInput = z.infer<typeof upsertMeetingInsightsSchema>;

export const updateMeetingActionItemSchema = z.object({
  status: meetingActionItemStatusSchema,
});

export const createJiraFromActionItemSchema = z.object({
  projectKey: optTrimStr(40),
  issueType: optTrimStr(60),
  summary: optTrimStr(240),
  description: optTrimStr(4000),
});

export const llmProviderTypeSchema = z.enum(LLM_PROVIDER_TYPES);
export const oauthApiProtocolSchema = z.enum(OAUTH_API_PROTOCOLS);
export const oauthProviderPresetSchema = z.enum(OAUTH_PROVIDER_PRESETS);
export const clientSttModeSchema = z.enum(CLIENT_STT_MODES);
export const serverSttEngineSchema = z.enum(SERVER_STT_ENGINES);
export const atlassianDeploymentSchema = z.enum(ATLASSIAN_DEPLOYMENTS);
export const atlassianAuthTypeSchema = z.enum(ATLASSIAN_AUTH_TYPES);
export const webSearchProviderSchema = z.enum(WEB_SEARCH_PROVIDERS);
export const agentPoolModeSchema = z.enum(AGENT_POOL_MODES);

export const scaleAgentPoolSchema = z.object({
  action: z.enum(["set_desired", "scale_up", "scale_down", "drain_worker"]),
  desiredWorkers: z.number().int().min(1).max(32).optional(),
  workerId: trimStr(1, 64).optional(),
});

export const glossaryEntrySchema = z.object({
  term: trimStr(1, 100),
  aliases: z.array(trimStr(1, 100)).max(30).default([]),
  spokenForm: optTrimStr(160),
  description: optTrimStr(400),
});

export const updateAiAgentConfigSchema = z.object({
  agentName: trimStr(2, 60).optional(),
  wakeWords: z.array(trimStr(2, 40)).min(1).max(20).optional(),
  heartbeatIntervalSec: z.number().int().min(10).max(120).optional(),
  proactiveConfidenceThreshold: z.number().min(0.3).max(1).optional(),
  silenceWaitMs: z.number().int().min(400).max(10000).optional(),
  maxSilenceWaitMs: z.number().int().min(2000).max(30000).optional(),
  postProcessOnlyIfRecorded: z.boolean().optional(),
  systemPromptExtra: z.string().max(4000).optional(),
  glossary: z.array(glossaryEntrySchema).max(100).optional(),

  llmProvider: llmProviderTypeSchema.optional(),
  llmBaseUrl: optTrimStr(500),
  llmModel: optTrimStr(200),
  llmFastModel: optTrimStr(200),
  llmFallbackModels: z.array(trimStr(1, 200)).max(10).optional(),
  llmApiKey: optSecretStr(),
  llmTemperature: z.number().min(0).max(2).optional(),
  llmCustomHeaders: z.record(z.string().max(500)).optional(),

  openRouterSiteUrl: optTrimStr(300),
  openRouterAppName: optTrimStr(120),

  modelProxyUrl: optTrimStr(500),
  modelProxyProfile: optTrimStr(120),
  modelProxyProviderHeader: optTrimStr(120),
  modelProxyApiKey: optSecretStr(),

  oauthPreset: oauthProviderPresetSchema.optional(),
  oauthApiProtocol: oauthApiProtocolSchema.optional(),
  oauthAuthorizeUrl: optTrimStr(500),
  oauthTokenUrl: optTrimStr(500),
  oauthApiBaseUrl: optTrimStr(500),
  oauthClientId: optTrimStr(300),
  oauthClientSecret: optSecretStr(),
  oauthScopes: optTrimStr(500),
  oauthAccountLabel: optTrimStr(120),

  clientSttDefault: clientSttModeSchema.optional(),
  clientWhisperModel: optTrimStr(200),
  serverSttEngine: serverSttEngineSchema.optional(),
  serverSttUrl: optTrimStr(500),
  serverSttApiKey: optSecretStr(),
  serverSttModel: optTrimStr(120),
  whisperCppBinPath: optTrimStr(300),
  whisperCppModelPath: optTrimStr(500),

  ttsEngine: ttsEngineSchema.optional(),
  piperBinPath: optTrimStr(300),
  piperModelPath: optTrimStr(500),
  ttsApiUrl: optTrimStr(500),
  ttsApiKey: optSecretStr(),
  ttsModel: optTrimStr(120),
  ttsVoice: optTrimStr(120),
  ttsSpeed: z.number().min(0.5).max(2.0).optional(),

  jiraEnabled: z.boolean().optional(),
  jiraDeployment: atlassianDeploymentSchema.optional(),
  jiraBaseUrl: optTrimStr(500),
  jiraAuthType: atlassianAuthTypeSchema.optional(),
  jiraEmailOrUsername: optTrimStr(200),
  jiraToken: optSecretStr(),
  jiraDefaultProjectKey: optTrimStr(40),
  jiraDefaultIssueType: optTrimStr(60),
  jiraAllowSelfSignedTls: z.boolean().optional(),

  confluenceEnabled: z.boolean().optional(),
  confluenceDeployment: atlassianDeploymentSchema.optional(),
  confluenceBaseUrl: optTrimStr(500),
  confluenceAuthType: atlassianAuthTypeSchema.optional(),
  confluenceEmailOrUsername: optTrimStr(200),
  confluenceToken: optSecretStr(),
  confluenceDefaultSpaceKey: optTrimStr(40),
  confluenceAllowSelfSignedTls: z.boolean().optional(),

  webSearchEnabled: z.boolean().optional(),
  webFetchEnabled: z.boolean().optional(),
  webSearchProvider: webSearchProviderSchema.optional(),
  webSearchBaseUrl: optTrimStr(500),
  webSearchApiKey: optSecretStr(),
  webSearchMaxResults: z.number().int().min(1).max(10).optional(),

  poolMode: agentPoolModeSchema.optional(),
  poolMinWorkers: z.number().int().min(1).max(16).optional(),
  poolMaxWorkers: z.number().int().min(1).max(32).optional(),
  poolDesiredWorkers: z.number().int().min(1).max(32).optional(),
  poolMaxSessionsPerWorker: z.number().int().min(1).max(20).optional(),
  poolScaleUpUtilizationPct: z.number().int().min(30).max(100).optional(),
  poolScaleDownIdleSec: z.number().int().min(15).max(3600).optional(),
  poolMaxConcurrentPostProcess: z.number().int().min(1).max(8).optional(),
});

export const oauthExchangeSchema = z.object({
  code: trimStr(1, 2000).optional(),
  state: trimStr(1, 256).optional(),
  directAccessToken: trimStr(4, 4000).optional(),
  directRefreshToken: optTrimStr(4000),
  expiresInSec: z.number().int().min(60).max(31536000).optional(),
  accountLabel: optTrimStr(120),
});

export const connectorCreateMeetingSchema = z.object({
  title: trimStr(1, 120),
  description: optTrimStr(2000),
  scheduledAt: z.string().datetime(),
  durationMinutes: z.number().int().min(5).max(480).default(30),
  participantIds: z.array(uuidSchema).max(100).default([]),
});

const connectorRequesterMetaFields = {
  requesterUserId: uuidSchema.nullable().optional(),
  requesterIdentity: z.string().trim().max(160).nullable().optional(),
  requesterName: z.string().trim().max(160).nullable().optional(),
  requesterTier: speakerPrivilegeTierSchema.optional(),
  reason: optTrimStr(500),
};

export const connectorRoomRecordingSchema = z.object({
  ...connectorRequesterMetaFields,
  action: z.enum(["start", "stop"]),
  mode: recordingModeSchema.optional(),
  layout: recordingLayoutSchema.optional(),
});
export type ConnectorRoomRecordingInput = z.infer<typeof connectorRoomRecordingSchema>;

export const connectorRoomModerateSchema = z.object({
  ...connectorRequesterMetaFields,
  action: z.enum([
    "mute_audio",
    "mute_video",
    "mute_all",
    "kick",
    "restrict_publish",
    "allow_publish",
  ]),
  targetIdentity: optTrimStr(160),
  targetName: optTrimStr(160),
});
export type ConnectorRoomModerateInput = z.infer<typeof connectorRoomModerateSchema>;

export const connectorRoomLobbySchema = z.object({
  ...connectorRequesterMetaFields,
  action: z.enum(["list", "admit", "reject", "admit_all"]),
  requestId: uuidSchema.optional(),
  guestName: optTrimStr(160),
});
export type ConnectorRoomLobbyInput = z.infer<typeof connectorRoomLobbySchema>;

export const connectorRoomSettingsSchema = z.object({
  ...connectorRequesterMetaFields,
  title: trimStr(1, 120).optional(),
  lobbyEnabled: z.boolean().optional(),
  allowExternalGuests: z.boolean().optional(),
});
export type ConnectorRoomSettingsInput = z.infer<typeof connectorRoomSettingsSchema>;

export const connectorRoomInviteSchema = z.object({
  ...connectorRequesterMetaFields,
  userId: uuidSchema.optional(),
  query: optTrimStr(160),
  withVideo: z.boolean().default(true),
});
export type ConnectorRoomInviteInput = z.infer<typeof connectorRoomInviteSchema>;

export const connectorRoomEndSchema = z.object({
  ...connectorRequesterMetaFields,
});
export type ConnectorRoomEndInput = z.infer<typeof connectorRoomEndSchema>;

export const connectorChatMentionReplySchema = z.object({
  conversationId: uuidSchema,
  content: trimStr(1, 8000),
  replyToId: uuidSchema.nullable().optional(),
  type: z.enum(["text", "ai_summary"]).default("text"),
  senderName: trimStr(1, 80).optional(),
});

export const connectorCalendarAvailabilitySchema = z.object({
  ...connectorRequesterMetaFields,
  ...baseAvailabilityFields,
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  queries: z.array(trimStr(1, 160)).max(20).optional(),
  durationMinutes: z.number().int().min(5).max(1440).default(30),
  timezone: trimStr(1, 64).optional(),
});

export const connectorCalendarScheduleQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  timezone: trimStr(1, 64).optional(),
  includeCancelled: z.coerce.boolean().default(false),
});

// --- AI Usage & Notifications ---

export const aiUsageServiceTypeSchema = z.enum(AI_USAGE_SERVICE_TYPES);
export const aiUsageOperationSchema = z.enum(AI_USAGE_OPERATIONS);
export const aiUsageCostSourceSchema = z.enum(AI_USAGE_COST_SOURCES);
export const aiUsageRangeSchema = z.enum(AI_USAGE_RANGES);

export const connectorReportAiUsageSchema = z.object({
  serviceType: aiUsageServiceTypeSchema,
  operation: aiUsageOperationSchema.default("other"),
  provider: trimStr(1, 80),
  model: z.string().trim().max(160).default(""),
  status: z.enum(["ok", "error"]).default("ok"),
  callSessionId: uuidSchema.nullable().optional(),
  conversationId: uuidSchema.nullable().optional(),
  inputTokens: z.number().int().min(0).max(50_000_000).default(0),
  outputTokens: z.number().int().min(0).max(50_000_000).default(0),
  cachedTokens: z.number().int().min(0).max(50_000_000).default(0),
  totalTokens: z.number().int().min(0).max(100_000_000).default(0),
  audioDurationMs: z.number().int().min(0).max(86_400_000).default(0),
  charactersCount: z.number().int().min(0).max(10_000_000).default(0),
  latencyMs: z.number().int().min(0).max(3_600_000).default(0),
  costMicroUsd: z.number().int().min(0).max(1_000_000_000_000).default(0),
  costSource: aiUsageCostSourceSchema.default("estimated"),
  errorMessage: z.string().max(400).nullable().optional(),
});
export type ConnectorReportAiUsageInput = z.infer<typeof connectorReportAiUsageSchema>;

export const userNotificationTypeSchema = z.enum(USER_NOTIFICATION_TYPES);

export const markNotificationsReadSchema = z.object({
  ids: z.array(uuidSchema).max(200).optional(),
  all: z.boolean().optional(),
});
