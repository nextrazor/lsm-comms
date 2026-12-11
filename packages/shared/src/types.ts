import type {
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
  AUTH_PROVIDERS,
  AVAILABILITY_BUSY_TYPES,
  AVAILABILITY_SOURCES,
  BREAKOUT_ASSIGNMENT_MODES,
  BREAKOUT_HELP_STATUSES,
  BREAKOUT_SESSION_STATUSES,
  CALL_INVITE_STATUSES,
  CALL_KINDS,
  CALL_STATUSES,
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
  RECORDING_STATUSES,
  RECURRENCE_END_TYPES,
  RECURRENCE_FREQUENCIES,
  SCHEDULED_MESSAGE_STATUSES,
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
} from "./constants.js";

// --- Enum Union Types ---

export type AuthProvider = (typeof AUTH_PROVIDERS)[number];
export type UserRole = (typeof USER_ROLES)[number];
export type MeetingAccessPolicy = (typeof MEETING_ACCESS_POLICIES)[number];
export type MeetingParticipantRole = (typeof MEETING_PARTICIPANT_ROLES)[number];
export type MeetingRsvpStatus = (typeof MEETING_RSVP_STATUSES)[number];
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];
export type RecurrenceEndType = (typeof RECURRENCE_END_TYPES)[number];
export type RecordingMode = (typeof RECORDING_MODES)[number];
export type RecordingLayout = (typeof RECORDING_LAYOUTS)[number];
export type RecordingStatus = (typeof RECORDING_STATUSES)[number];
export type ExchangeNotifyMode = (typeof EXCHANGE_NOTIFY_MODES)[number];
export type LobbyStatus = (typeof LOBBY_STATUSES)[number];
export type CallKind = (typeof CALL_KINDS)[number];
export type CallStatus = (typeof CALL_STATUSES)[number];
export type CallInviteStatus = (typeof CALL_INVITE_STATUSES)[number];
export type BreakoutSessionStatus = (typeof BREAKOUT_SESSION_STATUSES)[number];
export type BreakoutAssignmentMode = (typeof BREAKOUT_ASSIGNMENT_MODES)[number];
export type BreakoutHelpStatus = (typeof BREAKOUT_HELP_STATUSES)[number];
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];
export type PinScope = (typeof PIN_SCOPES)[number];
export type MessageType = (typeof MESSAGE_TYPES)[number];
export type ClientMessageType = (typeof CLIENT_MESSAGE_TYPES)[number];
export type ScheduledMessageStatus = (typeof SCHEDULED_MESSAGE_STATUSES)[number];
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];
export type AgentCapability = (typeof AGENT_CAPABILITIES)[number];
export type SpeakerPrivilegeTier = (typeof SPEAKER_PRIVILEGE_TIERS)[number];
export type AgentMode = (typeof AGENT_MODES)[number];
export type AgentSessionStatus = (typeof AGENT_SESSION_STATUSES)[number];
export type ConversationType = (typeof CONVERSATION_TYPES)[number];
export type MemberRole = (typeof MEMBER_ROLES)[number];
export type MediaLibraryKind = (typeof MEDIA_LIBRARY_KINDS)[number];
export type ChatFolderConversationType = (typeof CHAT_FOLDER_CONVERSATION_TYPES)[number];
export type ChatFolderIcon = (typeof CHAT_FOLDER_ICONS)[number];
export type ExchangeAuthType = (typeof EXCHANGE_AUTH_TYPES)[number];
export type ExchangeAccountStatus = (typeof EXCHANGE_ACCOUNT_STATUSES)[number];
export type ExchangeSystemMailFolder = (typeof SYSTEM_MAIL_FOLDERS)[number];
export type ExchangeMailFolder = string;
export type ExchangeMailImportance = (typeof EXCHANGE_MAIL_IMPORTANCES)[number];
export type AvailabilityBusyType = (typeof AVAILABILITY_BUSY_TYPES)[number];
export type AvailabilitySource = (typeof AVAILABILITY_SOURCES)[number];
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];
export type ClientReleasePlatform = (typeof CLIENT_RELEASE_PLATFORMS)[number];
export type ClientReleaseChannel = (typeof CLIENT_RELEASE_CHANNELS)[number];
export type TranscriptSource = (typeof TRANSCRIPT_SOURCES)[number];
export type TtsEngine = (typeof TTS_ENGINES)[number];
export type AgentSpeechPriority = (typeof AGENT_SPEECH_PRIORITIES)[number];
export type AgentToolProvider = (typeof AGENT_TOOL_PROVIDERS)[number];
export type AgentHeartbeatDecision = (typeof AGENT_HEARTBEAT_DECISIONS)[number];
export type MeetingActionItemStatus = (typeof MEETING_ACTION_ITEM_STATUSES)[number];
export type TranscriptExportFormat = (typeof TRANSCRIPT_EXPORT_FORMATS)[number];
export type LlmProviderType = (typeof LLM_PROVIDER_TYPES)[number];
export type OAuthApiProtocol = (typeof OAUTH_API_PROTOCOLS)[number];
export type OAuthProviderPreset = (typeof OAUTH_PROVIDER_PRESETS)[number];
export type ClientSttMode = (typeof CLIENT_STT_MODES)[number];
export type ServerSttEngine = (typeof SERVER_STT_ENGINES)[number];
export type AtlassianDeployment = (typeof ATLASSIAN_DEPLOYMENTS)[number];
export type AtlassianAuthType = (typeof ATLASSIAN_AUTH_TYPES)[number];
export type WebSearchProvider = (typeof WEB_SEARCH_PROVIDERS)[number];
export type AgentPoolMode = (typeof AGENT_POOL_MODES)[number];
export type AiUsageServiceType = (typeof AI_USAGE_SERVICE_TYPES)[number];
export type AiUsageOperation = (typeof AI_USAGE_OPERATIONS)[number];
export type AiUsageCostSource = (typeof AI_USAGE_COST_SOURCES)[number];
export type AiUsageRange = (typeof AI_USAGE_RANGES)[number];
export type UserNotificationType = (typeof USER_NOTIFICATION_TYPES)[number];

// --- Auth & Users ---

export interface PublicUser {
  id: string;
  email: string | null;
  displayName: string;
  fullName: string | null;
  avatarUrl: string | null;
  role: UserRole;
  authProvider: AuthProvider;
  tags: string[];
  jobTitle: string | null;
  phone: string | null;
  address: string | null;
  bio: string | null;
  statusText: string | null;
  statusEmoji: string | null;
}

export interface UpdateProfileInput {
  displayName?: string;
  fullName?: string | null;
  jobTitle?: string | null;
  phone?: string | null;
  address?: string | null;
  bio?: string | null;
  statusText?: string | null;
  statusEmoji?: string | null;
}

export interface UserPresenceDTO {
  userId: string;
  status: PresenceStatus;
  lastSeenAt: string | null;
}

// --- Desktop / Mobile App Info ---

export interface LsmDesktopInfo {
  version: string;
  platform: string;
  serverUrl: string;
}

export interface AppVersionInfo {
  versionName: string;
  versionCode: number;
  packageName: string;
  abi: string;
}

// --- Meetings, Calendar & Calls ---

export interface MeetingRecurrenceRule {
  frequency: RecurrenceFrequency;
  interval: number;
  byWeekday?: number[];
  endType: RecurrenceEndType;
  until?: string | null;
  count?: number | null;
}

