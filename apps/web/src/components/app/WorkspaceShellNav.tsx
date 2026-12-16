import type { ChatFolderIcon, PublicUser, UserNotificationItem } from "@lsm/shared/client";
import {
  Bell,
  BellOff,
  Bookmark,
  Briefcase,
  Calendar,
  Code2,
  Download,
  Flame,
  Folder,
  Mail,
  Megaphone,
  MessagesSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Users,
  Video,
} from "lucide-react";
import { getDesktopBridge } from "../../lib/desktopBridge";
import { LsmLogoMark } from "../LsmLogoMark";
import { NotificationCenterPopover } from "../NotificationCenterPopover";
import { UserAvatar } from "../UserAvatar";
import type { NavSection } from "./AppAuthGate";
import { ComposeMenuPopover } from "./ComposeMenuPopover";
import { ProfileMenuPopover } from "./ProfileMenuPopover";

export const NAV_SECTION_TITLE: Record<NavSection, string> = {
  chats: "Чаты",
  contacts: "Контакты",
  meetings: "Встречи",
  calendar: "Календарь",
  mail: "Почта",
  admin: "Администрирование",
};

interface NavItemDef {
  id: Exclude<NavSection, "admin">;
  label: string;
  icon: typeof MessagesSquare;
  employeeOnly?: boolean;
}
const NAV_ITEMS: NavItemDef[] = [
  { id: "chats", label: "Чаты", icon: MessagesSquare },
  { id: "contacts", label: "Контакты", icon: Users, employeeOnly: true },
  { id: "meetings", label: "Встречи", icon: Video, employeeOnly: true },
  { id: "calendar", label: "Календарь", icon: Calendar, employeeOnly: true },
  { id: "mail", label: "Почта", icon: Mail, employeeOnly: true },
];

interface ShellProps {
  user: PublicUser;
  isExternalUser: boolean;
  effectiveNav: NavSection;
  navRailExpanded: boolean;
  toggleNavRailExpanded: () => void;
  totalUnreadMessages: number;
  unreadInboxCount: number;
  socketConnected: boolean;
  theme: "dark" | "light";
  toggleTheme: () => void;
  soundEnabled: boolean;
  notifications: UserNotificationItem[];
  unreadNotificationsCount: number;
  notificationsLoading: boolean;
  notificationsMarkingRead: boolean;
  composeMenuOpen: boolean;
  setComposeMenuOpen: (v: boolean | ((p: boolean) => boolean)) => void;
  railNotificationsOpen: boolean;
  setRailNotificationsOpen: (v: boolean | ((p: boolean) => boolean)) => void;
  railProfileOpen: boolean;
  setRailProfileOpen: (v: boolean | ((p: boolean) => boolean)) => void;
  onSelectNav: (s: NavSection) => void;
  onRefreshNotifications: () => void;
  onToggleSound: () => void;
  onOpenPushSettings: () => void;
  onMarkRead: (ids: string[]) => void;
  onMarkAllRead: () => void;
  onJoinMeeting: (id: string) => void;
  onOpenConversation: (id: string) => void;
  onCallBack: (o: { conversationId?: string; callerId?: string }) => void;
  onOpenProfileSettings: () => void;
  onOpenOwnProfile: () => void;
  onLogout: () => void;
  onOpenNewDm: () => void;
  onOpenNewGroup: () => void;
  onOpenNewChannel: () => void;
  onOpenDiscover: () => void;
  onOpenExternalInvite: () => void;
  isPlushkinActive?: boolean;
  onOpenPlushkinChat?: () => void;
  onOpenFeedback?: (product: "lsm_ai" | "comms") => void;
  onOpenDownloadApps?: () => void;
  desktopUpdateVersion?: string | null;
  desktopUpdateMandatory?: boolean;
  onOpenDesktopUpdater?: () => void;
}

