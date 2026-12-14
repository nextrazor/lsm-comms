import type {
  ChatMessageDTO,
  ConversationMemberDTO,
  ConversationSummaryDTO,
  PublicUser,
  ScheduledMessageDTO,
  UserRole,
} from "@lsm/shared/client";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useState } from "react";
import type { AppStateStatus } from "react-native";
import { mobileApi } from "../../api";
import { applyDeletedPatch, mergeFetched, normPoll } from "../../screens/chatDetailHelpers";
import {
  bindMobileSocketEvents,
  joinMobileConversationRoom,
  type MobileSocket,
} from "../../socket";

export function useChatRealtimeData({
  serverUrl,
  token,
  conversation,
  socket,
  currentUserId,
  currentUserRole,
  threadRootPost,
  propUsers,
  setMessages,
  setUnreadBelow,
  applyAnchoredWindow,
  scheduleScrollEnd,
  jumpToMessage,
  nearBottomRef,
  hasNewerRef,
  appStateRef,
  activeConvRef,
  activeThreadRef,
  onThreadMetaPatched,
  onDeletedIdsCleanup,
}: {
  serverUrl: string;
  token: string;
  conversation: ConversationSummaryDTO;
  socket: MobileSocket | null;
  currentUserId: string;
  currentUserRole?: UserRole;
  threadRootPost?: ChatMessageDTO;
  propUsers?: PublicUser[];
  setMessages: Dispatch<SetStateAction<ChatMessageDTO[]>>;
  setUnreadBelow: Dispatch<SetStateAction<number>>;
  applyAnchoredWindow: (list: ChatMessageDTO[]) => ChatMessageDTO[];
  scheduleScrollEnd: (ms?: number, animated?: boolean) => void;
  jumpToMessage: (id: string) => Promise<void>;
  nearBottomRef: { current: boolean };
  hasNewerRef: { current: boolean };
  appStateRef: { current: AppStateStatus };
  activeConvRef: { current: string };
  activeThreadRef: { current: string | undefined };
  onThreadMetaPatched?: (
    rootId: string,
    patch: Pick<ChatMessageDTO, "commentCount" | "lastCommentAt" | "recentCommentAuthors">,
  ) => void;
  onDeletedIdsCleanup: (ids: Set<string>) => void;
}) {
  const [peerLastReadAt, setPeerLastReadAt] = useState<string | null>(
    conversation.peerLastReadAt ?? null,
  );
  const [members, setMembers] = useState<ConversationMemberDTO[]>([]);
  const [fetchedUsers, setFetchedUsers] = useState<PublicUser[]>(propUsers ?? []);
  const [serverPinned, setServerPinned] = useState<ChatMessageDTO[]>([]);
  const [scheduledMessages, setScheduledMessages] = useState<ScheduledMessageDTO[]>([]);
  const [liveRootPost, setLiveRootPost] = useState<ChatMessageDTO | undefined>(threadRootPost);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ChatMessageDTO[]>([]);
  const [searchIdx, setSearchIdx] = useState(0);
  const [searching, setSearching] = useState(false);

  const refreshPinned = useCallback(
    async (convId = conversation.id) => {
      if (threadRootPost) return;
      try {
        const res = await mobileApi.listMessages(serverUrl, token, convId, {
          pinnedOnly: true,
          limit: 50,
        });
        if (activeConvRef.current === convId) setServerPinned(res.messages);
      } catch {
        // Non-fatal
      }
    },
    [activeConvRef, conversation.id, serverUrl, threadRootPost, token],
  );

  const refreshMembers = useCallback(
    async (convId = conversation.id) => {
      if (conversation.type === "dm") {
        setMembers([]);
        return;
      }
      try {
        const res = await mobileApi.listConversationMembers(serverUrl, token, convId);
        if (activeConvRef.current === convId) setMembers(res.members);
      } catch {
        // Non-fatal
      }
    },
    [activeConvRef, conversation.id, conversation.type, serverUrl, token],
  );

  const refreshScheduled = useCallback(
    async (convId = conversation.id) => {
      if (threadRootPost || currentUserRole === "guest") {
        setScheduledMessages([]);
        return;
      }
      try {
        const res = await mobileApi.listScheduledMessages(serverUrl, token, convId);
        if (activeConvRef.current === convId) setScheduledMessages(res.scheduledMessages);
      } catch {
        // Non-fatal
      }
    },
    [activeConvRef, conversation.id, currentUserRole, serverUrl, threadRootPost, token],
  );

  useEffect(() => setLiveRootPost(threadRootPost), [threadRootPost]);
  useEffect(() => {
    if (conversation.id) setPeerLastReadAt(conversation.peerLastReadAt ?? null);
  }, [conversation.id, conversation.peerLastReadAt]);

  useEffect(() => {
    if (propUsers && propUsers.length > 0) {
      setFetchedUsers(propUsers);
      return;
    }
    let active = true;
    void mobileApi
      .listUsers(serverUrl, token)
      .then((res) => {
        if (active) setFetchedUsers(res.users);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [propUsers, serverUrl, token]);

  useEffect(() => {
    void refreshPinned(conversation.id);
    void refreshMembers(conversation.id);
    void refreshScheduled(conversation.id);
  }, [conversation.id, refreshMembers, refreshPinned, refreshScheduled]);

  useEffect(() => {
    if (!searchOpen || !searchQuery.trim()) {
      setSearchResults([]);
      setSearchIdx(0);
      setSearching(false);
      return;
    }
    const ctrl = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      void mobileApi
        .listMessages(serverUrl, token, conversation.id, {
          q: searchQuery.trim(),
          limit: 40,
          threadRootId: threadRootPost?.id,
          signal: ctrl.signal,
        })
        .then((res) => {
          if (ctrl.signal.aborted) return;
          setSearchResults(res.messages);
          setSearchIdx(0);
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setSearchResults([]);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setSearching(false);
        });
    }, 240);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [conversation.id, searchOpen, searchQuery, serverUrl, threadRootPost?.id, token]);

  const stepSearch = useCallback(
    (delta: -1 | 1) => {
      if (searchResults.length === 0) return;
      const next = (searchIdx + delta + searchResults.length) % searchResults.length;
      setSearchIdx(next);
      const hit = searchResults[next];
      if (hit) void jumpToMessage(hit.id);
    },
    [jumpToMessage, searchIdx, searchResults],
  );

  const selectSearchResult = useCallback(
    (msgId: string, index: number) => {
      setSearchIdx(index);
      void jumpToMessage(msgId);
    },
    [jumpToMessage],
  );

  useEffect(() => {
    if (!socket) return;
    const convId = conversation.id;
    const threadId = threadRootPost?.id;
    const leaveRoom = joinMobileConversationRoom(socket, convId);
    const applyBulkDeleted = (ids: Set<string>, deletedAt: string) => {
      if (threadId && ids.has(threadId)) {
        setLiveRootPost((p) => (p ? applyDeletedPatch(p, deletedAt) : p));
      }
      setMessages((p) => p.map((m) => (ids.has(m.id) ? applyDeletedPatch(m, deletedAt) : m)));
      setServerPinned((p) => p.filter((m) => !ids.has(m.id)));
      onDeletedIdsCleanup(ids);
    };

    const unbind = bindMobileSocketEvents(socket, {
      connect: () => {
        if (hasNewerRef.current) return;
        void mobileApi
          .listMessages(serverUrl, token, convId, { limit: 80, threadRootId: threadId })
          .then((res) => {
            if (activeConvRef.current === convId && activeThreadRef.current === threadId) {
              setMessages((p) => applyAnchoredWindow(mergeFetched(res.messages, p)));
            }
          })
          .catch(() => {});
      },
      "message:new": (msg) => {
        if (
          msg.conversationId !== convId ||
          (threadId ? msg.threadRootId !== threadId : msg.threadRootId != null)
        ) {
          return;
        }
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
      },
      "message:deleted": (ev) => {
        if (ev.conversationId === convId) applyBulkDeleted(new Set([ev.messageId]), ev.deletedAt);
      },
      "message:bulk_deleted": (ev) => {
        if (ev.conversationId === convId && (threadId || !ev.threadRootId)) {
          applyBulkDeleted(new Set(ev.messageIds), ev.deletedAt);
        }
      },
      "thread:updated": (ev) => {
        if (ev.conversationId !== convId) return;
        const patch = {
          commentCount: ev.commentCount,
          lastCommentAt: ev.lastCommentAt,
          recentCommentAuthors: ev.recentCommentAuthors,
        };
        setMessages((p) => p.map((m) => (m.id === ev.rootMessageId ? { ...m, ...patch } : m)));
        onThreadMetaPatched?.(ev.rootMessageId, patch);
        if (threadId && ev.rootMessageId === threadId) {
          setLiveRootPost((p) => (p ? { ...p, ...patch } : p));
        }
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
      "scheduled:updated": (ev) => {
        if (ev.conversationId === convId) void refreshScheduled(convId);
      },
    });

    return () => {
      if (socket.connected) socket.emit("typing:stop", { conversationId: convId });
      leaveRoom();
      unbind();
    };
  }, [
    activeConvRef,
    activeThreadRef,
    appStateRef,
    applyAnchoredWindow,
    conversation.id,
    currentUserId,
    hasNewerRef,
    nearBottomRef,
    onDeletedIdsCleanup,
    onThreadMetaPatched,
    refreshPinned,
    refreshScheduled,
    scheduleScrollEnd,
    setMessages,
    setUnreadBelow,
    serverUrl,
    socket,
    threadRootPost?.id,
    token,
  ]);

  return {
    peerLastReadAt,
    members,
    fetchedUsers,
    serverPinned,
    scheduledMessages,
    liveRootPost,
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery,
    searchResults,
    searchIdx,
    searching,
    refreshMembers,
    refreshPinned,
    refreshScheduled,
    stepSearch,
    selectSearchResult,
  };
}
