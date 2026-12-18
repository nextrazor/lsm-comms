import type {
  ConversationType,
  DevicePlatform,
  MessageType,
  UserNotificationType,
} from "./types.js";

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

export interface PushPreferenceFlags {
  notifyMessages?: boolean;
  notifyCalls?: boolean;
  notifyMail?: boolean;
  notifyMeetings?: boolean;
  privacyHideContent?: boolean;
}

export interface RegisterDeviceTokenInput extends PushPreferenceFlags {
  platform: DevicePlatform;
  token: string;
  deviceLabel?: string;
  appVersion?: string;
}

export interface UpdateDeviceTokenInput extends PushPreferenceFlags {
  deviceLabel?: string;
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
  notifyMessages: boolean;
  notifyCalls: boolean;
  notifyMail: boolean;
  notifyMeetings: boolean;
  privacyHideContent: boolean;
  createdAt: string;
  updatedAt: string;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
}

export interface SendPushChannelsDTO {
  webPush: number;
  fcm: number;
  realtime: number;
  desktop: number;
}

export interface SendPushResultDTO {
  attempted: number;
  delivered: number;
  failed: number;
  removed: number;
  channels?: SendPushChannelsDTO;
}

export interface ExchangeNewMailNoticeDTO {
  count: number;
  latestFrom: string;
  latestSubject: string;
  messageId?: string;
}

export interface ClientPresenceStateInput {
  focused: boolean;
  pushEndpoint?: string | null;
  deviceToken?: string | null;
  clientType?: "web" | "pwa" | "desktop" | "mobile";
  activeConversationId?: string | null;
}

export interface DeviceStreamEventDTO {
  kind: "notification" | "ping";
  payload?: PushNotificationPayloadDTO;
}

export interface UpdatePushPreferencesInput {
  deviceLabel?: string;
  notifyMessages?: boolean;
  notifyCalls?: boolean;
  notifyMail?: boolean;
  notifyMeetings?: boolean;
  privacyHideContent?: boolean;
}

export interface UpsertPushSubscriptionInput extends UpdatePushPreferencesInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushSubscriptionDTO {
  id: string;
  endpoint: string;
  deviceLabel: string;
  userAgent: string | null;
  notifyMessages: boolean;
  notifyCalls: boolean;
  notifyMail: boolean;
  notifyMeetings: boolean;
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
  | "meeting_reminder"
  | "meeting_created"
  | "meeting_rescheduled"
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
  conversationTitle?: string;
  conversationType?: ConversationType;
  messageId?: string;
  messageType?: MessageType;
  senderId?: string | null;
  senderName?: string;
  senderAvatarUrl?: string | null;
  mediaUrl?: string | null;
  mediaMimeType?: string | null;
  callerName?: string;
  withVideo?: boolean;
  meetingId?: string;
  externalEventId?: string;
  startAt?: string;
  timestamp: string;
}
