import { z } from "zod";
import * as C from "./constants.js";
import {
  forwardExchangeMailAttachmentRefSchema,
  sendExchangeMailAttachmentSchema,
} from "./mail-schemas.js";
import { messageFormatSchema, replyQuoteSchema } from "./message-rich.js";
import { plushkinResponseModeSchema } from "./plushkin.js";

export * from "./chat-telegram-schemas.js";
export * from "./constants.js";
export { connectorChatMentionReplySchema } from "./plushkin.js";
export * from "./types.js";

export const uuidSchema = z.string().uuid();
const str = (min: number, max: number, msg?: string) => z.string().trim().min(min, msg).max(max);
const optStr = (max: number) => z.string().trim().max(max).optional();
const nullStr = (max: number) => z.string().trim().max(max).nullable().optional();
const optSecret = () => z.string().max(1000).nullable().optional();
const intRange = (min: number, max: number) => z.number().int().min(min).max(max);
const numRange = (min: number, max: number) => z.number().min(min).max(max);
const iso = () => z.string().datetime();
const email = () => z.string().trim().email();
const bool = () => z.boolean();
const optBool = () => z.boolean().optional();

// --- Auth & Users ---
export const registerSchema = z.object({
  email: email(),
  password: z.string().min(8).max(128),
  displayName: str(2, 80),
});
export const loginSchema = z.object({ email: email(), password: z.string().min(1).max(128) });
export const updateProfileSchema = z.object({
  displayName: str(2, 80).optional(),
  fullName: nullStr(160),
  jobTitle: nullStr(120),
  phone: nullStr(40),
  address: nullStr(240),
  bio: nullStr(500),
  statusText: nullStr(120),
  statusEmoji: nullStr(16),
});
export const updateUserTagsSchema = z.object({ tags: z.array(str(1, 32)).max(20) });
export const adminResetPasswordSchema = z.object({ newPassword: z.string().min(8).max(128) });

// --- Meetings & Calls ---
export const meetingAccessPolicySchema = z.enum(C.MEETING_ACCESS_POLICIES);
export const meetingRsvpStatusSchema = z.enum(C.MEETING_RSVP_STATUSES);
export const recurrenceFrequencySchema = z.enum(C.RECURRENCE_FREQUENCIES);
export const recurrenceEndTypeSchema = z.enum(C.RECURRENCE_END_TYPES);
export const recordingModeSchema = z.enum(C.RECORDING_MODES);
export const recordingLayoutSchema = z.enum(C.RECORDING_LAYOUTS);
export const exchangeNotifyModeSchema = z.enum(C.EXCHANGE_NOTIFY_MODES);

export const meetingRecurrenceSchema = z.object({
  frequency: recurrenceFrequencySchema.default("none"),
  interval: intRange(1, 52).default(1),
  byWeekday: z.array(intRange(1, 7)).max(7).optional(),
  endType: recurrenceEndTypeSchema.default("never"),
  until: iso().nullable().optional(),
  count: intRange(1, 365).nullable().optional(),
});
export const startRecordingSchema = z.object({
  mode: recordingModeSchema.optional(),
  layout: recordingLayoutSchema.optional(),
});
export const updateRecordingLayoutSchema = z.object({ layout: recordingLayoutSchema });

const meetingMutableFields = {
  title: str(1, 120),
  description: z.string().trim().max(2000).nullable(),
  scheduledAt: iso().nullable(),
  durationMinutes: intRange(5, 1440),
  timezone: str(1, 64),
  recurrence: meetingRecurrenceSchema.nullable(),
  participantIds: z.array(uuidSchema).max(200),
  moderatorUserIds: z.array(uuidSchema).max(50),
  externalAttendeeEmails: z.array(email()).max(100),
  allowExternalGuests: bool(),
  lobbyEnabled: bool(),
  breakoutRoomsEnabled: bool(),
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
  syncToExchange: optBool(),
  ringParticipants: optBool(),
});
export const updateMeetingSchema = z.object(meetingMutableFields).partial().extend({
  notifyAttendees: exchangeNotifyModeSchema.optional(),
  ringAdded: optBool(),
});
export const joinGuestSchema = z.object({ displayName: str(1, 80) });
export const updateMeetingOccurrenceSchema = z.object({
  originalStartAt: iso(),
  occurrenceIndex: intRange(0, 5000),
  newStartAt: iso().optional(),
  durationMinutes: intRange(5, 1440).optional(),
  title: str(1, 120).optional(),
  description: nullStr(2000),
  notifyAttendees: exchangeNotifyModeSchema.default("auto"),
});
export const cancelMeetingOccurrenceSchema = z.object({
  originalStartAt: iso(),
  occurrenceIndex: intRange(0, 5000),
  notifyAttendees: exchangeNotifyModeSchema.default("auto"),
});
export const updateMeetingRsvpSchema = z.object({ status: meetingRsvpStatusSchema });
export const moderateMeetingSchema = z.object({
  action: z.enum(C.MEETING_MODERATION_ACTIONS),
  identity: z.string().min(1).optional(),
  volumePercent: intRange(C.AUDIO_VOLUME_MIN_PERCENT, C.AUDIO_VOLUME_MAX_PERCENT).optional(),
  noiseSuppressionMode: z.enum(C.NOISE_SUPPRESSION_MODES).optional(),
  noiseSuppressionStrength: intRange(
    C.NOISE_SUPPRESSION_STRENGTH_MIN,
    C.NOISE_SUPPRESSION_STRENGTH_MAX,
  ).optional(),
});
export const updateMeetingParticipantRoleSchema = z.object({
  role: z.enum(["moderator", "participant"]),
});

