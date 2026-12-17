import {
  type ActiveGroupVideoChatDTO,
  formatBotCountLabel,
  isBotApiUser,
  isPlushkinDm,
  type PublicUser,
  type UserPresenceDTO,
} from "@lsm/shared/client";
import {
  ArrowLeft,
  Bell,
  BellOff,
  Hash,
  Megaphone,
  MessagesSquare,
  Search,
  Sparkles,
  Users,
  Video,
  X,
} from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { useConversationTyping } from "../../lib/workspaceLiveStore";
import { StatusEmojiBadge, UserAvatar } from "../UserAvatar";
import { formatTypingUsers } from "./chatUtils";

export interface ChatHeaderBarProps {
  conversationId?: string;
  title: string;
  headerSubtitleText: string;
  typingText?: string | null;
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
  activeVideoChat?: ActiveGroupVideoChatDTO | null;
  onOpenVideoChat?: () => void;
  onToggleTopics?: () => void;
  topicsOpen?: boolean;
  topicMuted?: boolean;
  onToggleTopicMute?: () => void;
  botCount?: number;
}

const ICON_BTN_BASE = "h-8 w-8 items-center justify-center rounded-full transition-colors";
const ICON_BTN = `inline-flex ${ICON_BTN_BASE}`;

export function ChatHeaderBar(p: ChatHeaderBarProps) {
  const {
    conversationId,
    title,
    headerSubtitleText,
    conversationType,
    isBroadcast,
    inCall,
    searchOpen,
    conversationAvatarUrl,
    peerUser,
    effectivePeerPresence,
  } = p;

  const liveTypers = useConversationTyping(conversationId);
  const typingText = useMemo(
    () => p.typingText ?? formatTypingUsers(liveTypers.map((u) => u.userName)),
    [p.typingText, liveTypers],
  );
  const resolvedSubtitle = typingText || headerSubtitleText;

  const isPlushkinBot = isPlushkinDm({ type: conversationType, peerUser });
  const liveVideo = p.activeVideoChat?.status === "active" ? p.activeVideoChat : null;
  // Group subtitles already carry the bot count ("5 участников · 2 бота"); channels get it appended.
  const botLabel = (p.botCount ?? 0) > 0 ? formatBotCountLabel(p.botCount ?? 0) : null;
  const groupSubtitle =
    !typingText && botLabel && !resolvedSubtitle.includes(botLabel)
      ? `${resolvedSubtitle} · ${botLabel}`
      : resolvedSubtitle;

  return (
    <div className="lsm-chat-header flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-line px-2 sm:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
        {p.onMobileBack && !inCall && (
          <button
            type="button"
            data-testid="mobile-chat-back-btn"
            onClick={p.onMobileBack}
            aria-label="Назад к списку чатов"
            className={`${ICON_BTN} shrink-0 text-fg-secondary hover:bg-tint-strong hover:text-fg md:hidden`}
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
                  className="h-9 w-9 rounded-full object-cover"
                />
              ) : (
                <div
                  className={`flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white ${getAvatarGradient(title)}`}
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
              <h3 className="lsm-chat-header-title truncate">{title}</h3>
              <p
                data-testid="chat-header-subtitle"
                className={`lsm-chat-header-subtitle truncate ${typingText ? "font-medium text-accent" : "text-fg-muted"}`}
              >
                {groupSubtitle}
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
                    className="lsm-chat-header-title truncate text-left hover:underline"
                  >
                    {title}
                  </button>
                ) : (
                  <h3 className="lsm-chat-header-title truncate">{title}</h3>
                )}
                {isPlushkinBot && (
                  <span
                    data-testid="chat-header-ai-badge"
                    className="shrink-0 rounded-md border border-accent/35 bg-accent-soft px-1.5 py-0.25 text-[10px] font-semibold text-accent"
                  >
                    AI
                  </span>
                )}
                {conversationType === "dm" && isBotApiUser(peerUser) && (
                  <span data-testid="chat-header-bot-badge" className="lsm-chip-bot shrink-0">
                    бот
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
                className={`lsm-chat-header-subtitle truncate ${typingText || effectivePeerPresence?.status === "in_call" ? "font-medium text-accent" : isPlushkinBot || effectivePeerPresence?.status === "online" ? "text-emerald-600 dark:text-emerald-400" : "text-fg-muted"}`}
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
        {liveVideo && p.onOpenVideoChat ? (
          <button
            type="button"
            data-testid="chat-header-live-video-btn"
            onClick={p.onOpenVideoChat}
            title="Открыть видеочат"
            aria-label="Открыть видеочат"
            className={`relative ${ICON_BTN} bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25`}
          >
            <Video className="h-4 w-4" />
            <span
              aria-hidden="true"
              className="lsm-live-dot absolute right-1.5 top-1.5 h-1.5 w-1.5"
            />
          </button>
        ) : (
          p.onOpenVideoChat &&
          !inCall && (
            <button
              type="button"
              data-testid="chat-header-video-btn"
              onClick={p.onOpenVideoChat}
              title="Начать видеочат"
              aria-label="Начать видеочат"
              className={`${ICON_BTN} text-fg-muted hover:bg-tint-strong hover:text-fg`}
            >
              <Video className="h-4 w-4" />
            </button>
          )
        )}
        {p.onToggleTopics && (
          <button
            type="button"
            data-testid="chat-header-topics-btn"
            onClick={p.onToggleTopics}
            aria-pressed={Boolean(p.topicsOpen)}
            title="Темы"
            aria-label="Темы"
            className={`${ICON_BTN} ${p.topicsOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
          >
            <MessagesSquare className="h-4 w-4" />
          </button>
        )}
        {p.onToggleTopicMute && (
          <button
            type="button"
            data-testid="chat-header-topic-mute-btn"
            onClick={p.onToggleTopicMute}
            aria-pressed={Boolean(p.topicMuted)}
            title={p.topicMuted ? "Включить уведомления темы" : "Отключить уведомления темы"}
            aria-label={p.topicMuted ? "Включить уведомления темы" : "Отключить уведомления темы"}
            className={`${ICON_BTN} ${p.topicMuted ? "bg-amber-500/15 text-amber-500 hover:bg-amber-500/25" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
          >
            {p.topicMuted ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
          </button>
        )}
        <button
          type="button"
          data-testid="chat-search-toggle"
          onClick={p.onToggleSearch}
          title={searchOpen ? "Скрыть поиск" : "Поиск по сообщениям"}
          aria-label={searchOpen ? "Скрыть поиск" : "Поиск по сообщениям"}
          className={`${!inCall && p.headerEndActions ? `hidden sm:inline-flex ${ICON_BTN_BASE}` : ICON_BTN} ${searchOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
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
            className={`${ICON_BTN} text-fg-muted hover:bg-tint-strong hover:text-fg`}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
