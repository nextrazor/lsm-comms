import {
  type ChatFolderConversationType,
  type ChatFolderDTO,
  type ChatFolderIcon,
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  type MemberRole,
  type MuteConversationMemberInput,
  type PublicUser,
  stripMarkdownForPreview,
  type UserNotificationItem,
} from "@lsm/shared/client";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import type { WorkspaceToastItem } from "../components/WorkspaceToastStack";
import { acquireSharedSocket, retainSharedRoom } from "../lib/sharedSocket";
import { doesConversationMatchFolder } from "../lib/uiHelpers";
import { clearWorkspaceLiveStore, setAllPresences } from "../lib/workspaceLiveStore";

export interface MessageNotificationToast {
  id: string;
  conversationId: string;
  conversationTitle: string;
  senderName: string;
  preview: string;
  createdAt: string;
}

export function isConversationMuted(conv: ConversationSummaryDTO | undefined | null): boolean {
  if (!conv?.mutedUntil) return false;
  const ts = Date.parse(conv.mutedUntil);
  return Number.isFinite(ts) && ts > Date.now();
}

export function formatLastMessageSnippet(conv: ConversationSummaryDTO): string {
  const last = conv.lastMessage;
  if (!last) return "Нет сообщений";
  const clean = () => stripMarkdownForPreview(last.content);
  switch (last.type) {
    case "sticker":
      return `${last.senderName}: Стикер`;
    case "gif":
      return `${last.senderName}: GIF`;
    case "voice":
      return `${last.senderName}: Голосовое сообщение`;
    case "poll":
      return `${last.senderName}: ${clean() ? `📊 ${clean()}` : "📊 Опрос"}`;
    case "media":
    case "file":
      return `${last.senderName}: ${clean() || "Файл"}`;
    case "call_log":
    case "system":
      return clean();
    default:
      return `${last.senderName}: ${clean()}`;
  }
}