export interface CreateMeetingInput {
  title: string;
  description?: string | null;
  scheduledAt?: string | null;
  durationMinutes: number;
  timezone: string;
  recurrence?: MeetingRecurrenceRule | null;
  participantIds: string[];
  moderatorUserIds?: string[];
  externalAttendeeEmails: string[];
  allowExternalGuests: boolean;
  lobbyEnabled: boolean;
  breakoutRoomsEnabled: boolean;
  recordingMode: RecordingMode;
  recordingLayout: RecordingLayout;
  recordingAccess: MeetingAccessPolicy;
  recordingAccessUserIds: string[];
  transcriptAccess: MeetingAccessPolicy;
  transcriptAccessUserIds: string[];
  syncToExchange?: boolean;
  ringParticipants?: boolean;
}

export interface UpdateMeetingInput {
  title?: string;
  description?: string | null;
  scheduledAt?: string | null;
  durationMinutes?: number;
  timezone?: string;
  recurrence?: MeetingRecurrenceRule | null;
  participantIds?: string[];
  moderatorUserIds?: string[];
  externalAttendeeEmails?: string[];
  allowExternalGuests?: boolean;
  lobbyEnabled?: boolean;
  breakoutRoomsEnabled?: boolean;
  recordingMode?: RecordingMode;
  recordingLayout?: RecordingLayout;
  recordingAccess?: MeetingAccessPolicy;
  recordingAccessUserIds?: string[];
  transcriptAccess?: MeetingAccessPolicy;
  transcriptAccessUserIds?: string[];
  notifyAttendees?: ExchangeNotifyMode;
  ringAdded?: boolean;
}

export interface MeetingParticipantDTO {
  userId: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  role: MeetingParticipantRole;
  rsvpStatus: MeetingRsvpStatus;
  tags: string[];
}

export interface MeetingAccessUserDTO {
  userId: string;
  displayName: string;
  email: string | null;
}

export interface ActiveAgentSessionDTO {
  sessionId: string;
  agentId: string;
  displayName: string;
  mode: AgentMode;
  status: AgentSessionStatus;
  detail?: string | null;
}

export interface MeetingSummary {
  id: string;
  conversationId: string;
  title: string;
  description: string | null;
  inviteSlug: string;
  livekitRoomName: string;
  status: CallStatus;
  scheduledAt: string | null;
  durationMinutes: number;
  timezone: string;
  recurrence: MeetingRecurrenceRule | null;
  allowExternalGuests: boolean;
  lobbyEnabled: boolean;
  breakoutRoomsEnabled?: boolean;
  recordingMode: RecordingMode;
  recordingLayout?: RecordingLayout;
  recordingAccess: MeetingAccessPolicy;
  recordingAccessUserIds: string[];
  recordingAccessUsers: MeetingAccessUserDTO[];
  transcriptAccess: MeetingAccessPolicy;
  transcriptAccessUserIds: string[];
  transcriptAccessUsers: MeetingAccessUserDTO[];
  participants: MeetingParticipantDTO[];
  externalAttendeeEmails: string[];
  organizerName: string | null;
  createdById?: string | null;
  createdAt: string;
  isOrganizer: boolean;
  isModerator?: boolean;
  canModerate?: boolean;
  isParticipant: boolean;
  myRsvpStatus: MeetingRsvpStatus | null;
  canAccessRecordings: boolean;
  canAccessTranscript: boolean;
  exchangeSynced?: boolean;
  activeRecordingId: string | null;
  activeRecordingMode?: RecordingMode | null;
  activeRecordingLayout?: RecordingLayout | null;
  activeAgentSession: {
    sessionId: string;
    agentId: string;
    displayName: string;
    mode: AgentMode;
    status: AgentSessionStatus;
  } | null;
}

export interface MeetingSlugInfoDTO {
  id: string;
  title: string;
  description: string | null;
  inviteSlug: string;
  allowExternalGuests: boolean;
  lobbyEnabled: boolean;
  status: CallStatus;
  scheduledAt: string | null;
  durationMinutes: number;
  timezone: string;
}

export interface MeetingOccurrenceOverrideDTO {
  id: string;
  callSessionId: string;
  originalStartAt: string;
  occurrenceIndex: number;
  isCancelled: boolean;
  overrideStartAt: string | null;
  overrideDurationMinutes: number | null;
  overrideTitle: string | null;
  overrideDescription: string | null;
}

export interface UpdateMeetingOccurrenceInput {
  originalStartAt: string;
  occurrenceIndex: number;
  newStartAt?: string;
  durationMinutes?: number;
  title?: string;
  description?: string | null;
  notifyAttendees: ExchangeNotifyMode;
}

export interface CancelMeetingOccurrenceInput {
  originalStartAt: string;
  occurrenceIndex: number;
  notifyAttendees: ExchangeNotifyMode;
}

export interface CalendarEventDTO {
  occurrenceId: string;
  meetingId: string;
  originalStartAt: string;
  startAt: string;
  endAt: string;
  occurrenceIndex: number;
  isRecurring: boolean;
  isScheduled: boolean;
  isModifiedOccurrence: boolean;
  effectiveTitle: string;
  effectiveDescription: string | null;
  effectiveDurationMinutes: number;
  meeting: MeetingSummary;
  eventId?: string;
  source?: "lsm" | "exchange";
  title?: string;
  description?: string | null;
  durationMinutes?: number;
  status?: CallStatus | "cancelled";
  inviteSlug?: string | null;
}

export interface JoinMeetingResponse {
  meeting: MeetingSummary;
  livekit: {
    url: string;
    roomName: string;
    token: string;
  };
  chatToken: string;
  participant: {
    identity: string;
    displayName: string;
    isExternal: boolean;
  };
}

export interface ActiveCallState {
  session: JoinMeetingResponse;
  directCallId: string | null;
  directCallRinging: boolean;
  initialVideo: boolean;
  initialAudio: boolean;
}

export interface LobbyRequestDTO {
  id: string;
  meetingId: string;
  displayName: string;
  status: LobbyStatus;
  createdAt: string;
}

export interface LobbyWaitingResponse {
  waiting: true;
  requestId: string;
  waitingToken: string;
  meeting: {
    id: string;
    title: string;
    inviteSlug: string;
    lobbyEnabled: boolean;
  };
}

export type JoinGuestResponse = JoinMeetingResponse | LobbyWaitingResponse;

export interface RecordingDTO {
  id: string;
  callSessionId: string;
  mode: RecordingMode;
  layout?: RecordingLayout | null;
  status: RecordingStatus;
  s3Key: string;
  durationSec: number | null;
  createdAt: string;
  completedAt: string | null;
  streamUrl: string;
}

export interface ModerateMeetingInput {
  action:
    | "mute_participant"
    | "mute_video"
    | "mute_all"
    | "kick_participant"
    | "set_participant_mic_volume"
    | "set_all_mic_volume";
  identity?: string;
  volumePercent?: number;
}

// --- Breakout Rooms ---

export interface BreakoutBroadcastDTO {
  id: string;
  message: string;
  senderName: string;
  senderIdentity: string;
  sentAt: string;
}

export interface BreakoutHelpRequestDTO {
  id: string;
  roomId: string;
  roomName: string;
  requesterIdentity: string;
  requesterName: string;
  status: BreakoutHelpStatus;
  createdAt: string;
}

export interface BreakoutParticipantDTO {
  identity: string;
  userId: string | null;
  displayName: string;
  avatarUrl: string | null;
  isExternal: boolean;
  isManager: boolean;
  assignedRoomId: string | null;
  currentRoomId: string | null;
  isConnected: boolean;
}

export interface BreakoutRoomDTO {
  id: string;
  name: string;
  sortOrder: number;
  livekitRoomName: string;
  assignedIdentities: string[];
  connectedIdentities: string[];
  openHelpRequestCount: number;
}

