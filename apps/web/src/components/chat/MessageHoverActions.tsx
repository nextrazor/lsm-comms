import type { ChatMessageDTO } from "@lsm/shared/client";
import { Forward, Pencil, Pin, PinOff, Reply, Smile, Trash2 } from "lucide-react";

interface MessageHoverActionsProps {
  msg: ChatMessageDTO;
  isEmployee: boolean;
  canPost: boolean;
  canForward: boolean;
  canEdit: boolean;
  canDelete: boolean;
  isPinnedAnywhere: boolean;
  isPlushkinBotChat: boolean;
  onReply: (msg: ChatMessageDTO) => void;
  onToggleReactionPicker: (messageId: string) => void;
  onOpenPinDialog: (msg: ChatMessageDTO) => void;
  onForward: (msg: ChatMessageDTO) => void;
  onEdit: (msg: ChatMessageDTO) => void;
  onDelete: (msg: ChatMessageDTO) => void;
}

const BTN = "lsm-hover-action";

/**
 * Compact pointer-only action strip pinned to the bubble corner. It fades in after a short delay
 * so sweeping the cursor across the feed keeps the canvas calm; touch devices use long-press instead.
 */
export function MessageHoverActions(p: MessageHoverActionsProps) {
  const { msg } = p;
  return (
    <div className="lsm-hover-actions absolute -top-[18px] right-2 z-20 inline-flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:hidden">
      {p.isEmployee && (
        <button
          type="button"
          data-testid="react-picker-btn"
          onClick={() => p.onToggleReactionPicker(msg.id)}
          title="Добавить реакцию"
          aria-label="Добавить реакцию"
          className={BTN}
        >
          <Smile className="h-3.5 w-3.5" />
        </button>
      )}
      {p.canPost && (
        <button
          type="button"
          data-testid="reply-message-btn"
          onClick={() => p.onReply(msg)}
          title="Ответить"
          aria-label="Ответить"
          className={BTN}
        >
          <Reply className="h-3.5 w-3.5" />
        </button>
      )}
      {p.canForward && (
        <button
          type="button"
          data-testid="forward-message-btn"
          onClick={() => p.onForward(msg)}
          title="Переслать"
          aria-label="Переслать"
          className={BTN}
        >
          <Forward className="h-3.5 w-3.5" />
        </button>
      )}
      {p.isEmployee && (
        <button
          type="button"
          data-testid="pin-message-btn"
          onClick={() => p.onOpenPinDialog(msg)}
          title={p.isPinnedAnywhere ? "Управление закреплением" : "Закрепить сообщение"}
          aria-label={p.isPinnedAnywhere ? "Управление закреплением" : "Закрепить сообщение"}
          className={`${BTN} ${msg.pinnedAt ? "text-sky-400" : msg.personalPinnedAt ? "text-amber-400" : ""}`}
        >
          {p.isPinnedAnywhere ? (
            <PinOff className="h-3.5 w-3.5" />
          ) : (
            <Pin className="h-3.5 w-3.5" />
          )}
        </button>
      )}
      {p.canEdit && (
        <button
          type="button"
          data-testid="edit-message-btn"
          onClick={() => p.onEdit(msg)}
          title={p.isPlushkinBotChat ? "Изменить и переспросить Плюшкина" : "Редактировать"}
          aria-label="Редактировать"
          className={BTN}
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      )}
      {p.canDelete && (
        <button
          type="button"
          data-testid="delete-message-btn"
          onClick={() => p.onDelete(msg)}
          title="Удалить сообщение"
          aria-label="Удалить сообщение"
          className={`${BTN} lsm-hover-action-danger`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