export function MobileTopHeader(p: ShellProps) {
  const { user, effectiveNav, isExternalUser } = p;
  return (
    <header className="flex md:hidden min-h-[calc(52px+env(safe-area-inset-top,0px))] items-center justify-between gap-2 border-b border-white/[0.07] bg-[var(--lsm-surface)] px-3 pt-[env(safe-area-inset-top,0px)] shrink-0">
      <div className="flex min-w-0 items-center gap-2.5">
        <LsmLogoMark className="h-7 w-7" iconClassName="h-3.5 w-3.5" />
        <span className="truncate text-[15px] font-semibold tracking-tight text-white">
          {NAV_SECTION_TITLE[effectiveNav]}
        </span>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {effectiveNav === "chats" && !isExternalUser && (
          <ComposeMenuPopover
            open={p.composeMenuOpen}
            size="mobile"
            onToggle={() => {
              p.setRailNotificationsOpen(false);
              p.setRailProfileOpen(false);
              p.setComposeMenuOpen((v) => !v);
            }}
            onNewDm={() => {
              p.setComposeMenuOpen(false);
              p.onOpenNewDm();
            }}
            onNewGroup={() => {
              p.setComposeMenuOpen(false);
              p.onOpenNewGroup();
            }}
            onNewChannel={() => {
              p.setComposeMenuOpen(false);
              p.onOpenNewChannel();
            }}
            onDiscover={() => {
              p.setComposeMenuOpen(false);
              p.onOpenDiscover();
            }}
            onExternalInvite={() => {
              p.setComposeMenuOpen(false);
              p.onOpenExternalInvite();
            }}
            onOpenPlushkin={
              p.onOpenPlushkinChat
                ? () => {
                    p.setComposeMenuOpen(false);
                    p.onOpenPlushkinChat?.();
                  }
                : undefined
            }
            onOpenFeedback={p.onOpenFeedback}
          />
        )}
        {!isExternalUser && p.onOpenPlushkinChat && (
          <button
            type="button"
            data-testid="mobile-open-plushkin-btn"
            onClick={p.onOpenPlushkinChat}
            title="Плюшкин AI"
            aria-label="Открыть чат с Плюшкиным"
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${p.isPlushkinActive && effectiveNav === "chats" ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)]" : "text-accent hover:bg-tint"}`}
          >
            <Sparkles className="h-4 w-4" />
          </button>
        )}

        {!getDesktopBridge() && p.onOpenDownloadApps && (
          <button
            type="button"
            data-testid="mobile-download-app-btn"
            onClick={p.onOpenDownloadApps}
            title="Скачать десктопное и мобильное приложение"
            aria-label="Скачать приложение"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition touch-manipulation hover:bg-white/[0.06] active:bg-white/[0.12] hover:text-slate-100 cursor-pointer"
          >
            <Download className="h-4 w-4" />
          </button>
        )}
        {user.role === "admin" && (
          <button
            type="button"
            data-testid="nav-tab-admin"
            onClick={() => p.onSelectNav(effectiveNav === "admin" ? "chats" : "admin")}
            title="Администрирование"
            aria-label="Администрирование"
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${effectiveNav === "admin" ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)]" : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"}`}
          >
            <ShieldCheck className="h-4 w-4" />
          </button>
        )}
        <div className="relative" data-ui-popover-root>
          <button
            type="button"
            data-testid="nav-notifications-btn"
            onClick={() => {
              p.setComposeMenuOpen(false);
              p.setRailProfileOpen(false);
              p.setRailNotificationsOpen((v) => {
                const n = !v;
                if (n) p.onRefreshNotifications();
                return n;
              });
            }}
            title="Уведомления"
            aria-label="Уведомления"
            className={`relative flex h-8 w-8 items-center justify-center rounded-lg transition ${p.railNotificationsOpen ? "bg-white/[0.08] text-slate-100" : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"}`}
          >
            <span className="relative inline-flex items-center justify-center">
              {p.soundEnabled || p.unreadNotificationsCount > 0 ? (
                <Bell className="h-4 w-4" />
              ) : (
                <BellOff className="h-4 w-4" />
              )}
              {p.unreadNotificationsCount > 0 && (
                <span
                  data-testid="nav-notifications-unread-badge"
                  className="absolute -right-2 -top-1.5 flex min-w-[15px] items-center justify-center rounded-full bg-[var(--lsm-accent)] px-1 text-[9px] font-semibold leading-tight text-white ring-2 ring-[var(--lsm-surface)] tabular-nums"
                >
                  {p.unreadNotificationsCount > 99 ? "99+" : p.unreadNotificationsCount}
                </span>
              )}
            </span>
          </button>
          <NotificationCenterPopover
            open={p.railNotificationsOpen}
            onClose={() => p.setRailNotificationsOpen(false)}
            items={p.notifications}
            unreadCount={p.unreadNotificationsCount}
            loading={p.notificationsLoading}
            markingRead={p.notificationsMarkingRead}
            soundEnabled={p.soundEnabled}
            onToggleSound={p.onToggleSound}
            onOpenPushSettings={p.onOpenPushSettings}
            onMarkRead={p.onMarkRead}
            onMarkAllRead={p.onMarkAllRead}
            onJoinMeeting={p.onJoinMeeting}
            onOpenConversation={p.onOpenConversation}
            onCallBack={p.onCallBack}
            placement="top-right"
            showDevicePushSettings
          />
        </div>
        <div className="relative" data-ui-popover-root>
          <button
            type="button"
            data-testid="mobile-profile-btn"
            onClick={() => {
              p.setComposeMenuOpen(false);
              p.setRailNotificationsOpen(false);
              p.setRailProfileOpen((v) => !v);
            }}
            aria-label="Профиль"
            className="relative flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/[0.06] transition"
          >
            <UserAvatar
              displayName={user.displayName}
              avatarUrl={user.avatarUrl}
              size="sm"
              testId="mobile-self-avatar"
            />
            <span
              data-testid="self-socket-status-dot"
              className={`absolute bottom-0.5 right-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--lsm-surface)] ${p.socketConnected ? "bg-emerald-500" : "bg-amber-400 animate-pulse"}`}
            />
          </button>
          {p.railProfileOpen && (
            <ProfileMenuPopover
              user={user}
              theme={p.theme}
              showThemeToggle
              statusEmojiTestId="mobile-profile-status-emoji"
              className="right-0 top-full mt-1.5 w-60 shadow-xl"
              onOpenSettings={() => {
                p.setRailProfileOpen(false);
                p.onOpenProfileSettings();
              }}
              onOpenOwnProfile={() => {
                p.setRailProfileOpen(false);
                p.onOpenOwnProfile();
              }}
              onToggleTheme={() => {
                p.toggleTheme();
                p.setRailProfileOpen(false);
              }}
              onOpenDownloadApps={
                !getDesktopBridge() && p.onOpenDownloadApps
                  ? () => {
                      p.setRailProfileOpen(false);
                      p.onOpenDownloadApps?.();
                    }
                  : undefined
              }
              onLogout={p.onLogout}
            />
          )}
        </div>
      </div>
    </header>
  );
}

