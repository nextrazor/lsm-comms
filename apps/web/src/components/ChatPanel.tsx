import type {
  AttachmentDTO,
  ChatMessageDTO,
  CleanMessagesInput,
  ConversationMemberDTO,
  ConversationSummaryDTO,
  MediaLibraryItemDTO,
  PinScope,
  PublicUser,
  ReplyPreviewDTO,
  ScheduledMessageDTO,
  ServerToClientEvents,
  UserPresenceDTO,
} from "@lsm/shared/client";
import {
  ArrowLeft,
  CalendarClock,
  ChevronDown,
  Clock,
  Download,
  Eraser,
  Hash,
  List,
  Loader2,
  Megaphone,
  MessageCircle,
  PanelRight,
  Pin,
  PinOff,
  Search,
  Send,
  Trash2,
  User,
  Users,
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
import { loadChatDraft } from "../lib/chatDrafts";
import type { PhotoUploadQuality } from "../lib/imageUpload";
import { addBoundedSetEntry, getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { toTombstoneMessage, useConversationMessages } from "../lib/useConversationMessages";
import { getOpenModalCount } from "../lib/useModalA11y";
import { useUserPresence } from "../lib/workspaceLiveStore";
import {
  formatMessagePreview,
  formatScheduledDateTime,
  formatTimeHHMM,
  mergeMessagesChronological,
  withAuthToken,
} from "./chat/chatUtils";
import { MessageComposer, type MessageComposerHandle } from "./chat/MessageComposer";
import { MessageFeedList } from "./chat/MessageFeedList";
import { ConversationUploadQueueBar, useHasConversationUploads } from "./chat/UploadingMessageRow";
import { EmptyState } from "./EmptyState";
import { ChatMessagesSkeleton } from "./Skeletons";
import { StatusEmojiBadge, UserAvatar } from "./UserAvatar";
import { Button, Modal } from "./ui/Primitives";

const AttachmentComposerModal = lazy(() =>
  import("./AttachmentComposerModal").then((m) => ({ default: m.AttachmentComposerModal })),
);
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
  isEmployee?: boolean;
  currentUserId?: string;
  currentUserName?: string;
  currentUserRole?: string;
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
  onMobileBack?: () => void;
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

const sortPinned = (list: ChatMessageDTO[]) =>
  [...list].sort(
    (a, b) =>
      Math.max(
        b.pinnedAt ? Date.parse(b.pinnedAt) : 0,
        b.personalPinnedAt ? Date.parse(b.personalPinnedAt) : 0,
      ) -
      Math.max(
        a.pinnedAt ? Date.parse(a.pinnedAt) : 0,
        a.personalPinnedAt ? Date.parse(a.personalPinnedAt) : 0,
      ),
  );
const formatTyping = (names: string[]) =>
  names.length === 0
    ? null
    : names.length === 1
      ? `${names[0]} печатает...`
      : names.length === 2
        ? `${names[0]}, ${names[1]} печатают...`
        : `${names[0]} и ещё ${names.length - 1} печатают...`;
function formatPresenceSubtitle(p: UserPresenceDTO | null | undefined, fallback?: string): string {
  if (!p) return fallback ?? "";
  if (p.status === "in_call") return "В звонке";
  if (p.status === "online") return "В сети";
  if (p.lastSeenAt) {
    const dt = new Date(p.lastSeenAt);
    if (!Number.isNaN(dt.getTime()))
      return `Был(а) в ${dt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
  }
  return fallback ?? "Не в сети";
}

export function ChatPanel({
  conversationId,
  token,
  title = "Чат встречи",
  subtitle = "История сохраняется после завершения звонка",
  conversationType,
  isBroadcast = false,
  commentsEnabled = false,
  hideHeader = false,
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
  onMobileBack,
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
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [lightboxAtt, setLightboxAtt] = useState<AttachmentDTO | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [captionSeed, setCaptionSeed] = useState("");
  const [pinDialogMsg, setPinDialogMsg] = useState<ChatMessageDTO | null>(null);
  const [pinnedListOpen, setPinnedListOpen] = useState(false);
  const [pinnedFilter, setPinnedFilter] = useState<"all" | "global" | "self">("all");
  const [activePinnedIdx, setActivePinnedIdx] = useState(0);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [scheduledMsgs, setScheduledMsgs] = useState<ScheduledMessageDTO[]>([]);
  const [schedulePreview, setSchedulePreview] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [mediaDrawerOpen, setMediaDrawerOpen] = useState(false);
  const [discussionPost, setDiscussionPost] = useState<ChatMessageDTO | null>(null);
  const [cleanOpen, setCleanOpen] = useState(false);
  const [cleanCountInput, setCleanCountInput] = useState("25");
  const [cleanUserId, setCleanUserId] = useState("");
  const [cleanAllConfirm, setCleanAllConfirm] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [typingUsers, setTypingUsers] = useState<
    Record<string, { displayName: string; expiresAt: number }>
  >({});
  const [livePeerReadAt, setLivePeerReadAt] = useState<string | null>(propPeerLastReadAt ?? null);
  const hasConversationUploads = useHasConversationUploads(conversationId);
  const livePeerPresence = useUserPresence(peerUser?.id);
  const effectivePeerPresence = livePeerPresence ?? peerPresence;

  const listRef = useRef<HTMLDivElement>(null);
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
  const isNearBottomRef = useRef(true);
  const pendingScrollRef = useRef<{
    type: "prepend";
    prevScrollHeight: number;
    prevScrollTop: number;
  } | null>(null);
  const pendingJumpIdRef = useRef<string | null>(null);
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
  const recEventRef = useRef(onRecordingEvent);
  recEventRef.current = onRecordingEvent;
  const agentEventRef = useRef(onAgentStatusEvent);
  agentEventRef.current = onAgentStatusEvent;

  const loadPinned = useCallback(() => {
    api
      .listMessages(token, conversationId, { pinnedOnly: true, limit: 200 })
      .then((res) => setPinnedState(sortPinned(res.messages)))
      .catch(() => {});
  }, [token, conversationId]);
  const loadScheduled = useCallback(() => {
    if (isEmployeeRef.current)
      api
        .listScheduledMessages(token, conversationId)
        .then((res) => setScheduledMsgs(res.scheduledMessages))
        .catch(() => {});
  }, [token, conversationId]);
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
          return sortPinned(
            prev
              .map((m) => (m.id === p.messageId ? patchPin(m) : m))
              .filter((m) => Boolean(m.pinnedAt || m.personalPinnedAt)),
          );
        if (p.pinnedAt !== null) {
          const hit = messagesRef.current.find((m) => m.id === p.messageId);
          if (hit) return sortPinned([...prev, patchPin(hit)]);
          refetch = true;
        }
        return prev;
      });
      if (refetch) loadPinned();
    },
    onExtraSocketSetup: (socket, _refresh) => {
      const onTyping: ServerToClientEvents["conversation:typing"] = (p) => {
        if (p.conversationId !== conversationId || p.userId === myIdRef.current) return;
        setTypingUsers((prev) => {
          if (!p.isTyping) {
            if (!(p.userId in prev)) return prev;
            const n = { ...prev };
            delete n[p.userId];
            return n;
          }
          return {
            ...prev,
            [p.userId]: { displayName: p.displayName, expiresAt: Date.now() + 4500 },
          };
        });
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
  const scopeKey = `${conversationId}:`;
  const isLoaded = loadedKey === scopeKey;
  const patchAllLists = useCallback(
    (fn: (m: ChatMessageDTO) => ChatMessageDTO) => {
      setMessages((p) => p.map(fn));
      setPinnedState((p) => p.map(fn));
    },
    [setMessages],
  );

  useEffect(() => {
    setPinnedState([]);
    setHasMoreNewer(false);
    setNewerCursor(null);
    setLoadingNewer(false);
    setUnreadBelow(0);
    animatedIdsRef.current.clear();
    initialScrollDoneRef.current = false;
    isNearBottomRef.current = true;
    pendingScrollRef.current = null;
    pendingJumpIdRef.current = null;
    setShowScrollDown(false);
    setLightboxAtt(null);
    setReplyTo(loadChatDraft(conversationId).replyTo);
    setEditingMsg(null);
    setDeleteTarget(null);
    setForwardTargets([]);
    setOpenPickerId(null);
    setPendingFiles([]);
    setPinDialogMsg(null);
    setPinnedListOpen(false);
    setPinnedFilter("all");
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
    setTypingUsers({});
    lastFetchedQueryRef.current = "";
    activeQueryRef.current = "";
    loadPinned();
    loadScheduled();
  }, [conversationId, loadPinned, loadScheduled]);

  const prevReadConvIdRef = useRef(conversationId);
  useEffect(() => {
    prevReadConvIdRef.current = conversationId;
    setLivePeerReadAt(propPeerLastReadAt ?? null);
  }, [conversationId, propPeerLastReadAt]);

  useEffect(() => {
    if (!canPost) {
      setIsDragging(false);
      setPendingFiles([]);
      setEditingMsg(null);
      dragDepthRef.current = 0;
    }
  }, [canPost]);

  const hasTypers = Object.keys(typingUsers).length > 0;
  useEffect(() => {
    if (!hasTypers) return;
    const t = window.setInterval(() => {
      const now = Date.now();
      setTypingUsers((prev) => {
        const next: typeof prev = {};
        let changed = false;
        for (const [id, v] of Object.entries(prev)) {
          if (v.expiresAt > now) next[id] = v;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [hasTypers]);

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
        .listMessages(token, conversationId, trimmed ? { q: trimmed } : { limit: 100 })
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
    if (!openPickerId) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        !t.closest('[data-testid="reaction-picker-popover"]') &&
        !t.closest('[data-testid="react-picker-btn"]')
      )
        setOpenPickerId(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [openPickerId]);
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
  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = listRef.current;
    if (!el) return;
    if (behavior === "smooth") el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    else el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setShowScrollDown(false);
  }, []);
  const handleLoadOlder = useCallback(async () => {
    if (activeQueryRef.current) return;
    const el = listRef.current;
    if (el)
      pendingScrollRef.current = {
        type: "prepend",
        prevScrollHeight: el.scrollHeight,
        prevScrollTop: el.scrollTop,
      };
    const res = await loadOlder();
    if (!res?.messages.length) pendingScrollRef.current = null;
  }, [loadOlder]);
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
        after: newerCursorRef.current,
        limit: 100,
      });
      const still = Boolean(res.hasMore);
      setHasMoreNewer(still);
      setNewerCursor(res.nextCursor ?? null);
      if (!still) setShowScrollDown(false);
      if (res.messages.length) setMessages((p) => mergeMessagesChronological(p, res.messages));
    } catch {
      /* ignore */
    } finally {
      loadingNewerRef.current = false;
      setLoadingNewer(false);
    }
  }, [token, conversationId, setMessages]);
  const reloadLatest = useCallback(async () => {
    try {
      const res = await api.listMessages(token, conversationId, { limit: 100 });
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
    lastLayoutMessagesRef.current = messages;
    const el = listRef.current;
    if (pendingScrollRef.current && el) {
      const adj = pendingScrollRef.current;
      pendingScrollRef.current = null;
      el.scrollTop = adj.prevScrollTop + (el.scrollHeight - adj.prevScrollHeight);
      return;
    }
    if (pendingJumpIdRef.current && el) {
      const target = el.querySelector<HTMLElement>(
        `[data-message-id="${pendingJumpIdRef.current}"]`,
      );
      if (target) {
        const id = pendingJumpIdRef.current;
        pendingJumpIdRef.current = null;
        initialScrollDoneRef.current = true;
        isNearBottomRef.current = false;
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        triggerHighlight(id);
        return;
      }
    }
    if (searchQuery.trim() || !isLoaded) return;
    if (!initialScrollDoneRef.current) {
      initialScrollDoneRef.current = true;
      scrollToBottom("auto");
      const raf = requestAnimationFrame(() => scrollToBottom("auto"));
      const t = window.setTimeout(() => {
        if (isNearBottomRef.current && !pendingJumpIdRef.current) scrollToBottom("auto");
      }, 150);
      return () => {
        cancelAnimationFrame(raf);
        window.clearTimeout(t);
      };
    }
    if (!hasMoreNewerRef.current && isNearBottomRef.current) scrollToBottom("smooth");
  }, [messages, isLoaded, searchQuery, scrollToBottom, triggerHighlight]);

  const jumpToMessage = useCallback(
    async (id: string) => {
      if (!id) return;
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
        pendingJumpIdRef.current = null;
        setError(err instanceof Error ? err.message : "Сообщение не найдено");
      }
    },
    [
      token,
      conversationId,
      scopeKey,
      setMessages,
      setHasMoreOlder,
      setOlderCursor,
      setLoadedKey,
      setError,
      triggerHighlight,
    ],
  );

  useEffect(() => {
    if (initialJumpMessageId && isLoaded) {
      onJumpHandled?.();
      void jumpToMessage(initialJumpMessageId);
    }
  }, [initialJumpMessageId, isLoaded, jumpToMessage, onJumpHandled]);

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
  const activeEditingMsg = editingMsg?.conversationId === conversationId ? editingMsg : null;
  const pinnedMessages = useMemo(() => sortPinned(pinnedState), [pinnedState]);
  useEffect(() => {
    if (activePinnedIdx >= pinnedMessages.length) setActivePinnedIdx(0);
  }, [pinnedMessages.length, activePinnedIdx]);
  const activePinned =
    pinnedMessages.length > 0 ? pinnedMessages[activePinnedIdx % pinnedMessages.length]! : null;
  const filteredPinned = useMemo(
    () =>
      pinnedFilter === "global"
        ? pinnedMessages.filter((m) => Boolean(m.pinnedAt))
        : pinnedFilter === "self"
          ? pinnedMessages.filter((m) => Boolean(m.personalPinnedAt))
          : pinnedMessages,
    [pinnedMessages, pinnedFilter],
  );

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
    [reloadLatest, setMessages],
  );
  const runSendAction = useCallback(
    async (fn: () => Promise<void>, fallbackErr: string): Promise<boolean> => {
      if (!canPost || sending || uploading) return false;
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
    [canPost, sending, uploading, setError],
  );

  const handleSendMessage = useCallback(
    (text: string) =>
      runSendAction(async () => {
        await appendOwnMessage(
          (
            await api.sendMessage(token, conversationId, text, {
              replyToId: replyToRef.current?.id,
            })
          ).message,
        );
        setReplyTo(null);
      }, "Не удалось отправить сообщение"),
    [runSendAction, token, conversationId, appendOwnMessage],
  );
  const handleSaveEdit = useCallback(
    (id: string, text: string) =>
      runSendAction(async () => {
        const res = await api.editMessage(token, conversationId, id, text);
        patchAllLists((m) => (m.id === res.message.id ? res.message : m));
        setEditingMsg(null);
      }, "Не удалось сохранить изменения"),
    [runSendAction, token, conversationId, patchAllLists],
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
    [token, conversationId, appendOwnMessage, setError],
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
          sortPinned(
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
  const typingText = useMemo(
    () => formatTyping(Object.values(typingUsers).map((u) => u.displayName)),
    [typingUsers],
  );
  const headerSubtitleText =
    typingText ||
    (effectivePeerPresence ? formatPresenceSubtitle(effectivePeerPresence, subtitle) : subtitle);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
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
    (m: ChatMessageDTO) => {
      if (!canPost) return;
      setEditingMsg(null);
      setReplyTo({ id: m.id, senderName: m.senderName, content: m.content, type: m.type });
      composerRef.current?.focus();
    },
    [canPost],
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
      if (!canPost || m.type !== "text" || m.deletedAt) return;
      setReplyTo(null);
      setEditingMsg(m);
      composerRef.current?.focus();
    },
    [canPost],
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
  }, [scrollToBottom]);
  const handleScrollList = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = listRef.current;
      if (!el) return;
      const distBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      const nearBottom = distBottom <= 140 && !hasMoreNewerRef.current;
      isNearBottomRef.current = nearBottom;
      const shouldShow = distBottom > 240 || hasMoreNewerRef.current;
      setShowScrollDown((prev) => (prev === shouldShow ? prev : shouldShow));
      if (nearBottom && unreadBelowRef.current > 0) setUnreadBelow(0);
      if (el.scrollTop < 120) void handleLoadOlder();
      if (distBottom < 120) void handleLoadNewer();
    });
  }, [handleLoadOlder, handleLoadNewer]);

  return (
    <section
      aria-label="Окно чата"
      className={`relative flex h-full flex-col border-l border-line bg-canvas transition-colors ${canPost && isDragging ? "ring-2 ring-inset ring-sky-500/80" : ""}`}
      onDragEnter={(e: DragEvent<HTMLElement>) => {
        if (!canPost) return;
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current++;
        if (e.dataTransfer.types.includes("Files")) setIsDragging(true);
      }}
      onDragOver={(e: DragEvent<HTMLElement>) => {
        if (canPost) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDragLeave={(e: DragEvent<HTMLElement>) => {
        if (!canPost) return;
        e.preventDefault();
        e.stopPropagation();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsDragging(false);
      }}
      onDrop={(e: DragEvent<HTMLElement>) => {
        if (!canPost) return;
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
      {canPost && isDragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-canvas/80 backdrop-blur-xs">
          <div className="rounded-2xl border border-dashed border-sky-400/70 bg-surface/95 px-6 py-4 text-sm font-medium text-sky-200 shadow-2xl">
            Отпустите файл для отправки в чат
          </div>
        </div>
      )}

      {!hideHeader ? (
        <div className="flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-2.5 sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
            {onMobileBack && (
              <button
                type="button"
                data-testid="mobile-chat-back-btn"
                onClick={onMobileBack}
                aria-label="Назад к списку чатов"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-secondary hover:bg-tint-strong hover:text-fg transition md:hidden"
              >
                <ArrowLeft className="h-4.5 w-4.5" />
              </button>
            )}
            {conversationType === "group" || conversationType === "channel" ? (
              <button
                type="button"
                data-testid="chat-header-info-btn"
                onClick={() => onOpenConversationInfo?.()}
                title={
                  conversationType === "channel"
                    ? "Информация и настройки канала"
                    : "Информация и настройки группы"
                }
                className="-mx-1 flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-0.5 text-left hover:bg-tint transition sm:gap-2.5"
              >
                <div className="relative shrink-0">
                  {conversationAvatarUrl ? (
                    <img
                      src={conversationAvatarUrl}
                      alt={title}
                      loading="lazy"
                      decoding="async"
                      data-testid="chat-header-conv-avatar"
                      className="h-8 w-8 rounded-full object-cover ring-1 ring-line-strong"
                    />
                  ) : (
                    <div
                      className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white ${getAvatarGradient(title)}`}
                    >
                      {conversationType === "channel" ? (
                        isBroadcast ? (
                          <Megaphone className="h-4 w-4" />
                        ) : (
                          <Hash className="h-4 w-4" />
                        )
                      ) : (
                        <Users className="h-4 w-4" />
                      )}
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-sm font-semibold leading-tight text-fg">{title}</h3>
                  <p
                    data-testid="chat-header-subtitle"
                    className={`mt-0.5 truncate text-[11px] leading-tight ${typingText ? "font-medium text-accent" : "text-fg-muted"}`}
                  >
                    {headerSubtitleText}
                  </p>
                </div>
              </button>
            ) : (
              <>
                <div className="relative shrink-0">
                  {conversationType === "dm" && peerUser ? (
                    <button
                      type="button"
                      data-testid="chat-header-peer-avatar-btn"
                      onClick={() => onOpenUserProfile?.(peerUser.id)}
                      title={`Открыть профиль: ${peerUser.displayName}`}
                      className="rounded-full focus:outline-none focus:ring-2 focus:ring-sky-400/60"
                    >
                      <UserAvatar
                        displayName={peerUser.displayName}
                        avatarUrl={peerUser.avatarUrl}
                        size="md"
                        testId="chat-header-peer-avatar"
                      />
                    </button>
                  ) : (
                    <div
                      className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white ${getAvatarGradient(title)}`}
                    >
                      {getInitials(title)}
                    </div>
                  )}
                  {effectivePeerPresence && effectivePeerPresence.status !== "offline" && (
                    <span
                      data-testid="chat-header-presence-dot"
                      title={effectivePeerPresence.status === "in_call" ? "В звонке" : "В сети"}
                      className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface ${effectivePeerPresence.status === "in_call" ? "bg-accent" : "bg-emerald-500"}`}
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {conversationType === "dm" && peerUser && onOpenUserProfile ? (
                      <button
                        type="button"
                        data-testid="chat-header-peer-name-btn"
                        onClick={() => onOpenUserProfile(peerUser.id)}
                        className="truncate text-left text-sm font-semibold leading-tight text-fg hover:underline"
                      >
                        {title}
                      </button>
                    ) : (
                      <h3 className="truncate text-sm font-semibold leading-tight text-fg">
                        {title}
                      </h3>
                    )}
                    {conversationType === "dm" && peerUser?.statusEmoji && (
                      <StatusEmojiBadge
                        emoji={peerUser.statusEmoji}
                        statusText={peerUser.statusText}
                        className="text-sm"
                        testId="chat-header-status-emoji"
                      />
                    )}
                  </div>
                  <p
                    data-testid="chat-header-subtitle"
                    className={`mt-0.5 truncate text-[11px] leading-tight ${typingText || effectivePeerPresence?.status === "in_call" ? "font-medium text-accent" : effectivePeerPresence?.status === "online" ? "text-emerald-400" : "text-fg-muted"}`}
                  >
                    {typingText
                      ? typingText
                      : conversationType === "dm" && peerUser?.statusText
                        ? `${headerSubtitleText} · ${peerUser.statusText}`
                        : headerSubtitleText}
                  </p>
                </div>
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            {headerActions}
            {canModerate && (
              <button
                type="button"
                data-testid="clean-messages-btn"
                onClick={() => {
                  setCleanAllConfirm(false);
                  setCleanOpen(true);
                }}
                title="Чистка сообщений"
                aria-label="Чистка сообщений"
                className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${selectionMode || cleanOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
              >
                <Eraser className="h-4 w-4" />
                <span className="hidden lg:inline">Чистка</span>
              </button>
            )}
            <button
              type="button"
              data-testid="chat-shared-media-btn"
              onClick={() => setMediaDrawerOpen((v) => !v)}
              title="Медиа, файлы и ссылки"
              aria-label="Медиа, файлы и ссылки"
              className={`hidden h-8 w-8 items-center justify-center rounded-lg transition-colors sm:inline-flex ${mediaDrawerOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
            >
              <PanelRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="chat-search-toggle"
              onClick={() =>
                setSearchOpen((p) => {
                  if (p) setSearchQuery("");
                  return !p;
                })
              }
              title={searchOpen ? "Скрыть поиск" : "Поиск по сообщениям"}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${searchOpen ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
            >
              <Search className="h-4 w-4" />
            </button>
          </div>
        </div>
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
              placeholder="Поиск по сообщениям..."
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

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {activePinned && (
            <div
              data-testid="pinned-bar"
              className="sticky top-0 z-10 flex w-full items-center gap-2 border-b border-line bg-surface/95 px-3 py-2 backdrop-blur-xs"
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
                      className={`rounded-full px-1.5 py-0.25 text-[10px] font-medium ${activePinned.pinnedAt ? "bg-sky-500/20 text-sky-300" : "bg-amber-500/20 text-amber-300"}`}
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

          <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              ref={listRef}
              data-testid="chat-message-list"
              onScroll={handleScrollList}
              className="tg-chat-bg lsm-scroll flex-1 overflow-y-auto px-3 py-4 sm:px-6"
            >
              <MessageFeedList
                messages={messages}
                conversationId={conversationId}
                uploadHidden={Boolean(searchQuery.trim())}
                scrollContainerRef={listRef}
                token={token}
                currentUserId={currentUserId}
                currentUserName={currentUserName}
                usersById={usersById}
                isEmployee={isEmployee}
                canPost={canPost}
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
                emptyOrLoading={
                  !isLoaded && !error ? (
                    <ChatMessagesSkeleton />
                  ) : messages.length === 0 && !hasConversationUploads && !error ? (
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
                        title={searchQuery.trim() ? "Совпадений не найдено" : "Сообщений пока нет"}
                        description={
                          searchQuery.trim()
                            ? "Попробуйте изменить или сбросить поисковый запрос."
                            : canPost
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
                        <span>Загрузка...</span>
                      </>
                    ) : (
                      <span>Загрузить более новые сообщения</span>
                    )}
                  </button>
                </div>
              )}
            </div>
            {showScrollDown && (
              <button
                type="button"
                data-testid="chat-scroll-to-bottom-btn"
                onClick={() => {
                  setUnreadBelow(0);
                  if (hasMoreNewerRef.current) void reloadLatest();
                  else scrollToBottom("smooth");
                }}
                title="Прокрутить вниз"
                aria-label="Прокрутить вниз"
                className="absolute bottom-4 right-4 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface/95 text-fg shadow-lg backdrop-blur-sm hover:bg-surface-elevated transition-all"
              >
                {unreadBelow > 0 && (
                  <span className="absolute -right-1 -top-2 inline-flex min-w-[20px] items-center justify-center rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow">
                    {unreadBelow > 99 ? "99+" : unreadBelow}
                  </span>
                )}
                <ChevronDown className="h-5 w-5" />
              </button>
            )}
          </div>

          <ConversationUploadQueueBar currentConversationId={conversationId} />
          {selectionMode && canModerate && (
            <div
              data-testid="selection-clean-bar"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-elevated px-4 py-2.5 text-xs"
            >
              <span className="font-medium text-fg">
                Выбрано сообщений: <strong className="text-accent">{selectedIds.length}</strong>
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="clean-selected-cancel-btn"
                  disabled={cleaning}
                  onClick={() => {
                    setSelectionMode(false);
                    setSelectedIds([]);
                  }}
                >
                  Отмена
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  data-testid="clean-selected-submit-btn"
                  loading={cleaning}
                  disabled={selectedIds.length === 0}
                  onClick={() =>
                    void handleCleanMessages({ mode: "selected", messageIds: selectedIds })
                  }
                >
                  Удалить выбранные ({selectedIds.length})
                </Button>
              </div>
            </div>
          )}

          <MessageComposer
            ref={composerRef}
            conversationId={conversationId}
            token={token}
            isEmployee={isEmployee}
            canPost={canPost}
            readOnlyReason={readOnlyReason}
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
              if (canPost && f.length) {
                setCaptionSeed(txt);
                setPendingFiles((p) => [...p, ...f].slice(0, 10));
              }
            }}
            onOpenScheduleModal={(txt) => setSchedulePreview(txt)}
            onOpenScheduledDrawer={() => setScheduledOpen(true)}
            onOpenPollModal={() => setPollOpen(true)}
            onRequestEditLastOwn={() => {
              if (!canPost || !currentUserId) return;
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

      {pendingFiles.length > 0 && (
        <Suspense fallback={null}>
          <AttachmentComposerModal
            files={pendingFiles}
            initialCaption={captionSeed}
            submitting={false}
            onAddFiles={(extra) => setPendingFiles((p) => [...p, ...extra].slice(0, 10))}
            onRemoveFile={(idx) => setPendingFiles((p) => p.filter((_, i) => i !== idx))}
            onClose={() => setPendingFiles([])}
            onSend={({
              caption,
              photoQuality,
            }: {
              caption: string;
              photoQuality: PhotoUploadQuality;
            }) => {
              if (!canPost || !pendingFiles.length) return;
              const rp = replyTo
                ? {
                    id: replyTo.id,
                    senderName: replyTo.senderName,
                    content: replyTo.content,
                    type: replyTo.type,
                  }
                : null;
              const filesToSend = pendingFiles;
              setPendingFiles([]);
              setReplyTo(null);
              composerRef.current?.clearAfterSend();
              enqueueFiles(filesToSend, photoQuality, caption.trim() || undefined, rp);
              isNearBottomRef.current = true;
              requestAnimationFrame(() => scrollToBottom("smooth"));
            }}
          />
        </Suspense>
      )}
      {pollOpen && (
        <Suspense fallback={null}>
          <CreatePollModal
            open
            onClose={() => setPollOpen(false)}
            onCreatePoll={async (body) => {
              setError(null);
              await appendOwnMessage((await api.createPoll(token, conversationId, body)).message);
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

      <Modal
        open={Boolean(pinDialogMsg)}
        onClose={() => setPinDialogMsg(null)}
        size="sm"
        testId="pin-scope-dialog"
        title="Закрепление сообщения"
        icon={<Pin className="h-4 w-4" />}
        bodyClassName="space-y-3 p-4"
      >
        {pinDialogMsg && (
          <>
            <div className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs">
              <div className="font-medium text-sky-300">{pinDialogMsg.senderName}</div>
              <div className="mt-0.5 line-clamp-2 text-fg-secondary">
                {formatMessagePreview(pinDialogMsg.type, pinDialogMsg.content)}
              </div>
            </div>
            {(["all", "self"] as PinScope[])
              .filter((s) => s === "self" || canPost)
              .map((scope) => {
                const isPinned =
                  scope === "all"
                    ? Boolean(pinDialogMsg.pinnedAt)
                    : Boolean(pinDialogMsg.personalPinnedAt);
                const Icon = isPinned ? PinOff : scope === "all" ? Users : User;
                return (
                  <button
                    key={scope}
                    type="button"
                    data-testid={
                      scope === "all"
                        ? isPinned
                          ? "unpin-for-all-btn"
                          : "pin-for-all-btn"
                        : isPinned
                          ? "unpin-for-self-btn"
                          : "pin-for-self-btn"
                    }
                    onClick={() => void handleTogglePin(pinDialogMsg, !isPinned, scope)}
                    className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${isPinned ? (scope === "all" ? "border-red-500/30 bg-red-500/10 text-red-200 hover:bg-red-500/20" : "border-amber-500/35 bg-amber-500/10 text-amber-100 hover:bg-amber-500/20") : scope === "all" ? "border-sky-500/30 bg-sky-500/10 text-sky-100 hover:bg-sky-500/20" : "border-line bg-tint text-fg hover:bg-tint-strong"}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold">
                        {scope === "all"
                          ? isPinned
                            ? "Открепить для всех"
                            : "Закрепить для всех"
                          : isPinned
                            ? "Открепить только у себя"
                            : "Закрепить только для себя"}
                      </div>
                      <div className="text-[11px] text-fg-muted">
                        {scope === "all"
                          ? isPinned
                            ? "Уберёт закрепление у всех участников чата"
                            : "Будет видно всем участникам этого чата"
                          : isPinned
                            ? "Уберёт сообщение из ваших личных закреплений"
                            : "Личная закладка — видна только вам"}
                      </div>
                    </div>
                  </button>
                );
              })}
          </>
        )}
      </Modal>

      <Modal
        open={pinnedListOpen}
        onClose={() => setPinnedListOpen(false)}
        testId="pinned-messages-drawer"
        title={`Закреплённые сообщения (${pinnedMessages.length})`}
        icon={<Pin className="h-4 w-4" />}
        bodyClassName="flex flex-col min-h-0 overflow-hidden"
      >
        <div className="flex items-center gap-1.5 border-b border-line px-4 py-2 shrink-0">
          {(
            [
              { id: "all", label: `Все (${pinnedMessages.length})` },
              {
                id: "global",
                label: `Для всех (${pinnedMessages.filter((m) => Boolean(m.pinnedAt)).length})`,
              },
              {
                id: "self",
                label: `Для меня (${pinnedMessages.filter((m) => Boolean(m.personalPinnedAt)).length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`pinned-filter-${tab.id}`}
              onClick={() => setPinnedFilter(tab.id)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${pinnedFilter === tab.id ? "bg-sky-500/20 text-sky-300" : "bg-tint text-fg-muted hover:bg-tint-strong hover:text-fg"}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="lsm-scroll flex-1 space-y-2 overflow-y-auto p-3">
          {filteredPinned.length === 0 ? (
            <div className="py-8 text-center text-xs text-fg-muted">
              В этой категории нет закреплённых сообщений.
            </div>
          ) : (
            filteredPinned.map((pm) => (
              <div
                key={pm.id}
                data-testid="pinned-drawer-item"
                className="rounded-xl border border-line bg-canvas p-3 hover:border-line-strong"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedListOpen(false);
                      void jumpToMessage(pm.id);
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-semibold text-sky-300">{pm.senderName}</span>
                      <span className="text-[10px] text-fg-dim">
                        {formatTimeHHMM(pm.createdAt)}
                      </span>
                      {pm.pinnedAt && (
                        <span className="rounded-full bg-sky-500/20 px-1.5 py-0.25 text-[10px] font-medium text-sky-300">
                          Для всех
                        </span>
                      )}
                      {pm.personalPinnedAt && (
                        <span className="rounded-full bg-amber-500/20 px-1.5 py-0.25 text-[10px] font-medium text-amber-300">
                          Для меня
                        </span>
                      )}
                    </div>
                    <div className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-xs text-fg-secondary">
                      {formatMessagePreview(pm.type, pm.content)}
                    </div>
                  </button>
                  {isEmployee && (
                    <div className="flex shrink-0 flex-col gap-1">
                      {pm.pinnedAt && canPost && (
                        <button
                          type="button"
                          onClick={() => void handleTogglePin(pm, false, "all")}
                          title="Открепить для всех"
                          className="inline-flex items-center gap-1 rounded-lg border border-line bg-tint px-2 py-1 text-[10px] text-fg-secondary hover:bg-red-500/20 hover:text-red-200"
                        >
                          <PinOff className="h-3 w-3" />
                          Все
                        </button>
                      )}
                      {pm.personalPinnedAt && (
                        <button
                          type="button"
                          onClick={() => void handleTogglePin(pm, false, "self")}
                          title="Открепить у себя"
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-200 hover:bg-amber-500/20"
                        >
                          <PinOff className="h-3 w-3" />
                          Себя
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>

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
              if (!trimmed || !canPost || !isEmployee || scheduling) return;
              setScheduling(true);
              setError(null);
              try {
                const res = await api.createScheduledMessage(token, conversationId, {
                  content: trimmed,
                  scheduledFor: iso,
                  replyToId: replyTo?.id,
                });
                setScheduledMsgs((p) =>
                  [...p, res.scheduledMessage].sort(
                    (a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor),
                  ),
                );
                setSchedulePreview(null);
                setReplyTo(null);
                composerRef.current?.clearAfterSend();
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
                        await appendOwnMessage(res.message);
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
    </section>
  );
}
