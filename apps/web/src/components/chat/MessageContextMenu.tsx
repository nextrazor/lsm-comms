import {
  CHAT_QUICK_REACTIONS,
  type ChatMessageDTO,
  canShowMessageAction,
  extractFirstCustomEmojiId,
  extractMediaLibraryItemId,
  MESSAGE_ACTION_LABELS,
  MESSAGE_ACTION_ORDER,
  type MessageAction,
  type MessageActionContext,
} from "@lsm/shared/client";
import {
  BookmarkPlus,
  Copy,
  Forward,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Quote,
  Reply,
  Sparkles,
  SquareCheck,
  TextSelect,
  Trash2,
} from "lucide-react";
import { Fragment, lazy, type ReactNode, Suspense, useState } from "react";
import { recordRecentEmoji } from "../../lib/emojiStorage";
import { dispatchOpenEmojiPack, EmojiGlyph } from "../EmojiRenderer";
import {
  ContextMenuItem,
  type ContextMenuPoint,
  ContextMenuSeparator,
  ContextMenuSurface,
} from "../ui/ContextMenuSurface";
import { formatMessagePreview, parseMediaContent } from "./chatUtils";
import { dispatchOpenMediaLibraryItem } from "./MediaLibraryItemModal";

const FullEmojiPicker = lazy(() =>
  import("../FullEmojiPicker").then((m) => ({ default: m.FullEmojiPicker })),
);

export interface MessageContextMenuTarget {
  msg: ChatMessageDTO;
  point: ContextMenuPoint;
  selectedText?: string;
  /** "touch" = opened by long-press: dimmed backdrop + message preview strip. */
  source?: "touch" | "pointer";
}

type HandledAction = Exclude<MessageAction, "react" | "copy">;

export interface MessageContextMenuProps {
  target: MessageContextMenuTarget;
  ctx: MessageActionContext;
  quickReactions?: readonly string[];
  onClose: () => void;
  onReact: (msg: ChatMessageDTO, emoji: string) => void;
  onQuoteSelection?: (msg: ChatMessageDTO, quoteText: string) => void;
  handlers: Partial<Record<HandledAction, (msg: ChatMessageDTO) => void>>;
}

const copyToClipboard = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {
    console.warn("[chat] clipboard write failed", err);
  }
};

