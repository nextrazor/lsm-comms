import {
  type AiMessageFeedback,
  type AttachmentDTO,
  type ChatMessageDTO,
  type ConversationAiProgressEventDTO,
  type ConversationType,
  computeMessageGrouping,
  isPlushkinAiMessage,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  type PublicUser,
} from "@lsm/shared/client";
import { Loader2, X } from "lucide-react";
import {
  memo,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isSameCalendarDay } from "../../lib/uiHelpers";
import { MessageRow, type MessageRowProps } from "./MessageRow";
import { PlushkinAiProgressBubble } from "./PlushkinAiBlocks";
import {
  captureVisibleMessageAnchor,
  restoreVisibleMessageAnchor,
  type VisibleMessageAnchor,
} from "./scrollAnchor";
import { ConversationUploadRows } from "./UploadingMessageRow";

const WINDOW_THRESHOLD = 300;
const WINDOW_INITIAL = 250;
const WINDOW_STEP = 60;
const WINDOW_MAX = 350;
const ESTIMATED_ROW_HEIGHT = 72;

export interface MessageFeedListProps {
  messages: ChatMessageDTO[];
  conversationId: string;
  threadRootId?: string;
  topicId?: string;
  uploadHidden?: boolean;
  onUploadCountChange?: (count: number) => void;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
  scrollToTailNonce?: number;
  token: string;
  currentUserId?: string;
  currentUserName?: string;
  usersById?: Record<string, PublicUser>;
  isEmployee: boolean;
  canPost: boolean;
  canModerate: boolean;
  conversationType?: ConversationType;
  commentsEnabled?: boolean;
  selectionMode?: boolean;
  selectedMessageSet?: Set<string>;
  onToggleSelect?: (id: string) => void;
  onOpenDiscussion?: (post: ChatMessageDTO) => void;
  highlightedId: string | null;
  openPickerMessageId: string | null;
  peerReadMs?: number;
  animatedIds?: Set<string>;
  hasMoreOlder: boolean;
  loadingOlder: boolean;
  loadOlderLabel: string;
  loadOlderTestId?: string;
  onLoadOlder: () => void;
  error: string | null;
  onClearError: () => void;
  onReply: (msg: ChatMessageDTO) => void;
  onToggleReactionPicker: (id: string) => void;
  onToggleReaction: (id: string, emoji: string) => void;
  onOpenPinDialog: (msg: ChatMessageDTO) => void;
  onEdit: (msg: ChatMessageDTO) => void;
  onDelete: (msg: ChatMessageDTO) => void;
  onForward: (msg: ChatMessageDTO) => void;
  onJumpToMessage: (id: string) => void;
  onOpenLightbox: (att: AttachmentDTO) => void;
  onVotePoll: (pollId: string, optionIds: string[], mode?: "toggle" | "replace") => void;
  onMediaLoad: () => void;
  onOpenUserProfile?: (userId: string) => void;
  aiProgress?: ConversationAiProgressEventDTO | null;
  isPlushkinBotChat?: boolean;
  isFeedbackChannel?: boolean;
  onStopAi?: () => void;
  onSendAiFollowUp?: (prompt: string) => void;
  onRegenerateAi?: (
    msg: ChatMessageDTO,
    opts?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
  ) => void;
  onAiFeedback?: (msg: ChatMessageDTO, feedback: AiMessageFeedback | null) => void;
  onSwitchAiVersion?: (msg: ChatMessageDTO, versionIndex: number) => void;
  emptyOrLoading?: ReactNode;
  onOpenContextMenu?: MessageRowProps["onOpenContextMenu"];
}

