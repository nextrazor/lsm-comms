import {
  isPlushkinBotConversation,
  type PublicUser,
  type UserPresenceDTO,
} from "@lsm/shared/client";
import { ArrowLeft, Hash, Megaphone, Search, Sparkles, Users, X } from "lucide-react";
import type { ReactNode } from "react";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { StatusEmojiBadge, UserAvatar } from "../UserAvatar";

export interface ChatHeaderBarProps {
  title: string;
  headerSubtitleText: string;
  typingText: string | null;
  conversationType?: "dm" | "group" | "channel" | "meeting";
  isBroadcast: boolean;
  inCall: boolean;
  canModerate: boolean;
  selectionMode: boolean;
  cleanOpen: boolean;
  mediaDrawerOpen: boolean;
  searchOpen: boolean;
  conversationAvatarUrl?: string | null;
  peerUser?: PublicUser | null;
  effectivePeerPresence?: UserPresenceDTO | null;
  headerActions?: ReactNode;
  headerEndActions?: ReactNode;
  onMobileBack?: () => void;
  onOpenConversationInfo?: () => void;
  onOpenUserProfile?: (userId: string) => void;
  onOpenClean: () => void;
  onToggleMediaDrawer: () => void;
  onToggleSearch: () => void;
  onClosePanel?: () => void;
}