export interface BreakoutSessionPublicDTO {
  id: string;
  status: BreakoutSessionStatus;
  assignmentMode: BreakoutAssignmentMode;
  allowSelfSelect: boolean;
  allowReturnToMain: boolean;
  autoMoveParticipants: boolean;
  durationMinutes: number | null;
  countdownSeconds: number;
  openedAt: string | null;
  autoCloseAt: string | null;
  closingStartedAt: string | null;
  closingEndsAt: string | null;
  closedAt: string | null;
  lastBroadcast: BreakoutBroadcastDTO | null;
  rooms: BreakoutRoomDTO[];
  participants: BreakoutParticipantDTO[];
  helpRequests: BreakoutHelpRequestDTO[];
}

export interface BreakoutSessionStateDTO {
  meetingId: string;
  breakoutRoomsEnabled: boolean;
  canManage: boolean;
  myIdentity: string;
  myAssignedRoomId: string | null;
  myCurrentRoomId: string | null;
  session: BreakoutSessionPublicDTO | null;
}

export interface BreakoutJoinTokenResponse {
  meetingId: string;
  roomId: string | null;
  roomName: string;
  isMainRoom: boolean;
  livekit: {
    url: string;
    roomName: string;
    token: string;
  };
  participant: {
    identity: string;
    displayName: string;
    isExternal: boolean;
  };
}

export interface BreakoutRoomChatMessage {
  id: string;
  senderIdentity: string;
  senderName: string;
  text: string;
  sentAt: string;
}

export interface CreateBreakoutSessionInput {
  roomCount: number;
  roomNames?: string[];
  assignmentMode: BreakoutAssignmentMode;
  allowSelfSelect?: boolean;
  allowReturnToMain: boolean;
  autoMoveParticipants: boolean;
  durationMinutes?: number | null;
  countdownSeconds: number;
  includeManagersInAutoAssign: boolean;
  openImmediately: boolean;
}

export interface UpdateBreakoutOptionsInput {
  assignmentMode?: BreakoutAssignmentMode;
  allowSelfSelect?: boolean;
  allowReturnToMain?: boolean;
  autoMoveParticipants?: boolean;
  durationMinutes?: number | null;
  countdownSeconds?: number;
}

export interface AddBreakoutRoomInput {
  name?: string;
}

export interface RenameBreakoutRoomInput {
  name: string;
}

export interface AssignBreakoutParticipantsInput {
  assignments: Array<{
    identity: string;
    roomId: string | null;
  }>;
}

export interface AutoAssignBreakoutInput {
  onlyUnassigned: boolean;
  includeManagers: boolean;
}

export interface CloseBreakoutSessionInput {
  immediate: boolean;
}

export interface BroadcastBreakoutInput {
  message: string;
}

// --- Persistent Chat & Conversations ---

export interface AttachmentDTO {
  id: string;
  messageId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
  url: string;
  durationSec?: number | null;
  waveform?: number[] | null;
}

export interface ReactionSummaryDTO {
  emoji: string;
  count: number;
  reactedByMe: boolean;
  users: string[];
  userIds?: string[];
}

export interface ScheduledMessageDTO {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  type: MessageType;
  content: string;
  replyToId: string | null;
  scheduledFor: string;
  status: ScheduledMessageStatus;
  createdAt: string;
}

export interface ReplyPreviewDTO {
  id: string;
  senderName: string;
  content: string;
  type: MessageType;
}

export interface LinkPreviewDTO {
  url: string;
  title: string;
  description?: string | null;
  imageUrl?: string | null;
  siteName?: string | null;
}

export interface ForwardedFromDTO {
  messageId?: string | null;
  senderName: string;
  chatTitle?: string | null;
}

export interface PollOptionDTO {
  id: string;
  text: string;
  voteCount: number;
  voterIds?: string[];
  votedByMe: boolean;
}

export interface PollDTO {
  id: string;
  question: string;
  allowMultiple: boolean;
  isAnonymous: boolean;
  totalVotes: number;
  closedAt?: string | null;
  options: PollOptionDTO[];
}

export interface ThreadCommentAuthorDTO {
  senderId: string | null;
  senderName: string;
  senderAvatarUrl?: string | null;
}

export interface ChatMessageDTO {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderName: string;
  senderRole: UserRole;
  senderAvatarUrl?: string | null;
  senderStatusEmoji?: string | null;
  senderStatusText?: string | null;
  type: MessageType;
  content: string;
  replyToId: string | null;
  threadRootId?: string | null;
  commentCount?: number;
  lastCommentAt?: string | null;
  recentCommentAuthors?: ThreadCommentAuthorDTO[];
  pinnedAt: string | null;
  personalPinnedAt?: string | null;
  createdAt: string;
  editedAt?: string | null;
  deletedAt?: string | null;
  forwardedFrom?: ForwardedFromDTO | null;
  linkPreviews?: LinkPreviewDTO[];
  poll?: PollDTO | null;
  attachments?: AttachmentDTO[];
  reactions?: ReactionSummaryDTO[];
  replyTo?: ReplyPreviewDTO | null;
}

export interface CleanMessagesInput {
  mode: "selected" | "by_user" | "last_n" | "all";
  messageIds?: string[];
  targetUserId?: string;
  count?: number;
  threadRootId?: string | null;
}

export interface CreatePollInput {
  question: string;
  options: string[];
  allowMultiple: boolean;
  isAnonymous: boolean;
}

export interface VotePollInput {
  optionIds: string[];
  mode?: "toggle" | "replace";
}

export interface ConversationMemberDTO {
  userId: string;
  displayName: string;
  fullName?: string | null;
  email: string | null;
  avatarUrl: string | null;
  jobTitle?: string | null;
  statusText?: string | null;
  statusEmoji?: string | null;
  role: MemberRole;
  userRole: UserRole;
  isExternal: boolean;
  chatMutedUntil?: string | null;
  joinedAt: string;
}

export interface ConversationSummaryDTO {
  id: string;
  type: ConversationType;
  title: string;
  description: string | null;
  avatarUrl: string | null;
  tags: string[];
  isBroadcast: boolean;
  isPublic: boolean;
  commentsEnabled?: boolean;
  isExternalAllowed: boolean;
  hasExternalMember: boolean;
  hasExternalParticipants?: boolean;
  myRole: MemberRole | null;
  myChatMutedUntil?: string | null;
  memberCount: number;
  isPinned: boolean;
  pinOrder: number | null;
  unreadCount: number;
  mutedUntil?: string | null;
  isArchived?: boolean;
  markedUnread?: boolean;
  peerLastReadAt?: string | null;
  peerUserId?: string | null;
  peerUser: PublicUser | null;
  lastMessage: {
    id: string;
    senderName: string;
    content: string;
    type: MessageType;
    createdAt: string;
  } | null;
  createdAt: string;
}

export interface ConversationTypingEventDTO {
  conversationId: string;
  userId: string;
  displayName: string;
  isTyping: boolean;
}

export interface ConversationReadEventDTO {
  conversationId: string;
  userId: string;
  lastReadAt: string;
}