// --- Breakout Rooms ---
export const breakoutSessionStatusSchema = z.enum(C.BREAKOUT_SESSION_STATUSES);
export const breakoutAssignmentModeSchema = z.enum(C.BREAKOUT_ASSIGNMENT_MODES);
export const breakoutHelpStatusSchema = z.enum(C.BREAKOUT_HELP_STATUSES);

const breakoutOptionsFields = {
  assignmentMode: breakoutAssignmentModeSchema,
  allowSelfSelect: bool(),
  allowReturnToMain: bool(),
  autoMoveParticipants: bool(),
  durationMinutes: intRange(1, 240).nullable(),
  countdownSeconds: intRange(0, 300),
};
export const updateBreakoutOptionsSchema = z.object(breakoutOptionsFields).partial();
export const createBreakoutSessionSchema = z.object({
  roomCount: intRange(1, 20).default(2),
  roomNames: z.array(str(1, 60)).max(20).optional(),
  assignmentMode: breakoutOptionsFields.assignmentMode.default("automatic"),
  allowSelfSelect: breakoutOptionsFields.allowSelfSelect.optional(),
  allowReturnToMain: breakoutOptionsFields.allowReturnToMain.default(true),
  autoMoveParticipants: breakoutOptionsFields.autoMoveParticipants.default(true),
  durationMinutes: breakoutOptionsFields.durationMinutes.optional(),
  countdownSeconds: breakoutOptionsFields.countdownSeconds.default(30),
  includeManagersInAutoAssign: bool().default(false),
  openImmediately: bool().default(false),
});
export const renameBreakoutRoomSchema = z.object({ name: str(1, 60) });
export const addBreakoutRoomSchema = renameBreakoutRoomSchema.partial();
export const assignBreakoutParticipantsSchema = z.object({
  assignments: z
    .array(z.object({ identity: str(1, 128), roomId: uuidSchema.nullable() }))
    .min(1)
    .max(300),
});
export const autoAssignBreakoutSchema = z.object({
  onlyUnassigned: bool().default(false),
  includeManagers: bool().default(false),
});
export const closeBreakoutSessionSchema = z.object({ immediate: bool().default(false) });
export const joinBreakoutRoomSchema = z.object({ roomId: uuidSchema.nullable() });
export const broadcastBreakoutSchema = z.object({ message: str(1, 500) });
export const requestBreakoutHelpSchema = z.object({ roomId: uuidSchema.optional() });

// --- Persistent Chat ---
export const pinScopeSchema = z.enum(C.PIN_SCOPES);
export const clientMessageTypeSchema = z.enum(C.CLIENT_MESSAGE_TYPES);

export const toggleReactionSchema = z.object({ emoji: str(1, 32) });
export const pinMessageSchema = z.object({
  pinned: optBool(),
  scope: pinScopeSchema.default("all"),
});
export const sendMessageSchema = z.object({
  content: str(1, 8000),
  type: clientMessageTypeSchema.default("text"),
  replyToId: uuidSchema.optional(),
  replyQuote: replyQuoteSchema.optional(),
  threadRootId: uuidSchema.optional(),
  topicId: uuidSchema.optional(),
  aiMode: plushkinResponseModeSchema.optional(),
  formatting: messageFormatSchema.optional(),
});
export const createScheduledMessageSchema = z.object({
  content: str(1, 8000),
  type: clientMessageTypeSchema.default("text"),
  replyToId: uuidSchema.optional(),
  replyQuote: replyQuoteSchema.optional(),
  topicId: uuidSchema.optional(),
  scheduledFor: iso(),
  formatting: messageFormatSchema.optional(),
});
export const updateScheduledMessageSchema = z
  .object({ content: str(1, 8000).optional(), scheduledFor: iso().optional() })
  .refine((d) => d.content !== undefined || d.scheduledFor !== undefined, {
    message: "At least one of content or scheduledFor must be provided",
  });
