import {
  type ChatFolderDTO,
  type ChatMessageDTO,
  type ConversationSummaryDTO,
  isPlushkinDm,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatDetailTopChrome } from "../components/chat/ChatDetailChrome";
import {
  type ChatComposerBridge,
  ChatDetailComposerSection,
} from "../components/chat/ChatDetailComposerSection";
import { ChatDetailFeed } from "../components/chat/ChatDetailFeed";
import { ChatDetailModalsHost } from "../components/chat/ChatDetailModalsHost";
import { ChatDetailSheets } from "../components/chat/ChatDetailSheets";
import { SelectionActionBar } from "../components/chat/SelectionActionBar";
import { useChatDetailDerived } from "../components/chat/useChatDetailDerived";
import {
  useChatComposerBridgeActions,
  useChatDetailBackHandler,
  useChatDetailUIState,
} from "../components/chat/useChatDetailUIState";
import { useChatFeedPagination } from "../components/chat/useChatFeedPagination";
import { useChatMediaAndActions } from "../components/chat/useChatMediaAndActions";
import { useChatRealtimeData } from "../components/chat/useChatRealtimeData";
import { toThreadTelegramState } from "../components/chat/useChatTelegramState";
import { pauseActiveMobileVoicePlayer } from "../components/MobileVoicePlayer";
import { useMobilePlushkinChat } from "../hooks/useMobilePlushkinChat";
import { buildInChatSearchProps } from "../lib/chatSearchHelpers";
import { createThemedStyles, KeyboardAvoidView } from "../ui";
import { type ChatDetailBodyProps, pickThreadBodySharedProps } from "./chatDetailBodyTypes";

export type { ChatDetailBodyProps };

const EMPTY_CONVERSATIONS: ConversationSummaryDTO[] = [];
const EMPTY_FOLDERS: ChatFolderDTO[] = [];

