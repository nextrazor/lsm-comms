import {
  type ChatMessageDTO,
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  type ConversationTopicDTO,
  canPinForAllInConversation,
  getTopicPermissions,
  isTopicWritableForUser,
  type UserRole,
} from "@lsm/shared/client";
import { useMemo } from "react";
import type { MobileQueuedUploadMessage } from "../../chatUploadQueue";
import { filterMessagesToTopic, resolveBulkDeleteMode } from "../../lib/mobileChatTelegramHelpers";
import { usePresence, useTypingUsers } from "../../realtimeStores";
import { deriveChatFeedMetadata } from "../../screens/chatDetailHelpers";
import { formatChatMuteBanner, isMuteActive } from "../../ui";

/** Memoised view-model for ChatDetailBody: roles, posting rights, presence and feed metadata. */
export function useChatDetailDerived(p: {
  conversation: ConversationSummaryDTO;
  members: ConversationMemberDTO[];
  currentUserId: string;
  currentUserRole?: UserRole;
  isThread: boolean;
  activeTopic: Pick<ConversationTopicDTO, "id" | "isGeneral" | "isClosed"> | null;
  messages: ChatMessageDTO[];
  serverPinned: ChatMessageDTO[];
  uploadJobs: MobileQueuedUploadMessage[];
  selectedIds: string[];
  threadRootId?: string;
}) {
  const { conversation } = p;
  const myMember = useMemo(
    () => p.members.find((m) => m.userId === p.currentUserId) ?? null,
    [p.currentUserId, p.members],
  );
  const effectiveMyRole = myMember?.role ?? conversation.myRole;
  const isAdmin = effectiveMyRole === "owner" || effectiveMyRole === "admin";
  // Same matrix as Web `canModerateConv`: chat owner/admin/moderator or a platform admin.
  const canModerate = isAdmin || effectiveMyRole === "moderator" || p.currentUserRole === "admin";
  const canPostChannelRoot = isAdmin || p.currentUserRole === "admin" || !conversation.isBroadcast;
  const baseCanPost =
    conversation.type === "channel"
      ? p.isThread
        ? effectiveMyRole !== "readonly"
        : canPostChannelRoot && effectiveMyRole !== "readonly"
      : effectiveMyRole !== "readonly";
  const topicPerms = getTopicPermissions({
    memberRole: effectiveMyRole,
    userRole: p.currentUserRole,
    canPost: baseCanPost,
  });
  // Moderators (incl. owner/admin/platform admin) keep writing in closed topics.
  const canPost = isTopicWritableForUser(p.activeTopic, topicPerms, baseCanPost);
  const canPinForAll = canPinForAllInConversation(
    conversation.type,
    effectiveMyRole,
    p.currentUserRole,
    canPost,
  );
  const muteUntil = myMember?.chatMutedUntil ?? conversation.myChatMutedUntil;
  const isChatMuted = isMuteActive(muteUntil);
  const chatMuteBanner = isChatMuted ? formatChatMuteBanner(muteUntil) : null;
  const peerId = conversation.peerUserId ?? conversation.peerUser?.id;
  const peerPresence = usePresence(peerId);
  const typingUsers = useTypingUsers(conversation.id);
  const typingNames = useMemo(
    () =>
      Object.entries(typingUsers)
        .filter(([uid]) => uid !== p.currentUserId)
        .map(([, name]) => name),
    [p.currentUserId, typingUsers],
  );
  const feedMeta = useMemo(() => {
    const scopedPinned = filterMessagesToTopic(
      p.serverPinned,
      conversation.topicsEnabled,
      p.activeTopic,
    );
    return deriveChatFeedMetadata(p.messages, scopedPinned);
  }, [conversation.topicsEnabled, p.activeTopic, p.messages, p.serverPinned]);
  const convUploadJobs = useMemo(
    () =>
      p.uploadJobs.filter(
        (j) =>
          j.conversationId === conversation.id &&
          (p.threadRootId ? j.threadRootId === p.threadRootId : !j.threadRootId),
      ),
    [conversation.id, p.threadRootId, p.uploadJobs],
  );
  const selectedMessages = useMemo(
    () => p.messages.filter((m) => p.selectedIds.includes(m.id)),
    [p.messages, p.selectedIds],
  );
  const bulkDeleteMode = resolveBulkDeleteMode(selectedMessages, p.currentUserId, canModerate);
  return {
    effectiveMyRole,
    isAdmin,
    canModerate,
    bulkDeleteMode,
    canPinForAll,
    canPost,
    isChatMuted,
    chatMuteBanner,
    peerId,
    peerPresence,
    typingNames,
    ...feedMeta,
    convUploadJobs,
    selectedMessages,
  };
}