export const editMessageSchema = z.object({
  content: str(1, 8000),
  formatting: messageFormatSchema.nullable().optional(),
});
export const cleanMessagesSchema = z
  .object({
    mode: z.enum(["selected", "by_user", "last_n", "all"]),
    messageIds: z.array(uuidSchema).min(1).max(200).optional(),
    targetUserId: uuidSchema.optional(),
    count: intRange(1, 200).optional(),
    threadRootId: uuidSchema.nullable().optional(),
    topicId: uuidSchema.nullable().optional(),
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
  question: str(1, 300),
  options: z.array(str(1, 140)).min(2).max(10),
  allowMultiple: bool().default(false),
  isAnonymous: bool().default(false),
  topicId: uuidSchema.optional(),
});
export const votePollSchema = z.object({
  optionIds: z.array(uuidSchema).max(10),
  mode: z.enum(["toggle", "replace"]).optional(),
});

// --- AI Agent Connector v1 & Conversations ---
export const agentCapabilitySchema = z.enum(C.AGENT_CAPABILITIES);
export const speakerPrivilegeTierSchema = z.enum(C.SPEAKER_PRIVILEGE_TIERS);
export const agentModeSchema = z.enum(C.AGENT_MODES);
export const agentSessionStatusSchema = z.enum(C.AGENT_SESSION_STATUSES);

export const registerAgentSchema = z.object({
  slug: str(2, 64).regex(/^[a-z0-9-]+$/),
  displayName: str(2, 80),
  avatarUrl: z.string().url().optional(),
  webhookUrl: z.string().url(),
  webhookSecret: z.string().min(16).max(256),
  capabilities: z.array(agentCapabilitySchema).min(1),
  defaultMode: agentModeSchema.default("passive_notetaker"),
});
export const inviteAgentSchema = z.object({ mode: agentModeSchema.optional() });
export const agentStatusUpdateSchema = z.object({
  status: agentSessionStatusSchema,
  detail: z.string().max(300).optional(),
});
export const conversationTypeSchema = z.enum(C.CONVERSATION_TYPES);
export const memberRoleSchema = z.enum(C.MEMBER_ROLES);
export const mediaLibraryKindSchema = z.enum(C.MEDIA_LIBRARY_KINDS);
export const createDmSchema = z.object({ targetUserId: uuidSchema });
export const createExternalInviteSchema = z.object({ label: optStr(80) });
export const acceptExternalInviteSchema = z.object({
  displayName: str(2, 80),
  email: email(),
  password: z.string().min(8).max(128),
});
export const createGroupSchema = z.object({
  title: str(1, 100),
  description: optStr(300),
  tags: z.array(str(1, 32)).max(20).optional(),
  memberIds: z.array(uuidSchema).default([]),
  isExternalAllowed: bool().default(false),
  isPublic: bool().default(false),
  topicsEnabled: bool().default(false),
});
export const createChannelSchema = z.object({
  title: str(1, 100),
  description: optStr(300),
  tags: z.array(str(1, 32)).max(20).optional(),
  isBroadcast: bool().default(true),
  isPublic: bool().default(true),
  commentsEnabled: bool().default(false),
  memberIds: z.array(uuidSchema).default([]),
});
export const addMembersSchema = z.object({ userIds: z.array(uuidSchema).min(1) });
export const updateMemberRoleSchema = z.object({ role: memberRoleSchema });
export const muteConversationMemberSchema = z
  .object({
    durationMinutes: intRange(1, 525600).optional(),
    forever: optBool(),
    unmute: optBool(),
  })
  .refine(
    (d) =>
      d.unmute === true ||
      d.forever === true ||
      (typeof d.durationMinutes === "number" && d.durationMinutes >= 1),
    {
      message: "Specify durationMinutes, forever: true, or unmute: true",
    },
  );
export const updateConversationSchema = z
  .object({
    title: str(1, 100).optional(),
    description: nullStr(300),
    tags: z.array(str(1, 32)).max(20).optional(),
    isBroadcast: optBool(),
    isPublic: optBool(),
    commentsEnabled: optBool(),
    topicsEnabled: optBool(),
  })
  .refine(
    (d) =>
      d.title !== undefined ||
      d.description !== undefined ||
      d.tags !== undefined ||
      d.isBroadcast !== undefined ||
      d.isPublic !== undefined ||
      d.commentsEnabled !== undefined ||
      d.topicsEnabled !== undefined,
    { message: "At least one field must be provided" },
  );
