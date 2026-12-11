import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Eraser,
  Loader2,
  MessageSquare,
  Paperclip,
  X,
} from "lucide-react";
import type {
  AttachmentDTO,
  ChatMessageDTO,
  ConversationMemberDTO,
  MediaLibraryItemDTO,
  PublicUser,
  ReplyPreviewDTO,
  ServerToClientEvents,
} from "@lsm/shared";
import { api } from "../../api";
import { chatUploadQueue } from "../../lib/chatUploadQueue";
import type { PhotoUploadQuality } from "../../lib/imageUpload";
import { acquireSharedSocket, retainSharedRoom } from "../../lib/sharedSocket";
import { isSameCalendarDay } from "../../lib/uiHelpers";
import { getOpenModalCount } from "../../lib/useModalA11y";
import { AttachmentComposerModal } from "../AttachmentComposerModal";
import { MarkdownMessage } from "./MarkdownMessage";
import { MessageComposer, type MessageComposerHandle } from "./MessageComposer";
import { MessageRow } from "./MessageRow";
import { UploadingMessageRow } from "./UploadingMessageRow";
import {
  formatTimeHHMM,
  isSameMessageGroup,
  mergeMessagesChronological,
} from "./chatUtils";

export interface PostDiscussionDrawerProps {
  open: boolean;
  post: ChatMessageDTO | null;
  conversationId: string;
  token: string;
  commentsEnabled: boolean;
  isEmployee: boolean;
  canComment: boolean;
  commentReadOnlyReason?: string;
  canModerate: boolean;
  currentUserId?: string;
  currentUserName?: string;
  members?: ConversationMemberDTO[];
  usersById?: Record<string, PublicUser>;
  onClose: () => void;
  onOpenUserProfile?: (userId: string) => void;
  onOpenLightbox: (att: AttachmentDTO) => void;
  onForwardMessage?: (msg: ChatMessageDTO) => void;
}

