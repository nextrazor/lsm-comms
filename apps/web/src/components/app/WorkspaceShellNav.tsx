import type { ChatFolderIcon, PublicUser, UserNotificationItem } from "@lsm/shared/client";
import {
  Bell,
  BellOff,
  Bookmark,
  BookUser,
  Briefcase,
  Calendar,
  Code2,
  Compass,
  Flame,
  Folder,
  Hash,
  LogOut,
  Mail,
  Megaphone,
  MessagesSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  ShieldCheck,
  SquarePen,
  Star,
  Sun,
  UserPlus,
  Users,
  Video,
} from "lucide-react";
import { getDesktopBridge } from "../../lib/desktopBridge";
import { LsmLogoMark } from "../LsmLogoMark";
import { NotificationCenterPopover } from "../NotificationCenterPopover";
import { StatusEmojiBadge, UserAvatar } from "../UserAvatar";
import type { NavSection } from "./AppAuthGate";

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

export function ComposeMenuPopover({
  open,
  onToggle,
  size = "desktop",
  onNewDm,
  onNewGroup,
  onNewChannel,
  onDiscover,
  onExternalInvite,
}: {
  open: boolean;
  onToggle: () => void;
  size?: "desktop" | "mobile";
  onNewDm: () => void;
  onNewGroup: () => void;
  onNewChannel: () => void;
  onDiscover: () => void;
  onExternalInvite: () => void;
}) {
  const itemCls =
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition";
  return (
    <div className="relative" data-ui-popover-root>
      <button
        type="button"
        data-testid="open-compose-menu-btn"
        onClick={onToggle}
        title="Новый чат, группа или канал"
        aria-label="Новый чат, группа или канал"
        className={`flex ${size === "mobile" ? "h-8 w-8 text-slate-300" : "h-7 w-7 text-slate-400"} items-center justify-center rounded-lg transition ${open ? "bg-white/[0.08] text-slate-100" : "hover:bg-white/[0.06] hover:text-slate-100"}`}
      >
        <Plus className={size === "mobile" ? "h-[18px] w-[18px]" : "h-4 w-4"} />
      </button>
      {open && (
        <div
          className={`animate-lsm-popover absolute right-0 top-full ${size === "mobile" ? "z-50" : "z-40"} mt-1.5 w-52 rounded-xl border border-white/[0.1] bg-[var(--lsm-surface)] p-1 text-xs text-slate-200 shadow-xl`}
        >
          <button type="button" data-testid="open-new-dm-btn" onClick={onNewDm} className={itemCls}>
            <SquarePen className="h-3.5 w-3.5 text-slate-400" />
            <span>Личное сообщение</span>
          </button>
          <button
            type="button"
            data-testid="open-new-group-btn"
            onClick={onNewGroup}
            className={itemCls}
          >
            <Users className="h-3.5 w-3.5 text-slate-400" />
            <span>Новая группа</span>
          </button>
          <button
            type="button"
            data-testid="open-new-channel-btn"
            onClick={onNewChannel}
            className={itemCls}
          >
            <Hash className="h-3.5 w-3.5 text-slate-400" />
            <span>Новый канал</span>
          </button>
          <button
            type="button"
            data-testid="open-discover-channels-btn"
            onClick={onDiscover}
            className={itemCls}
          >
            <Compass className="h-3.5 w-3.5 text-slate-400" />
            <span>Каталог каналов</span>
          </button>
          <div className="my-1 border-t border-white/[0.07]" />
          <button
            type="button"
            data-testid="open-external-invite-btn"
            onClick={onExternalInvite}
            className={itemCls}
          >
            <UserPlus className="h-3.5 w-3.5 text-slate-400" />
            <span>Пригласить внешнего</span>
          </button>
        </div>
      )}
    </div>
  );
}