export const updateConversationPreferencesSchema = z
  .object({
    mutedUntil: iso().nullable().optional(),
    isArchived: optBool(),
    markedUnread: optBool(),
  })
  .refine(
    (d) => d.mutedUntil !== undefined || d.isArchived !== undefined || d.markedUnread !== undefined,
    {
      message: "At least one preference field must be provided",
    },
  );
export const startDirectCallSchema = z.object({ withVideo: bool().default(true) });
export const inviteToCallSchema = z.object({
  userIds: z.array(uuidSchema).min(1).max(20),
  withVideo: bool().default(true),
});

// --- Chat Folders ---
export const chatFolderConversationTypeSchema = z.enum(C.CHAT_FOLDER_CONVERSATION_TYPES);
export const chatFolderIconSchema = z.enum(C.CHAT_FOLDER_ICONS);
const chatFolderMutableFields = {
  name: str(1, 40),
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
  .object({ ...chatFolderMutableFields, position: intRange(0, 1000) })
  .partial();
export const setConversationFoldersSchema = z.object({ folderIds: z.array(uuidSchema).max(50) });
export const pinConversationSchema = z.object({ pinned: bool() });
export const reorderPinnedConversationsSchema = z.object({
  conversationIds: z.array(uuidSchema).max(100),
});

// --- Exchange (EWS) & Mail ---
export const exchangeAuthTypeSchema = z.enum(C.EXCHANGE_AUTH_TYPES);
export const exchangeMailFolderSchema = str(1, 160);
export const exchangeMailImportanceSchema = z.enum(C.EXCHANGE_MAIL_IMPORTANCES);
export const exchangeMailSettingsSchema = z.object({
  groupByConversation: bool().default(true),
  defaultReplyAction: z.enum(["reply", "reply_all"]).default("reply"),
  includeQuoteOnReply: bool().default(true),
  collapseQuotedText: bool().default(true),
  defaultComposeFormat: z.enum(["html", "text"]).default("html"),
  autoLoadExternalImages: bool().default(false),
  readerTheme: z.enum(["auto", "light", "dark"]).default("auto"),
  markReadOnOpen: bool().default(true),
  signatureEnabled: bool().default(false),
  signatureText: z.string().max(4000).default(""),
  signatureIsHtml: bool().default(false),
  undoSendSeconds: z.number().int().min(0).max(15).default(0),
  trustedImageSenders: z.array(email()).max(200).optional(),
  listDensity: z.enum(["comfortable", "compact"]).optional(),
});
export const createExchangeMailFolderSchema = z.object({
  name: str(1, 80, "Введите название папки"),
});
export const moveExchangeMailSchema = z.object({ targetFolder: exchangeMailFolderSchema });
export const connectExchangeSchema = z
  .object({
    ewsUrl: str(3, 300, "Укажите адрес сервера Exchange (например, mail.company.ru)").transform(
      (val, ctx) => {
        const res = C.validateExchangeServerUrl(val);
        if (!res.ok) {
          ctx.addIssue({ code: "custom", message: res.error });
          return z.NEVER;
        }
        return res.url;
      },
    ),
    email: z.string().trim().email("Укажите корректный корпоративный email"),
    username: z.string().trim().max(200, "Логин не должен превышать 200 символов").optional(),
    password: z
      .string()
      .max(256, "Пароль слишком длинный")
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined)),
    authType: exchangeAuthTypeSchema.default("auto"),
    allowSelfSignedTls: bool().default(true),
    syncCalendarEnabled: bool().default(true),
    pushMeetingsEnabled: bool().default(true),
    syncMailEnabled: bool().default(true),
  })
  .transform((d) => ({ ...d, username: d.username || d.email }));
export const sendExchangeMailSchema = z.object({
  to: z.array(email()).max(50).default([]),
  cc: z.array(email()).max(50).default([]),
  bcc: z.array(email()).max(50).default([]),
  subject: z.string().trim().max(300).default(""),
  body: z.string().max(250_000).default(""),
  isHtml: bool().default(false),
  importance: exchangeMailImportanceSchema.default("normal"),
  replyToMessageId: uuidSchema.optional(),
  replyMode: z.enum(["new", "reply", "reply_all", "forward"]).default("new"),
  saveAsDraft: optBool(),
  draftId: uuidSchema.optional(),
  requestReadReceipt: optBool(),
  scheduledAt: iso().optional(),
  attachments: z.array(sendExchangeMailAttachmentSchema).max(20).optional(),
  forwardAttachments: z.array(forwardExchangeMailAttachmentRefSchema).max(10).optional(),
});
export const markExchangeMailReadSchema = z.object({ isRead: bool() });
export * from "./mail-schemas.js";