export function ChatHeaderBar(p: ChatHeaderBarProps) {
  const {
    title,
    headerSubtitleText,
    typingText,
    conversationType,
    isBroadcast,
    inCall,
    searchOpen,
    conversationAvatarUrl,
    peerUser,
    effectivePeerPresence,
  } = p;

  const isPlushkinBot = isPlushkinBotConversation({ type: conversationType, peerUser });

  return (
    <div className="flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-2.5 sm:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
        {p.onMobileBack && !inCall && (
          <button
            type="button"
            data-testid="mobile-chat-back-btn"
            onClick={p.onMobileBack}
            aria-label="Назад к списку чатов"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-secondary hover:bg-tint-strong hover:text-fg transition md:hidden"
          >
            <ArrowLeft className="h-4.5 w-4.5" />
          </button>
        )}
        {conversationType === "group" || conversationType === "channel" ? (
          <button
            type="button"
            data-testid="chat-header-info-btn"
            onClick={() => p.onOpenConversationInfo?.()}
            title={
              conversationType === "channel"
                ? "Информация и настройки канала"
                : "Информация и настройки группы"
            }
            className="-mx-1 flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-0.5 text-left hover:bg-tint transition sm:gap-2.5"
          >
            <div className="relative shrink-0">
              {conversationAvatarUrl ? (
                <img
                  src={conversationAvatarUrl}
                  alt={title}
                  loading="lazy"
                  decoding="async"
                  data-testid="chat-header-conv-avatar"
                  className="h-8 w-8 rounded-full object-cover ring-1 ring-line-strong"
                />
              ) : (
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white ${getAvatarGradient(title)}`}
                >
                  {conversationType === "channel" ? (
                    isBroadcast ? (
                      <Megaphone className="h-4 w-4" />
                    ) : (
                      <Hash className="h-4 w-4" />
                    )
                  ) : (
                    <Users className="h-4 w-4" />
                  )}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-sm font-semibold leading-tight text-fg">{title}</h3>
              <p
                data-testid="chat-header-subtitle"
                className={`mt-0.5 truncate text-[11px] leading-tight ${typingText ? "font-medium text-accent" : "text-fg-secondary"}`}
              >
                {headerSubtitleText}
              </p>
            </div>
          </button>
        ) : (
          <>
            {!inCall && (
              <div className="relative shrink-0">
                {isPlushkinBot ? (
                  <div
                    data-testid="chat-header-plushkin-avatar"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-accent/40 bg-accent-soft text-accent"
                  >
                    <Sparkles className="h-4 w-4" />
                  </div>
                ) : conversationType === "dm" && peerUser ? (
                  <button
                    type="button"
                    data-testid="chat-header-peer-avatar-btn"
                    onClick={() => p.onOpenUserProfile?.(peerUser.id)}
                    title={`Открыть профиль: ${peerUser.displayName}`}
                    className="rounded-full focus:outline-none focus:ring-2 focus:ring-accent/60"
                  >
                    <UserAvatar
                      displayName={peerUser.displayName}
                      avatarUrl={peerUser.avatarUrl}
                      size="md"
                      testId="chat-header-peer-avatar"
                    />
                  </button>
                ) : (
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white ${getAvatarGradient(title)}`}
                  >
                    {getInitials(title)}
                  </div>
                )}
                {isPlushkinBot ? (
                  <span
                    data-testid="chat-header-presence-dot"
                    title="ИИ-ассистент всегда онлайн"
                    className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-emerald-500"
                  />
                ) : (
                  effectivePeerPresence &&
                  effectivePeerPresence.status !== "offline" && (
                    <span
                      data-testid="chat-header-presence-dot"
                      title={effectivePeerPresence.status === "in_call" ? "В звонке" : "В сети"}
                      className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface ${effectivePeerPresence.status === "in_call" ? "bg-accent" : "bg-emerald-500"}`}
                    />
                  )
                )}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                {conversationType === "dm" && peerUser && !isPlushkinBot && p.onOpenUserProfile ? (
                  <button
                    type="button"
                    data-testid="chat-header-peer-name-btn"
                    onClick={() => p.onOpenUserProfile?.(peerUser.id)}
                    className="truncate text-left text-sm font-semibold leading-tight text-fg hover:underline"
                  >
                    {title}
                  </button>
                ) : (
                  <h3 className="truncate text-sm font-semibold leading-tight text-fg">{title}</h3>
                )}
                {isPlushkinBot && (
                  <span
                    data-testid="chat-header-ai-badge"
                    className="shrink-0 rounded-md border border-accent/35 bg-accent-soft px-1.5 py-0.25 text-[10px] font-semibold text-accent"
                  >
                    AI
                  </span>
                )}
                {conversationType === "dm" && !isPlushkinBot && peerUser?.statusEmoji && (
                  <StatusEmojiBadge
                    emoji={peerUser.statusEmoji}
                    statusText={peerUser.statusText}
                    className="text-sm"
                    testId="chat-header-status-emoji"
                  />
                )}
              </div>
              <p
                data-testid="chat-header-subtitle"
                className={`mt-0.5 truncate text-[11px] leading-tight ${typingText || effectivePeerPresence?.status === "in_call" ? "font-medium text-accent" : isPlushkinBot || effectivePeerPresence?.status === "online" ? "text-emerald-600 dark:text-emerald-400" : "text-fg-muted"}`}
              >
                {typingText
                  ? typingText
                  : isPlushkinBot
                    ? title && title !== "Плюшкин"
                      ? "Плюшкин · Поиск · Анализ · Код · /help"
                      : "ИИ-ассистент · Поиск · Анализ · Код · /help"
                    : conversationType === "dm" && peerUser?.statusText
                      ? `${headerSubtitleText} · ${peerUser.statusText}`
                      : headerSubtitleText}
              </p>
            </div>
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
        {p.headerActions}
        {p.headerActions && !inCall && (
          <span aria-hidden="true" className="hidden sm:block mx-1 h-4 w-px bg-line-strong" />
        )}
        <button
          type="button"
          data-testid="chat-search-toggle"
          onClick={p.onToggleSearch}
          title={searchOpen ? "Скрыть поиск" : "Поиск по сообщениям"}
          aria-label={searchOpen ? "Скрыть поиск" : "Поиск по сообщениям"}
          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${searchOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
        >
          <Search className="h-4 w-4" />
        </button>
        {p.headerEndActions}
        {inCall && p.onClosePanel && (
          <button
            type="button"
            data-testid="close-call-chat-btn"
            onClick={p.onClosePanel}
            title="Закрыть чат"
            aria-label="Закрыть чат"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-tint-strong hover:text-fg transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
