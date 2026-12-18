import type {
  ChatMessageDTO,
  ConversationMemberDTO,
  ConversationSummaryDTO,
  PlushkinResponseMode,
  PublicUser,
} from "@lsm/shared/client";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useState,
} from "react";
import { mobileApi } from "../../api";
import { isConversationMuted } from "../../chatUtils";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import {
  collectFeedImageItems,
  type LightboxMediaItem,
  resolveLightboxOpenTarget,
} from "../../lib/imageLightboxMath";
import { hasAiMentionTrigger } from "../../screens/chatDetailHelpers";
import type { ChatComposerBridge } from "./ChatDetailComposerSection";

export function useChatComposerBridgeActions(
  composerRef: MutableRefObject<ChatComposerBridge | null>,
  isPlushkinBotChat: boolean,
  setAiMode: (mode: PlushkinResponseMode) => void,
) {
  const handleSetReplyTo = useCallback(
    (msg: ChatMessageDTO | null, quoteText?: string | null) => {
      composerRef.current?.setReplyTo(msg, quoteText);
    },
    [composerRef],
  );
  const handleStartEdit = useCallback(
    (msg: ChatMessageDTO) => {
      composerRef.current?.startEdit(msg);
    },
    [composerRef],
  );
  const setComposerSending: Dispatch<SetStateAction<boolean>> = useCallback(
    (v) => {
      composerRef.current?.setSending(v);
    },
    [composerRef],
  );
  const handleSendStarter = useCallback(
    (prompt: string, mode?: PlushkinResponseMode) => {
      if (mode) setAiMode(mode);
      void composerRef.current?.sendTextMessage(prompt, mode);
    },
    [composerRef, setAiMode],
  );
  const handleSendAiFollowUp = useCallback(
    (prompt: string) => {
      const next = isPlushkinBotChat || hasAiMentionTrigger(prompt) ? prompt : `@Плюшкин ${prompt}`;
      void composerRef.current?.sendTextMessage(next);
    },
    [composerRef, isPlushkinBotChat],
  );
  return {
    handleSetReplyTo,
    handleStartEdit,
    setComposerSending,
    handleSendStarter,
    handleSendAiFollowUp,
  };
}

export function useChatDetailBackHandler(
  isThread: boolean,
  media: {
    recordingVoice: boolean;
    multiSelectMode: boolean;
    attachmentComposerOpen?: boolean;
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
  extraOverlayOpen = false,
  onSwipeBackBlockedChange?: (blocked: boolean) => void,
): { cancelSelect: () => void; closeSearch: () => void } {
  const swipeBlocked = Boolean(
    media.multiSelectMode || media.attachmentComposerOpen || extraOverlayOpen,
  );
  useEffect(() => {
    onSwipeBackBlockedChange?.(swipeBlocked);
  }, [onSwipeBackBlockedChange, swipeBlocked]);
  useEffect(() => () => onSwipeBackBlockedChange?.(false), [onSwipeBackBlockedChange]);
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
  const [chatInfoTab, setChatInfoTab] = useState<"info" | "members" | "media" | null>(null);
  const [pinsModalOpen, setPinsModalOpen] = useState(false);
  const [pinScopeTarget, setPinScopeTarget] = useState<ChatMessageDTO | null>(null);
  const [sharedMediaOpen, setSharedMediaOpen] = useState(false);
  const [sharedMediaTab, setSharedMediaTab] = useState<"media" | "files" | "links" | "calls">(
    "media",
  );
  const openCallHistory = useCallback(() => {
    setSharedMediaTab("calls");
    setSharedMediaOpen(true);
  }, []);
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
  const [lightbox, setLightbox] = useState<{
    items: LightboxMediaItem[];
    initialIndex: number;
  } | null>(null);
  const [discussionPost, setDiscussionPost] = useState<ChatMessageDTO | null>(null);
  const [assignFoldersOpen, setAssignFoldersOpen] = useState(false);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [richEditorOpen, setRichEditorOpen] = useState(false);
  const [quoteTarget, setQuoteTarget] = useState<ChatMessageDTO | null>(null);

  const hasOpenOverlay = Boolean(
    menuMessage ||
      overflowOpen ||
      attachOpen ||
      reactionUsersTarget ||
      reactionPickerTarget ||
      profileUser ||
      chatInfoTab ||
      pinsModalOpen ||
      pinScopeTarget ||
      sharedMediaOpen ||
      cleanOpen ||
      emojiSheetOpen ||
      scheduleModalOpen ||
      scheduledDrawerOpen ||
      formatModalSubView ||
      pollModalOpen ||
      forwardMessages.length > 0 ||
      lightbox ||
      discussionPost ||
      assignFoldersOpen ||
      createFolderOpen ||
      richEditorOpen ||
      quoteTarget,
  );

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
    const nextMuted = muted ? null : "2099-12-31T23:59:59.000Z";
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

  const openLightbox = useCallback(
    (
      feedMessages: ChatMessageDTO[],
      srvUrl: string,
      authToken: string,
      url: string,
      title: string,
      gallery?: LightboxMediaItem[],
    ) => {
      const items = gallery ?? collectFeedImageItems(feedMessages, srvUrl, authToken);
      setLightbox(resolveLightboxOpenTarget(url, title, items));
    },
    [],
  );

  const handleSendScheduledNow = useCallback(
    (id: string) => {
      setScheduledBusyId(id);
      void mobileApi
        .sendScheduledMessageNow(serverUrl, token, conversation.id, id)
        .then((res) => {
          if (res.message) {
            setMessages((p) => (p.some((m) => m.id === res.message.id) ? p : [...p, res.message]));
          }
          return refreshScheduled(conversation.id);
        })
        .catch((e) => onError(e instanceof Error ? e.message : "Не удалось отправить"))
        .finally(() => setScheduledBusyId(null));
    },
    [conversation.id, onError, refreshScheduled, serverUrl, setMessages, token],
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
    sharedMediaTab,
    setSharedMediaTab,
    openCallHistory,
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
    openLightbox,
    discussionPost,
    setDiscussionPost,
    assignFoldersOpen,
    setAssignFoldersOpen,
    createFolderOpen,
    setCreateFolderOpen,
    richEditorOpen,
    setRichEditorOpen,
    quoteTarget,
    setQuoteTarget,
    hasOpenOverlay,
    openProfileById,
    handleToggleConvPin,
    handleToggleConvMute,
    handleSubmitPoll,
    handleSendScheduledNow,
    handleDeleteScheduled,
  };
}
