import type { UserNotificationItem, UserNotificationType } from "@lsm/shared/client";
import {
  Bell,
  BellOff,
  BellRing,
  Calendar,
  CalendarClock,
  CheckCheck,
  Loader2,
  MessagesSquare,
  Phone,
  PhoneMissed,
  Users,
  Video,
} from "lucide-react";

export interface NotificationCenterPopoverProps {
  open: boolean;
  onClose: () => void;
  items: UserNotificationItem[];
  unreadCount: number;
  loading?: boolean;
  markingRead?: boolean;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onOpenPushSettings: () => void;
  onMarkRead: (ids: string[]) => void;
  onMarkAllRead: () => void;
  onJoinMeeting: (meetingId: string) => void;
  onOpenCalendar?: (opts: {
    meetingId?: string;
    externalEventId?: string;
    ewsItemId?: string;
    startAt?: string;
  }) => void;
  onOpenConversation: (conversationId: string) => void;
  onCallBack: (opts: { conversationId?: string; callerId?: string }) => void;
  placement?: "rail" | "top-right";
  showDevicePushSettings?: boolean;
}

function formatNotificationTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffMin = Math.floor(Math.max(0, Math.floor((Date.now() - ts) / 1000)) / 60);
  if (diffMin < 1) return "только что";
  if (diffMin < 60) return `${diffMin} мин`;
  const diffHours = Math.floor(diffMin / 60);
  return diffHours < 24
    ? `${diffHours} ч`
    : new Date(ts).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}

const ICON_MAP: Partial<Record<UserNotificationType, { cls: string; icon: typeof Bell }>> = {
  missed_call: { cls: "bg-rose-500/15 text-rose-400", icon: PhoneMissed },
  meeting_invited: { cls: "bg-sky-500/15 text-sky-400", icon: Video },
  meeting_rescheduled: { cls: "bg-amber-500/15 text-amber-400", icon: CalendarClock },
  meeting_reminder: { cls: "bg-amber-500/15 text-amber-400", icon: CalendarClock },
  meeting_deleted: { cls: "bg-amber-500/15 text-amber-400", icon: Calendar },
  added_to_conversation: { cls: "bg-emerald-500/15 text-emerald-400", icon: MessagesSquare },
  lobby_request: { cls: "bg-amber-500/15 text-amber-400", icon: Users },
};