export function ChatDetailBody(props: ChatDetailBodyProps) {
  const {
    serverUrl,
    token,
    currentUserId,
    currentUserName,
    currentUserRole = "employee",
    conversation: initialConversation,
    conversations = EMPTY_CONVERSATIONS,
    folders: propFolders = EMPTY_FOLDERS,
    users: propUsers,
    socket,
    threadRootPost,
    hideThreadRootCard = false,
    initialJumpMessageId = null,
    exchangeConnected,
    onJumpHandled,
    onConversationUpdated,
    onFoldersUpdated,
    onLeftConversation,
    onSelectConversation,
    onBack,
    onStartDirectCall,
    onStartCallWithUser,
    onSendEmail,
    telegram,
    videoChatBanner,
    topicsSlot,
    onGroupVideoChat,
    onOpenBots,
    externalError,
    onExternalErrorDismiss,
    onSelectionModeChange,
    threadActionsRef,
  } = props;
  const s = useStyles();

  const [plushkinOverride, setPlushkinOverride] = useState<{
    baseId: string;
    conv: ConversationSummaryDTO;
  } | null>(null);
  const conversation =
    plushkinOverride?.baseId === initialConversation.id
      ? plushkinOverride.conv
      : initialConversation;

  const [localFolders, setLocalFolders] = useState<ChatFolderDTO[]>(propFolders);
  useEffect(() => setLocalFolders(propFolders), [propFolders]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!externalError) return;
    setError(externalError);
    onExternalErrorDismiss?.();
  }, [externalError, onExternalErrorDismiss]);

  const isPlushkinBotChat = isPlushkinDm(conversation);
  const isGuest = currentUserRole === "guest";
  const isThread = Boolean(threadRootPost);

  const voiceScope = `${conversation.id}:${threadRootPost?.id ?? ""}`;
  const prevVoiceScopeRef = useRef(voiceScope);
  useEffect(() => {
    if (prevVoiceScopeRef.current !== voiceScope) {
      prevVoiceScopeRef.current = voiceScope;
      pauseActiveMobileVoicePlayer();
    }
  }, [voiceScope]);
  useEffect(() => () => pauseActiveMobileVoicePlayer(), []);

  const feed = useChatFeedPagination({
    serverUrl,
    token,
    conversation,
    threadRootPost,
    topicId: telegram.activeTopic?.id,
    enabled: !topicsSlot,
    initialJumpMessageId,
    onJumpHandled,
    onConversationRead: () => {
      if (conversation.unreadCount > 0 || conversation.markedUnread) {
        onConversationUpdated?.({ ...conversation, unreadCount: 0, markedUnread: false });
      }
    },
    onExternalError: setError,
    topics: telegram.topics,
    topicsLoaded: telegram.topicsLoaded,
    onSelectTopic: telegram.selectTopicById,
  });

  const plushkin = useMobilePlushkinChat({
    serverUrl,
    token,
    conversation,
    socket,
    onPatchMessage: (upd) =>
      feed.setMessages((p) => p.map((m) => (m.id === upd.id ? { ...m, ...upd } : m))),
    onAppendMessage: (msg) =>
      feed.setMessages((p) => (p.some((m) => m.id === msg.id) ? p : [...p, msg])),
    onError: setError,
  });

  const onDeletedIdsRef = useRef<(ids: Set<string>) => void>(() => {});
  const cleanupDeletedRef = useCallback((ids: Set<string>) => onDeletedIdsRef.current(ids), []);

  const rt = useChatRealtimeData({
    serverUrl,
    token,
    conversation,
    socket,
    currentUserId,
    currentUserRole,
    threadRootPost,
    activeTopic: telegram.feedTopic,
    propUsers,
    setMessages: feed.setMessages,
    setUnreadBelow: feed.setUnreadBelow,
    applyAnchoredWindow: feed.applyAnchoredWindow,
    scheduleScrollEnd: feed.scheduleScrollEnd,
    jumpToMessage: feed.jumpToMessage,
    nearBottomRef: feed.nearBottomRef,
    hasNewerRef: feed.hasNewerRef,
    appStateRef: feed.appStateRef,
    activeConvRef: feed.activeConvRef,
    activeThreadRef: feed.activeThreadRef,
    onThreadMetaPatched: (rootId, patch) =>
      ui.setDiscussionPost((p) => (p && p.id === rootId ? { ...p, ...patch } : p)),
    onDeletedIdsCleanup: cleanupDeletedRef,
  });

  const replyRef = useRef<ChatMessageDTO | null>(null);
  const replyQuoteRef = useRef<string | null>(null);
  const composerRef = useRef<ChatComposerBridge | null>(null);
  const {
    handleSetReplyTo,
    handleStartEdit,
    setComposerSending,
    handleSendStarter,
    handleSendAiFollowUp,
  } = useChatComposerBridgeActions(composerRef, isPlushkinBotChat, plushkin.setAiMode);

  const media = useChatMediaAndActions({
    serverUrl,
    token,
    conversation,
    currentUserId,
    currentUserRole,
    threadRootPost,
    activeTopic: telegram.feedTopic,
    messages: feed.messages,
    setMessages: feed.setMessages,
    replyRef,
    replyQuoteRef,
    setSending: setComposerSending,
    handleSetReplyTo,
    refreshPinned: rt.refreshPinned,
    scheduleScrollEnd: feed.scheduleScrollEnd,
    hasNewerRef: feed.hasNewerRef,
    jumpToLatest: feed.jumpToLatest,
    onMessagesDeleted: cleanupDeletedRef,
    onError: setError,
  });

  const ui = useChatDetailUIState({
    serverUrl,
    token,
    conversation,
    members: rt.members,
    fetchedUsers: rt.fetchedUsers,
    topicId: telegram.activeTopic?.id,
    setMessages: feed.setMessages,
    refreshScheduled: rt.refreshScheduled,
    onConversationUpdated,
    onError: setError,
  });

  onDeletedIdsRef.current = (ids) => {
    media.setSelectedIds((p) => p.filter((id) => !ids.has(id)));
    ui.setMenuMessage((m) => (m && ids.has(m.id) ? null : m));
    composerRef.current?.clearIfTargetDeleted(ids);
  };

  if (threadActionsRef) {
    threadActionsRef.current = {
      openSearch: () => rt.setSearchOpen((v) => !v),
      openClean: () => ui.setCleanOpen(true),
    };
  }

  const derived = useChatDetailDerived({
    conversation,
    members: rt.members,
    currentUserId,
    currentUserRole,
    isThread,
    activeTopic: telegram.activeTopic,
    messages: feed.messages,
    serverPinned: rt.serverPinned,
    uploadJobs: media.uploadJobs,
    selectedIds: media.selectedIds,
    threadRootId: threadRootPost?.id,
  });
  const { effectiveMyRole, canModerate, bulkDeleteMode, canPinForAll, canPost, selectedMessages } =
    derived;
  const { pinnedMessages, allMessagesById, latestAiId, convUploadJobs } = derived;
  const isThreadCommentsBlocked = Boolean(
    isThread && (conversation.commentsEnabled === false || Boolean(rt.liveRootPost?.deletedAt)),
  );
  const canSwipeReply = canPost && !derived.isChatMuted && !isThreadCommentsBlocked;

  const { cancelSelect, closeSearch } = useChatDetailBackHandler(
    isThread,
    media,
    rt,
    onBack,
    ui.hasOpenOverlay,
    onSelectionModeChange,
  );
  const [threadSelecting, setThreadSelecting] = useState(false);

  const callHandler = (withVideo: boolean) =>
    onGroupVideoChat
      ? () => onGroupVideoChat(withVideo)
      : onStartDirectCall && conversation.type === "dm"
        ? () => onStartDirectCall(conversation.id, withVideo)
        : undefined;
  const handleDeleteSelected = bulkDeleteMode
    ? () => void media.handleDeleteSelected(bulkDeleteMode, media.selectedIds)
    : undefined;
  const isFeedbackChannelFeed = telegram.isFeedbackChannel && !isThread;

  return (
    <KeyboardAvoidView
      style={s.root}
      onKeyboardVisibilityChange={(v) => {
        if (v && feed.nearBottomRef.current) feed.scheduleScrollEnd(80);
      }}
    >
      <ChatDetailTopChrome
        serverUrl={serverUrl}
        token={token}
        conversation={conversation}
        conversations={conversations}
        topics={telegram.topics}
        activeTopic={telegram.activeTopic}
        isThread={isThread}
        hideThreadRootCard={hideThreadRootCard}
        isPlushkinBotChat={isPlushkinBotChat}
        canModerate={canModerate}
        canDeleteSelected={Boolean(bulkDeleteMode)}
        isGuest={isGuest}
        multiSelectMode={media.multiSelectMode}
        selectedCount={media.selectedIds.length}
        selectedForwardCount={selectedMessages.length}
        peerPresenceStatus={derived.peerPresence?.status}
        peerLastSeenAt={derived.peerPresence?.lastSeenAt}
        typingNames={derived.typingNames}
        pinnedMessages={pinnedMessages}
        pinBannerIdx={ui.pinBannerIdx}
        inChatSearch={buildInChatSearchProps({
          rt,
          conversationId: conversation.id,
          conversations,
          canSearchAllChats: !isThread && Boolean(onSelectConversation),
          jumpToMessage: feed.jumpToMessage,
          onSelectConversation,
          closeSearch,
        })}
        error={error}
        onCancelSelect={cancelSelect}
        onForwardSelected={() => ui.setForwardMessages(selectedMessages)}
        onDeleteSelected={() => handleDeleteSelected?.()}
        onBack={onBack}
        onPressProfile={() => {
          if (conversation.type === "dm" && derived.peerId) ui.openProfileById(derived.peerId);
          else ui.setChatInfoTab("info");
        }}
        onAudioCall={callHandler(false)}
        onVideoCall={callHandler(true)}
        videoChatBanner={videoChatBanner}
        onOpenMenu={() => ui.setOverflowOpen(true)}
        onSelectAiThread={(c) => setPlushkinOverride({ baseId: initialConversation.id, conv: c })}
        onConversationUpdated={onConversationUpdated}
        onTapPinBanner={() => {
          const target = pinnedMessages[ui.pinBannerIdx % pinnedMessages.length];
          ui.setPinBannerIdx((i) => (i + 1) % pinnedMessages.length);
          if (target) void feed.jumpToMessage(target.id);
        }}
        onOpenPinsModal={() => ui.setPinsModalOpen(true)}
        onDismissError={() => setError(null)}
      />

      {topicsSlot ?? (
        <>
          <ChatDetailFeed
            listRef={feed.listRef}
            messages={feed.messages}
            loading={feed.loading}
            loadingOlder={feed.loadingOlder}
            loadingNewer={feed.loadingNewer}
            isPlushkinBotChat={isPlushkinBotChat}
            isFeedbackChannel={isFeedbackChannelFeed}
            searchActive={Boolean(rt.searchOpen && rt.searchQuery.trim())}
            isThread={isThread}
            conversation={conversation}
            members={rt.members}
            serverUrl={serverUrl}
            token={token}
            currentUserId={currentUserId}
            currentUserName={currentUserName}
            currentUserRole={currentUserRole}
            multiSelectMode={media.multiSelectMode}
            selectedIds={media.selectedIds}
            highlightedId={feed.highlightedId}
            latestAiId={latestAiId}
            peerLastReadAt={rt.peerLastReadAt}
            votingPollId={media.votingPollId}
            allMessagesById={allMessagesById}
            uploadJobs={convUploadJobs}
            showScrollBottom={feed.showScrollBottom}
            unreadBelow={feed.unreadBelow}
            onScroll={feed.handleFeedScroll}
            onJumpToLatest={() => void feed.jumpToLatest()}
            onToggleSelect={(id) =>
              media.setSelectedIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
            }
            onOpenMenu={ui.setMenuMessage}
            onSwipeReply={canSwipeReply ? handleSetReplyTo : undefined}
            onJumpToMessage={(id) => void feed.jumpToMessage(id)}
            onPressSender={ui.openProfileById}
            onOpenImage={(url, title) =>
              ui.openLightbox(feed.messages, serverUrl, token, url, title)
            }
            onToggleReaction={media.handleToggleReaction}
            onShowReactionUsers={ui.setReactionUsersTarget}
            onVotePoll={(pid, oid, voted, multi) =>
              void media.handleVotePoll(pid, oid, voted, multi)
            }
            onOpenThread={ui.setDiscussionPost}
            onSendStarter={handleSendStarter}
            onSendAiFollowUp={handleSendAiFollowUp}
            onRegenerateAi={(m, o) => void plushkin.handleRegenerate(m, o)}
            onAiFeedback={(m, fb) => void plushkin.handleFeedback(m, fb)}
            onSwitchAiVersion={(m, idx) => void plushkin.handleSwitchVersion(m, idx)}
          />

          <ChatDetailComposerSection
            serverUrl={serverUrl}
            token={token}
            conversation={conversation}
            socket={socket}
            currentUserId={currentUserId}
            currentUserRole={currentUserRole}
            members={rt.members}
            threadRootPost={threadRootPost}
            topicId={telegram.activeTopic?.id}
            isTopicClosed={Boolean(telegram.activeTopic?.isClosed)}
            botCommands={telegram.botCommands}
            botQuickActions={telegram.botQuickActions}
            isPlushkinBotChat={isPlushkinBotChat}
            isThread={isThread}
            canPost={canPost}
            myRole={effectiveMyRole}
            isChatMuted={derived.isChatMuted}
            chatMuteBanner={derived.chatMuteBanner}
            scheduledCount={rt.scheduledMessages.length}
            hasMessages={feed.messages.length > 0}
            liveRootPost={rt.liveRootPost}
            setMessages={feed.setMessages}
            refreshScheduled={rt.refreshScheduled}
            scheduleScrollEnd={feed.scheduleScrollEnd}
            hasNewerRef={feed.hasNewerRef}
            jumpToLatest={feed.jumpToLatest}
            selectionBar={
              media.multiSelectMode ? (
                <SelectionActionBar
                  selectedCount={media.selectedIds.length}
                  forwardCount={selectedMessages.length}
                  canForward={!isGuest}
                  canDelete={Boolean(bulkDeleteMode)}
                  onForward={() => ui.setForwardMessages(selectedMessages)}
                  onDelete={() => handleDeleteSelected?.()}
                  onCancel={cancelSelect}
                />
              ) : undefined
            }
            onError={setError}
            composerRef={composerRef}
            replyRef={replyRef}
            replyQuoteRef={replyQuoteRef}
            media={media}
            ui={ui}
            plushkin={plushkin}
          />
        </>
      )}

      <ChatDetailSheets
        serverUrl={serverUrl}
        token={token}
        conversation={conversation}
        activeTopic={telegram.activeTopic}
        currentUserId={currentUserId}
        currentUserRole={currentUserRole}
        isThread={isThread}
        isFeedbackChannel={isFeedbackChannelFeed}
        canPost={canPost && !derived.isChatMuted}
        canModerate={canModerate}
        isAsModalSheet={!isThread}
        menuMessage={ui.menuMessage}
        onCloseMenuMessage={() => ui.setMenuMessage(null)}
        overflowOpen={ui.overflowOpen}
        onCloseOverflow={() => ui.setOverflowOpen(false)}
        attachOpen={ui.attachOpen}
        onCloseAttach={() => ui.setAttachOpen(false)}
        reactionUsersTarget={ui.reactionUsersTarget}
        onCloseReactionUsers={() => ui.setReactionUsersTarget(null)}
        onReact={(mid, emoji) => void media.handleToggleReaction(mid, emoji)}
        onReply={handleSetReplyTo}
        onEdit={handleStartEdit}
        onPin={ui.setPinScopeTarget}
        onForward={(m) => ui.setForwardMessages([m])}
        onOpenReactionPicker={ui.setReactionPickerTarget}
        onOpenThread={ui.setDiscussionPost}
        onEnterSelect={(m) => {
          media.setMultiSelectMode(true);
          media.setSelectedIds([m.id]);
        }}
        onDelete={(id) => void media.handleDeleteMessage(id)}
        onOpenSearch={() => rt.setSearchOpen((v) => !v)}
        onToggleConvPin={ui.handleToggleConvPin}
        onOpenFolders={() => ui.setAssignFoldersOpen(true)}
        onToggleConvMute={ui.handleToggleConvMute}
        onToggleTopicMute={
          telegram.activeTopic
            ? () => void telegram.toggleTopicMute(telegram.activeTopic!)
            : undefined
        }
        onOpenSharedMedia={() => {
          ui.setSharedMediaTab("media");
          ui.setSharedMediaOpen(true);
        }}
        onOpenCallHistory={() => {
          ui.setSharedMediaTab("calls");
          ui.setSharedMediaOpen(true);
        }}
        onOpenClean={() => ui.setCleanOpen(true)}
        onOpenMembers={() => ui.setChatInfoTab("members")}
        onOpenInfo={() => ui.setChatInfoTab("info")}
        onOpenBots={onOpenBots}
        pendingJoinCount={telegram.pendingJoinCount}
        onPickMediaSource={(src) => void media.stagePickedFiles(src)}
        onOpenPollCreator={() => ui.setPollModalOpen(true)}
        onOpenFormat={() => ui.setFormatModalSubView("menu")}
        quoteTarget={ui.quoteTarget}
        onSetQuoteTarget={ui.setQuoteTarget}
      />

      <ChatDetailModalsHost
        serverUrl={serverUrl}
        token={token}
        conversation={conversation}
        conversations={conversations}
        socket={socket}
        currentUserId={currentUserId}
        currentUserName={currentUserName}
        currentUserRole={currentUserRole}
        members={rt.members}
        allUsers={rt.fetchedUsers}
        folders={localFolders}
        topics={telegram.topics}
        pinnedMessages={pinnedMessages}
        messages={feed.messages}
        scheduledMessages={rt.scheduledMessages}
        canPinForAll={canPinForAll}
        canModerate={canModerate}
        isThread={isThread}
        profileUser={ui.profileUser}
        chatInfoTab={ui.chatInfoTab}
        pinsModalOpen={ui.pinsModalOpen}
        pinScopeTarget={ui.pinScopeTarget}
        sharedMediaOpen={ui.sharedMediaOpen}
        sharedMediaTab={ui.sharedMediaTab}
        cleanOpen={ui.cleanOpen}
        reactionPickerTarget={ui.reactionPickerTarget}
        scheduledDrawerOpen={ui.scheduledDrawerOpen}
        pollModalOpen={ui.pollModalOpen}
        pollSubmitting={ui.pollSubmitting}
        forwardMessages={ui.forwardMessages}
        lightbox={ui.lightbox}
        discussionPost={ui.discussionPost}
        assignFoldersOpen={ui.assignFoldersOpen}
        createFolderOpen={ui.createFolderOpen}
        scheduledBusyId={ui.scheduledBusyId}
        exchangeConnected={exchangeConnected}
        onSendEmail={onSendEmail}
        onStartDirectCall={onStartDirectCall}
        onStartCallWithUser={onStartCallWithUser}
        onSelectConversation={onSelectConversation}
        onConversationUpdated={onConversationUpdated}
        onLeftConversation={onLeftConversation}
        onFoldersUpdated={(next) => {
          setLocalFolders(next);
          onFoldersUpdated?.(next);
        }}
        onCloseProfile={() => ui.setProfileUser(null)}
        onCloseChatInfo={() => ui.setChatInfoTab(null)}
        onRefreshMembers={() => rt.refreshMembers(conversation.id)}
        onJumpToMessage={(id) => void feed.jumpToMessage(id)}
        onOpenImage={(url, title, gallery) =>
          ui.openLightbox(feed.messages, serverUrl, token, url, title, gallery)
        }
        onOpenUserById={ui.openProfileById}
        onOpenFolders={() => ui.setAssignFoldersOpen(true)}
        onOpenSearch={() => rt.setSearchOpen(true)}
        onClosePinsModal={() => ui.setPinsModalOpen(false)}
        onUnpinMessage={(id, scope) => void media.handlePinMessage(id, scope, true)}
        onClosePinScope={() => ui.setPinScopeTarget(null)}
        onPinWithScope={(id, scope, unpin) => void media.handlePinMessage(id, scope, unpin)}
        onCloseSharedMedia={() => ui.setSharedMediaOpen(false)}
        onOpenCallHistory={ui.openCallHistory}
        onCloseClean={() => ui.setCleanOpen(false)}
        onEnterSelection={() => media.setMultiSelectMode(true)}
        onClean={media.handleCleanMessages}
        onCloseReactionPicker={() => ui.setReactionPickerTarget(null)}
        onPickReaction={(mid, emoji) => void media.handleToggleReaction(mid, emoji)}
        onCloseScheduledDrawer={() => ui.setScheduledDrawerOpen(false)}
        onSendScheduledNow={ui.handleSendScheduledNow}
        onDeleteScheduled={ui.handleDeleteScheduled}
        onClosePollModal={() => ui.setPollModalOpen(false)}
        onSubmitPoll={ui.handleSubmitPoll}
        onCloseForward={() => ui.setForwardMessages([])}
        onForwarded={() => {
          media.setMultiSelectMode(false);
          media.setSelectedIds([]);
        }}
        onCloseLightbox={() => ui.setLightbox(null)}
        onCloseDiscussion={() => ui.setDiscussionPost(null)}
        onCloseAssignFolders={() => ui.setAssignFoldersOpen(false)}
        onOpenCreateFolder={() => ui.setCreateFolderOpen(true)}
        onCloseCreateFolder={() => ui.setCreateFolderOpen(false)}
        discussionSwipeBackEnabled={!threadSelecting}
        onOpenBots={onOpenBots}
        renderThreadDetail={(post, actionsRef) => (
          <ChatDetailBody
            {...pickThreadBodySharedProps(props)}
            conversation={conversation}
            telegram={toThreadTelegramState(telegram)}
            threadRootPost={post}
            hideThreadRootCard
            onBack={() => ui.setDiscussionPost(null)}
            onSelectionModeChange={setThreadSelecting}
            threadActionsRef={actionsRef}
          />
        )}
      />
    </KeyboardAvoidView>
  );
}

const useStyles = createThemedStyles((c) => ({
  root: { flex: 1, backgroundColor: c.chatBg },
}));
