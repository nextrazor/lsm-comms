import type { UserNotificationItem, UserNotificationType } from "@lsm/shared";
import {
  Bell,
  BellOff,
  BellRing,
  Calendar,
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
  onOpenConversation: (conversationId: string) => void;
  onCallBack: (opts: { conversationId?: string; callerId?: string }) => void;
  placement?: "rail" | "top-right";
  showDevicePushSettings?: boolean;
}

function formatNotificationTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "только что";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} мин`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} ч`;
  return new Date(ts).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}

function renderNotificationIcon(type: UserNotificationType) {
  switch (type) {
    case "missed_call":
      return (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
          <PhoneMissed className="h-4 w-4" />
        </div>
      );
    case "meeting_invited":
      return (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
          <Video className="h-4 w-4" />
        </div>
      );
    case "meeting_deleted":
      return (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
          <Calendar className="h-4 w-4" />
        </div>
      );
    case "added_to_conversation":
      return (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
          <MessagesSquare className="h-4 w-4" />
        </div>
      );
    case "lobby_request":
      return (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
          <Users className="h-4 w-4" />
        </div>
      );
    default:
      return (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-slate-300">
          <Bell className="h-4 w-4" />
        </div>
      );
  }
}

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
  onOpenConversation,
  onCallBack,
  placement = "rail",
  showDevicePushSettings = true,
}: NotificationCenterPopoverProps) {
  if (!open) return null;

  const positionClass =
    placement === "rail"
      ? "bottom-0 left-full ml-2 w-[340px] max-w-[calc(100vw-6rem)]"
      : "right-0 top-full mt-1.5 w-[min(22rem,calc(100vw-1rem))]";

  return (
    <div
      data-testid="notification-center-popover"
      role="dialog"
      aria-label="Центр уведомлений"
      className={`animate-lsm-popover absolute z-[90] flex flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[var(--lsm-surface)] text-xs text-slate-100 shadow-2xl ${positionClass}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-[var(--lsm-surface-elevated)] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-white">Уведомления</span>
          {unreadCount > 0 && (
            <span className="rounded-full bg-[var(--lsm-accent)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white tabular-nums">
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
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-sky-400 hover:bg-white/[0.06] disabled:opacity-50 transition"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span>Прочитать все</span>
          </button>
        )}
      </div>

      {/* Notification items list */}
      <div className="lsm-scroll max-h-72 divide-y divide-white/[0.05] overflow-y-auto">
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--lsm-accent)]" />
            <span>Загрузка уведомлений...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-400">
            Новых уведомлений пока нет
          </div>
        ) : (
          items.map((item) => {
            const isUnread = !item.readAt;
            const meetingId =
              typeof item.payload?.meetingId === "string" ? item.payload.meetingId : null;
            const conversationId =
              typeof item.payload?.conversationId === "string"
                ? item.payload.conversationId
                : null;
            const callerId =
              typeof item.payload?.callerId === "string" ? item.payload.callerId : null;

            return (
              <div
                key={item.id}
                data-testid={`notification-item-${item.id}`}
                onClick={() => {
                  if (isUnread) {
                    onMarkRead([item.id]);
                  }
                }}
                className={`flex items-start gap-2.5 px-3.5 py-2.5 transition ${
                  isUnread ? "bg-[var(--lsm-accent-soft)]/50" : "hover:bg-white/[0.04]"
                }`}
              >
                {renderNotificationIcon(item.type)}

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold leading-snug text-slate-100">
                      {item.title}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {formatNotificationTime(item.createdAt)}
                      </span>
                      {isUnread && (
                        <span
                          aria-label="Непрочитанное уведомление"
                          className="h-2 w-2 rounded-full bg-[var(--lsm-accent)]"
                        />
                      )}
                    </div>
                  </div>

                  {item.body && (
                    <p className="mt-0.5 text-[11px] leading-snug text-slate-300 break-words">
                      {item.body}
                    </p>
                  )}

                  {item.type === "missed_call" && (conversationId || callerId) && (
                    <div className="mt-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isUnread) onMarkRead([item.id]);
                          onClose();
                          onCallBack({
                            conversationId: conversationId ?? undefined,
                            callerId: callerId ?? undefined,
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 transition"
                      >
                        <Phone className="h-3 w-3" />
                        Перезвонить
                      </button>
                    </div>
                  )}

                  {item.type === "meeting_invited" && meetingId && (
                    <div className="mt-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isUnread) onMarkRead([item.id]);
                          onClose();
                          onJoinMeeting(meetingId);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25 transition"
                      >
                        <Video className="h-3 w-3" />
                        Присоединиться
                      </button>
                    </div>
                  )}

                  {item.type === "added_to_conversation" && conversationId && (
                    <div className="mt-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isUnread) onMarkRead([item.id]);
                          onClose();
                          onOpenConversation(conversationId);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25 transition"
                      >
                        <MessagesSquare className="h-3 w-3" />
                        Открыть
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer preferences */}
      <div className="border-t border-white/[0.08] bg-[var(--lsm-surface-elevated)] p-1.5 space-y-0.5">
        <button
          type="button"
          data-testid="toggle-notifications-sound-btn"
          onClick={onToggleSound}
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06] transition"
        >
          <span className="inline-flex items-center gap-2">
            {soundEnabled ? (
              <Bell className="h-3.5 w-3.5 text-sky-400" />
            ) : (
              <BellOff className="h-3.5 w-3.5 text-slate-400" />
            )}
            Звук уведомлений
          </span>
          <span className="text-[11px] font-medium text-slate-400">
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
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06] transition"
          >
            <BellRing className="h-3.5 w-3.5 text-slate-400" />
            <span>Уведомления на устройстве</span>
          </button>
        )}
      </div>
    </div>
  );
}
