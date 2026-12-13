import Ionicons from "@expo/vector-icons/Ionicons";
import {
  applyDateFormat,
  applyLinkFormat,
  clearTextFormatting,
  type InlineFormatDelimiter,
  type PlushkinResponseMode,
  QUICK_CHAT_REACTIONS,
  type TextFormatAction,
  type TextFormatResult,
  toggleBlockquoteFormat,
  toggleInlineFormat,
  transformTextCase,
} from "@lsm/shared/client";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Clipboard,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileApi } from "../api";
import {
  computeMobileJobProgress,
  type MobilePickedFileInput,
  mobileChatUploadQueue,
} from "../chatUploadQueue";
import {
  downsampleWaveform,
  flushChatDrafts,
  formatFileSize,
  formatMobilePreview,
  getChatDraft,
  setChatDraft,
} from "../chatUtils";
import { ChatComposer } from "../components/ChatComposer";
import { ChatHeaderProfile } from "../components/ChatHeaderProfile";
import { FullEmojiPickerModal } from "../components/FullEmojiPickerModal";
import { MessageBubbleRow } from "../components/MessageBubbleRow";
import { MobileChatInfoModal } from "../components/MobileChatInfoModal";
import { MobileFormattingModal } from "../components/MobileFormattingModal";
import { MobileForwardModal } from "../components/MobileForwardModal";
import { MobileImageLightbox } from "../components/MobileImageLightbox";
import { MobilePlushkinSlashMenu } from "../components/MobilePlushkinSlashMenu";
import { MobilePlushkinThreadsControl } from "../components/MobilePlushkinThreadSheet";
import { MobilePollCreatorModal } from "../components/MobilePollCreatorModal";
import { MobilePostDiscussionModal } from "../components/MobilePostDiscussionModal";
import { MobileUserAvatar } from "../components/MobileUserAvatar";
import { pauseActiveMobileVoicePlayer } from "../components/MobileVoicePlayer";
import {
  MobilePlushkinModeBar,
  MobilePlushkinProgressCard,
  MobilePlushkinWelcome,
} from "../components/PlushkinAiBlocks";
import { useMobilePlushkinChat } from "../hooks/useMobilePlushkinChat";
import { bindMobileSocketEvents, joinMobileConversationRoom, type MobileSocket } from "../socket";
import { formatShortTime, useAppTheme } from "../theme";
import type { ChatMessageDTO, ConversationSummaryDTO, PinScope, PollDTO, UserRole } from "../types";
import {
  ActionSheet,
  type ActionSheetItem,
  Btn,
  createThemedStyles,
  ErrorBanner,
  formatChatMuteBanner,
  formatCommentCountLabel,
  formatMessageDateLabel,
  getLocalDateKey,
  ModalSheet,
  PERF_FLATLIST_PROPS,
  SearchBar,
} from "../ui";
import { applyDeletedPatch, mergeFetched, normPoll } from "./chatDetailHelpers";

interface ChatDetailScreenProps {
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  conversation: ConversationSummaryDTO;
  conversations?: ConversationSummaryDTO[];
  socket: MobileSocket | null;
  threadRootPost?: ChatMessageDTO;
  initialJumpMessageId?: string | null;
  onJumpHandled?: () => void;
  onConversationUpdated?: (conv: ConversationSummaryDTO) => void;
  onLeftConversation?: (conversationId: string) => void;
  onBack: () => void;
  onStartDirectCall?: (conversationId: string, withVideo: boolean) => void;
}

const VOICE_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64000,
  isMeteringEnabled: true,
};
const GROUP_WINDOW_MS = 120_000;
const MAX_ANCHORED_MESSAGES = 250;

