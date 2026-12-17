import {
  type ConversationSummaryDTO,
  getLiveVideoChat,
  isInGroupVideoChat,
} from "@lsm/shared/client";
import { Bot, Link2, LogOut, Video } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import type { ChatPanelTelegramProps } from "../../hooks/useChatTelegramState";
import type { useDirectCalls } from "../../hooks/useDirectCalls";
import type { ActiveCallState } from "../../hooks/useMeetingsDomain";
import { isConversationMuted, type useMessengerDomain } from "../../hooks/useMessengerDomain";
import { OPEN_GROUP_INVITE_EVENT } from "../../lib/inviteLinkIntercept";
import {
  OPEN_MEDIA_LIBRARY_ITEM_EVENT,
  type OpenMediaLibraryItemDetail,
} from "../chat/MediaLibraryItemModal";
import { OPEN_EMOJI_PACK_EVENT, type OpenEmojiPackEventDetail } from "../EmojiRenderer";
import type { ContextMenuPoint } from "../ui/ContextMenuSurface";
import { Button, Modal } from "../ui/Primitives";
import { ConversationContextMenu } from "./ConversationContextMenu";

const ConversationInfoModal = lazy(() =>
  import("../ConversationInfoModal").then((m) => ({ default: m.ConversationInfoModal })),
);
const GroupInviteLinksSection = lazy(() =>
  import("../chat/GroupInviteLinksSection").then((m) => ({ default: m.GroupInviteLinksSection })),
);
const ChatBotsModal = lazy(() =>
  import("../chat/ChatBotsModal").then((m) => ({ default: m.ChatBotsModal })),
);
const InviteJoinModal = lazy(() =>
  import("../chat/InviteJoinModal").then((m) => ({ default: m.InviteJoinModal })),
);
const EmojiPackModal = lazy(() =>
  import("../chat/EmojiPackModal").then((m) => ({ default: m.EmojiPackModal })),
);
const MediaLibraryItemModal = lazy(() =>
  import("../chat/MediaLibraryItemModal").then((m) => ({ default: m.MediaLibraryItemModal })),
);

type Messenger = ReturnType<typeof useMessengerDomain>;

