import type {
  ChatMessageDTO,
  ConversationMemberDTO,
  ConversationSummaryDTO,
  PublicUser,
} from "@lsm/shared/client";
import { type Dispatch, type SetStateAction, useCallback, useState } from "react";
import { mobileApi } from "../../api";
import { isConversationMuted } from "../../chatUtils";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";

export function useChatDetailBackHandler(
  isThread: boolean,
  media: {
    recordingVoice: boolean;
    multiSelectMode: boolean;
    cancelVoiceRecording: () => Promise<void>;
    setMultiSelectMode: (v: boolean) => void;
    setSelectedIds: (v: string[]) => void;
  },
  rt: {
    searchOpen: boolean;
    setSearchOpen: (v: boolean) => void;
    setSearchQuery: (v: string) => void;
  },
  onBack: () => void,
): { cancelSelect: () => void; closeSearch: () => void } {
  const cancelSelect = useCallback(() => {
    media.setMultiSelectMode(false);
    media.setSelectedIds([]);
  }, [media]);
  const closeSearch = useCallback(() => {
    rt.setSearchOpen(false);
    rt.setSearchQuery("");
  }, [rt]);

  useBackHandler(
    () => {
      if (media.recordingVoice) {
        void media.cancelVoiceRecording();
        return true;
      }
      if (rt.searchOpen) {
        closeSearch();
        return true;
      }
      if (media.multiSelectMode) {
        cancelSelect();
        return true;
      }
      return false;
    },
    {
      enabled: media.recordingVoice || rt.searchOpen || media.multiSelectMode,
      priority: BackPriority.SCREEN_MODE,
    },
  );
  useBackHandler(
    () => {
      onBack();
      return true;
    },
    { enabled: !isThread, priority: BackPriority.SCREEN },
  );
  return { cancelSelect, closeSearch };
}

