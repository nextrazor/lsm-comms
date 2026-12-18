import type { PushNotificationPayloadDTO } from "@lsm/shared";

export function applyPrivacyMask(
  payload: PushNotificationPayloadDTO,
  hideContent: boolean,
): PushNotificationPayloadDTO {
  if (!hideContent || payload.type === "call_ended" || payload.type === "test") return payload;
  if (payload.type === "incoming_call") {
    const { callerName: _c, ...rest } = payload;
    return { ...rest, title: "Входящий звонок", body: "Откройте LSM.Comms, чтобы ответить" };
  }
  if (payload.type === "call_missed") {
    const { callerName: _c, ...rest } = payload;
    return {
      ...rest,
      title: "Пропущенный звонок",
      body: "У вас есть пропущенный звонок в LSM.Comms",
    };
  }
  if (payload.type === "mail") {
    return { ...payload, title: "Новая почта", body: "Новое письмо в LSM.Comms" };
  }
  if (payload.type === "meeting_reminder") {
    return {
      ...payload,
      title: "Напоминание о встрече",
      body: "Скоро начнётся встреча в LSM.Comms",
    };
  }
  if (payload.type === "meeting_created") {
    return {
      ...payload,
      title: "Новая встреча",
      body: "Вам назначена новая встреча в LSM.Comms",
    };
  }
  if (payload.type === "meeting_rescheduled") {
    return {
      ...payload,
      title: "Встреча перенесена",
      body: "Изменилось расписание встречи в LSM.Comms",
    };
  }
  const {
    senderId: _sid,
    senderName: _sn,
    senderAvatarUrl: _sa,
    conversationTitle: _ct,
    mediaUrl: _mu,
    mediaMimeType: _mm,
    messageType: _mt,
    ...rest
  } = payload;
  return { ...rest, title: "LSM.Comms", body: "Новое сообщение" };
}

export type PushNotificationCategory = "messages" | "calls" | "mail" | "meetings" | "test";

export function isCategoryEnabledForDevice(
  device: {
    notifyMessages: boolean;
    notifyCalls: boolean;
    notifyMail: boolean;
    notifyMeetings?: boolean;
  },
  category: PushNotificationCategory,
): boolean {
  if (category === "messages") return device.notifyMessages;
  if (category === "calls") return device.notifyCalls;
  if (category === "mail") return device.notifyMail;
  if (category === "meetings") return device.notifyMeetings !== false;
  return true;
}