/** Telegram-style message menu: quick reactions strip on top, action list below. */
export function MessageContextMenu({
  target,
  ctx,
  quickReactions = CHAT_QUICK_REACTIONS,
  onClose,
  onReact,
  onQuoteSelection,
  handlers,
}: MessageContextMenuProps) {
  const { msg, point, selectedText } = target;
  const isTouch = target.source === "touch";
  const isTouchLayout =
    isTouch ||
    (typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches));
  const isOwn = Boolean(ctx.currentUserId && msg.senderId === ctx.currentUserId);
  const [fullPicker, setFullPicker] = useState(false);
  const can = (a: MessageAction) => canShowMessageAction(a, msg, ctx);
  const run = (a: HandledAction) => () => {
    onClose();
    handlers[a]?.(msg);
  };
  const react = (emoji: string) => {
    recordRecentEmoji(emoji);
    onClose();
    onReact(msg, emoji);
  };
  const isPinned = Boolean(msg.pinnedAt || msg.personalPinnedAt);
  const mediaPayload =
    !msg.deletedAt && (msg.type === "gif" || msg.type === "sticker")
      ? parseMediaContent(msg.content)
      : null;
  const mediaLibraryItemId = mediaPayload ? extractMediaLibraryItemId(mediaPayload.url) : null;
  const customEmojiId = !msg.deletedAt ? extractFirstCustomEmojiId(msg.content) : null;
  const item = (a: HandledAction, icon: ReactNode, label: string, danger = false) =>
    can(a) && handlers[a] ? (
      <ContextMenuItem
        key={a}
        icon={icon}
        label={label}
        danger={danger}
        onSelect={run(a)}
        testId={`msg-ctx-${a}`}
      />
    ) : null;

  const renderOrderedAction = (action: (typeof MESSAGE_ACTION_ORDER)[number]): ReactNode => {
    switch (action) {
      case "reply":
        return (
          <Fragment key="reply">
            {selectedText && can("reply") && onQuoteSelection ? (
              <ContextMenuItem
                icon={<Quote className="h-4 w-4" />}
                label={MESSAGE_ACTION_LABELS.quoteSelected}
                testId="msg-ctx-quote-selection"
                onSelect={() => {
                  onClose();
                  onQuoteSelection(msg, selectedText);
                }}
              />
            ) : null}
            {item("reply", <Reply className="h-4 w-4" />, MESSAGE_ACTION_LABELS.reply)}
          </Fragment>
        );
      case "edit":
        return item("edit", <Pencil className="h-4 w-4" />, MESSAGE_ACTION_LABELS.edit);
      case "pin":
        return item(
          "pin",
          isPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />,
          isPinned ? MESSAGE_ACTION_LABELS.unpin : MESSAGE_ACTION_LABELS.pin,
        );
      case "copy":
        return (
          <Fragment key="copy">
            {selectedText ? (
              <ContextMenuItem
                icon={<TextSelect className="h-4 w-4" />}
                label={MESSAGE_ACTION_LABELS.copySelected}
                testId="msg-ctx-copy-selection"
                onSelect={() => {
                  onClose();
                  void copyToClipboard(selectedText);
                }}
              />
            ) : null}
            {can("copy") && (
              <ContextMenuItem
                icon={<Copy className="h-4 w-4" />}
                label={MESSAGE_ACTION_LABELS.copy}
                testId="msg-ctx-copy"
                onSelect={() => {
                  onClose();
                  void copyToClipboard(msg.content);
                }}
              />
            )}
          </Fragment>
        );
      case "forward":
        return item("forward", <Forward className="h-4 w-4" />, MESSAGE_ACTION_LABELS.forward);
      case "discuss":
        return item(
          "discuss",
          <MessageSquare className="h-4 w-4" />,
          MESSAGE_ACTION_LABELS.discuss,
        );
      case "select":
        return item("select", <SquareCheck className="h-4 w-4" />, MESSAGE_ACTION_LABELS.select);
      case "delete":
        return can("delete") && handlers.delete ? (
          <Fragment key="delete">
            <ContextMenuSeparator />
            {item("delete", <Trash2 className="h-4 w-4" />, MESSAGE_ACTION_LABELS.delete, true)}
          </Fragment>
        ) : null;
    }
  };

  return (
    <ContextMenuSurface
      point={point}
      onClose={onClose}
      ariaLabel="Действия с сообщением"
      testId="message-context-menu"
      className={`${isTouch ? "w-[min(308px,calc(100vw-24px))]" : "w-[248px]"} ${isTouchLayout ? "lsm-msg-menu-touch" : ""}`}
      touch={isTouch}
    >
      {isTouch && (
        <div className="lsm-context-menu-preview" data-testid="msg-ctx-preview">
          <span className="lsm-context-menu-preview-text">
            {(!isOwn || !isTouchLayout) && (
              <>
                <b>{msg.senderName}</b>{" "}
              </>
            )}
            {formatMessagePreview(msg.type, msg.content) || "Сообщение"}
          </span>
        </div>
      )}
      {can("react") && (
        <div className="lsm-context-menu-reactions" data-testid="msg-ctx-reactions">
          {quickReactions.map((emoji) => (
            <button
              key={emoji}
              type="button"
              data-testid={`msg-ctx-react-${emoji}`}
              aria-label={`Реакция ${emoji}`}
              onClick={() => react(emoji)}
              className="lsm-context-menu-reaction"
            >
              <EmojiGlyph emoji={emoji} size={22} animateOnHover />
            </button>
          ))}
          <button
            type="button"
            data-testid="msg-ctx-react-more"
            aria-label="Все эмодзи"
            aria-expanded={fullPicker}
            onClick={() => setFullPicker((v) => !v)}
            className={`lsm-context-menu-reaction lsm-context-menu-reaction-more ${fullPicker ? "is-active" : ""}`}
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      )}
      {fullPicker ? (
        <div className="p-1">
          <Suspense fallback={null}>
            <FullEmojiPicker
              compact
              autoFocusSearch={false}
              onSelect={react}
              onClose={() => setFullPicker(false)}
              className="!w-full !border-0 !shadow-none"
            />
          </Suspense>
        </div>
      ) : (
        <div className="p-1">
          {mediaLibraryItemId && mediaPayload && (
            <ContextMenuItem
              icon={<BookmarkPlus className="h-4 w-4" />}
              label={msg.type === "gif" ? "Добавить GIF себе" : "Добавить стикер себе"}
              testId="msg-ctx-save-media"
              onSelect={() => {
                onClose();
                dispatchOpenMediaLibraryItem({
                  itemId: mediaLibraryItemId,
                  kind: msg.type === "gif" ? "gif" : "sticker",
                  url: mediaPayload.url,
                  title: mediaPayload.title,
                });
              }}
            />
          )}
          {customEmojiId && (
            <ContextMenuItem
              icon={<Sparkles className="h-4 w-4" />}
              label="Пак эмодзи"
              testId="msg-ctx-emoji-pack"
              onSelect={() => {
                onClose();
                dispatchOpenEmojiPack({ itemId: customEmojiId });
              }}
            />
          )}
          {MESSAGE_ACTION_ORDER.map(renderOrderedAction)}
        </div>
      )}
    </ContextMenuSurface>
  );
}