export function DesktopNavRail(p: ShellProps) {
  const { user, effectiveNav, navRailExpanded, isExternalUser } = p;
  const railToggleBtn = (
    <button
      type="button"
      data-testid="nav-rail-toggle-btn"
      aria-expanded={navRailExpanded}
      onClick={p.toggleNavRailExpanded}
      title={navRailExpanded ? "Свернуть панель" : "Развернуть панель"}
      aria-label={navRailExpanded ? "Свернуть панель навигации" : "Развернуть панель навигации"}
      className={
        navRailExpanded
          ? "flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-tint-strong hover:text-fg transition"
          : "mt-1 flex h-6 w-full items-center justify-center rounded-md text-fg-muted hover:bg-tint-strong hover:text-fg transition"
      }
    >
      {navRailExpanded ? (
        <PanelLeftClose className="h-3.5 w-3.5" />
      ) : (
        <PanelLeftOpen className="h-3.5 w-3.5" />
      )}
    </button>
  );
  return (
    <nav
      aria-label="Основная навигация"
      className={`hidden md:flex shrink-0 flex-col justify-between border-r border-white/[0.07] bg-[var(--lsm-rail)] py-2.5 select-none transition-[width] duration-200 ${navRailExpanded ? "w-[196px] px-2" : "w-[88px] px-1.5"}`}
    >
      <div className="flex flex-col gap-1">
        <div
          className={`mb-2 flex border-b border-white/[0.07] pb-2 ${navRailExpanded ? "flex-row items-center justify-between px-1.5" : "flex-col items-center"}`}
        >
          <div
            className={`flex items-center ${navRailExpanded ? "gap-2 min-w-0" : "flex-col gap-0.5"}`}
            title="LSM.Comms"
          >
            <LsmLogoMark className="h-8 w-8" iconClassName="h-4 w-4" />
            {navRailExpanded ? (
              <span className="truncate text-[13px] font-bold tracking-tight text-white">
                LSM.Comms
              </span>
            ) : (
              <span className="text-[9.5px] font-bold uppercase tracking-wider text-fg-muted">
                LSM
              </span>
            )}
          </div>
          {railToggleBtn}
        </div>

        {NAV_ITEMS.filter((it) => !it.employeeOnly || !isExternalUser).map((it) => {
          const Icon = it.icon;
          const active = effectiveNav === it.id && !(it.id === "chats" && p.isPlushkinActive);
          const badge =
            it.id === "chats" ? p.totalUnreadMessages : it.id === "mail" ? p.unreadInboxCount : 0;
          const badgeTestId =
            it.id === "chats"
              ? "nav-chats-unread-badge"
              : it.id === "mail"
                ? "nav-mail-unread-badge"
                : undefined;
          return (
            <button
              key={it.id}
              type="button"
              data-testid={`nav-tab-${it.id}`}
              onClick={() => p.onSelectNav(it.id)}
              title={it.label}
              aria-label={it.label}
              className={`relative flex w-full items-center rounded-xl transition ${navRailExpanded ? "flex-row gap-2.5 px-3 py-2 text-left" : "flex-col justify-center gap-1 px-1 py-2.5 text-center"} ${active ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)] font-semibold" : "text-fg-secondary hover:bg-tint-strong hover:text-fg font-medium"}`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--lsm-accent)]"
                />
              )}
              <span className="relative inline-flex items-center justify-center shrink-0">
                <Icon className="h-[19px] w-[19px]" />
                {badge > 0 && (
                  <span
                    data-testid={badgeTestId}
                    className={`absolute -right-2 -top-1 flex min-w-[16px] items-center justify-center rounded-full bg-[var(--lsm-accent)] px-1 text-[9px] font-bold leading-tight text-white ring-2 tabular-nums ${active ? "ring-[var(--lsm-surface)]" : "ring-[var(--lsm-rail)]"}`}
                  >
                    {badge > 99 ? "99+" : badge}
                  </span>
                )}
              </span>
              <span
                className={
                  navRailExpanded
                    ? "truncate text-[13px] leading-tight"
                    : it.id === "calendar"
                      ? "w-full text-[10px] leading-tight whitespace-nowrap"
                      : "w-full truncate text-[10.5px] leading-tight"
                }
              >
                {it.label}
              </span>
            </button>
          );
        })}

        {!isExternalUser && p.onOpenPlushkinChat && (
          <button
            type="button"
            data-testid="nav-tab-plushkin"
            onClick={p.onOpenPlushkinChat}
            title="Плюшкин AI — личный ассистент"
            aria-label="Плюшкин AI"
            className={`relative mt-0.5 flex w-full items-center rounded-xl transition ${navRailExpanded ? "flex-row gap-2.5 px-3 py-2 text-left" : "flex-col justify-center gap-1 px-1 py-2 text-center"} ${p.isPlushkinActive && effectiveNav === "chats" ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)] font-semibold" : "text-fg-secondary hover:bg-tint hover:text-fg font-medium"}`}
          >
            {p.isPlushkinActive && effectiveNav === "chats" && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--lsm-accent)]"
              />
            )}
            <span className="relative inline-flex items-center justify-center shrink-0">
              <Sparkles className="h-[19px] w-[19px] text-accent" />
            </span>
            <span
              className={
                navRailExpanded
                  ? "truncate text-[13px] leading-tight"
                  : "w-full truncate text-[10.5px] leading-tight"
              }
            >
              Плюшкин
            </span>
          </button>
        )}

        <div className="relative" data-ui-popover-root>
          <button
            type="button"
            data-testid="nav-notifications-btn"
            onClick={() => {
              p.setRailProfileOpen(false);
              p.setRailNotificationsOpen((v) => {
                const n = !v;
                if (n) p.onRefreshNotifications();
                return n;
              });
            }}
            title="Уведомления"
            aria-label="Уведомления"
            className={`relative flex w-full items-center rounded-xl transition ${navRailExpanded ? "flex-row gap-2.5 px-3 py-2 text-left" : "flex-col justify-center gap-1 px-1 py-2 text-center"} ${p.railNotificationsOpen ? "bg-tint-strong text-fg font-semibold" : "text-fg-secondary hover:bg-tint-strong hover:text-fg font-medium"}`}
          >
            <span className="relative inline-flex items-center justify-center shrink-0">
              {p.soundEnabled || p.unreadNotificationsCount > 0 ? (
                <Bell className="h-[19px] w-[19px]" />
              ) : (
                <BellOff className="h-[19px] w-[19px]" />
              )}
              {p.unreadNotificationsCount > 0 && (
                <span
                  data-testid="nav-notifications-unread-badge"
                  className="absolute -right-2 -top-1.5 flex min-w-[15px] items-center justify-center rounded-full bg-[var(--lsm-accent)] px-1 text-[9px] font-semibold leading-tight text-white ring-2 ring-[var(--lsm-rail)] tabular-nums"
                >
                  {p.unreadNotificationsCount > 99 ? "99+" : p.unreadNotificationsCount}
                </span>
              )}
            </span>
            <span
              className={
                navRailExpanded
                  ? "truncate text-[13px] leading-tight"
                  : "w-full truncate text-[10.5px] leading-tight"
              }
            >
              {navRailExpanded ? "Уведомления" : "События"}
            </span>
          </button>
          <NotificationCenterPopover
            open={p.railNotificationsOpen}
            onClose={() => p.setRailNotificationsOpen(false)}
            items={p.notifications}
            unreadCount={p.unreadNotificationsCount}
            loading={p.notificationsLoading}
            markingRead={p.notificationsMarkingRead}
            soundEnabled={p.soundEnabled}
            onToggleSound={p.onToggleSound}
            onOpenPushSettings={p.onOpenPushSettings}
            onMarkRead={p.onMarkRead}
            onMarkAllRead={p.onMarkAllRead}
            onJoinMeeting={p.onJoinMeeting}
            onOpenConversation={p.onOpenConversation}
            onCallBack={p.onCallBack}
            placement="rail"
            showDevicePushSettings
          />
        </div>

        {user.role === "admin" && (
          <>
            <div className="my-1 border-t border-white/[0.07]" />
            <button
              type="button"
              data-testid="nav-tab-admin"
              onClick={() => p.onSelectNav(effectiveNav === "admin" ? "chats" : "admin")}
              title="Администрирование"
              aria-label="Администрирование"
              className={`relative flex w-full items-center rounded-xl transition ${navRailExpanded ? "flex-row gap-2.5 px-3 py-2 text-left" : "flex-col justify-center gap-1 px-1 py-2 text-center"} ${effectiveNav === "admin" ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)] font-semibold" : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 font-medium"}`}
            >
              {effectiveNav === "admin" && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--lsm-accent)]"
                />
              )}
              <span className="relative inline-flex items-center justify-center shrink-0">
                <ShieldCheck className="h-[19px] w-[19px]" />
              </span>
              <span
                className={
                  navRailExpanded
                    ? "truncate text-[13px] leading-tight"
                    : "w-full truncate text-[10.5px] leading-tight"
                }
              >
                Админ
              </span>
            </button>
          </>
        )}
      </div>

      <div className="flex flex-col gap-1 border-t border-white/[0.07] pt-2">
        {getDesktopBridge() && p.desktopUpdateVersion && p.onOpenDesktopUpdater && (
          <button
            type="button"
            data-testid="nav-desktop-update-btn"
            onClick={p.onOpenDesktopUpdater}
            title="Доступно обновление приложения"
            aria-label="Доступно обновление приложения"
            className={`relative flex w-full items-center rounded-xl transition cursor-pointer ${
              p.desktopUpdateMandatory
                ? "bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                : "bg-sky-500/15 text-sky-300 hover:bg-sky-500/25"
            } ${navRailExpanded ? "flex-row gap-2.5 px-3 py-1.5 text-left" : "flex-col justify-center gap-0.5 px-1 py-1.5 text-center"}`}
          >
            <span className="relative inline-flex items-center justify-center shrink-0">
              <Download className="h-[17px] w-[17px]" />
              <span
                aria-hidden="true"
                className={`absolute -right-1 -top-1 h-2 w-2 rounded-full animate-pulse ${p.desktopUpdateMandatory ? "bg-amber-400" : "bg-sky-400"}`}
              />
            </span>
            <span
              className={
                navRailExpanded
                  ? "truncate text-xs font-semibold"
                  : "w-full truncate text-[10px] leading-tight font-semibold"
              }
            >
              {navRailExpanded ? `Обновить v${p.desktopUpdateVersion}` : "Обновить"}
            </span>
          </button>
        )}
        {p.onOpenDownloadApps && (
          <button
            type="button"
            data-testid="nav-download-app-btn"
            onClick={p.onOpenDownloadApps}
            title="Скачать десктопное и мобильное приложение"
            aria-label="Скачать десктопное и мобильное приложение"
            className={`flex w-full items-center rounded-xl text-fg-secondary hover:bg-tint-strong hover:text-fg transition cursor-pointer ${navRailExpanded ? "flex-row gap-2.5 px-3 py-1.5 text-left" : "flex-col justify-center gap-0.5 px-1 py-1.5 text-center"}`}
          >
            <Download className="h-[17px] w-[17px] shrink-0" />
            <span
              className={
                navRailExpanded
                  ? "truncate text-xs font-medium"
                  : "w-full truncate text-[10px] leading-tight font-medium"
              }
            >
              {getDesktopBridge()
                ? navRailExpanded
                  ? "Приложения и версия"
                  : "Приложения"
                : navRailExpanded
                  ? "Скачать приложение"
                  : "Скачать"}
            </span>
          </button>
        )}
        <button
          type="button"
          data-testid="toggle-theme-btn"
          onClick={p.toggleTheme}
          title={p.theme === "dark" ? "Светлая тема" : "Тёмная тема"}
          aria-label={p.theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
          className={`flex w-full items-center rounded-xl text-fg-secondary hover:bg-tint-strong hover:text-fg transition ${navRailExpanded ? "flex-row gap-2.5 px-3 py-1.5 text-left" : "flex-col justify-center gap-0.5 px-1 py-1.5 text-center"}`}
        >
          {p.theme === "dark" ? (
            <Sun className="h-[17px] w-[17px] shrink-0" />
          ) : (
            <Moon className="h-[17px] w-[17px] shrink-0" />
          )}
          <span
            className={
              navRailExpanded
                ? "truncate text-xs font-medium"
                : "w-full truncate text-[10px] leading-tight font-medium"
            }
          >
            {navRailExpanded ? (p.theme === "dark" ? "Светлая тема" : "Тёмная тема") : "Тема"}
          </span>
        </button>

        <button
          type="button"
          data-testid="nav-settings-btn"
          onClick={() => {
            p.setRailNotificationsOpen(false);
            p.setRailProfileOpen(false);
            p.onOpenProfileSettings();
          }}
          title="Настройки"
          aria-label="Настройки"
          className={`flex w-full items-center rounded-xl text-fg-secondary hover:bg-tint-strong hover:text-fg transition ${navRailExpanded ? "flex-row gap-2.5 px-3 py-1.5 text-left" : "flex-col justify-center gap-0.5 px-1 py-1.5 text-center"}`}
        >
          <Settings className="h-[17px] w-[17px] shrink-0" />
          <span
            className={
              navRailExpanded
                ? "truncate text-xs font-medium"
                : "w-full truncate text-[10px] leading-tight font-medium"
            }
          >
            Настройки
          </span>
        </button>

        <div className="relative" data-ui-popover-root>
          <button
            type="button"
            data-testid="rail-profile-btn"
            onClick={() => {
              p.setRailNotificationsOpen(false);
              p.setRailProfileOpen((v) => !v);
            }}
            title={`${user.displayName} (${p.socketConnected ? "в сети" : "переподключение..."})`}
            aria-label="Профиль пользователя"
            className={`relative flex w-full items-center rounded-xl hover:bg-white/[0.06] transition ${navRailExpanded ? "flex-row gap-2.5 px-2.5 py-1.5 text-left" : "flex-col justify-center gap-0.5 px-1 py-1.5 text-center"}`}
          >
            <span className="relative inline-flex items-center justify-center shrink-0">
              <UserAvatar
                displayName={user.displayName}
                avatarUrl={user.avatarUrl}
                size="sm"
                testId="rail-self-avatar"
              />
              <span
                data-testid="self-socket-status-dot"
                title={p.socketConnected ? "Соединение активно" : "Переподключение..."}
                className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--lsm-rail)] transition-colors ${p.socketConnected ? "bg-emerald-500" : "bg-amber-400 animate-pulse"}`}
              />
            </span>
            <span
              className={
                navRailExpanded
                  ? "truncate text-xs font-medium text-slate-200"
                  : "w-full truncate text-[10px] leading-tight font-medium text-slate-400"
              }
            >
              {navRailExpanded ? user.displayName : "Профиль"}
            </span>
          </button>
          {p.railProfileOpen && (
            <ProfileMenuPopover
              user={user}
              theme={p.theme}
              statusEmojiTestId="rail-profile-status-emoji"
              className="bottom-0 left-full ml-2 w-64 shadow-2xl"
              onOpenSettings={() => {
                p.setRailProfileOpen(false);
                p.onOpenProfileSettings();
              }}
              onOpenOwnProfile={() => {
                p.setRailProfileOpen(false);
                p.onOpenOwnProfile();
              }}
              onToggleTheme={p.toggleTheme}
              onLogout={p.onLogout}
            />
          )}
        </div>
      </div>
    </nav>
  );
}

export function MobileBottomNav({
  effectiveNav,
  isExternalUser,
  totalUnreadMessages,
  unreadInboxCount,
  onSelectNav,
}: {
  effectiveNav: NavSection;
  isExternalUser: boolean;
  totalUnreadMessages: number;
  unreadInboxCount: number;
  onSelectNav: (s: NavSection) => void;
}) {
  return (
    <nav
      data-testid="mobile-bottom-nav"
      aria-label="Основная навигация"
      className="md:hidden pb-safe flex items-center border-t border-white/[0.08] bg-[var(--lsm-surface)] shrink-0 px-1"
    >
      {NAV_ITEMS.filter((it) => !it.employeeOnly || !isExternalUser).map((it) => {
        const Icon = it.icon;
        const active = effectiveNav === it.id;
        const badge =
          it.id === "chats" ? totalUnreadMessages : it.id === "mail" ? unreadInboxCount : 0;
        return (
          <button
            key={it.id}
            type="button"
            data-testid={`mobile-nav-${it.id}`}
            onClick={() => onSelectNav(it.id)}
            className={`flex-1 inline-flex flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] transition ${active ? "text-[var(--lsm-accent)] font-semibold" : "text-slate-400 font-medium"}`}
          >
            <span
              className={`relative inline-flex items-center justify-center rounded-xl px-3 py-1 transition ${active ? "bg-[var(--lsm-accent-soft)]" : ""}`}
            >
              <Icon className="h-[19px] w-[19px]" />
              {badge > 0 && (
                <span className="absolute right-1 top-0 rounded-full bg-[var(--lsm-accent)] px-1.5 text-[9px] font-semibold leading-tight text-white ring-2 ring-[var(--lsm-surface)] tabular-nums">
                  {badge > 99 ? "99+" : badge}
                </span>
              )}
            </span>
            <span>{it.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

const FOLDER_ICON_COMPONENTS: Record<ChatFolderIcon, typeof Folder> = {
  folder: Folder,
  briefcase: Briefcase,
  megaphone: Megaphone,
  users: Users,
  star: Star,
  bookmark: Bookmark,
  code: Code2,
  flame: Flame,
};
export function FolderIconGlyph({
  icon,
  className = "h-3.5 w-3.5",
}: {
  icon: ChatFolderIcon;
  className?: string;
}) {
  const Icon = FOLDER_ICON_COMPONENTS[icon] ?? Folder;
  return <Icon className={className} />;
}
