import type { ConversationSummaryDTO } from "@lsm/shared/client";
import { Loader2, MessageSquare, Send } from "lucide-react";
import { useState } from "react";
import { api } from "../../api";
import { Modal } from "../ui/Primitives";

export interface WhiteboardShareModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  boardId: string;
  boardTitle: string;
  conversations: ConversationSummaryDTO[];
  onShared?: (res: { conversationId: string; shareUrl: string }) => void;
}

export function WhiteboardShareModal({
  open,
  onClose,
  token,
  boardId,
  boardTitle,
  conversations,
  onShared,
}: WhiteboardShareModalProps) {
  const [selectedConvId, setSelectedConvId] = useState<string>(conversations[0]?.id ?? "");
  const [message, setMessage] = useState("");
  const [canEdit, setCanEdit] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const convId = selectedConvId || conversations[0]?.id;
    if (!convId) {
      setError("Выберите чат");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.shareWhiteboardToChat(token, boardId, {
        conversationId: convId,
        message: message.trim() || undefined,
        canEdit,
      });
      onShared?.({ conversationId: convId, shareUrl: res.shareUrl });
      setMessage("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось поделиться доской");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Поделиться доской «${boardTitle}»`}
      size="md"
      testId="wb-share-modal"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="space-y-1.5">
          <div className="block text-xs font-medium text-fg-secondary">Чат получателя</div>
          <div className="max-h-52 space-y-1 overflow-y-auto rounded-xl border border-line bg-canvas p-1.5 lsm-scroll">
            {conversations.length === 0 ? (
              <div className="p-3 text-xs text-fg-muted">Нет доступных чатов</div>
            ) : (
              conversations.map((c) => {
                const active = (selectedConvId || conversations[0]?.id) === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    data-testid={`wb-share-conv-${c.id}`}
                    onClick={() => setSelectedConvId(c.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition cursor-pointer ${active ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)] font-medium" : "text-fg hover:bg-white/[0.06]"}`}
                  >
                    <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{c.title}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-fg-secondary cursor-pointer">
          <input
            type="checkbox"
            checked={canEdit}
            onChange={(e) => setCanEdit(e.target.checked)}
            className="rounded border-line"
          />
          <span>Разрешить участникам чата рисовать на доске</span>
        </label>

        <div className="space-y-1.5">
          <label htmlFor="wb-share-comment" className="block text-xs font-medium text-fg-secondary">
            Комментарий (необязательно)
          </label>
          <textarea
            id="wb-share-comment"
            rows={2}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Коллеги, набросал схему — давайте обсудим"
            className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-fg placeholder-fg-muted focus:border-accent focus:outline-none"
          />
        </div>

        {error && <div className="text-xs text-rose-400">{error}</div>}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-line px-3.5 py-2 text-xs font-medium text-fg-secondary hover:bg-white/[0.06] cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={submitting || conversations.length === 0}
            data-testid="wb-share-submit-btn"
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90 disabled:opacity-50 cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Отправить в чат
          </button>
        </div>
      </form>
    </Modal>
  );
}