export function ChatDetailScreen({
  serverUrl,
  token,
  currentUserId,
  currentUserRole,
  conversation: initialConversation,
  conversations = [],
  socket,
  threadRootPost,
  initialJumpMessageId = null,
  onJumpHandled,
  onConversationUpdated,
  onLeftConversation,
  onBack,
  onStartDirectCall,
}: ChatDetailScreenProps) {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useAppTheme();
  const [plushkinOverride, setPlushkinOverride] = useState<{
    baseId: string;
    conv: ConversationSummaryDTO;
  } | null>(null);
  const conversation =
    plushkinOverride?.baseId === initialConversation.id
      ? plushkinOverride.conv
      : initialConversation;
  const s = useStyles();
  const draftKey = threadRootPost
    ? `${conversation.id}:thread:${threadRootPost.id}`
    : conversation.id;

  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [liveRootPost, setLiveRootPost] = useState<ChatMessageDTO | null>(threadRootPost ?? null);
  const [serverPinned, setServerPinned] = useState<ChatMessageDTO[]>([]);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [hasMoreNewer, setHasMoreNewer] = useState(false);
  const [newerCursor, setNewerCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadingNewer, setLoadingNewer] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  const [text, setText] = useState(() => getChatDraft(draftKey));
  const [hasTextSelection, setHasTextSelection] = useState(false);
  const [forcedSelection, setForcedSelection] = useState<
    { start: number; end: number } | undefined
  >(undefined);
  const [formattingOpen, setFormattingOpen] = useState(false);
  const [formattingSubView, setFormattingSubView] = useState<"menu" | "link" | "date">("menu");
  const [replyTo, setReplyTo] = useState<ChatMessageDTO | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessageDTO | null>(null);
  const [menuMessage, setMenuMessage] = useState<ChatMessageDTO | null>(null);
  const [emojiPickerMsg, setEmojiPickerMsg] = useState<ChatMessageDTO | null>(null);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [forwardMsg, setForwardMsg] = useState<ChatMessageDTO | null>(null);
  const [forwarding, setForwarding] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [creatingPoll, setCreatingPoll] = useState(false);
  const [votingPollId, setVotingPollId] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [chatInfoOpen, setChatInfoOpen] = useState(false);
  const [discussionPost, setDiscussionPost] = useState<ChatMessageDTO | null>(null);
  const [multiSelect, setMultiSelect] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [cleanOpen, setCleanOpen] = useState(false);
  const [cleaningBusy, setCleaningBusy] = useState(false);
  const [cleanLastN, setCleanLastN] = useState("10");
  const [cleanMembers, setCleanMembers] = useState<Array<{ userId: string; displayName: string }>>(
    [],
  );
  const [lightbox, setLightbox] = useState<{ url: string; fileName: string } | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ChatMessageDTO[]>([]);
  const [searching, setSearching] = useState(false);
  const [peerLastReadAt, setPeerLastReadAt] = useState<string | null>(
    conversation.peerLastReadAt ?? null,
  );
  const [unreadBelow, setUnreadBelow] = useState(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const allUploadJobs = useSyncExternalStore(
    mobileChatUploadQueue.subscribe,
    mobileChatUploadQueue.getSnapshot,
  );
  const convJobs = useMemo(
    () =>
      allUploadJobs.filter(
        (j) =>
          j.conversationId === conversation.id &&
          (threadRootPost ? j.threadRootId === threadRootPost.id : !j.threadRootId),
      ),
    [allUploadJobs, conversation.id, threadRootPost],
  );

  const [recordingVoice, setRecordingVoice] = useState(false);
  const recorder = useAudioRecorder(VOICE_OPTIONS);

  const inputRef = useRef<TextInput>(null);
  const selRef = useRef({ start: 0, end: 0 });
  const forcedSelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const scrollEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRef = useRef<FlatList<ChatMessageDTO>>(null);
  const nearBottomRef = useRef(true);
  const initScrollRef = useRef(false);
  const suppressAutoScrollRef = useRef(false);
  const hasNewerRef = useRef(false);
  hasNewerRef.current = hasMoreNewer;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const votingPollIdRef = useRef(votingPollId);
  votingPollIdRef.current = votingPollId;
  const textRef = useRef(text);
  textRef.current = text;
  const initJumpRef = useRef(initialJumpMessageId);
  initJumpRef.current = initialJumpMessageId;
  const unreadRef = useRef({
    unreadCount: conversation.unreadCount,
    markedUnread: Boolean(conversation.markedUnread),
  });
  unreadRef.current = {
    unreadCount: conversation.unreadCount,
    markedUnread: Boolean(conversation.markedUnread),
  };
  const appStateRef = useRef(AppState.currentState);
  const activeConvRef = useRef(conversation.id);
  activeConvRef.current = conversation.id;
  const activeThreadRef = useRef<string | undefined>(threadRootPost?.id);
  activeThreadRef.current = threadRootPost?.id;
  const loadSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const hlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingEmitLastRef = useRef(0);
  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceSamplesRef = useRef<number[]>([]);
  const voiceStartMsRef = useRef(0);
  const voiceUnmountRef = useRef(false);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      pendingTimersRef.current.delete(id);
      fn();
    }, ms);
    pendingTimersRef.current.add(id);
    return id;
  }, []);
  const scheduleScrollEnd = useCallback((ms = 80, animated = true) => {
    if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
    scrollEndTimerRef.current = setTimeout(() => {
      scrollEndTimerRef.current = null;
      listRef.current?.scrollToEnd({ animated });
    }, ms);
  }, []);
  const applyAnchoredWindow = useCallback((list: ChatMessageDTO[]) => {
    if (!nearBottomRef.current || hasNewerRef.current || list.length <= MAX_ANCHORED_MESSAGES)
      return list;
    const sliced = list.slice(-MAX_ANCHORED_MESSAGES);
    const head = sliced[0];
    if (head) {
      setHasMoreOlder(true);
      setOlderCursor(`${head.createdAt}|${head.id}`);
    }
    return sliced;
  }, []);

  const chatMuteBanner = useMemo(
    () => formatChatMuteBanner(conversation.myChatMutedUntil),
    [conversation.myChatMutedUntil],
  );
  const isChatMuted = Boolean(chatMuteBanner);
  const isBroadcastBlocked =
    !threadRootPost &&
    conversation.type === "channel" &&
    conversation.isBroadcast &&
    conversation.myRole !== "owner" &&
    conversation.myRole !== "admin" &&
    currentUserRole !== "admin";
  const isThreadBlocked =
    Boolean(threadRootPost) && conversation.type === "channel" && !conversation.commentsEnabled;
  const canPost =
    !isChatMuted && conversation.myRole !== "readonly" && !isBroadcastBlocked && !isThreadBlocked;
  const canManage =
    conversation.myRole === "owner" ||
    conversation.myRole === "admin" ||
    conversation.myRole === "moderator" ||
    currentUserRole === "admin";
  const patchMessageInList = useCallback((updated: ChatMessageDTO) => {
    setMessages((prev) => prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)));
  }, []);
  const plushkin = useMobilePlushkinChat({
    serverUrl,
    token,
    conversation,
    socket,
    onPatchMessage: patchMessageInList,
    onError: setError,
  });
  const canDirectCall =
    !threadRootPost &&
    !plushkin.isPlushkinBotChat &&
    (conversation.type === "dm" || conversation.type === "group") &&
    Boolean(onStartDirectCall);

  const peerLastReadAtPropRef = useRef<string | null>(conversation.peerLastReadAt ?? null);
  peerLastReadAtPropRef.current = conversation.peerLastReadAt ?? null;

  useEffect(() => {
    const inc = conversation.peerLastReadAt ?? null;
    if (!inc) return;
    setPeerLastReadAt((p) => (!p || Date.parse(inc) >= Date.parse(p) ? inc : p));
  }, [conversation.peerLastReadAt]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      appStateRef.current = next;
      if (next === "active" && nearBottomRef.current && !hasNewerRef.current && unreadBelow > 0) {
        setUnreadBelow(0);
        void mobileApi
          .markConversationRead(serverUrl, token, activeConvRef.current)
          .catch(() => {});
      }
    });
    return () => sub.remove();
  }, [serverUrl, token, unreadBelow]);

  const cleanupRecording = useCallback(async () => {
    voiceUnmountRef.current = false;
    setRecordingVoice(false);
    voiceSamplesRef.current = [];
    try {
      if (recorder.isRecording) await recorder.stop();
      if (recorder.uri) {
        const f = new File(recorder.uri);
        if (f.exists) f.delete();
      }
    } catch {
      /* ignore */
    }
    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
        shouldRouteThroughEarpiece: false,
      });
    } catch {
      /* ignore */
    }
  }, [recorder]);

  const clearPendingTimers = useCallback(() => {
    pendingTimersRef.current.forEach(clearTimeout);
    pendingTimersRef.current.clear();
    if (scrollEndTimerRef.current) {
      clearTimeout(scrollEndTimerRef.current);
      scrollEndTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    activeConvRef.current = conversation.id;
    activeThreadRef.current = threadRootPost?.id;
    loadSeqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    clearPendingTimers();
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    typingEmitLastRef.current = 0;
    if (hlTimerRef.current) {
      clearTimeout(hlTimerRef.current);
      hlTimerRef.current = null;
    }
    if (forcedSelTimer.current) {
      clearTimeout(forcedSelTimer.current);
      forcedSelTimer.current = null;
    }
    if (voiceUnmountRef.current) void cleanupRecording();
    setMessages([]);
    setLiveRootPost(threadRootPost ?? null);
    setServerPinned([]);
    setHasMoreOlder(false);
    setOlderCursor(null);
    setHasMoreNewer(false);
    setNewerCursor(null);
    setReplyTo(null);
    setEditingMessage(null);
    setMenuMessage(null);
    setEmojiPickerMsg(null);
    setPinnedOpen(false);
    setForwardMsg(null);
    setPollOpen(false);
    setAttachOpen(false);
    setChatInfoOpen(false);
    setDiscussionPost(null);
    setMultiSelect(false);
    setSelectedIds([]);
    setCleanOpen(false);
    setFormattingOpen(false);
    setHasTextSelection(false);
    setForcedSelection(undefined);
    selRef.current = { start: 0, end: 0 };
    setLightbox(null);
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults([]);
    setPeerLastReadAt(peerLastReadAtPropRef.current);
    setUnreadBelow(0);
    setShowScrollBottom(false);
    setHighlightedId(null);
    setError(null);
    setText(getChatDraft(draftKey));
    initScrollRef.current = false;
    nearBottomRef.current = true;
    suppressAutoScrollRef.current = false;
  }, [conversation.id, draftKey, threadRootPost, cleanupRecording, clearPendingTimers]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      clearPendingTimers();
      if (hlTimerRef.current) clearTimeout(hlTimerRef.current);
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      if (forcedSelTimer.current) clearTimeout(forcedSelTimer.current);
      flushChatDrafts();
      pauseActiveMobileVoicePlayer();
      if (voiceUnmountRef.current) void cleanupRecording();
    },
    [cleanupRecording, clearPendingTimers],
  );

  const draftKeyRef = useRef(draftKey);
  useEffect(() => {
    if (draftKeyRef.current !== draftKey) {
      draftKeyRef.current = draftKey;
      return;
    }
    if (!editingMessage) setChatDraft(draftKey, text);
  }, [draftKey, text, editingMessage]);

  const triggerHighlight = useCallback((id: string) => {
    setHighlightedId(id);
    if (hlTimerRef.current) clearTimeout(hlTimerRef.current);
    hlTimerRef.current = setTimeout(() => setHighlightedId((c) => (c === id ? null : c)), 2200);
  }, []);

  const refreshPinned = useCallback(
    async (convId: string, signal?: AbortSignal) => {
      if (activeThreadRef.current) return;
      try {
        const res = await mobileApi.listMessages(serverUrl, token, convId, {
          pinnedOnly: true,
          limit: 100,
          signal,
        });
        if (!signal?.aborted && activeConvRef.current === convId) setServerPinned(res.messages);
      } catch {
        /* non-fatal */
      }
    },
    [serverUrl, token],
  );

  const loadMessages = useCallback(async () => {
    const convId = conversation.id;
    const threadId = threadRootPost?.id;
    const seq = ++loadSeqRef.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError(null);
    try {
      const [res] = await Promise.all([
        mobileApi.listMessages(serverUrl, token, convId, {
          limit: 100,
          threadRootId: threadId,
          signal: ctrl.signal,
        }),
        threadId ? Promise.resolve() : refreshPinned(convId, ctrl.signal),
      ]);
      if (
        ctrl.signal.aborted ||
        loadSeqRef.current !== seq ||
        activeConvRef.current !== convId ||
        activeThreadRef.current !== threadId
      )
        return;
      setMessages(res.messages);
      if (threadId && res.rootMessage) setLiveRootPost(res.rootMessage);
      setHasMoreOlder(Boolean(res.hasMore));
      setOlderCursor(res.nextCursor ?? null);
      setHasMoreNewer(false);
      setNewerCursor(null);
      setUnreadBelow(0);
      const latest = res.messages[res.messages.length - 1];
      if (
        !threadId &&
        !initJumpRef.current &&
        appStateRef.current === "active" &&
        (unreadRef.current.unreadCount > 0 ||
          unreadRef.current.markedUnread ||
          Boolean(latest && latest.senderId !== currentUserId))
      ) {
        void mobileApi.markConversationRead(serverUrl, token, convId).catch(() => {});
      }
    } catch (e) {
      if (!ctrl.signal.aborted && loadSeqRef.current === seq && activeConvRef.current === convId) {
        setError(e instanceof Error ? e.message : "Не удалось загрузить сообщения");
      }
    } finally {
      if (!ctrl.signal.aborted && loadSeqRef.current === seq && activeConvRef.current === convId)
        setLoading(false);
    }
  }, [serverUrl, token, conversation.id, threadRootPost?.id, currentUserId, refreshPinned]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  const scrollToIndex = useCallback(
    (idx: number, len: number) => {
      if (idx < 0 || idx >= len) return;
      suppressAutoScrollRef.current = true;
      scheduleTimer(() => {
        try {
          listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.4 });
        } catch {
          /* handled */
        }
        scheduleTimer(() => {
          suppressAutoScrollRef.current = false;
        }, 450);
      }, 80);
    },
    [scheduleTimer],
  );

  const jumpToMessage = useCallback(
    async (targetId: string) => {
      const convId = conversation.id;
      const cur = messagesRef.current;
      const idx = cur.findIndex((m) => m.id === targetId);
      if (idx !== -1) {
        scrollToIndex(idx, cur.length);
        triggerHighlight(targetId);
        return;
      }
      const seq = ++loadSeqRef.current;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await mobileApi.listMessagesAround(serverUrl, token, convId, targetId, {
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted || loadSeqRef.current !== seq || activeConvRef.current !== convId)
          return;
        suppressAutoScrollRef.current = true;
        initScrollRef.current = true;
        nearBottomRef.current = !res.hasMoreNewer;
        setMessages(res.messages);
        setHasMoreOlder(res.hasMoreOlder);
        setOlderCursor(res.olderCursor);
        setHasMoreNewer(res.hasMoreNewer);
        setNewerCursor(res.newerCursor);
        const tIdx = res.messages.findIndex((m) => m.id === res.anchorMessageId);
        if (tIdx !== -1) {
          scrollToIndex(tIdx, res.messages.length);
          triggerHighlight(res.anchorMessageId);
        }
      } catch (e) {
        if (!ctrl.signal.aborted && activeConvRef.current === convId)
          setError(e instanceof Error ? e.message : "Сообщение не найдено в истории");
      }
    },
    [conversation.id, scrollToIndex, serverUrl, token, triggerHighlight],
  );

  useEffect(() => {
    if (!initialJumpMessageId || loading) return;
    onJumpHandled?.();
    void jumpToMessage(initialJumpMessageId);
  }, [initialJumpMessageId, loading, jumpToMessage, onJumpHandled]);

  const loadOlder = useCallback(async () => {
    const convId = conversation.id;
    const threadId = threadRootPost?.id;
    if (!hasMoreOlder || !olderCursor || loadingOlder) return;
    setLoadingOlder(true);
    suppressAutoScrollRef.current = true;
    try {
      const res = await mobileApi.listMessages(serverUrl, token, convId, {
        before: olderCursor,
        limit: 100,
        threadRootId: threadId,
      });
      if (activeConvRef.current !== convId || activeThreadRef.current !== threadId) return;
      setHasMoreOlder(Boolean(res.hasMore));
      setOlderCursor(res.nextCursor ?? null);
      if (res.messages.length)
        setMessages((p) => {
          const ex = new Set(p.map((m) => m.id));
          return [...res.messages.filter((m) => !ex.has(m.id)), ...p];
        });
    } catch {
      /* non-fatal */
    } finally {
      if (activeConvRef.current === convId) {
        setLoadingOlder(false);
        scheduleTimer(() => {
          suppressAutoScrollRef.current = false;
        }, 250);
      }
    }
  }, [
    conversation.id,
    threadRootPost?.id,
    hasMoreOlder,
    loadingOlder,
    olderCursor,
    serverUrl,
    token,
    scheduleTimer,
  ]);

  const loadNewer = useCallback(async () => {
    const convId = conversation.id;
    const threadId = threadRootPost?.id;
    if (!hasMoreNewer || !newerCursor || loadingNewer) return;
    setLoadingNewer(true);
    suppressAutoScrollRef.current = true;
    try {
      const res = await mobileApi.listMessages(serverUrl, token, convId, {
        after: newerCursor,
        limit: 100,
        threadRootId: threadId,
      });
      if (activeConvRef.current !== convId || activeThreadRef.current !== threadId) return;
      setHasMoreNewer(Boolean(res.hasMore));
      setNewerCursor(res.nextCursor ?? null);
      if (res.messages.length) setMessages((p) => mergeFetched(res.messages, p));
      if (!threadId && !res.hasMore && appStateRef.current === "active") {
        setUnreadBelow(0);
        void mobileApi.markConversationRead(serverUrl, token, convId).catch(() => {});
      }
    } catch {
      /* non-fatal */
    } finally {
      if (activeConvRef.current === convId) {
        setLoadingNewer(false);
        scheduleTimer(() => {
          suppressAutoScrollRef.current = false;
        }, 250);
      }
    }
  }, [
    conversation.id,
    threadRootPost?.id,
    hasMoreNewer,
    loadingNewer,
    newerCursor,
    serverUrl,
    token,
    scheduleTimer,
  ]);

  const jumpToLatest = useCallback(async () => {
    const convId = conversation.id;
    const threadId = threadRootPost?.id;
    setUnreadBelow(0);
    setShowScrollBottom(false);
    if (!hasMoreNewer) {
      nearBottomRef.current = true;
      setMessages((p) => applyAnchoredWindow(p));
      listRef.current?.scrollToEnd({ animated: true });
      if (!threadId && appStateRef.current === "active")
        void mobileApi.markConversationRead(serverUrl, token, convId).catch(() => {});
      return;
    }
    try {
      const res = await mobileApi.listMessages(serverUrl, token, convId, {
        limit: 100,
        threadRootId: threadId,
      });
      if (activeConvRef.current !== convId || activeThreadRef.current !== threadId) return;
      setMessages(res.messages);
      setHasMoreOlder(Boolean(res.hasMore));
      setOlderCursor(res.nextCursor ?? null);
      setHasMoreNewer(false);
      setNewerCursor(null);
      nearBottomRef.current = true;
      scheduleScrollEnd(80);
      if (!threadId && appStateRef.current === "active")
        void mobileApi.markConversationRead(serverUrl, token, convId).catch(() => {});
    } catch {
      /* ignore */
    }
  }, [
    conversation.id,
    threadRootPost?.id,
    hasMoreNewer,
    serverUrl,
    token,
    applyAnchoredWindow,
    scheduleScrollEnd,
  ]);

  useEffect(() => {
    if (!socket) return;
    const convId = conversation.id;
    const threadId = threadRootPost?.id;
    const leaveRoom = joinMobileConversationRoom(socket, convId);
    const applyBulkDeleted = (ids: Set<string>, deletedAt: string) => {
      if (threadId && ids.has(threadId))
        setLiveRootPost((p) => (p ? applyDeletedPatch(p, deletedAt) : p));
      setMessages((p) => p.map((m) => (ids.has(m.id) ? applyDeletedPatch(m, deletedAt) : m)));
      setServerPinned((p) => p.filter((m) => !ids.has(m.id)));
      setSelectedIds((p) => p.filter((id) => !ids.has(id)));
      setReplyTo((p) => (p && ids.has(p.id) ? null : p));
      setEditingMessage((p) => (p && ids.has(p.id) ? null : p));
    };

    const unbindSocket = bindMobileSocketEvents(socket, {
      connect: () => {
        if (hasNewerRef.current) return;
        void mobileApi
          .listMessages(serverUrl, token, convId, { limit: 100, threadRootId: threadId })
          .then((res) => {
            if (activeConvRef.current === convId && activeThreadRef.current === threadId)
              setMessages((p) => applyAnchoredWindow(mergeFetched(res.messages, p)));
          })
          .catch(() => {});
      },
      "message:new": (msg) => {
        if (
          msg.conversationId !== convId ||
          (threadId ? msg.threadRootId !== threadId : msg.threadRootId != null)
        )
          return;
        if (hasNewerRef.current) {
          if (msg.senderId !== currentUserId) setUnreadBelow((c) => c + 1);
          return;
        }
        setMessages((p) => (p.some((m) => m.id === msg.id) ? p : applyAnchoredWindow([...p, msg])));
        if (nearBottomRef.current) scheduleScrollEnd(60);
        else if (msg.senderId !== currentUserId) setUnreadBelow((c) => c + 1);
        if (
          !threadId &&
          msg.senderId !== currentUserId &&
          nearBottomRef.current &&
          appStateRef.current === "active"
        ) {
          void mobileApi.markConversationRead(serverUrl, token, convId).catch(() => {});
        }
      },
      "message:updated": (u) => {
        if (u.conversationId !== convId) return;
        if (threadId && u.id === threadId) setLiveRootPost((p) => (p ? { ...p, ...u } : u));
        setMessages((p) =>
          p.map((m) =>
            m.id !== u.id
              ? m
              : {
                  ...u,
                  personalPinnedAt: m.personalPinnedAt ?? u.personalPinnedAt ?? null,
                  poll: u.poll && m.poll ? normPoll(u.poll, currentUserId, m.poll) : u.poll,
                  reactions: (u.reactions ?? m.reactions ?? []).map((r) => ({
                    ...r,
                    reactedByMe: Array.isArray(r.userIds)
                      ? r.userIds.includes(currentUserId)
                      : r.reactedByMe,
                  })),
                },
          ),
        );
        setServerPinned((p) =>
          p.map((m) => (m.id === u.id ? { ...m, ...u, personalPinnedAt: m.personalPinnedAt } : m)),
        );
      },
      "message:deleted": (ev) => {
        if (ev.conversationId === convId) applyBulkDeleted(new Set([ev.messageId]), ev.deletedAt);
      },
      "message:bulk_deleted": (ev) => {
        if (ev.conversationId === convId && (threadId || !ev.threadRootId))
          applyBulkDeleted(new Set(ev.messageIds), ev.deletedAt);
      },
      "thread:updated": (ev) => {
        if (ev.conversationId !== convId) return;
        const patch = {
          commentCount: ev.commentCount,
          lastCommentAt: ev.lastCommentAt,
          recentCommentAuthors: ev.recentCommentAuthors,
        };
        setMessages((p) => p.map((m) => (m.id === ev.rootMessageId ? { ...m, ...patch } : m)));
        setDiscussionPost((p) => (p && p.id === ev.rootMessageId ? { ...p, ...patch } : p));
        if (threadId && ev.rootMessageId === threadId)
          setLiveRootPost((p) => (p ? { ...p, ...patch } : p));
      },
      "message:reaction": (ev) => {
        if (ev.conversationId !== convId) return;
        const norm = (ev.reactions ?? []).map((r) => ({
          ...r,
          reactedByMe: Array.isArray(r.userIds) ? r.userIds.includes(currentUserId) : r.reactedByMe,
        }));
        setMessages((p) => p.map((m) => (m.id === ev.messageId ? { ...m, reactions: norm } : m)));
      },
      "message:pinned": (ev) => {
        if (ev.conversationId !== convId) return;
        const scope = ev.scope ?? "all";
        setMessages((p) =>
          p.map((m) =>
            m.id !== ev.messageId
              ? m
              : scope === "self"
                ? { ...m, personalPinnedAt: ev.pinnedAt }
                : { ...m, pinnedAt: ev.pinnedAt },
          ),
        );
        void refreshPinned(convId);
      },
      "poll:updated": (ev) => {
        if (ev.conversationId !== convId) return;
        setMessages((p) =>
          p.map((m) =>
            !m.poll || m.poll.id !== ev.poll.id
              ? m
              : { ...m, poll: normPoll(ev.poll, currentUserId, m.poll) },
          ),
        );
      },
      "conversation:read": (ev) => {
        if (ev.conversationId === convId && ev.userId !== currentUserId) {
          setPeerLastReadAt((p) =>
            !p || Date.parse(ev.lastReadAt) >= Date.parse(p) ? ev.lastReadAt : p,
          );
        }
      },
    });
    return () => {
      if (socket.connected) socket.emit("typing:stop", { conversationId: convId });
      leaveRoom();
      unbindSocket();
    };
  }, [
    socket,
    conversation.id,
    threadRootPost?.id,
    currentUserId,
    serverUrl,
    token,
    refreshPinned,
    applyAnchoredWindow,
    scheduleScrollEnd,
  ]);

  const pinnedMessages = useMemo(() => {
    const byId = new Map<string, ChatMessageDTO>();
    for (const m of serverPinned)
      if (!m.deletedAt && (m.pinnedAt || m.personalPinnedAt)) byId.set(m.id, m);
    for (const m of messages)
      if (m.deletedAt) byId.delete(m.id);
      else if (m.pinnedAt || m.personalPinnedAt) byId.set(m.id, m);
      else byId.delete(m.id);
    return Array.from(byId.values()).sort(
      (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
    );
  }, [messages, serverPinned]);

  useEffect(() => {
    if (!searchOpen || !searchQuery.trim()) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    const convId = conversation.id;
    const ctrl = new AbortController();
    setSearching(true);
    const t = setTimeout(() => {
      void mobileApi
        .listMessages(serverUrl, token, convId, {
          q: searchQuery.trim(),
          limit: 50,
          threadRootId: threadRootPost?.id,
          signal: ctrl.signal,
        })
        .then((r) => {
          if (!ctrl.signal.aborted && activeConvRef.current === convId)
            setSearchResults(r.messages);
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted && activeConvRef.current === convId) setSearching(false);
        });
    }, 280);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [searchOpen, searchQuery, conversation.id, threadRootPost?.id, serverUrl, token]);

  const emitTyping = useCallback(
    (next: string) => {
      if (!socket?.connected || !canPost || editingMessage) return;
      const convId = conversation.id;
      if (!next.trim()) {
        if (typingStopTimerRef.current) {
          clearTimeout(typingStopTimerRef.current);
          typingStopTimerRef.current = null;
        }
        typingEmitLastRef.current = 0;
        socket.emit("typing:stop", { conversationId: convId });
        return;
      }
      if (Date.now() - typingEmitLastRef.current >= 1400) {
        typingEmitLastRef.current = Date.now();
        socket.emit("typing:start", { conversationId: convId });
      }
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = setTimeout(() => {
        typingStopTimerRef.current = null;
        typingEmitLastRef.current = 0;
        if (socket.connected) socket.emit("typing:stop", { conversationId: convId });
      }, 2500);
    },
    [socket, canPost, editingMessage, conversation.id],
  );

  const stopTypingNow = useCallback(() => {
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    typingEmitLastRef.current = 0;
    if (socket?.connected) socket.emit("typing:stop", { conversationId: conversation.id });
  }, [socket, conversation.id]);

  const applyFmt = useCallback(
    (res: TextFormatResult | null) => {
      if (!res) return;
      setText(res.text);
      emitTyping(res.text);
      const nextSel = { start: res.selectionStart, end: res.selectionEnd };
      selRef.current = nextSel;
      setHasTextSelection(nextSel.end > nextSel.start);
      setForcedSelection(nextSel);
      if (forcedSelTimer.current) clearTimeout(forcedSelTimer.current);
      forcedSelTimer.current = setTimeout(() => {
        forcedSelTimer.current = null;
        setForcedSelection(undefined);
      }, 60);
    },
    [emitTyping],
  );

  const handleFormatAction = useCallback(
    (action: Exclude<TextFormatAction, "link" | "date">) => {
      const { start, end } = selRef.current;
      const curText = textRef.current;
      const inlineMap: Record<string, InlineFormatDelimiter> = {
        bold: "**",
        italic: "*",
        underline: "__",
        strikethrough: "~~",
        spoiler: "||",
        monospace: "`",
      };
      if (inlineMap[action])
        return applyFmt(toggleInlineFormat(curText, start, end, inlineMap[action]!));
      if (action === "quote") return applyFmt(toggleBlockquoteFormat(curText, start, end));
      if (action === "clear") return applyFmt(clearTextFormatting(curText, start, end));
      applyFmt(
        transformTextCase(
          curText,
          start,
          end,
          action === "uppercase" ? "upper" : action === "lowercase" ? "lower" : "capitalize",
        ),
      );
    },
    [applyFmt],
  );

  const resetComposerAfterSend = (clearReply = true) => {
    setText("");
    setChatDraft(draftKey, "");
    selRef.current = { start: 0, end: 0 };
    setHasTextSelection(false);
    if (clearReply) setReplyTo(null);
    flushChatDrafts();
  };

  const handleSend = async () => {
    const content = text.trim();
    if (!content || sending || !canPost) return;
    const convId = conversation.id;
    setSending(true);
    setError(null);
    stopTypingNow();
    try {
      if (editingMessage) {
        const res = plushkin.isPlushkinBotChat
          ? await mobileApi.editAndResendToPlushkin(
              serverUrl,
              token,
              convId,
              editingMessage.id,
              content,
              plushkin.aiMode,
            )
          : await mobileApi.editMessage(serverUrl, token, convId, editingMessage.id, content);
        if (activeConvRef.current !== convId) return;
        setMessages((p) =>
          p.map((m) => (m.id === editingMessage.id ? { ...m, ...res.message } : m)),
        );
        setEditingMessage(null);
        setText(getChatDraft(draftKey));
      } else {
        const res = await mobileApi.sendMessage(serverUrl, token, convId, {
          content,
          replyToId: replyTo?.id,
          ...(threadRootPost ? { threadRootId: threadRootPost.id } : {}),
          ...(plushkin.isPlushkinBotChat || /@плюшкин|@plushkin/i.test(content)
            ? { aiMode: plushkin.aiMode }
            : {}),
        });
        if (activeConvRef.current !== convId || activeThreadRef.current !== threadRootPost?.id)
          return;
        if (hasNewerRef.current) await jumpToLatest();
        else {
          setMessages((p) =>
            p.some((m) => m.id === res.message.id) ? p : applyAnchoredWindow([...p, res.message]),
          );
          scheduleScrollEnd(80);
        }
        resetComposerAfterSend();
      }
    } catch (e) {
      if (activeConvRef.current === convId)
        setError(
          e instanceof Error
            ? e.message
            : editingMessage
              ? "Не удалось отредактировать сообщение"
              : "Не удалось отправить сообщение",
        );
    } finally {
      if (activeConvRef.current === convId) setSending(false);
    }
  };

  const jumpLatestRef = useRef(jumpToLatest);
  jumpLatestRef.current = jumpToLatest;
  useEffect(
    () =>
      mobileChatUploadQueue.subscribeCommitted((targetConvId, msg) => {
        if (
          activeConvRef.current !== targetConvId ||
          (activeThreadRef.current
            ? msg.threadRootId !== activeThreadRef.current
            : msg.threadRootId != null)
        )
          return;
        if (hasNewerRef.current) return void jumpLatestRef.current();
        setMessages((p) => (p.some((m) => m.id === msg.id) ? p : applyAnchoredWindow([...p, msg])));
        scheduleScrollEnd(80);
      }),
    [applyAnchoredWindow, scheduleScrollEnd],
  );

  const enqueuePickedFiles = (files: MobilePickedFileInput[]) => {
    const replyPreview = replyTo
      ? {
          id: replyTo.id,
          senderName: replyTo.senderName,
          content: formatMobilePreview(replyTo.type, replyTo.content, replyTo.deletedAt),
          type: replyTo.type,
        }
      : null;
    const caption = text.trim() || undefined;
    setError(null);
    stopTypingNow();
    resetComposerAfterSend();
    mobileChatUploadQueue.enqueue({
      serverUrl,
      token,
      conversationId: conversation.id,
      threadRootId: threadRootPost?.id,
      files,
      caption,
      replyTo: replyPreview,
    });
    scheduleScrollEnd(80);
  };

  const handlePickImage = async () => {
    if (!canPost || recordingVoice) return;
    setAttachOpen(false);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return setError("Нет доступа к галерее");
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images", "videos"],
        allowsMultipleSelection: true,
        selectionLimit: 10,
        quality: 0.85,
      });
      if (picked.canceled || !picked.assets?.length || activeConvRef.current !== conversation.id)
        return;
      enqueuePickedFiles(
        picked.assets.map((a, idx) => ({
          uri: a.uri,
          name:
            a.fileName ||
            `${a.type === "video" ? "video" : "photo"}-${Date.now()}-${idx}.${a.type === "video" ? "mp4" : "jpg"}`,
          mimeType: a.mimeType || (a.type === "video" ? "video/mp4" : "image/jpeg"),
          size: typeof a.fileSize === "number" ? a.fileSize : undefined,
        })),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить вложение");
    }
  };

  const handlePickFile = async () => {
    if (!canPost || recordingVoice) return;
    setAttachOpen(false);
    try {
      const picked = await File.pickFileAsync({ multipleFiles: true });
      if (picked.canceled || !picked.result?.length || activeConvRef.current !== conversation.id)
        return;
      enqueuePickedFiles(
        picked.result.slice(0, 10).map((f) => ({
          uri: f.uri,
          name: f.name || `file-${Date.now()}`,
          mimeType: f.type || "application/octet-stream",
          size: typeof f.size === "number" ? f.size : undefined,
        })),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить файл");
    }
  };

  const handleStartVoice = useCallback(async () => {
    if (!canPost || sending || recordingVoice || editingMessage) return;
    setError(null);
    pauseActiveMobileVoicePlayer();
    stopTypingNow();
    try {
      if (!(await requestRecordingPermissionsAsync()).granted)
        return setError("Нет доступа к микрофону для записи голосового сообщения");
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        shouldRouteThroughEarpiece: false,
      });
      await recorder.prepareToRecordAsync();
      voiceSamplesRef.current = [];
      voiceStartMsRef.current = Date.now();
      recorder.record();
      voiceUnmountRef.current = true;
      setRecordingVoice(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось начать запись голоса");
      await cleanupRecording();
    }
  }, [canPost, sending, recordingVoice, editingMessage, stopTypingNow, recorder, cleanupRecording]);

  const handleSendVoice = useCallback(async () => {
    if (!recordingVoice) return;
    const convId = conversation.id;
    const replyId = replyTo?.id;
    const durMs = recorder.getStatus().durationMillis || 0;
    const durationSec = Math.max(
      1,
      Math.round(Math.max(durMs, Date.now() - voiceStartMsRef.current) / 1000),
    );
    const waveform = downsampleWaveform(voiceSamplesRef.current, 28);
    voiceUnmountRef.current = false;
    setRecordingVoice(false);
    voiceSamplesRef.current = [];
    let uri: string | null = null;
    setSending(true);
    setError(null);
    try {
      await recorder.stop();
      uri = recorder.uri ?? null;
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
        shouldRouteThroughEarpiece: false,
      }).catch(() => {});
      if (!uri) return setError("Не удалось сохранить голосовую запись");
      const res = await mobileApi.uploadVoiceAttachment(
        serverUrl,
        token,
        convId,
        { uri, name: `voice-${Date.now()}.m4a`, type: "audio/mp4" },
        {
          durationSec,
          waveform,
          replyToId: replyId,
          threadRootId: threadRootPost?.id,
        },
      );
      if (activeConvRef.current !== convId) return;
      if (hasNewerRef.current) await jumpToLatest();
      else {
        setMessages((p) =>
          p.some((m) => m.id === res.message.id) ? p : applyAnchoredWindow([...p, res.message]),
        );
        scheduleScrollEnd(80);
      }
      setReplyTo(null);
    } catch (e) {
      if (activeConvRef.current === convId)
        setError(e instanceof Error ? e.message : "Не удалось отправить голосовое сообщение");
    } finally {
      if (uri)
        try {
          const f = new File(uri);
          if (f.exists) f.delete();
        } catch {
          /* ignore */
        }
      if (activeConvRef.current === convId) setSending(false);
    }
  }, [
    recordingVoice,
    conversation.id,
    replyTo?.id,
    recorder,
    serverUrl,
    token,
    threadRootPost?.id,
    jumpToLatest,
    applyAnchoredWindow,
    scheduleScrollEnd,
  ]);

  const handleReact = useCallback(
    async (msg: ChatMessageDTO, emoji: string) => {
      setMenuMessage(null);
      setEmojiPickerMsg(null);
      if (msg.deletedAt) return;
      try {
        const res = await mobileApi.toggleReaction(
          serverUrl,
          token,
          conversation.id,
          msg.id,
          emoji,
        );
        const norm = res.reactions.map((r) => ({
          ...r,
          reactedByMe: Array.isArray(r.userIds) ? r.userIds.includes(currentUserId) : r.reactedByMe,
        }));
        setMessages((p) => p.map((m) => (m.id === msg.id ? { ...m, reactions: norm } : m)));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Не удалось поставить реакцию");
      }
    },
    [serverUrl, token, conversation.id, currentUserId],
  );

  const handleTogglePin = useCallback(
    async (msg: ChatMessageDTO, scope: PinScope) => {
      setMenuMessage(null);
      setEmojiPickerMsg(null);
      if (msg.deletedAt) return;
      const pinned = scope === "self" ? Boolean(msg.personalPinnedAt) : Boolean(msg.pinnedAt);
      try {
        const res = await mobileApi.togglePinMessage(
          serverUrl,
          token,
          conversation.id,
          msg.id,
          !pinned,
          scope,
        );
        setMessages((p) =>
          p.map((m) =>
            m.id === msg.id
              ? { ...m, pinnedAt: res.pinnedAt, personalPinnedAt: res.personalPinnedAt }
              : m,
          ),
        );
        void refreshPinned(conversation.id);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Не удалось обновить закрепление");
      }
    },
    [serverUrl, token, conversation.id, refreshPinned],
  );

  const executeClean = async (payload: {
    mode: "selected" | "by_user" | "last_n" | "all";
    messageIds?: string[];
    targetUserId?: string;
    count?: number;
  }) => {
    if (cleaningBusy) return;
    setCleaningBusy(true);
    setError(null);
    try {
      const res = await mobileApi.cleanConversationMessages(serverUrl, token, conversation.id, {
        ...payload,
        ...(threadRootPost ? { threadRootId: threadRootPost.id } : {}),
      });
      const del = new Set(res.messageIds);
      setMessages((p) => p.map((m) => (del.has(m.id) ? applyDeletedPatch(m, res.deletedAt) : m)));
      setServerPinned((p) => p.filter((m) => !del.has(m.id)));
      setSelectedIds([]);
      setMultiSelect(false);
      setCleanOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось очистить сообщения");
    } finally {
      setCleaningBusy(false);
    }
  };

  const confirmClean = (title: string, msg: string, payload: Parameters<typeof executeClean>[0]) =>
    Alert.alert(title, msg, [
      { text: "Отмена", style: "cancel" },
      { text: "Удалить", style: "destructive", onPress: () => void executeClean(payload) },
    ]);

  const openCleanModal = () => {
    setCleanOpen(true);
    if (conversation.type === "group" || conversation.type === "channel") {
      void mobileApi
        .listConversationMembers(serverUrl, token, conversation.id)
        .then((r) =>
          setCleanMembers(r.members.map((m) => ({ userId: m.userId, displayName: m.displayName }))),
        )
        .catch(() => {});
    }
  };

  const handleDeleteMsg = useCallback(
    (msg: ChatMessageDTO) =>
      Alert.alert("Удалить сообщение?", "Сообщение будет удалено без возможности восстановления.", [
        { text: "Отмена", style: "cancel" },
        {
          text: "Удалить",
          style: "destructive",
          onPress: () =>
            void mobileApi
              .deleteMessage(serverUrl, token, conversation.id, msg.id)
              .then((res) => {
                setMessages((p) =>
                  p.map((m) => (m.id === msg.id ? applyDeletedPatch(m, res.deletedAt) : m)),
                );
                setServerPinned((p) => p.filter((m) => m.id !== msg.id));
              })
              .catch((e) =>
                setError(e instanceof Error ? e.message : "Не удалось удалить сообщение"),
              ),
        },
      ]),
    [serverUrl, token, conversation.id],
  );

  const handleVotePoll = useCallback(
    async (poll: PollDTO, optionId: string, currentlyVoted: boolean) => {
      if (votingPollIdRef.current || poll.closedAt) return;
      setVotingPollId(poll.id);
      try {
        const nextIds = poll.allowMultiple
          ? currentlyVoted
            ? poll.options.filter((o) => o.votedByMe && o.id !== optionId).map((o) => o.id)
            : [...poll.options.filter((o) => o.votedByMe).map((o) => o.id), optionId]
          : currentlyVoted
            ? []
            : [optionId];
        const res = await mobileApi.votePoll(serverUrl, token, poll.id, nextIds, "replace");
        if (res.poll)
          setMessages((p) =>
            p.map((m) =>
              !m.poll || m.poll.id !== poll.id
                ? m
                : { ...m, poll: normPoll(res.poll!, currentUserId, m.poll) },
            ),
          );
      } catch (e) {
        setError(e instanceof Error ? e.message : "Не удалось проголосовать");
      } finally {
        setVotingPollId(null);
      }
    },
    [serverUrl, token, currentUserId],
  );

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  }, []);
  const handleOpenLightbox = useCallback(
    (url: string, fileName: string) => setLightbox({ url, fileName }),
    [],
  );
  const handleJumpCb = useCallback((id: string) => void jumpToMessage(id), [jumpToMessage]);
  const handleVotePollCb = useCallback(
    (poll: PollDTO, optId: string, v: boolean) => void handleVotePoll(poll, optId, v),
    [handleVotePoll],
  );
  const handleReactCb = useCallback(
    (m: ChatMessageDTO, em: string) => void handleReact(m, em),
    [handleReact],
  );
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const cleanAuthors = useMemo(() => {
    const map = new Map(cleanMembers.map((m) => [m.userId, m.displayName]));
    for (const m of messages)
      if (m.senderId && !m.deletedAt && !map.has(m.senderId)) map.set(m.senderId, m.senderName);
    return Array.from(map.entries()).map(([userId, displayName]) => ({ userId, displayName }));
  }, [cleanMembers, messages]);

  const attachItems: ActionSheetItem[] = [
    {
      key: "media",
      label: "Фото или видео из галереи",
      icon: "images-outline",
      tone: "primary",
      onPress: () => void handlePickImage(),
    },
    {
      key: "file",
      label: "Файл / документ",
      icon: "document-attach-outline",
      tone: "primary",
      onPress: () => void handlePickFile(),
    },
    ...(currentUserRole !== "guest" && !threadRootPost
      ? [
          {
            key: "poll",
            label: "Создать опрос",
            icon: "stats-chart-outline" as const,
            tone: "primary" as const,
            onPress: () => setPollOpen(true),
          },
        ]
      : []),
  ];

  const menuItems = useMemo<ActionSheetItem[]>(() => {
    if (!menuMessage) return [];
    const m = menuMessage;
    return [
      ...(canPost
        ? [
            {
              key: "reply",
              label: "Ответить",
              icon: "arrow-undo-outline" as const,
              onPress: () => {
                setEditingMessage(null);
                setReplyTo(m);
              },
            },
          ]
        : []),
      ...(m.content && m.type !== "sticker" && m.type !== "gif"
        ? [
            {
              key: "copy",
              label: "Копировать текст",
              icon: "copy-outline" as const,
              onPress: () => {
                if (typeof Clipboard?.setString === "function") Clipboard.setString(m.content);
              },
            },
          ]
        : []),
      ...(canPost && m.senderId === currentUserId && m.type === "text"
        ? [
            {
              key: "edit",
              label: "Редактировать",
              icon: "pencil-outline" as const,
              onPress: () => {
                setReplyTo(null);
                setEditingMessage(m);
                setText(m.content);
              },
            },
          ]
        : []),
      {
        key: "fwd",
        label: "Переслать",
        icon: "arrow-redo-outline",
        onPress: () => setForwardMsg(m),
      },
      ...(canPost && !threadRootPost
        ? [
            {
              key: "pinAll",
              label: m.pinnedAt ? "Открепить у всех" : "Закрепить для всех",
              icon: "pin-outline" as const,
              onPress: () => void handleTogglePin(m, "all"),
            },
          ]
        : []),
      ...(!threadRootPost
        ? [
            {
              key: "pinSelf",
              label: m.personalPinnedAt ? "Открепить у себя" : "Закрепить только для меня",
              icon: "bookmark-outline" as const,
              onPress: () => void handleTogglePin(m, "self"),
            },
          ]
        : []),
      ...(canManage
        ? [
            {
              key: "sel",
              label: "Выбрать сообщения",
              icon: "checkbox-outline" as const,
              onPress: () => {
                setMultiSelect(true);
                setSelectedIds((p) => (p.includes(m.id) ? p : [...p, m.id]));
              },
            },
          ]
        : []),
      ...(m.senderId === currentUserId || canManage
        ? [
            {
              key: "del",
              label: "Удалить",
              icon: "trash-outline" as const,
              tone: "danger" as const,
              onPress: () => handleDeleteMsg(m),
            },
          ]
        : []),
    ];
  }, [
    menuMessage,
    canPost,
    currentUserId,
    threadRootPost,
    canManage,
    handleTogglePin,
    handleDeleteMsg,
  ]);

  const forwardCandidates = useMemo(
    () =>
      conversations.some((c) => c.id === conversation.id)
        ? conversations
        : [conversation, ...conversations],
    [conversations, conversation],
  );
  const asModalSheet = !threadRootPost;
  const openChatInfo = useCallback(() => setChatInfoOpen(true), []);

  const listHeader = useMemo(
    () => (
      <View>
        {liveRootPost ? (
          <View style={s.threadCard}>
            <View style={s.rowGap}>
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={liveRootPost.senderName}
                avatarUrl={liveRootPost.senderAvatarUrl}
                size={26}
                fontSize={10}
              />
              <Text style={s.threadAuthor} numberOfLines={1}>
                {liveRootPost.senderName}
              </Text>
              <Text style={s.sub}>{formatShortTime(liveRootPost.createdAt)}</Text>
            </View>
            <Text style={s.threadBody} numberOfLines={6}>
              {liveRootPost.deletedAt
                ? "Пост удалён"
                : formatMobilePreview(liveRootPost.type, liveRootPost.content)}
            </Text>
          </View>
        ) : null}
        {hasMoreOlder ? (
          <Pressable onPress={() => void loadOlder()} disabled={loadingOlder} style={s.loadMoreBtn}>
            {loadingOlder ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={s.loadMoreText}>Загрузить более ранние сообщения</Text>
            )}
          </Pressable>
        ) : null}
      </View>
    ),
    [liveRootPost, hasMoreOlder, loadingOlder, loadOlder, serverUrl, s, colors.primary],
  );

  const handleSendQuickPrompt = useCallback(
    async (prompt: string, modeOverride?: PlushkinResponseMode) => {
      if (!canPost || sending) return;
      const content =
        plushkin.isPlushkinBotChat || /@плюшкин|@plushkin/i.test(prompt)
          ? prompt
          : `@Плюшкин ${prompt}`;
      const nextMode = modeOverride ?? plushkin.aiMode;
      if (modeOverride) plushkin.setAiMode(modeOverride);
      setSending(true);
      setError(null);
      try {
        const res = await mobileApi.sendMessage(serverUrl, token, conversation.id, {
          content,
          aiMode: nextMode,
        });
        setMessages((p) =>
          p.some((m) => m.id === res.message.id) ? p : applyAnchoredWindow([...p, res.message]),
        );
        scheduleScrollEnd(80);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Не удалось отправить запрос Плюшкину");
      } finally {
        setSending(false);
      }
    },
    [
      applyAnchoredWindow,
      canPost,
      conversation.id,
      plushkin,
      scheduleScrollEnd,
      sending,
      serverUrl,
      token,
    ],
  );

  const latestAiMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m && m.senderRole === "ai_agent" && !m.deletedAt) return m.id;
    }
    return null;
  }, [messages]);

  const listFooter = useMemo(
    () => (
      <View>
        {plushkin.aiProgress ? (
          <MobilePlushkinProgressCard
            progress={plushkin.aiProgress}
            onStop={() => void plushkin.handleStop()}
          />
        ) : null}
        {convJobs.map((job) => {
          const pct = computeMobileJobProgress(job);
          const isErr = job.status === "error";
          return (
            <View key={job.id} style={s.uploadJobCard}>
              <View style={s.rowBetween}>
                <Text style={s.uploadJobStatus}>
                  {isErr
                    ? job.error || "Ошибка загрузки"
                    : job.status === "committing"
                      ? "Публикация..."
                      : job.status === "queued"
                        ? "В очереди..."
                        : `Загрузка ${pct}%`}
                </Text>
                <View style={s.rowGap}>
                  {isErr ? (
                    <Pressable onPress={() => mobileChatUploadQueue.retryJob(job.id)}>
                      <Ionicons name="refresh" size={15} color={colors.outgoingText} />
                    </Pressable>
                  ) : null}
                  <Pressable onPress={() => mobileChatUploadQueue.cancelJob(job.id)}>
                    <Ionicons name="close" size={16} color={colors.outgoingTextMuted} />
                  </Pressable>
                </View>
              </View>
              {job.files.map((f) => (
                <View key={f.id} style={s.uploadFileRow}>
                  {f.isImage ? (
                    <Image
                      source={{ uri: f.previewUrl || f.file.uri }}
                      style={s.uploadThumb}
                      resizeMethod="resize"
                    />
                  ) : (
                    <Ionicons
                      name={f.isVideo ? "film-outline" : "document-outline"}
                      size={18}
                      color={isDark ? "#bae6fd" : colors.primary}
                    />
                  )}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={s.uploadFileName} numberOfLines={1}>
                      {f.fileName}
                    </Text>
                    <Text style={s.uploadFilePct}>
                      {f.status === "uploaded"
                        ? "Загружен"
                        : f.status === "uploading"
                          ? `${f.progress}%`
                          : f.status === "queued"
                            ? "В очереди"
                            : f.error || "Ошибка"}
                      {f.sizeBytes > 0 ? ` · ${formatFileSize(f.sizeBytes)}` : ""}
                    </Text>
                  </View>
                  <Pressable onPress={() => mobileChatUploadQueue.cancelFile(job.id, f.id)}>
                    <Ionicons name="close" size={14} color={colors.outgoingTextMuted} />
                  </Pressable>
                </View>
              ))}
              {job.caption ? <Text style={s.uploadCap}>{job.caption}</Text> : null}
            </View>
          );
        })}
        {hasMoreNewer ? (
          <Pressable onPress={() => void loadNewer()} disabled={loadingNewer} style={s.loadMoreBtn}>
            {loadingNewer ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={s.loadMoreText}>Загрузить более новые сообщения</Text>
            )}
          </Pressable>
        ) : null}
      </View>
    ),
    [
      plushkin.aiProgress,
      plushkin.handleStop,
      convJobs,
      hasMoreNewer,
      loadingNewer,
      loadNewer,
      s,
      colors.primary,
      colors.outgoingText,
      colors.outgoingTextMuted,
      isDark,
    ],
  );

  const isChannelWithComments =
    !threadRootPost && conversation.type === "channel" && Boolean(conversation.commentsEnabled);
  const renderMessageItem = useCallback(
    ({ item, index }: { item: ChatMessageDTO; index: number }) => {
      const prev = index > 0 ? messagesRef.current[index - 1]! : null;
      const curKey = getLocalDateKey(item.createdAt);
      const prevKey = prev ? getLocalDateKey(prev.createdAt) : "";
      const showDate = index === 0 || (curKey !== "" && curKey !== prevKey);
      const prevNorm = prev !== null && prev.type !== "system" && prev.type !== "call_log";
      const sameSender =
        prevNorm &&
        (item.senderId && prev.senderId
          ? item.senderId === prev.senderId
          : !item.senderId && !prev.senderId && prev.senderName === item.senderName);
      const diff = prev ? Date.parse(item.createdAt) - Date.parse(prev.createdAt) : -1;
      return (
        <MessageBubbleRow
          item={item}
          dateLabel={showDate ? formatMessageDateLabel(item.createdAt) : ""}
          showDateSeparator={showDate}
          isGroupedWithPrev={
            !showDate && sameSender && Number.isFinite(diff) && diff >= 0 && diff <= GROUP_WINDOW_MS
          }
          serverUrl={serverUrl}
          token={token}
          currentUserId={currentUserId}
          isChannelWithComments={
            isChannelWithComments ||
            (!threadRootPost && conversation.type === "channel" && (item.commentCount ?? 0) > 0)
          }
          multiSelectMode={multiSelect}
          selected={selectedIdSet.has(item.id)}
          isHighlighted={highlightedId === item.id}
          peerLastReadAt={peerLastReadAt}
          votingPollId={votingPollId}
          onToggleSelect={handleToggleSelect}
          onOpenMenu={setMenuMessage}
          onJumpToMessage={handleJumpCb}
          onOpenLightbox={handleOpenLightbox}
          onVotePoll={handleVotePollCb}
          onReact={handleReactCb}
          onOpenDiscussion={setDiscussionPost}
          isLatestAi={item.id === latestAiMessageId}
          onSendAiFollowUp={canPost ? (p) => void handleSendQuickPrompt(p) : undefined}
          onRegenerateAi={
            canPost ? (m, opts) => void plushkin.handleRegenerate(m, opts) : undefined
          }
          onAiFeedback={(m, fb) => void plushkin.handleFeedback(m, fb)}
          onSwitchAiVersion={(m, idx) => void plushkin.handleSwitchVersion(m, idx)}
        />
      );
    },
    [
      serverUrl,
      token,
      currentUserId,
      isChannelWithComments,
      threadRootPost,
      conversation.type,
      multiSelect,
      selectedIdSet,
      highlightedId,
      peerLastReadAt,
      votingPollId,
      handleToggleSelect,
      handleJumpCb,
      handleOpenLightbox,
      handleVotePollCb,
      handleReactCb,
      latestAiMessageId,
      canPost,
      handleSendQuickPrompt,
      plushkin,
    ],
  );

  const onCancelEdit = useCallback(() => {
    setEditingMessage(null);
    setText(getChatDraft(draftKey));
  }, [draftKey]);
  const onClearReply = useCallback(() => setReplyTo(null), []);
  const onCancelVoice = useCallback(() => void cleanupRecording(), [cleanupRecording]);
  const onSendVoiceCb = useCallback(() => void handleSendVoice(), [handleSendVoice]);
  const onOpenFormatModalCb = useCallback((sv: "menu" | "link" | "date") => {
    setFormattingSubView(sv);
    setFormattingOpen(true);
  }, []);
  const handlePickImageRef = useRef(handlePickImage);
  handlePickImageRef.current = handlePickImage;
  const onOpenAttachCb = useCallback(() => setAttachOpen(true), []);
  const onPickImageCb = useCallback(() => void handlePickImageRef.current(), []);
  const onChangeComposerText = useCallback(
    (n: string) => {
      setText(n);
      if (!n.length) {
        selRef.current = { start: 0, end: 0 };
        setHasTextSelection(false);
      }
      emitTyping(n);
    },
    [emitTyping],
  );
  const onSelectionChangeCb = useCallback((sel: { start: number; end: number }) => {
    selRef.current = sel;
    setHasTextSelection(sel.end > sel.start);
  }, []);
  const onClearForcedSelCb = useCallback(() => setForcedSelection(undefined), []);
  const onStartVoiceCb = useCallback(() => void handleStartVoice(), [handleStartVoice]);

  return (
    <KeyboardAvoidingView
      style={s.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={Platform.OS === "ios" ? insets.top : 0}
    >
      <View style={s.header}>
        <Pressable
          testID="chat-back-btn"
          hitSlop={8}
          style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.72 }]}
          onPress={onBack}
        >
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </Pressable>
        {threadRootPost ? (
          <View style={s.hdrProfile}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.title} numberOfLines={1}>
                Обсуждение
              </Text>
              <Text style={s.sub} numberOfLines={1}>
                {conversation.title} ·{" "}
                {formatCommentCountLabel(messages.filter((m) => !m.deletedAt).length)}
              </Text>
            </View>
          </View>
        ) : (
          <ChatHeaderProfile
            serverUrl={serverUrl}
            currentUserId={currentUserId}
            conversation={conversation}
            onOpenInfo={openChatInfo}
          />
        )}
        <View style={s.rowGap}>
          {plushkin.isPlushkinBotChat && !threadRootPost ? (
            <MobilePlushkinThreadsControl
              serverUrl={serverUrl}
              token={token}
              activeConversation={conversation}
              conversations={conversations}
              onSelectThread={(conv) =>
                setPlushkinOverride({ baseId: initialConversation.id, conv })
              }
            />
          ) : null}
          <Pressable hitSlop={8} style={s.iconBtn} onPress={() => setSearchOpen((p) => !p)}>
            <Ionicons
              name={searchOpen ? "close" : "search"}
              size={18}
              color={searchOpen ? colors.primary : colors.textMuted}
            />
          </Pressable>
          {canManage ? (
            <Pressable
              testID="chat-clean-btn"
              hitSlop={8}
              style={s.iconBtn}
              onPress={openCleanModal}
            >
              <Ionicons name="trash-outline" size={18} color={colors.textMuted} />
            </Pressable>
          ) : null}
          {canDirectCall ? (
            <>
              <Pressable
                testID="chat-audio-call-btn"
                hitSlop={8}
                style={s.callBtn}
                onPress={() => onStartDirectCall?.(conversation.id, false)}
              >
                <Ionicons name="call" size={18} color={colors.primary} />
              </Pressable>
              <Pressable
                testID="chat-video-call-btn"
                hitSlop={8}
                style={s.callBtn}
                onPress={() => onStartDirectCall?.(conversation.id, true)}
              >
                <Ionicons name="videocam" size={18} color={colors.primary} />
              </Pressable>
            </>
          ) : null}
          {!threadRootPost ? (
            <Pressable hitSlop={8} style={s.iconBtn} onPress={() => setChatInfoOpen(true)}>
              <Ionicons name="information-circle-outline" size={19} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {multiSelect ? (
        <View style={s.multiBar}>
          <Pressable
            hitSlop={8}
            onPress={() => {
              setMultiSelect(false);
              setSelectedIds([]);
            }}
          >
            <Ionicons name="close" size={20} color={colors.text} />
          </Pressable>
          <Text style={s.multiText}>Выбрано: {selectedIds.length}</Text>
          <Btn
            label="Удалить"
            icon="trash-outline"
            variant="danger"
            size="sm"
            disabled={!selectedIds.length || cleaningBusy}
            onPress={() =>
              confirmClean(
                "Удалить выбранные сообщения?",
                `Будет удалено сообщений: ${selectedIds.length}`,
                { mode: "selected", messageIds: selectedIds },
              )
            }
          />
          <Btn label="Чистка" variant="secondary" size="sm" onPress={openCleanModal} />
        </View>
      ) : null}

      {searchOpen ? (
        <View style={s.searchPanel}>
          <SearchBar
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Поиск по сообщениям в этом чате..."
            autoFocus
          />
          {searchQuery.trim() ? (
            <View style={s.searchBox}>
              {searching ? (
                <ActivityIndicator size="small" color={colors.primary} style={{ padding: 10 }} />
              ) : !searchResults.length ? (
                <Text style={s.searchEmpty}>Ничего не найдено</Text>
              ) : (
                <FlatList
                  {...PERF_FLATLIST_PROPS}
                  data={searchResults}
                  keyExtractor={(m) => m.id}
                  style={{ maxHeight: 180 }}
                  keyboardShouldPersistTaps="handled"
                  renderItem={({ item }) => (
                    <Pressable
                      style={s.searchRow}
                      onPress={() => {
                        setSearchOpen(false);
                        void jumpToMessage(item.id);
                      }}
                    >
                      <View style={s.rowBetween}>
                        <Text style={s.searchSender} numberOfLines={1}>
                          {item.senderName}
                        </Text>
                        <Text style={s.sub}>{formatShortTime(item.createdAt)}</Text>
                      </View>
                      <Text style={s.sub} numberOfLines={1}>
                        {formatMobilePreview(item.type, item.content, item.deletedAt)}
                      </Text>
                    </Pressable>
                  )}
                />
              )}
            </View>
          ) : null}
        </View>
      ) : null}

      {!threadRootPost && pinnedMessages.length > 0 ? (
        <Pressable style={s.pinBanner} onPress={() => setPinnedOpen(true)}>
          <Ionicons name="pin" size={14} color={colors.primary} />
          <Text style={s.pinText} numberOfLines={1}>
            Закреплено ({pinnedMessages.length}):{" "}
            {formatMobilePreview(
              pinnedMessages[pinnedMessages.length - 1]!.type,
              pinnedMessages[pinnedMessages.length - 1]!.content,
              pinnedMessages[pinnedMessages.length - 1]!.deletedAt,
            )}
          </Text>
        </Pressable>
      ) : null}

      <ErrorBanner message={error} onDismiss={() => setError(null)} style={{ margin: 8 }} />

      {loading ? (
        <View style={{ flex: 1, justifyContent: "center" }}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <FlatList
            {...PERF_FLATLIST_PROPS}
            ref={listRef}
            data={messages}
            keyExtractor={(m) => m.id}
            contentContainerStyle={s.listContent}
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={100}
            onScrollToIndexFailed={(info) =>
              scheduleTimer(() => {
                const len = messagesRef.current.length;
                if (len)
                  listRef.current?.scrollToIndex({
                    index: Math.max(0, Math.min(info.index, len - 1)),
                    animated: true,
                    viewPosition: 0.4,
                  });
              }, 160)
            }
            onScroll={(e) => {
              const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
              const nowNear =
                contentSize.height - contentOffset.y - layoutMeasurement.height <= 140;
              const became = !nearBottomRef.current && nowNear;
              if (nearBottomRef.current !== nowNear) {
                nearBottomRef.current = nowNear;
                setShowScrollBottom(!nowNear);
              }
              if (became && !hasNewerRef.current) {
                if (messagesRef.current.length > MAX_ANCHORED_MESSAGES)
                  setMessages((p) => applyAnchoredWindow(p));
                if (!threadRootPost && unreadBelow > 0 && appStateRef.current === "active") {
                  setUnreadBelow(0);
                  void mobileApi
                    .markConversationRead(serverUrl, token, conversation.id)
                    .catch(() => {});
                }
              }
            }}
            onContentSizeChange={() => {
              if (suppressAutoScrollRef.current) return;
              if (
                (!initScrollRef.current && messages.length) ||
                (nearBottomRef.current && !hasNewerRef.current)
              ) {
                initScrollRef.current = true;
                listRef.current?.scrollToEnd({ animated: false });
              }
            }}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={
              plushkin.isPlushkinBotChat ? (
                <MobilePlushkinWelcome
                  onSelectStarter={(p, mode) => void handleSendQuickPrompt(p, mode)}
                />
              ) : null
            }
            ListFooterComponent={listFooter}
            renderItem={renderMessageItem}
          />
          {showScrollBottom || hasMoreNewer || unreadBelow > 0 ? (
            <Pressable
              testID="chat-scroll-bottom-btn"
              hitSlop={8}
              onPress={() => void jumpToLatest()}
              style={s.jumpBtn}
              accessibilityLabel="Прокрутить вниз"
            >
              <Ionicons name="arrow-down" size={18} color={colors.text} />
              {unreadBelow > 0 ? (
                <View style={s.jumpBadge}>
                  <Text style={s.jumpBadgeText}>{unreadBelow}</Text>
                </View>
              ) : null}
            </Pressable>
          ) : null}
        </View>
      )}

      {canPost &&
      !threadRootPost &&
      plushkin.isPlushkinBotChat &&
      /^\/[\p{L}\p{N}_-]*$/u.test(text.trim()) ? (
        <MobilePlushkinSlashMenu
          query={text.trim()}
          includeMeeting={conversation.type === "meeting"}
          onSelect={(cmd) => {
            if (cmd.mode) plushkin.setAiMode(cmd.mode);
            setText(`${cmd.command} `);
            inputRef.current?.focus();
          }}
        />
      ) : null}

      {canPost &&
      !threadRootPost &&
      (plushkin.isPlushkinBotChat || /@плюшкин|@plushkin/i.test(text)) ? (
        <MobilePlushkinModeBar
          mode={plushkin.aiMode}
          onChangeMode={plushkin.setAiMode}
          isDirectBotChat={plushkin.isPlushkinBotChat}
          serverUrl={serverUrl}
          token={token}
          onResetContext={() => void plushkin.handleResetContext()}
          onOpenSlash={() => {
            setText("/");
            inputRef.current?.focus();
          }}
        />
      ) : null}

      <ChatComposer
        allUploadJobs={allUploadJobs}
        canPost={canPost}
        isChatMuted={isChatMuted}
        chatMuteBanner={chatMuteBanner}
        isThreadCommentsBlocked={isThreadBlocked}
        myRole={conversation.myRole}
        editingMessage={editingMessage}
        replyTo={replyTo}
        isThread={Boolean(threadRootPost)}
        recordingVoice={recordingVoice}
        recorder={recorder}
        voiceStartMsRef={voiceStartMsRef}
        voiceSamplesRef={voiceSamplesRef}
        sending={sending}
        text={text}
        hasTextSelection={hasTextSelection}
        forcedSelection={forcedSelection}
        inputRef={inputRef}
        onCancelEdit={onCancelEdit}
        onClearReply={onClearReply}
        onCancelVoice={onCancelVoice}
        onSendVoice={onSendVoiceCb}
        onApplyFormat={handleFormatAction}
        onOpenFormatModal={onOpenFormatModalCb}
        onOpenAttach={onOpenAttachCb}
        onPickImage={onPickImageCb}
        onChangeText={onChangeComposerText}
        onSelectionChange={onSelectionChangeCb}
        onClearForcedSelection={onClearForcedSelCb}
        onSend={() => void handleSend()}
        onStartVoice={onStartVoiceCb}
      />

      {attachOpen && (
        <ActionSheet
          visible
          asModal={asModalSheet}
          title="Прикрепить"
          items={attachItems}
          onClose={() => setAttachOpen(false)}
        />
      )}
      {Boolean(menuMessage) && (
        <ActionSheet
          visible
          asModal={asModalSheet}
          onClose={() => setMenuMessage(null)}
          items={menuItems}
          header={
            menuMessage ? (
              <View style={s.quickReactRow}>
                {QUICK_CHAT_REACTIONS.map((em) => (
                  <Pressable
                    key={em}
                    hitSlop={6}
                    onPress={() => void handleReact(menuMessage, em)}
                    style={s.quickReactBtn}
                  >
                    <Text style={{ fontSize: 22 }}>{em}</Text>
                  </Pressable>
                ))}
                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    const t = menuMessage;
                    setMenuMessage(null);
                    setEmojiPickerMsg(t);
                  }}
                  style={s.quickReactBtn}
                >
                  <Ionicons name="add-circle-outline" size={24} color={colors.textMuted} />
                </Pressable>
              </View>
            ) : undefined
          }
        />
      )}

      {Boolean(emojiPickerMsg) && (
        <FullEmojiPickerModal
          visible
          onSelect={(em) =>
            emojiPickerMsg ? void handleReact(emojiPickerMsg, em) : setEmojiPickerMsg(null)
          }
          onClose={() => setEmojiPickerMsg(null)}
        />
      )}

      {pinnedOpen && (
        <ModalSheet
          visible
          onClose={() => setPinnedOpen(false)}
          title="Закреплённые сообщения"
          maxHeight="72%"
        >
          <FlatList
            {...PERF_FLATLIST_PROPS}
            data={pinnedMessages}
            keyExtractor={(m) => m.id}
            style={{ maxHeight: 380 }}
            renderItem={({ item }) => (
              <Pressable
                style={s.pinnedItem}
                onPress={() => {
                  setPinnedOpen(false);
                  void jumpToMessage(item.id);
                }}
              >
                <View style={s.rowBetween}>
                  <Text style={s.pinnedAuthor}>{item.senderName}</Text>
                  <View style={s.rowGap}>
                    {item.pinnedAt ? (
                      <View style={s.pinScope}>
                        <Text style={s.pinScopeText}>Для всех</Text>
                      </View>
                    ) : null}
                    {item.personalPinnedAt ? (
                      <View style={[s.pinScope, { backgroundColor: colors.violetSurface }]}>
                        <Text style={s.pinScopeText}>Только мне</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
                <Text style={s.sub} numberOfLines={2}>
                  {formatMobilePreview(item.type, item.content, item.deletedAt)}
                </Text>
              </Pressable>
            )}
          />
        </ModalSheet>
      )}

      {pollOpen && (
        <MobilePollCreatorModal
          visible
          submitting={creatingPoll}
          onClose={() => setPollOpen(false)}
          onSubmit={async (payload) => {
            setCreatingPoll(true);
            try {
              const res = await mobileApi.createPoll(serverUrl, token, conversation.id, payload);
              setMessages((p) =>
                p.some((m) => m.id === res.message.id)
                  ? p
                  : applyAnchoredWindow([...p, res.message]),
              );
              setPollOpen(false);
            } finally {
              setCreatingPoll(false);
            }
          }}
        />
      )}

      {Boolean(forwardMsg) && (
        <MobileForwardModal
          visible
          conversations={forwardCandidates}
          currentUserRole={currentUserRole}
          busy={forwarding}
          onClose={() => setForwardMsg(null)}
          onForward={async (targetIds) => {
            if (!forwardMsg) return;
            setForwarding(true);
            try {
              await mobileApi.forwardMessages(serverUrl, token, conversation.id, {
                messageIds: [forwardMsg.id],
                targetConversationIds: targetIds,
              });
              setForwardMsg(null);
            } finally {
              setForwarding(false);
            }
          }}
        />
      )}

      {Boolean(lightbox) && (
        <MobileImageLightbox
          visible
          imageUrl={lightbox?.url ?? null}
          fileName={lightbox?.fileName ?? null}
          onClose={() => setLightbox(null)}
        />
      )}

      {!threadRootPost && chatInfoOpen ? (
        <MobileChatInfoModal
          visible
          serverUrl={serverUrl}
          token={token}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          conversation={conversation}
          onClose={() => setChatInfoOpen(false)}
          onConversationUpdated={onConversationUpdated}
          onLeftConversation={onLeftConversation}
          onOpenImageLightbox={(url, fileName) => setLightbox({ url, fileName })}
          onJumpToMessage={(id) => void jumpToMessage(id)}
        />
      ) : null}

      {formattingOpen && (
        <MobileFormattingModal
          visible
          initialSubView={formattingSubView}
          selectedText={text.slice(selRef.current.start, selRef.current.end)}
          onClose={() => setFormattingOpen(false)}
          onApplyAction={handleFormatAction}
          onInsertLink={(url, lbl) =>
            applyFmt(applyLinkFormat(text, selRef.current.start, selRef.current.end, url, lbl))
          }
          onInsertDate={(iso, lbl) =>
            applyFmt(applyDateFormat(text, selRef.current.start, selRef.current.end, iso, lbl))
          }
        />
      )}

      {cleanOpen && (
        <ModalSheet
          visible
          onClose={() => setCleanOpen(false)}
          title="Чистка сообщений"
          scrollable
          maxHeight="78%"
        >
          {selectedIds.length > 0 ? (
            <Btn
              label={`Удалить выбранные (${selectedIds.length})`}
              icon="checkbox-outline"
              variant="danger"
              disabled={cleaningBusy}
              onPress={() =>
                confirmClean(
                  "Удалить выбранные сообщения?",
                  `Будет удалено сообщений: ${selectedIds.length}`,
                  { mode: "selected", messageIds: selectedIds },
                )
              }
            />
          ) : null}
          <Btn
            label="Удалить последние 10"
            icon="time-outline"
            variant="secondary"
            disabled={cleaningBusy}
            onPress={() =>
              confirmClean(
                "Удалить последние 10 сообщений?",
                "Последние 10 сообщений будут удалены для всех.",
                { mode: "last_n", count: 10 },
              )
            }
          />
          <Btn
            label="Удалить последние 25"
            icon="time-outline"
            variant="secondary"
            disabled={cleaningBusy}
            onPress={() =>
              confirmClean(
                "Удалить последние 25 сообщений?",
                "Последние 25 сообщений будут удалены для всех.",
                { mode: "last_n", count: 25 },
              )
            }
          />
          <View style={s.rowGap}>
            <TextInput
              style={s.cleanNInput}
              value={cleanLastN}
              onChangeText={setCleanLastN}
              keyboardType="number-pad"
              placeholder="N"
              placeholderTextColor={colors.textDim}
            />
            <Btn
              label="Удалить N последних"
              variant="secondary"
              disabled={cleaningBusy}
              style={{ flex: 1 }}
              onPress={() => {
                const c = Math.max(1, Math.min(200, Number(cleanLastN) || 0));
                if (c)
                  confirmClean(
                    `Удалить последние ${c} сообщений?`,
                    `Будет удалено последних сообщений: ${c}`,
                    { mode: "last_n", count: c },
                  );
              }}
            />
          </View>
          {cleanAuthors.length > 0 ? (
            <View style={{ gap: 6 }}>
              <Text style={s.sub}>Удалить сообщения участника</Text>
              {cleanAuthors.map((a) => (
                <Btn
                  key={a.userId}
                  label={a.displayName}
                  icon="person-remove-outline"
                  variant="secondary"
                  disabled={cleaningBusy}
                  onPress={() =>
                    confirmClean(
                      `Удалить сообщения ${a.displayName}?`,
                      "Все сообщения этого участника в текущем чате будут удалены.",
                      { mode: "by_user", targetUserId: a.userId },
                    )
                  }
                />
              ))}
            </View>
          ) : null}
          <Btn
            label={threadRootPost ? "Очистить все комментарии" : "Очистить все сообщения"}
            icon="trash-outline"
            variant="danger"
            disabled={cleaningBusy}
            onPress={() =>
              confirmClean(
                "Очистить все сообщения?",
                threadRootPost
                  ? "Все комментарии под этим постом будут удалены без возможности восстановления."
                  : "Вся переписка в этом чате будет удалена без возможности восстановления.",
                { mode: "all" },
              )
            }
          />
        </ModalSheet>
      )}

      {!threadRootPost && discussionPost ? (
        <MobilePostDiscussionModal
          visible
          post={discussionPost}
          serverUrl={serverUrl}
          token={token}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          conversation={conversation}
          conversations={conversations}
          socket={socket}
          onConversationUpdated={onConversationUpdated}
          onLeftConversation={onLeftConversation}
          onClose={() => setDiscussionPost(null)}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((colors, isDark) => ({
  container: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  callBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  hdrProfile: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 9 },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#fff", fontSize: 13.5, fontWeight: "700" },
  dot: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.surface,
  },
  title: { color: colors.text, fontSize: 15, fontWeight: "700" },
  sub: { color: colors.textMuted, fontSize: 12 },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 6 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  multiBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  multiText: { flex: 1, color: colors.text, fontSize: 13.5, fontWeight: "700" },
  searchPanel: {
    padding: 10,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
    gap: 8,
  },
  searchBox: {
    backgroundColor: colors.inputBg,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    overflow: "hidden",
  },
  searchEmpty: { color: colors.textDim, fontSize: 12.5, padding: 12, textAlign: "center" },
  searchRow: {
    padding: 10,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
    gap: 2,
  },
  searchSender: { color: colors.text, fontSize: 13, fontWeight: "700", flex: 1 },
  pinBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.primarySurface,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
  },
  pinText: { flex: 1, color: colors.primaryText, fontSize: 12.5, fontWeight: "600" },
  listContent: { paddingVertical: 10, paddingBottom: 18 },
  threadCard: {
    margin: 10,
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    gap: 6,
  },
  threadAuthor: { color: colors.text, fontSize: 13, fontWeight: "700", flex: 1 },
  threadBody: { color: colors.text, fontSize: 13.5, lineHeight: 19 },
  loadMoreBtn: {
    alignSelf: "center",
    marginVertical: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  loadMoreText: { color: colors.primaryText, fontSize: 12, fontWeight: "600" },
  uploadJobCard: {
    alignSelf: "flex-end",
    width: "80%",
    marginHorizontal: 10,
    marginVertical: 5,
    backgroundColor: colors.outgoingBubble,
    borderRadius: 14,
    padding: 10,
    gap: 7,
  },
  uploadJobStatus: {
    color: isDark ? "#e0f2fe" : colors.primaryText,
    fontSize: 12,
    fontWeight: "700",
    flex: 1,
  },
  uploadFileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: isDark ? "rgba(0,0,0,0.2)" : "rgba(15,23,42,0.06)",
    borderRadius: 9,
    padding: 6,
  },
  uploadThumb: { width: 34, height: 34, borderRadius: 6 },
  uploadFileName: { color: colors.outgoingText, fontSize: 12.5, fontWeight: "600" },
  uploadFilePct: { color: colors.outgoingTextMuted, fontSize: 11 },
  uploadCap: { color: colors.outgoingText, fontSize: 13 },
  jumpBtn: {
    position: "absolute",
    right: 14,
    bottom: 14,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.surfaceBorderStrong,
    alignItems: "center",
    justifyContent: "center",
    elevation: 6,
  },
  jumpBadge: {
    position: "absolute",
    top: -6,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  jumpBadgeText: { color: "#fff", fontSize: 10, fontWeight: "700" },
  quickReactRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
  },
  quickReactBtn: { padding: 4 },
  pinnedItem: {
    paddingVertical: 10,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
    gap: 3,
  },
  pinnedAuthor: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  pinScope: {
    backgroundColor: colors.primarySurface,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  pinScopeText: { color: colors.primaryText, fontSize: 10.5, fontWeight: "600" },
  cleanNInput: {
    width: 70,
    backgroundColor: colors.inputBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    color: colors.text,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 14,
    textAlign: "center",
  },
}));
