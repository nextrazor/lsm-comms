import { ApiError } from "./api-error.js";
import type {
  MarkMeetingsSeenInput,
  MeetingNotificationPreferencesDTO,
  UpdateMeetingNotificationPreferencesInput,
} from "./meeting-reminders.js";
import type * as T from "./types.js";

export interface NotificationsApiTransport {
  get: <R>(path: string, token?: string | null) => Promise<R>;
  post: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  patch: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  del: <R>(path: string, token?: string | null, body?: unknown) => Promise<R>;
}

export function createNotificationsApiMethods(t: NotificationsApiTransport) {
  return {
    getPushVapidConfig: () => t.get<T.PushPublicConfigDTO>("/api/v1/push/vapid-public-key"),
    listPushSubscriptions: (token: string) =>
      t.get<{ subscriptions: T.PushSubscriptionDTO[] }>("/api/v1/push/subscriptions", token),
    upsertPushSubscription: (token: string, body: T.UpsertPushSubscriptionInput) =>
      t.post<{ subscription: T.PushSubscriptionDTO }>("/api/v1/push/subscriptions", body, token),
    updatePushSubscription: (token: string, id: string, body: T.UpdatePushPreferencesInput) =>
      t.patch<{ subscription: T.PushSubscriptionDTO }>(
        `/api/v1/push/subscriptions/${id}`,
        body,
        token,
      ),
    deletePushSubscription: (token: string, body: { id?: string; endpoint?: string }) =>
      t.del<{ ok: boolean }>("/api/v1/push/subscriptions", token, body),
    sendTestPush: (token: string) =>
      t.post<{
        ok: boolean;
        result: T.SendPushResultDTO;
      }>("/api/v1/push/test", undefined, token),
    listDeviceTokens: (token: string) =>
      t.get<{ devices: T.DeviceTokenDTO[] }>("/api/v1/devices", token),
    registerDeviceToken: async (
      token: string,
      payload: T.RegisterDeviceTokenInput,
    ): Promise<boolean> => {
      try {
        await t.post<{ device: T.DeviceTokenDTO }>("/api/v1/devices/token", payload, token);
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return false;
        throw err;
      }
    },
    registerDeviceTokenWithResult: (token: string, payload: T.RegisterDeviceTokenInput) =>
      t.post<{ device: T.DeviceTokenDTO }>("/api/v1/devices/token", payload, token),
    updateDeviceToken: (token: string, id: string, body: T.UpdateDeviceTokenInput) =>
      t.patch<{ device: T.DeviceTokenDTO }>(
        `/api/v1/devices/${encodeURIComponent(id)}`,
        body,
        token,
      ),
    deleteDeviceToken: (token: string, body: T.DeleteDeviceTokenInput) =>
      t.del<{ ok: boolean }>("/api/v1/devices/token", token, body),
    getNotifications: (token: string) =>
      t.get<T.NotificationsListResponseDTO>("/api/v1/notifications", token),
    markNotificationsRead: (token: string, body: T.MarkNotificationsReadInput) =>
      t.post<{ ok: boolean; unreadCount: number }>("/api/v1/notifications/read", body, token),
    getMeetingNotificationPreferences: (token: string) =>
      t.get<{ preferences: MeetingNotificationPreferencesDTO }>(
        "/api/v1/notifications/meeting-preferences",
        token,
      ),
    updateMeetingNotificationPreferences: (
      token: string,
      body: UpdateMeetingNotificationPreferencesInput,
    ) =>
      t.patch<{ preferences: MeetingNotificationPreferencesDTO }>(
        "/api/v1/notifications/meeting-preferences",
        body,
        token,
      ),
    getUnseenMeetingsCount: (token: string) =>
      t.get<{ unseenCount: number; meetingIds: string[]; externalEventIds: string[] }>(
        "/api/v1/calendar/unseen",
        token,
      ),
    markCalendarMeetingsSeen: (token: string, body: MarkMeetingsSeenInput) =>
      t.post<{ ok: boolean; unseenCount: number }>("/api/v1/calendar/seen", body, token),
  };
}
