import {
  BANNED_MEMBERS_HEADING,
  BANNED_MEMBERS_HINT,
  type ConversationBanDTO,
  formatBanMeta,
} from "@lsm/shared/client";
import { ShieldOff } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../api";
import { removeBan } from "../../lib/chatTelegramHelpers";
import { UserAvatar } from "../UserAvatar";
import { Button } from "../ui/Primitives";

export interface GroupBannedMembersSectionProps {
  token: string;
  conversationId: string;
  /** Only owner/admin/platform-admin can unban (matches backend `manage` guard). */
  canManage: boolean;
}

/** Lists removed/banned members with one-click unban so they may rejoin via invite link. */
export function GroupBannedMembersSection({
  token,
  conversationId,
  canManage,
}: GroupBannedMembersSectionProps) {
  const [bans, setBans] = useState<ConversationBanDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [unbanningId, setUnbanningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void api
      .listConversationBans(token, conversationId)
      .then((res) => {
        if (active) setBans(res.bans);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Не удалось загрузить список заблокированных участников",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, conversationId]);

  const handleUnban = async (userId: string) => {
    setUnbanningId(userId);
    setError(null);
    try {
      await api.unbanConversationMember(token, conversationId, userId);
      setBans((prev) => removeBan(prev, userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось разблокировать участника");
    } finally {
      setUnbanningId(null);
    }
  };

  return (
    <section data-testid="banned-members-section" className="space-y-2 border-t border-line pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-fg">
          {BANNED_MEMBERS_HEADING} ({bans.length})
        </h3>
      </div>
      <p className="text-[13px] text-fg-muted">{BANNED_MEMBERS_HINT}</p>
      {error && (
        <div
          data-testid="banned-members-error"
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[13px] text-danger"
        >
          {error}
        </div>
      )}
      {loading && bans.length === 0 ? (
        <p className="text-[13px] text-fg-muted">Загрузка списка…</p>
      ) : bans.length === 0 ? (
        <p data-testid="banned-members-empty" className="text-[13px] text-fg-muted">
          Нет заблокированных участников.
        </p>
      ) : (
        <div className="divide-y divide-line">
          {bans.map((ban) => {
            const { dateLabel, actorLabel } = formatBanMeta(ban);
            const emailLabel = ban.email?.trim() || null;
            return (
              <div
                key={ban.userId}
                data-testid="banned-member-row"
                className="flex items-center gap-2.5 py-2 first:pt-0.5 last:pb-0"
              >
                <UserAvatar
                  displayName={ban.displayName}
                  avatarUrl={ban.avatarUrl}
                  size="sm"
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-fg">{ban.displayName}</div>
                  {(emailLabel || dateLabel || actorLabel) && (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fg-muted">
                      {emailLabel && <span className="min-w-0 break-words">{emailLabel}</span>}
                      {dateLabel && <span className="whitespace-nowrap">{dateLabel}</span>}
                      {actorLabel && <span className="min-w-0 break-words">{actorLabel}</span>}
                    </div>
                  )}
                </div>
                {canManage && (
                  <Button
                    variant="secondary"
                    size="xs"
                    data-testid="unban-member-btn"
                    loading={unbanningId === ban.userId}
                    disabled={unbanningId !== null && unbanningId !== ban.userId}
                    icon={<ShieldOff className="h-3.5 w-3.5" />}
                    onClick={() => void handleUnban(ban.userId)}
                  >
                    Разблокировать
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