// --- Scheduling Assistant & AI Meeting Draft ---
const baseAvailabilityFields = {
  userIds: z.array(uuidSchema).max(50).default([]),
  emails: z.array(email()).max(30).default([]),
  includeOrganizer: bool().default(true),
  slotStepMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).default(30),
  proposedStartAt: iso().nullable().optional(),
  excludeMeetingId: uuidSchema.nullable().optional(),
  excludeOccurrenceStartAt: iso().nullable().optional(),
  forceRefresh: bool().default(false),
};
export const calendarAvailabilityQuerySchema = z.object({
  ...baseAvailabilityFields,
  from: iso(),
  to: iso(),
  durationMinutes: intRange(5, 1440).default(60),
  timezone: str(1, 64).default("UTC"),
});
export const aiMeetingDraftStateSchema = z.object({
  title: optStr(120),
  description: optStr(2000),
  dateStr: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  timeStr: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  durationMinutes: intRange(5, 1440).optional(),
  participantIds: z.array(uuidSchema).max(200).optional(),
  moderatorUserIds: z.array(uuidSchema).max(50).optional(),
  externalAttendeeEmails: z.array(email()).max(100).optional(),
  matchedTags: z.array(z.string().trim().max(64)).max(50).optional(),
  recurrence: meetingRecurrenceSchema.nullable().optional(),
  allowExternalGuests: optBool(),
});
export const aiMeetingDraftHistoryItemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  text: str(1, 1000),
});
export const aiMeetingDraftRequestSchema = z.object({
  prompt: str(2, 2000),
  timezone: str(1, 64).default("UTC"),
  referenceNowIso: iso().optional(),
  preferFreeSlot: bool().default(true),
  currentDraft: aiMeetingDraftStateSchema.nullable().optional(),
  history: z.array(aiMeetingDraftHistoryItemSchema).max(20).optional(),
});

// --- Admin, Device Tokens & Releases ---
export const devicePlatformSchema = z.enum(C.DEVICE_PLATFORMS);
export const clientReleasePlatformSchema = z.enum(C.CLIENT_RELEASE_PLATFORMS);
export const clientReleaseChannelSchema = z.enum(C.CLIENT_RELEASE_CHANNELS);

export const adminUpdateUserSchema = z.object({
  role: z.enum(["admin", "employee", "guest"]).optional(),
  isBlocked: optBool(),
  blockedReason: nullStr(240),
  storageQuotaMb: intRange(1, 1_000_000).nullable().optional(),
  tags: z.array(str(1, 32)).max(20).optional(),
});
export const updateSystemSettingsSchema = z.object({
  maxAttachmentMb: intRange(1, 500).optional(),
  defaultUserStorageQuotaMb: intRange(10, 1_000_000).optional(),
  globalStorageQuotaGb: intRange(1, 100_000).optional(),
  allowAudioVideoRecording: optBool(),
  maxRecordingDurationMinutes: intRange(5, 1440).optional(),
});
export const adminUpdateAgentSchema = z.object({
  displayName: str(2, 80).optional(),
  webhookUrl: z.string().url().optional(),
  webhookSecret: z.string().min(16).max(256).optional(),
  capabilities: z.array(agentCapabilitySchema).min(1).optional(),
  defaultMode: agentModeSchema.optional(),
  enabled: optBool(),
});
export {
  clientPresenceStateSchema,
  deleteDeviceTokenSchema,
  deletePushSubscriptionSchema,
  registerDeviceTokenSchema,
  updateDeviceTokenSchema,
  updatePushPreferencesSchema,
  upsertPushSubscriptionSchema,
} from "./notification-schemas.js";
export const semverStringSchema = z
  .string()
  .trim()
  .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "Expected SemVer format (e.g. 0.2.0)");
export const updateClientReleaseSchema = z.object({
  isActive: optBool(),
  mandatory: optBool(),
  minSupportedVersion: semverStringSchema.nullable().optional(),
  releaseNotes: z.string().max(10000).optional(),
});

// --- AI Agent Transcripts, Insights, Config & Connector ---
export const transcriptSourceSchema = z.enum(C.TRANSCRIPT_SOURCES);
export const ttsEngineSchema = z.enum(C.TTS_ENGINES);
export const agentSpeechPrioritySchema = z.enum(C.AGENT_SPEECH_PRIORITIES);
export const agentToolProviderSchema = z.enum(C.AGENT_TOOL_PROVIDERS);
export const agentHeartbeatDecisionSchema = z.enum(C.AGENT_HEARTBEAT_DECISIONS);
export const meetingActionItemStatusSchema = z.enum(C.MEETING_ACTION_ITEM_STATUSES);
export const transcriptExportFormatSchema = z.enum(C.TRANSCRIPT_EXPORT_FORMATS);

