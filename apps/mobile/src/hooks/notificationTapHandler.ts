import type { MobileNavSection } from "../components/shell/MobileBottomNav";

export interface NotificationTapHandlers {
  getActiveCall: () => {
    directCallId?: string | null;
    session: { meeting: { id: string } };
  } | null;
  setIsCallMinimized: (minimized: boolean) => void;
  setPendingOpenCall: (next: { callId: string; action?: "accept" | "decline" }) => void;
  setPendingMeetingSlug: (slug: string) => void;
  openConversationFromOutside: (conversationId: string, messageId?: string) => void;
  navigateTab: (tab: MobileNavSection) => void;
  onOpenPreJoin: (opts: { meetingId: string }) => void;
  applyIncomingUrl: (url: string) => void;
}

export function routeNotificationTapData(
  data: Record<string, unknown>,
  h: NotificationTapHandlers,
): void {
  if (typeof data.callId === "string") {
    const rawAction = data.callAction;
    const action = rawAction === "accept" || rawAction === "decline" ? rawAction : undefined;
    if (!action && h.getActiveCall()?.directCallId === data.callId) {
      h.setIsCallMinimized(false);
    } else {
      h.setPendingOpenCall({ callId: data.callId, action });
    }
    return;
  }
  if (typeof data.conversationId === "string") {
    const msgId = typeof data.messageId === "string" ? data.messageId : undefined;
    h.openConversationFromOutside(data.conversationId, msgId);
    return;
  }
  if (data.openSection === "mail" || data.type === "new_mail") {
    if (h.getActiveCall()) h.setIsCallMinimized(true);
    h.navigateTab("mail");
    return;
  }
  if (data.openSection === "calendar" || data.type === "meeting_rescheduled") {
    if (h.getActiveCall()) h.setIsCallMinimized(true);
    h.navigateTab("calendar");
    return;
  }
  if (typeof data.slug === "string") {
    h.setPendingMeetingSlug(data.slug);
    return;
  }
  if (typeof data.meetingId === "string") {
    if (h.getActiveCall()?.session.meeting.id === data.meetingId) {
      h.setIsCallMinimized(false);
    } else {
      h.onOpenPreJoin({ meetingId: data.meetingId });
    }
    return;
  }
  if (typeof data.url === "string" && data.url.trim()) {
    h.applyIncomingUrl(data.url);
  }
}
