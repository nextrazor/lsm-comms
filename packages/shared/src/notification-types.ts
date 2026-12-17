import type { DevicePlatform, PushNotificationPayloadDTO, UserNotificationType } from "./types.js";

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
