import type { PublicUser, UserPresenceDTO } from "@lsm/shared/client";
import {
  Briefcase,
  FileText,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  Phone,
  Shield,
  Tag,
  User as UserIcon,
} from "lucide-react";
import { getTagBadgeClass } from "../lib/uiHelpers";
import { useUserPresence } from "../lib/workspaceLiveStore";
import { StatusEmojiBadge, UserAvatar } from "./UserAvatar";
import { Button, Modal } from "./ui/Primitives";

export interface UserProfileModalProps {
  user: PublicUser | null;
  currentUserId: string;
  presence?: UserPresenceDTO | null;
  onClose: () => void;
  onStartDm?: (userId: string) => void;
  onStartCall?: (userId: string) => void;
  onSendEmail?: (email: string) => void;
  onEditOwnProfile?: () => void;
}
const ROLE_LABELS: Record<PublicUser["role"], string> = {
  admin: "Администратор",
  employee: "Сотрудник",
  guest: "Внешний пользователь",
  ai_agent: "ИИ-агент",
};

function formatPresenceLabel(presence?: UserPresenceDTO | null): string {
  if (!presence) return "Не в сети";
  if (presence.status === "in_call") return "В звонке";
  if (presence.status === "online") return "В сети";
  if (presence.lastSeenAt) {
    const dt = new Date(presence.lastSeenAt);
    if (!Number.isNaN(dt.getTime()))
      return `Был(а) в ${dt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
  }
  return "Не в сети";
}

export function UserProfileModal({
  user,
  currentUserId,
  presence: presenceProp,
  onClose,
  onStartDm,
  onStartCall,
  onSendEmail,
  onEditOwnProfile,
}: UserProfileModalProps) {
  const livePresence = useUserPresence(user?.id);
  if (!user) return null;
  const presence = presenceProp ?? livePresence ?? null;
  const isSelf = user.id === currentUserId;
  const DETAIL_ROWS = [
    user.fullName && {
      icon: <UserIcon className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />,
      label: "ФИО",
      value: user.fullName,
    },
    user.jobTitle && {
      icon: <Briefcase className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />,
      label: "Должность",
      value: user.jobTitle,
      testId: "user-profile-job-title",
    },
    user.phone && {
      icon: <Phone className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />,
      label: "Телефон",
      value: (
        <a href={`tel:${user.phone}`} className="text-sm text-sky-300 hover:underline break-words">
          {user.phone}
        </a>
      ),
      testId: "user-profile-phone",
    },
    user.email && {
      icon: <Mail className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />,
      label: "Email",
      value: <span className="break-all">{user.email}</span>,
    },
    user.address && {
      icon: <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />,
      label: "Адрес",
      value: user.address,
      testId: "user-profile-address",
    },
    user.bio && {
      icon: <FileText className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />,
      label: "Описание",
      value: <span className="whitespace-pre-wrap text-fg-secondary">{user.bio}</span>,
      testId: "user-profile-bio",
    },
  ].filter(Boolean) as Array<{
    icon: React.ReactNode;
    label: string;
    value: React.ReactNode;
    testId?: string;
  }>;

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      testId="user-profile-modal"
      ariaLabel={`Профиль: ${user.displayName}`}
      bodyClassName="flex flex-1 min-h-0 flex-col overflow-hidden"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {isSelf ? (
            onEditOwnProfile && (
              <Button
                variant="primary"
                data-testid="user-profile-edit-btn"
                icon={<Pencil className="h-3.5 w-3.5" />}
                onClick={() => {
                  onClose();
                  onEditOwnProfile();
                }}
              >
                Редактировать профиль
              </Button>
            )
          ) : (
            <>
              {onSendEmail && user.email && (
                <Button
                  variant="secondary"
                  icon={<Mail className="h-3.5 w-3.5" />}
                  onClick={() => {
                    onClose();
                    onSendEmail(user.email!);
                  }}
                >
                  Письмо
                </Button>
              )}
              {onStartCall && (
                <Button
                  variant="secondary"
                  icon={<Phone className="h-3.5 w-3.5" />}
                  onClick={() => {
                    onClose();
                    onStartCall(user.id);
                  }}
                >
                  Позвонить
                </Button>
              )}
              {onStartDm && (
                <Button
                  variant="primary"
                  icon={<MessageSquare className="h-3.5 w-3.5" />}
                  onClick={() => {
                    onClose();
                    onStartDm(user.id);
                  }}
                >
                  Написать
                </Button>
              )}
            </>
          )}
        </div>
      }
    >
      <div className="relative border-b border-line bg-gradient-to-br from-sky-500/15 via-indigo-500/10 to-transparent px-5 pt-5 pb-4">
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="absolute right-3 top-3 rounded-lg p-1.5 text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
        >
          ✕
        </button>
        <div className="flex items-center gap-4">
          <UserAvatar
            displayName={user.displayName}
            avatarUrl={user.avatarUrl}
            size="2xl"
            presenceStatus={presence?.status ?? null}
            testId="user-profile-avatar"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h2
                data-testid="user-profile-display-name"
                className="truncate text-lg font-semibold text-fg"
              >
                {user.displayName}
              </h2>
              <StatusEmojiBadge
                emoji={user.statusEmoji}
                statusText={user.statusText}
                className="text-lg"
                testId="user-profile-status-emoji"
              />
            </div>
            {user.fullName && user.fullName !== user.displayName && (
              <div
                data-testid="user-profile-full-name"
                className="truncate text-xs text-fg-secondary"
              >
                {user.fullName}
              </div>
            )}
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span
                data-testid="user-profile-role"
                className="inline-flex items-center gap-1 rounded-md bg-tint px-2 py-0.5 text-[11px] font-medium text-fg-secondary"
              >
                <Shield className="h-3 w-3 text-sky-400" />
                {ROLE_LABELS[user.role]}
              </span>
              <span className="text-[11px] text-fg-muted">{formatPresenceLabel(presence)}</span>
            </div>
          </div>
        </div>
        {(user.statusEmoji || user.statusText) && (
          <div
            data-testid="user-profile-status-banner"
            className="mt-3 flex items-center gap-2 rounded-xl border border-line bg-black/25 px-3 py-2 text-xs text-fg-secondary"
          >
            {user.statusEmoji && <span className="text-base leading-none">{user.statusEmoji}</span>}
            <span className="min-w-0 flex-1 break-words">
              {user.statusText || "Статус установлен"}
            </span>
          </div>
        )}
      </div>

      <div className="lsm-scroll flex-1 overflow-y-auto px-5 py-4 space-y-3 text-xs">
        {DETAIL_ROWS.map((row) => (
          <div key={row.label} className="flex items-start gap-2.5" data-testid={row.testId}>
            {row.icon}
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-fg-muted">{row.label}</div>
              <div className="text-sm text-fg break-words">{row.value}</div>
            </div>
          </div>
        ))}
        {user.tags.length > 0 && (
          <div className="flex items-start gap-2.5 pt-1">
            <Tag className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />
            <div className="min-w-0 flex-1">
              <div className="mb-1 text-[11px] text-fg-muted">Теги</div>
              <div className="flex flex-wrap gap-1.5">
                {user.tags.map((tag) => (
                  <span
                    key={tag}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${getTagBadgeClass(tag)}`}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