export const submitTranscriptAudioChunkSchema = z.object({
  audioBase64: z.string().min(64).max(3_200_000),
  mimeType: str(3, 64).default("audio/wav"),
  language: str(2, 16).default("ru"),
  startedAt: iso().optional(),
  endedAt: iso().optional(),
  source: z.enum(["server_stt", "client_mobile"]).default("server_stt"),
  forceDirect: optBool(),
});
export const submitTranscriptUtteranceSchema = z.object({
  text: str(1, 4000),
  isFinal: bool().default(true),
  source: transcriptSourceSchema.default("client_webspeech"),
  language: str(2, 16).default("ru"),
  confidence: numRange(0, 1).nullable().optional(),
  startedAt: iso().optional(),
  endedAt: iso().optional(),
  clientSegmentId: optStr(128),
  forceDirect: optBool(),
});
export const roomFloorUpdateSchema = z.object({
  speakingIdentities: z.array(str(1, 128)).max(100),
  bargeIn: bool().default(false),
});
export const switchAgentModeSchema = z.object({ mode: agentModeSchema });
export const connectorSpeechSchema = z.object({
  speechId: str(1, 128).optional(),
  text: str(1, 4000),
  chatText: str(1, 8000).optional(),
  alsoPostToChat: bool().default(true),
  priority: agentSpeechPrioritySchema.default("direct"),
  ttsEngine: ttsEngineSchema.default("client_browser"),
  deliveredViaLivekit: optBool(),
  audioBase64: z.string().max(4_000_000).nullable().optional(),
  audioMimeType: nullStr(64),
  replyToSpeaker: nullStr(120),
});
export const agentToolExecutionSchema = z.object({
  toolName: str(1, 80),
  provider: agentToolProviderSchema,
  status: z.enum(["ok", "error"]),
  summary: str(1, 1000),
  url: z.string().url().nullable().optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  output: z.record(z.string(), z.unknown()).optional(),
});
export const connectorHeartbeatSchema = z.object({
  tickNumber: z.number().int().min(1),
  summary: z.string().max(4000),
  decision: agentHeartbeatDecisionSchema,
  confidence: numRange(0, 1),
  reason: z.string().max(500).default(""),
  activeSpeakers: z.array(z.string().max(120)).max(50).default([]),
  utteranceCount: z.number().int().min(0).default(0),
  toolCallsCount: z.number().int().min(0).default(0),
});
export const agentToolProgressSchema = z.object({
  callSessionId: uuidSchema.optional(),
  toolName: str(1, 80),
  provider: str(1, 40),
  label: str(1, 240),
  status: z.enum(["running", "done", "error"]),
});
export const meetingActionItemSchema = z.object({
  id: str(1, 128),
  text: str(1, 1000),
  assigneeName: nullStr(160),
  dueDate: nullStr(64),
  status: meetingActionItemStatusSchema.default("open"),
  jiraKey: nullStr(64),
  jiraUrl: nullStr(500),
});
export const upsertMeetingInsightsActionItemSchema = meetingActionItemSchema.extend({
  id: str(1, 128).optional(),
});
export const upsertMeetingInsightsSchema = z.object({
  summary: z.string().max(16000).default(""),
  decisions: z.array(z.string().trim().max(1000)).max(100).default([]),
  actionItems: z.array(upsertMeetingInsightsActionItemSchema).max(100).default([]),
  openQuestions: z.array(z.string().trim().max(1000)).max(100).default([]),
});
export type UpsertMeetingInsightsInput = z.infer<typeof upsertMeetingInsightsSchema>;
export const updateMeetingActionItemSchema = z.object({ status: meetingActionItemStatusSchema });
export const createJiraFromActionItemSchema = z.object({
  projectKey: optStr(40),
  issueType: optStr(60),
  summary: optStr(240),
  description: optStr(4000),
});

export const llmProviderTypeSchema = z.enum(C.LLM_PROVIDER_TYPES);
export const oauthApiProtocolSchema = z.enum(C.OAUTH_API_PROTOCOLS);
export const oauthProviderPresetSchema = z.enum(C.OAUTH_PROVIDER_PRESETS);
export const clientSttModeSchema = z.enum(C.CLIENT_STT_MODES);
export const serverSttEngineSchema = z.enum(C.SERVER_STT_ENGINES);
export const atlassianDeploymentSchema = z.enum(C.ATLASSIAN_DEPLOYMENTS);
export const atlassianAuthTypeSchema = z.enum(C.ATLASSIAN_AUTH_TYPES);
export const webSearchProviderSchema = z.enum(C.WEB_SEARCH_PROVIDERS);
export const agentPoolModeSchema = z.enum(C.AGENT_POOL_MODES);

