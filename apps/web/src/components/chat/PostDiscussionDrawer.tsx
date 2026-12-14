import type {
  AttachmentDTO,
  ChatMessageDTO,
  ConversationMemberDTO,
  MediaLibraryItemDTO,
  PublicUser,
  ReplyPreviewDTO,
} from "@lsm/shared/client";
import { Eraser, Loader2, MessageSquare, Paperclip, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { useWebBackDismiss } from "../../hooks/useMobileBackNav";
import type { PhotoUploadQuality } from "../../lib/imageUpload";
import { toTombstoneMessage, useConversationMessages } from "../../lib/useConversationMessages";
import { getOpenModalCount } from "../../lib/useModalA11y";
import { formatTimeHHMM } from "./chatUtils";
import { MarkdownMessage } from "./MarkdownMessage";
import { MessageComposer, type MessageComposerHandle } from "./MessageComposer";
import { MessageFeedList } from "./MessageFeedList";
import { captureVisibleMessageAnchor, restoreVisibleMessageAnchor } from "./scrollAnchor";
import { useHasConversationUploads } from "./UploadingMessageRow";

const AttachmentComposerModal = lazy(() =>
  import("../AttachmentComposerModal").then((m) => ({ default: m.AttachmentComposerModal })),
);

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
  const m100 = count % 100;
  const m10 = count % 10;
  if (m10 === 1 && m100 !== 11) return `${count} комментарий`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return `${count} комментария`;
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
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [cleaning, setCleaning] = useState(false);
  const [confirmClean, setConfirmClean] = useState(false);
  const [replyTo, setReplyTo] = useState<ReplyPreviewDTO | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessageDTO | null>(null);
  const [openPickerId, setOpenPickerId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [captionSeed, setCaptionSeed] = useState("");

  const listRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<MessageComposerHandle>(null);
  const replyToRef = useRef(replyTo);
  replyToRef.current = replyTo;
  useWebBackDismiss(open && Boolean(post), onClose);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = listRef.current;
    if (!el) return;
    if (behavior === "smooth") el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    else el.scrollTop = el.scrollHeight;
  }, []);

  const {
    messages: comments,
    setMessages: setComments,
    rootMessage: rootPost,
    setRootMessage: setRootPost,
    loading,
    loadingOlder,
    hasMoreOlder,
    error,
    setError,
    loadOlder,
    sendMedia,
    enqueueFiles,
    toggleReaction,
  } = useConversationMessages({
    conversationId,
    token,
    threadRootId: post?.id,
    enabled: open && Boolean(post?.id),
    currentUserId,
    currentUserName,
    onNewMessage: () => requestAnimationFrame(() => scrollToBottom("smooth")),
    onDeletedIds: (ids) => {
      const set = new Set(ids);
      setEditingMessage((p) => (p && set.has(p.id) ? null : p));
    },
  });
  const hasThreadUploads = useHasConversationUploads(conversationId, post?.id);
  const commentsRef = useRef(comments);
  commentsRef.current = comments;

  useEffect(() => {
    setRootPost(post);
    setReplyTo(null);
    setEditingMessage(null);
    setOpenPickerId(null);
    setConfirmClean(false);
    setPendingFiles([]);
  }, [post, setRootPost]);
  useEffect(() => {
    if (!loading && open && post?.id) requestAnimationFrame(() => scrollToBottom("auto"));
  }, [loading, open, post?.id, scrollToBottom]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || getOpenModalCount() > 0) return;
      if (openPickerId) setOpenPickerId(null);
      else if (editingMessage) setEditingMessage(null);
      else if (replyTo) setReplyTo(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, openPickerId, editingMessage, replyTo, onClose]);

  const handleLoadOlder = useCallback(async () => {
    const el = listRef.current;
    const anchor = el ? captureVisibleMessageAnchor(el) : null;
    const res = await loadOlder();
    if (res?.messages.length && el && anchor)
      requestAnimationFrame(() => {
        restoreVisibleMessageAnchor(el, anchor);
      });
  }, [loadOlder]);

  const effectiveCanPost = Boolean(
    open && post && !rootPost?.deletedAt && commentsEnabled && canComment,
  );
  const readOnlyMsg = !commentsEnabled
    ? "Комментарии к постам отключены администратором канала"
    : rootPost?.deletedAt
      ? "Исходный пост удалён"
      : commentReadOnlyReason || "Отправка комментариев недоступна";

  const appendNewComment = useCallback(
    (msg: ChatMessageDTO) => {
      setComments((p) => (p.some((m) => m.id === msg.id) ? p : [...p, msg]));
      setReplyTo(null);
      requestAnimationFrame(() => scrollToBottom("smooth"));
    },
    [scrollToBottom, setComments],
  );

  const runCommentSend = useCallback(
    async (fallbackErr: string, fn: () => Promise<ChatMessageDTO>) => {
      if (!post?.id || !effectiveCanPost || sending || uploading) return false;
      setSending(true);
      setError(null);
      try {
        appendNewComment(await fn());
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : fallbackErr);
        return false;
      } finally {
        setSending(false);
      }
    },
    [post?.id, effectiveCanPost, sending, uploading, appendNewComment, setError],
  );

  const handleSendMessage = useCallback(
    (text: string) =>
      runCommentSend(
        "Не удалось отправить комментарий",
        async () =>
          (
            await api.sendMessage(token, conversationId, text, {
              replyToId: replyToRef.current?.id,
              threadRootId: post!.id,
            })
          ).message,
      ),
    [runCommentSend, token, conversationId, post],
  );

  const handleSaveEdit = useCallback(
    async (id: string, text: string): Promise<boolean> => {
      if (!effectiveCanPost || sending || uploading) return false;
      setSending(true);
      setError(null);
      try {
        const res = await api.editMessage(token, conversationId, id, text);
        setComments((p) => p.map((m) => (m.id === res.message.id ? res.message : m)));
        setEditingMessage(null);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось сохранить комментарий");
        return false;
      } finally {
        setSending(false);
      }
    },
    [effectiveCanPost, sending, uploading, token, conversationId, setComments, setError],
  );

  const handleSelectMedia = useCallback(
    (kind: "sticker" | "gif", item: MediaLibraryItemDTO) =>
      runCommentSend(
        "Не удалось отправить стикер или GIF",
        async () => (await sendMedia(kind, item, replyToRef.current)).message,
      ),
    [runCommentSend, sendMedia],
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
          onProgress: setUploadProgress,
        });
        appendNewComment(res.message);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось отправить голосовое");
      } finally {
        setUploading(false);
        setUploadProgress(0);
      }
    },
    [post?.id, effectiveCanPost, token, conversationId, appendNewComment, setError],
  );

  const activeCommentsCount = useMemo(
    () => comments.filter((c) => !c.deletedAt).length,
    [comments],
  );
  const loadMediaLibrary = useCallback(() => api.listMediaLibrary(token), [token]);
  const noop = useCallback(() => {}, []);
  const handleClearError = useCallback(() => setError(null), [setError]);
  const handleLoadOlderClick = useCallback(() => {
    void handleLoadOlder();
  }, [handleLoadOlder]);
  const handleReplyComment = useCallback(
    (t: ChatMessageDTO) => {
      if (!effectiveCanPost) return;
      setEditingMessage(null);
      setReplyTo({ id: t.id, senderName: t.senderName, content: t.content, type: t.type });
      composerRef.current?.focus();
    },
    [effectiveCanPost],
  );
  const handleTogglePicker = useCallback(
    (id: string) => setOpenPickerId((p) => (p === id ? null : id)),
    [],
  );
  const handleToggleReaction = useCallback(
    async (id: string, emoji: string) => {
      if (!isEmployee) return;
      setOpenPickerId(null);
      try {
        const res = await toggleReaction({ id } as ChatMessageDTO, emoji);
        setComments((p) =>
          p.map((m) => (m.id === res.messageId ? { ...m, reactions: res.reactions } : m)),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось обновить реакцию");
      }
    },
    [isEmployee, toggleReaction, setComments, setError],
  );
  const handleEditComment = useCallback(
    (t: ChatMessageDTO) => {
      if (!effectiveCanPost || t.type !== "text" || t.deletedAt) return;
      setReplyTo(null);
      setEditingMessage(t);
      composerRef.current?.focus();
    },
    [effectiveCanPost],
  );
  const handleDeleteComment = useCallback(
    async (t: ChatMessageDTO) => {
      try {
        const res = await api.deleteMessage(token, conversationId, t.id);
        setComments((p) =>
          p.map((m) => (m.id === t.id ? toTombstoneMessage(m, res.deletedAt) : m)),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось удалить комментарий");
      }
    },
    [token, conversationId, setComments, setError],
  );
  const handleForwardComment = useCallback(
    (t: ChatMessageDTO) => onForwardMessage?.(t),
    [onForwardMessage],
  );
  const handleJumpComment = useCallback((id: string) => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedId(id);
    window.setTimeout(() => setHighlightedId((p) => (p === id ? null : p)), 2000);
  }, []);

  if (!open || !post) return null;
  const displayPost = rootPost ?? post;

  return (
    <aside
      data-testid="post-discussion-drawer"
      className="fixed inset-x-0 top-0 z-40 flex h-[var(--lsm-vh,100dvh)] w-full flex-col border-l border-line bg-canvas sm:static sm:z-auto sm:h-full sm:w-[390px] sm:shrink-0 lg:w-[430px]"
    >
      <div className="flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <MessageSquare className="h-4 w-4 shrink-0 text-accent" />
          <h4 className="truncate text-sm font-semibold text-fg">
            {formatCommentHeaderLabel(
              activeCommentsCount > 0 ? activeCommentsCount : (displayPost.commentCount ?? 0),
            )}
          </h4>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {canModerate &&
            activeCommentsCount > 0 &&
            (confirmClean ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="clean-discussion-confirm-btn"
                  disabled={cleaning}
                  onClick={async () => {
                    if (!post?.id || cleaning) return;
                    setCleaning(true);
                    setError(null);
                    try {
                      const res = await api.cleanConversationMessages(token, conversationId, {
                        mode: "all",
                        threadRootId: post.id,
                      });
                      const set = new Set(res.messageIds);
                      setComments((p) =>
                        p.map((m) => (set.has(m.id) ? toTombstoneMessage(m, res.deletedAt) : m)),
                      );
                      setConfirmClean(false);
                    } catch (err) {
                      setError(
                        err instanceof Error ? err.message : "Не удалось очистить обсуждение",
                      );
                    } finally {
                      setCleaning(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                >
                  {cleaning && <Loader2 className="h-3 w-3 animate-spin" />}Очистить
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClean(false)}
                  className="rounded-lg px-2 py-1 text-[11px] text-fg-muted hover:bg-tint-strong"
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
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-fg-muted transition hover:bg-red-500/15 hover:text-red-300"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Очистить</span>
              </button>
            ))}
          <button
            type="button"
            data-testid="post-discussion-close-btn"
            onClick={onClose}
            aria-label="Закрыть обсуждение"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted transition hover:bg-tint-strong hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="shrink-0 border-b border-line bg-surface-subtle px-4 py-3">
        <div className="mb-1 flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-semibold text-accent">{displayPost.senderName}</span>
          <span className="shrink-0 text-[10px] text-fg-muted">
            {formatTimeHHMM(displayPost.createdAt)}
          </span>
        </div>
        {displayPost.deletedAt ? (
          <div className="text-xs italic text-fg-muted">Пост удалён</div>
        ) : (
          <div className="lsm-scroll max-h-36 overflow-y-auto text-xs text-fg-secondary">
            {displayPost.content && (
              <MarkdownMessage content={displayPost.content} currentUserName={currentUserName} />
            )}
            {(displayPost.attachments?.length ?? 0) > 0 && (
              <div className="mt-1.5 flex items-center gap-1 text-[11px] text-fg-muted">
                <Paperclip className="h-3 w-3" />
                <span>Вложений: {displayPost.attachments?.length}</span>
              </div>
            )}
          </div>
        )}
      </div>

      <div
        ref={listRef}
        className="tg-chat-bg lsm-scroll flex-1 overflow-y-auto px-3 py-3 [overflow-anchor:none]"
      >
        <MessageFeedList
          messages={comments}
          conversationId={conversationId}
          threadRootId={post.id}
          scrollContainerRef={listRef}
          token={token}
          currentUserId={currentUserId}
          currentUserName={currentUserName}
          usersById={usersById}
          isEmployee={isEmployee}
          canPost={effectiveCanPost}
          canModerate={canModerate}
          highlightedId={highlightedId}
          openPickerMessageId={openPickerId}
          hasMoreOlder={hasMoreOlder}
          loadingOlder={loadingOlder}
          loadOlderLabel="Загрузить ранние комментарии"
          onLoadOlder={handleLoadOlderClick}
          error={error}
          onClearError={handleClearError}
          onReply={handleReplyComment}
          onToggleReactionPicker={handleTogglePicker}
          onToggleReaction={handleToggleReaction}
          onOpenPinDialog={noop}
          onEdit={handleEditComment}
          onDelete={handleDeleteComment}
          onForward={handleForwardComment}
          onJumpToMessage={handleJumpComment}
          onOpenLightbox={onOpenLightbox}
          onVotePoll={noop}
          onMediaLoad={noop}
          onOpenUserProfile={onOpenUserProfile}
          emptyOrLoading={
            loading ? (
              <div className="flex items-center justify-center py-10 text-xs text-fg-muted">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-400" />
                Загрузка комментариев...
              </div>
            ) : comments.length === 0 && !hasThreadUploads ? (
              <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-fg-muted">
                <MessageSquare className="mb-2 h-6 w-6 text-fg-dim" />
                <div>Комментариев пока нет</div>
                {effectiveCanPost && (
                  <div className="mt-1 text-[11px] text-fg-dim">
                    Напишите первый комментарий к этому посту
                  </div>
                )}
              </div>
            ) : null
          }
        />
      </div>

      <MessageComposer
        ref={composerRef}
        conversationId={conversationId}
        draftKey={`${conversationId}:thread:${post.id}`}
        token={token}
        isEmployee={isEmployee}
        canPost={effectiveCanPost}
        readOnlyReason={readOnlyMsg}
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
        onSelectMediaItem={handleSelectMedia}
        onSendVoice={handleSendVoice}
        onQueueFiles={(files, txt) => {
          if (effectiveCanPost && files.length) {
            setCaptionSeed(txt);
            setPendingFiles((p) => [...p, ...files].slice(0, 10));
          }
        }}
        onOpenScheduleModal={() => {}}
        onOpenScheduledDrawer={() => {}}
        onOpenPollModal={() => {}}
        onRequestEditLastOwn={() => {
          if (!effectiveCanPost || !currentUserId) return;
          for (let i = commentsRef.current.length - 1; i >= 0; i--) {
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
              if (!post?.id || !effectiveCanPost || !pendingFiles.length) return;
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
              requestAnimationFrame(() => scrollToBottom("smooth"));
            }}
          />
        </Suspense>
      )}
    </aside>
  );
}
