import { useRef } from "react";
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
  X,
} from "lucide-react";
import type { PublicUser, UserPresenceDTO } from "@lsm/shared";
import { getTagBadgeClass } from "../lib/uiHelpers";
import { useModalA11y } from "../lib/useModalA11y";
import { StatusEmojiBadge, UserAvatar } from "./UserAvatar";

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
    if (!Number.isNaN(dt.getTime())) {
      return `Был(а) в ${dt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
    }
  }
  return "Не в сети";
}

export function UserProfileModal({
  user,
  currentUserId,
  presence,
  onClose,
  onStartDm,
  onStartCall,
  onSendEmail,
  onEditOwnProfile,
}: UserProfileModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open: Boolean(user), onClose, containerRef: modalRef });

  if (!user) return null;

  const isSelf = user.id === currentUserId;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Профиль: ${user.displayName}`}
        data-testid="user-profile-modal"
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--lsm-surface)] shadow-2xl"
      >
        {/* Top Banner */}
        <div className="relative border-b border-white/[0.08] bg-gradient-to-br from-sky-500/15 via-indigo-500/10 to-transparent px-5 pt-5 pb-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="absolute right-3 top-3 rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white transition"
          >
            <X className="h-4 w-4" />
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
                  className="truncate text-lg font-semibold text-white"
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
                  className="truncate text-xs text-slate-300"
                >
                  {user.fullName}
                </div>
              )}
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span
                  data-testid="user-profile-role"
                  className="inline-flex items-center gap-1 rounded-md bg-white/[0.08] px-2 py-0.5 text-[11px] font-medium text-slate-200"
                >
                  <Shield className="h-3 w-3 text-sky-400" />
                  {ROLE_LABELS[user.role]}
                </span>
                <span className="text-[11px] text-slate-400">
                  {formatPresenceLabel(presence)}
                </span>
              </div>
            </div>
          </div>

          {(user.statusEmoji || user.statusText) && (
            <div
              data-testid="user-profile-status-banner"
              className="mt-3 flex items-center gap-2 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-xs text-slate-200"
            >
              {user.statusEmoji && <span className="text-base leading-none">{user.statusEmoji}</span>}
              <span className="min-w-0 flex-1 break-words">
                {user.statusText || "Статус установлен"}
              </span>
            </div>
          )}
        </div>

        {/* Details */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 text-xs">
          {user.fullName && (
            <div className="flex items-start gap-2.5">
              <UserIcon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-400">ФИО</div>
                <div className="text-sm text-white break-words">{user.fullName}</div>
              </div>
            </div>
          )}

          {user.jobTitle && (
            <div className="flex items-start gap-2.5" data-testid="user-profile-job-title">
              <Briefcase className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-400">Должность</div>
                <div className="text-sm text-white break-words">{user.jobTitle}</div>
              </div>
            </div>
          )}

          {user.phone && (
            <div className="flex items-start gap-2.5" data-testid="user-profile-phone">
              <Phone className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-400">Телефон</div>
                <a
                  href={`tel:${user.phone}`}
                  className="text-sm text-sky-300 hover:underline break-words"
                >
                  {user.phone}
                </a>
              </div>
            </div>
          )}

          {user.email && (
            <div className="flex items-start gap-2.5">
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-400">Email</div>
                <div className="text-sm text-white break-all">{user.email}</div>
              </div>
            </div>
          )}

          {user.address && (
            <div className="flex items-start gap-2.5" data-testid="user-profile-address">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-400">Адрес</div>
                <div className="text-sm text-white break-words">{user.address}</div>
              </div>
            </div>
          )}

          {user.bio && (
            <div className="flex items-start gap-2.5" data-testid="user-profile-bio">
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-400">Описание</div>
                <div className="whitespace-pre-wrap text-sm text-slate-200 break-words">
                  {user.bio}
                </div>
              </div>
            </div>
          )}

          {user.tags.length > 0 && (
            <div className="flex items-start gap-2.5 pt-1">
              <Tag className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <div className="min-w-0 flex-1">
                <div className="mb-1 text-[11px] text-slate-400">Теги</div>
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

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/[0.08] px-5 py-3">
          {isSelf ? (
            onEditOwnProfile && (
              <button
                type="button"
                data-testid="user-profile-edit-btn"
                onClick={() => {
                  onClose();
                  onEditOwnProfile();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--lsm-accent)] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 transition"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Редактировать профиль</span>
              </button>
            )
          ) : (
            <>
              {onSendEmail && user.email && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSendEmail(user.email!);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.06] transition"
                >
                  <Mail className="h-3.5 w-3.5" />
                  <span>Письмо</span>
                </button>
              )}
              {onStartCall && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartCall(user.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.06] transition"
                >
                  <Phone className="h-3.5 w-3.5" />
                  <span>Позвонить</span>
                </button>
              )}
              {onStartDm && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartDm(user.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--lsm-accent)] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 transition"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>Написать</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