function ProfileMenuPopover({
  user,
  theme,
  showThemeToggle,
  statusEmojiTestId,
  className,
  onOpenSettings,
  onOpenOwnProfile,
  onToggleTheme,
  onLogout,
}: {
  user: PublicUser;
  theme: "dark" | "light";
  showThemeToggle?: boolean;
  statusEmojiTestId: string;
  className: string;
  onOpenSettings: () => void;
  onOpenOwnProfile: () => void;
  onToggleTheme: () => void;
  onLogout: () => void;
}) {
  return (
    <div
      className={`animate-lsm-popover absolute z-50 rounded-xl border border-white/[0.1] bg-[var(--lsm-surface)] p-1.5 text-xs ${className}`}
    >
      <div className="border-b border-white/[0.07] px-2.5 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-semibold text-white">{user.displayName}</span>
            <StatusEmojiBadge
              emoji={user.statusEmoji}
              statusText={user.statusText}
              className="text-sm"
              testId={statusEmojiTestId}
            />
          </div>
          {!showThemeToggle && user.role === "admin" && (
            <span className="rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
              Админ
            </span>
          )}
          {!showThemeToggle && user.role === "guest" && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
              Гость
            </span>
          )}
        </div>
        {user.statusText && (
          <div className="mt-0.5 truncate text-[11px] text-sky-300/90">{user.statusText}</div>
        )}
        {!showThemeToggle && user.jobTitle && (
          <div className="mt-0.5 truncate text-[11px] text-slate-300/80">{user.jobTitle}</div>
        )}
        <div className="mt-0.5 truncate text-[11px] text-slate-400">{user.email}</div>
      </div>
      <button
        type="button"
        data-testid="open-profile-settings-btn"
        onClick={onOpenSettings}
        className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06] transition"
      >
        <Pencil className="h-3.5 w-3.5 text-slate-400" />
        <span>Настройки профиля</span>
      </button>
      <button
        type="button"
        data-testid="open-own-profile-btn"
        onClick={onOpenOwnProfile}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06] transition"
      >
        <BookUser className="h-3.5 w-3.5 text-slate-400" />
        <span>Мой профиль</span>
      </button>
      {showThemeToggle && (
        <button
          type="button"
          data-testid="toggle-theme-btn"
          onClick={onToggleTheme}
          className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06] transition"
        >
          {theme === "dark" ? (
            <Sun className="h-3.5 w-3.5 text-slate-400" />
          ) : (
            <Moon className="h-3.5 w-3.5 text-slate-400" />
          )}
          <span>{theme === "dark" ? "Светлая тема" : "Тёмная тема"}</span>
        </button>
      )}
      <button
        type="button"
        onClick={onLogout}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-rose-400 hover:bg-rose-500/10 transition"
      >
        <LogOut className="h-3.5 w-3.5" />
        <span>Выйти из аккаунта</span>
      </button>
    </div>
  );
}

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
}

export function MobileTopHeader(p: ShellProps) {
  const { user, effectiveNav, isExternalUser } = p;
  return (
    <header className="flex md:hidden h-[52px] items-center justify-between gap-2 border-b border-white/[0.07] bg-[var(--lsm-surface)] px-3 pt-[env(safe-area-inset-top,0px)] shrink-0">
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
          />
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
            showDevicePushSettings={!getDesktopBridge()}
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
  return (
    <nav
      aria-label="Основная навигация"
      className={`hidden md:flex shrink-0 flex-col justify-between border-r border-white/[0.07] bg-[var(--lsm-rail)] py-2.5 select-none transition-[width] duration-200 ${navRailExpanded ? "w-[196px] px-2" : "w-[84px] px-1"}`}
    >
      <div className="flex flex-col gap-1">
        <div
          className={`mb-1.5 flex border-b border-white/[0.07] pb-2 ${navRailExpanded ? "flex-row items-center justify-between px-1.5" : "flex-col items-center gap-1"}`}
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
              <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                LSM
              </span>
            )}
          </div>
          <button
            type="button"
            data-testid="nav-rail-toggle-btn"
            aria-expanded={navRailExpanded}
            onClick={p.toggleNavRailExpanded}
            title={navRailExpanded ? "Свернуть панель" : "Развернуть панель"}
            aria-label={
              navRailExpanded ? "Свернуть панель навигации" : "Развернуть панель навигации"
            }
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 transition"
          >
            {navRailExpanded ? (
              <PanelLeftClose className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {NAV_ITEMS.filter((it) => !it.employeeOnly || !isExternalUser).map((it) => {
          const Icon = it.icon;
          const active = effectiveNav === it.id;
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
              className={`relative flex w-full items-center rounded-xl transition ${navRailExpanded ? "flex-row gap-2.5 px-3 py-2 text-left" : "flex-col justify-center gap-1 px-1 py-2 text-center"} ${active ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)] font-semibold" : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 font-medium"}`}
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
                    className="absolute -right-2 -top-1.5 flex min-w-[16px] items-center justify-center rounded-full bg-[var(--lsm-accent)] px-1 text-[9px] font-semibold leading-tight text-white ring-2 ring-[var(--lsm-rail)] tabular-nums"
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
        <button
          type="button"
          data-testid="toggle-theme-btn"
          onClick={p.toggleTheme}
          title={p.theme === "dark" ? "Светлая тема" : "Тёмная тема"}
          aria-label={p.theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
          className={`flex w-full items-center rounded-xl text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 transition ${navRailExpanded ? "flex-row gap-2.5 px-3 py-1.5 text-left" : "flex-col justify-center gap-0.5 px-1 py-1.5 text-center"}`}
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
            className={`flex w-full items-center rounded-xl transition ${navRailExpanded ? "flex-row gap-2.5 px-3 py-1.5 text-left" : "flex-col justify-center gap-0.5 px-1 py-1.5 text-center"} ${p.railNotificationsOpen ? "bg-white/[0.08] text-slate-100" : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"}`}
          >
            <span className="relative inline-flex items-center justify-center shrink-0">
              {p.soundEnabled || p.unreadNotificationsCount > 0 ? (
                <Bell className="h-[17px] w-[17px]" />
              ) : (
                <BellOff className="h-[17px] w-[17px]" />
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
                  ? "truncate text-xs font-medium"
                  : "w-full truncate text-[10px] leading-tight font-medium"
              }
            >
              {navRailExpanded ? "Уведомления" : "Уведомл."}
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
            showDevicePushSettings={!getDesktopBridge()}
          />
        </div>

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