export const scaleAgentPoolSchema = z.object({
  action: z.enum(["set_desired", "scale_up", "scale_down", "drain_worker"]),
  desiredWorkers: intRange(1, 32).optional(),
  workerId: str(1, 64).optional(),
});
export const glossaryEntrySchema = z.object({
  term: str(1, 100),
  aliases: z.array(str(1, 100)).max(30).default([]),
  spokenForm: optStr(160),
  description: optStr(400),
});
export const updateAiAgentConfigSchema = z.object({
  agentName: str(2, 60).optional(),
  wakeWords: z.array(str(2, 40)).min(1).max(20).optional(),
  heartbeatIntervalSec: intRange(10, 120).optional(),
  proactiveConfidenceThreshold: numRange(0.3, 1).optional(),
  silenceWaitMs: intRange(400, 10000).optional(),
  maxSilenceWaitMs: intRange(2000, 30000).optional(),
  postProcessOnlyIfRecorded: optBool(),
  systemPromptExtra: z.string().max(4000).optional(),
  glossary: z.array(glossaryEntrySchema).max(100).optional(),
  llmProvider: llmProviderTypeSchema.optional(),
  llmBaseUrl: optStr(500),
  llmModel: optStr(200),
  llmFastModel: optStr(200),
  llmFallbackModels: z.array(str(1, 200)).max(10).optional(),
  llmApiKey: optSecret(),
  llmTemperature: numRange(0, 2).optional(),
  llmCustomHeaders: z.record(z.string(), z.string().max(500)).optional(),
  openRouterSiteUrl: optStr(300),
  openRouterAppName: optStr(120),
  modelProxyUrl: optStr(500),
  modelProxyProfile: optStr(120),
  modelProxyProviderHeader: optStr(120),
  modelProxyApiKey: optSecret(),
  oauthPreset: oauthProviderPresetSchema.optional(),
  oauthApiProtocol: oauthApiProtocolSchema.optional(),
  oauthAuthorizeUrl: optStr(500),
  oauthTokenUrl: optStr(500),
  oauthApiBaseUrl: optStr(500),
  oauthClientId: optStr(300),
  oauthClientSecret: optSecret(),
  oauthScopes: optStr(500),
  oauthAccountLabel: optStr(120),
  clientSttDefault: clientSttModeSchema.optional(),
  clientWhisperModel: optStr(200),
  serverSttEngine: serverSttEngineSchema.optional(),
  serverSttUrl: optStr(500),
  serverSttApiKey: optSecret(),
  serverSttModel: optStr(120),
  whisperCppBinPath: optStr(300),
  whisperCppModelPath: optStr(500),
  ttsEngine: ttsEngineSchema.optional(),
  piperBinPath: optStr(300),
  piperModelPath: optStr(500),
  ttsApiUrl: optStr(500),
  ttsApiKey: optSecret(),
  ttsModel: optStr(120),
  ttsVoice: optStr(120),
  ttsSpeed: numRange(0.5, 2.0).optional(),
  jiraEnabled: optBool(),
  jiraDeployment: atlassianDeploymentSchema.optional(),
  jiraBaseUrl: optStr(500),
  jiraAuthType: atlassianAuthTypeSchema.optional(),
  jiraEmailOrUsername: optStr(200),
  jiraToken: optSecret(),
  jiraDefaultProjectKey: optStr(40),
  jiraDefaultIssueType: optStr(60),
  jiraAllowSelfSignedTls: optBool(),
  confluenceEnabled: optBool(),
  confluenceDeployment: atlassianDeploymentSchema.optional(),
  confluenceBaseUrl: optStr(500),
  confluenceAuthType: atlassianAuthTypeSchema.optional(),
  confluenceEmailOrUsername: optStr(200),
  confluenceToken: optSecret(),
  confluenceDefaultSpaceKey: optStr(40),
  confluenceAllowSelfSignedTls: optBool(),
  webSearchEnabled: optBool(),
  webFetchEnabled: optBool(),
  webSearchProvider: webSearchProviderSchema.optional(),
  webSearchBaseUrl: optStr(500),
  webSearchApiKey: optSecret(),
  webSearchMaxResults: intRange(1, 10).optional(),
  poolMode: agentPoolModeSchema.optional(),
  poolMinWorkers: intRange(1, 16).optional(),
  poolMaxWorkers: intRange(1, 32).optional(),
  poolDesiredWorkers: intRange(1, 32).optional(),
  poolMaxSessionsPerWorker: intRange(1, 20).optional(),
  poolScaleUpUtilizationPct: intRange(30, 100).optional(),
  poolScaleDownIdleSec: intRange(15, 3600).optional(),
  poolMaxConcurrentPostProcess: intRange(1, 8).optional(),
});
export const oauthExchangeSchema = z.object({
  code: str(1, 2000).optional(),
  state: str(1, 256).optional(),
  directAccessToken: str(4, 4000).optional(),
  directRefreshToken: optStr(4000),
  expiresInSec: intRange(60, 31536000).optional(),
  accountLabel: optStr(120),
});
export const connectorCreateMeetingSchema = z.object({
  title: str(1, 120),
  description: optStr(2000),
  scheduledAt: iso(),
  durationMinutes: intRange(5, 480).default(30),
  participantIds: z.array(uuidSchema).max(100).default([]),
});