/** Workspace glue for groups: video-chat entry points, sidebar context menu and group modals. */
export function useWorkspaceTelegram(o: {
  token: string;
  userId: string;
  messenger: Messenger;
  directCalls: ReturnType<typeof useDirectCalls>;
  activeCall: ActiveCallState | null;
  setIsCallMinimized: (v: boolean) => void;
  onSelectConv: (id: string) => void;
  /** Guests get 403 from video-chat endpoints: every entry point is hidden for them. */
  isExternalUser?: boolean;
  /** Controlled desktop topics pane visibility (synced with compact chat list width). */
  topicsPaneOpen?: boolean;
  onTopicsPaneOpenChange?: (open: boolean) => void;
}) {
  const [panel, setPanel] = useState<{ kind: "invites" | "bots"; convId: string } | null>(null);
  const [ctx, setCtx] = useState<{ conv: ConversationSummaryDTO; point: ContextMenuPoint } | null>(
    null,
  );
  const [leaveTarget, setLeaveTarget] = useState<ConversationSummaryDTO | null>(null);
  const ref = useRef(o);
  ref.current = o;

  const openGroupVideoChat = useCallback((convId: string, withVideo = true) => {
    const { messenger, directCalls, activeCall } = ref.current;
    const conv = messenger.conversationsRef.current.find((c) => c.id === convId);
    const live = getLiveVideoChat(conv?.activeVideoChat);
    if (isInGroupVideoChat(live, activeCall?.session.meeting.id)) {
      ref.current.setIsCallMinimized(false);
      return;
    }
    void (live
      ? directCalls.handleJoinGroupVideoChat(convId, withVideo)
      : directCalls.handleStartGroupVideoChat(convId, withVideo));
  }, []);
  const onContextMenuConversation = useCallback(
    (conv: ConversationSummaryDTO, point: ContextMenuPoint) => setCtx({ conv, point }),
    [],
  );
  const openConversation = useCallback((id: string, conv?: ConversationSummaryDTO) => {
    const { messenger, token, onSelectConv } = ref.current;
    if (!messenger.conversationsRef.current.some((c) => c.id === id)) {
      if (conv) messenger.setConversations((p) => [conv, ...p.filter((c) => c.id !== id)]);
      else void messenger.refreshConversations(token);
    }
    onSelectConv(id);
  }, []);
  const openTopics = useCallback(
    (id: string) => {
      ref.current.onTopicsPaneOpenChange?.(true);
      openConversation(id);
    },
    [openConversation],
  );

  /** Sidebar "Покинуть группу/канал" for any row (not only the open chat). */
  const leaveConversation = useCallback(async (conv: ConversationSummaryDTO) => {
    const { messenger, token, userId } = ref.current;
    await api.removeConversationMember(token, conv.id, userId);
    messenger.setConversations((p) => p.filter((c) => c.id !== conv.id));
    messenger.setSelectedConversationId((cur) => (cur === conv.id ? null : cur));
    await messenger.refreshConversations(token);
  }, []);

  const chatPanelTelegram = (
    conv: ConversationSummaryDTO,
    canManage: boolean,
  ): ChatPanelTelegramProps | undefined =>
    conv.type === "group" || conv.type === "channel"
      ? {
          topicsEnabled: Boolean(conv.topicsEnabled),
          conversationMuted: isConversationMuted(conv),
          // Video chats exist only in groups; channels keep topics/bots props only.
          activeVideoChat: conv.type === "group" ? (conv.activeVideoChat ?? null) : null,
          botCount: conv.botCount ?? 0,
          inVideoChat: isInGroupVideoChat(conv.activeVideoChat, o.activeCall?.session.meeting.id),
          canEndVideoChat: canManage || conv.activeVideoChat?.startedById === o.userId,
          videoChatEnabled: !o.isExternalUser,
          onOpenVideoChat: () => openGroupVideoChat(conv.id),
          onEndVideoChat: () => void o.directCalls.handleEndGroupVideoChat(conv.id),
          onForumUnreadChange: (unreadCount: number) =>
            o.messenger.setConversations((prev) =>
              prev.map((c) =>
                c.id === conv.id && c.unreadCount !== unreadCount ? { ...c, unreadCount } : c,
              ),
            ),
          topicsPaneOpen: o.topicsPaneOpen,
          onTopicsPaneOpenChange: o.onTopicsPaneOpenChange,
        }
      : undefined;

  return {
    panel,
    setPanel,
    ctx,
    setCtx,
    openGroupVideoChat,
    leaveTarget,
    setLeaveTarget,
    leaveConversation,
    /** Sidebar/context-menu video-chat entry: undefined for guests so the UI hides it. */
    videoChatEntry: o.isExternalUser ? undefined : openGroupVideoChat,
    isExternalUser: Boolean(o.isExternalUser),
    onContextMenuConversation,
    openConversation,
    openTopics,
    chatPanelTelegram,
  };
}

const TRIGGER =
  "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm text-fg transition hover:bg-tint";