export function useMessengerDomain(opts: {
  token: string | null;
  user: PublicUser | null;
  setUser: Dispatch<SetStateAction<PublicUser | null>>;
  isExternalUser: boolean;
  effectiveNav: string;
  activeCall: unknown;
  activeCallRef: MutableRefObject<unknown>;
  isCallMinimized: boolean;
  isCallMinimizedRef: MutableRefObject<boolean>;
  mobileDetailOpen: boolean;
  setActiveNav: (nav: "chats" | "contacts" | "meetings" | "calendar" | "mail" | "admin") => void;
  setMobileDetailOpen: Dispatch<SetStateAction<boolean>>;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
  pushToast: (t: Omit<WorkspaceToastItem, "id"> & { id?: string }) => string;
  startDirectCall: (conversationId: string) => Promise<void>;
  sidebarSearch: string;
  soundEnabled: boolean;
  setSoundEnabled: Dispatch<SetStateAction<boolean>>;
  soundStorageKey: string;
}) {
  const {
    token,
    user,
    setUser,
    isExternalUser,
    effectiveNav,
    activeCall,
    activeCallRef,
    isCallMinimized,
    isCallMinimizedRef,
    mobileDetailOpen,
    setActiveNav,
    setMobileDetailOpen,
    setWorkspaceError,
    pushToast,
    startDirectCall,
    sidebarSearch,
    soundEnabled,
    setSoundEnabled,
    soundStorageKey,
  } = opts;

  const [conversations, setConversations] = useState<ConversationSummaryDTO[]>([]);
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const [chatFolders, setChatFolders] = useState<ChatFolderDTO[]>([]);
  const [activeFolderId, setActiveFolderId] = useState("all");
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<ChatFolderDTO | null>(null);
  const [assignFoldersConv, setAssignFoldersConv] = useState<ConversationSummaryDTO | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [pinBusyId, setPinBusyId] = useState<string | null>(null);
  const [pinReorderMode, setPinReorderMode] = useState(false);
  const [draggingPinnedId, setDraggingPinnedId] = useState<string | null>(null);
  const [dragOverPinnedId, setDragOverPinnedId] = useState<string | null>(null);
  const [discoverChannels, setDiscoverChannels] = useState<ConversationSummaryDTO[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const selectedConversationIdRef = useRef(selectedConversationId);
  selectedConversationIdRef.current = selectedConversationId;
  const [selectedMembers, setSelectedMembers] = useState<ConversationMemberDTO[]>([]);

  const [directoryUsers, setDirectoryUsers] = useState<PublicUser[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [contactsSearch, setContactsSearch] = useState("");
  const [contactsTagFilter, setContactsTagFilter] = useState<string | null>(null);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactBusyUserId, setContactBusyUserId] = useState<string | null>(null);
  const [viewingProfileUser, setViewingProfileUser] = useState<PublicUser | null>(null);

  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsMarkingRead, setNotificationsMarkingRead] = useState(false);
  const [messageToasts, setMessageToasts] = useState<MessageNotificationToast[]>([]);

  const [newDmOpen, setNewDmOpen] = useState(false);
  const [externalInviteOpen, setExternalInviteOpen] = useState(false);
  const [newGroupOrChannelMode, setNewGroupOrChannelMode] = useState<"group" | "channel" | null>(
    null,
  );
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [membersModalOpen, setMembersModalOpen] = useState(false);
  const [conversationInfoOpen, setConversationInfoOpen] = useState(false);
  const [pendingJumpTarget, setPendingJumpTarget] = useState<{
    conversationId: string;
    messageId: string;
  } | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [joiningChannelId, setJoiningChannelId] = useState<string | null>(null);
  const [archiveExpanded, setArchiveExpanded] = useState(false);
  const [prefBusyId, setPrefBusyId] = useState<string | null>(null);

  const countedNotifyMsgIdsRef = useRef<Set<string>>(new Set());
  const pendingNotifyByConvRef = useRef<
    Map<
      string,
      {
        messageId: string;
        senderName: string;
        content: string;
        createdAt: string;
        expiresAt: number;
      }
    >
  >(new Map());
  const skipAutoReadConvIdRef = useRef<string | null>(null);

  const messengerConversations = useMemo(
    () =>
      conversations.filter(
        (c) => c.type !== "meeting" && (!isExternalUser || c.type !== "channel"),
      ),
    [conversations, isExternalUser],
  );
  const activeFolder = useMemo(
    () =>
      activeFolderId === "all" ? null : (chatFolders.find((f) => f.id === activeFolderId) ?? null),
    [activeFolderId, chatFolders],
  );
  useEffect(() => {
    if (activeFolderId !== "all" && !chatFolders.some((f) => f.id === activeFolderId))
      setActiveFolderId("all");
  }, [activeFolderId, chatFolders]);

  const { folderCounts, folderUnreadCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    const unread = new Map<string, number>();
    for (const f of chatFolders) {
      const matched = messengerConversations.filter((c) => doesConversationMatchFolder(c, f));
      counts.set(f.id, matched.length);
      unread.set(
        f.id,
        matched.reduce((acc, c) => acc + (c.unreadCount || 0), 0),
      );
    }
    return { folderCounts: counts, folderUnreadCounts: unread };
  }, [chatFolders, messengerConversations]);

  const totalUnreadMessages = useMemo(
    () =>
      messengerConversations.reduce(
        (acc, c) =>
          c.isArchived
            ? acc
            : (c.unreadCount || 0) > 0
              ? acc + c.unreadCount
              : c.markedUnread
                ? acc + 1
                : acc,
        0,
      ),
    [messengerConversations],
  );

  const normalizedSidebarSearch = sidebarSearch.trim().toLowerCase();
  const filteredMessengerConversations = useMemo(() => {
    const inFolder = activeFolder
      ? messengerConversations.filter((c) => doesConversationMatchFolder(c, activeFolder))
      : messengerConversations;
    return !normalizedSidebarSearch
      ? inFolder
      : inFolder.filter(
          (c) =>
            c.title.toLowerCase().includes(normalizedSidebarSearch) ||
            formatLastMessageSnippet(c).toLowerCase().includes(normalizedSidebarSearch),
        );
  }, [messengerConversations, activeFolder, normalizedSidebarSearch]);

  const activeInView = useMemo(
    () => filteredMessengerConversations.filter((c) => !c.isArchived),
    [filteredMessengerConversations],
  );
  const archivedInView = useMemo(
    () => filteredMessengerConversations.filter((c) => Boolean(c.isArchived)),
    [filteredMessengerConversations],
  );
  const pinnedInView = useMemo(() => activeInView.filter((c) => c.isPinned), [activeInView]);
  const unpinnedInView = useMemo(() => activeInView.filter((c) => !c.isPinned), [activeInView]);
  useEffect(() => {
    if (pinnedInView.length < 2 && pinReorderMode) setPinReorderMode(false);
  }, [pinnedInView.length, pinReorderMode]);

  const selectedConversation = useMemo(
    () =>
      !selectedConversationId
        ? null
        : (conversations.find((c) => c.id === selectedConversationId) ?? null),
    [conversations, selectedConversationId],
  );
  const selectedUnread = selectedConversation?.unreadCount ?? 0;
  const selectedMarkedUnread = Boolean(selectedConversation?.markedUnread);

  const refreshConversations = useCallback(async (authToken: string) => {
    try {
      const res = await api.listConversations(authToken);
      const now = Date.now();
      setConversations((prev) => {
        const prevMap = new Map(prev.map((i) => [i.id, i]));
        return res.conversations.map((sc) => {
          const pending = pendingNotifyByConvRef.current.get(sc.id);
          if (!pending) return sc;
          if (pending.expiresAt < now) {
            pendingNotifyByConvRef.current.delete(sc.id);
            return sc;
          }
          const serverTs = sc.lastMessage?.createdAt ? Date.parse(sc.lastMessage.createdAt) : 0;
          const pendingTs = Date.parse(pending.createdAt);
          if (
            sc.lastMessage?.id === pending.messageId ||
            (Number.isFinite(serverTs) && Number.isFinite(pendingTs) && serverTs >= pendingTs)
          ) {
            pendingNotifyByConvRef.current.delete(sc.id);
            return sc;
          }
          const pc = prevMap.get(sc.id);
          return {
            ...sc,
            unreadCount: Math.max(sc.unreadCount || 0, pc?.unreadCount || 0),
            lastMessage: pc?.lastMessage ?? sc.lastMessage,
          };
        });
      });
    } catch {
      /* ignore */
    }
  }, []);

  const refreshPresences = useCallback(async (authToken: string) => {
    try {
      const res = await api.getUsersPresence(authToken);
      setAllPresences(res.presences);
    } catch {
      /* ignore */
    }
  }, []);

  const refreshChatFolders = useCallback(async (authToken: string) => {
    try {
      setChatFolders((await api.listChatFolders(authToken)).folders);
    } catch {
      /* ignore */
    }
  }, []);

  const refreshNotifications = useCallback(async (authToken: string) => {
    setNotificationsLoading(true);
    try {
      const res = await api.getNotifications(authToken);
      notificationsRef.current = res.items;
      setNotifications(res.items);
      setUnreadNotificationsCount(res.unreadCount);
    } catch {
      /* ignore */
    } finally {
      setNotificationsLoading(false);
    }
  }, []);

  const refreshMembers = useCallback(async (authToken: string, convId: string) => {
    try {
      setSelectedMembers((await api.listConversationMembers(authToken, convId)).members);
    } catch {
      setSelectedMembers([]);
    }
  }, []);

  const loadDirectoryUsers = useCallback(
    async (authToken: string, o?: { q?: string; tag?: string }) => {
      setContactsLoading(true);
      try {
        const res = await api.listUsers(authToken, o);
        setDirectoryUsers(res.users);
        setAvailableTags(res.availableTags);
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось загрузить список пользователей",
        );
      } finally {
        setContactsLoading(false);
      }
    },
    [setWorkspaceError],
  );

  useEffect(() => {
    if (!token || !user || isExternalUser || effectiveNav !== "contacts") return;
    const trimmed = contactsSearch.trim();
    const timer = window.setTimeout(
      () =>
        void loadDirectoryUsers(token, {
          q: trimmed || undefined,
          tag: contactsTagFilter ?? undefined,
        }),
      trimmed ? 200 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [
    token,
    user,
    isExternalUser,
    effectiveNav,
    contactsSearch,
    contactsTagFilter,
    loadDirectoryUsers,
  ]);

  useEffect(() => {
    if (effectiveNav !== "chats") return;
    const valid = messengerConversations.some((c) => c.id === selectedConversationId);
    const preferred =
      messengerConversations.find((c) => !c.isArchived) ?? messengerConversations[0];
    if (!valid && preferred) setSelectedConversationId(preferred.id);
  }, [effectiveNav, messengerConversations, selectedConversationId]);

  useEffect(() => {
    if (skipAutoReadConvIdRef.current && skipAutoReadConvIdRef.current !== selectedConversationId)
      skipAutoReadConvIdRef.current = null;
  }, [selectedConversationId]);

  const retainedConvRoomsRef = useRef<Map<string, () => void>>(new Map());
  const convRoomsSocketRef = useRef<{
    socket: ReturnType<typeof acquireSharedSocket>["socket"];
    release: () => void;
  } | null>(null);

  useEffect(() => {
    if (!token || !user) {
      for (const rel of retainedConvRoomsRef.current.values()) rel();
      retainedConvRoomsRef.current.clear();
      convRoomsSocketRef.current?.release();
      convRoomsSocketRef.current = null;
      return;
    }
    const handle = acquireSharedSocket(token);
    convRoomsSocketRef.current = handle;
    return () => {
      for (const rel of retainedConvRoomsRef.current.values()) rel();
      retainedConvRoomsRef.current.clear();
      handle.release();
      if (convRoomsSocketRef.current === handle) convRoomsSocketRef.current = null;
    };
  }, [token, user]);

  useEffect(() => {
    const handle = convRoomsSocketRef.current;
    if (!token || !user || !handle) return;
    const targetIds = new Set(messengerConversations.slice(0, 50).map((c) => c.id));
    if (selectedConversationId) targetIds.add(selectedConversationId);
    const activeMap = retainedConvRoomsRef.current;
    for (const [id, rel] of activeMap) {
      if (!targetIds.has(id)) {
        rel();
        activeMap.delete(id);
      }
    }
    for (const id of targetIds) {
      if (!activeMap.has(id)) {
        activeMap.set(
          id,
          retainSharedRoom(handle.socket, "conversation:join", "conversation:leave", id),
        );
      }
    }
  }, [token, user, messengerConversations, selectedConversationId]);

  useEffect(() => {
    if (!token || !user || !selectedConversationId) {
      setSelectedMembers([]);
      return;
    }
    void refreshMembers(token, selectedConversationId);
  }, [token, user, selectedConversationId, refreshMembers]);

  useEffect(() => {
    if (
      !token ||
      !user ||
      effectiveNav !== "chats" ||
      !selectedConversationId ||
      (!selectedUnread && !selectedMarkedUnread) ||
      skipAutoReadConvIdRef.current === selectedConversationId ||
      (activeCall && !isCallMinimized)
    )
      return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 767px)").matches &&
      !mobileDetailOpen
    )
      return;
    const markNow = () => {
      if (
        document.hidden ||
        (activeCallRef.current && !isCallMinimizedRef.current) ||
        skipAutoReadConvIdRef.current === selectedConversationId
      )
        return;
      const conv = conversationsRef.current.find((c) => c.id === selectedConversationId);
      if (!conv || (!conv.unreadCount && !conv.markedUnread)) return;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selectedConversationId ? { ...c, unreadCount: 0, markedUnread: false } : c,
        ),
      );
      void api.markConversationRead(token, selectedConversationId).catch(() => {});
    };
    markNow();
    const onVis = () => {
      if (!document.hidden) markNow();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [
    token,
    user,
    effectiveNav,
    selectedConversationId,
    selectedUnread,
    selectedMarkedUnread,
    activeCall,
    isCallMinimized,
    mobileDetailOpen,
    activeCallRef,
    isCallMinimizedRef,
  ]);

  const usersById = useMemo(() => {
    const map: Record<string, PublicUser> = {};
    if (user) map[user.id] = user;
    for (const u of directoryUsers) map[u.id] = u;
    for (const c of conversations)
      if (c.peerUser && !map[c.peerUser.id]) map[c.peerUser.id] = c.peerUser;
    return map;
  }, [user, directoryUsers, conversations]);

  const handleProfileUpdated = useCallback(
    (updated: PublicUser) => {
      setUser((prev) => (prev && prev.id === updated.id ? updated : prev));
      setDirectoryUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setConversations((prev) =>
        prev.map((c) =>
          c.type === "dm" && (c.peerUser?.id === updated.id || c.peerUserId === updated.id)
            ? { ...c, title: updated.displayName, peerUser: updated }
            : c,
        ),
      );
      setViewingProfileUser((prev) => (prev && prev.id === updated.id ? updated : prev));
    },
    [setUser],
  );

  const handleOpenUserProfileById = useCallback(
    (uid: string) => {
      if (!token) return;
      const cached = usersById[uid] ?? null;
      if (cached) setViewingProfileUser(cached);
      void api
        .getUserProfile(token, uid)
        .then((res) => {
          setViewingProfileUser(res.user);
          handleProfileUpdated(res.user);
        })
        .catch(() => {});
    },
    [token, usersById, handleProfileUpdated],
  );

  const handleOpenNewDm = useCallback(async () => {
    if (token) {
      setWorkspaceError(null);
      setNewDmOpen(true);
      await loadDirectoryUsers(token);
    }
  }, [token, loadDirectoryUsers, setWorkspaceError]);
  const handleStartDm = useCallback(
    async (targetUserId: string) => {
      if (!token || modalBusy) return;
      setModalBusy(true);
      setWorkspaceError(null);
      try {
        const res = await api.createDm(token, targetUserId);
        setConversations((prev) => [
          res.conversation,
          ...prev.filter((c) => c.id !== res.conversation.id),
        ]);
        setActiveNav("chats");
        setSelectedConversationId(res.conversation.id);
        setMobileDetailOpen(true);
        setNewDmOpen(false);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось создать личный чат");
      } finally {
        setModalBusy(false);
      }
    },
    [token, modalBusy, setActiveNav, setMobileDetailOpen, setWorkspaceError],
  );

  const handleOpenNewGroupOrChannel = useCallback(
    async (mode: "group" | "channel") => {
      if (token) {
        setWorkspaceError(null);
        setNewGroupOrChannelMode(mode);
        await loadDirectoryUsers(token);
      }
    },
    [token, loadDirectoryUsers, setWorkspaceError],
  );

  const handleCreateGroupOrChannel = useCallback(
    async (data: {
      title: string;
      description?: string;
      tags?: string[];
      avatarFile?: File | null;
      memberIds: string[];
      isBroadcast?: boolean;
      isPublic?: boolean;
      commentsEnabled?: boolean;
    }) => {
      if (!token || !newGroupOrChannelMode || modalBusy) return;
      setModalBusy(true);
      setWorkspaceError(null);
      try {
        const res =
          newGroupOrChannelMode === "group"
            ? await api.createGroup(token, {
                title: data.title,
                description: data.description,
                tags: data.tags,
                memberIds: data.memberIds,
              })
            : await api.createChannel(token, {
                title: data.title,
                description: data.description,
                tags: data.tags,
                memberIds: data.memberIds,
                isBroadcast: data.isBroadcast,
                isPublic: data.isPublic,
                commentsEnabled: data.commentsEnabled,
              });
        let created = res.conversation;
        if (data.avatarFile) {
          try {
            created = (await api.uploadConversationAvatar(token, created.id, data.avatarFile))
              .conversation;
          } catch {
            /* non-fatal */
          }
        }
        setConversations((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
        setActiveNav("chats");
        if (activeFolder && !doesConversationMatchFolder(created, activeFolder))
          setActiveFolderId("all");
        setSelectedConversationId(created.id);
        setNewGroupOrChannelMode(null);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось создать чат или канал");
      } finally {
        setModalBusy(false);
      }
    },
    [token, newGroupOrChannelMode, modalBusy, activeFolder, setActiveNav, setWorkspaceError],
  );

  const handleOpenDiscoverChannels = useCallback(async () => {
    if (!token) return;
    setWorkspaceError(null);
    setDiscoverOpen(true);
    try {
      setDiscoverChannels((await api.discoverChannels(token)).channels);
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Не удалось загрузить каталог каналов",
      );
    }
  }, [token, setWorkspaceError]);

  const handleJoinPublicChannel = useCallback(
    async (channelId: string) => {
      if (!token || joiningChannelId) return;
      setJoiningChannelId(channelId);
      setWorkspaceError(null);
      try {
        const res = await api.joinPublicChannel(token, channelId);
        setConversations((prev) => [
          res.conversation,
          ...prev.filter((c) => c.id !== res.conversation.id),
        ]);
        setDiscoverChannels((prev) =>
          prev.map((ch) => (ch.id === channelId ? res.conversation : ch)),
        );
        setActiveNav("chats");
        if (activeFolder && !doesConversationMatchFolder(res.conversation, activeFolder))
          setActiveFolderId("all");
        setSelectedConversationId(res.conversation.id);
        setDiscoverOpen(false);
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось присоединиться к каналу",
        );
      } finally {
        setJoiningChannelId(null);
      }
    },
    [token, joiningChannelId, activeFolder, setActiveNav, setWorkspaceError],
  );

  const runFolderAction = useCallback(
    async (fallbackErr: string, fn: (authToken: string) => Promise<void>) => {
      if (!token || folderBusy) return;
      setFolderBusy(true);
      setWorkspaceError(null);
      try {
        await fn(token);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : fallbackErr);
      } finally {
        setFolderBusy(false);
      }
    },
    [token, folderBusy, setWorkspaceError],
  );

  const handleSaveFolder = useCallback(
    (p: {
      folderId?: string;
      name: string;
      icon: ChatFolderIcon;
      includeTypes: ChatFolderConversationType[];
      conversationIds: string[];
    }) =>
      runFolderAction("Не удалось сохранить папку", async (t) => {
        if (p.folderId)
          setChatFolders(
            (
              await api.updateChatFolder(t, p.folderId, {
                name: p.name,
                icon: p.icon,
                includeTypes: p.includeTypes,
                conversationIds: p.conversationIds,
              })
            ).folders,
          );
        else {
          const res = await api.createChatFolder(t, {
            name: p.name,
            icon: p.icon,
            includeTypes: p.includeTypes,
            conversationIds: p.conversationIds,
          });
          setChatFolders(res.folders);
          setActiveFolderId(res.folder.id);
        }
        setFolderModalOpen(false);
        setEditingFolder(null);
      }),
    [runFolderAction],
  );

  const handleDeleteFolder = useCallback(
    (folderId: string) =>
      runFolderAction("Не удалось удалить папку", async (t) => {
        setChatFolders((await api.deleteChatFolder(t, folderId)).folders);
        if (activeFolderId === folderId) setActiveFolderId("all");
        setFolderModalOpen(false);
        setEditingFolder(null);
      }),
    [runFolderAction, activeFolderId],
  );

  const handleSaveConversationFolders = useCallback(
    (convId: string, folderIds: string[]) =>
      runFolderAction("Не удалось обновить папки для чата", async (t) => {
        setChatFolders((await api.setConversationFolders(t, convId, folderIds)).folders);
        setAssignFoldersConv(null);
      }),
    [runFolderAction],
  );

  const handleTogglePinConversation = useCallback(
    async (conv: ConversationSummaryDTO) => {
      if (!token || pinBusyId) return;
      const nextPinned = !conv.isPinned;
      setPinBusyId(conv.id);
      setWorkspaceError(null);
      try {
        await api.pinConversation(token, conv.id, nextPinned);
        await refreshConversations(token);
        pushToast({
          tone: "info",
          title: nextPinned ? "Чат закреплён" : "Чат откреплён",
          message: conv.title,
          durationMs: 5500,
          action: {
            label: "Отменить",
            onClick: () =>
              void api
                .pinConversation(token, conv.id, !nextPinned)
                .then(() => refreshConversations(token))
                .catch((e) =>
                  setWorkspaceError(
                    e instanceof Error ? e.message : "Не удалось отменить закрепление",
                  ),
                ),
          },
        });
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось изменить закрепление чата",
        );
      } finally {
        setPinBusyId(null);
      }
    },
    [token, pinBusyId, refreshConversations, pushToast, setWorkspaceError],
  );

  const handleReorderPinnedConversations = useCallback(
    async (nextPinnedIds: string[]) => {
      if (!token) return;
      const orderMap = new Map(nextPinnedIds.map((id, idx) => [id, idx]));
      setConversations((prev) => {
        const updated = prev.map((c) =>
          c.isPinned && orderMap.has(c.id) ? { ...c, pinOrder: orderMap.get(c.id)! } : c,
        );
        updated.sort((a, b) =>
          a.isPinned !== b.isPinned
            ? a.isPinned
              ? -1
              : 1
            : a.isPinned && b.isPinned && (a.pinOrder ?? 1e9) !== (b.pinOrder ?? 1e9)
              ? (a.pinOrder ?? 1e9) - (b.pinOrder ?? 1e9)
              : Date.parse(b.lastMessage?.createdAt ?? b.createdAt) -
                Date.parse(a.lastMessage?.createdAt ?? a.createdAt),
        );
        return updated;
      });
      try {
        await api.reorderPinnedConversations(token, nextPinnedIds);
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось сохранить порядок закреплённых чатов",
        );
        void refreshConversations(token);
      }
    },
    [token, refreshConversations, setWorkspaceError],
  );

  const handleMovePinnedConversation = useCallback(
    async (convId: string, dir: "up" | "down") => {
      const visibleIds = pinnedInView.map((c) => c.id);
      const idx = visibleIds.indexOf(convId);
      const targetIdx = dir === "up" ? idx - 1 : idx + 1;
      if (idx === -1 || targetIdx < 0 || targetIdx >= visibleIds.length) return;
      const allIds = messengerConversations.filter((c) => c.isPinned).map((c) => c.id);
      const from = allIds.indexOf(convId);
      const to = allIds.indexOf(visibleIds[targetIdx]!);
      if (from === -1 || to === -1) return;
      const next = [...allIds];
      [next[from], next[to]] = [next[to]!, next[from]!];
      await handleReorderPinnedConversations(next);
    },
    [pinnedInView, messengerConversations, handleReorderPinnedConversations],
  );

  const handleDropPinnedConversation = useCallback(
    async (sourceId: string, targetId: string) => {
      setDraggingPinnedId(null);
      setDragOverPinnedId(null);
      if (!sourceId || !targetId || sourceId === targetId) return;
      const allIds = messengerConversations.filter((c) => c.isPinned).map((c) => c.id);
      const from = allIds.indexOf(sourceId);
      const to = allIds.indexOf(targetId);
      if (from === -1 || to === -1) return;
      const next = [...allIds];
      next.splice(from, 1);
      next.splice(to, 0, sourceId);
      await handleReorderPinnedConversations(next);
    },
    [messengerConversations, handleReorderPinnedConversations],
  );

  const handleToggleSoundNotifications = useCallback(() => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    localStorage.setItem(soundStorageKey, String(next));
    if (
      next &&
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "default"
    )
      void Notification.requestPermission().catch(() => {});
  }, [soundEnabled, setSoundEnabled, soundStorageKey]);

  const handleMarkNotificationsRead = useCallback(
    async (ids: string[]) => {
      if (!token || ids.length === 0) return;
      const idSet = new Set(ids);
      const nowIso = new Date().toISOString();
      setNotifications((prev) => {
        const n = prev.map((i) => (idSet.has(i.id) && !i.readAt ? { ...i, readAt: nowIso } : i));
        notificationsRef.current = n;
        return n;
      });
      try {
        setUnreadNotificationsCount((await api.markNotificationsRead(token, { ids })).unreadCount);
      } catch {
        void refreshNotifications(token);
      }
    },
    [token, refreshNotifications],
  );

  const handleMarkAllNotificationsRead = useCallback(async () => {
    if (!token || notificationsMarkingRead) return;
    setNotificationsMarkingRead(true);
    const nowIso = new Date().toISOString();
    setNotifications((prev) => {
      const n = prev.map((i) => (i.readAt ? i : { ...i, readAt: nowIso }));
      notificationsRef.current = n;
      return n;
    });
    setUnreadNotificationsCount(0);
    try {
      setUnreadNotificationsCount(
        (await api.markNotificationsRead(token, { all: true })).unreadCount,
      );
    } catch {
      void refreshNotifications(token);
    } finally {
      setNotificationsMarkingRead(false);
    }
  }, [token, notificationsMarkingRead, refreshNotifications]);

  const handleToggleMuteConversation = useCallback(
    async (conv: ConversationSummaryDTO) => {
      if (!token || prefBusyId) return;
      const nextMutedUntil = isConversationMuted(conv) ? null : "2099-12-31T23:59:59.000Z";
      setPrefBusyId(conv.id);
      setWorkspaceError(null);
      setConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, mutedUntil: nextMutedUntil } : c)),
      );
      try {
        await api.updateConversationPreferences(token, conv.id, { mutedUntil: nextMutedUntil });
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось обновить настройки уведомлений",
        );
        await refreshConversations(token);
      } finally {
        setPrefBusyId(null);
      }
    },
    [token, prefBusyId, refreshConversations, setWorkspaceError],
  );

  const handleToggleArchiveConversation = useCallback(
    async (conv: ConversationSummaryDTO) => {
      if (!token || prefBusyId) return;
      const nextArchived = !conv.isArchived;
      setPrefBusyId(conv.id);
      setWorkspaceError(null);
      setConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, isArchived: nextArchived } : c)),
      );
      try {
        await api.updateConversationPreferences(token, conv.id, { isArchived: nextArchived });
        pushToast({
          tone: "info",
          title: nextArchived ? "Чат в архиве" : "Чат возвращён из архива",
          message: conv.title,
          durationMs: 5500,
          action: {
            label: "Отменить",
            onClick: () => {
              setConversations((prev) =>
                prev.map((c) => (c.id === conv.id ? { ...c, isArchived: !nextArchived } : c)),
              );
              void api
                .updateConversationPreferences(token, conv.id, { isArchived: !nextArchived })
                .catch((e) => {
                  setWorkspaceError(
                    e instanceof Error ? e.message : "Не удалось отменить архивацию",
                  );
                  void refreshConversations(token);
                });
            },
          },
        });
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось переместить чат в архив",
        );
        await refreshConversations(token);
      } finally {
        setPrefBusyId(null);
      }
    },
    [token, prefBusyId, pushToast, refreshConversations, setWorkspaceError],
  );

  const handleToggleUnreadConversation = useCallback(
    async (conv: ConversationSummaryDTO) => {
      if (!token || prefBusyId) return;
      const currentlyUnread = (conv.unreadCount || 0) > 0 || Boolean(conv.markedUnread);
      setPrefBusyId(conv.id);
      setWorkspaceError(null);
      if (currentlyUnread) {
        if (skipAutoReadConvIdRef.current === conv.id) skipAutoReadConvIdRef.current = null;
        setConversations((prev) =>
          prev.map((c) => (c.id === conv.id ? { ...c, unreadCount: 0, markedUnread: false } : c)),
        );
        try {
          await api.markConversationRead(token, conv.id);
        } catch (err) {
          setWorkspaceError(
            err instanceof Error ? err.message : "Не удалось отметить чат прочитанным",
          );
          await refreshConversations(token);
        } finally {
          setPrefBusyId(null);
        }
        return;
      }
      if (selectedConversationIdRef.current === conv.id) skipAutoReadConvIdRef.current = conv.id;
      setConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, markedUnread: true } : c)),
      );
      try {
        await api.updateConversationPreferences(token, conv.id, { markedUnread: true });
      } catch (err) {
        if (skipAutoReadConvIdRef.current === conv.id) skipAutoReadConvIdRef.current = null;
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось отметить чат непрочитанным",
        );
        await refreshConversations(token);
      } finally {
        setPrefBusyId(null);
      }
    },
    [token, prefBusyId, refreshConversations, setWorkspaceError],
  );

  const handleOpenMembersModal = useCallback(async () => {
    if (!token || !selectedConversation) return;
    setWorkspaceError(null);
    setMembersModalOpen(true);
    if (!isExternalUser) await loadDirectoryUsers(token);
    await refreshMembers(token, selectedConversation.id);
  }, [
    token,
    selectedConversation,
    isExternalUser,
    loadDirectoryUsers,
    refreshMembers,
    setWorkspaceError,
  ]);

  const mutateSelectedMembers = useCallback(
    async (fn: (authToken: string, convId: string) => Promise<void>) => {
      if (!token || !selectedConversation) return;
      await fn(token, selectedConversation.id);
      await refreshMembers(token, selectedConversation.id);
      await refreshConversations(token);
    },
    [token, selectedConversation, refreshMembers, refreshConversations],
  );

  const handleAddMembers = useCallback(
    async (userIds: string[]) => {
      if (!token || !selectedConversation) return;
      setSelectedMembers(
        (await api.addConversationMembers(token, selectedConversation.id, userIds)).members,
      );
      await refreshConversations(token);
    },
    [token, selectedConversation, refreshConversations],
  );

  const handleChangeMemberRole = useCallback(
    (uid: string, role: MemberRole) =>
      mutateSelectedMembers((t, id) =>
        api.updateConversationMemberRole(t, id, uid, role).then(() => {}),
      ),
    [mutateSelectedMembers],
  );

  const handleMuteConversationMember = useCallback(
    (uid: string, payload: MuteConversationMemberInput) =>
      mutateSelectedMembers((t, id) =>
        api.muteConversationMember(t, id, uid, payload).then(() => {}),
      ),
    [mutateSelectedMembers],
  );

  const handleRemoveMember = useCallback(
    (uid: string) =>
      mutateSelectedMembers((t, id) => api.removeConversationMember(t, id, uid).then(() => {})),
    [mutateSelectedMembers],
  );

  const handleUpdateConversation = useCallback(
    async (data: {
      title?: string;
      description?: string | null;
      isBroadcast?: boolean;
      isPublic?: boolean;
      commentsEnabled?: boolean;
    }) => {
      if (!token || !selectedConversation) return;
      const res = await api.updateConversation(token, selectedConversation.id, data);
      setConversations((prev) =>
        prev.map((c) => (c.id === selectedConversation.id ? { ...c, ...res.conversation } : c)),
      );
      await refreshConversations(token);
    },
    [token, selectedConversation, refreshConversations],
  );

  const handleLeaveConversation = useCallback(async () => {
    if (!token || !user || !selectedConversation) return;
    const targetId = selectedConversation.id;
    await api.removeConversationMember(token, targetId, user.id);
    setMembersModalOpen(false);
    setMobileDetailOpen(false);
    setConversations((prev) => prev.filter((c) => c.id !== targetId));
    setSelectedConversationId((prev) => (prev === targetId ? null : prev));
    await refreshConversations(token);
  }, [token, user, selectedConversation, setMobileDetailOpen, refreshConversations]);

  const handleContactAction = useCallback(
    async (
      targetUserId: string,
      fallbackErr: string,
      fn: (convId: string) => Promise<void> | void,
    ) => {
      if (!token || contactBusyUserId) return;
      setContactBusyUserId(targetUserId);
      setWorkspaceError(null);
      try {
        const res = await api.createDm(token, targetUserId);
        setConversations((prev) => [
          res.conversation,
          ...prev.filter((c) => c.id !== res.conversation.id),
        ]);
        await fn(res.conversation.id);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : fallbackErr);
      } finally {
        setContactBusyUserId(null);
      }
    },
    [token, contactBusyUserId, setWorkspaceError],
  );

  const handleStartDmFromContact = useCallback(
    (targetUserId: string) =>
      handleContactAction(targetUserId, "Не удалось открыть личный чат", (id) => {
        setActiveNav("chats");
        setSelectedConversationId(id);
        setMobileDetailOpen(true);
      }),
    [handleContactAction, setActiveNav, setMobileDetailOpen],
  );

  const handleStartCallFromContact = useCallback(
    (targetUserId: string) =>
      handleContactAction(targetUserId, "Не удалось начать звонок", (id) => startDirectCall(id)),
    [handleContactAction, startDirectCall],
  );

  const handleUpdateContactTags = useCallback(
    async (uid: string, tags: string[]) => {
      if (!token) return;
      const res = await api.updateUserTags(token, uid, tags);
      setDirectoryUsers((prev) => prev.map((u) => (u.id === uid ? res.user : u)));
      if (user && uid === user.id) setUser(res.user);
      await loadDirectoryUsers(
        token,
        effectiveNav === "contacts"
          ? { q: contactsSearch.trim() || undefined, tag: contactsTagFilter ?? undefined }
          : undefined,
      );
    },
    [token, user, setUser, loadDirectoryUsers, effectiveNav, contactsSearch, contactsTagFilter],
  );

  const resetMessengerState = useCallback(() => {
    setConversations([]);
    setChatFolders([]);
    setActiveFolderId("all");
    setMessageToasts([]);
    setDiscoverChannels([]);
    setSelectedConversationId(null);
    setSelectedMembers([]);
    setDirectoryUsers([]);
    setAvailableTags([]);
    setContactsSearch("");
    setContactsTagFilter(null);
    setContactsLoading(false);
    setContactBusyUserId(null);
    setFolderModalOpen(false);
    setEditingFolder(null);
    setAssignFoldersConv(null);
    setNewDmOpen(false);
    setExternalInviteOpen(false);
    setNewGroupOrChannelMode(null);
    setDiscoverOpen(false);
    setMembersModalOpen(false);
    setPendingJumpTarget(null);
    clearWorkspaceLiveStore();
    setArchiveExpanded(false);
    notificationsRef.current = [];
    setNotifications([]);
    setUnreadNotificationsCount(0);
    setNotificationsLoading(false);
    countedNotifyMsgIdsRef.current.clear();
    pendingNotifyByConvRef.current.clear();
    skipAutoReadConvIdRef.current = null;
  }, []);

  return {
    conversations,
    conversationsRef,
    setConversations,
    chatFolders,
    activeFolderId,
    setActiveFolderId,
    folderModalOpen,
    setFolderModalOpen,
    editingFolder,
    setEditingFolder,
    assignFoldersConv,
    setAssignFoldersConv,
    folderBusy,
    pinBusyId,
    pinReorderMode,
    setPinReorderMode,
    draggingPinnedId,
    setDraggingPinnedId,
    dragOverPinnedId,
    setDragOverPinnedId,
    discoverChannels,
    selectedConversationId,
    selectedConversationIdRef,
    setSelectedConversationId,
    selectedMembers,
    setSelectedMembers,
    directoryUsers,
    setDirectoryUsers,
    availableTags,
    contactsSearch,
    setContactsSearch,
    contactsTagFilter,
    setContactsTagFilter,
    contactsLoading,
    contactBusyUserId,
    viewingProfileUser,
    setViewingProfileUser,
    notifications,
    setNotifications,
    notificationsRef,
    unreadNotificationsCount,
    setUnreadNotificationsCount,
    notificationsLoading,
    notificationsMarkingRead,
    messageToasts,
    setMessageToasts,
    newDmOpen,
    setNewDmOpen,
    externalInviteOpen,
    setExternalInviteOpen,
    newGroupOrChannelMode,
    setNewGroupOrChannelMode,
    discoverOpen,
    setDiscoverOpen,
    membersModalOpen,
    setMembersModalOpen,
    conversationInfoOpen,
    setConversationInfoOpen,
    pendingJumpTarget,
    setPendingJumpTarget,
    modalBusy,
    joiningChannelId,
    archiveExpanded,
    setArchiveExpanded,
    prefBusyId,
    countedNotifyMsgIdsRef,
    pendingNotifyByConvRef,
    messengerConversations,
    activeFolder,
    folderCounts,
    folderUnreadCounts,
    totalUnreadMessages,
    filteredMessengerConversations,
    activeInView,
    archivedInView,
    pinnedInView,
    unpinnedInView,
    selectedConversation,
    usersById,
    refreshConversations,
    refreshPresences,
    refreshChatFolders,
    refreshNotifications,
    refreshMembers,
    loadDirectoryUsers,
    handleProfileUpdated,
    handleOpenUserProfileById,
    handleOpenNewDm,
    handleStartDm,
    handleOpenNewGroupOrChannel,
    handleCreateGroupOrChannel,
    handleOpenDiscoverChannels,
    handleJoinPublicChannel,
    handleSaveFolder,
    handleDeleteFolder,
    handleSaveConversationFolders,
    handleTogglePinConversation,
    handleReorderPinnedConversations,
    handleMovePinnedConversation,
    handleDropPinnedConversation,
    handleToggleSoundNotifications,
    handleMarkNotificationsRead,
    handleMarkAllNotificationsRead,
    handleToggleMuteConversation,
    handleToggleArchiveConversation,
    handleToggleUnreadConversation,
    handleOpenMembersModal,
    handleAddMembers,
    handleChangeMemberRole,
    handleMuteConversationMember,
    handleRemoveMember,
    handleUpdateConversation,
    handleLeaveConversation,
    handleStartDmFromContact,
    handleStartCallFromContact,
    handleUpdateContactTags,
    resetMessengerState,
  };
}
