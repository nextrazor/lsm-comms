import type { UserNotificationType } from "./types.js";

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