function formatCommentHeaderLabel(count: number): string {
  if (count <= 0) return "Обсуждение";
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod10 === 1 && mod100 !== 11) return `${count} комментарий`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${count} комментария`;
  return `${count} комментариев`;
}

export function PostDiscussionDrawer({
  open,
  post,
  conversationId,
  token,
  commentsEnabled,
  isEmployee,
  canComment,
  commentReadOnlyReason,
  canModerate,
  currentUserId,
  currentUserName,
  members,
  usersById,
  onClose,
  onOpenUserProfile,
  onOpenLightbox,
  onForwardMessage,
}: PostDiscussionDrawerProps) {
  const [rootPost, setRootPost] = useState<ChatMessageDTO | null>(post);
  const [comments, setComments] = useState<ChatMessageDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [cleaning, setCleaning] = useState(false);
  const [confirmClean, setConfirmClean] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [replyTo, setReplyTo] = useState<ReplyPreviewDTO | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessageDTO | null>(null);
  const [openPickerMessageId, setOpenPickerMessageId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [attachmentCaptionSeed, setAttachmentCaptionSeed] = useState("");

  const listRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<MessageComposerHandle>(null);
  const postIdRef = useRef<string | null>(post?.id ?? null);
  postIdRef.current = post?.id ?? null;
  const replyToRef = useRef(replyTo);
  replyToRef.current = replyTo;
  const commentsRef = useRef(comments);
  commentsRef.current = comments;
  const currentUserIdRef = useRef(currentUserId);
  currentUserIdRef.current = currentUserId;
  const currentUserNameRef = useRef(currentUserName);
  currentUserNameRef.current = currentUserName;

  const allUploadJobs = useSyncExternalStore(
    chatUploadQueue.subscribe,
    chatUploadQueue.getSnapshot,
  );
  const threadUploadJobs = useMemo(
    () =>
      allUploadJobs.filter(
        (job) =>
          job.conversationId === conversationId &&
          Boolean(post?.id && job.threadRootId === post.id),
      ),
    [allUploadJobs, conversationId, post?.id],
  );

  useEffect(() => {
    setRootPost(post);
  }, [post]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = listRef.current;
    if (!el) return;
    if (behavior === "smooth") {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  // Load thread comments & subscribe to Socket.IO updates
  useEffect(() => {
    if (!open || !post?.id) return;
    const threadRootId = post.id;
    let active = true;

    setComments([]);
    setLoading(true);
    setHasMoreOlder(false);
    setOlderCursor(null);
    setReplyTo(null);
    setEditingMessage(null);
    setOpenPickerMessageId(null);
    setConfirmClean(false);
    setError(null);
    setPendingFiles([]);

    api
      .listMessages(token, conversationId, { threadRootId, limit: 100 })
      .then((res) => {
        if (!active) return;
        if (res.rootMessage) {
          setRootPost(res.rootMessage);
        }
        setComments(res.messages);
        setHasMoreOlder(Boolean(res.hasMore));
        setOlderCursor(res.nextCursor ?? null);
        requestAnimationFrame(() => scrollToBottom("auto"));
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Не удалось загрузить обсуждение");
        }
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

    const onMessageNew: ServerToClientEvents["message:new"] = (msg) => {
      if (!active || msg.conversationId !== conversationId) return;
      if (msg.threadRootId !== threadRootId) return;
      setComments((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      requestAnimationFrame(() => scrollToBottom("smooth"));
    };

    const onMessageUpdated: ServerToClientEvents["message:updated"] = (updated) => {
      if (!active || updated.conversationId !== conversationId) return;
      if (updated.id === threadRootId) {
        setRootPost(updated);
        return;
      }
      if (updated.threadRootId !== threadRootId) return;
      setComments((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    };

    const onMessageDeleted: ServerToClientEvents["message:deleted"] = (payload) => {
      if (!active || payload.conversationId !== conversationId) return;
      if (payload.messageId === threadRootId) {
        setRootPost((prev) =>
          prev
            ? {
                ...prev,
                content: "",
                deletedAt: payload.deletedAt,
                attachments: [],
                linkPreviews: [],
                poll: null,
              }
            : prev,
        );
        return;
      }
      setComments((prev) =>
        prev.map((m) =>
          m.id === payload.messageId
            ? {
                ...m,
                content: "",
                deletedAt: payload.deletedAt,
                attachments: [],
                linkPreviews: [],
                poll: null,
              }
            : m,
        ),
      );
      setEditingMessage((prev) => (prev?.id === payload.messageId ? null : prev));
    };

    const onMessageBulkDeleted: ServerToClientEvents["message:bulk_deleted"] = (payload) => {
      if (!active || payload.conversationId !== conversationId) return;
      const idSet = new Set(payload.messageIds);
      if (idSet.has(threadRootId)) {
        setRootPost((prev) =>
          prev
            ? {
                ...prev,
                content: "",
                deletedAt: payload.deletedAt,
                attachments: [],
                linkPreviews: [],
                poll: null,
              }
            : prev,
        );
      }
      if (payload.threadRootId && payload.threadRootId !== threadRootId) return;
      setComments((prev) =>
        prev.map((m) =>
          idSet.has(m.id)
            ? {
                ...m,
                content: "",
                deletedAt: payload.deletedAt,
                attachments: [],
                linkPreviews: [],
                poll: null,
              }
            : m,
        ),
      );
      setEditingMessage((prev) => (prev && idSet.has(prev.id) ? null : prev));
    };

    const onMessageReaction: ServerToClientEvents["message:reaction"] = (payload) => {
      if (!active || payload.conversationId !== conversationId) return;
      const myId = currentUserIdRef.current;
      const myName = currentUserNameRef.current;
      const normalized = payload.reactions.map((r) => ({
        ...r,
        reactedByMe:
          myId && Array.isArray(r.userIds)
            ? r.userIds.includes(myId)
            : myName
              ? r.users.includes(myName)
              : r.reactedByMe,
      }));
      setComments((prev) =>
        prev.map((m) => (m.id === payload.messageId ? { ...m, reactions: normalized } : m)),
      );
    };

    socket.on("message:new", onMessageNew);
    socket.on("message:updated", onMessageUpdated);
    socket.on("message:deleted", onMessageDeleted);
    socket.on("message:bulk_deleted", onMessageBulkDeleted);
    socket.on("message:reaction", onMessageReaction);

    return () => {
      active = false;
      socket.off("message:new", onMessageNew);
      socket.off("message:updated", onMessageUpdated);
      socket.off("message:deleted", onMessageDeleted);
      socket.off("message:bulk_deleted", onMessageBulkDeleted);
      socket.off("message:reaction", onMessageReaction);
      releaseRoom();
      release();
    };
  }, [open, post?.id, conversationId, token, scrollToBottom]);

  // Subscribe to upload queue commits for this thread
  useEffect(() => {
    return chatUploadQueue.subscribeCommitted((targetConversationId, message) => {
      if (targetConversationId !== conversationId) return;
      if (!postIdRef.current || message.threadRootId !== postIdRef.current) return;
      setComments((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
      requestAnimationFrame(() => scrollToBottom("smooth"));
    });
  }, [conversationId, scrollToBottom]);

  // Escape closes drawer when no nested modal/popover is active
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || getOpenModalCount() > 0) return;
      if (openPickerMessageId) {
        setOpenPickerMessageId(null);
      } else if (editingMessage) {
        setEditingMessage(null);
      } else if (replyTo) {
        setReplyTo(null);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, openPickerMessageId, editingMessage, replyTo, onClose]);

  const handleLoadOlder = useCallback(async () => {
    if (!post?.id || !hasMoreOlder || !olderCursor || loadingOlder) return;
    const el = listRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    setLoadingOlder(true);
    try {
      const res = await api.listMessages(token, conversationId, {
        threadRootId: post.id,
        before: olderCursor,
        limit: 100,
      });
      setHasMoreOlder(Boolean(res.hasMore));
      setOlderCursor(res.nextCursor ?? null);
      if (res.messages.length > 0) {
        setComments((prev) => mergeMessagesChronological(prev, res.messages));
        requestAnimationFrame(() => {
          if (el) {
            el.scrollTop = prevTop + (el.scrollHeight - prevHeight);
          }
        });
      }
    } catch {
      // ignore non-fatal pagination error
    } finally {
      setLoadingOlder(false);
    }
  }, [post?.id, hasMoreOlder, olderCursor, loadingOlder, token, conversationId]);

  const effectiveCanPost = Boolean(
    open && post && !rootPost?.deletedAt && commentsEnabled && canComment,
  );
  const effectiveReadOnlyReason = !commentsEnabled
    ? "Комментарии к постам отключены администратором канала"
    : rootPost?.deletedAt
      ? "Исходный пост удалён"
      : commentReadOnlyReason || "Отправка комментариев недоступна";

  const handleSendMessage = useCallback(
    async (trimmedText: string): Promise<boolean> => {
      if (!post?.id || !effectiveCanPost || sending || uploading) return false;
      setSending(true);
      setError(null);
      try {
        const res = await api.sendMessage(token, conversationId, trimmedText, {
          replyToId: replyToRef.current?.id,
          threadRootId: post.id,
        });
        setComments((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message],
        );
        setReplyTo(null);
        requestAnimationFrame(() => scrollToBottom("smooth"));
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось отправить комментарий");
        return false;
      } finally {
        setSending(false);
      }
    },
    [post?.id, effectiveCanPost, sending, uploading, token, conversationId, scrollToBottom],
  );

  const handleSaveEdit = useCallback(
    async (messageId: string, trimmedText: string): Promise<boolean> => {
      if (!effectiveCanPost || sending || uploading) return false;
      setSending(true);
      setError(null);
      try {
        const res = await api.editMessage(token, conversationId, messageId, trimmedText);
        setComments((prev) => prev.map((m) => (m.id === res.message.id ? res.message : m)));
        setEditingMessage(null);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось сохранить комментарий");
        return false;
      } finally {
        setSending(false);
      }
    },
    [effectiveCanPost, sending, uploading, token, conversationId],
  );

  const handleSelectMediaItem = useCallback(
    async (kind: "sticker" | "gif", item: MediaLibraryItemDTO): Promise<boolean> => {
      if (!post?.id || !effectiveCanPost || sending || uploading) return false;
      setSending(true);
      setError(null);
      try {
        const res = await api.sendMessage(
          token,
          conversationId,
          JSON.stringify({ url: item.url, title: item.title }),
          {
            type: kind,
            replyToId: replyToRef.current?.id,
            threadRootId: post.id,
          },
        );
        setComments((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message],
        );
        setReplyTo(null);
        requestAnimationFrame(() => scrollToBottom("smooth"));
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось отправить стикер или GIF");
        return false;
      } finally {
        setSending(false);
      }
    },
    [post?.id, effectiveCanPost, sending, uploading, token, conversationId, scrollToBottom],
  );

  const handleSendVoice = useCallback(
    async (voiceFile: File, durationSec: number, waveform: number[]) => {
      if (!post?.id || !effectiveCanPost) return;
      setUploading(true);
      setUploadProgress(0);
      setError(null);
      try {
        const res = await api.uploadMessageAttachments(token, conversationId, voiceFile, {
          isVoice: true,
          durationSec,
          waveform,
          replyToId: replyToRef.current?.id,
          threadRootId: post.id,
          onProgress: (pct) => setUploadProgress(pct),
        });
        setComments((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message],
        );
        setReplyTo(null);
        requestAnimationFrame(() => scrollToBottom("smooth"));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось отправить голосовое");
      } finally {
        setUploading(false);
        setUploadProgress(0);
      }
    },
    [post?.id, effectiveCanPost, token, conversationId, scrollToBottom],
  );

  const handleQueueFiles = useCallback(
    (files: File[], currentText: string) => {
      if (!effectiveCanPost || files.length === 0) return;
      setAttachmentCaptionSeed(currentText);
      setPendingFiles((prev) => [...prev, ...files].slice(0, 10));
    },
    [effectiveCanPost],
  );

  const handleSendPendingAttachments = (options: {
    caption: string;
    photoQuality: PhotoUploadQuality;
  }) => {
    if (!post?.id || !effectiveCanPost || pendingFiles.length === 0) return;
    setError(null);
    const captionText = options.caption.trim() || undefined;
    const filesToSend = pendingFiles;
    const replyPreview = replyTo
      ? {
          id: replyTo.id,
          senderName: replyTo.senderName,
          content: replyTo.content,
          type: replyTo.type,
        }
      : null;

    setPendingFiles([]);
    setReplyTo(null);
    composerRef.current?.clearAfterSend();

    chatUploadQueue.enqueue({
      token,
      conversationId,
      files: filesToSend,
      caption: captionText,
      replyTo: replyPreview,
      threadRootId: post.id,
      photoQuality: options.photoQuality,
    });
    requestAnimationFrame(() => scrollToBottom("smooth"));
  };

  const handleToggleReaction = useCallback(
    async (messageId: string, emoji: string) => {
      if (!isEmployee) return;
      setOpenPickerMessageId(null);
      try {
        const res = await api.toggleReaction(token, conversationId, messageId, emoji);
        setComments((prev) =>
          prev.map((m) => (m.id === res.messageId ? { ...m, reactions: res.reactions } : m)),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось обновить реакцию");
      }
    },
    [conversationId, isEmployee, token],
  );

  const handleDeleteComment = useCallback(
    async (msg: ChatMessageDTO) => {
      try {
        const res = await api.deleteMessage(token, conversationId, msg.id);
        setComments((prev) =>
          prev.map((m) =>
            m.id === msg.id
              ? {
                  ...m,
                  content: "",
                  deletedAt: res.deletedAt,
                  attachments: [],
                  linkPreviews: [],
                  poll: null,
                }
              : m,
          ),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось удалить комментарий");
      }
    },
    [conversationId, token],
  );

  const handleCleanDiscussion = async () => {
    if (!post?.id || !canModerate || cleaning) return;
    setCleaning(true);
    setError(null);
    try {
      const res = await api.cleanConversationMessages(token, conversationId, {
        mode: "all",
        threadRootId: post.id,
      });
      const idSet = new Set(res.messageIds);
      setComments((prev) =>
        prev.map((m) =>
          idSet.has(m.id)
            ? {
                ...m,
                content: "",
                deletedAt: res.deletedAt,
                attachments: [],
                linkPreviews: [],
                poll: null,
              }
            : m,
        ),
      );
      setConfirmClean(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось очистить обсуждение");
    } finally {
      setCleaning(false);
    }
  };

  const handleJumpWithinThread = useCallback((messageId: string) => {
    const targetEl = listRef.current?.querySelector<HTMLElement>(
      `[data-message-id="${messageId}"]`,
    );
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedId(messageId);
      window.setTimeout(() => {
        setHighlightedId((prev) => (prev === messageId ? null : prev));
      }, 2000);
    }
  }, []);

  const loadMediaLibrary = useCallback(() => api.listMediaLibrary(token), [token]);

  const activeCommentsCount = useMemo(
    () => comments.filter((c) => !c.deletedAt).length,
    [comments],
  );

  if (!open || !post) return null;

  const displayPost = rootPost ?? post;

  return (
    <aside
      data-testid="post-discussion-drawer"
      className="fixed inset-0 z-40 flex h-full w-full flex-col border-l border-white/[0.08] bg-[#0e1621] sm:static sm:z-auto sm:w-[390px] sm:shrink-0 lg:w-[430px]"
    >
      {/* Header */}
      <div className="flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] bg-[var(--lsm-surface)] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <MessageSquare className="h-4 w-4 shrink-0 text-[var(--lsm-accent)]" />
          <div className="min-w-0">
            <h4 className="truncate text-sm font-semibold text-slate-100">
              {formatCommentHeaderLabel(
                activeCommentsCount > 0 ? activeCommentsCount : (displayPost.commentCount ?? 0),
              )}
            </h4>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {canModerate && activeCommentsCount > 0 && (
            confirmClean ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="clean-discussion-confirm-btn"
                  disabled={cleaning}
                  onClick={() => void handleCleanDiscussion()}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                >
                  {cleaning && <Loader2 className="h-3 w-3 animate-spin" />}
                  Очистить
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClean(false)}
                  className="rounded-lg px-2 py-1 text-[11px] text-slate-400 hover:bg-white/[0.06]"
                >
                  Отмена
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="clean-discussion-btn"
                onClick={() => setConfirmClean(true)}
                title="Очистить обсуждение"
                aria-label="Очистить обсуждение"
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-slate-400 transition hover:bg-red-500/15 hover:text-red-300"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Очистить</span>
              </button>
            )
          )}
          <button
            type="button"
            data-testid="post-discussion-close-btn"
            onClick={onClose}
            aria-label="Закрыть обсуждение"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Original Post Preview Card */}
      <div className="shrink-0 border-b border-white/[0.07] bg-[var(--lsm-surface-subtle)] px-4 py-3">
        <div className="mb-1 flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-semibold text-[var(--lsm-accent)]">
            {displayPost.senderName}
          </span>
          <span className="shrink-0 text-[10px] text-slate-400">
            {formatTimeHHMM(displayPost.createdAt)}
          </span>
        </div>
        {displayPost.deletedAt ? (
          <div className="text-xs italic text-slate-400">Пост удалён</div>
        ) : (
          <div className="max-h-36 overflow-y-auto lsm-scroll text-xs text-slate-200">
            {displayPost.content && (
              <MarkdownMessage
                content={displayPost.content}
                currentUserName={currentUserName}
              />
            )}
            {(displayPost.attachments?.length ?? 0) > 0 && (
              <div className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-400">
                <Paperclip className="h-3 w-3" />
                <span>Вложений: {displayPost.attachments?.length}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Thread Feed */}
      <div
        ref={listRef}
        className="tg-chat-bg lsm-scroll flex-1 overflow-y-auto px-3 py-3"
      >
        {hasMoreOlder && (
          <div className="mb-3 flex justify-center">
            <button
              type="button"
              disabled={loadingOlder}
              onClick={() => void handleLoadOlder()}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#17212b]/90 px-3 py-1 text-[11px] font-medium text-sky-300 hover:bg-[#1e2d3b] disabled:opacity-50"
            >
              {loadingOlder ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Загрузка...</span>
                </>
              ) : (
                <span>Загрузить ранние комментарии</span>
              )}
            </button>
          </div>
        )}

        {error && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-950/75 px-3 py-2 text-xs text-red-200">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Скрыть ошибку"
              className="shrink-0 text-red-300 hover:text-red-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-10 text-xs text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" />
            Загрузка комментариев...
          </div>
        ) : comments.length === 0 && threadUploadJobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-slate-400">
            <MessageSquare className="mb-2 h-6 w-6 text-slate-500" />
            <div>Комментариев пока нет</div>
            {effectiveCanPost && (
              <div className="mt-1 text-[11px] text-slate-500">
                Напишите первый комментарий к этому посту
              </div>
            )}
          </div>
        ) : (
          comments.map((msg, index) => {
            const prevMsg = index > 0 ? comments[index - 1] : undefined;
            const nextMsg = index < comments.length - 1 ? comments[index + 1] : undefined;
            const showDateSeparator =
              !prevMsg || !isSameCalendarDay(prevMsg.createdAt, msg.createdAt);
            const isSamePrev = isSameMessageGroup(prevMsg, msg);
            const isSameNext = isSameMessageGroup(msg, nextMsg);
            const liveSender = msg.senderId ? usersById?.[msg.senderId] : undefined;

            return (
              <MessageRow
                key={msg.id}
                msg={msg}
                token={token}
                currentUserId={currentUserId}
                currentUserName={currentUserName}
                senderAvatarUrl={liveSender ? liveSender.avatarUrl : msg.senderAvatarUrl}
                senderStatusEmoji={liveSender ? liveSender.statusEmoji : msg.senderStatusEmoji}
                senderStatusText={liveSender ? liveSender.statusText : msg.senderStatusText}
                isEmployee={isEmployee}
                canPost={effectiveCanPost}
                canModerate={canModerate}
                isSamePrev={isSamePrev}
                isSameNext={isSameNext}
                showDateSeparator={showDateSeparator}
                isHighlighted={highlightedId === msg.id}
                isReactionPickerOpen={openPickerMessageId === msg.id}
                isReadByPeer={false}
                onReply={(target) => {
                  if (!effectiveCanPost) return;
                  setEditingMessage(null);
                  setReplyTo({
                    id: target.id,
                    senderName: target.senderName,
                    content: target.content,
                    type: target.type,
                  });
                  composerRef.current?.focus();
                }}
                onToggleReactionPicker={(id) =>
                  setOpenPickerMessageId((prev) => (prev === id ? null : id))
                }
                onToggleReaction={(id, emoji) => void handleToggleReaction(id, emoji)}
                onOpenPinDialog={() => {}}
                onEdit={(target) => {
                  if (!effectiveCanPost || target.type !== "text" || target.deletedAt) return;
                  setReplyTo(null);
                  setEditingMessage(target);
                  composerRef.current?.focus();
                }}
                onDelete={(target) => void handleDeleteComment(target)}
                onForward={(target) => onForwardMessage?.(target)}
                onJumpToMessage={handleJumpWithinThread}
                onOpenLightbox={onOpenLightbox}
                onVotePoll={() => {}}
                onMediaLoad={() => {}}
                onOpenUserProfile={onOpenUserProfile}
              />
            );
          })
        )}

        {threadUploadJobs.map((job) => (
          <UploadingMessageRow
            key={job.id}
            job={job}
            onCancelFile={(jobId, fileId) => chatUploadQueue.cancelFile(jobId, fileId)}
            onCancelJob={(jobId) => chatUploadQueue.cancelJob(jobId)}
            onRetryJob={(jobId) => chatUploadQueue.retryJob(jobId)}
          />
        ))}
      </div>

      {/* Thread Composer */}
      <MessageComposer
        ref={composerRef}
        conversationId={conversationId}
        draftKey={`${conversationId}:thread:${post.id}`}
        token={token}
        isEmployee={isEmployee}
        canPost={effectiveCanPost}
        readOnlyReason={effectiveReadOnlyReason}
        allowPolls={false}
        allowSchedule={false}
        members={members}
        replyTo={replyTo}
        editingMessage={editingMessage}
        sending={sending}
        uploading={uploading}
        uploadProgress={uploadProgress}
        scheduling={false}
        scheduledCount={0}
        onCancelReply={() => setReplyTo(null)}
        onCancelEdit={() => setEditingMessage(null)}
        onSendMessage={handleSendMessage}
        onSaveEdit={handleSaveEdit}
        onSelectMediaItem={handleSelectMediaItem}
        onSendVoice={handleSendVoice}
        onQueueFiles={handleQueueFiles}
        onOpenScheduleModal={() => {}}
        onOpenScheduledDrawer={() => {}}
        onOpenPollModal={() => {}}
        onRequestEditLastOwn={() => {
          if (!effectiveCanPost || !currentUserId) return;
          for (let i = commentsRef.current.length - 1; i >= 0; i -= 1) {
            const m = commentsRef.current[i]!;
            if (!m.deletedAt && m.type === "text" && m.senderId === currentUserId) {
              setReplyTo(null);
              setEditingMessage(m);
              return;
            }
          }
        }}
        onComposerError={setError}
        loadMediaLibrary={loadMediaLibrary}
      />

      {pendingFiles.length > 0 && (
        <AttachmentComposerModal
          files={pendingFiles}
          initialCaption={attachmentCaptionSeed}
          submitting={false}
          onAddFiles={(extra) => setPendingFiles((prev) => [...prev, ...extra].slice(0, 10))}
          onRemoveFile={(idx) =>
            setPendingFiles((prev) => prev.filter((_, fileIdx) => fileIdx !== idx))
          }
          onClose={() => setPendingFiles([])}
          onSend={handleSendPendingAttachments}
        />
      )}
    </aside>
  );
}