export function useChatDetailUIState({
  serverUrl,
  token,
  conversation,
  members,
  fetchedUsers,
  topicId,
  setMessages,
  refreshScheduled,
  onConversationUpdated,
  onError,
}: {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  members: ConversationMemberDTO[];
  fetchedUsers: PublicUser[];
  topicId?: string;
  setMessages: Dispatch<SetStateAction<ChatMessageDTO[]>>;
  refreshScheduled: (convId?: string) => Promise<void>;
  onConversationUpdated?: (conv: ConversationSummaryDTO) => void;
  onError: (msg: string) => void;
}) {
  const [pinBannerIdx, setPinBannerIdx] = useState(0);
  const [menuMessage, setMenuMessage] = useState<ChatMessageDTO | null>(null);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [reactionUsersTarget, setReactionUsersTarget] = useState<ChatMessageDTO | null>(null);
  const [reactionPickerTarget, setReactionPickerTarget] = useState<ChatMessageDTO | null>(null);
  const [profileUser, setProfileUser] = useState<PublicUser | null>(null);
  const [chatInfoTab, setChatInfoTab] = useState<"info" | "media" | null>(null);
  const [pinsModalOpen, setPinsModalOpen] = useState(false);
  const [pinScopeTarget, setPinScopeTarget] = useState<ChatMessageDTO | null>(null);
  const [sharedMediaOpen, setSharedMediaOpen] = useState(false);
  const [cleanOpen, setCleanOpen] = useState(false);
  const [emojiSheetOpen, setEmojiSheetOpen] = useState(false);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [scheduledDrawerOpen, setScheduledDrawerOpen] = useState(false);
  const [scheduledBusyId, setScheduledBusyId] = useState<string | null>(null);
  const [formatModalSubView, setFormatModalSubView] = useState<"menu" | "link" | "date" | null>(
    null,
  );
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [pollSubmitting, setPollSubmitting] = useState(false);
  const [forwardMessages, setForwardMessages] = useState<ChatMessageDTO[]>([]);
  const [lightbox, setLightbox] = useState<{ url: string; title: string } | null>(null);
  const [discussionPost, setDiscussionPost] = useState<ChatMessageDTO | null>(null);
  const [assignFoldersOpen, setAssignFoldersOpen] = useState(false);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);

  const openProfileById = useCallback(
    (uid: string) => {
      const fromUsers = fetchedUsers.find((u) => u.id === uid);
      if (fromUsers) return setProfileUser(fromUsers);
      if (conversation.peerUser?.id === uid) return setProfileUser(conversation.peerUser);
      const fromMember = members.find((m) => m.userId === uid);
      if (fromMember) {
        setProfileUser({
          id: fromMember.userId,
          displayName: fromMember.displayName,
          fullName: fromMember.fullName ?? null,
          email: fromMember.email,
          avatarUrl: fromMember.avatarUrl,
          role: fromMember.userRole,
          authProvider: "local",
          tags: [],
          jobTitle: fromMember.jobTitle ?? null,
          phone: null,
          address: null,
          bio: null,
          statusText: fromMember.statusText ?? null,
          statusEmoji: fromMember.statusEmoji ?? null,
        });
      }
    },
    [conversation.peerUser, fetchedUsers, members],
  );

  const handleToggleConvPin = useCallback(() => {
    void mobileApi
      .pinConversation(serverUrl, token, conversation.id, !conversation.isPinned)
      .then(() => onConversationUpdated?.({ ...conversation, isPinned: !conversation.isPinned }))
      .catch((e) => onError(e instanceof Error ? e.message : "Ошибка закрепления"));
  }, [conversation, onConversationUpdated, onError, serverUrl, token]);

  const handleToggleConvMute = useCallback(() => {
    const muted = isConversationMuted(conversation);
    const nextMuted = muted ? null : new Date(Date.now() + 8 * 3600_000).toISOString();
    void mobileApi
      .updateConversationPreferences(serverUrl, token, conversation.id, { mutedUntil: nextMuted })
      .then(() => onConversationUpdated?.({ ...conversation, mutedUntil: nextMuted }))
      .catch((e) => onError(e instanceof Error ? e.message : "Ошибка уведомлений"));
  }, [conversation, onConversationUpdated, onError, serverUrl, token]);

  const handleSubmitPoll = useCallback(
    async (payload: {
      question: string;
      options: string[];
      allowMultiple: boolean;
      isAnonymous: boolean;
    }) => {
      setPollSubmitting(true);
      try {
        const res = await mobileApi.createPoll(serverUrl, token, conversation.id, {
          ...payload,
          ...(topicId ? { topicId } : {}),
        });
        setMessages((p) => (p.some((m) => m.id === res.message.id) ? p : [...p, res.message]));
        setPollModalOpen(false);
      } finally {
        setPollSubmitting(false);
      }
    },
    [conversation.id, serverUrl, setMessages, token, topicId],
  );

  const handleSendScheduledNow = useCallback(
    (id: string) => {
      setScheduledBusyId(id);
      void mobileApi
        .sendScheduledMessageNow(serverUrl, token, conversation.id, id)
        .then(() => refreshScheduled(conversation.id))
        .catch((e) => onError(e instanceof Error ? e.message : "Не удалось отправить"))
        .finally(() => setScheduledBusyId(null));
    },
    [conversation.id, onError, refreshScheduled, serverUrl, token],
  );

  const handleDeleteScheduled = useCallback(
    (id: string) => {
      setScheduledBusyId(id);
      void mobileApi
        .deleteScheduledMessage(serverUrl, token, conversation.id, id)
        .then(() => refreshScheduled(conversation.id))
        .catch((e) => onError(e instanceof Error ? e.message : "Не удалось удалить"))
        .finally(() => setScheduledBusyId(null));
    },
    [conversation.id, onError, refreshScheduled, serverUrl, token],
  );

  return {
    pinBannerIdx,
    setPinBannerIdx,
    menuMessage,
    setMenuMessage,
    overflowOpen,
    setOverflowOpen,
    attachOpen,
    setAttachOpen,
    reactionUsersTarget,
    setReactionUsersTarget,
    reactionPickerTarget,
    setReactionPickerTarget,
    profileUser,
    setProfileUser,
    chatInfoTab,
    setChatInfoTab,
    pinsModalOpen,
    setPinsModalOpen,
    pinScopeTarget,
    setPinScopeTarget,
    sharedMediaOpen,
    setSharedMediaOpen,
    cleanOpen,
    setCleanOpen,
    emojiSheetOpen,
    setEmojiSheetOpen,
    scheduleModalOpen,
    setScheduleModalOpen,
    scheduledDrawerOpen,
    setScheduledDrawerOpen,
    scheduledBusyId,
    formatModalSubView,
    setFormatModalSubView,
    pollModalOpen,
    setPollModalOpen,
    pollSubmitting,
    forwardMessages,
    setForwardMessages,
    lightbox,
    setLightbox,
    discussionPost,
    setDiscussionPost,
    assignFoldersOpen,
    setAssignFoldersOpen,
    createFolderOpen,
    setCreateFolderOpen,
    openProfileById,
    handleToggleConvPin,
    handleToggleConvMute,
    handleSubmitPoll,
    handleSendScheduledNow,
    handleDeleteScheduled,
  };
}