export interface ExternalInviteDTO {
  id: string;
  token: string;
  invitePath: string;
  label: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface MediaLibraryItemDTO {
  id: string;
  kind: MediaLibraryKind;
  packName: string;
  title: string;
  url: string;
  mimeType: string;
  isBuiltIn: boolean;
}

export interface CallInviteDTO {
  id: string;
  callSessionId: string;
  inviterId: string;
  inviterName: string;
  inviteeId: string;
  inviteeName: string;
  inviteeEmail: string | null;
  withVideo: boolean;
  status: CallInviteStatus;
  createdAt: string;
  respondedAt: string | null;
}

export interface IncomingCallPayload {
  callId: string;
  conversationId: string;
  conversationTitle: string;
  callerName: string;
  callerId: string;
  callerAvatarUrl?: string | null;
  withVideo: boolean;
  callKind?: CallKind;
  inviteId?: string | null;
  isCallWaiting?: boolean;
}

export interface DirectCallDTO {
  callId: string;
  conversationId: string;
  conversationTitle: string;
  callerId: string;
  callerName: string;
  callerAvatarUrl?: string | null;
  withVideo: boolean;
  status: CallStatus;
  createdAt: string;
  callKind?: CallKind;
  inviteId?: string | null;
  isCallWaiting?: boolean;
}

export interface MuteConversationMemberInput {
  durationMinutes?: number;
  forever?: boolean;
  unmute?: boolean;
}

export interface UpdateConversationInput {
  title?: string;
  description?: string | null;
  tags?: string[];
  isBroadcast?: boolean;
  isPublic?: boolean;
  commentsEnabled?: boolean;
}

export interface UpdateConversationPreferencesInput {
  mutedUntil?: string | null;
  isArchived?: boolean;
  markedUnread?: boolean;
}

export interface ChatFolderDTO {
  id: string;
  name: string;
  icon: ChatFolderIcon;
  position: number;
  includeTypes: ChatFolderConversationType[];
  conversationIds: string[];
  unreadCount?: number;
  createdAt: string;
  updatedAt: string;
}

// --- API Client DTOs (moved from apps/web/src/api.ts) ---

export interface GlobalSearchMessageDTO extends ChatMessageDTO {
  conversationTitle: string;
  conversationType: ConversationType;
}

export interface MessagesAroundResponseDTO {
  messages: ChatMessageDTO[];
  anchorMessageId: string;
  hasMoreOlder: boolean;
  hasMoreNewer: boolean;
  olderCursor: string | null;
  newerCursor: string | null;
}

export interface ConversationAttachmentItemDTO extends AttachmentDTO {
  senderId: string | null;
  senderName: string;
  createdAt: string;
}

export interface ConversationLinkItemDTO {
  id: string;
  messageId: string;
  urls: string[];
  linkPreviews: LinkPreviewDTO[];
  content: string;
  senderId: string | null;
  senderName: string;
  createdAt: string;
}

export type ConversationAttachmentsResponseDTO =
  | { kind: "media" | "files"; items: ConversationAttachmentItemDTO[] }
  | { kind: "links"; items: ConversationLinkItemDTO[] };

export interface UploadMessageAttachmentsOptions {
  caption?: string;
  replyToId?: string;
  threadRootId?: string;
  isVoice?: boolean;
  durationSec?: number;
  waveform?: number[];
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}

export type UploadFilePart = Blob | { uri: string; name: string; type: string };

export interface StagedAttachmentDTO {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
}

export interface OAuthPresetDTO {
  id: OAuthProviderPreset;
  label: string;
  description: string;
  apiProtocol: OAuthApiProtocol;
  authorizeUrl: string;
  tokenUrl: string;
  apiBaseUrl: string;
  defaultScopes: string;
  defaultModel: string;
}

export interface AiClientSettingsDTO {
  agentName: string;
  wakeWords: string[];
  clientSttDefault: ClientSttMode;
  clientWhisperModel: string;
  serverSttEngine?: ServerSttEngine;
  serverSttAvailable?: boolean;
  heartbeatIntervalSec: number;
  silenceWaitMs: number;
  ttsEngine: TtsEngine;
  ttsVoice?: string;
}

export interface RegisteredAgentDTO {
  id: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  defaultMode: AgentMode;
  enabled: boolean;
}

// --- AI Agent Connector Webhooks & Events ---

export interface RegisterAgentInput {
  slug: string;
  displayName: string;
  avatarUrl?: string;
  webhookUrl: string;
  webhookSecret: string;
  capabilities: AgentCapability[];
  defaultMode: AgentMode;
}

export interface AgentWebhookEnvelope<E extends string> {
  event: E;
  timestamp: string;
  conversationId: string;
}

export interface AgentMeetingWebhookEnvelope<E extends string> extends AgentWebhookEnvelope<E> {
  meetingId: string;
}

export interface AgentSessionWebhookEnvelope<E extends string>
  extends AgentMeetingWebhookEnvelope<E> {
  sessionId: string;
}

export interface AgentSessionRequestedWebhook
  extends AgentSessionWebhookEnvelope<"agent.session.requested"> {
  mode: AgentMode;
  livekit: {
    url: string;
    roomName: string;
    token: string;
    identity: string;
  };
  api: {
    baseUrl: string;
    bearerToken: string;
  };
}

export interface AgentSessionTerminatedWebhook
  extends AgentSessionWebhookEnvelope<"agent.session.terminated"> {
  reason: "host_removed" | "meeting_ended";
}

export interface AgentRecordingReadyWebhook
  extends AgentMeetingWebhookEnvelope<"recording.ready"> {
  recordingId: string;
  mode: RecordingMode;
  s3Key: string;
  sizeBytes: number | null;
  durationSec: number | null;
  downloadUrl: string;
  expiresAt: string;
}

export interface AgentCallEndedWebhook extends AgentMeetingWebhookEnvelope<"call.ended"> {
  title: string;
  reason: "host_ended" | "room_finished" | "call_ended";
  startedAt: string;
  endedAt: string;
  durationSec: number;
  recordingCount: number;
}

export interface AgentTranscriptUtteranceWebhook
  extends AgentSessionWebhookEnvelope<"transcript.utterance"> {
  priority: "direct" | "normal";
  speakerTier?: SpeakerPrivilegeTier;
  utterance: TranscriptUtteranceDTO;
  /** Optional buffered normal utterances flushed alongside a Priority-1 direct command */
  contextUtterances?: TranscriptUtteranceDTO[];
}

export interface AgentTranscriptUtteranceBatchWebhook
  extends AgentSessionWebhookEnvelope<"transcript.utterance_batch"> {
  utterances: TranscriptUtteranceDTO[];
}

export interface AgentFloorUpdateWebhook
  extends AgentSessionWebhookEnvelope<"room.floor_updated"> {
  speakingIdentities: string[];
  bargeIn: boolean;
  bargeInBy?: string | null;
  /** True for explicit user/host stop button; false/omitted for automatic voice activity barge-in */
  force?: boolean;
}

export interface AgentModeChangedWebhook
  extends AgentSessionWebhookEnvelope<"agent.mode.changed"> {
  mode: AgentMode;
}

export interface AgentChatMentionRecentMessageDTO {
  id: string;
  senderName: string;
  senderRole: UserRole;
  type: MessageType;
  content: string;
  createdAt: string;
}

export interface AgentChatMentionWebhook extends AgentWebhookEnvelope<"chat.mention"> {
  messageId: string;
  conversationType: ConversationType;
  conversationTitle: string;
  prompt: string;
  rawContent: string;
  requester: {
    userId: string;
    displayName: string;
    role: UserRole;
    tier: SpeakerPrivilegeTier;
  };
  canAccessMeetingTranscript?: boolean;
  recentMessages: AgentChatMentionRecentMessageDTO[];
  api: {
    baseUrl: string;
    bearerToken: string;
  };
}

export type AgentWebhookPayload =
  | AgentSessionRequestedWebhook
  | AgentSessionTerminatedWebhook
  | AgentCallEndedWebhook
  | AgentRecordingReadyWebhook
  | AgentTranscriptUtteranceWebhook
  | AgentTranscriptUtteranceBatchWebhook
  | AgentFloorUpdateWebhook
  | AgentModeChangedWebhook
  | AgentChatMentionWebhook;

// --- Realtime Socket.IO Events ---

export interface ServerToClientEvents {
  "message:new": (message: ChatMessageDTO) => void;
  "message:updated": (message: ChatMessageDTO) => void;
  "message:deleted": (payload: {
    conversationId: string;
    messageId: string;
    deletedAt: string;
    threadRootId?: string | null;
  }) => void;
  "message:bulk_deleted": (payload: {
    conversationId: string;
    messageIds: string[];
    deletedAt: string;
    threadRootId?: string | null;
  }) => void;
  "thread:updated": (payload: {
    conversationId: string;
    rootMessageId: string;
    commentCount: number;
    lastCommentAt: string | null;
    recentCommentAuthors: ThreadCommentAuthorDTO[];
  }) => void;
  "message:reaction": (payload: {
    conversationId: string;
    messageId: string;
    reactions: ReactionSummaryDTO[];
  }) => void;
  "message:pinned": (payload: {
    conversationId: string;
    messageId: string;
    pinnedAt: string | null;
    scope?: PinScope;
  }) => void;
  "poll:updated": (payload: { conversationId: string; poll: PollDTO }) => void;
  "scheduled:updated": (payload: { conversationId: string }) => void;
  "meeting:recording": (payload: {
    meetingId: string;
    recordingId: string | null;
    mode?: RecordingMode | null;
    layout?: RecordingLayout | null;
    status: string;
  }) => void;
  "meeting:agent_status": (payload: {
    meetingId: string;
    sessionId: string;
    agentId: string;
    displayName: string;
    mode: AgentMode;
    status: AgentSessionStatus;
    detail?: string | null;
  }) => void;
  "meeting:transcript_segment": (payload: TranscriptUtteranceDTO) => void;
  "meeting:agent_speech": (payload: AgentSpeechEventDTO) => void;
  "meeting:agent_speech_cancel": (payload: {
    meetingId: string;
    sessionId: string;
    speechId?: string | null;
    reason: "barge_in" | "host_stopped" | "disconnected";
    interruptedBy?: string | null;
  }) => void;
  "meeting:agent_heartbeat": (payload: AgentHeartbeatEventDTO) => void;
  "meeting:agent_tool_log": (payload: AgentToolExecutionDTO) => void;
  "meeting:agent_tool_progress": (payload: AgentToolProgressEventDTO) => void;
  "meeting:agent_insights": (payload: MeetingAgentInsightsEventDTO) => void;
  "meeting:room_updated": (payload: {
    meetingId: string;
    title: string;
    lobbyEnabled: boolean;
    allowExternalGuests: boolean;
    breakoutRoomsEnabled?: boolean;
    status: CallStatus;
  }) => void;
  "meeting:breakout_state": (payload: {
    meetingId: string;
    breakoutRoomsEnabled: boolean;
    session: BreakoutSessionPublicDTO | null;
  }) => void;
  "meeting:breakout_move": (payload: {
    meetingId: string;
    moves: Array<{
      targetIdentity: string;
      targetRoomId: string | null;
      targetRoomName: string;
    }>;
    autoMove: boolean;
    reason: "opened" | "reassigned" | "room_deleted" | "closed";
  }) => void;
  "meeting:breakout_broadcast": (payload: {
    meetingId: string;
    broadcast: BreakoutBroadcastDTO;
  }) => void;
  "meeting:breakout_help_requested": (payload: {
    meetingId: string;
    request: BreakoutHelpRequestDTO;
  }) => void;
  "meeting:breakout_help_resolved": (payload: {
    meetingId: string;
    requestId: string;
    roomId: string;
    resolvedByName: string;
  }) => void;
  "meeting:lobby_request": (payload: LobbyRequestDTO) => void;
  "meeting:lobby_resolved": (payload: {
    meetingId: string;
    requestId: string;
    status: "admitted" | "rejected";
  }) => void;
  "lobby:admitted": (payload: JoinMeetingResponse) => void;
  "lobby:rejected": (payload: { requestId: string; reason: string }) => void;
  "call:incoming": (payload: IncomingCallPayload) => void;
  "call:accepted": (payload: {
    callId: string;
    conversationId: string;
    acceptedByName: string;
  }) => void;
  "call:answered_elsewhere": (payload: { callId: string }) => void;
  "call:ended": (payload: { callId: string; reason: string }) => void;
  "call:invite_updated": (payload: {
    callSessionId: string;
    invite: CallInviteDTO;
  }) => void;
  "conversation:updated": (payload: { conversationId: string }) => void;
  "conversation:members_updated": (payload: {
    conversationId: string;
    action?: "added" | "removed" | "role_changed" | "joined" | "mute_changed";
    userIds?: string[];
  }) => void;
  "meeting:participants_updated": (payload: {
    meetingId: string;
    participants: MeetingParticipantDTO[];
  }) => void;
  "meeting:moderated": (payload: {
    meetingId: string;
    action:
      | "mute_participant"
      | "mute_video"
      | "mute_all"
      | "kick_participant"
      | "role_changed"
      | "set_participant_mic_volume"
      | "set_all_mic_volume";
    actorName: string;
    actorIdentity?: string | null;
    targetIdentity?: string | null;
    targetUserId?: string | null;
    newRole?: MeetingParticipantRole | null;
    volumePercent?: number | null;
    excludeIdentities?: string[];
  }) => void;
  "conversation:typing": (payload: ConversationTypingEventDTO) => void;
  "conversation:read": (payload: ConversationReadEventDTO) => void;
  "presence:update": (payload: UserPresenceDTO) => void;
  "user:profile_updated": (payload: PublicUser) => void;
  "conversation:message_notify": (payload: {
    conversationId: string;
    conversationTitle: string;
    conversationType: ConversationType;
    messageId: string;
    senderId: string | null;
    senderName: string;
    preview: string;
    createdAt: string;
  }) => void;
  "folders:updated": (payload: Record<string, never>) => void;
  "meeting:updated": (payload: { meetingId: string }) => void;
  "meeting:deleted": (payload: { meetingId: string }) => void;
  "exchange:updated": (payload: { scope: "calendar" | "mail" | "account" }) => void;
  "user:notification": (payload: UserNotificationItem) => void;
}

export interface ClientToServerEvents {
  "conversation:join": (conversationId: string) => void;
  "conversation:leave": (conversationId: string) => void;
  "typing:start": (payload: { conversationId: string } | string) => void;
  "typing:stop": (payload: { conversationId: string } | string) => void;
  "call:join": (callSessionId: string) => void;
  "call:leave": (callSessionId: string) => void;
  "meeting:join_host": (meetingId: string) => void;
  "meeting:leave_host": (meetingId: string) => void;
  "lobby:watch": (payload: { requestId: string; waitingToken: string }) => void;
}

// --- Exchange (EWS), Mail & Scheduling ---

export interface ExchangeMailSettingsDTO {
  groupByConversation: boolean;
  defaultReplyAction: "reply" | "reply_all";
  includeQuoteOnReply: boolean;
  collapseQuotedText: boolean;
  defaultComposeFormat: "html" | "text";
  autoLoadExternalImages: boolean;
  readerTheme: "light" | "dark";
  markReadOnOpen: boolean;
  signatureEnabled: boolean;
  signatureText: string;
}

export interface ConnectExchangeInput {
  ewsUrl: string;
  email: string;
  username: string;
  password?: string;
  authType: ExchangeAuthType;
  allowSelfSignedTls: boolean;
  syncCalendarEnabled: boolean;
  pushMeetingsEnabled: boolean;
  syncMailEnabled: boolean;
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
}

export interface ExchangeAccountDTO {
  id: string;
  ewsUrl: string;
  email: string;
  username: string;
  authType: ExchangeAuthType;
  allowSelfSignedTls: boolean;
  syncCalendarEnabled: boolean;
  pushMeetingsEnabled: boolean;
  syncMailEnabled: boolean;
  mailSettings: ExchangeMailSettingsDTO;
  status: ExchangeAccountStatus;
  lastError: string | null;
  lastCalendarSyncAt: string | null;
  lastMailSyncAt: string | null;
  updatedAt: string;
}

export interface ExchangeCalendarAttendeeDTO {
  name: string;
  email: string;
  responseType?: string;
}

export interface ExchangeExternalEventDTO {
  id: string;
  ewsItemId: string;
  subject: string;
  bodyPreview: string | null;
  location: string | null;
  organizerName: string | null;
  organizerEmail: string | null;
  startAt: string;
  endAt: string;
  isAllDay: boolean;
  isRecurring: boolean;
  isCancelled: boolean;
  myResponseType: string | null;
  attendees: ExchangeCalendarAttendeeDTO[];
}

export interface ExchangeEmailAddressDTO {
  name: string;
  email: string;
}

export interface ExchangeContactDTO {
  email: string;
  displayName: string;
  jobTitle: string | null;
  department: string | null;
  company: string | null;
  mailboxType: string | null;
  source: "exchange_gal" | "exchange_contacts" | "exchange_recent";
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
  toRecipients: ExchangeEmailAddressDTO[];
  ccRecipients: ExchangeEmailAddressDTO[];
  bccRecipients: ExchangeEmailAddressDTO[];
  bodyPreview: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  importance: ExchangeMailImportance;
  isRead: boolean;
  hasAttachments: boolean;
  attachments: ExchangeMailAttachmentDTO[];
  receivedAt: string;
}

export interface CalendarFeedInfoDTO {
  token: string;
  httpsUrl: string;
  webcalUrl: string;
  rotatedAt: string;
}

export interface AvailabilityBlockDTO {
  startAt: string;
  endAt: string;
  busyType: AvailabilityBusyType;
  source: AvailabilitySource;
  subject: string | null;
  location: string | null;
  isPrivate: boolean;
  meetingId: string | null;
}

export interface WorkingHoursDTO {
  daysOfWeek: number[];
  startMinutes: number;
  endMinutes: number;
  timezone: string;
}

export interface AttendeeAvailabilityDTO {
  key: string;
  userId: string | null;
  email: string | null;
  displayName: string;
  isOrganizer: boolean;
  isExternalMailbox: boolean;
  sourceFlags: {
    lsm: boolean;
    exchangeEws: boolean;
    exchangeCache: boolean;
  };
  ewsError: string | null;
  workingHours: WorkingHoursDTO;
  blocks: AvailabilityBlockDTO[];
  selectedSlotStatus: AvailabilityBusyType;
}

export interface SuggestedTimeSlotDTO {
  startAt: string;
  endAt: string;
  availableCount: number;
  totalCount: number;
  conflictAttendees: Array<{
    key: string;
    displayName: string;
    busyType: AvailabilityBusyType;
  }>;
  allFree: boolean;
  withinWorkingHours: boolean;
  score: number;
}

export interface CalendarAvailabilityQueryInput {
  from: string;
  to: string;
  userIds: string[];
  emails: string[];
  includeOrganizer: boolean;
  durationMinutes: number;
  slotStepMinutes: 15 | 30 | 60;
  timezone: string;
  proposedStartAt?: string | null;
  excludeMeetingId?: string | null;
  excludeOccurrenceStartAt?: string | null;
  forceRefresh: boolean;
}

export interface CalendarAvailabilityResponseDTO {
  from: string;
  to: string;
  timezone: string;
  exchangeConnected: boolean;
  ewsUsed: boolean;
  ewsWarning: string | null;
  fetchedAt: string;
  attendees: AttendeeAvailabilityDTO[];
  suggestedSlots: SuggestedTimeSlotDTO[];
  proposedSummary: {
    startAt: string;
    endAt: string;
    allFree: boolean;
    freeCount: number;
    conflictCount: number;
    tentativeCount: number;
    noDataCount: number;
    totalCount: number;
  } | null;
}

export interface AiMeetingDraftStateInput {
  title?: string;
  description?: string;
  dateStr?: string;
  timeStr?: string;
  durationMinutes?: number;
  participantIds?: string[];
  moderatorUserIds?: string[];
  externalAttendeeEmails?: string[];
  matchedTags?: string[];
  recurrence?: MeetingRecurrenceRule | null;
  allowExternalGuests?: boolean;
}

export interface AiMeetingDraftHistoryItem {
  role: "user" | "assistant";
  text: string;
}

export interface AiMeetingDraftRequestInput {
  prompt: string;
  timezone: string;
  referenceNowIso?: string;
  preferFreeSlot: boolean;
  currentDraft?: AiMeetingDraftStateInput | null;
  history?: AiMeetingDraftHistoryItem[];
}

export interface AiMeetingDraftPayloadDTO {
  title: string;
  description: string;
  dateStr: string;
  timeStr: string;
  startAt: string;
  durationMinutes: number;
  timezone: string;
  participantIds: string[];
  externalAttendeeEmails: string[];
  matchedTags: string[];
  recurrence: MeetingRecurrenceRule | null;
  allowExternalGuests: boolean;
}

export interface AiMeetingDraftResponseDTO {
  draft: AiMeetingDraftPayloadDTO;
  unresolvedMentions: string[];
  slotAdjustedForConflict: boolean;
  timeExplicit: boolean;
  reasoning: string;
  changesSummary?: string[];
  searchedDateRange?: { fromDateStr: string; toDateStr: string } | null;
  candidateSlots?: SuggestedTimeSlotDTO[];
  provider: string;
  model: string;
  latencyMs: number;
  availability: CalendarAvailabilityResponseDTO | null;
}

// --- Web Push Notifications ---

export interface UpdatePushPreferencesInput {
  deviceLabel?: string;
  notifyMessages?: boolean;
  notifyCalls?: boolean;
  notifyMail?: boolean;
  privacyHideContent?: boolean;
}

export interface UpsertPushSubscriptionInput extends UpdatePushPreferencesInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface PushSubscriptionDTO {
  id: string;
  endpoint: string;
  deviceLabel: string;
  userAgent: string | null;
  notifyMessages: boolean;
  notifyCalls: boolean;
  notifyMail: boolean;
  privacyHideContent: boolean;
  createdAt: string;
  updatedAt: string;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
}

export interface PushPublicConfigDTO {
  enabled: boolean;
  publicKey: string | null;
}

export type PushNotificationKind =
  | "incoming_call"
  | "call_ended"
  | "call_missed"
  | "message"
  | "mail"
  | "test";

export interface PushNotificationPayloadDTO {
  type: PushNotificationKind;
  title: string;
  body: string;
  tag: string;
  url: string;
  renotify?: boolean;
  requireInteraction?: boolean;
  callId?: string;
  conversationId?: string;
  callerName?: string;
  withVideo?: boolean;
  timestamp: string;
}

// --- Admin, Device Tokens & Releases ---

export interface AdminUpdateUserInput {
  role?: "admin" | "employee" | "guest";
  isBlocked?: boolean;
  blockedReason?: string | null;
  storageQuotaMb?: number | null;
  tags?: string[];
}

export interface UpdateSystemSettingsInput {
  maxAttachmentMb?: number;
  defaultUserStorageQuotaMb?: number;
  globalStorageQuotaGb?: number;
  allowAudioVideoRecording?: boolean;
  maxRecordingDurationMinutes?: number;
}

export interface AdminUpdateAgentInput {
  displayName?: string;
  webhookUrl?: string;
  webhookSecret?: string;
  capabilities?: AgentCapability[];
  defaultMode?: AgentMode;
  enabled?: boolean;
}

export interface SystemSettingsDTO {
  maxAttachmentMb: number;
  defaultUserStorageQuotaMb: number;
  globalStorageQuotaGb: number;
  allowAudioVideoRecording: boolean;
  maxRecordingDurationMinutes: number;
  updatedAt: string;
}

export interface AdminUserDTO extends PublicUser {
  isBlocked: boolean;
  blockedAt: string | null;
  blockedReason: string | null;
  storageQuotaMb: number | null;
  effectiveQuotaMb: number;
  attachmentsBytes: number;
  recordingsBytes: number;
  totalStorageBytes: number;
  createdAt: string;
}

export interface AdminOverviewDTO {
  users: {
    total: number;
    admins: number;
    employees: number;
    guests: number;
    blocked: number;
  };
  meetings: {
    total: number;
    active: number;
    recordingsTotal: number;
    recordingsCompleted: number;
  };
  storage: {
    attachmentsBytes: number;
    recordingsBytes: number;
    totalBytes: number;
    globalQuotaBytes: number;
  };
  webhooks: {
    total: number;
    delivered: number;
    pending: number;
    failed: number;
  };
  settings: SystemSettingsDTO;
}

export interface AuditLogDTO {
  id: string;
  actorId: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface AdminAgentDTO {
  id: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  webhookUrl: string;
  capabilities: AgentCapability[];
  defaultMode: AgentMode;
  enabled: boolean;
  createdAt: string;
}

export interface WebhookDeliveryDTO {
  id: string;
  agentId: string;
  agentName: string;
  callSessionId: string | null;
  event: string;
  pathSuffix: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  maxAttempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  nextRetryAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export interface RegisterDeviceTokenInput {
  platform: DevicePlatform;
  token: string;
  deviceLabel?: string;
  appVersion?: string;
}

export interface DeleteDeviceTokenInput {
  token?: string;
  id?: string;
}

export interface DeviceTokenDTO {
  id: string;
  platform: DevicePlatform;
  token: string;
  deviceLabel: string;
  appVersion: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateClientReleaseInput {
  isActive?: boolean;
  mandatory?: boolean;
  minSupportedVersion?: string | null;
  releaseNotes?: string;
}

export interface ClientReleaseDTO {
  id: string;
  platform: ClientReleasePlatform;
  channel: ClientReleaseChannel;
  version: string;
  versionCode: number;
  minSupportedVersion: string | null;
  mandatory: boolean;
  releaseNotes: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  sha512Base64: string;
  contentType: string;
  isActive: boolean;
  downloadUrl: string;
  publishedById: string | null;
  publishedByName: string | null;
  createdAt: string;
}

export interface UpdateCheckResponseDTO {
  updateAvailable: boolean;
  mandatory: boolean;
  currentVersion: string;
  currentBuild?: number;
  latest: ClientReleaseDTO | null;
}

export interface LatestClientReleasesDTO {
  channel: ClientReleaseChannel;
  releases: ClientReleaseDTO[];
}

// --- AI Agent Transcripts, Floor, Config, Pool & Analytics ---

export interface SubmitTranscriptAudioChunkInput {
  audioBase64: string;
  mimeType: string;
  language: string;
  startedAt?: string;
  endedAt?: string;
  source: "server_stt" | "client_mobile";
  forceDirect?: boolean;
}

export interface SubmitTranscriptUtteranceInput {
  text: string;
  isFinal: boolean;
  source: TranscriptSource;
  language: string;
  confidence?: number | null;
  startedAt?: string;
  endedAt?: string;
  clientSegmentId?: string;
  forceDirect?: boolean;
}

export interface TranscriptUtteranceDTO {
  id: string;
  meetingId: string;
  conversationId: string;
  speakerId: string | null;
  speakerIdentity: string;
  speakerName: string;
  speakerTier?: SpeakerPrivilegeTier;
  text: string;
  isFinal: boolean;
  source: TranscriptSource;
  language: string;
  confidence: number | null;
  wakeWordDetected: boolean;
  wakeCommand: string | null;
  startedAt: string;
  endedAt: string;
  createdAt: string;
}

export interface RoomFloorUpdateInput {
  speakingIdentities: string[];
  bargeIn: boolean;
}

export interface AgentSpeechEventDTO {
  meetingId: string;
  sessionId: string;
  speechId: string;
  agentName: string;
  text: string;
  chatMessageId: string | null;
  priority: AgentSpeechPriority;
  ttsEngine: TtsEngine;
  deliveredViaLivekit?: boolean;
  audioBase64: string | null;
  audioMimeType: string | null;
  replyToSpeaker: string | null;
  createdAt: string;
}

export interface AgentToolExecutionDTO {
  id: string;
  meetingId: string | null;
  sessionId: string | null;
  toolName: string;
  provider: AgentToolProvider;
  status: "ok" | "error";
  summary: string;
  url: string | null;
  createdAt: string;
}

export interface AgentHeartbeatEventDTO {
  meetingId: string;
  sessionId: string;
  agentName: string;
  tickNumber: number;
  summary: string;
  decision: AgentHeartbeatDecision;
  confidence: number;
  reason: string;
  activeSpeakers: string[];
  utteranceCount: number;
  toolCallsCount: number;
  timestamp: string;
}

export interface AgentToolProgressEventDTO {
  callSessionId: string;
  toolName: string;
  provider: string;
  label: string;
  status: "running" | "done" | "error";
}

export interface MeetingActionItemDTO {
  id: string;
  text: string;
  assigneeName?: string | null;
  dueDate?: string | null;
  status: MeetingActionItemStatus;
  jiraKey?: string | null;
  jiraUrl?: string | null;
}

export interface MeetingAiInsightsDTO {
  summary: string;
  decisions: string[];
  actionItems: MeetingActionItemDTO[];
  openQuestions: string[];
  updatedAt: string;
}

export interface MeetingAgentInsightsEventDTO {
  meetingId: string;
  insights: MeetingAiInsightsDTO;
}

export interface SpeakerTalkTimeDTO {
  speakerIdentity: string;
  speakerName: string;
  speakerTier: string;
  utteranceCount: number;
  estimatedSeconds: number;
  sharePct: number;
}

export interface MeetingInsightsResponseDTO {
  insights: MeetingAiInsightsDTO | null;
  talkTime: SpeakerTalkTimeDTO[];
}

export interface MeetingCatchUpResponseDTO {
  summary: string;
  keyPoints: string[];
  decisions: string[];
  actionItems: MeetingActionItemDTO[];
  generatedAt: string;
}

export interface CreateJiraFromActionItemInput {
  projectKey?: string;
  issueType?: string;
  summary?: string;
  description?: string;
}

export interface AgentWorkerMeetingDTO {
  sessionId: string;
  meetingId: string;
  mode: AgentMode;
  status: AgentSessionStatus;
  utterances: number;
  heartbeatTick: number;
  toolCallsCount: number;
}

export interface AgentWorkerStatusDTO {
  workerId: string;
  pid: number | null;
  status: "starting" | "ready" | "busy" | "draining" | "crashed";
  activeSessions: number;
  maxSessions: number;
  memoryRssMb: number;
  uptimeSec: number;
  idleSec: number;
  totalHandledSessions: number;
  meetings: AgentWorkerMeetingDTO[];
  startedAt: string;
}

export interface AgentPoolEventDTO {
  timestamp: string;
  action: "scale_up" | "scale_down" | "manual_scale" | "worker_restart" | "drain";
  fromWorkers: number;
  toWorkers: number;
  reason: string;
}

export interface AgentPoolStatusDTO {
  available: boolean;
  service: string;
  poolMode: AgentPoolMode;
  minWorkers: number;
  maxWorkers: number;
  desiredWorkers: number;
  maxSessionsPerWorker: number;
  scaleUpUtilizationPct: number;
  scaleDownIdleSec: number;
  maxConcurrentPostProcess: number;
  activeWorkers: number;
  totalActiveSessions: number;
  totalCapacity: number;
  utilizationPct: number;
  totalMemoryRssMb: number;
  activePostProcessJobs: number;
  workers: AgentWorkerStatusDTO[];
  recentEvents: AgentPoolEventDTO[];
  error?: string;
}

export interface ScaleAgentPoolInput {
  action: "set_desired" | "scale_up" | "scale_down" | "drain_worker";
  desiredWorkers?: number;
  workerId?: string;
}

export interface GlossaryEntryDTO {
  term: string;
  aliases: string[];
  spokenForm?: string;
  description?: string;
}
export type GlossaryEntry = GlossaryEntryDTO;

export interface AiAgentSharedConfigFields {
  agentName: string;
  wakeWords: string[];
  heartbeatIntervalSec: number;
  proactiveConfidenceThreshold: number;
  silenceWaitMs: number;
  maxSilenceWaitMs: number;
  postProcessOnlyIfRecorded: boolean;
  systemPromptExtra: string;
  glossary: GlossaryEntryDTO[];

