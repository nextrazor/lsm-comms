import type { ChatMessageDTO, ConversationSummaryDTO } from "@lsm/shared/client";
import { Check, Forward, Hash, Loader2, Megaphone, Search, Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { Button, Input, Modal } from "../ui/Primitives";
import { formatMessagePreview } from "./chatUtils";

export interface ForwardModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  sourceConversationId: string;
  messagesToForward: ChatMessageDTO[];
  conversations?: ConversationSummaryDTO[];
  currentUserRole?: string;
  onForwarded?: (targetConversationIds: string[]) => void;
}

export function ForwardModal({
  open,
  onClose,
  token,
  sourceConversationId,
  messagesToForward,
  conversations: propConversations,
  currentUserRole,
  onForwarded,
}: ForwardModalProps) {
  const [loadedConversations, setLoadedConversations] = useState<ConversationSummaryDTO[]>([]);
  const [loadingConvs, setLoadingConvs] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSearch("");
      setSelectedIds([]);
      setError(null);
      setSubmitting(false);
      return;
    }
    if (!propConversations) {
      setLoadingConvs(true);
      api
        .listConversations(token)
        .then((res) => setLoadedConversations(res.conversations))
        .catch(() => setLoadedConversations([]))
        .finally(() => setLoadingConvs(false));
    }
  }, [open, propConversations, token]);

  const rawConversations = propConversations ?? loadedConversations;
  const targetConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rawConversations
      .filter(
        (c) =>
          c.type !== "meeting" &&
          c.myRole !== "readonly" &&
          !(
            c.type === "channel" &&
            c.isBroadcast &&
            c.myRole !== "owner" &&
            c.myRole !== "admin" &&
            currentUserRole !== "admin"
          ),
      )
      .filter((c) => !q || c.title.toLowerCase().includes(q));
  }, [rawConversations, currentUserRole, search]);

  if (!open || messagesToForward.length === 0) return null;
  const firstMsg = messagesToForward[0]!;

  async function handleSubmit() {
    if (selectedIds.length === 0 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.forwardMessages(token, sourceConversationId, {
        messageIds: messagesToForward.map((m) => m.id),
        targetConversationIds: selectedIds,
      });
      onForwarded?.(selectedIds);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось переслать сообщение");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      dirty={selectedIds.length > 0}
      disabled={submitting}
      size="md"
      testId="forward-modal"
      ariaLabel="Переслать сообщение"
      title={`Переслать ${messagesToForward.length > 1 ? `(${messagesToForward.length})` : "сообщение"}`}
      icon={<Forward className="h-4 w-4 text-accent" />}
      bodyClassName="flex flex-1 min-h-0 flex-col space-y-3 overflow-hidden p-4"
      footer={({ requestClose }) => (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-fg-muted">Выбрано: {selectedIds.length}/10</span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" disabled={submitting} onClick={requestClose}>
              Отмена
            </Button>
            <Button
              variant="primary"
              data-testid="forward-submit-btn"
              disabled={submitting || selectedIds.length === 0}
              loading={submitting}
              onClick={() => void handleSubmit()}
            >
              Переслать
            </Button>
          </div>
        </div>
      )}
    >
      <div className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs">
        <div className="font-medium text-sky-300">{firstMsg.senderName}</div>
        <div className="mt-0.5 line-clamp-2 text-fg-secondary">
          {formatMessagePreview(firstMsg.type, firstMsg.content)}
        </div>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Найти чат, группу или канал…"
          className="pl-8 text-xs"
        />
      </div>
      <div className="lsm-scroll flex-1 min-h-0 space-y-1.5 overflow-y-auto pr-1">
        {loadingConvs ? (
          <div className="flex items-center justify-center py-8 text-xs text-fg-muted">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-accent" />
            Загрузка чатов…
          </div>
        ) : targetConversations.length === 0 ? (
          <div className="py-8 text-center text-xs text-fg-dim">Подходящие чаты не найдены</div>
        ) : (
          targetConversations.map((c) => {
            const selected = selectedIds.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                data-testid={`forward-target-${c.id}`}
                onClick={() =>
                  setSelectedIds((p) =>
                    p.includes(c.id)
                      ? p.filter((id) => id !== c.id)
                      : p.length >= 10
                        ? p
                        : [...p, c.id],
                  )
                }
                className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition ${selected ? "border-sky-400/70 bg-sky-500/15 text-fg" : "border-line bg-canvas/75 text-fg-secondary hover:bg-surface-elevated"}`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(c.title)}`}
                  >
                    {c.type === "channel" ? (
                      c.isBroadcast ? (
                        <Megaphone className="h-4 w-4" />
                      ) : (
                        <Hash className="h-4 w-4" />
                      )
                    ) : c.type === "group" ? (
                      <Users className="h-4 w-4" />
                    ) : (
                      getInitials(c.title)
                    )}
                  </div>
                  <span className="truncate text-xs font-medium">{c.title}</span>
                </div>
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${selected ? "border-sky-400 bg-accent text-white" : "border-white/25"}`}
                >
                  {selected && <Check className="h-3 w-3" />}
                </span>
              </button>
            );
          })
        )}
      </div>
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-950/60 px-3 py-2 text-xs text-red-200">
          {error}
        </div>
      )}
    </Modal>
  );
}
