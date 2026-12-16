import {
  type ConversationSummaryDTO,
  formatInviteSheetCopy,
  formatParticipantsCount,
  type InviteLinkPreviewDTO,
  pluralRu,
  resolveInvitePreviewState,
} from "@lsm/shared/client";
import { Clock, Hash, Link2, Loader2, ShieldCheck, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../api";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { Button, Modal } from "../ui/Primitives";

export interface InviteJoinModalProps {
  token: string;
  code: string;
  onClose: () => void;
  /** Opens the group once the user is (or already was) a member. */
  onOpenConversation: (conversationId: string, conversation?: ConversationSummaryDTO) => void;
}

/** `/join/:code` landing: group preview + join / request-to-join, then the URL is reset to `/`. */
export function InviteJoinModal({
  token,
  code,
  onClose,
  onOpenConversation,
}: InviteJoinModalProps) {
  const [preview, setPreview] = useState<InviteLinkPreviewDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => {
    if (window.location.pathname !== "/") window.history.replaceState(null, "", "/");
    let active = true;
    api
      .previewInviteLink(token, code)
      .then((p) => {
        if (active) setPreview(p);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err.message : "Ссылка недействительна");
      });
    return () => {
      active = false;
    };
  }, [code, token]);

  const state = preview ? resolveInvitePreviewState(preview) : null;
  const copy = preview ? formatInviteSheetCopy(preview) : null;
  const title = preview?.conversationTitle ?? "Приглашение";
  const isChannel = preview?.conversationType === "channel";
  const openChat = (conv?: ConversationSummaryDTO) => {
    const id = conv?.id ?? preview?.conversationId;
    onClose();
    if (id) onOpenConversation(id, conv);
  };
  const join = async () => {
    setJoining(true);
    setLoadError(null);
    try {
      const res = await api.joinByInviteLink(token, code);
      if (res.status === "joined") openChat(res.conversation);
      else setResult("Заявка отправлена — администратор рассмотрит её в ближайшее время.");
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Не удалось вступить");
    } finally {
      setJoining(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      testId="invite-join-modal"
      title={copy?.title ?? "Приглашение в группу"}
      icon={<Link2 className="h-4 w-4" />}
      bodyClassName="space-y-4 p-5 text-center"
    >
      {!preview && !loadError ? (
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-accent" />
      ) : (
        <>
          {preview?.avatarUrl ? (
            <img
              src={preview.avatarUrl}
              alt={title}
              className="mx-auto h-20 w-20 rounded-full object-cover shadow-sm"
            />
          ) : (
            <div
              className={`mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br text-xl font-semibold text-white ${getAvatarGradient(title)}`}
            >
              {preview?.conversationTitle ? (
                getInitials(title)
              ) : isChannel ? (
                <Hash className="h-8 w-8" />
              ) : (
                <Users className="h-8 w-8" />
              )}
            </div>
          )}
          <div>
            <h3 data-testid="invite-join-title" className="text-lg font-semibold text-fg">
              {title}
            </h3>
            {preview?.valid && (
              <p className="mt-0.5 text-[13px] text-fg-muted">
                {isChannel
                  ? `${preview.memberCount} ${pluralRu(preview.memberCount, "подписчик", "подписчика", "подписчиков")}`
                  : formatParticipantsCount(preview.memberCount)}
              </p>
            )}
            {preview?.description && (
              <p className="mt-2 line-clamp-3 text-xs text-fg-secondary">{preview.description}</p>
            )}
          </div>
          {preview?.valid && copy?.approvalBadge && (
            <span className="lsm-info-badge">
              <ShieldCheck className="h-3 w-3" /> {copy.approvalBadge}
            </span>
          )}
          {(loadError || state === "invalid" || copy?.disabledReason) && (
            <p data-testid="invite-join-invalid" className="text-xs text-danger">
              {loadError ?? copy?.disabledReason ?? "Ссылка недействительна, истекла или отозвана."}
            </p>
          )}
          {(result || state === "pending_approval") && (
            <p
              data-testid="invite-join-pending"
              className="inline-flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300"
            >
              <Clock className="h-3.5 w-3.5" />
              {result ?? "Ваша заявка уже ожидает одобрения."}
            </p>
          )}
          <div className="flex justify-center gap-2">
            <Button variant="secondary" onClick={onClose}>
              {state === "join" || state === "request"
                ? (copy?.cancelLabel ?? "Отмена")
                : "Закрыть"}
            </Button>
            {state === "already_member" && (
              <Button
                variant="primary"
                data-testid="invite-join-open-btn"
                onClick={() => openChat()}
              >
                {copy?.submitLabel ?? (isChannel ? "Открыть канал" : "Открыть группу")}
              </Button>
            )}
            {(state === "join" || state === "request") && !result && (
              <Button
                variant="primary"
                data-testid="invite-join-submit-btn"
                loading={joining}
                disabled={!copy?.canSubmit}
                onClick={() => void join()}
              >
                {copy?.submitLabel ?? "Вступить"}
              </Button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