export function WorkspaceTelegramModals({
  tg,
  token,
  messenger,
  activeConversation,
  canManage,
  groupInviteCode,
  onConsumeGroupInviteCode,
}: {
  tg: ReturnType<typeof useWorkspaceTelegram>;
  token: string;
  messenger: Messenger;
  activeConversation: ConversationSummaryDTO | null;
  canManage: boolean;
  groupInviteCode: string | null;
  onConsumeGroupInviteCode: () => void;
}) {
  const groupLike =
    activeConversation &&
    (activeConversation.type === "group" || activeConversation.type === "channel")
      ? activeConversation
      : null;
  const panelConv = tg.panel
    ? (messenger.conversations.find((c) => c.id === tg.panel?.convId) ?? null)
    : null;
  const onUpdated = (u: ConversationSummaryDTO) =>
    messenger.setConversations((p) => p.map((c) => (c.id === u.id ? u : c)));
  const openPanel = (kind: "invites" | "bots", convId: string) => {
    messenger.setConversationInfoOpen(false);
    tg.setPanel({ kind, convId });
  };
  const live = getLiveVideoChat(groupLike?.activeVideoChat);
  // `/join/:code` links clicked inside chat messages (or desktop context menu) open in place.
  const [inAppInviteCode, setInAppInviteCode] = useState<string | null>(null);
  const [emojiPackTarget, setEmojiPackTarget] = useState<OpenEmojiPackEventDetail | null>(null);
  const [mediaItemTarget, setMediaItemTarget] = useState<OpenMediaLibraryItemDetail | null>(null);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const code = (e as CustomEvent<{ code?: string }>).detail?.code;
      if (code) setInAppInviteCode(code);
    };
    const onOpenEmojiPack = (e: Event) => {
      const detail = (e as CustomEvent<OpenEmojiPackEventDetail>).detail;
      if (detail?.slug || detail?.itemId) setEmojiPackTarget(detail);
    };
    const onOpenMediaItem = (e: Event) => {
      const detail = (e as CustomEvent<OpenMediaLibraryItemDetail>).detail;
      if (detail?.itemId) setMediaItemTarget(detail);
    };
    window.addEventListener(OPEN_GROUP_INVITE_EVENT, onOpen);
    window.addEventListener(OPEN_EMOJI_PACK_EVENT, onOpenEmojiPack);
    window.addEventListener(OPEN_MEDIA_LIBRARY_ITEM_EVENT, onOpenMediaItem);
    const unsubDesktop = window.lsmDesktop?.onOpenInviteCode?.((code) => {
      if (code) setInAppInviteCode(code);
    });
    return () => {
      window.removeEventListener(OPEN_GROUP_INVITE_EVENT, onOpen);
      window.removeEventListener(OPEN_EMOJI_PACK_EVENT, onOpenEmojiPack);
      window.removeEventListener(OPEN_MEDIA_LIBRARY_ITEM_EVENT, onOpenMediaItem);
      unsubDesktop?.();
    };
  }, []);
  const inviteCode = groupInviteCode ?? inAppInviteCode;
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const leaveTarget = tg.leaveTarget;
  const closeLeave = () => {
    if (leaving) return;
    setLeaveError(null);
    tg.setLeaveTarget(null);
  };

  return (
    <Suspense fallback={null}>
      {messenger.conversationInfoOpen && groupLike && (
        <ConversationInfoModal
          open={messenger.conversationInfoOpen}
          token={token}
          conversation={groupLike}
          canManage={canManage}
          onClose={() => messenger.setConversationInfoOpen(false)}
          onUpdated={onUpdated}
          onOpenMembers={() => messenger.setMembersModalOpen(true)}
          onLeaveConversation={messenger.handleLeaveConversation}
          extraActions={
            <div className="-mx-2.5 space-y-0.5" data-testid="conv-info-telegram-actions">
              {(canManage || groupLike.myRole === "moderator") && (
                <button
                  type="button"
                  data-testid="conv-info-invites-btn"
                  className={TRIGGER}
                  onClick={() => openPanel("invites", groupLike.id)}
                >
                  <Link2 className="h-4 w-4 text-accent" />
                  <span className="flex-1">
                    {canManage ? "Приглашения и приватность" : "Заблокированные участники"}
                  </span>
                </button>
              )}
              {!tg.isExternalUser && (
                <button
                  type="button"
                  data-testid="conv-info-bots-btn"
                  className={TRIGGER}
                  onClick={() => openPanel("bots", groupLike.id)}
                >
                  <Bot className="h-4 w-4 text-violet-500" />
                  <span className="flex-1">Боты</span>
                  <span className="text-xs text-fg-muted">{groupLike.botCount ?? 0}</span>
                </button>
              )}
              {groupLike.type === "group" && tg.videoChatEntry && (
                <button
                  type="button"
                  data-testid="conv-info-video-chat-btn"
                  className={TRIGGER}
                  onClick={() => {
                    messenger.setConversationInfoOpen(false);
                    tg.openGroupVideoChat(groupLike.id);
                  }}
                >
                  <Video className={`h-4 w-4 ${live ? "text-emerald-500" : "text-accent"}`} />
                  <span className="flex-1">
                    {live ? "Присоединиться к видеочату" : "Начать видеочат"}
                  </span>
                  {live && <span className="lsm-chip-live">В эфире · {live.participantCount}</span>}
                </button>
              )}
            </div>
          }
        />
      )}
      {tg.panel?.kind === "invites" && panelConv && (
        <GroupInviteLinksSection
          open
          onClose={() => tg.setPanel(null)}
          token={token}
          conversation={panelConv}
          canManage={panelConv.myRole === "owner" || panelConv.myRole === "admin" || canManage}
          canModerate={
            panelConv.myRole === "owner" ||
            panelConv.myRole === "admin" ||
            panelConv.myRole === "moderator" ||
            canManage
          }
          onUpdated={onUpdated}
        />
      )}
      {!tg.isExternalUser && tg.panel?.kind === "bots" && panelConv && (
        <ChatBotsModal
          open
          onClose={() => tg.setPanel(null)}
          token={token}
          conversation={panelConv}
          canManage={panelConv.myRole === "owner" || panelConv.myRole === "admin" || canManage}
          onOpenConversation={(c) => tg.openConversation(c.id, c)}
        />
      )}
      {inviteCode && (
        <InviteJoinModal
          key={inviteCode}
          token={token}
          code={inviteCode}
          onClose={() => {
            if (groupInviteCode) onConsumeGroupInviteCode();
            setInAppInviteCode(null);
          }}
          onOpenConversation={tg.openConversation}
        />
      )}
      {emojiPackTarget && (
        <EmojiPackModal
          key={emojiPackTarget.slug ?? emojiPackTarget.itemId ?? "pack"}
          token={token}
          mode="view"
          slug={emojiPackTarget.slug}
          itemId={emojiPackTarget.itemId}
          onClose={() => setEmojiPackTarget(null)}
        />
      )}
      {mediaItemTarget && (
        <MediaLibraryItemModal
          key={mediaItemTarget.itemId}
          token={token}
          target={mediaItemTarget}
          onClose={() => setMediaItemTarget(null)}
        />
      )}
      {tg.ctx && (
        <ConversationContextMenu
          conv={tg.ctx.conv}
          point={tg.ctx.point}
          onClose={() => tg.setCtx(null)}
          onTogglePin={messenger.handleTogglePinConversation}
          onToggleMute={(c) => void messenger.handleToggleMuteConversation(c)}
          onToggleUnread={(c) => void messenger.handleToggleUnreadConversation(c)}
          onToggleArchive={(c) => void messenger.handleToggleArchiveConversation(c)}
          onOpenFolders={messenger.setAssignFoldersConv}
          onOpenTopics={(c) => tg.openTopics(c.id)}
          onOpenVideoChat={tg.videoChatEntry ? (c) => tg.videoChatEntry?.(c.id) : undefined}
          onLeave={tg.setLeaveTarget}
        />
      )}
      <Modal
        open={Boolean(leaveTarget)}
        onClose={closeLeave}
        size="sm"
        testId="conv-leave-dialog"
        title={leaveTarget?.type === "channel" ? "Покинуть канал?" : "Покинуть группу?"}
        icon={<LogOut className="h-4 w-4 text-rose-400" />}
        bodyClassName="space-y-4 p-4"
      >
        <p className="text-xs text-fg-secondary">
          Вы выйдете из «{leaveTarget?.title}». Вернуться можно по приглашению.
        </p>
        {leaveError && <p className="text-xs text-danger">{leaveError}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" disabled={leaving} onClick={closeLeave}>
            Отмена
          </Button>
          <Button
            variant="danger"
            size="sm"
            loading={leaving}
            data-testid="conv-leave-confirm-btn"
            onClick={async () => {
              if (!leaveTarget) return;
              setLeaving(true);
              setLeaveError(null);
              try {
                await tg.leaveConversation(leaveTarget);
                tg.setLeaveTarget(null);
              } catch (err) {
                setLeaveError(err instanceof Error ? err.message : "Не удалось покинуть чат");
              } finally {
                setLeaving(false);
              }
            }}
          >
            Покинуть
          </Button>
        </div>
      </Modal>
    </Suspense>
  );
}
