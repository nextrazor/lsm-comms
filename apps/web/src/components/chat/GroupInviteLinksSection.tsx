import {
  buildInviteShareUrl,
  type ConversationInviteLinkDTO,
  type ConversationJoinRequestDTO,
  type ConversationSummaryDTO,
  formatGroupPrivacyLabel,
  formatInviteLinkMeta,
  INVITE_EXPIRY_PRESETS,
  isInviteLinkUsable,
} from "@lsm/shared/client";
import { Check, Copy, Globe, Link2, Link2Off, Lock, Plus, UserCheck, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { JOIN_REQUEST_EVENT } from "../../lib/chatTelegramHelpers";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { InlineConfirm } from "../ui/InlineConfirm";
import { Button, Field, Input, Modal } from "../ui/Primitives";
import { SwitchField } from "../ui/Switch";
import { GroupBannedMembersSection } from "./GroupBannedMembersSection";

export interface GroupInviteLinksSectionProps {
  open: boolean;
  onClose: () => void;
  token: string;
  conversation: ConversationSummaryDTO;
  canManage: boolean;
  canModerate?: boolean;
  onUpdated: (conversation: ConversationSummaryDTO) => void;
}

const errText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const inviteUrl = (link: ConversationInviteLinkDTO) =>
  buildInviteShareUrl(window.location.origin, link.code, link.invitePath);
const shortInvitePath = (link: ConversationInviteLinkDTO) =>
  link.invitePath?.startsWith("/") ? link.invitePath : `/join/${link.code}`;

/** Flat section with subtle top divider — zero nested bordered boxes inside the modal. */
function InviteSection({
  title,
  action,
  children,
  testId,
  first = false,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
  first?: boolean;
}) {
  return (
    <section
      className={`space-y-2 ${first ? "" : "border-t border-line pt-3"}`}
      data-testid={testId}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-fg">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** "Приглашения и приватность": group privacy, invite links, join requests and banned members. */
export function GroupInviteLinksSection({
  open,
  onClose,
  token,
  conversation: conv,
  canManage,
  canModerate = canManage,
  onUpdated,
}: GroupInviteLinksSectionProps) {
  const [links, setLinks] = useState<ConversationInviteLinkDTO[]>([]);
  const [requests, setRequests] = useState<ConversationJoinRequestDTO[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [expiresInHours, setExpiresInHours] = useState<number | null>(null);
  const [maxUses, setMaxUses] = useState("");
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const isChannel = conv.type === "channel";
  const noun = isChannel ? "канал" : "группу";
  const isCreateOpen = showCreateForm || links.length === 0;

  const reload = useCallback(async () => {
    if (!canManage) return;
    try {
      const [l, r] = await Promise.all([
        api.listInviteLinks(token, conv.id),
        api.listJoinRequests(token, conv.id),
      ]);
      setLinks(l.links);
      setRequests(r.requests.filter((x) => x.status === "pending"));
    } catch (err) {
      setError(errText(err, "Не удалось загрузить приглашения"));
    }
  }, [canManage, conv.id, token]);

  useEffect(() => {
    if (!open) return;
    void reload();
    const onJoinRequest = (e: Event) => {
      const detail = (e as CustomEvent<{ conversationId?: string }>).detail;
      if (detail?.conversationId === conv.id) void reload();
    };
    window.addEventListener(JOIN_REQUEST_EVENT, onJoinRequest);
    return () => window.removeEventListener(JOIN_REQUEST_EVENT, onJoinRequest);
  }, [open, reload, conv.id]);

  const run = async (key: string, fn: () => Promise<void>, fallback: string) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errText(err, fallback));
    } finally {
      setBusy(null);
    }
  };
  const patchConversation = (body: { isPublic: boolean }) =>
    run(
      "settings",
      async () => onUpdated((await api.updateConversation(token, conv.id, body)).conversation),
      "Не удалось сохранить настройки",
    );
  const copyLink = async (link: ConversationInviteLinkDTO) => {
    try {
      await navigator.clipboard.writeText(inviteUrl(link));
      setCopiedId(link.id);
      window.setTimeout(() => setCopiedId((p) => (p === link.id ? null : p)), 1800);
    } catch (err) {
      console.warn("[invites] clipboard write failed", err);
      setError("Не удалось скопировать ссылку");
    }
  };
  const parsedMaxUses = maxUses.trim() ? Math.round(Number(maxUses)) : null;
  const maxUsesInvalid =
    parsedMaxUses !== null &&
    (!Number.isFinite(parsedMaxUses) || parsedMaxUses < 1 || parsedMaxUses > 10000);
  const nowMs = Date.now();

  const isDirty = Boolean(
    isCreateOpen && (label.trim() || maxUses.trim() || requiresApproval || expiresInHours !== null),
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      dirty={isDirty}
      size="lg"
      testId="group-invite-links-modal"
      title="Приглашения и приватность"
      subtitle={conv.title}
      icon={<Link2 className="h-4 w-4" />}
      bodyClassName="lsm-scroll space-y-3 overflow-y-auto p-4 text-[13px]"
    >
      <InviteSection first title={`Тип ${isChannel ? "канала" : "группы"}`}>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-tint p-1">
          {([false, true] as const).map((isPublic) => (
            <button
              key={String(isPublic)}
              type="button"
              aria-pressed={conv.isPublic === isPublic}
              disabled={!canManage || busy === "settings"}
              data-testid={`invite-privacy-${isPublic ? "public" : "private"}`}
              onClick={() => conv.isPublic !== isPublic && void patchConversation({ isPublic })}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[13px] font-medium transition disabled:cursor-not-allowed ${conv.isPublic === isPublic ? "border-accent/45 bg-accent-soft text-accent shadow-sm" : "border-transparent text-fg-muted hover:text-fg"}`}
            >
              {isPublic ? <Globe className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              {formatGroupPrivacyLabel(isChannel ? "channel" : "group", isPublic)}
            </button>
          ))}
        </div>
        <p className="text-[13px] text-fg-muted">
          {conv.isPublic
            ? `${isChannel ? "Публичный канал виден" : "Публичная группа видна"} в каталоге — вступить может любой сотрудник.`
            : `Вступить в ${noun} можно только по приглашению администратора или по ссылке.`}
        </p>
      </InviteSection>

      {error && (
        <div className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[13px] text-danger">
          {error}
        </div>
      )}

      {canManage ? (
        <>
          <InviteSection
            title={`Пригласительные ссылки (${links.length})`}
            action={
              links.length > 0 ? (
                <Button
                  variant={showCreateForm ? "ghost" : "soft"}
                  size="xs"
                  data-testid="invite-toggle-create-btn"
                  icon={
                    showCreateForm ? (
                      <X className="h-3.5 w-3.5" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )
                  }
                  onClick={() => setShowCreateForm((v) => !v)}
                >
                  {showCreateForm ? "Скрыть" : "Новая ссылка"}
                </Button>
              ) : undefined
            }
          >
            {isCreateOpen && (
              <div
                data-testid="invite-create-form"
                className="space-y-2 rounded-xl border border-line bg-canvas/70 p-3"
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label="Название (необязательно)">
                    <Input
                      data-testid="invite-label-input"
                      value={label}
                      maxLength={80}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="Например, для подрядчиков"
                    />
                  </Field>
                  <Field
                    label="Лимит вступлений"
                    error={maxUsesInvalid ? "От 1 до 10000" : undefined}
                  >
                    <Input
                      data-testid="invite-max-uses-input"
                      type="number"
                      min={1}
                      max={10000}
                      value={maxUses}
                      onChange={(e) => setMaxUses(e.target.value)}
                      placeholder="Без лимита"
                    />
                  </Field>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs font-medium text-fg-secondary">Срок:</span>
                  {INVITE_EXPIRY_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      aria-pressed={expiresInHours === p.hours}
                      onClick={() => setExpiresInHours(p.hours)}
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${expiresInHours === p.hours ? "border-accent/50 bg-accent-soft text-accent" : "border-line bg-tint text-fg-secondary hover:bg-tint-strong"}`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <SwitchField
                  testId="invite-approval-checkbox"
                  checked={requiresApproval}
                  onChange={setRequiresApproval}
                  label="Вступление по заявке"
                  description="Новых участников одобряет администратор"
                />
                <Button
                  variant="fill"
                  size="sm"
                  data-testid="invite-create-btn"
                  loading={busy === "create"}
                  disabled={maxUsesInvalid}
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() =>
                    void run(
                      "create",
                      async () => {
                        const res = await api.createInviteLink(token, conv.id, {
                          label: label.trim() || null,
                          expiresInHours,
                          maxUses: parsedMaxUses,
                          requiresApproval,
                        });
                        setLinks((p) => [res.link, ...p]);
                        setLabel("");
                        setMaxUses("");
                        setShowCreateForm(false);
                        void copyLink(res.link);
                      },
                      "Не удалось создать ссылку",
                    )
                  }
                >
                  Создать и скопировать
                </Button>
              </div>
            )}
            {links.length === 0 && (
              <p className="text-[13px] text-fg-muted">Пока нет созданных ссылок.</p>
            )}
            {links.length > 0 && (
              <div className="divide-y divide-line">
                {links.map((link) => {
                  const usable = isInviteLinkUsable(link, nowMs);
                  const fullUrl = inviteUrl(link);
                  const usageAndExpiry = formatInviteLinkMeta(
                    { ...link, revokedAt: null, requiresApproval: false },
                    nowMs,
                  ).replace(/\s*·\s*истекла$/, "");
                  return (
                    <div
                      key={link.id}
                      data-testid="invite-link-row"
                      className={`flex items-center gap-2.5 py-2 first:pt-0.5 last:pb-0 ${usable ? "" : "opacity-65"}`}
                    >
                      <Link2 className="h-4 w-4 shrink-0 text-accent" />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            title={fullUrl}
                            className="truncate text-[13px] font-medium text-fg"
                          >
                            {link.label || shortInvitePath(link)}
                          </span>
                          {link.revokedAt ? (
                            <span className="shrink-0 rounded-full bg-danger/10 px-1.5 py-px text-[11px] font-medium text-danger">
                              Отозвана
                            </span>
                          ) : !usable ? (
                            <span className="shrink-0 rounded-full bg-tint-strong px-1.5 py-px text-[11px] font-medium text-fg-muted">
                              Истекла
                            </span>
                          ) : null}
                          {link.requiresApproval && (
                            <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-px text-[11px] font-medium text-accent">
                              По заявке
                            </span>
                          )}
                        </div>
                        <div className="text-[13px] text-fg-muted break-words">
                          {usageAndExpiry}
                        </div>
                      </div>
                      {usable && (
                        <button
                          type="button"
                          data-testid="invite-copy-btn"
                          onClick={() => void copyLink(link)}
                          title={`Скопировать ссылку: ${fullUrl}`}
                          aria-label="Скопировать ссылку"
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-tint-strong hover:text-fg"
                        >
                          {copiedId === link.id ? (
                            <Check className="h-4 w-4 text-emerald-500" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                        </button>
                      )}
                      {!link.revokedAt &&
                        (confirmRevokeId === link.id ? (
                          <InlineConfirm
                            testId="invite-revoke-confirm"
                            prompt="Отозвать?"
                            confirmLabel="Отозвать"
                            busy={busy === link.id}
                            onCancel={() => setConfirmRevokeId(null)}
                            onConfirm={() =>
                              void run(
                                link.id,
                                async () => {
                                  await api.revokeInviteLink(token, conv.id, link.id);
                                  const revokedAt = new Date().toISOString();
                                  setLinks((p) =>
                                    p.map((l) => (l.id === link.id ? { ...l, revokedAt } : l)),
                                  );
                                  setConfirmRevokeId(null);
                                },
                                "Не удалось отозвать ссылку",
                              )
                            }
                          />
                        ) : (
                          <button
                            type="button"
                            data-testid="invite-revoke-btn"
                            disabled={busy === link.id}
                            onClick={() => setConfirmRevokeId(link.id)}
                            title="Отозвать ссылку"
                            aria-label="Отозвать ссылку"
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-danger/10 hover:text-danger disabled:opacity-40"
                          >
                            <Link2Off className="h-4 w-4" />
                          </button>
                        ))}
                    </div>
                  );
                })}
              </div>
            )}
          </InviteSection>

          <InviteSection
            title={`Заявки на вступление (${requests.length})`}
            testId="join-requests-section"
          >
            {requests.length === 0 && (
              <p className="text-[13px] text-fg-muted">Новых заявок нет.</p>
            )}
            {requests.length > 0 && (
              <div className="divide-y divide-line">
                {requests.map((r) => (
                  <div
                    key={r.id}
                    data-testid="join-request-row"
                    className="flex items-center gap-2.5 py-2 first:pt-0.5 last:pb-0"
                  >
                    {r.avatarUrl ? (
                      <img
                        src={r.avatarUrl}
                        alt=""
                        className="h-8 w-8 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white ${getAvatarGradient(r.displayName)}`}
                      >
                        {getInitials(r.displayName)}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-fg">
                        {r.displayName}
                      </div>
                      <div className="truncate text-xs text-fg-muted">{r.email ?? ""}</div>
                    </div>
                    {(["approve", "reject"] as const).map((decision) => (
                      <Button
                        key={decision}
                        variant={decision === "approve" ? "success" : "ghost"}
                        size="xs"
                        data-testid={`join-request-${decision}-btn`}
                        loading={busy === `${r.id}:${decision}`}
                        disabled={busy?.startsWith(r.id)}
                        icon={
                          decision === "approve" ? (
                            <UserCheck className="h-3.5 w-3.5" />
                          ) : (
                            <X className="h-3.5 w-3.5" />
                          )
                        }
                        onClick={() =>
                          void run(
                            `${r.id}:${decision}`,
                            async () => {
                              await api.resolveJoinRequest(token, conv.id, r.id, decision);
                              setRequests((p) => p.filter((x) => x.id !== r.id));
                            },
                            "Не удалось обработать заявку",
                          )
                        }
                      >
                        {decision === "approve" ? "Принять" : "Отклонить"}
                      </Button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </InviteSection>
        </>
      ) : (
        <p className="text-[13px] text-fg-muted">
          Ссылками-приглашениями и заявками управляют владелец и администраторы.
        </p>
      )}

      {canModerate && (
        <GroupBannedMembersSection token={token} conversationId={conv.id} canManage={canManage} />
      )}
    </Modal>
  );
}
