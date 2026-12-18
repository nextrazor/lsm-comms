import type { PublicUser } from "@lsm/shared/client";
import { BookUser, Download, LogOut, Settings } from "lucide-react";
import { StatusEmojiBadge } from "../UserAvatar";

export function ProfileMenuPopover({
  user,
  statusEmojiTestId,
  className,
  onOpenSettings,
  onOpenOwnProfile,
  onOpenDownloadApps,
  onLogout,
}: {
  user: PublicUser;
  statusEmojiTestId: string;
  className: string;
  onOpenSettings: () => void;
  onOpenOwnProfile: () => void;
  onOpenDownloadApps?: () => void;
  onLogout: () => void;
}) {
  return (
    <div
      className={`animate-lsm-popover absolute z-[90] rounded-xl border border-line-strong bg-surface p-1.5 text-xs text-fg ${className}`}
    >
      <div className="border-b border-line px-2.5 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-semibold text-fg">{user.displayName}</span>
            <StatusEmojiBadge
              emoji={user.statusEmoji}
              statusText={user.statusText}
              className="text-sm"
              testId={statusEmojiTestId}
            />
          </div>
          {user.role === "admin" && (
            <span className="rounded bg-tint-strong px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary">
              Админ
            </span>
          )}
          {user.role === "guest" && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
              Гость
            </span>
          )}
        </div>
        {user.statusText && (
          <div className="mt-0.5 truncate text-[11px] text-accent">{user.statusText}</div>
        )}
        {user.jobTitle && (
          <div className="mt-0.5 truncate text-[11px] text-fg-secondary">{user.jobTitle}</div>
        )}
        <div className="mt-0.5 truncate text-[11px] text-fg-muted">{user.email}</div>
      </div>
      <button
        type="button"
        data-testid="open-profile-settings-btn"
        onClick={onOpenSettings}
        className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-fg hover:bg-surface-hover transition cursor-pointer"
      >
        <Settings className="h-3.5 w-3.5 text-fg-muted" />
        <span>Настройки</span>
      </button>
      <button
        type="button"
        data-testid="open-own-profile-btn"
        onClick={onOpenOwnProfile}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-fg hover:bg-surface-hover transition cursor-pointer"
      >
        <BookUser className="h-3.5 w-3.5 text-fg-muted" />
        <span>Мой профиль</span>
      </button>
      {onOpenDownloadApps && (
        <button
          type="button"
          data-testid="mobile-profile-download-app-btn"
          onClick={onOpenDownloadApps}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-fg hover:bg-surface-hover transition cursor-pointer"
        >
          <Download className="h-3.5 w-3.5 text-fg-muted" />
          <span>Скачать приложение</span>
        </button>
      )}
      <div className="my-1 border-t border-line" />
      <button
        type="button"
        onClick={onLogout}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
      >
        <LogOut className="h-3.5 w-3.5" />
        <span>Выйти из аккаунта</span>
      </button>
    </div>
  );
}