const connectorRequesterMetaFields = {
  requesterUserId: uuidSchema.nullable().optional(),
  requesterIdentity: nullStr(160),
  requesterName: nullStr(160),
  requesterTier: speakerPrivilegeTierSchema.optional(),
  reason: optStr(500),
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
  targetIdentity: optStr(160),
  targetName: optStr(160),
});
export type ConnectorRoomModerateInput = z.infer<typeof connectorRoomModerateSchema>;

export const connectorRoomLobbySchema = z.object({
  ...connectorRequesterMetaFields,
  action: z.enum(["list", "admit", "reject", "admit_all"]),
  requestId: uuidSchema.optional(),
  guestName: optStr(160),
});
export type ConnectorRoomLobbyInput = z.infer<typeof connectorRoomLobbySchema>;

export const connectorRoomSettingsSchema = z.object({
  ...connectorRequesterMetaFields,
  title: str(1, 120).optional(),
  lobbyEnabled: optBool(),
  allowExternalGuests: optBool(),
});
export type ConnectorRoomSettingsInput = z.infer<typeof connectorRoomSettingsSchema>;

export const connectorRoomInviteSchema = z.object({
  ...connectorRequesterMetaFields,
  userId: uuidSchema.optional(),
  query: optStr(160),
  withVideo: bool().default(true),
});
export type ConnectorRoomInviteInput = z.infer<typeof connectorRoomInviteSchema>;

export const connectorRoomEndSchema = z.object({ ...connectorRequesterMetaFields });
export type ConnectorRoomEndInput = z.infer<typeof connectorRoomEndSchema>;

export const connectorCalendarAvailabilitySchema = z.object({
  ...connectorRequesterMetaFields,
  ...baseAvailabilityFields,
  from: iso().optional(),
  to: iso().optional(),
  queries: z.array(str(1, 160)).max(20).optional(),
  durationMinutes: intRange(5, 1440).default(30),
  timezone: str(1, 64).optional(),
});
export const connectorCalendarScheduleQuerySchema = z.object({
  from: iso().optional(),
  to: iso().optional(),
  timezone: str(1, 64).optional(),
  includeCancelled: z.coerce.boolean().default(false),
});

// --- AI Usage & Notifications ---
export const aiUsageServiceTypeSchema = z.enum(C.AI_USAGE_SERVICE_TYPES);
export const aiUsageOperationSchema = z.enum(C.AI_USAGE_OPERATIONS);
export const aiUsageCostSourceSchema = z.enum(C.AI_USAGE_COST_SOURCES);
export const aiUsageRangeSchema = z.enum(C.AI_USAGE_RANGES);

export const connectorReportAiUsageSchema = z.object({
  serviceType: aiUsageServiceTypeSchema,
  operation: aiUsageOperationSchema.default("other"),
  provider: str(1, 80),
  model: z.string().trim().max(160).default(""),
  status: z.enum(["ok", "error"]).default("ok"),
  callSessionId: uuidSchema.nullable().optional(),
  conversationId: uuidSchema.nullable().optional(),
  inputTokens: intRange(0, 50_000_000).default(0),
  outputTokens: intRange(0, 50_000_000).default(0),
  cachedTokens: intRange(0, 50_000_000).default(0),
  totalTokens: intRange(0, 100_000_000).default(0),
  audioDurationMs: intRange(0, 86_400_000).default(0),
  charactersCount: intRange(0, 10_000_000).default(0),
  latencyMs: intRange(0, 3_600_000).default(0),
  costMicroUsd: intRange(0, 1_000_000_000_000).default(0),
  costSource: aiUsageCostSourceSchema.default("estimated"),
  errorMessage: z.string().max(400).nullable().optional(),
});
export type ConnectorReportAiUsageInput = z.infer<typeof connectorReportAiUsageSchema>;

export const userNotificationTypeSchema = z.enum(C.USER_NOTIFICATION_TYPES);
export const markNotificationsReadSchema = z.object({
  ids: z.array(uuidSchema).max(200).optional(),
  all: optBool(),
});
