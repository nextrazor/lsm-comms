import {
  type ChatFolderDTO,
  type ChatMessageDTO,
  type ConversationSummaryDTO,
  isPlushkinBotConversation,
  type PublicUser,
  type UserRole,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform } from "react-native";
import { ChatComposer } from "../components/ChatComposer";
import {
  ChatDetailComposerOverlays,
  ChatDetailTopChrome,
} from "../components/chat/ChatDetailChrome";
import { ChatDetailFeed } from "../components/chat/ChatDetailFeed";
import { ChatDetailModalsHost } from "../components/chat/ChatDetailModalsHost";
import { ChatDetailSheets } from "../components/chat/ChatDetailSheets";
import { useChatComposerState } from "../components/chat/useChatComposerState";
import { useChatDetailUIState } from "../components/chat/useChatDetailUIState";
import { useChatFeedPagination } from "../components/chat/useChatFeedPagination";
import { useChatMediaAndActions } from "../components/chat/useChatMediaAndActions";
import { useChatRealtimeData } from "../components/chat/useChatRealtimeData";
import { useMobilePlushkinChat } from "../hooks/useMobilePlushkinChat";
import { usePresence, useTypingUsers } from "../realtimeStores";
import type { MobileSocket } from "../socket";
import { createThemedStyles, formatChatMuteBanner, isMuteActive } from "../ui";
import { deriveChatFeedMetadata } from "./chatDetailHelpers";

interface ChatDetailScreenProps {
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserName?: string;
  currentUserRole?: UserRole;
  conversation: ConversationSummaryDTO;
  conversations?: ConversationSummaryDTO[];
  folders?: ChatFolderDTO[];
  users?: PublicUser[];
  socket: MobileSocket | null;
  threadRootPost?: ChatMessageDTO;
  hideThreadRootCard?: boolean;
  initialJumpMessageId?: string | null;
  exchangeConnected?: boolean;
  onJumpHandled?: () => void;
  onConversationUpdated?: (conv: ConversationSummaryDTO) => void;
  onFoldersUpdated?: (folders: ChatFolderDTO[]) => void;
  onLeftConversation?: (conversationId: string) => void;
  onSelectConversation?: (conv: ConversationSummaryDTO) => void;
  onBack: () => void;
  onStartDirectCall?: (conversationId: string, withVideo: boolean) => void;
  onStartCallWithUser?: (userId: string, withVideo: boolean) => void;
  onSendEmail?: (email: string) => void;
}

const EMPTY_CONVERSATIONS: ConversationSummaryDTO[] = [];
const EMPTY_FOLDERS: ChatFolderDTO[] = [];