export function NotificationCenterPopover({
  open,
  onClose,
  items,
  unreadCount,
  loading = false,
  markingRead = false,
  soundEnabled,
  onToggleSound,
  onOpenPushSettings,
  onMarkRead,
  onMarkAllRead,
  onJoinMeeting,
  onOpenCalendar,
  onOpenConversation,
  onCallBack,
  placement = "rail",
  showDevicePushSettings = true,
}: NotificationCenterPopoverProps) {
  if (!open) return null;
  const positionClass =
    placement === "rail"
      ? "bottom-0 left-full ml-2 w-[340px] max-w-[calc(100vw-6rem)] max-h-[calc(100dvh-1.5rem)]"
      : "right-0 top-full mt-1.5 w-[min(22rem,calc(100vw-1rem))] max-h-[calc(100dvh-4.5rem)]";

  return (
    <div
      data-testid="notification-center-popover"
      role="dialog"
      aria-label="Центр уведомлений"
      className={`animate-lsm-popover absolute z-[90] flex flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-xs text-fg shadow-2xl ${positionClass}`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-elevated px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-fg">Уведомления</span>
          {unreadCount > 0 && (
            <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white tabular-nums">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            data-testid="notifications-mark-all-read-btn"
            disabled={markingRead}
            onClick={onMarkAllRead}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-accent hover:bg-surface-hover disabled:opacity-50 transition"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span>Прочитать все</span>
          </button>
        )}
      </div>

      <div className="lsm-scroll min-h-0 flex-1 max-h-72 divide-y divide-white/[0.05] overflow-y-auto">
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            <span>Загрузка уведомлений...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-fg-muted">
            Новых уведомлений пока нет
          </div>
        ) : (
          items.map((item) => {
            const isUnread = !item.readAt;
            const meetingId =
              typeof item.payload?.meetingId === "string" ? item.payload.meetingId : null;
            const externalEventId =
              typeof item.payload?.externalEventId === "string"
                ? item.payload.externalEventId
                : null;
            const ewsItemId =
              typeof item.payload?.ewsItemId === "string" ? item.payload.ewsItemId : null;
            const startAt =
              typeof item.payload?.startAt === "string"
                ? item.payload.startAt
                : typeof item.payload?.scheduledAt === "string"
                  ? item.payload.scheduledAt
                  : null;
            const isExchangeMeeting =
              item.payload?.source === "exchange" || Boolean(externalEventId || ewsItemId);
            const conversationId =
              typeof item.payload?.conversationId === "string" ? item.payload.conversationId : null;
            const callerId =
              typeof item.payload?.callerId === "string" ? item.payload.callerId : null;
            const meta = ICON_MAP[item.type] ?? { cls: "bg-tint text-fg-secondary", icon: Bell };
            const Icon = meta.icon;
            const act = (fn: () => void) => (e: React.MouseEvent) => {
              e.stopPropagation();
              if (isUnread) onMarkRead([item.id]);
              onClose();
              fn();
            };

            const bodyContent = (
              <>
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${meta.cls}`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold leading-snug text-fg">{item.title}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="text-[10px] text-fg-muted tabular-nums">
                        {formatNotificationTime(item.createdAt)}
                      </span>
                      {isUnread && (
                        <span
                          role="status"
                          aria-label="Непрочитанное уведомление"
                          className="h-2 w-2 rounded-full bg-accent"
                        />
                      )}
                    </div>
                  </div>
                  {item.body && (
                    <p className="mt-0.5 text-[11px] leading-snug text-fg-secondary break-words">
                      {item.body}
                    </p>
                  )}
                </div>
              </>
            );
            const isMeetingNotif =
              item.type === "meeting_invited" || item.type === "meeting_reminder";
            const isMeetingRescheduled = item.type === "meeting_rescheduled";
            const hasAction =
              (item.type === "missed_call" && Boolean(conversationId || callerId)) ||
              (isMeetingNotif && Boolean(meetingId || (isExchangeMeeting && onOpenCalendar))) ||
              (isMeetingRescheduled &&
                Boolean((meetingId || isExchangeMeeting) && (onOpenCalendar || meetingId))) ||
              (item.type === "added_to_conversation" && Boolean(conversationId));

            return (
              <div
                key={item.id}
                data-testid={`notification-item-${item.id}`}
                className={`px-3.5 py-2.5 transition ${isUnread ? "bg-accent-soft/50" : "hover:bg-tint"}`}
              >
                {isUnread ? (
                  <button
                    type="button"
                    onClick={() => onMarkRead([item.id])}
                    className="flex w-full items-start gap-2.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                  >
                    {bodyContent}
                  </button>
                ) : (
                  <div className="flex items-start gap-2.5">{bodyContent}</div>
                )}
                {hasAction && (
                  <div className="pl-[42px]">
                    {item.type === "missed_call" && (conversationId || callerId) && (
                      <button
                        type="button"
                        onClick={act(() =>
                          onCallBack({
                            conversationId: conversationId ?? undefined,
                            callerId: callerId ?? undefined,
                          }),
                        )}
                        className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 transition"
                      >
                        <Phone className="h-3 w-3" />
                        Перезвонить
                      </button>
                    )}
                    {isMeetingRescheduled &&
                      (meetingId || isExchangeMeeting) &&
                      (onOpenCalendar ? (
                        <button
                          type="button"
                          onClick={act(() =>
                            onOpenCalendar({
                              meetingId: meetingId ?? undefined,
                              externalEventId: externalEventId ?? undefined,
                              ewsItemId: ewsItemId ?? undefined,
                              startAt: startAt ?? undefined,
                            }),
                          )}
                          className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25 transition"
                        >
                          <Calendar className="h-3 w-3" />В календарь
                        </button>
                      ) : meetingId ? (
                        <button
                          type="button"
                          onClick={act(() => onJoinMeeting(meetingId))}
                          className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25 transition"
                        >
                          <Video className="h-3 w-3" />
                          Присоединиться
                        </button>
                      ) : null)}
                    {isMeetingNotif && meetingId && (
                      <button
                        type="button"
                        onClick={act(() => onJoinMeeting(meetingId))}
                        className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25 transition"
                      >
                        <Video className="h-3 w-3" />
                        Присоединиться
                      </button>
                    )}
                    {isMeetingNotif && !meetingId && isExchangeMeeting && onOpenCalendar && (
                      <button
                        type="button"
                        onClick={act(() =>
                          onOpenCalendar({
                            externalEventId: externalEventId ?? undefined,
                            ewsItemId: ewsItemId ?? undefined,
                            startAt: startAt ?? undefined,
                          }),
                        )}
                        className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/15 px-2 py-0.5 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-500/25 transition"
                      >
                        <Calendar className="h-3 w-3" />В календарь
                      </button>
                    )}
                    {item.type === "added_to_conversation" && conversationId && (
                      <button
                        type="button"
                        onClick={act(() => onOpenConversation(conversationId))}
                        className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25 transition"
                      >
                        <MessagesSquare className="h-3 w-3" />
                        Открыть
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-line bg-surface-elevated p-1.5 space-y-0.5">
        <button
          type="button"
          data-testid="toggle-notifications-sound-btn"
          onClick={onToggleSound}
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-fg-secondary hover:bg-surface-hover transition"
        >
          <span className="inline-flex items-center gap-2">
            {soundEnabled ? (
              <Bell className="h-3.5 w-3.5 text-accent" />
            ) : (
              <BellOff className="h-3.5 w-3.5 text-fg-muted" />
            )}
            Звук уведомлений
          </span>
          <span className="text-[11px] font-medium text-fg-muted">
            {soundEnabled ? "Вкл" : "Выкл"}
          </span>
        </button>
        {showDevicePushSettings && (
          <button
            type="button"
            data-testid="open-push-settings-btn"
            onClick={() => {
              onClose();
              onOpenPushSettings();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-fg-secondary hover:bg-surface-hover transition"
          >
            <BellRing className="h-3.5 w-3.5 text-fg-muted" />
            <span>Уведомления на устройстве</span>
          </button>
        )}
      </div>
    </div>
  );
}
