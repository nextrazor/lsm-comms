import type { UserNotificationItem } from "@lsm/shared/client";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { WorkspaceToastItem } from "../components/WorkspaceToastStack";
import { getDesktopBridge } from "../lib/desktopBridge";
import { playToneProfile } from "../lib/soundEffects";
import { addBoundedSetEntry } from "../lib/uiHelpers";

export interface CalendarNotifTarget {
  meetingId?: string;
  externalEventId?: string;
  ewsItemId?: string;
  startAt?: string;
}

export interface WorkspaceUserNotificationContext {
  notificationsRef: MutableRefObject<UserNotificationItem[]>;
  setNotifications: Dispatch<SetStateAction<UserNotificationItem[]>>;
  setUnreadNotificationsCount: Dispatch<SetStateAction<number>>;
  soundEnabledRef: MutableRefObject<boolean>;
  shownMissedCallToastIdsRef: MutableRefObject<Set<string>>;
  deletedMeetingToastIdsRef: MutableRefObject<Set<string>>;
  pushToast: (t: Omit<WorkspaceToastItem, "id"> & { id?: string }) => string;
  onJoinMeetingById: (meetingId: string) => Promise<void>;
  onOpenNotificationConversation: (convId: string) => void;
  onCallBackNotification: (o: { conversationId?: string; callerId?: string }) => Promise<void>;
  onOpenCalendarFromNotification?: (target: CalendarNotifTarget) => void;
}

export function handleWorkspaceUserNotification(
  ctx: WorkspaceUserNotificationContext,
  item: UserNotificationItem,
): void {
  if (!item?.id) return;
  if (!ctx.notificationsRef.current.some((n) => n.id === item.id)) {
    const nextItems = [item, ...ctx.notificationsRef.current].slice(0, 50);
    ctx.notificationsRef.current = nextItems;
    ctx.setNotifications(nextItems);
    if (!item.readAt) ctx.setUnreadNotificationsCount((n) => n + 1);
  }
  const p = item.payload ?? {};
  const callId = typeof p.callId === "string" ? p.callId : undefined;
  const meetingId = typeof p.meetingId === "string" ? p.meetingId : undefined;
  const externalEventId = typeof p.externalEventId === "string" ? p.externalEventId : undefined;
  const ewsItemId = typeof p.ewsItemId === "string" ? p.ewsItemId : undefined;
  const startAt =
    typeof p.startAt === "string"
      ? p.startAt
      : typeof p.scheduledAt === "string"
        ? p.scheduledAt
        : undefined;
  const convId = typeof p.conversationId === "string" ? p.conversationId : undefined;
  const callerId = typeof p.callerId === "string" ? p.callerId : undefined;

  if (
    item.type === "missed_call" &&
    callId &&
    !addBoundedSetEntry(ctx.shownMissedCallToastIdsRef.current, callId, 500)
  ) {
    return;
  }
  if (
    item.type === "meeting_deleted" &&
    meetingId &&
    !addBoundedSetEntry(ctx.deletedMeetingToastIdsRef.current, meetingId, 500)
  ) {
    return;
  }

  const isMeetingNotif = item.type === "meeting_invited" || item.type === "meeting_reminder";
  const isMeetingRescheduled = item.type === "meeting_rescheduled";

  if (ctx.soundEnabledRef.current) {
    playToneProfile(
      isMeetingNotif || isMeetingRescheduled
        ? "invite"
        : item.type === "missed_call"
          ? "missed"
          : "alert",
    );
  }

  const tone =
    item.type === "missed_call" ||
    item.type === "meeting_deleted" ||
    item.type === "lobby_request" ||
    item.type === "meeting_reminder" ||
    isMeetingRescheduled
      ? "warning"
      : "info";

  let action: WorkspaceToastItem["action"];
  if (
    isMeetingRescheduled &&
    (meetingId || externalEventId || ewsItemId || p.source === "exchange")
  ) {
    if (ctx.onOpenCalendarFromNotification) {
      action = {
        label: "В календарь",
        onClick: () =>
          ctx.onOpenCalendarFromNotification?.({ meetingId, externalEventId, ewsItemId, startAt }),
      };
    } else if (meetingId) {
      action = { label: "Войти во встречу", onClick: () => void ctx.onJoinMeetingById(meetingId) };
    }
  } else if (isMeetingNotif && meetingId) {
    action = { label: "Войти во встречу", onClick: () => void ctx.onJoinMeetingById(meetingId) };
  } else if (isMeetingNotif && (externalEventId || ewsItemId || p.source === "exchange")) {
    action = {
      label: "В календарь",
      onClick: () => ctx.onOpenCalendarFromNotification?.({ externalEventId, ewsItemId, startAt }),
    };
  } else if (item.type === "missed_call" && (convId || callerId)) {
    action = {
      label: "Перезвонить",
      onClick: () => void ctx.onCallBackNotification({ conversationId: convId, callerId }),
    };
  } else if (item.type === "added_to_conversation" && convId) {
    action = {
      label: "Перейти к чату",
      onClick: () => ctx.onOpenNotificationConversation(convId),
    };
  }

  ctx.pushToast({
    id: `user-notif-${item.id}`,
    tone,
    title: item.title,
    message: item.body,
    durationMs:
      isMeetingNotif || isMeetingRescheduled || item.type === "lobby_request" ? 10_000 : 8000,
    action,
  });

  if (
    isMeetingNotif ||
    isMeetingRescheduled ||
    item.type === "missed_call" ||
    item.type === "lobby_request"
  ) {
    void getDesktopBridge()?.notifyAlert?.({
      title: item.title,
      body: item.body,
      urgency: item.type === "missed_call" || item.type === "lobby_request" ? "critical" : "normal",
      force: false,
      category:
        item.type === "missed_call"
          ? "calls"
          : isMeetingNotif || isMeetingRescheduled
            ? "meetings"
            : "system",
      deepLink: {
        type: item.type,
        ...(meetingId ? { meetingId } : {}),
        ...(externalEventId ? { externalEventId } : {}),
        ...(ewsItemId ? { ewsItemId } : {}),
        ...(startAt ? { startAt } : {}),
        ...(isMeetingRescheduled || (isMeetingNotif && !meetingId)
          ? { openSection: "calendar" }
          : {}),
        ...(convId ? { conversationId: convId } : {}),
        ...(callId ? { callId } : {}),
      },
    });
  }
}