export function ChatDetailScreen({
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
}: ChatDetailScreenProps) {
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

  const isPlushkinBotChat = isPlushkinBotConversation(conversation);
  const isGuest = currentUserRole === "guest";
  const isThread = Boolean(threadRootPost);

  const feed = useChatFeedPagination({
    serverUrl,
    token,
    conversation,
    threadRootPost,
    initialJumpMessageId,
    onJumpHandled,
    onConversationRead: () => {
      if (conversation.unreadCount > 0 || conversation.markedUnread) {
        onConversationUpdated?.({ ...conversation, unreadCount: 0, markedUnread: false });
      }
    },
    onExternalError: setError,
  });

  const plushkin = useMobilePlushkinChat({
    serverUrl,
    token,
    conversation,
    socket,
    onPatchMessage: (upd) =>
      feed.setMessages((p) => p.map((m) => (m.id === upd.id ? { ...m, ...upd } : m))),
    onError: setError,
  });

  const cleanupDeletedRef = useCallback((_ids: Set<string>) => {}, []);

  const rt = useChatRealtimeData({
    serverUrl,
    token,
    conversation,
    socket,
    currentUserId,
    currentUserRole,
    threadRootPost,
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

  const composer = useChatComposerState({
    serverUrl,
    token,
    conversation,
    socket,
    currentUserRole,
    threadRootPost,
    aiMode: plushkin.aiMode,
    setMessages: feed.setMessages,
    refreshScheduled: rt.refreshScheduled,
    scheduleScrollEnd: feed.scheduleScrollEnd,
    onError: setError,
  });

  const media = useChatMediaAndActions({
    serverUrl,
    token,
    conversation,
    currentUserId,
    currentUserRole,
    threadRootPost,
    messages: feed.messages,
    setMessages: feed.setMessages,
    replyRef: composer.replyRef,
    setSending: composer.setSending,
    handleSetReplyTo: composer.handleSetReplyTo,
    refreshPinned: rt.refreshPinned,
    scheduleScrollEnd: feed.scheduleScrollEnd,
    onError: setError,
  });

  const ui = useChatDetailUIState({
    serverUrl,
    token,
    conversation,
    members: rt.members,
    fetchedUsers: rt.fetchedUsers,
    setMessages: feed.setMessages,
    refreshScheduled: rt.refreshScheduled,
    onConversationUpdated,
    onError: setError,
  });

  const myMember = useMemo(
    () => rt.members.find((m) => m.userId === currentUserId) ?? null,
    [currentUserId, rt.members],
  );
  const effectiveMyRole = myMember?.role ?? conversation.myRole;
  const isAdmin = effectiveMyRole === "owner" || effectiveMyRole === "admin";
  const canPinForAll = conversation.type === "dm" || isPlushkinBotChat || isAdmin;
  const canPost =
    conversation.type === "channel"
      ? isThread
        ? effectiveMyRole !== "readonly"
        : isAdmin
      : effectiveMyRole !== "readonly";
  const isChatMuted = isMuteActive(myMember?.chatMutedUntil);
  const chatMuteBanner = isChatMuted ? formatChatMuteBanner(myMember?.chatMutedUntil) : null;
  const peerId = conversation.peerUserId ?? conversation.peerUser?.id;
  const peerPresence = usePresence(peerId);
  const typingUsers = useTypingUsers(conversation.id);
  const typingNames = useMemo(
    () =>
      Object.entries(typingUsers)
        .filter(([uid]) => uid !== currentUserId)
        .map(([, name]) => name),
    [currentUserId, typingUsers],
  );

  const { pinnedMessages, allMessagesById, latestAiId } = useMemo(
    () => deriveChatFeedMetadata(feed.messages, rt.serverPinned),
    [feed.messages, rt.serverPinned],
  );

  const convUploadJobs = useMemo(
    () =>
      media.uploadJobs.filter(
        (j) =>
          j.conversationId === conversation.id &&
          (threadRootPost ? j.threadRootId === threadRootPost.id : !j.threadRootId),
      ),
    [conversation.id, media.uploadJobs, threadRootPost],
  );

  const selectedMessages = useMemo(
    () => feed.messages.filter((m) => media.selectedIds.includes(m.id)),
    [feed.messages, media.selectedIds],
  );

  return (
    <KeyboardAvoidingView
      style={s.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 12 : 0}
    >
      <ChatDetailTopChrome
        serverUrl={serverUrl}
        token={token}
        conversation={conversation}
        conversations={conversations}
        isThread={isThread}
        hideThreadRootCard={hideThreadRootCard}
        isPlushkinBotChat={isPlushkinBotChat}
        isAdmin={isAdmin}
        isGuest={isGuest}
        multiSelectMode={media.multiSelectMode}
        selectedCount={media.selectedIds.length}
        selectedForwardCount={selectedMessages.length}
        peerPresenceStatus={peerPresence?.status}
        peerLastSeenAt={peerPresence?.lastSeenAt}
        typingNames={typingNames}
        pinnedMessages={pinnedMessages}
        pinBannerIdx={ui.pinBannerIdx}
        searchOpen={rt.searchOpen}
        searchQuery={rt.searchQuery}
        searchResults={rt.searchResults}
        searchIdx={rt.searchIdx}
        searching={rt.searching}
        error={error}
        onCancelSelect={() => {
          media.setMultiSelectMode(false);
          media.setSelectedIds([]);
        }}
        onForwardSelected={() => ui.setForwardMessages(selectedMessages)}
        onDeleteSelected={() =>
          void media.handleCleanMessages({ mode: "selected", messageIds: media.selectedIds })
        }
        onBack={onBack}
        onPressProfile={() => {
          if (conversation.type === "dm" && peerId) ui.openProfileById(peerId);
          else ui.setChatInfoTab("info");
        }}
        onAudioCall={
          onStartDirectCall ? () => onStartDirectCall(conversation.id, false) : undefined
        }
        onVideoCall={onStartDirectCall ? () => onStartDirectCall(conversation.id, true) : undefined}
        onOpenMenu={() => ui.setOverflowOpen(true)}
        onSelectAiThread={(c) => setPlushkinOverride({ baseId: initialConversation.id, conv: c })}
        onConversationUpdated={onConversationUpdated}
        onTapPinBanner={() => {
          const target = pinnedMessages[ui.pinBannerIdx % pinnedMessages.length];
          ui.setPinBannerIdx((i) => (i + 1) % pinnedMessages.length);
          if (target) void feed.jumpToMessage(target.id);
        }}
        onOpenPinsModal={() => ui.setPinsModalOpen(true)}
        onChangeSearchQuery={rt.setSearchQuery}
        onStepSearch={rt.stepSearch}
        onSelectSearchResult={rt.selectSearchResult}
        onCloseSearch={() => {
          rt.setSearchOpen(false);
          rt.setSearchQuery("");
        }}
        onDismissError={() => setError(null)}
      />

      <ChatDetailFeed
        listRef={feed.listRef}
        messages={feed.messages}
        loading={feed.loading}
        loadingOlder={feed.loadingOlder}
        loadingNewer={feed.loadingNewer}
        isPlushkinBotChat={isPlushkinBotChat}
        isThread={isThread}
        conversation={conversation}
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
        onSwipeReply={composer.handleSetReplyTo}
        onJumpToMessage={(id) => void feed.jumpToMessage(id)}
        onPressSender={ui.openProfileById}
        onOpenImage={(url, title) => ui.setLightbox({ url, title })}
        onToggleReaction={(mid, emoji) => void media.handleToggleReaction(mid, emoji)}
        onShowReactionUsers={ui.setReactionUsersTarget}
        onVotePoll={(pid, oid, voted, multi) => void media.handleVotePoll(pid, oid, voted, multi)}
        onOpenThread={ui.setDiscussionPost}
        onSendStarter={(prompt, mode) => void composer.sendTextMessage(prompt, mode)}
        onSendAiFollowUp={(p) => void composer.sendTextMessage(p)}
        onRegenerateAi={(m, o) => void plushkin.handleRegenerate(m, o)}
        onAiFeedback={(m, fb) => void plushkin.handleFeedback(m, fb)}
        onSwitchAiVersion={(m, idx) => void plushkin.handleSwitchVersion(m, idx)}
      />

      <ChatDetailComposerOverlays
        serverUrl={serverUrl}
        token={token}
        conversationId={conversation.id}
        currentUserId={currentUserId}
        currentUserRole={currentUserRole}
        members={rt.members}
        isPlushkinBotChat={isPlushkinBotChat}
        text={composer.text}
        autocompleteTrigger={composer.autocompleteTrigger}
        aiProgress={plushkin.aiProgress}
        aiMode={plushkin.aiMode}
        hasMessages={feed.messages.length > 0}
        resettingContext={plushkin.resettingContext}
        onStopAi={plushkin.handleStop}
        onSelectMention={composer.handleSelectMention}
        onSelectSlash={composer.handleSelectSlash}
        onDismissSlash={() => composer.handleChangeText("")}
        onChangeAiMode={plushkin.setAiMode}
        onResetAiContext={() => void plushkin.handleResetContext()}
        onOpenSlash={composer.handleOpenSlashButton}
      />

      <ChatComposer
        conversationId={conversation.id}
        allUploadJobs={media.uploadJobs}
        canPost={canPost}
        canSchedule={!isGuest}
        scheduledCount={rt.scheduledMessages.length}
        isChatMuted={isChatMuted}
        chatMuteBanner={chatMuteBanner}
        isThreadCommentsBlocked={Boolean(
          isThread &&
            (conversation.commentsEnabled === false || Boolean(rt.liveRootPost?.deletedAt)),
        )}
        myRole={effectiveMyRole}
        editingMessage={composer.editingMessage}
        replyTo={composer.replyTo}
        isThread={isThread}
        isPlushkinChat={isPlushkinBotChat}
        recordingVoice={media.recordingVoice}
        recorder={media.recorder}
        voiceStartMsRef={media.voiceStartMsRef}
        voiceSamplesRef={media.voiceSamplesRef}
        sending={composer.sending}
        text={composer.text}
        hasTextSelection={composer.selection.start !== composer.selection.end}
        forcedSelection={composer.forcedSelection}
        inputRef={composer.inputRef}
        onCancelEdit={() => {
          composer.setEditingMessage(null);
          composer.setText("");
        }}
        onClearReply={() => composer.handleSetReplyTo(null)}
        onCancelVoice={() => void media.cancelVoiceRecording()}
        onSendVoice={() => void media.sendVoiceRecording()}
        onApplyFormat={composer.handleApplyFormat}
        onOpenFormatModal={ui.setFormatModalSubView}
        onOpenEmojiSheet={() => ui.setEmojiSheetOpen(true)}
        onOpenSchedule={() => ui.setScheduleModalOpen(true)}
        onOpenScheduledDrawer={() => ui.setScheduledDrawerOpen(true)}
        onOpenAttach={() => ui.setAttachOpen(true)}
        onPickImage={() => void media.stagePickedFiles("gallery")}
        onChangeText={composer.handleChangeText}
        onSelectionChange={composer.setSelection}
        onClearForcedSelection={composer.clearForcedSelection}
        onSend={() => void composer.sendTextMessage()}
        onStartVoice={() => void media.startVoiceRecording()}
      />

      <ChatDetailSheets
        conversation={conversation}
        currentUserId={currentUserId}
        currentUserRole={currentUserRole}
        isThread={isThread}
        canPost={canPost}
        canAdmin={isAdmin}
        isAsModalSheet={!isThread}
        menuMessage={ui.menuMessage}
        onCloseMenuMessage={() => ui.setMenuMessage(null)}
        overflowOpen={ui.overflowOpen}
        onCloseOverflow={() => ui.setOverflowOpen(false)}
        attachOpen={ui.attachOpen}
        onCloseAttach={() => ui.setAttachOpen(false)}
        reactionUsersTarget={ui.reactionUsersTarget}
        onCloseReactionUsers={() => ui.setReactionUsersTarget(null)}
        onReply={composer.handleSetReplyTo}
        onEdit={(m) => {
          composer.setEditingMessage(m);
          composer.setText(m.content);
        }}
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
        onOpenSharedMedia={() => ui.setSharedMediaOpen(true)}
        onOpenClean={() => ui.setCleanOpen(true)}
        onOpenInfo={() => ui.setChatInfoTab("info")}
        onPickMediaSource={(src) => void media.stagePickedFiles(src)}
        onOpenPollCreator={() => ui.setPollModalOpen(true)}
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
        pinnedMessages={pinnedMessages}
        scheduledMessages={rt.scheduledMessages}
        canPinForAll={canPinForAll}
        isThread={isThread}
        text={composer.text}
        selectedText={composer.text.slice(
          Math.min(composer.selection.start, composer.selection.end),
          Math.max(composer.selection.start, composer.selection.end),
        )}
        compressImages={media.compressImages}
        stagedFiles={media.stagedFiles}
        profileUser={ui.profileUser}
        chatInfoTab={ui.chatInfoTab}
        pinsModalOpen={ui.pinsModalOpen}
        pinScopeTarget={ui.pinScopeTarget}
        sharedMediaOpen={ui.sharedMediaOpen}
        cleanOpen={ui.cleanOpen}
        emojiSheetOpen={ui.emojiSheetOpen}
        reactionPickerTarget={ui.reactionPickerTarget}
        attachmentModalOpen={media.attachmentComposerOpen}
        scheduleModalOpen={ui.scheduleModalOpen}
        scheduledDrawerOpen={ui.scheduledDrawerOpen}
        formatModalSubView={ui.formatModalSubView}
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
        onOpenImage={(url, title) => ui.setLightbox({ url, title })}
        onOpenUserById={ui.openProfileById}
        onOpenFolders={() => ui.setAssignFoldersOpen(true)}
        onOpenSearch={() => rt.setSearchOpen(true)}
        onClosePinsModal={() => ui.setPinsModalOpen(false)}
        onUnpinMessage={(id, scope) => void media.handlePinMessage(id, scope, true)}
        onClosePinScope={() => ui.setPinScopeTarget(null)}
        onPinWithScope={(id, scope, unpin) => void media.handlePinMessage(id, scope, unpin)}
        onCloseSharedMedia={() => ui.setSharedMediaOpen(false)}
        onCloseClean={() => ui.setCleanOpen(false)}
        onEnterSelection={() => media.setMultiSelectMode(true)}
        onClean={media.handleCleanMessages}
        onCloseEmojiSheet={() => ui.setEmojiSheetOpen(false)}
        onInsertEmoji={composer.handleInsertEmoji}
        onBackspaceEmoji={composer.handleBackspaceEmoji}
        onSelectMedia={(kind, item) => void composer.sendMediaItem(kind, item)}
        onCloseReactionPicker={() => ui.setReactionPickerTarget(null)}
        onPickReaction={(mid, emoji) => void media.handleToggleReaction(mid, emoji)}
        onChangeCompress={media.setCompressImages}
        onRemoveStagedFile={(id) => media.setStagedFiles((p) => p.filter((f) => f.id !== id))}
        onAddMoreStaged={(src) => void media.stagePickedFiles(src)}
        onSendStaged={(caption) => {
          media.sendStagedFiles(caption);
          composer.setText("");
        }}
        onCloseAttachmentModal={() => {
          media.setAttachmentComposerOpen(false);
          media.setStagedFiles([]);
        }}
        onCloseScheduleModal={() => ui.setScheduleModalOpen(false)}
        onConfirmSchedule={composer.handleScheduleMessage}
        onCloseScheduledDrawer={() => ui.setScheduledDrawerOpen(false)}
        onSendScheduledNow={ui.handleSendScheduledNow}
        onDeleteScheduled={ui.handleDeleteScheduled}
        onCloseFormatModal={() => ui.setFormatModalSubView(null)}
        onApplyFormat={composer.handleApplyFormat}
        onInsertLink={composer.handleInsertLink}
        onInsertDate={composer.handleInsertDate}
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
        renderThreadDetail={(post) => (
          <ChatDetailScreen
            serverUrl={serverUrl}
            token={token}
            conversation={conversation}
            conversations={conversations}
            socket={socket}
            currentUserId={currentUserId}
            currentUserName={currentUserName}
            currentUserRole={currentUserRole}
            onConversationUpdated={onConversationUpdated}
            onLeftConversation={onLeftConversation}
            threadRootPost={post}
            hideThreadRootCard
            onBack={() => ui.setDiscussionPost(null)}
          />
        )}
      />
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((c) => ({
  root: { flex: 1, backgroundColor: c.chatBg },
}));
