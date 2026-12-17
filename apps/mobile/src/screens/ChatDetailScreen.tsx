import { getTopicPermissions, isInGroupVideoChat } from "@lsm/shared/client";
import { useCallback, useState } from "react";
import { isConversationMuted } from "../chatUtils";
import { MobileChatBotsModal } from "../components/chat/MobileChatBotsModal";
import { MobileGroupTopicsView } from "../components/chat/MobileGroupTopicsView";
import { MobileGroupVideoChatBanner } from "../components/chat/MobileGroupVideoChatBanner";
import { useChatTelegramState } from "../components/chat/useChatTelegramState";
import { SwipeBackContainer } from "../components/SwipeBackContainer";
import {
  canManageConversationBots,
  resolveTopicBaseCanPost,
} from "../lib/mobileChatTelegramHelpers";
import { ChatDetailBody, type ChatDetailBodyProps } from "./ChatDetailBody";

export type ChatDetailScreenProps = Omit<
  ChatDetailBodyProps,
  | "telegram"
  | "videoChatBanner"
  | "topicsSlot"
  | "onOpenBots"
  | "onGroupVideoChat"
  | "onSelectionModeChange"
> & {
  /** Starts/joins a group LiveKit video chat through the workspace call layer. */
  onGroupVideoChat?: (
    conversationId: string,
    mode: "start" | "join",
    withVideo: boolean,
  ) => Promise<void>;
  /** Meeting id of the current call; the banner shows "joined" only for THIS chat's session. */
  activeCallMeetingId?: string | null;
  swipeBackDisabled?: boolean;
  onSwipeBackDraggingChange?: (dragging: boolean) => void;
};

/**
 * Chat entry point: resolves Forum Topics / live video chat / bots state, adds left-edge
 * swipe-back and picks between the Topics list and the message feed.
 * Navigation: Topic feed -> Topics list -> Chats list.
 */
export function ChatDetailScreen(props: ChatDetailScreenProps) {
  const { conversation, threadRootPost, onBack, onGroupVideoChat, activeCallMeetingId } = props;
  const isThread = Boolean(threadRootPost);
  const [botsOpen, setBotsOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isGuest = props.currentUserRole === "guest";
  const telegram = useChatTelegramState({
    serverUrl: props.serverUrl,
    token: props.token,
    conversation,
    socket: props.socket,
    currentUserId: props.currentUserId,
    isGuest,
    isThread,
    onGroupVideoChat,
    onConversationUpdated: props.onConversationUpdated,
    onError: setError,
  });

  const isGroup = conversation.type === "group" && !isThread;
  const isAdmin = conversation.myRole === "owner" || conversation.myRole === "admin";
  const isPlatformAdmin = props.currentUserRole === "admin";
  const topicPerms = getTopicPermissions({
    memberRole: conversation.myRole,
    userRole: props.currentUserRole,
    canPost: resolveTopicBaseCanPost(conversation),
  });
  const botsAllowed = !isThread && !isGuest && canManageConversationBots(conversation.type);

  const handleBack = useCallback(() => {
    if (telegram.activeTopic) telegram.closeTopic();
    else onBack();
  }, [onBack, telegram]);

  const runVideo = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }, []);

  const banner =
    isGroup && !isGuest && telegram.videoChat ? (
      <MobileGroupVideoChatBanner
        videoChat={telegram.videoChat}
        isJoined={isInGroupVideoChat(telegram.videoChat, activeCallMeetingId)}
        canEnd={
          isAdmin || isPlatformAdmin || telegram.videoChat.startedById === props.currentUserId
        }
        busy={busy}
        onJoin={() => void runVideo(telegram.joinVideoChat)}
        onEnd={() => void runVideo(telegram.endVideoChat)}
      />
    ) : undefined;

  const topicsSlot = telegram.showTopicsList ? (
    <MobileGroupTopicsView
      serverUrl={props.serverUrl}
      token={props.token}
      conversationId={conversation.id}
      conversationMuted={isConversationMuted(conversation)}
      topics={telegram.topics}
      loading={telegram.topicsLoading}
      error={telegram.topicsError}
      perms={topicPerms}
      currentUserId={props.currentUserId}
      onOpenTopic={telegram.openTopic}
      onTopicChanged={telegram.applyTopic}
      onTopicDeleted={telegram.dropTopic}
      onToggleTopicMute={telegram.toggleTopicMute}
      onRefresh={() => void telegram.reloadTopics()}
      onError={setError}
    />
  ) : undefined;

  return (
    <SwipeBackContainer
      enabled={!selecting && !botsOpen && !props.swipeBackDisabled}
      onDraggingChange={!telegram.activeTopic ? props.onSwipeBackDraggingChange : undefined}
      onBack={handleBack}
    >
      <ChatDetailBody
        {...props}
        onBack={handleBack}
        telegram={telegram}
        videoChatBanner={banner}
        topicsSlot={topicsSlot}
        onGroupVideoChat={
          isGroup && !isGuest && onGroupVideoChat
            ? (withVideo) =>
                void runVideo(() =>
                  telegram.videoChat
                    ? telegram.joinVideoChat()
                    : telegram.startVideoChat(withVideo),
                )
            : undefined
        }
        onOpenBots={botsAllowed ? () => setBotsOpen(true) : undefined}
        onSelectionModeChange={setSelecting}
        externalError={error}
        onExternalErrorDismiss={() => setError(null)}
      />
      {botsAllowed ? (
        <MobileChatBotsModal
          visible={botsOpen}
          serverUrl={props.serverUrl}
          token={props.token}
          conversation={conversation}
          canManage={topicPerms.canManage}
          onClose={() => setBotsOpen(false)}
          onError={setError}
          onOpenConversation={props.onSelectConversation}
        />
      ) : null}
    </SwipeBackContainer>
  );
}
