import type {
  ChatFolderDTO,
  ChatMessageDTO,
  CleanMessagesInput,
  ConversationMemberDTO,
  ConversationSummaryDTO,
  ConversationTopicDTO,
  PinScope,
  PublicUser,
  ScheduledMessageDTO,
  UserRole,
} from "@lsm/shared/client";
import type { MutableRefObject, ReactNode } from "react";
import { mobileApi } from "../../api";
import type { LightboxMediaItem } from "../../lib/imageLightboxMath";
import type { MobileSocket } from "../../socket";
import { FullEmojiPickerModal } from "../FullEmojiPickerModal";
import { MobileChatInfoModal } from "../MobileChatInfoModal";
import { MobileForwardModal } from "../MobileForwardModal";
import { MobileImageLightbox } from "../MobileImageLightbox";
import { MobilePollCreatorModal } from "../MobilePollCreatorModal";
import {
  MobilePostDiscussionModal,
  type ThreadHeaderActionsHandle,
} from "../MobilePostDiscussionModal";
import { MobileUserProfileModal } from "../MobileUserProfileModal";
import { AssignFoldersModal } from "./AssignFoldersModal";
import { ChatFolderModal } from "./ChatFolderModal";
import { CleanMessagesModal } from "./CleanMessagesModal";
import { PinnedMessagesModal, PinScopeModal } from "./PinnedBannerAndModal";
import { ScheduledMessagesDrawer } from "./ScheduledMessagesDrawer";
import { SharedMediaSheet } from "./SharedMediaSheet";

interface ChatDetailModalsHostProps {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  conversations: ConversationSummaryDTO[];
  socket: MobileSocket | null;
  currentUserId: string;
  currentUserName?: string;
  currentUserRole: UserRole;
  members: ConversationMemberDTO[];
  allUsers: PublicUser[];
  folders: ChatFolderDTO[];
  topics?: readonly ConversationTopicDTO[];
  pinnedMessages: ChatMessageDTO[];
  messages?: ChatMessageDTO[];
  scheduledMessages: ScheduledMessageDTO[];
  canPinForAll: boolean;
  canModerate?: boolean;
  isThread: boolean;
  profileUser: PublicUser | null;
  chatInfoTab: "info" | "members" | "media" | null;
  pinsModalOpen: boolean;
  pinScopeTarget: ChatMessageDTO | null;
  sharedMediaOpen: boolean;
  cleanOpen: boolean;
  reactionPickerTarget: ChatMessageDTO | null;
  scheduledDrawerOpen: boolean;
  pollModalOpen: boolean;
  pollSubmitting: boolean;
  forwardMessages: ChatMessageDTO[];
  lightbox: { items: LightboxMediaItem[]; initialIndex: number } | null;
  discussionPost: ChatMessageDTO | null;
  assignFoldersOpen: boolean;
  createFolderOpen: boolean;
  scheduledBusyId: string | null;
  exchangeConnected?: boolean;
  onSendEmail?: (email: string) => void;
  onStartDirectCall?: (conversationId: string, withVideo: boolean) => void;
  onStartCallWithUser?: (userId: string, withVideo: boolean) => void;
  onSelectConversation?: (conv: ConversationSummaryDTO) => void;
  onConversationUpdated?: (conv: ConversationSummaryDTO) => void;
  onLeftConversation?: (conversationId: string) => void;
  onFoldersUpdated: (folders: ChatFolderDTO[]) => void;
  onCloseProfile: () => void;
  onCloseChatInfo: () => void;
  onRefreshMembers: () => Promise<void>;
  onJumpToMessage: (messageId: string) => void;
  onOpenImage: (url: string, title: string, gallery?: LightboxMediaItem[]) => void;
  onOpenUserById: (userId: string) => void;
  onOpenFolders: () => void;
  onOpenSearch: () => void;
  onClosePinsModal: () => void;
  onUnpinMessage: (msgId: string, scope: PinScope) => void;
  onClosePinScope: () => void;
  onPinWithScope: (msgId: string, scope: PinScope, unpin: boolean) => void;
  onCloseSharedMedia: () => void;
  onCloseClean: () => void;
  onEnterSelection: () => void;
  onClean: (payload: Omit<CleanMessagesInput, "threadRootId">) => Promise<void>;
  onCloseReactionPicker: () => void;
  onPickReaction: (msgId: string, emoji: string) => void;
  onCloseScheduledDrawer: () => void;
  onSendScheduledNow: (id: string) => void;
  onDeleteScheduled: (id: string) => void;
  onClosePollModal: () => void;
  onSubmitPoll: (payload: {
    question: string;
    options: string[];
    allowMultiple: boolean;
    isAnonymous: boolean;
  }) => Promise<void>;
  onCloseForward: () => void;
  onForwarded: () => void;
  onCloseLightbox: () => void;
  onCloseDiscussion: () => void;
  onCloseAssignFolders: () => void;
  onOpenCreateFolder: () => void;
  onCloseCreateFolder: () => void;
  renderThreadDetail: (
    post: ChatMessageDTO,
    actionsRef: MutableRefObject<ThreadHeaderActionsHandle | null>,
  ) => ReactNode;
  discussionSwipeBackEnabled?: boolean;
  onOpenBots?: () => void;
}

