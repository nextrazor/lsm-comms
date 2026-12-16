import {
  buildMessageScopeKey,
  type ChatMessageDTO,
  type FeedTopic,
  type MediaLibraryItemDTO,
  type MessageFormatDTO,
  messageBelongsToTopic,
  type PollDTO,
  type ReactionSummaryDTO,
  type ReplyPreviewDTO,
  type ServerToClientEvents,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { mergeMessagesChronological } from "../components/chat/chatUtils";
import { chatUploadQueue } from "./chatUploadQueue";
import type { PhotoUploadQuality } from "./imageUpload";
import { acquireSharedSocket, retainSharedRoom } from "./sharedSocket";
import { bindEventMany } from "./socketResilience";
import { clearConversationAiProgress, upsertConversationAiProgress } from "./workspaceLiveStore";

function normalizeReactions(
  reactions: ReactionSummaryDTO[] | undefined,
  myId?: string,
  myName?: string,
): ReactionSummaryDTO[] {
  return (reactions ?? []).map((r) => ({
    ...r,
    reactedByMe:
      myId && Array.isArray(r.userIds)
        ? r.userIds.includes(myId)
        : myName
          ? r.users.includes(myName)
          : r.reactedByMe,
  }));
}

function mergePollUpdate(
  existing: PollDTO | null | undefined,
  incoming: PollDTO,
  myId?: string,
): PollDTO {
  if (!incoming.isAnonymous) {
    return {
      ...incoming,
      options: incoming.options.map((o) => ({
        ...o,
        votedByMe: myId ? Boolean(o.voterIds?.includes(myId)) : o.votedByMe,
      })),
    };
  }
  const prevMap = new Map((existing?.options ?? []).map((o) => [o.id, o.votedByMe]));
  return {
    ...incoming,
    options: incoming.options.map((o) => ({ ...o, votedByMe: prevMap.get(o.id) ?? o.votedByMe })),
  };
}

export function toTombstoneMessage(m: ChatMessageDTO, deletedAt: string): ChatMessageDTO {
  return { ...m, content: "", deletedAt, attachments: [], linkPreviews: [], poll: null };
}

export interface UseConversationMessagesOptions {
  conversationId: string;
  token: string;
  threadRootId?: string;
  /** Forum topic scope: list/send/realtime are filtered to this topic (General includes untagged). */
  topic?: FeedTopic | null;
  enabled?: boolean;
  currentUserId?: string;
  currentUserName?: string;
  isSearchActive?: () => boolean;
  hasMoreNewerRef?: { current: boolean };
  onNewMessage?: (msg: ChatMessageDTO) => void;
  onUpdatedMessage?: (msg: ChatMessageDTO) => void;
  onDeletedIds?: (ids: string[], deletedAt: string) => void;
  onReactionUpdated?: (messageId: string, reactions: ReactionSummaryDTO[]) => void;
  onPollUpdated?: (poll: PollDTO) => void;
  onThreadUpdated?: ServerToClientEvents["thread:updated"];
  onMessagePinned?: ServerToClientEvents["message:pinned"];
  onExtraSocketSetup?: (
    socket: ReturnType<typeof acquireSharedSocket>["socket"],
    refresh: () => void,
  ) => () => void;
}

export function useConversationMessages({
  conversationId,
  token,
  threadRootId,
  topic,
  enabled = true,
  currentUserId,
  currentUserName,
  isSearchActive,
  hasMoreNewerRef,
  onNewMessage,
  onUpdatedMessage,
  onDeletedIds,
  onReactionUpdated,
  onPollUpdated,
  onThreadUpdated,
  onMessagePinned,
  onExtraSocketSetup,
}: UseConversationMessagesOptions) {
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [rootMessage, setRootMessage] = useState<ChatMessageDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const topicId = topic?.id;
  const topicIsGeneral = topic?.isGeneral ?? false;
  const myIdRef = useRef(currentUserId);
  myIdRef.current = currentUserId;
  const myNameRef = useRef(currentUserName);
  myNameRef.current = currentUserName;
  const cbRef = useRef({
    isSearchActive,
    onNewMessage,
    onUpdatedMessage,
    onDeletedIds,
    onReactionUpdated,
    onPollUpdated,
    onThreadUpdated,
    onMessagePinned,
    onExtraSocketSetup,
  });
  cbRef.current = {
    isSearchActive,
    onNewMessage,
    onUpdatedMessage,
    onDeletedIds,
    onReactionUpdated,
    onPollUpdated,
    onThreadUpdated,
    onMessagePinned,
    onExtraSocketSetup,
  };

  const loadOlder = useCallback(async () => {
    if (!hasMoreOlder || !olderCursor || loadingOlder) return null;
    setLoadingOlder(true);
    try {
      const res = await api.listMessages(token, conversationId, {
        threadRootId,
        topicId,
        before: olderCursor,
        limit: 100,
      });
      setHasMoreOlder(Boolean(res.hasMore));
      setOlderCursor(res.nextCursor ?? null);
      setMessages((prev) => mergeMessagesChronological(res.messages, prev));
      return res;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить историю");
      return null;
    } finally {
      setLoadingOlder(false);
    }
  }, [hasMoreOlder, olderCursor, loadingOlder, token, conversationId, threadRootId, topicId]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const scopeKey = buildMessageScopeKey(conversationId, threadRootId, topicId);
    const feedTopic = topicId ? { id: topicId, isGeneral: topicIsGeneral } : null;
    setMessages([]);
    setLoadedKey(null);
    setLoading(true);
    setHasMoreOlder(false);
    setOlderCursor(null);
    setError(null);
    api
      .listMessages(token, conversationId, { threadRootId, topicId, limit: 100 })
      .then((res) => {
        if (!active) return;
        if (res.rootMessage) setRootMessage(res.rootMessage);
        setMessages((prev) => mergeMessagesChronological(prev, res.messages));
        setHasMoreOlder(Boolean(res.hasMore));
        setOlderCursor(res.nextCursor ?? null);
        setLoadedKey(scopeKey);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Ошибка загрузки сообщений");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const { socket, release } = acquireSharedSocket(token);
    const releaseRoom = retainSharedRoom(
      socket,
      "conversation:join",
      "conversation:leave",
      conversationId,
    );
    let lastRefreshAt = 0;
    const refreshLatest = () => {
      if (!active || cbRef.current.isSearchActive?.() || hasMoreNewerRef?.current) return;
      const now = Date.now();
      if (now - lastRefreshAt < 1500) return;
      lastRefreshAt = now;
      api
        .listMessages(token, conversationId, { threadRootId, topicId, limit: 50 })
        .then((res) => {
          if (active && !hasMoreNewerRef?.current)
            setMessages((prev) => mergeMessagesChronological(prev, res.messages));
        })
        .catch(() => {});
    };
    const matchesScope = (msgRoot?: string | null) =>
      threadRootId ? msgRoot === threadRootId : !msgRoot;
    const applyDeleted = (ids: string[], deletedAt: string) => {
      const idSet = new Set(ids);
      if (threadRootId && idSet.has(threadRootId))
        setRootMessage((p) => (p ? toTombstoneMessage(p, deletedAt) : p));
      setMessages((prev) =>
        prev.map((m) => (idSet.has(m.id) ? toTombstoneMessage(m, deletedAt) : m)),
      );
      cbRef.current.onDeletedIds?.(ids, deletedAt);
    };

    const onMsgNew: ServerToClientEvents["message:new"] = (msg) => {
      if (msg.conversationId === conversationId && msg.senderRole === "ai_agent") {
        clearConversationAiProgress(conversationId);
      }
      if (
        !active ||
        msg.conversationId !== conversationId ||
        !matchesScope(msg.threadRootId) ||
        !messageBelongsToTopic(msg, feedTopic) ||
        cbRef.current.isSearchActive?.()
      )
        return;
      cbRef.current.onNewMessage?.(msg);
      if (!hasMoreNewerRef?.current)
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    };
    const onMsgUpdated: ServerToClientEvents["message:updated"] = (updated) => {
      if (!active || updated.conversationId !== conversationId) return;
      const norm: ChatMessageDTO = {
        ...updated,
        reactions: normalizeReactions(updated.reactions, myIdRef.current, myNameRef.current),
      };
      if (threadRootId && updated.id === threadRootId) {
        setRootMessage(norm);
        return;
      }
      cbRef.current.onUpdatedMessage?.(norm);
      if (matchesScope(updated.threadRootId) && messageBelongsToTopic(updated, feedTopic)) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === norm.id
              ? {
                  ...norm,
                  personalPinnedAt: m.personalPinnedAt ?? norm.personalPinnedAt,
                  poll:
                    norm.poll && m.poll
                      ? mergePollUpdate(m.poll, norm.poll, myIdRef.current)
                      : norm.poll,
                }
              : m,
          ),
        );
      }
    };
    const onMsgDeleted: ServerToClientEvents["message:deleted"] = (p) => {
      if (
        active &&
        p.conversationId === conversationId &&
        (!p.threadRootId || p.threadRootId === threadRootId)
      )
        applyDeleted([p.messageId], p.deletedAt);
    };
    const onMsgBulkDeleted: ServerToClientEvents["message:bulk_deleted"] = (p) => {
      if (
        active &&
        p.conversationId === conversationId &&
        (!p.threadRootId || p.threadRootId === threadRootId)
      )
        applyDeleted(p.messageIds, p.deletedAt);
    };
    const onReaction: ServerToClientEvents["message:reaction"] = (p) => {
      if (!active || p.conversationId !== conversationId) return;
      const norm = normalizeReactions(p.reactions, myIdRef.current, myNameRef.current);
      setMessages((prev) =>
        prev.map((m) => (m.id === p.messageId ? { ...m, reactions: norm } : m)),
      );
      cbRef.current.onReactionUpdated?.(p.messageId, norm);
    };
    const onPoll: ServerToClientEvents["poll:updated"] = (p) => {
      if (!active || p.conversationId !== conversationId) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.poll?.id === p.poll.id
            ? { ...m, poll: mergePollUpdate(m.poll, p.poll, myIdRef.current) }
            : m,
        ),
      );
      cbRef.current.onPollUpdated?.(p.poll);
    };
    const onThread: ServerToClientEvents["thread:updated"] = (p) => {
      if (active && p.conversationId === conversationId) cbRef.current.onThreadUpdated?.(p);
    };
    const onAiProgress: ServerToClientEvents["conversation:ai_progress"] = (p) => {
      if (active && p.conversationId === conversationId) upsertConversationAiProgress(p);
    };
    const onPinned: ServerToClientEvents["message:pinned"] = (p) => {
      if (active && p.conversationId === conversationId) cbRef.current.onMessagePinned?.(p);
    };
    let connectedOnce = socket.connected;
    const onConnect = () => {
      if (connectedOnce) refreshLatest();
      connectedOnce = true;
    };
    const onVis = () => {
      if (!document.hidden) refreshLatest();
    };

    const unbindSocket = bindEventMany<ServerToClientEvents & { connect: () => void }>(socket, {
      "message:new": onMsgNew,
      "message:updated": onMsgUpdated,
      "message:deleted": onMsgDeleted,
      "message:bulk_deleted": onMsgBulkDeleted,
      "message:reaction": onReaction,
      "poll:updated": onPoll,
      "thread:updated": onThread,
      "message:pinned": onPinned,
      "conversation:ai_progress": onAiProgress,
      connect: onConnect,
    });
    document.addEventListener("visibilitychange", onVis);
    const extraCleanup = cbRef.current.onExtraSocketSetup?.(socket, refreshLatest);

    return () => {
      active = false;
      extraCleanup?.();
      unbindSocket();
      document.removeEventListener("visibilitychange", onVis);
      releaseRoom();
      release();
    };
  }, [enabled, conversationId, threadRootId, topicId, topicIsGeneral, token, hasMoreNewerRef]);

  useEffect(() => {
    if (!enabled) return;
    return chatUploadQueue.subscribeCommitted((targetId, msg) => {
      if (
        targetId !== conversationId ||
        (threadRootId ? msg.threadRootId !== threadRootId : Boolean(msg.threadRootId)) ||
        !messageBelongsToTopic(msg, topicId ? { id: topicId, isGeneral: topicIsGeneral } : null)
      )
        return;
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    });
  }, [enabled, conversationId, threadRootId, topicId, topicIsGeneral]);

  const sendMedia = useCallback(
    (kind: "sticker" | "gif", item: MediaLibraryItemDTO, replyTo?: ReplyPreviewDTO | null) =>
      api.sendMessage(token, conversationId, {
        type: kind,
        content: JSON.stringify({ url: item.url, title: item.title }),
        replyToId: replyTo?.id,
        threadRootId,
        topicId,
      }),
    [token, conversationId, threadRootId, topicId],
  );
  const enqueueFiles = useCallback(
    (
      files: File[],
      quality: PhotoUploadQuality,
      caption?: string,
      replyTo?: ReplyPreviewDTO | null,
      formatting?: MessageFormatDTO | null,
    ) =>
      chatUploadQueue.enqueue({
        token,
        conversationId,
        files,
        caption,
        formatting,
        replyTo,
        threadRootId,
        topicId,
        photoQuality: quality,
      }),
    [token, conversationId, threadRootId, topicId],
  );
  const toggleReaction = useCallback(
    (msg: ChatMessageDTO, emoji: string) =>
      api.toggleReaction(token, conversationId, msg.id, emoji),
    [token, conversationId],
  );

  return {
    messages,
    setMessages,
    rootMessage,
    setRootMessage,
    loading,
    loadedKey,
    setLoadedKey,
    loadingOlder,
    hasMoreOlder,
    setHasMoreOlder,
    olderCursor,
    setOlderCursor,
    error,
    setError,
    loadOlder,
    sendMedia,
    enqueueFiles,
    toggleReaction,
  };
}