export const MessageFeedList = memo(function MessageFeedList({
  messages,
  conversationId,
  threadRootId,
  topicId,
  uploadHidden = false,
  onUploadCountChange,
  scrollContainerRef,
  scrollToTailNonce = 0,
  token,
  currentUserId,
  currentUserName,
  usersById,
  isEmployee,
  canPost,
  canModerate,
  conversationType,
  commentsEnabled = false,
  selectionMode = false,
  selectedMessageSet,
  onToggleSelect,
  onOpenDiscussion,
  highlightedId,
  openPickerMessageId,
  peerReadMs = Number.NaN,
  animatedIds,
  hasMoreOlder,
  loadingOlder,
  loadOlderLabel,
  loadOlderTestId,
  onLoadOlder,
  error,
  onClearError,
  onReply,
  onToggleReactionPicker,
  onToggleReaction,
  onOpenPinDialog,
  onEdit,
  onDelete,
  onForward,
  onJumpToMessage,
  onOpenLightbox,
  onVotePoll,
  onMediaLoad,
  onOpenUserProfile,
  aiProgress,
  isPlushkinBotChat = false,
  isFeedbackChannel = false,
  onStopAi,
  onSendAiFollowUp,
  onRegenerateAi,
  onAiFeedback,
  onSwitchAiVersion,
  emptyOrLoading,
  onOpenContextMenu,
}: MessageFeedListProps) {
  const scopeKey = `${conversationId}:${threadRootId ?? ""}:${topicId ?? ""}`;
  const [windowState, setWindowState] = useState<{
    scopeKey: string;
    start: number;
    end: number;
    pinnedToTail: boolean;
  }>(() => ({
    scopeKey,
    start: Math.max(0, messages.length - WINDOW_INITIAL),
    end: messages.length,
    pinnedToTail: true,
  }));

  const prevMetaRef = useRef<{ scopeKey: string; len: number; firstId: string | null }>({
    scopeKey,
    len: messages.length,
    firstId: messages[0]?.id ?? null,
  });
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const bottomSentinelRef = useRef<HTMLDivElement>(null);
  const scrollAnchorRef = useRef<{
    anchor: VisibleMessageAnchor;
    fromStart: number;
    fromEnd: number;
  } | null>(null);

  const isWindowed = messages.length > WINDOW_THRESHOLD;
  const { effStart, effEnd } = useMemo(() => {
    if (!isWindowed) return { effStart: 0, effEnd: messages.length };
    const sameScope = windowState.scopeKey === scopeKey;
    let start = sameScope ? windowState.start : Math.max(0, messages.length - WINDOW_INITIAL);
    let end = !sameScope || windowState.pinnedToTail ? messages.length : windowState.end;
    end = Math.min(
      messages.length,
      Math.max(end, Math.min(messages.length, start + WINDOW_INITIAL)),
    );
    start = Math.max(0, Math.min(start, end - Math.min(messages.length, WINDOW_INITIAL)));

    if (highlightedId) {
      const idx = messages.findIndex((m) => m.id === highlightedId);
      if (idx !== -1 && (idx < start || idx >= end)) {
        start = Math.max(0, idx - 60);
        end = Math.min(messages.length, Math.max(idx + 60, start + WINDOW_INITIAL));
      }
    }
    return { effStart: start, effEnd: end };
  }, [isWindowed, windowState, scopeKey, messages, highlightedId]);

  useEffect(() => {
    const prev = prevMetaRef.current;
    const firstId = messages[0]?.id ?? null;
    if (prev.scopeKey !== scopeKey) {
      prevMetaRef.current = { scopeKey, len: messages.length, firstId };
      scrollAnchorRef.current = null;
      setWindowState({
        scopeKey,
        start: Math.max(0, messages.length - WINDOW_INITIAL),
        end: messages.length,
        pinnedToTail: true,
      });
      return;
    }
    const delta = messages.length - prev.len;
    const prepended = delta > 0 && prev.firstId !== null && firstId !== prev.firstId;
    prevMetaRef.current = { scopeKey, len: messages.length, firstId };

    if (messages.length <= WINDOW_THRESHOLD) {
      scrollAnchorRef.current = null;
      setWindowState((cur) =>
        cur.scopeKey === scopeKey &&
        cur.start === 0 &&
        cur.end === messages.length &&
        cur.pinnedToTail
          ? cur
          : { scopeKey, start: 0, end: messages.length, pinnedToTail: true },
      );
      return;
    }

    setWindowState((cur) => {
      if (cur.scopeKey !== scopeKey)
        return {
          scopeKey,
          start: Math.max(0, messages.length - WINDOW_INITIAL),
          end: messages.length,
          pinnedToTail: true,
        };
      if (prepended) {
        if (cur.start === 0) {
          const nextEnd = Math.min(messages.length, WINDOW_MAX);
          return {
            scopeKey,
            start: 0,
            end: nextEnd,
            pinnedToTail: nextEnd >= messages.length,
          };
        }
        const shiftedStart = Math.min(messages.length, cur.start + delta);
        const shiftedEnd = Math.min(messages.length, cur.end + delta);
        return {
          scopeKey,
          start: shiftedStart,
          end: shiftedEnd,
          pinnedToTail: cur.pinnedToTail || shiftedEnd >= messages.length,
        };
      }
      if (delta > 0 && (cur.pinnedToTail || cur.end >= prev.len)) {
        const nextEnd = messages.length;
        // Trim head in batches instead of every single incoming message to avoid constant top-DOM churn
        const shouldTrimHead = nextEnd - cur.start > WINDOW_MAX + WINDOW_STEP;
        const nextStart = shouldTrimHead ? Math.max(0, nextEnd - WINDOW_MAX) : cur.start;
        if (nextStart !== cur.start && scrollContainerRef?.current) {
          const el = scrollContainerRef.current;
          const distBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          if (distBottom > 140) {
            scrollAnchorRef.current = {
              anchor: captureVisibleMessageAnchor(el),
              fromStart: cur.start,
              fromEnd: cur.end,
            };
          }
        }
        return cur.start === nextStart && cur.end === nextEnd && cur.pinnedToTail
          ? cur
          : { scopeKey, start: nextStart, end: nextEnd, pinnedToTail: true };
      }
      if (delta < 0) {
        const clampedEnd = Math.min(messages.length, cur.end);
        const clampedStart = Math.max(0, Math.min(cur.start, clampedEnd - WINDOW_INITIAL));
        return {
          scopeKey,
          start: clampedStart,
          end: clampedEnd,
          pinnedToTail: clampedEnd >= messages.length,
        };
      }
      return cur;
    });
  }, [messages, scopeKey, scrollContainerRef]);

  useEffect(() => {
    if (scrollToTailNonce <= 0) return;
    scrollAnchorRef.current = null;
    setWindowState({
      scopeKey,
      start: Math.max(0, messages.length - WINDOW_INITIAL),
      end: messages.length,
      pinnedToTail: true,
    });
  }, [scrollToTailNonce, scopeKey, messages.length]);

  useLayoutEffect(() => {
    const saved = scrollAnchorRef.current;
    const container = scrollContainerRef?.current;
    if (!saved || !container) return;
    if (saved.fromStart === effStart && saved.fromEnd === effEnd) return;
    scrollAnchorRef.current = null;
    restoreVisibleMessageAnchor(container, saved.anchor);
  }, [effStart, effEnd, scrollContainerRef]);

  useEffect(() => {
    const root = scrollContainerRef?.current;
    if (!isWindowed || !root || typeof IntersectionObserver === "undefined") return;
    const topEl = topSentinelRef.current;
    const bottomEl = bottomSentinelRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          if (entry.target === topEl && effStart > 0) {
            // Do not shift window while container is still at scrollTop === 0 before initial scroll-to-bottom
            if (root.scrollTop === 0 && root.scrollHeight > root.clientHeight) continue;
            const nextStart = Math.max(0, effStart - WINDOW_STEP);
            const nextEnd = Math.min(messages.length, nextStart + WINDOW_MAX);
            if (nextStart === effStart && nextEnd === effEnd) continue;
            scrollAnchorRef.current = {
              anchor: captureVisibleMessageAnchor(root),
              fromStart: effStart,
              fromEnd: effEnd,
            };
            setWindowState((cur) =>
              cur.start === nextStart && cur.end === nextEnd
                ? cur
                : {
                    scopeKey,
                    start: nextStart,
                    end: nextEnd,
                    pinnedToTail: nextEnd >= messages.length,
                  },
            );
          } else if (entry.target === bottomEl && effEnd < messages.length) {
            const nextEnd = Math.min(messages.length, effEnd + WINDOW_STEP);
            const nextStart = Math.max(0, nextEnd - WINDOW_MAX);
            if (nextStart === effStart && nextEnd === effEnd) continue;
            scrollAnchorRef.current = {
              anchor: captureVisibleMessageAnchor(root),
              fromStart: effStart,
              fromEnd: effEnd,
            };
            setWindowState((cur) =>
              cur.start === nextStart && cur.end === nextEnd
                ? cur
                : {
                    scopeKey,
                    start: nextStart,
                    end: nextEnd,
                    pinnedToTail: nextEnd >= messages.length,
                  },
            );
          }
        }
      },
      { root, rootMargin: "500px 0px" },
    );
    if (topEl) observer.observe(topEl);
    if (bottomEl) observer.observe(bottomEl);
    return () => observer.disconnect();
  }, [isWindowed, scrollContainerRef, effStart, effEnd, messages.length, scopeKey]);

  const grouping = useMemo(() => computeMessageGrouping(messages), [messages]);
  const visibleMessages = useMemo(
    () =>
      effStart === 0 && effEnd === messages.length ? messages : messages.slice(effStart, effEnd),
    [messages, effStart, effEnd],
  );

  return (
    <>
      {hasMoreOlder && (
        <div className="mb-3 flex justify-center">
          <button
            type="button"
            data-testid={loadOlderTestId}
            disabled={loadingOlder}
            onClick={onLoadOlder}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/90 px-3.5 py-1 text-xs font-medium text-sky-300 shadow-sm transition-colors hover:bg-surface-elevated disabled:opacity-50"
          >
            {loadingOlder ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Загрузка…</span>
              </>
            ) : (
              <span>{loadOlderLabel}</span>
            )}
          </button>
        </div>
      )}

      {error && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-950/75 px-3 py-2 text-xs text-red-200 shadow-sm">
          <span>{error}</span>
          <button
            type="button"
            onClick={onClearError}
            className="shrink-0 text-red-300 hover:text-red-100"
            aria-label="Скрыть ошибку"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {emptyOrLoading}

      {isWindowed && effStart > 0 && (
        <div
          ref={topSentinelRef}
          aria-hidden="true"
          style={{ height: effStart * ESTIMATED_ROW_HEIGHT, overflowAnchor: "none" }}
        />
      )}

      {(() => {
        let latestAiId: string | null = null;
        for (let k = messages.length - 1; k >= 0; k -= 1) {
          const item = messages[k];
          const isPlushkin =
            item &&
            (isPlushkinAiMessage(item) || (isPlushkinBotChat && item.senderRole === "ai_agent"));
          if (item && !item.deletedAt && isPlushkin) {
            latestAiId = item.id;
            break;
          }
        }
        return visibleMessages.map((msg, localIdx) => {
          const i = effStart + localIdx;
          const prev = i > 0 ? messages[i - 1] : undefined;
          const group = grouping[i];
          const live = msg.senderId ? usersById?.[msg.senderId] : undefined;
          return (
            <MessageRow
              key={msg.id}
              msg={msg}
              token={token}
              currentUserId={currentUserId}
              currentUserName={currentUserName}
              senderAvatarUrl={live ? live.avatarUrl : msg.senderAvatarUrl}
              senderStatusEmoji={live ? live.statusEmoji : msg.senderStatusEmoji}
              senderStatusText={live ? live.statusText : msg.senderStatusText}
              isEmployee={isEmployee}
              canPost={canPost}
              canModerate={canModerate}
              conversationType={conversationType}
              commentsEnabled={commentsEnabled}
              selectionMode={selectionMode}
              isSelected={selectedMessageSet?.has(msg.id) ?? false}
              onToggleSelect={onToggleSelect}
              onOpenDiscussion={onOpenDiscussion}
              isSamePrev={group?.isGroupedWithPrev ?? false}
              isSameNext={group ? !group.isLastInGroup : false}
              showDateSeparator={!prev || !isSameCalendarDay(prev.createdAt, msg.createdAt)}
              isHighlighted={highlightedId === msg.id}
              isReactionPickerOpen={openPickerMessageId === msg.id}
              isReadByPeer={Number.isFinite(peerReadMs) && Date.parse(msg.createdAt) <= peerReadMs}
              animateEntrance={animatedIds?.has(msg.id) ?? false}
              isLatestAi={msg.id === latestAiId}
              isPlushkinBotChat={isPlushkinBotChat}
              isFeedbackChannel={isFeedbackChannel}
              onSendAiFollowUp={onSendAiFollowUp}
              onRegenerateAi={onRegenerateAi}
              onAiFeedback={onAiFeedback}
              onSwitchAiVersion={onSwitchAiVersion}
              onReply={onReply}
              onToggleReactionPicker={onToggleReactionPicker}
              onToggleReaction={onToggleReaction}
              onOpenPinDialog={onOpenPinDialog}
              onEdit={onEdit}
              onDelete={onDelete}
              onForward={onForward}
              onJumpToMessage={onJumpToMessage}
              onOpenLightbox={onOpenLightbox}
              onVotePoll={onVotePoll}
              onMediaLoad={onMediaLoad}
              onOpenUserProfile={onOpenUserProfile}
              onOpenContextMenu={onOpenContextMenu}
            />
          );
        });
      })()}

      {isWindowed && effEnd < messages.length && (
        <div
          ref={bottomSentinelRef}
          aria-hidden="true"
          style={{
            height: (messages.length - effEnd) * ESTIMATED_ROW_HEIGHT,
            overflowAnchor: "none",
          }}
        />
      )}

      {effEnd >= messages.length && aiProgress && (
        <PlushkinAiProgressBubble progress={aiProgress} onStop={onStopAi} />
      )}

      {effEnd >= messages.length && (
        <ConversationUploadRows
          conversationId={conversationId}
          threadRootId={threadRootId}
          hidden={uploadHidden}
          onCountChange={onUploadCountChange}
        />
      )}
    </>
  );
});