export function ChatDetailModalsHost(p: ChatDetailModalsHostProps) {
  return (
    <>
      <MobileUserProfileModal
        visible={Boolean(p.profileUser)}
        serverUrl={p.serverUrl}
        token={p.token}
        user={p.profileUser}
        currentUserId={p.currentUserId}
        currentUserRole={p.currentUserRole}
        isSelf={p.profileUser?.id === p.currentUserId}
        exchangeConnected={p.exchangeConnected}
        onSendEmail={p.onSendEmail}
        onClose={p.onCloseProfile}
        onStartDm={(uid) => {
          p.onCloseProfile();
          if (p.conversation.type === "dm" && p.conversation.peerUserId === uid) return;
          const existing = p.conversations.find(
            (c) => c.type === "dm" && (c.peerUserId === uid || c.peerUser?.id === uid),
          );
          if (existing && p.onSelectConversation) {
            p.onSelectConversation(existing);
            return;
          }
          if (p.onSelectConversation) {
            void mobileApi
              .createDm(p.serverUrl, p.token, uid)
              .then((res) => p.onSelectConversation?.(res.conversation))
              .catch(() => {});
          }
        }}
        onStartCall={(uid, video) => {
          p.onCloseProfile();
          if (
            p.conversation.type === "dm" &&
            p.conversation.peerUserId === uid &&
            p.onStartDirectCall
          ) {
            p.onStartDirectCall(p.conversation.id, Boolean(video));
          } else {
            p.onStartCallWithUser?.(uid, Boolean(video));
          }
        }}
      />

      <MobileChatInfoModal
        visible={Boolean(p.chatInfoTab)}
        serverUrl={p.serverUrl}
        token={p.token}
        socket={p.socket}
        conversation={p.conversation}
        currentUserId={p.currentUserId}
        currentUserRole={p.currentUserRole}
        members={p.members}
        allUsers={p.allUsers}
        initialTab={p.chatInfoTab ?? "info"}
        onClose={p.onCloseChatInfo}
        onRefreshMembers={p.onRefreshMembers}
        onUpdatedConversation={(upd) => p.onConversationUpdated?.(upd)}
        onLeftConversation={(cid) => p.onLeftConversation?.(cid)}
        onJumpToMessage={p.onJumpToMessage}
        onOpenImage={p.onOpenImage}
        onOpenUserProfile={(uid) => {
          p.onCloseChatInfo();
          p.onOpenUserById(uid);
        }}
        onOpenFolders={p.onOpenFolders}
        onOpenSearch={p.onOpenSearch}
        onOpenBots={p.onOpenBots}
      />

      <PinnedMessagesModal
        visible={p.pinsModalOpen}
        serverUrl={p.serverUrl}
        token={p.token}
        pinnedMessages={p.pinnedMessages}
        topics={p.topics}
        canPinForAll={p.canPinForAll}
        onClose={p.onClosePinsModal}
        onJumpToMessage={p.onJumpToMessage}
        onUnpinMessage={p.onUnpinMessage}
      />

      <PinScopeModal
        visible={Boolean(p.pinScopeTarget)}
        canPinForAll={p.canPinForAll}
        alreadyPinnedGlobal={Boolean(p.pinScopeTarget?.pinnedAt)}
        alreadyPinnedPersonal={Boolean(p.pinScopeTarget?.personalPinnedAt)}
        onClose={p.onClosePinScope}
        onSelectScope={(scope, unpin) => {
          if (p.pinScopeTarget) p.onPinWithScope(p.pinScopeTarget.id, scope, unpin);
        }}
      />

      <SharedMediaSheet
        visible={p.sharedMediaOpen}
        serverUrl={p.serverUrl}
        token={p.token}
        conversationId={p.conversation.id}
        onClose={p.onCloseSharedMedia}
        onJumpToMessage={p.onJumpToMessage}
        onOpenImage={p.onOpenImage}
      />

      <CleanMessagesModal
        visible={p.cleanOpen}
        serverUrl={p.serverUrl}
        members={p.members}
        messages={p.messages}
        isThread={p.isThread}
        onClose={p.onCloseClean}
        onEnterSelectionMode={p.onEnterSelection}
        onClean={p.onClean}
      />

      <FullEmojiPickerModal
        visible={Boolean(p.reactionPickerTarget)}
        onClose={p.onCloseReactionPicker}
        onSelect={(emoji) => {
          if (p.reactionPickerTarget) p.onPickReaction(p.reactionPickerTarget.id, emoji);
        }}
      />

      <ScheduledMessagesDrawer
        visible={p.scheduledDrawerOpen}
        items={p.scheduledMessages}
        busyId={p.scheduledBusyId}
        onClose={p.onCloseScheduledDrawer}
        onSendNow={p.onSendScheduledNow}
        onDelete={p.onDeleteScheduled}
      />

      <MobilePollCreatorModal
        visible={p.pollModalOpen}
        submitting={p.pollSubmitting}
        onClose={p.onClosePollModal}
        onSubmit={p.onSubmitPoll}
      />

      <MobileForwardModal
        visible={p.forwardMessages.length > 0}
        serverUrl={p.serverUrl}
        token={p.token}
        sourceConversationId={p.conversation.id}
        messages={p.forwardMessages}
        conversations={p.conversations}
        onClose={p.onCloseForward}
        onForwarded={p.onForwarded}
      />

      <MobileImageLightbox
        visible={Boolean(p.lightbox)}
        items={p.lightbox?.items}
        initialIndex={p.lightbox?.initialIndex ?? 0}
        onClose={p.onCloseLightbox}
      />

      <MobilePostDiscussionModal
        visible={Boolean(p.discussionPost)}
        post={p.discussionPost}
        currentUserName={p.currentUserName}
        canModerate={p.canModerate}
        onClose={p.onCloseDiscussion}
        renderThreadDetail={p.renderThreadDetail}
        swipeBackEnabled={p.discussionSwipeBackEnabled}
      />

      <AssignFoldersModal
        visible={p.assignFoldersOpen}
        serverUrl={p.serverUrl}
        token={p.token}
        conversation={p.conversation}
        folders={p.folders}
        onClose={p.onCloseAssignFolders}
        onSaved={p.onFoldersUpdated}
        onCreateFolder={p.onOpenCreateFolder}
      />

      <ChatFolderModal
        visible={p.createFolderOpen}
        serverUrl={p.serverUrl}
        token={p.token}
        folder={null}
        conversations={p.conversations}
        currentUserRole={p.currentUserRole}
        onClose={p.onCloseCreateFolder}
        onSaved={(next) => p.onFoldersUpdated(next)}
      />
    </>
  );
}