  llmProvider: LlmProviderType;
  llmBaseUrl: string;
  llmModel: string;
  llmFastModel: string;
  llmFallbackModels: string[];
  llmTemperature: number;
  llmCustomHeaders: Record<string, string>;

  openRouterSiteUrl: string;
  openRouterAppName: string;

  modelProxyUrl: string;
  modelProxyProfile: string;
  modelProxyProviderHeader: string;

  oauthPreset: OAuthProviderPreset;
  oauthApiProtocol: OAuthApiProtocol;
  oauthAuthorizeUrl: string;
  oauthTokenUrl: string;
  oauthApiBaseUrl: string;
  oauthClientId: string;
  oauthScopes: string;
  oauthAccountLabel: string;

  clientSttDefault: ClientSttMode;
  clientWhisperModel: string;
  serverSttEngine: ServerSttEngine;
  serverSttUrl: string;
  serverSttModel: string;
  whisperCppBinPath: string;
  whisperCppModelPath: string;

  ttsEngine: TtsEngine;
  piperBinPath: string;
  piperModelPath: string;
  ttsApiUrl: string;
  ttsModel: string;
  ttsVoice: string;
  ttsSpeed: number;

  jiraEnabled: boolean;
  jiraDeployment: AtlassianDeployment;
  jiraBaseUrl: string;
  jiraAuthType: AtlassianAuthType;
  jiraEmailOrUsername: string;
  jiraDefaultProjectKey: string;
  jiraDefaultIssueType: string;
  jiraAllowSelfSignedTls: boolean;

