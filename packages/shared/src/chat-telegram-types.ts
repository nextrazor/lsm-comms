import type { ChatMessageDTO } from "./types.js";

// --- Group Topics (Forum Mode) ---
export interface ConversationTopicDTO {
  id: string;
  conversationId: string;
  title: string;
  iconEmoji: string;
  iconColor: string;
  isGeneral: boolean;
  isPinned: boolean;
  isClosed: boolean;
  createdById: string | null;
  unreadCount: number;
  mutedUntil?: string | null;
  messageCount: number;
  lastMessage: {
    id: string;
    senderName: string;
    senderRole?: string | null;
    content: string;
    type: ChatMessageDTO["type"];
    createdAt: string;
  } | null;
  lastMessageAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTopicInput {
  title: string;
  iconEmoji?: string;
  iconColor?: string;
}

export interface UpdateTopicInput {
  title?: string;
  iconEmoji?: string;
  iconColor?: string;
  isPinned?: boolean;
  isClosed?: boolean;
}

export interface UpdateTopicPreferencesInput {
  mutedUntil: string | null;
}

// --- Group & Channel Invite Links & Join Requests ---
export type JoinRequestStatus = "pending" | "approved" | "rejected";

export interface ConversationInviteLinkDTO {
  id: string;
  conversationId: string;
  code: string;
  invitePath: string;
  label: string | null;
  createdById: string | null;
  createdByName: string | null;
  requiresApproval: boolean;
  expiresAt: string | null;
  maxUses: number | null;
  useCount: number;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreateInviteLinkInput {
  label?: string | null;
  requiresApproval?: boolean;
  expiresInHours?: number | null;
  maxUses?: number | null;
}

export interface InviteLinkPreviewDTO {
  valid: boolean;
  reason?: string;
  code: string;
  conversationId: string | null;
  conversationTitle: string | null;
  conversationType: "group" | "channel" | null;
  description: string | null;
  avatarUrl: string | null;
  memberCount: number;
  requiresApproval: boolean;
  alreadyMember: boolean;
  pendingApproval: boolean;
  expiresAt: string | null;
}

export interface ConversationBanDTO {
  userId: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  bannedAt: string;
  bannedById: string | null;
  bannedByName: string | null;
}

export interface ConversationJoinRequestDTO {
  id: string;
  conversationId: string;
  inviteLinkId: string | null;
  userId: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  status: JoinRequestStatus;
  createdAt: string;
}

// --- Group Live Video Chats ---
export type GroupVideoChatStatus = "active" | "ended";

export interface GroupVideoChatParticipantDTO {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface ActiveGroupVideoChatDTO {
  id: string;
  conversationId: string;
  callSessionId: string;
  title: string;
  startedById: string | null;
  startedByName: string | null;
  withVideo: boolean;
  status: GroupVideoChatStatus;
  participantCount: number;
  participants: GroupVideoChatParticipantDTO[];
  startedAt: string;
}

export interface StartGroupVideoChatInput {
  title?: string;
  withVideo?: boolean;
  notifyMembers?: boolean;
}

// --- Chat Bots & Bot API ---
export type ChatBotKind = "builtin_ai" | "webhook" | "api";

export interface BotCommandDTO {
  command: string;
  description: string;
}

export interface ChatBotDTO {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  description: string | null;
  avatarUrl: string | null;
  kind: ChatBotKind;
  hasWebhook: boolean;
  webhookUrl: string | null;
  tokenPrefix: string | null;
  commands: BotCommandDTO[];
  isPublic: boolean;
  isEnabled: boolean;
  createdById: string | null;
  canManage: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationBotDTO {
  id: string;
  conversationId: string;
  botId: string;
  botUserId: string;
  username: string;
  displayName: string;
  description: string | null;
  avatarUrl: string | null;
  kind: ChatBotKind;
  hasWebhook?: boolean;
  commands: BotCommandDTO[];
  receiveAllMessages: boolean;
  canPost: boolean;
  isEnabled?: boolean;
  addedById: string | null;
  createdAt: string;
}

export interface CreateChatBotInput {
  username: string;
  displayName: string;
  description?: string | null;
  webhookUrl?: string | null;
  webhookSecret?: string | null;
  commands?: BotCommandDTO[];
  isPublic?: boolean;
}

export interface UpdateChatBotInput {
  displayName?: string;
  description?: string | null;
  webhookUrl?: string | null;
  webhookSecret?: string | null;
  commands?: BotCommandDTO[];
  isPublic?: boolean;
  isEnabled?: boolean;
}

export interface AttachBotToConversationInput {
  botId: string;
  receiveAllMessages?: boolean;
  canPost?: boolean;
}

export interface UpdateConversationBotInput {
  receiveAllMessages?: boolean;
  canPost?: boolean;
}

export interface BotApiSendMessageInput {
  conversationId: string;
  content: string;
  replyToId?: string;
  topicId?: string;
}

export interface ChatTelegramServerEvents {
  "topic:created": (payload: { conversationId: string; topic: ConversationTopicDTO }) => void;
  "topic:updated": (payload: { conversationId: string; topic: ConversationTopicDTO }) => void;
  "topic:preferences_updated": (payload: {
    conversationId: string;
    topicId: string;
    mutedUntil: string | null;
  }) => void;
  "topic:deleted": (payload: { conversationId: string; topicId: string }) => void;
  "group_video_chat:updated": (payload: {
    conversationId: string;
    videoChat: ActiveGroupVideoChatDTO | null;
  }) => void;
  "conversation:bots_updated": (payload: { conversationId: string; botCount: number }) => void;
  "conversation:join_request": (payload: { conversationId: string; pendingCount: number }) => void;
}
