import type { CallInviteDTO, PublicUser } from "@lsm/shared/client";
import { Check, Loader2, Phone, PhoneCall, PhoneOff, Search, UserPlus, Video } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { Input, Modal } from "./ui/Primitives";

export interface CallInviteModalProps {
  open: boolean;
  onClose: () => void;
  userToken: string;
  callSessionId: string;
  callTitle: string;
  currentUserId: string | null;
  activeParticipantIdentities: Set<string>;
  invites: CallInviteDTO[];
  onInviteCreated: (invites: CallInviteDTO[]) => void;
  onCancelInvite: (inviteId: string) => Promise<void>;
}

export function CallInviteModal({
  open,
  onClose,
  userToken,
  callSessionId,
  callTitle,
  currentUserId,
  activeParticipantIdentities,
  invites,
  onInviteCreated,
  onCancelInvite,
}: CallInviteModalProps) {
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [withVideo, setWithVideo] = useState(true);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [cancellingInviteId, setCancellingInviteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(
      () => {
        api
          .listUsers(userToken, { q: query.trim() || undefined })
          .then((res) => {
            if (active) setUsers(res.users.filter((u) => u.role !== "guest"));
          })
          .catch((err) => {
            if (active)
              setError(err instanceof Error ? err.message : "Не удалось загрузить контакты");
          })
          .finally(() => {
            if (active) setLoading(false);
          });
      },
      query.trim() ? 180 : 0,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query, userToken]);

  const latestInviteByUser = useMemo(() => {
    const map = new Map<string, CallInviteDTO>();
    for (const inv of invites) {
      const existing = map.get(inv.inviteeId);
      if (!existing || Date.parse(inv.createdAt) > Date.parse(existing.createdAt))
        map.set(inv.inviteeId, inv);
    }
    return map;
  }, [invites]);

  const ringingInvites = useMemo(() => invites.filter((i) => i.status === "ringing"), [invites]);
  const visibleUsers = useMemo(
    () => users.filter((u) => u.id !== currentUserId),
    [users, currentUserId],
  );

  const handleCallUser = async (targetUserId: string) => {
    if (busyUserId) return;
    setBusyUserId(targetUserId);
    setError(null);
    try {
      onInviteCreated(
        (await api.inviteToCall(userToken, callSessionId, [targetUserId], withVideo)).invites,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось позвонить сотруднику");
    } finally {
      setBusyUserId(null);
    }
  };

  const handleCancel = async (inviteId: string) => {
    if (cancellingInviteId) return;
    setCancellingInviteId(inviteId);
    setError(null);
    try {
      await onCancelInvite(inviteId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отменить вызов");
    } finally {
      setCancellingInviteId(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Позвонить коллеге в созвон"
      subtitle={`${callTitle} • придёт дозвон в приложении и push-уведомление`}
      icon={<UserPlus className="h-4 w-4" />}
      testId="call-invite-modal"
      closeTestId="close-call-invite-modal"
      ariaLabel="Позвонить и добавить участника"
      initialFocusRef={searchInputRef}
      bodyClassName="flex flex-col min-h-0 overflow-hidden"
    >
      <div className="space-y-2.5 border-b border-line px-5 py-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
          <Input
            ref={searchInputRef}
            data-testid="call-invite-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск коллеги по имени, почте или тегу..."
            autoFocus
            className="rounded-xl pl-9"
          />
        </div>
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-fg-muted">Тип входящего вызова:</span>
          <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5">
            {(
              [
                { val: true, id: "video", label: "Видео", Icon: Video },
                { val: false, id: "audio", label: "Аудио", Icon: Phone },
              ] as const
            ).map(({ val, id, label, Icon }) => (
              <button
                key={id}
                type="button"
                data-testid={`call-invite-mode-${id}`}
                onClick={() => setWithVideo(val)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${withVideo === val ? "bg-accent/25 text-sky-300" : "text-fg-muted hover:text-fg"}`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {ringingInvites.length > 0 && (
        <div className="space-y-1.5 border-b border-line bg-sky-500/[0.06] px-5 py-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-400">
            Сейчас вызываем ({ringingInvites.length})
          </div>
          {ringingInvites.map((inv) => (
            <div
              key={inv.id}
              data-testid={`ringing-invite-row-${inv.inviteeId}`}
              className="flex items-center justify-between gap-2 rounded-xl bg-tint px-3 py-1.5"
            >
              <div className="flex min-w-0 items-center gap-2">
                <PhoneCall className="h-3.5 w-3.5 shrink-0 animate-pulse text-sky-400" />
                <span className="truncate text-xs font-medium text-fg">{inv.inviteeName}</span>
                <span className="text-[11px] text-sky-300/80">Дозвон...</span>
              </div>
              <button
                type="button"
                data-testid={`cancel-invite-${inv.inviteeId}`}
                disabled={cancellingInviteId === inv.id}
                onClick={() => void handleCancel(inv.id)}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
              >
                {cancellingInviteId === inv.id ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <PhoneOff className="h-3 w-3" />
                )}
                Отменить
              </button>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="mx-5 mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      <div className="lsm-scroll flex-1 space-y-1.5 overflow-y-auto px-5 py-3">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            Загрузка сотрудников...
          </div>
        ) : visibleUsers.length === 0 ? (
          <div className="py-8 text-center text-xs text-fg-muted">Сотрудники не найдены</div>
        ) : (
          visibleUsers.map((u) => {
            const inRoom = activeParticipantIdentities.has(`user:${u.id}`);
            const invite = latestInviteByUser.get(u.id);
            const isRinging = invite?.status === "ringing";
            const isBusy = busyUserId === u.id;
            return (
              <div
                key={u.id}
                data-testid={`call-invite-candidate-${u.id}`}
                className="flex items-center justify-between gap-3 rounded-xl bg-tint px-3 py-2 hover:bg-tint-strong transition"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(u.id)}`}
                  >
                    {getInitials(u.displayName)}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-fg">{u.displayName}</div>
                    <div className="truncate text-[11px] text-fg-muted">
                      {u.email || "Сотрудник"}
                    </div>
                    {!inRoom && invite && invite.status !== "ringing" && (
                      <div
                        className={`mt-0.5 text-[10px] ${invite.status === "declined" ? "text-rose-400" : invite.status === "missed" ? "text-amber-400" : "text-fg-muted"}`}
                      >
                        {invite.status === "declined"
                          ? "Отклонил(а) вызов"
                          : invite.status === "missed"
                            ? "Нет ответа"
                            : invite.status === "cancelled"
                              ? "Вызов отменён"
                              : "Подключился(ась)"}
                      </div>
                    )}
                  </div>
                </div>
                <div className="shrink-0">
                  {inRoom ? (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-300">
                      <Check className="h-3.5 w-3.5" />В созвоне
                    </span>
                  ) : isRinging && invite ? (
                    <button
                      type="button"
                      disabled={cancellingInviteId === invite.id}
                      onClick={() => void handleCancel(invite.id)}
                      title="Нажмите, чтобы отменить вызов"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-medium text-sky-300 hover:bg-rose-500/20 hover:text-rose-300 transition"
                    >
                      <PhoneCall className="h-3.5 w-3.5 animate-pulse" />
                      Дозвон...
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid={`call-invite-user-${u.id}`}
                      disabled={isBusy}
                      onClick={() => void handleCallUser(u.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : withVideo ? (
                        <Video className="h-3.5 w-3.5" />
                      ) : (
                        <Phone className="h-3.5 w-3.5" />
                      )}
                      Позвонить
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </Modal>
  );
}