  confluenceEnabled: boolean;
  confluenceDeployment: AtlassianDeployment;
  confluenceBaseUrl: string;
  confluenceAuthType: AtlassianAuthType;
  confluenceEmailOrUsername: string;
  confluenceDefaultSpaceKey: string;
  confluenceAllowSelfSignedTls: boolean;

  webSearchEnabled: boolean;
  webFetchEnabled: boolean;
  webSearchProvider: WebSearchProvider;
  webSearchBaseUrl: string;
  webSearchMaxResults: number;

  poolMode: AgentPoolMode;
  poolMinWorkers: number;
  poolMaxWorkers: number;
  poolDesiredWorkers: number;
  poolMaxSessionsPerWorker: number;
  poolScaleUpUtilizationPct: number;
  poolScaleDownIdleSec: number;
  poolMaxConcurrentPostProcess: number;
}

export interface AiAgentSecretFields {
  llmApiKey: string | null;
  modelProxyApiKey: string | null;
  oauthClientSecret: string | null;
  serverSttApiKey: string | null;
  ttsApiKey: string | null;
  jiraToken: string | null;
  confluenceToken: string | null;
  webSearchApiKey: string | null;
}

export interface UpdateAiAgentConfigInput
  extends Partial<AiAgentSharedConfigFields>,
    Partial<AiAgentSecretFields> {}

export interface AiAgentPublicConfigDTO extends AiAgentSharedConfigFields {
  hasLlmApiKey: boolean;
  hasModelProxyApiKey: boolean;
  hasOauthClientSecret: boolean;
  oauthConnected: boolean;
  oauthExpiresAt: string | null;
  hasServerSttApiKey: boolean;
  hasTtsApiKey: boolean;
  hasJiraToken: boolean;
  hasConfluenceToken: boolean;
  hasWebSearchApiKey: boolean;
  updatedAt: string;
}

export interface AiAgentRuntimeConfigDTO extends AiAgentPublicConfigDTO, AiAgentSecretFields {
  oauthAccessToken: string | null;
  oauthRefreshToken: string | null;
}

export interface OAuthExchangeInput {
  code?: string;
  state?: string;
  directAccessToken?: string;
  directRefreshToken?: string;
  expiresInSec?: number;
  accountLabel?: string;
}

export interface ConnectorScheduleItemDTO {
  id: string;
  source: "lsm" | "exchange";
  title: string;
  startAt: string;
  endAt: string;
  isAllDay: boolean;
  isRecurring: boolean;
  location: string | null;
  organizerName: string | null;
  status: string | null;
  meetingId: string | null;
  inviteSlug: string | null;
  url: string | null;
}

export interface ConnectorCalendarScheduleResponseDTO {
  from: string;
  to: string;
  timezone: string;
  userId: string;
  userName: string;
  items: ConnectorScheduleItemDTO[];
  lsmEventsCount: number;
  exchangeEventsCount: number;
}

export interface AiAgentUsageTotalsDTO {
  totalCostUsd: number;
  llmCostUsd: number;
  sttCostUsd: number;
  ttsCostUsd: number;
  totalRequests: number;
  errorRequests: number;
  freeRequests: number;
  paidRequests: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalAudioSec: number;
  totalTtsChars: number;
  avgLatencyMs: number;
}

export interface AiAgentUsageByDayDTO {
  date: string;
  costUsd: number;
  requests: number;
  totalTokens: number;
}

export interface AiAgentUsageByModelDTO {
  serviceType: AiUsageServiceType;
  provider: string;
  model: string;
  requests: number;
  errorRequests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  audioSec: number;
  ttsChars: number;
  costUsd: number;
  avgLatencyMs: number;
  costSource: AiUsageCostSource;
}

export interface AiAgentUsageByOperationDTO {
  operation: AiUsageOperation;
  requests: number;
  totalTokens: number;
  costUsd: number;
}

export interface AiAgentUsageByMeetingDTO {
  callSessionId: string;
  title: string;
  requests: number;
  totalTokens: number;
  costUsd: number;
  lastAt: string;
}

export interface AiAgentUsageRecentItemDTO {
  id: string;
  serviceType: AiUsageServiceType;
  operation: AiUsageOperation;
  provider: string;
  model: string;
  status: "ok" | "error";
  callSessionId: string | null;
  meetingTitle: string | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  audioDurationMs: number;
  charactersCount: number;
  latencyMs: number;
  costUsd: number;
  costSource: AiUsageCostSource;
  createdAt: string;
}

export interface AiAgentUsageStatsDTO {
  range: AiUsageRange;
  from: string | null;
  to: string;
  totals: AiAgentUsageTotalsDTO;
  byDay: AiAgentUsageByDayDTO[];
  byModel: AiAgentUsageByModelDTO[];
  byOperation: AiAgentUsageByOperationDTO[];
  topMeetings: AiAgentUsageByMeetingDTO[];
  recent: AiAgentUsageRecentItemDTO[];
}

// --- User Notification Center ---

export interface UserNotificationItem {
  id: string;
  userId: string;
  type: UserNotificationType;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

export interface MarkNotificationsReadInput {
  ids?: string[];
  all?: boolean;
}

export interface NotificationsListResponseDTO {
  items: UserNotificationItem[];
  unreadCount: number;
}
