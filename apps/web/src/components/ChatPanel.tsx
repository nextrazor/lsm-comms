import {
  type AiMessageFeedback,
  type AttachmentDTO,
  buildMessageScopeKey,
  type ChatMessageDTO,
  type CleanMessagesInput,
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  canPinForAllInConversation,
  canUserBulkDeleteMessages,
  getTopicPermissions,
  isPlushkinDm,
  isTopicWritableForUser,
  type MediaLibraryItemDTO,
  type MessageFormatDTO,
  type PinScope,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  type PublicUser,
  type ReplyPreviewDTO,
  resolveJumpTopicId,
  type ScheduledMessageDTO,
  type ServerToClientEvents,
  type UserPresenceDTO,
  type UserRole,
} from "@lsm/shared/client";
import {
  CalendarClock,
  Clock,
  Download,
  Eraser,
  List,
  Loader2,
  MessageCircle,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import {
  type DragEvent,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import { type ChatPanelTelegramProps, useChatTelegramState } from "../hooks/useChatTelegramState";
import { useSwipeBackGesture } from "../hooks/useSwipeBackGesture";
import { loadChatDraft } from "../lib/chatDrafts";
import { addBoundedSetEntry } from "../lib/uiHelpers";
import { toTombstoneMessage, useConversationMessages } from "../lib/useConversationMessages";
import { getOpenModalCount } from "../lib/useModalA11y";
import {
  upsertConversationTyping,
  useConversationAiProgress,
  useUserPresence,
} from "../lib/workspaceLiveStore";
import { ChatHeaderBar } from "./chat/ChatHeaderBar";
import { ChatPinnedModals } from "./chat/ChatPinnedModals";
import { ChatRichOverlays, type RichEditorSeed } from "./chat/ChatRichOverlays";
import {
  formatMessagePreview,
  formatPresenceSubtitle,
  formatScheduledDateTime,
  mergeMessagesChronological,
  sortPinnedMessages,
  withAuthToken,
} from "./chat/chatUtils";
import { GroupTopicsPane } from "./chat/GroupTopicsPane";
import { GroupVideoChatBanner } from "./chat/GroupVideoChatBanner";
import { MessageComposer, type MessageComposerHandle } from "./chat/MessageComposer";
import { MessageContextMenu, type MessageContextMenuTarget } from "./chat/MessageContextMenu";
import { MessageFeedList } from "./chat/MessageFeedList";
import { PlushkinWelcomeHero } from "./chat/PlushkinAiBlocks";
import { ScrollToBottomButton } from "./chat/ScrollToBottomButton";
import { SelectionActionBar } from "./chat/SelectionActionBar";
import * as scrollAnchor from "./chat/scrollAnchor";
import { ConversationUploadQueueBar, useHasConversationUploads } from "./chat/UploadingMessageRow";
import { useChatBottomScroll } from "./chat/useChatBottomScroll";
import { EmptyState } from "./EmptyState";
import { ChatMessagesSkeleton } from "./Skeletons";
import { Button, Modal } from "./ui/Primitives";

const ScheduleMessageModal = lazy(() =>
  import("./ScheduleMessageModal").then((m) => ({ default: m.ScheduleMessageModal })),
);
const CreatePollModal = lazy(() =>
  import("./chat/CreatePollModal").then((m) => ({ default: m.CreatePollModal })),
);
const ForwardModal = lazy(() =>
  import("./chat/ForwardModal").then((m) => ({ default: m.ForwardModal })),
);
const PostDiscussionDrawer = lazy(() =>
  import("./chat/PostDiscussionDrawer").then((m) => ({ default: m.PostDiscussionDrawer })),
);
const SharedMediaDrawer = lazy(() =>
  import("./chat/SharedMediaDrawer").then((m) => ({ default: m.SharedMediaDrawer })),
);

const PINNED_SEGMENT_SLOTS = [0, 1, 2, 3, 4, 5] as const;

interface ChatPanelProps {
  conversationId: string;
  token: string;
  title?: string;
  subtitle?: string;
  conversationType?: "dm" | "group" | "channel" | "meeting";
  isBroadcast?: boolean;
  commentsEnabled?: boolean;
  hideHeader?: boolean;
  inCall?: boolean;
  onClosePanel?: () => void;
  isEmployee?: boolean;
  currentUserId?: string;
  currentUserName?: string;
  currentUserRole?: UserRole;
  canPost?: boolean;
  canComment?: boolean;
  canModerate?: boolean;
  readOnlyReason?: string;
  commentReadOnlyReason?: string;
  members?: ConversationMemberDTO[];
  conversations?: ConversationSummaryDTO[];
  peerPresence?: UserPresenceDTO | null;
  peerLastReadAt?: string | null;
  peerUser?: PublicUser | null;
  usersById?: Record<string, PublicUser>;
  onOpenUserProfile?: (userId: string) => void;
  conversationAvatarUrl?: string | null;
  onOpenConversationInfo?: () => void;
  initialJumpMessageId?: string | null;
  onJumpHandled?: () => void;
  headerActions?: ReactNode;
  headerEndActions?: ReactNode;
  externalPanelCommand?: { kind: "media" | "clean"; seq: number } | null;
  onMobileBack?: () => void;
  /** Forum topics, bots and live video chat of a group/channel (absent for meeting chats). */
  telegram?: ChatPanelTelegramProps;
  onRecordingEvent?: (payload: {
    meetingId: string;
    recordingId: string | null;
    mode?: "audio_video" | "audio_only" | null;
    layout?: "smart" | "speaker" | null;
    status: string;
  }) => void;
  onAgentStatusEvent?: (payload: {
    meetingId: string;
    sessionId: string;
    agentId: string;
    displayName: string;
    mode: "passive_notetaker" | "active_voice";
    status: string;
    detail?: string | null;
  }) => void;
}

export function ChatPanel({
  conversationId,
  token,
  title = "Чат встречи",
  subtitle = "Сообщения и файлы участников",
  conversationType,
  isBroadcast = false,
  commentsEnabled = false,
  hideHeader = false,
  inCall = false,
  onClosePanel,
  isEmployee = true,
  currentUserId,
  currentUserName,
  currentUserRole,
  canPost = true,
  canComment: canCommentProp,
  canModerate: canModerateProp,
  readOnlyReason,
  commentReadOnlyReason,
  members,
  conversations,
  peerPresence,
  peerLastReadAt: propPeerLastReadAt,
  peerUser,
  usersById,
  onOpenUserProfile,
  conversationAvatarUrl,
  onOpenConversationInfo,
  initialJumpMessageId,
  onJumpHandled,
  headerActions,
  headerEndActions,
  externalPanelCommand,
  onMobileBack,
  telegram,
  onRecordingEvent,
  onAgentStatusEvent,
}: ChatPanelProps) {
  const [pinnedState, setPinnedState] = useState<ChatMessageDTO[]>([]);
  const [hasMoreNewer, setHasMoreNewer] = useState(false);
  const [newerCursor, setNewerCursor] = useState<string | null>(null);
  const [loadingNewer, setLoadingNewer] = useState(false);
  const [unreadBelow, setUnreadBelow] = useState(0);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [replyTo, setReplyTo] = useState<ReplyPreviewDTO | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessageDTO | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChatMessageDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [forwardTargets, setForwardTargets] = useState<ChatMessageDTO[]>([]);
  const [openPickerId, setOpenPickerId] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<MessageContextMenuTarget | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [lightboxAtt, setLightboxAtt] = useState<AttachmentDTO | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [captionSeed, setCaptionSeed] = useState("");
  const [richEditorSeed, setRichEditorSeed] = useState<RichEditorSeed | null>(null);
  const [pinDialogMsg, setPinDialogMsg] = useState<ChatMessageDTO | null>(null);
  const [pinnedListOpen, setPinnedListOpen] = useState(false);
  const [activePinnedIdx, setActivePinnedIdx] = useState(0);
  const [scheduledMsgs, setScheduledMsgs] = useState<ScheduledMessageDTO[]>([]);
  const [schedulePreview, setSchedulePreview] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [mediaDrawerOpen, setMediaDrawerOpen] = useState(false);
  const [discussionPost, setDiscussionPost] = useState<ChatMessageDTO | null>(null);
  const [cleanOpen, setCleanOpen] = useState(false);
  useEffect(() => {
    if (!externalPanelCommand) return;
    if (externalPanelCommand.kind === "media") setMediaDrawerOpen((v) => !v);
    else {
      setCleanAllConfirm(false);
      setCleanOpen(true);
    }
  }, [externalPanelCommand]);
  const [cleanCountInput, setCleanCountInput] = useState("25");
  const [cleanUserId, setCleanUserId] = useState("");
  const [cleanAllConfirm, setCleanAllConfirm] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [livePeerReadAt, setLivePeerReadAt] = useState<string | null>(propPeerLastReadAt ?? null);
  const hasConversationUploads = useHasConversationUploads(conversationId);
  const livePeerPresence = useUserPresence(peerUser?.id);
  const effectivePeerPresence = livePeerPresence ?? peerPresence;
  const isPlushkinBotChat = isPlushkinDm({ type: conversationType, peerUser });
  const [aiMode, setAiMode] = useState<PlushkinResponseMode>("fast");
  const [resettingContext, setResettingContext] = useState(false);
  const aiProgress = useConversationAiProgress(conversationId);

  const tg = useChatTelegramState({
    token,
    conversationId,
    conversationType,
    telegram,
    currentUserId,
    isGuest: !isEmployee,
    peerUser,
    inCall,
    onMobileBack,
  });
  const topicScopeRef = useRef(tg.topicScope);
  topicScopeRef.current = tg.topicScope;
  const listRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  // Selection mode owns horizontal gestures: an edge swipe must not leave the chat mid-selection.
  useSwipeBackGesture(sectionRef, inCall || selectionMode ? undefined : tg.onBack);
  const listContentRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<MessageComposerHandle>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const animatedIdsRef = useRef<Set<string>>(new Set());
  const dragDepthRef = useRef(0);
  const highlightTimerRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const unreadBelowRef = useRef(unreadBelow);
  unreadBelowRef.current = unreadBelow;
  const lastFetchedQueryRef = useRef("");
  const activeQueryRef = useRef("");
  const initialScrollDoneRef = useRef(false);
  const pendingScrollRef = useRef<{
    anchor: scrollAnchor.VisibleMessageAnchor;
    prevFirstId: string | null;
  } | null>(null);
  const pendingJumpIdRef = useRef<string | null>(null);
  const jumpLockUntilRef = useRef(0);
  const hasMoreNewerRef = useRef(hasMoreNewer);
  hasMoreNewerRef.current = hasMoreNewer;
  const loadingNewerRef = useRef(loadingNewer);
  loadingNewerRef.current = loadingNewer;
  const newerCursorRef = useRef(newerCursor);
  newerCursorRef.current = newerCursor;
  const replyToRef = useRef(replyTo);
  replyToRef.current = replyTo;
  const isEmployeeRef = useRef(isEmployee);
  isEmployeeRef.current = isEmployee;
  const myIdRef = useRef(currentUserId);
  myIdRef.current = currentUserId;

  const {
    showScrollDown,
    setShowScrollDown,
    scrollToTailNonce,
    bumpScrollToTail,
    isNearBottomRef,
    userScrolledUpRef,
    resetScrollState,
    scrollToBottom,
    jumpToBottom,
    syncScrollMetrics,
  } = useChatBottomScroll({
    listRef,
    listContentRef,
    hasMoreNewerRef,
    canStickExtra: () =>
      !activeQueryRef.current && !pendingJumpIdRef.current && !pendingScrollRef.current,
    onNearBottom: () => {
      if (unreadBelowRef.current > 0) setUnreadBelow(0);
    },
  });
  const recEventRef = useRef(onRecordingEvent);
  recEventRef.current = onRecordingEvent;
  const agentEventRef = useRef(onAgentStatusEvent);
  agentEventRef.current = onAgentStatusEvent;

  const loadPinned = useCallback(() => {
    api
      .listMessages(token, conversationId, {
        pinnedOnly: true,
        limit: 200,
        ...tg.topicScope,
      })
      .then((res) => setPinnedState(sortPinnedMessages(res.messages)))
      .catch(() => {});
  }, [token, conversationId, tg.topicScope]);
  const loadScheduled = useCallback(() => {
    if (!isEmployeeRef.current) return;
    if (tg.topicsEnabled && !tg.feedTopic?.id) {
      setScheduledMsgs([]);
      return;
    }
    api
      .listScheduledMessages(token, conversationId, tg.feedTopic?.id)
      .then((res) => setScheduledMsgs(res.scheduledMessages))
      .catch(() => {});
  }, [token, conversationId, tg.topicsEnabled, tg.feedTopic?.id]);
  const applyDeletedLocally = useCallback((ids: string[], _deletedAt: string) => {
    if (!ids.length) return;
    const set = new Set(ids);
    setPinnedState((p) => p.filter((m) => !set.has(m.id)));
    setEditingMsg((p) => (p && set.has(p.id) ? null : p));
    setSelectedIds((p) => p.filter((id) => !set.has(id)));
  }, []);

  const feed = useConversationMessages({
    conversationId,
    token,
    topic: tg.feedTopic,
    enabled: tg.feedEnabled,
    currentUserId,
    currentUserName,
    hasMoreNewerRef,
    isSearchActive: () => Boolean(activeQueryRef.current),
    onNewMessage: (msg) => {
      if ((hasMoreNewerRef.current || !isNearBottomRef.current) && msg.senderId !== myIdRef.current)
        setUnreadBelow((c) => c + 1);
      if (!hasMoreNewerRef.current) addBoundedSetEntry(animatedIdsRef.current, msg.id, 500);
    },
    onUpdatedMessage: (norm) =>
      setPinnedState((p) =>
        p.map((m) =>
          m.id === norm.id
            ? { ...norm, personalPinnedAt: m.personalPinnedAt ?? norm.personalPinnedAt }
            : m,
        ),
      ),
    onDeletedIds: applyDeletedLocally,
    onReactionUpdated: (id, reactions) =>
      setPinnedState((p) => p.map((m) => (m.id === id ? { ...m, reactions } : m))),
    onPollUpdated: (poll) =>
      setPinnedState((p) => p.map((m) => (m.poll?.id === poll.id ? { ...m, poll } : m))),
    onThreadUpdated: (p) => {
      const patch = (m: ChatMessageDTO): ChatMessageDTO =>
        m.id === p.rootMessageId
          ? {
              ...m,
              commentCount: p.commentCount,
              lastCommentAt: p.lastCommentAt,
              recentCommentAuthors: p.recentCommentAuthors,
            }
          : m;
      setMessages((prev) => prev.map(patch));
      setPinnedState((prev) => prev.map(patch));
      setDiscussionPost((prev) => (prev ? patch(prev) : prev));
    },
    onMessagePinned: (p) => {
      const patchPin = (m: ChatMessageDTO) =>
        (p.scope ?? "all") === "self"
          ? { ...m, personalPinnedAt: p.pinnedAt }
          : { ...m, pinnedAt: p.pinnedAt };
      setMessages((prev) => prev.map((m) => (m.id === p.messageId ? patchPin(m) : m)));
      let refetch = false;
      setPinnedState((prev) => {
        if (prev.some((m) => m.id === p.messageId))
          return sortPinnedMessages(
            prev
              .map((m) => (m.id === p.messageId ? patchPin(m) : m))
              .filter((m) => Boolean(m.pinnedAt || m.personalPinnedAt)),
          );
        if (p.pinnedAt !== null) {
          const hit = messagesRef.current.find((m) => m.id === p.messageId);
          if (hit) return sortPinnedMessages([...prev, patchPin(hit)]);
          refetch = true;
        }
        return prev;
      });
      if (refetch) loadPinned();
    },
    onExtraSocketSetup: (socket, _refresh) => {
      const onTyping: ServerToClientEvents["conversation:typing"] = (p) => {
        if (p.conversationId !== conversationId || p.userId === myIdRef.current) return;
        upsertConversationTyping(p.conversationId, p.userId, p.displayName, p.isTyping);
      };
      const onRead: ServerToClientEvents["conversation:read"] = (p) => {
        if (p.conversationId !== conversationId || p.userId === myIdRef.current) return;
        setLivePeerReadAt((prev) =>
          !prev || Date.parse(p.lastReadAt) > Date.parse(prev) ? p.lastReadAt : prev,
        );
      };
      const onSched: ServerToClientEvents["scheduled:updated"] = (p) => {
        if (p.conversationId === conversationId) loadScheduled();
      };
      const onRec: ServerToClientEvents["meeting:recording"] = (p) => recEventRef.current?.(p);
      const onAgent: ServerToClientEvents["meeting:agent_status"] = (p) =>
        agentEventRef.current?.(p);
      const onVis = () => {
        if (!document.hidden) loadPinned();
      };
      const bindings = [
        ["conversation:typing", onTyping],
        ["conversation:read", onRead],
        ["scheduled:updated", onSched],
        ["meeting:recording", onRec],
        ["meeting:agent_status", onAgent],
      ] as const;
      for (const [ev, fn] of bindings) socket.on(ev, fn as () => void);
      document.addEventListener("visibilitychange", onVis);
      return () => {
        for (const [ev, fn] of bindings) socket.off(ev, fn as () => void);
        document.removeEventListener("visibilitychange", onVis);
      };
    },
  });

  const {
    messages,
    setMessages,
    loadedKey,
    setLoadedKey,
    loadingOlder,
    hasMoreOlder,
    setHasMoreOlder,
    setOlderCursor,
    error,
    setError,
    loadOlder,
    sendMedia,
    enqueueFiles,
    toggleReaction,
  } = feed;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const scopeKey = buildMessageScopeKey(conversationId, null, tg.feedTopic?.id);
  const isLoaded = loadedKey === scopeKey;
  const patchAllLists = useCallback(
    (fn: (m: ChatMessageDTO) => ChatMessageDTO) => {
      setMessages((p) => p.map(fn));
      setPinnedState((p) => p.map(fn));
    },
    [setMessages],
  );

  const composerDraftKey = tg.draftKey;
  useEffect(() => {
    setPinnedState([]);
    setHasMoreNewer(false);
    setNewerCursor(null);
    setLoadingNewer(false);
    setUnreadBelow(0);
    animatedIdsRef.current.clear();
    initialScrollDoneRef.current = false;
    resetScrollState();
    pendingScrollRef.current = null;
    pendingJumpIdRef.current = null;
    jumpLockUntilRef.current = 0;
    setLightboxAtt(null);
    setReplyTo(loadChatDraft(composerDraftKey).replyTo);
    setEditingMsg(null);
    setDeleteTarget(null);
    setForwardTargets([]);
    setOpenPickerId(null);
    setPendingFiles([]);
    setPinDialogMsg(null);
    setPinnedListOpen(false);
    setActivePinnedIdx(0);
    setScheduledMsgs([]);
    setSchedulePreview(null);
    setScheduledOpen(false);
    setPollOpen(false);
    setDiscussionPost(null);
    setCleanOpen(false);
    setCleanAllConfirm(false);
    setSelectionMode(false);
    setSelectedIds([]);
    setSearchOpen(false);
    setSearchQuery("");
    setSearching(false);
    lastFetchedQueryRef.current = "";
    activeQueryRef.current = "";
    loadPinned();
    loadScheduled();
  }, [composerDraftKey, loadPinned, loadScheduled, resetScrollState]);

  const prevReadConvIdRef = useRef(conversationId);
  useEffect(() => {
    prevReadConvIdRef.current = conversationId;
    setLivePeerReadAt(propPeerLastReadAt ?? null);
  }, [conversationId, propPeerLastReadAt]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.length === 0) return prev;
      const liveIds = new Set(messages.filter((m) => !m.deletedAt).map((m) => m.id));
      const next = prev.filter((id) => liveIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [messages]);

  useEffect(
    () => () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    },
    [],
  );

  useEffect(() => {
    const trimmed = searchQuery.trim();
    activeQueryRef.current = trimmed;
    if (trimmed === lastFetchedQueryRef.current) {
      setSearching(false);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      setSearching(true);
      api
        .listMessages(token, conversationId, {
          ...topicScopeRef.current,
          ...(trimmed ? { q: trimmed } : { limit: 100 }),
        })
        .then((res) => {
          if (!active) return;
          lastFetchedQueryRef.current = trimmed;
          if (!trimmed) {
            initialScrollDoneRef.current = false;
            setHasMoreOlder(Boolean(res.hasMore));
            setOlderCursor(res.nextCursor ?? null);
          } else {
            setHasMoreOlder(false);
            setOlderCursor(null);
          }
          setHasMoreNewer(false);
          setNewerCursor(null);
          setMessages(res.messages);
        })
        .catch((err) => {
          if (active) setError(err instanceof Error ? err.message : "Ошибка поиска сообщений");
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
      setSearching(false);
    };
  }, [searchQuery, conversationId, token, setHasMoreOlder, setOlderCursor, setMessages, setError]);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);
  useEffect(() => {
    const onFocus = () => {
      setSearchOpen(true);
      window.setTimeout(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }, 0);
    };
    window.addEventListener("lsm:focus-chat-search", onFocus);
    return () => window.removeEventListener("lsm:focus-chat-search", onFocus);
  }, []);
  useEffect(() => {
    if (!openPickerId && !mediaDrawerOpen && !searchOpen && !editingMsg && !replyTo) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || getOpenModalCount() > 0) return;
      if (openPickerId) setOpenPickerId(null);
      else if (mediaDrawerOpen) setMediaDrawerOpen(false);
      else if (searchOpen) {
        setSearchOpen(false);
        setSearchQuery("");
      } else if (editingMsg) setEditingMsg(null);
      else if (replyTo) setReplyTo(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openPickerId, mediaDrawerOpen, searchOpen, editingMsg, replyTo]);

  const triggerHighlight = useCallback((id: string) => {
    setHighlightedId(id);
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedId((p) => (p === id ? null : p));
      highlightTimerRef.current = null;
    }, 2000);
  }, []);
  const handleLoadOlder = useCallback(async () => {
    if (activeQueryRef.current || !hasMoreOlder || loadingOlder) return;
    const el = listRef.current;
    if (el)
      pendingScrollRef.current = {
        anchor: scrollAnchor.captureVisibleMessageAnchor(el),
        prevFirstId: messagesRef.current[0]?.id ?? null,
      };
    const res = await loadOlder();
    if (!res?.messages.length) pendingScrollRef.current = null;
  }, [hasMoreOlder, loadingOlder, loadOlder]);
  const handleLoadNewer = useCallback(async () => {
    if (
      !hasMoreNewerRef.current ||
      !newerCursorRef.current ||
      loadingNewerRef.current ||
      activeQueryRef.current
    )
      return;
    loadingNewerRef.current = true;
    setLoadingNewer(true);
    try {
      const res = await api.listMessages(token, conversationId, {
        ...topicScopeRef.current,
        after: newerCursorRef.current,
        limit: 100,
      });
      const still = Boolean(res.hasMore);
      hasMoreNewerRef.current = still;
      setHasMoreNewer(still);
      setNewerCursor(res.nextCursor ?? null);
      if (!still && isNearBottomRef.current) setShowScrollDown(false);
      if (res.messages.length) setMessages((p) => mergeMessagesChronological(p, res.messages));
    } catch {
      /* ignore */
    } finally {
      loadingNewerRef.current = false;
      setLoadingNewer(false);
    }
  }, [token, conversationId, isNearBottomRef, setMessages, setShowScrollDown]);
  const reloadLatest = useCallback(async () => {
    try {
      const res = await api.listMessages(token, conversationId, {
        ...topicScopeRef.current,
        limit: 100,
      });
      setMessages(res.messages);
      setHasMoreOlder(Boolean(res.hasMore));
      setOlderCursor(res.nextCursor ?? null);
      setHasMoreNewer(false);
      setNewerCursor(null);
      setUnreadBelow(0);
      initialScrollDoneRef.current = false;
    } catch {
      /* ignore */
    }
  }, [token, conversationId, setMessages, setHasMoreOlder, setOlderCursor]);

  const lastLayoutMessagesRef = useRef(messages);
  useLayoutEffect(() => {
    const prevMessages = lastLayoutMessagesRef.current;
    lastLayoutMessagesRef.current = messages;
    const el = listRef.current;
    if (pendingScrollRef.current && el) {
      const adj = pendingScrollRef.current;
      if ((messages[0]?.id ?? null) !== adj.prevFirstId) {
        pendingScrollRef.current = null;
        scrollAnchor.restoreVisibleMessageAnchor(el, adj.anchor);
        return;
      }
    }
    if (pendingJumpIdRef.current && el) {
      const target = el.querySelector<HTMLElement>(
        `[data-message-id="${pendingJumpIdRef.current}"]`,
      );
      if (target) {
        const id = pendingJumpIdRef.current;
        pendingJumpIdRef.current = null;
        jumpLockUntilRef.current = Date.now() + 700;
        initialScrollDoneRef.current = true;
        isNearBottomRef.current = false;
        target.scrollIntoView({ behavior: "auto", block: "center" });
        triggerHighlight(id);
        return;
      }
    }
    if (searchQuery.trim() || !isLoaded) return;
    if (!initialScrollDoneRef.current) {
      if (!el || el.clientHeight === 0) return;
      initialScrollDoneRef.current = true;
      return scrollAnchor.scheduleInitialBottomScroll(
        () => scrollToBottom("auto", 2400),
        () => !userScrolledUpRef.current && !pendingJumpIdRef.current,
      );
    }
    if (
      !hasMoreNewerRef.current &&
      isNearBottomRef.current &&
      scrollAnchor.hasAppendedTailMessage(prevMessages, messages)
    )
      scrollToBottom("smooth");
  }, [
    messages,
    isLoaded,
    searchQuery,
    scrollToBottom,
    triggerHighlight,
    isNearBottomRef,
    userScrolledUpRef,
  ]);

  const pendingTopicJumpRef = useRef<string | null>(null);
  useEffect(() => {
    void conversationId;
    pendingTopicJumpRef.current = null;
  }, [conversationId]);
  // Bumped per jump and per conversation/topic switch: late `listMessagesAround` replies are dropped.
  const jumpReqSeqRef = useRef(0);
  useEffect(() => {
    void scopeKey;
    jumpReqSeqRef.current += 1;
  }, [scopeKey]);
  const jumpToMessage = useCallback(
    async (id: string) => {
      if (!id) return;
      const seq = ++jumpReqSeqRef.current;
      if (!activeQueryRef.current) {
        const el = listRef.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          triggerHighlight(id);
          return;
        }
      }
      try {
        lastFetchedQueryRef.current = "";
        activeQueryRef.current = "";
        setSearchOpen(false);
        setSearchQuery("");
        pendingJumpIdRef.current = id;
        const res = await api.listMessagesAround(token, conversationId, id);
        if (seq !== jumpReqSeqRef.current) return;
        // Forum groups: the anchor may live in another topic — switch there, then re-jump.
        const anchor = res.messages.find((m) => m.id === id);
        const anchorTopicId = anchor
          ? resolveJumpTopicId(
              { type: conversationType ?? "group", topicsEnabled: tg.topicsEnabled },
              anchor,
              tg.paneProps.topics,
            )
          : null;
        if (
          anchorTopicId &&
          anchorTopicId !== tg.feedTopic?.id &&
          tg.selectTopicById(anchorTopicId)
        ) {
          pendingJumpIdRef.current = null;
          pendingTopicJumpRef.current = id;
          return;
        }
        resetScrollState();
        hasMoreNewerRef.current = res.hasMoreNewer;
        jumpLockUntilRef.current = Date.now() + 700;
        initialScrollDoneRef.current = true;
        isNearBottomRef.current = !res.hasMoreNewer;
        setMessages(res.messages);
        setHasMoreOlder(res.hasMoreOlder);
        setOlderCursor(res.olderCursor);
        setHasMoreNewer(res.hasMoreNewer);
        setNewerCursor(res.newerCursor);
        setShowScrollDown(res.hasMoreNewer);
        setLoadedKey(scopeKey);
      } catch (err) {
        if (seq !== jumpReqSeqRef.current) return;
        pendingJumpIdRef.current = null;
        setError(err instanceof Error ? err.message : "Сообщение не найдено");
      }
    },
    [
      token,
      conversationId,
      conversationType,
      scopeKey,
      tg.topicsEnabled,
      tg.paneProps.topics,
      tg.feedTopic?.id,
      tg.selectTopicById,
      resetScrollState,
      setMessages,
      setHasMoreOlder,
      setOlderCursor,
      setLoadedKey,
      setError,
      triggerHighlight,
      isNearBottomRef,
      setShowScrollDown,
    ],
  );

  useEffect(() => {
    const id = pendingTopicJumpRef.current;
    if (!id || !isLoaded) return;
    pendingTopicJumpRef.current = null;
    void jumpToMessage(id);
  }, [isLoaded, jumpToMessage]);

  useEffect(() => {
    if (!initialJumpMessageId) return;
    const ready = tg.topicsEnabled ? isLoaded || (tg.showMobileList && tg.topicsLoaded) : isLoaded;
    if (!ready) return;
    onJumpHandled?.();
    void jumpToMessage(initialJumpMessageId);
  }, [
    initialJumpMessageId,
    isLoaded,
    tg.topicsEnabled,
    tg.showMobileList,
    tg.topicsLoaded,
    jumpToMessage,
    onJumpHandled,
  ]);

  const myMember = useMemo(
    () => (currentUserId && members ? members.find((m) => m.userId === currentUserId) : undefined),
    [currentUserId, members],
  );
  const summary = useMemo(
    () => conversations?.find((c) => c.id === conversationId),
    [conversations, conversationId],
  );
  const myRole = myMember?.role ?? summary?.myRole ?? null;
  const mutedUntil = myMember?.chatMutedUntil ?? summary?.myChatMutedUntil ?? null;
  const isMutedOrReadonly =
    Boolean(
      mutedUntil && Number.isFinite(Date.parse(mutedUntil)) && Date.parse(mutedUntil) > Date.now(),
    ) || myRole === "readonly";
  const resolvedCanComment =
    canCommentProp !== undefined
      ? Boolean(canCommentProp)
      : isMutedOrReadonly
        ? false
        : conversationType === "channel"
          ? Boolean(commentsEnabled && (canPost || (isBroadcast && isEmployee && myRole !== null)))
          : canPost;
  const canModerate = Boolean(
    canModerateProp ||
      (currentUserId &&
        members?.some(
          (m) =>
            m.userId === currentUserId &&
            (m.role === "owner" || m.role === "admin" || m.role === "moderator"),
        )),
  );
  // Shared topic matrix (delete: owner/admin; pin/close: moderators; edit: moderators + author).
  const baseTopicPerms = getTopicPermissions({
    memberRole: myRole,
    userRole: currentUserRole,
    canPost,
  });
  const topicPerms = {
    ...baseTopicPerms,
    canModerate: baseTopicPerms.canModerate || canModerate,
    canPostClosed: baseTopicPerms.canPostClosed || canModerate,
  };
  const effectiveCanPost = isTopicWritableForUser(tg.activeTopic, topicPerms, canPost);
  const canPinForAll = canPinForAllInConversation(
    conversationType ?? "group",
    myRole,
    currentUserRole,
    effectiveCanPost,
  );
  useEffect(() => {
    if (!effectiveCanPost) {
      setIsDragging(false);
      setPendingFiles([]);
      setEditingMsg(null);
      dragDepthRef.current = 0;
    }
  }, [effectiveCanPost]);
  const activeEditingMsg = editingMsg?.conversationId === conversationId ? editingMsg : null;
  const pinnedMessages = useMemo(() => sortPinnedMessages(pinnedState), [pinnedState]);
  useEffect(() => {
    if (activePinnedIdx >= pinnedMessages.length) setActivePinnedIdx(0);
  }, [pinnedMessages.length, activePinnedIdx]);
  const activePinned =
    pinnedMessages.length > 0 ? pinnedMessages[activePinnedIdx % pinnedMessages.length]! : null;

  const cleanableAuthors = useMemo(() => {
    const map = new Map<string, { userId: string; displayName: string }>();
    for (const m of members ?? [])
      map.set(m.userId, { userId: m.userId, displayName: m.displayName });
    for (const m of messages)
      if (m.senderId && !m.deletedAt && !map.has(m.senderId))
        map.set(m.senderId, { userId: m.senderId, displayName: m.senderName });
    return Array.from(map.values());
  }, [members, messages]);
  useEffect(() => {
    if (cleanOpen && !cleanUserId && cleanableAuthors.length)
      setCleanUserId(cleanableAuthors[0]!.userId);
  }, [cleanOpen, cleanUserId, cleanableAuthors]);

  const appendOwnMessage = useCallback(
    async (msg: ChatMessageDTO) => {
      if (hasMoreNewerRef.current) await reloadLatest();
      else {
        isNearBottomRef.current = true;
        addBoundedSetEntry(animatedIdsRef.current, msg.id, 500);
        setMessages((p) => (p.some((m) => m.id === msg.id) ? p : [...p, msg]));
      }
    },
    [reloadLatest, setMessages, isNearBottomRef],
  );
  const runSendAction = useCallback(
    async (fn: () => Promise<void>, fallbackErr: string): Promise<boolean> => {
      if (!effectiveCanPost || sending || uploading) return false;
      setSending(true);
      setError(null);
      try {
        await fn();
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : fallbackErr);
        return false;
      } finally {
        setSending(false);
      }
    },
    [effectiveCanPost, sending, uploading, setError],
  );

  const handleSendMessage = useCallback(
    (text: string, modeOverride?: PlushkinResponseMode, formatting?: MessageFormatDTO | null) =>
      runSendAction(async () => {
        const useAiMode = modeOverride ?? aiMode;
        const shouldAttachMode =
          isPlushkinBotChat ||
          /(^|[^\p{L}\p{N}_])@(плюшкин|plushkin)(?=$|[^\p{L}\p{N}_])/iu.test(text);
        await appendOwnMessage(
          (
            await api.sendMessage(token, conversationId, text, {
              replyToId: replyToRef.current?.id,
              ...(replyToRef.current?.quoteText
                ? { replyQuote: replyToRef.current.quoteText }
                : {}),
              ...(formatting ? { formatting } : {}),
              ...topicScopeRef.current,
              ...(shouldAttachMode ? { aiMode: useAiMode } : {}),
            })
          ).message,
        );
        setReplyTo(null);
      }, "Не удалось отправить сообщение"),
    [runSendAction, token, conversationId, appendOwnMessage, aiMode, isPlushkinBotChat],
  );
  const handleSendAiFollowUp = useCallback(
    (prompt: string) => {
      const text = isPlushkinBotChat ? prompt : `@Плюшкин ${prompt}`;
      void handleSendMessage(text);
    },
    [handleSendMessage, isPlushkinBotChat],
  );
  const handleRegenerateAi = useCallback(
    async (
      msg: ChatMessageDTO,
      opts?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
    ) => {
      if (!effectiveCanPost || !isEmployee) return;
      try {
        await api.regeneratePlushkinMessage(token, conversationId, msg.id, {
          mode: opts?.mode ?? aiMode,
          refinement: opts?.refinement,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось повторить ответ Плюшкина");
      }
    },
    [aiMode, conversationId, effectiveCanPost, isEmployee, setError, token],
  );
  const handleAiFeedback = useCallback(
    async (msg: ChatMessageDTO, feedback: AiMessageFeedback | null) => {
      try {
        const res = await api.sendPlushkinFeedback(token, conversationId, msg.id, feedback);
        patchAllLists((m) => (m.id === res.message.id ? res.message : m));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось сохранить оценку");
      }
    },
    [conversationId, patchAllLists, setError, token],
  );
  const handleResetPlushkinContext = useCallback(async () => {
    if (!effectiveCanPost || !isEmployee || resettingContext) return;
    setResettingContext(true);
    try {
      const res = await api.resetPlushkinContext(token, conversationId);
      await appendOwnMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сбросить контекст");
    } finally {
      setResettingContext(false);
    }
  }, [
    appendOwnMessage,
    conversationId,
    effectiveCanPost,
    isEmployee,
    resettingContext,
    setError,
    token,
  ]);
  const handleStopAi = useCallback(async () => {
    if (!isEmployee) return;
    try {
      await api.stopPlushkinGeneration(token, conversationId, aiProgress?.requestId);
    } catch {
      /* ignore stop error */
    }
  }, [aiProgress?.requestId, conversationId, isEmployee, token]);
  const handleSwitchAiVersion = useCallback(
    async (msg: ChatMessageDTO, versionIndex: number) => {
      try {
        const res = await api.switchPlushkinVersion(token, conversationId, msg.id, versionIndex);
        patchAllLists((m) => (m.id === res.message.id ? res.message : m));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось переключить версию ответа");
      }
    },
    [conversationId, patchAllLists, setError, token],
  );
  const handleSaveEdit = useCallback(
    (id: string, text: string) =>
      runSendAction(async () => {
        const res = isPlushkinBotChat
          ? await api.editAndResendToPlushkin(token, conversationId, id, text, aiMode)
          : await api.editMessage(token, conversationId, id, text);
        patchAllLists((m) => (m.id === res.message.id ? res.message : m));
        setEditingMsg(null);
      }, "Не удалось сохранить изменения"),
    [runSendAction, isPlushkinBotChat, token, conversationId, aiMode, patchAllLists],
  );
  const handleSelectMedia = useCallback(
    (kind: "sticker" | "gif", item: MediaLibraryItemDTO) =>
      runSendAction(
        async () => {
          await appendOwnMessage((await sendMedia(kind, item, replyToRef.current)).message);
          setReplyTo(null);
        },
        kind === "sticker" ? "Не удалось отправить стикер" : "Не удалось отправить GIF",
      ),
    [runSendAction, sendMedia, appendOwnMessage],
  );
  const handleSendVoice = useCallback(
    async (file: File, durationSec: number, waveform: number[]) => {
      if (!effectiveCanPost) return;
      setUploading(true);
      setUploadProgress(0);
      setError(null);
      try {
        await appendOwnMessage(
          (
            await api.uploadMessageAttachments(token, conversationId, file, {
              isVoice: true,
              durationSec,
              waveform,
              replyToId: replyToRef.current?.id,
              ...topicScopeRef.current,
              onProgress: setUploadProgress,
            })
          ).message,
        );
        setReplyTo(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось отправить голосовое");
      } finally {
        setUploading(false);
        setUploadProgress(0);
      }
    },
    [effectiveCanPost, token, conversationId, appendOwnMessage, setError],
  );

  const handleCleanMessages = useCallback(
    async (payload: CleanMessagesInput) => {
      if (!canModerate || cleaning) return;
      setCleaning(true);
      setError(null);
      try {
        const res = await api.cleanConversationMessages(token, conversationId, payload);
        if (res.messageIds?.length) {
          const set = new Set(res.messageIds);
          setMessages((p) =>
            p.map((m) => (set.has(m.id) ? toTombstoneMessage(m, res.deletedAt) : m)),
          );
          applyDeletedLocally(res.messageIds, res.deletedAt);
        }
        setCleanOpen(false);
        setCleanAllConfirm(false);
        setSelectionMode(false);
        setSelectedIds([]);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось выполнить чистку сообщений");
      } finally {
        setCleaning(false);
      }
    },
    [canModerate, cleaning, token, conversationId, setMessages, applyDeletedLocally, setError],
  );

  const handleTogglePin = useCallback(
    async (msg: ChatMessageDTO, nextPinned: boolean, scope: PinScope) => {
      setPinDialogMsg(null);
      setError(null);
      try {
        const res = await api.pinMessage(token, conversationId, msg.id, nextPinned, scope);
        const patched = { ...msg, pinnedAt: res.pinnedAt, personalPinnedAt: res.personalPinnedAt };
        setMessages((p) =>
          p.map((m) =>
            m.id === res.messageId
              ? { ...m, pinnedAt: res.pinnedAt, personalPinnedAt: res.personalPinnedAt }
              : m,
          ),
        );
        setPinnedState((p) =>
          sortPinnedMessages(
            (p.some((m) => m.id === res.messageId)
              ? p.map((m) => (m.id === res.messageId ? patched : m))
              : [...p, patched]
            ).filter((m) => Boolean(m.pinnedAt || m.personalPinnedAt)),
          ),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось изменить закрепление");
      }
    },
    [token, conversationId, setMessages, setError],
  );

  const effectivePeerReadAt = useMemo(
    () =>
      !propPeerLastReadAt
        ? livePeerReadAt
        : !livePeerReadAt
          ? propPeerLastReadAt
          : Date.parse(propPeerLastReadAt) >= Date.parse(livePeerReadAt)
            ? propPeerLastReadAt
            : livePeerReadAt,
    [propPeerLastReadAt, livePeerReadAt],
  );
  const headerSubtitleText = effectivePeerPresence
    ? formatPresenceSubtitle(effectivePeerPresence, subtitle)
    : subtitle;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedMessages = useMemo(
    () => messages.filter((m) => !m.deletedAt && selectedSet.has(m.id)),
    [messages, selectedSet],
  );
  const canBulkDelete = canUserBulkDeleteMessages(selectedMessages, currentUserId, canModerate);
  // Non-moderators may bulk-delete only their own messages (per-message DELETE, no clean API).
  const handleDeleteOwnSelected = useCallback(async () => {
    if (cleaning || !canBulkDelete) return;
    setCleaning(true);
    setError(null);
    try {
      const results = await Promise.all(
        selectedMessages.map((m) => api.deleteMessage(token, conversationId, m.id)),
      );
      const ids = selectedMessages.map((m) => m.id);
      const deletedAt = results[0]?.deletedAt ?? new Date().toISOString();
      const set = new Set(ids);
      setMessages((p) => p.map((m) => (set.has(m.id) ? toTombstoneMessage(m, deletedAt) : m)));
      applyDeletedLocally(ids, deletedAt);
      setSelectionMode(false);
      setSelectedIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить сообщения");
    } finally {
      setCleaning(false);
    }
  }, [
    canBulkDelete,
    applyDeletedLocally,
    cleaning,
    conversationId,
    selectedMessages,
    setError,
    setMessages,
    token,
  ]);
  const loadMediaLibrary = useCallback(() => api.listMediaLibrary(token), [token]);
  const uploadMediaItem = useCallback(
    async (kind: "sticker" | "gif", t: string, f: File) =>
      (await api.uploadMediaLibraryItem(token, kind, t, f)).item,
    [token],
  );

  const handleClearError = useCallback(() => setError(null), [setError]);
  const handleToggleSelect = useCallback(
    (id: string) =>
      setSelectedIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])),
    [],
  );
  const handleOpenDiscussion = useCallback((post: ChatMessageDTO) => {
    setMediaDrawerOpen(false);
    setDiscussionPost(post);
  }, []);
  const handleLoadOlderClick = useCallback(() => {
    void handleLoadOlder();
  }, [handleLoadOlder]);
  const handleReplyMsg = useCallback(
    (m: ChatMessageDTO, quoteText?: string) => {
      if (!effectiveCanPost) return;
      setEditingMsg(null);
      setReplyTo({
        id: m.id,
        senderName: m.senderName,
        content: m.content,
        type: m.type,
        ...(quoteText ? { quoteText } : {}),
      });
      composerRef.current?.focus();
    },
    [effectiveCanPost],
  );
  const handleToggleReactionPicker = useCallback(
    (id: string) => setOpenPickerId((p) => (p === id ? null : id)),
    [],
  );
  const handleToggleReaction = useCallback(
    async (id: string, emoji: string) => {
      if (!isEmployee) return;
      setOpenPickerId(null);
      setError(null);
      try {
        const res = await toggleReaction({ id } as ChatMessageDTO, emoji);
        patchAllLists((m) => (m.id === res.messageId ? { ...m, reactions: res.reactions } : m));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось обновить реакцию");
      }
    },
    [isEmployee, setError, toggleReaction, patchAllLists],
  );
  const handleEditMsg = useCallback(
    (m: ChatMessageDTO) => {
      if (!effectiveCanPost || m.type !== "text" || m.deletedAt) return;
      setReplyTo(null);
      setEditingMsg(m);
      composerRef.current?.focus();
    },
    [effectiveCanPost],
  );
  const handleForwardMsg = useCallback((m: ChatMessageDTO) => setForwardTargets([m]), []);
  const handleJumpMsg = useCallback(
    (id: string) => {
      void jumpToMessage(id);
    },
    [jumpToMessage],
  );
  const handleVotePoll = useCallback(
    async (pollId: string, optionIds: string[], mode?: "toggle" | "replace") => {
      if (!isEmployee) return;
      try {
        const res = await api.votePoll(token, pollId, { optionIds, mode });
        if (res.poll) patchAllLists((m) => (m.poll?.id === pollId ? { ...m, poll: res.poll! } : m));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось проголосовать");
      }
    },
    [isEmployee, token, patchAllLists, setError],
  );
  const handleMediaLoad = useCallback(() => {
    if (!activeQueryRef.current && !hasMoreNewerRef.current && isNearBottomRef.current)
      scrollToBottom("auto");
    else syncScrollMetrics();
  }, [scrollToBottom, syncScrollMetrics, isNearBottomRef]);
  const handleScrollList = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const res = syncScrollMetrics();
      if (!res) return;
      if (Date.now() >= jumpLockUntilRef.current) {
        if (res.el.scrollTop < 120 && initialScrollDoneRef.current && !res.sticking)
          void handleLoadOlder();
        if (res.distBottom < 120) void handleLoadNewer();
      }
    });
  }, [syncScrollMetrics, handleLoadOlder, handleLoadNewer]);

  return (
    <section
      ref={sectionRef}
      aria-label="Окно чата"
      className={`relative flex h-full flex-col border-l border-line bg-canvas transition-colors ${effectiveCanPost && isDragging ? "ring-2 ring-inset ring-sky-500/80" : ""}`}
      onDragEnter={(e: DragEvent<HTMLElement>) => {
        if (!effectiveCanPost) return;
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current++;
        if (e.dataTransfer.types.includes("Files")) setIsDragging(true);
      }}
      onDragOver={(e: DragEvent<HTMLElement>) => {
        if (effectiveCanPost) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDragLeave={(e: DragEvent<HTMLElement>) => {
        if (!effectiveCanPost) return;
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDragging(false);
      }}
      onDrop={(e: DragEvent<HTMLElement>) => {
        if (!effectiveCanPost) return;
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current = 0;
        setIsDragging(false);
        const f = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
        if (f.length) {
          setCaptionSeed(composerRef.current?.getText() ?? "");
          setPendingFiles((p) => [...p, ...f].slice(0, 10));
        }
      }}
    >
      {effectiveCanPost && isDragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-canvas/80 backdrop-blur-xs">
          <div className="rounded-2xl border border-dashed border-sky-400/70 bg-surface/95 px-6 py-4 text-sm font-medium text-sky-200 shadow-2xl">
            Отпустите файл для отправки в чат
          </div>
        </div>
      )}

      {!hideHeader ? (
        <ChatHeaderBar
          {...tg.headerProps}
          conversationId={conversationId}
          title={tg.decorateTitle(title)}
          headerSubtitleText={headerSubtitleText}
          conversationType={conversationType}
          isBroadcast={isBroadcast}
          inCall={inCall}
          canModerate={canModerate}
          selectionMode={selectionMode}
          cleanOpen={cleanOpen}
          mediaDrawerOpen={mediaDrawerOpen}
          searchOpen={searchOpen}
          conversationAvatarUrl={conversationAvatarUrl}
          peerUser={peerUser}
          effectivePeerPresence={effectivePeerPresence}
          headerActions={headerActions}
          headerEndActions={headerEndActions}
          onMobileBack={tg.onBack}
          onOpenConversationInfo={onOpenConversationInfo}
          onOpenUserProfile={onOpenUserProfile}
          onOpenClean={() => {
            setCleanAllConfirm(false);
            setCleanOpen(true);
          }}
          onToggleMediaDrawer={() => setMediaDrawerOpen((v) => !v)}
          onToggleSearch={() =>
            setSearchOpen((p) => {
              if (p) setSearchQuery("");
              return !p;
            })
          }
          onClosePanel={onClosePanel}
        />
      ) : (
        canModerate && (
          <div className="flex shrink-0 items-center justify-end gap-1.5 border-b border-line bg-surface px-3 py-1.5">
            <button
              type="button"
              data-testid="clean-messages-btn"
              onClick={() => {
                setCleanAllConfirm(false);
                setCleanOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-tint px-2.5 py-1 text-[11px] font-medium text-fg-secondary transition hover:bg-tint-strong hover:text-fg"
            >
              <Eraser className="h-3.5 w-3.5 text-sky-400" />
              <span>Чистка сообщений</span>
            </button>
          </div>
        )
      )}

      {searchOpen && (
        <div className="flex items-center gap-2 border-b border-line bg-surface px-4 py-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
            <input
              ref={searchInputRef}
              type="text"
              data-testid="chat-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по сообщениям…"
              className="w-full rounded-full border border-line bg-surface-elevated py-1.5 pl-8.5 pr-8 text-xs text-fg placeholder:text-fg-muted focus:border-accent focus:outline-none"
            />
            {searching && (
              <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-sky-400" />
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              if (searchQuery) {
                setSearchQuery("");
                searchInputRef.current?.focus();
              } else setSearchOpen(false);
            }}
            title={searchQuery ? "Очистить поиск" : "Закрыть поиск"}
            className="inline-flex items-center justify-center rounded-full p-1.5 text-fg-muted hover:bg-tint-strong hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {tg.bannerProps && <GroupVideoChatBanner {...tg.bannerProps} />}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {tg.showPane && (
          <GroupTopicsPane
            variant="pane"
            title={title}
            {...tg.paneProps}
            perms={topicPerms}
            currentUserId={currentUserId}
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {activePinned && (
            <div
              data-testid="pinned-bar"
              className="lsm-pinned-shadow relative z-20 flex w-full shrink-0 items-center gap-2 border-b border-line-strong/80 bg-surface px-3 py-2"
            >
              <button
                type="button"
                data-testid="pinned-bar-jump"
                onClick={() => {
                  void jumpToMessage(activePinned.id);
                  if (pinnedMessages.length > 1)
                    setActivePinnedIdx((p) => (p + 1) % pinnedMessages.length);
                }}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1 py-0.5 text-left hover:bg-tint transition"
              >
                <div className="flex h-7 w-1 shrink-0 flex-col gap-0.5">
                  {PINNED_SEGMENT_SLOTS.slice(0, Math.min(pinnedMessages.length, 6)).map(
                    (segIdx) => {
                      const normIdx =
                        pinnedMessages.length <= 6
                          ? activePinnedIdx % pinnedMessages.length
                          : Math.floor(
                              ((activePinnedIdx % pinnedMessages.length) / pinnedMessages.length) *
                                6,
                            );
                      return (
                        <span
                          key={`pin-seg-${segIdx}`}
                          className={`w-full flex-1 rounded-full ${segIdx === normIdx ? (activePinned.personalPinnedAt && !activePinned.pinnedAt ? "bg-amber-400" : "bg-sky-400") : "bg-tint-strong"}`}
                        />
                      );
                    },
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium leading-tight text-sky-400">
                    <span>
                      Закреплённое сообщение
                      {pinnedMessages.length > 1
                        ? ` #${(activePinnedIdx % pinnedMessages.length) + 1} из ${pinnedMessages.length}`
                        : ""}
                    </span>
                    <span
                      className={`hidden sm:inline-flex rounded-full px-1.5 py-0.25 text-[10px] font-medium ${activePinned.pinnedAt ? "bg-sky-500/20 text-sky-300" : "bg-amber-500/20 text-amber-300"}`}
                    >
                      {activePinned.pinnedAt && activePinned.personalPinnedAt
                        ? "Для всех · Для меня"
                        : activePinned.pinnedAt
                          ? "Для всех"
                          : "Для меня"}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-xs text-fg-secondary">
                    <span className="font-medium text-fg">{activePinned.senderName}: </span>
                    <span>{formatMessagePreview(activePinned.type, activePinned.content)}</span>
                  </div>
                </div>
              </button>
              <button
                type="button"
                data-testid="pinned-list-btn"
                onClick={() => setPinnedListOpen(true)}
                title="Все закреплённые сообщения"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-tint px-2 py-1 text-[11px] font-medium text-fg-secondary hover:bg-tint-strong hover:text-fg"
              >
                <List className="h-3.5 w-3.5 text-sky-400" />
                <span>{pinnedMessages.length}</span>
              </button>
            </div>
          )}

          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <div
              ref={listRef}
              data-testid="chat-message-list"
              onScroll={handleScrollList}
              className="tg-chat-bg lsm-scroll flex-1 overflow-y-auto px-3.5 pt-4 pb-8 [overflow-anchor:none] sm:px-6"
            >
              <div
                ref={listContentRef}
                className={inCall ? "w-full" : "mx-auto w-full max-w-[820px]"}
              >
                <MessageFeedList
                  messages={messages}
                  conversationId={conversationId}
                  topicId={tg.feedTopic?.id}
                  uploadHidden={Boolean(searchQuery.trim())}
                  scrollContainerRef={listRef}
                  scrollToTailNonce={scrollToTailNonce}
                  token={token}
                  currentUserId={currentUserId}
                  currentUserName={currentUserName}
                  usersById={usersById}
                  isEmployee={isEmployee}
                  canPost={effectiveCanPost}
                  canModerate={canModerate}
                  conversationType={conversationType}
                  commentsEnabled={commentsEnabled}
                  selectionMode={selectionMode}
                  selectedMessageSet={selectedSet}
                  onToggleSelect={handleToggleSelect}
                  onOpenDiscussion={handleOpenDiscussion}
                  highlightedId={highlightedId}
                  openPickerMessageId={openPickerId}
                  peerReadMs={effectivePeerReadAt ? Date.parse(effectivePeerReadAt) : Number.NaN}
                  animatedIds={animatedIdsRef.current}
                  hasMoreOlder={hasMoreOlder && !searchQuery.trim()}
                  loadingOlder={loadingOlder}
                  loadOlderLabel="Загрузить более ранние сообщения"
                  loadOlderTestId="load-older-messages-btn"
                  onLoadOlder={handleLoadOlderClick}
                  error={error}
                  onClearError={handleClearError}
                  onReply={handleReplyMsg}
                  onToggleReactionPicker={handleToggleReactionPicker}
                  onToggleReaction={handleToggleReaction}
                  onOpenPinDialog={setPinDialogMsg}
                  onEdit={handleEditMsg}
                  onDelete={setDeleteTarget}
                  onForward={handleForwardMsg}
                  onJumpToMessage={handleJumpMsg}
                  onOpenLightbox={setLightboxAtt}
                  onVotePoll={handleVotePoll}
                  onMediaLoad={handleMediaLoad}
                  onOpenUserProfile={onOpenUserProfile}
                  aiProgress={!searchQuery.trim() ? aiProgress : null}
                  isPlushkinBotChat={isPlushkinBotChat}
                  onStopAi={handleStopAi}
                  onSendAiFollowUp={handleSendAiFollowUp}
                  onRegenerateAi={handleRegenerateAi}
                  onAiFeedback={handleAiFeedback}
                  onSwitchAiVersion={handleSwitchAiVersion}
                  onOpenContextMenu={setCtxMenu}
                  emptyOrLoading={
                    !isLoaded && !error ? (
                      <ChatMessagesSkeleton />
                    ) : messages.length === 0 && !hasConversationUploads && !error ? (
                      isPlushkinBotChat && !searchQuery.trim() ? (
                        <PlushkinWelcomeHero
                          mode={aiMode}
                          onSelectStarter={(prompt, starterMode) => {
                            setAiMode(starterMode);
                            void handleSendMessage(prompt, starterMode);
                          }}
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center py-10">
                          <EmptyState
                            compact
                            tone={searchQuery.trim() ? "slate" : "sky"}
                            icon={
                              searchQuery.trim() ? (
                                <Search className="h-5 w-5" />
                              ) : (
                                <MessageCircle className="h-5 w-5" />
                              )
                            }
                            title={
                              searchQuery.trim() ? "Совпадений не найдено" : "Сообщений пока нет"
                            }
                            description={
                              searchQuery.trim()
                                ? "Попробуйте изменить или сбросить поисковый запрос."
                                : effectiveCanPost
                                  ? "Напишите первое сообщение в этом чате."
                                  : "История сообщений пока пуста."
                            }
                            primaryAction={
                              searchQuery.trim()
                                ? { label: "Сбросить поиск", onClick: () => setSearchQuery("") }
                                : undefined
                            }
                          />
                        </div>
                      )
                    ) : null
                  }
                />
                {hasMoreNewer && !searchQuery.trim() && (
                  <div className="mt-3 flex justify-center">
                    <button
                      type="button"
                      disabled={loadingNewer}
                      onClick={() => void handleLoadNewer()}
                      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/90 px-3.5 py-1 text-xs font-medium text-sky-300 shadow-sm hover:bg-surface-elevated disabled:opacity-50"
                    >
                      {loadingNewer ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Загрузка…</span>
                        </>
                      ) : (
                        <span>Загрузить более новые сообщения</span>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
            <ScrollToBottomButton
              visible={showScrollDown}
              unreadCount={unreadBelow}
              onClick={() => {
                setUnreadBelow(0);
                if (hasMoreNewerRef.current) {
                  bumpScrollToTail();
                  void reloadLatest();
                } else jumpToBottom();
              }}
            />
          </div>

          <ConversationUploadQueueBar currentConversationId={conversationId} />
          {selectionMode ? (
            <SelectionActionBar
              count={selectedMessages.length}
              canDelete={canBulkDelete}
              busy={cleaning}
              onCancel={() => {
                setSelectionMode(false);
                setSelectedIds([]);
              }}
              onForward={() => {
                setForwardTargets(selectedMessages);
                setSelectionMode(false);
                setSelectedIds([]);
              }}
              onDelete={() =>
                void (canModerate
                  ? handleCleanMessages({
                      mode: "selected",
                      messageIds: selectedMessages.map((m) => m.id),
                    })
                  : handleDeleteOwnSelected())
              }
            />
          ) : (
            <MessageComposer
              ref={composerRef}
              conversationId={conversationId}
              draftKey={composerDraftKey}
              botCommands={tg.botCommands}
              botQuickActions={tg.botQuickActions}
              token={token}
              isEmployee={isEmployee}
              canPost={effectiveCanPost}
              inCall={inCall}
              isPlushkinBotChat={isPlushkinBotChat}
              hasMessages={messages.length > 0}
              aiMode={aiMode}
              onChangeAiMode={setAiMode}
              onResetPlushkinContext={() => void handleResetPlushkinContext()}
              resettingContext={resettingContext}
              readOnlyReason={
                tg.activeTopic?.isClosed ? "Тема закрыта для новых сообщений" : readOnlyReason
              }
              members={members}
              replyTo={replyTo}
              editingMessage={activeEditingMsg}
              sending={sending}
              uploading={uploading}
              uploadProgress={uploadProgress}
              scheduling={scheduling}
              scheduledCount={scheduledMsgs.length}
              onCancelReply={() => setReplyTo(null)}
              onCancelEdit={() => setEditingMsg(null)}
              onSendMessage={handleSendMessage}
              onSaveEdit={handleSaveEdit}
              onSelectMediaItem={handleSelectMedia}
              onSendVoice={handleSendVoice}
              onQueueFiles={(f, txt) => {
                if (effectiveCanPost && f.length) {
                  setCaptionSeed(txt);
                  setPendingFiles((p) => [...p, ...f].slice(0, 10));
                }
              }}
              onOpenScheduleModal={(txt) => setSchedulePreview(txt)}
              onOpenScheduledDrawer={() => setScheduledOpen(true)}
              onOpenPollModal={() => setPollOpen(true)}
              onOpenRichEditor={(txt) => setRichEditorSeed({ text: txt, files: [] })}
              onRequestEditLastOwn={() => {
                if (!effectiveCanPost || !currentUserId) return;
                for (let i = messagesRef.current.length - 1; i >= 0; i--) {
                  const m = messagesRef.current[i]!;
                  if (!m.deletedAt && m.type === "text" && m.senderId === currentUserId) {
                    setReplyTo(null);
                    setEditingMsg(m);
                    return;
                  }
                }
              }}
              onComposerError={setError}
              loadMediaLibrary={loadMediaLibrary}
              onUploadMediaLibraryItem={isEmployee ? uploadMediaItem : undefined}
            />
          )}
        </div>

        {mediaDrawerOpen && (
          <Suspense fallback={null}>
            <SharedMediaDrawer
              open
              onClose={() => setMediaDrawerOpen(false)}
              conversationId={conversationId}
              token={token}
              onOpenLightbox={setLightboxAtt}
              onJumpToMessage={handleJumpMsg}
            />
          </Suspense>
        )}
        {discussionPost && (
          <Suspense fallback={null}>
            <PostDiscussionDrawer
              open
              post={discussionPost}
              conversationId={conversationId}
              token={token}
              commentsEnabled={commentsEnabled}
              botCommands={tg.threadBotCommands}
              botQuickActions={tg.threadQuickActions}
              isEmployee={isEmployee}
              canComment={resolvedCanComment}
              commentReadOnlyReason={commentReadOnlyReason ?? readOnlyReason}
              canModerate={canModerate}
              currentUserId={currentUserId}
              currentUserName={currentUserName}
              members={members}
              usersById={usersById}
              onClose={() => setDiscussionPost(null)}
              onOpenUserProfile={onOpenUserProfile}
              onOpenLightbox={setLightboxAtt}
              onForwardMessage={handleForwardMsg}
            />
          </Suspense>
        )}
      </div>

      <Modal
        open={cleanOpen && canModerate}
        onClose={() => {
          if (!cleaning) {
            setCleanOpen(false);
            setCleanAllConfirm(false);
          }
        }}
        disabled={cleaning}
        title="Чистка сообщений"
        icon={<Eraser className="h-4 w-4" />}
        testId="clean-messages-modal"
        bodyClassName="space-y-4 p-4 text-xs overflow-y-auto lsm-scroll"
      >
        <div className="rounded-xl border border-line bg-canvas/80 p-3">
          <div className="font-semibold text-fg">Выбрать сообщения вручную</div>
          <p className="mt-0.5 text-[11px] text-fg-muted">
            Включает чекбоксы в ленте сообщений для точечного удаления.
          </p>
          <button
            type="button"
            data-testid="clean-mode-select-btn"
            disabled={cleaning}
            onClick={() => {
              setCleanOpen(false);
              setSelectionMode(true);
            }}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/15 px-3 py-1.5 font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
          >
            Выбрать в чате
          </button>
        </div>
        <div className="space-y-2 rounded-xl border border-line bg-canvas/80 p-3">
          <div className="font-semibold text-fg">Удалить последние N сообщений</div>
          <div className="flex flex-wrap gap-1.5">
            {[10, 25, 50].map((n) => (
              <button
                key={n}
                type="button"
                data-testid={`clean-last-${n}-btn`}
                disabled={cleaning}
                onClick={() => setCleanCountInput(String(n))}
                className={`rounded-lg border px-2.5 py-1 font-medium ${cleanCountInput === String(n) ? "border-sky-400/60 bg-sky-500/20 text-sky-200" : "border-line bg-tint text-fg-secondary hover:bg-tint-strong"}`}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={200}
              data-testid="clean-last-custom-input"
              value={cleanCountInput}
              onChange={(e) => setCleanCountInput(e.target.value)}
              className="w-24 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-fg focus:border-accent focus:outline-none"
            />
            <Button
              variant="primary"
              size="xs"
              data-testid="clean-last-n-submit-btn"
              loading={cleaning}
              disabled={
                !Number.isFinite(Number(cleanCountInput)) ||
                Number(cleanCountInput) < 1 ||
                Number(cleanCountInput) > 200
              }
              onClick={() =>
                void handleCleanMessages({
                  mode: "last_n",
                  count: Math.max(1, Math.min(200, Math.round(Number(cleanCountInput)))),
                })
              }
              className="bg-amber-600 hover:bg-amber-500"
            >
              Удалить последние
            </Button>
          </div>
        </div>
        {cleanableAuthors.length > 0 && (
          <div className="space-y-2 rounded-xl border border-line bg-canvas/80 p-3">
            <div className="font-semibold text-fg">Все сообщения участника</div>
            <div className="flex items-center gap-2">
              <select
                data-testid="clean-by-user-select"
                value={cleanUserId}
                onChange={(e) => setCleanUserId(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-fg"
              >
                {cleanableAuthors.map((a) => (
                  <option key={a.userId} value={a.userId}>
                    {a.displayName}
                  </option>
                ))}
              </select>
              <Button
                variant="primary"
                size="xs"
                data-testid="clean-by-user-submit-btn"
                disabled={cleaning || !cleanUserId}
                onClick={() =>
                  void handleCleanMessages({ mode: "by_user", targetUserId: cleanUserId })
                }
                className="bg-amber-600 hover:bg-amber-500 shrink-0"
              >
                Удалить
              </Button>
            </div>
          </div>
        )}
        <div className="rounded-xl border border-red-500/25 bg-red-950/20 p-3">
          <div className="font-semibold text-red-200">Очистить весь чат</div>
          <p className="mt-0.5 text-[11px] text-fg-muted">
            Удалит всю историю переписки для всех участников этого чата.
          </p>
          {cleanAllConfirm ? (
            <div className="mt-2 flex items-center gap-2">
              <Button
                variant="danger"
                size="xs"
                data-testid="clean-all-confirm-btn"
                loading={cleaning}
                onClick={() => void handleCleanMessages({ mode: "all" })}
              >
                Подтвердить полную очистку
              </Button>
              <Button
                variant="ghost"
                size="xs"
                disabled={cleaning}
                onClick={() => setCleanAllConfirm(false)}
              >
                Отмена
              </Button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="clean-all-start-btn"
              disabled={cleaning}
              onClick={() => setCleanAllConfirm(true)}
              className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/15 px-3 py-1.5 font-semibold text-red-200 hover:bg-red-500/25 disabled:opacity-50"
            >
              Очистить весь чат
            </button>
          )}
        </div>
      </Modal>
      {pollOpen && (
        <Suspense fallback={null}>
          <CreatePollModal
            open
            onClose={() => setPollOpen(false)}
            onCreatePoll={async (body) => {
              setError(null);
              const poll = { ...body, ...topicScopeRef.current };
              await appendOwnMessage((await api.createPoll(token, conversationId, poll)).message);
            }}
          />
        </Suspense>
      )}
      {forwardTargets.length > 0 && (
        <Suspense fallback={null}>
          <ForwardModal
            open
            onClose={() => setForwardTargets([])}
            token={token}
            sourceConversationId={conversationId}
            messagesToForward={forwardTargets}
            conversations={conversations}
            currentUserRole={currentUserRole}
          />
        </Suspense>
      )}

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        disabled={deleting}
        size="sm"
        testId="delete-confirm-dialog"
        title={<span className="text-red-300">Удалить сообщение?</span>}
        icon={<Trash2 className="h-4 w-4 text-red-400" />}
        bodyClassName="space-y-4 p-4"
      >
        <p className="text-xs text-fg-secondary">
          Сообщение будет удалено для всех участников этого чата.
        </p>
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={deleting}
            onClick={() => setDeleteTarget(null)}
          >
            Отмена
          </Button>
          <Button
            variant="danger"
            size="sm"
            data-testid="confirm-delete-message-btn"
            loading={deleting}
            onClick={async () => {
              if (!deleteTarget || deleting) return;
              setDeleting(true);
              setError(null);
              try {
                const res = await api.deleteMessage(token, conversationId, deleteTarget.id);
                setMessages((p) =>
                  p.map((m) =>
                    m.id === deleteTarget.id ? toTombstoneMessage(m, res.deletedAt) : m,
                  ),
                );
                applyDeletedLocally([deleteTarget.id], res.deletedAt);
                setDeleteTarget(null);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Не удалось удалить сообщение");
              } finally {
                setDeleting(false);
              }
            }}
          >
            Удалить
          </Button>
        </div>
      </Modal>

      <ChatPinnedModals
        pinDialogMsg={pinDialogMsg}
        onClosePinDialog={() => setPinDialogMsg(null)}
        pinnedListOpen={pinnedListOpen}
        onClosePinnedList={() => setPinnedListOpen(false)}
        pinnedMessages={pinnedMessages}
        canPinForAll={canPinForAll}
        isEmployee={isEmployee}
        onTogglePin={handleTogglePin}
        onJumpToMessage={handleJumpMsg}
      />

      {schedulePreview?.trim() && (
        <Suspense fallback={null}>
          <ScheduleMessageModal
            messagePreview={schedulePreview.trim()}
            submitting={scheduling}
            onClose={() => {
              if (!scheduling) setSchedulePreview(null);
            }}
            onConfirm={async (iso) => {
              const trimmed = schedulePreview?.trim();
              if (!trimmed || !effectiveCanPost || !isEmployee || scheduling) return;
              setScheduling(true);
              setError(null);
              try {
                const res = await api.createScheduledMessage(token, conversationId, {
                  content: trimmed,
                  scheduledFor: iso,
                  replyToId: replyTo?.id,
                  ...(replyTo?.quoteText ? { replyQuote: replyTo.quoteText } : {}),
                  ...topicScopeRef.current,
                });
                setScheduledMsgs((p) =>
                  [...p, res.scheduledMessage].sort(
                    (a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor),
                  ),
                );
                setSchedulePreview(null);
                setReplyTo(null);
                if (composerRef.current?.getText().trim() === trimmed) {
                  composerRef.current.clearAfterSend();
                }
              } catch (err) {
                setError(err instanceof Error ? err.message : "Не удалось отложить сообщение");
              } finally {
                setScheduling(false);
              }
            }}
          />
        </Suspense>
      )}

      <Modal
        open={scheduledOpen}
        onClose={() => setScheduledOpen(false)}
        testId="scheduled-messages-drawer"
        title={`Отложенные сообщения (${scheduledMsgs.length})`}
        icon={<CalendarClock className="h-4 w-4" />}
        bodyClassName="lsm-scroll flex-1 space-y-2 overflow-y-auto p-3"
      >
        {scheduledMsgs.length === 0 ? (
          <div className="py-8 text-center text-xs text-fg-muted">
            Нет запланированных сообщений в этом чате.
          </div>
        ) : (
          scheduledMsgs.map((sm) => (
            <div
              key={sm.id}
              data-testid="scheduled-drawer-item"
              className="rounded-xl border border-line bg-canvas p-3"
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 font-medium text-sky-300">
                  <Clock className="h-3 w-3" />
                  {formatScheduledDateTime(sm.scheduledFor)}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    data-testid="scheduled-send-now-btn"
                    onClick={async () => {
                      try {
                        const res = await api.sendScheduledMessageNow(token, conversationId, sm.id);
                        setScheduledMsgs((p) => p.filter((i) => i.id !== sm.id));
                        if (
                          !tg.topicsEnabled ||
                          (res.message.topicId ?? tg.generalTopicId) === tg.feedTopic?.id
                        ) {
                          await appendOwnMessage(res.message);
                        }
                      } catch (err) {
                        setError(
                          err instanceof Error
                            ? err.message
                            : "Не удалось отправить отложенное сообщение",
                        );
                      }
                    }}
                    title="Отправить прямо сейчас"
                    className="inline-flex items-center gap-1 rounded-lg bg-accent/20 px-2 py-1 text-[10px] font-medium text-sky-200 hover:bg-accent/35"
                  >
                    <Send className="h-3 w-3" />
                    Сейчас
                  </button>
                  <button
                    type="button"
                    data-testid="scheduled-delete-btn"
                    onClick={async () => {
                      try {
                        await api.deleteScheduledMessage(token, conversationId, sm.id);
                        setScheduledMsgs((p) => p.filter((i) => i.id !== sm.id));
                      } catch (err) {
                        setError(
                          err instanceof Error
                            ? err.message
                            : "Не удалось удалить отложенное сообщение",
                        );
                      }
                    }}
                    title="Удалить отложенное сообщение"
                    className="inline-flex items-center justify-center rounded-lg border border-line bg-tint p-1 text-fg-muted hover:bg-red-500/20 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="mt-2 whitespace-pre-wrap break-words text-xs text-fg-secondary">
                {sm.content}
              </div>
            </div>
          ))
        )}
      </Modal>

      <Modal
        open={Boolean(lightboxAtt)}
        onClose={() => setLightboxAtt(null)}
        size="3xl"
        testId="chat-lightbox"
        title={lightboxAtt?.fileName}
        headerExtra={
          lightboxAtt && (
            <a
              href={withAuthToken(lightboxAtt.url, token, true)}
              download={lightboxAtt.fileName}
              className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
            >
              <Download className="h-3.5 w-3.5" />
              Скачать
            </a>
          )
        }
        bodyClassName="flex items-center justify-center p-4 bg-canvas/80"
      >
        {lightboxAtt && (
          <img
            src={withAuthToken(lightboxAtt.url, token)}
            alt={lightboxAtt.fileName}
            className="max-h-[78vh] max-w-full rounded-xl border border-line object-contain shadow-2xl"
          />
        )}
      </Modal>
      {tg.showMobileList && (
        <GroupTopicsPane
          variant="screen"
          title={title}
          {...tg.paneProps}
          perms={topicPerms}
          currentUserId={currentUserId}
          onBack={onMobileBack}
        />
      )}
      {ctxMenu && (
        <MessageContextMenu
          target={ctxMenu}
          ctx={{
            currentUserId,
            canPost: effectiveCanPost,
            canModerate,
            isEmployee,
            conversationType,
            commentsEnabled,
          }}
          onClose={() => setCtxMenu(null)}
          onReact={(m, emoji) => void handleToggleReaction(m.id, emoji)}
          onQuoteSelection={handleReplyMsg}
          handlers={{
            reply: handleReplyMsg,
            forward: handleForwardMsg,
            pin: setPinDialogMsg,
            edit: handleEditMsg,
            delete: setDeleteTarget,
            discuss: handleOpenDiscussion,
            select: (m) => {
              setSelectionMode(true);
              setSelectedIds((p) => (p.includes(m.id) ? p : [...p, m.id]));
            },
          }}
        />
      )}
      <ChatRichOverlays
        listRef={listRef}
        messages={messages}
        token={token}
        canPost={effectiveCanPost}
        sending={sending}
        pendingFiles={pendingFiles}
        captionSeed={captionSeed}
        onAddPendingFiles={(extra) => setPendingFiles((p) => [...p, ...extra].slice(0, 10))}
        onRemovePendingFile={(idx) => setPendingFiles((p) => p.filter((_, i) => i !== idx))}
        onClearPendingFiles={() => setPendingFiles([])}
        richEditorSeed={richEditorSeed}
        onOpenRichEditor={setRichEditorSeed}
        onCloseRichEditor={() => setRichEditorSeed(null)}
        replyTo={replyTo}
        onClearReply={() => setReplyTo(null)}
        composerRef={composerRef}
        onQuoteMessage={handleReplyMsg}
        onEnqueueFiles={enqueueFiles}
        onSendRichText={(content, formatting) => handleSendMessage(content, undefined, formatting)}
        onAfterEnqueue={() => {
          isNearBottomRef.current = true;
          requestAnimationFrame(() => scrollToBottom("smooth"));
        }}
      />
    </section>
  );
}
