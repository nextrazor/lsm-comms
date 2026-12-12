import type {
  ConversationMemberDTO,
  ConversationSummaryDTO,
  ExternalInviteDTO,
  MemberRole,
  MuteConversationMemberInput,
  PublicUser,
} from "@lsm/shared/client";
import {
  Camera,
  Check,
  Copy,
  Globe,
  Hash,
  Link2,
  Loader2,
  Lock,
  LogOut,
  MessageSquarePlus,
  Plus,
  Search,
  Shield,
  Tag,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { getAvatarGradient, getInitials, getTagBadgeClass } from "../lib/uiHelpers";
import { SelectedUsersPicker } from "./ui/ContactChipPicker";
import { Button, Field, Input, Modal, Textarea } from "./ui/Primitives";

function formatMuteBadgeLabel(chatMutedUntil?: string | null): string | null {
  if (!chatMutedUntil) return null;
  const ts = Date.parse(chatMutedUntil);
  if (!Number.isFinite(ts) || ts <= Date.now()) return null;
  const dt = new Date(ts);
  if (dt.getUTCFullYear() >= 2090 || ts - Date.now() > 10 * 365 * 24 * 60 * 60 * 1000)
    return "Мут навсегда";
  return `Мут до ${dt.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`;
}

const ROLE_LABELS: Record<MemberRole, string> = {
  owner: "Владелец",
  admin: "Администратор",
  moderator: "Модератор",
  member: "Участник",
  readonly: "Только чтение",
};
const MUTE_OPTIONS: Array<{
  testId: string;
  label: string;
  payload: MuteConversationMemberInput;
  tone?: string;
}> = [
  { testId: "mute-option-15m", label: "15 мин", payload: { durationMinutes: 15 } },
  { testId: "mute-option-1h", label: "1 час", payload: { durationMinutes: 60 } },
  { testId: "mute-option-24h", label: "24 часа", payload: { durationMinutes: 1440 } },
  {
    testId: "mute-option-forever",
    label: "Навсегда",
    payload: { forever: true },
    tone: "text-red-300 hover:bg-red-500/15",
  },
];
const matchesUserQuery = (u: PublicUser, query: string) =>
  !query ||
  u.displayName.toLowerCase().includes(query) ||
  (u.email?.toLowerCase().includes(query) ?? false) ||
  (u.tags?.some((t) => t.toLowerCase().includes(query)) ?? false);

export interface NewDmModalProps {
  open: boolean;
  onClose: () => void;
  users: PublicUser[];
  currentUserId: string;
  busy?: boolean;
  onStartDm: (userId: string) => Promise<void> | void;
}

export function NewDmModal({
  open,
  onClose,
  users,
  currentUserId,
  busy = false,
  onStartDm,
}: NewDmModalProps) {
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);
  const colleagues = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => u.id !== currentUserId && matchesUserQuery(u, q));
  }, [users, currentUserId, search]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      testId="new-dm-modal"
      title="Новый личный чат"
      subtitle="Выберите коллегу для начала диалога 1-на-1"
      icon={<MessageSquarePlus className="h-4 w-4" />}
      size="lg"
    >
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по имени, email или тегу..."
            className="pl-9"
          />
        </div>
        <div className="lsm-scroll max-h-72 space-y-1.5 overflow-y-auto pr-1">
          {colleagues.length === 0 ? (
            <div className="py-8 text-center text-sm text-fg-dim">Коллеги не найдены</div>
          ) : (
            colleagues.map((u) => (
              <button
                key={u.id}
                type="button"
                data-testid={`dm-user-${u.id}`}
                disabled={busy}
                onClick={() => void onStartDm(u.id)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-canvas/75 px-3 py-2.5 text-left transition hover:border-accent/40 hover:bg-surface-elevated disabled:opacity-50"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white shadow-sm ${getAvatarGradient(u.displayName)}`}
                  >
                    {getInitials(u.displayName)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-fg">{u.displayName}</span>
                      {u.role === "guest" && (
                        <span className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                          Внешний
                        </span>
                      )}
                    </div>
                    {u.email && (
                      <div className="mt-0.5 truncate text-xs text-fg-muted">{u.email}</div>
                    )}
                    {u.tags && u.tags.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {u.tags.map((tag) => (
                          <span
                            key={tag}
                            className={`rounded-full border px-1.5 py-0.25 text-[10px] font-medium ${getTagBadgeClass(tag)}`}
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <span className="shrink-0 text-xs font-medium text-accent">Написать</span>
              </button>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}

export interface ExternalInviteModalProps {
  open: boolean;
  onClose: () => void;
  onCreateInvite: (label?: string) => Promise<ExternalInviteDTO>;
}

export function ExternalInviteModal({ open, onClose, onCreateInvite }: ExternalInviteModalProps) {
  const [label, setLabel] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<ExternalInviteDTO | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setLabel("");
      setCreating(false);
      setError(null);
      setInvite(null);
      setCopied(false);
    }
  }, [open]);
  const inviteUrl = invite
    ? `${typeof window !== "undefined" ? window.location.origin : ""}${invite.invitePath}`
    : "";

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setCopied(false);
    try {
      setInvite(await onCreateInvite(label.trim() || undefined));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать приглашение");
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      testId="external-invite-modal"
      title="Пригласить внешнего собеседника"
      subtitle="Создайте одноразовую ссылку для личного чата с внешним партнёром"
      icon={<Link2 className="h-4 w-4" />}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Метка приглашения (необязательно)">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={80}
            placeholder="Например: Подрядчик по дизайну"
          />
        </Field>
        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-950/60 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}
        <Button
          type="submit"
          variant="primary"
          size="lg"
          data-testid="create-external-invite-btn"
          loading={creating}
          className="w-full"
        >
          Создать приглашение
        </Button>
        {invite && (
          <div className="space-y-2 rounded-xl border border-sky-500/30 bg-canvas/90 p-3.5">
            <div className="text-xs font-medium text-sky-300">Ссылка-приглашение готова</div>
            <div className="flex items-center gap-2">
              <Input
                readOnly
                data-testid="external-invite-url"
                value={inviteUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 font-mono text-xs"
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleCopy()}
                icon={
                  copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )
                }
              >
                {copied ? "Скопировано" : "Копировать"}
              </Button>
            </div>
            <p className="text-[11px] text-fg-dim">
              Действует до {new Date(invite.expiresAt).toLocaleString("ru-RU")}
            </p>
          </div>
        )}
      </form>
    </Modal>
  );
}

export interface NewGroupOrChannelModalProps {
  open: boolean;
  mode: "group" | "channel";
  onClose: () => void;
  users: PublicUser[];
  currentUserId: string;
  busy?: boolean;
  onSubmit: (data: {
    title: string;
    description?: string;
    tags?: string[];
    avatarFile?: File | null;
    memberIds: string[];
    isBroadcast?: boolean;
    isPublic?: boolean;
    commentsEnabled?: boolean;
  }) => Promise<void> | void;
}

export function NewGroupOrChannelModal({
  open,
  mode,
  onClose,
  users,
  currentUserId,
  busy = false,
  onSubmit,
}: NewGroupOrChannelModalProps) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBroadcast, setIsBroadcast] = useState(true);
  const [isPublic, setIsPublic] = useState(true);
  const [commentsEnabled, setCommentsEnabled] = useState(false);

  useEffect(
    () => () => {
      if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    },
    [avatarPreviewUrl],
  );
  useEffect(() => {
    if (!open) {
      setTitle("");
      setDescription("");
      setTags([]);
      setTagInput("");
      setAvatarFile(null);
      setAvatarPreviewUrl(null);
      setSelectedIds([]);
      setIsBroadcast(true);
      setIsPublic(true);
      setCommentsEnabled(false);
    }
  }, [open]);

  const appendTag = (raw: string) => {
    const clean = raw.trim().replace(/^#+/, "").trim().slice(0, 32);
    if (clean)
      setTags((prev) =>
        prev.length >= 20 || prev.some((t) => t.toLowerCase() === clean.toLowerCase())
          ? prev
          : [...prev, clean],
      );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;
    const cleanTail = tagInput.trim().replace(/^#+/, "").trim().slice(0, 32);
    const finalTags =
      cleanTail && !tags.some((t) => t.toLowerCase() === cleanTail.toLowerCase())
        ? [...tags, cleanTail]
        : tags;
    await onSubmit({
      title: trimmedTitle,
      description: description.trim() || undefined,
      tags: finalTags,
      avatarFile,
      memberIds: selectedIds,
      ...(mode === "channel" ? { isBroadcast, isPublic, commentsEnabled } : {}),
    });
  };

  const isChannel = mode === "channel";

  return (
    <Modal
      open={open}
      onClose={onClose}
      testId={isChannel ? "new-channel-modal" : "new-group-modal"}
      title={isChannel ? "Новый канал" : "Новая группа"}
      subtitle={
        isChannel
          ? "Создайте канал для новостей, анонсов или тематических обсуждений"
          : "Создайте групповой чат для команды или проекта"
      }
      icon={isChannel ? <Hash className="h-4 w-4" /> : <Users className="h-4 w-4" />}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-center gap-3">
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            data-testid="new-conv-avatar-input"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              e.target.value = "";
              setAvatarFile(f);
              setAvatarPreviewUrl(f ? URL.createObjectURL(f) : null);
            }}
            className="hidden"
          />
          <button
            type="button"
            data-testid="new-conv-avatar-btn"
            onClick={() => avatarInputRef.current?.click()}
            title="Загрузить аватарку"
            className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/15 bg-gradient-to-br from-sky-500/25 to-indigo-500/25 text-sky-300 hover:brightness-110 transition"
          >
            {avatarPreviewUrl ? (
              <img src={avatarPreviewUrl} alt="Аватар" className="h-full w-full object-cover" />
            ) : (
              <Camera className="h-5 w-5" />
            )}
          </button>
          <Field label="Название" className="flex-1 min-w-0">
            <Input
              required
              maxLength={100}
              data-testid="conv-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isChannel ? "Например: Анонсы релизов" : "Например: Команда разработки"}
            />
          </Field>
        </div>
        <Field label="Описание (необязательно)">
          <Textarea
            rows={2}
            maxLength={300}
            data-testid="conv-desc-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Краткое описание назначения..."
            className="resize-none"
          />
        </Field>
        <Field
          label={
            <span className="inline-flex items-center gap-1.5">
              <Tag className="h-3.5 w-3.5 text-fg-muted" />
              Теги (необязательно)
            </span>
          }
        >
          {tags.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${getTagBadgeClass(tag)}`}
                >
                  #{tag}
                  <button
                    type="button"
                    onClick={() => setTags((p) => p.filter((t) => t !== tag))}
                    className="opacity-70 hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input
              maxLength={32}
              data-testid="new-conv-tag-input"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  appendTag(tagInput);
                  setTagInput("");
                }
              }}
              placeholder="Добавить тег (Enter)..."
              className="flex-1 text-xs"
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                appendTag(tagInput);
                setTagInput("");
              }}
              icon={<Plus className="h-3.5 w-3.5" />}
            />
          </div>
        </Field>
        {isChannel && (
          <div className="space-y-2 rounded-xl border border-line bg-canvas/70 p-3">
            {[
              {
                testId: "channel-broadcast-checkbox",
                checked: isBroadcast,
                onChange: setIsBroadcast,
                title: "Режим трансляции (только администраторы пишут)",
                hint: "Подписчики смогут читать посты и оставлять реакции",
              },
              {
                testId: "channel-public-checkbox",
                checked: isPublic,
                onChange: setIsPublic,
                title: "Публичный канал",
                hint: "Отображается в каталоге каналов для всех сотрудников",
              },
              {
                testId: "channel-comments-checkbox",
                checked: commentsEnabled,
                onChange: setCommentsEnabled,
                title: "Включить чаты-обсуждения под постами",
                hint: "Подписчики смогут оставлять комментарии к каждому посту канала",
              },
            ].map((opt) => (
              <label key={opt.testId} className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  data-testid={opt.testId}
                  checked={opt.checked}
                  onChange={(e) => opt.onChange(e.target.checked)}
                  className="mt-0.5 rounded border-line-strong bg-surface text-accent focus:ring-accent"
                />
                <div>
                  <div className="text-xs font-medium text-fg">{opt.title}</div>
                  <div className="text-[11px] text-fg-muted">{opt.hint}</div>
                </div>
              </label>
            ))}
          </div>
        )}
        <Field label={`Участники (${selectedIds.length})`}>
          <SelectedUsersPicker
            users={users}
            selectedIds={selectedIds}
            onChange={setSelectedIds}
            excludeIds={[currentUserId]}
            emptyText="Нет доступных коллег"
          />
        </Field>
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button
            type="submit"
            variant="primary"
            data-testid="conv-create-submit"
            disabled={busy || !title.trim()}
            loading={busy}
          >
            {isChannel ? "Создать канал" : "Создать группу"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export interface DiscoverChannelsModalProps {
  open: boolean;
  onClose: () => void;
  channels: ConversationSummaryDTO[];
  busyId?: string | null;
  onJoin: (channelId: string) => Promise<void> | void;
  onOpenChannel: (channelId: string) => void;
}

export function DiscoverChannelsModal({
  open,
  onClose,
  channels,
  busyId = null,
  onJoin,
  onOpenChannel,
}: DiscoverChannelsModalProps) {
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q
      ? channels.filter(
          (ch) =>
            ch.title.toLowerCase().includes(q) ||
            (ch.description?.toLowerCase().includes(q) ?? false),
        )
      : channels;
  }, [channels, search]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      testId="discover-channels-modal"
      title="Каталог каналов"
      subtitle="Публичные корпоративные каналы, к которым можно присоединиться"
      icon={<Globe className="h-4 w-4" />}
      size="lg"
    >
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск каналов..."
            className="pl-9"
          />
        </div>
        <div className="lsm-scroll max-h-80 space-y-2 overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-sm text-fg-dim">Публичные каналы не найдены</div>
          ) : (
            filtered.map((ch) => (
              <div
                key={ch.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas/75 p-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {ch.isPublic ? (
                      <Hash className="h-3.5 w-3.5 shrink-0 text-accent" />
                    ) : (
                      <Lock className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                    )}
                    <span className="truncate text-sm font-semibold text-fg">{ch.title}</span>
                  </div>
                  {ch.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-fg-muted">{ch.description}</p>
                  )}
                  <div className="mt-1 text-[11px] text-fg-dim">
                    Участников: {ch.memberCount}
                    {ch.isBroadcast ? " · Трансляция" : ""}
                  </div>
                </div>
                {ch.myRole !== null ? (
                  <Button variant="secondary" size="sm" onClick={() => onOpenChannel(ch.id)}>
                    Открыть
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="join-channel-btn"
                    loading={busyId === ch.id}
                    onClick={() => void onJoin(ch.id)}
                  >
                    Присоединиться
                  </Button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}

export interface MembersModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  conversationId: string;
  conversationType?: "dm" | "group" | "channel" | "meeting";
  description?: string | null;
  isBroadcast?: boolean;
  isPublic?: boolean;
  commentsEnabled?: boolean;
  currentUserId?: string;
  members: ConversationMemberDTO[];
  canManage: boolean;
  canModerate?: boolean;
  availableUsers: PublicUser[];
  onAddMembers: (userIds: string[]) => Promise<void>;
  onChangeRole: (userId: string, role: MemberRole) => Promise<void>;
  onMuteMember?: (userId: string, payload: MuteConversationMemberInput) => Promise<void>;
  onRemoveMember: (userId: string) => Promise<void>;
  onUpdateConversation?: (data: {
    title?: string;
    description?: string | null;
    isBroadcast?: boolean;
    isPublic?: boolean;
    commentsEnabled?: boolean;
  }) => Promise<void>;
  onLeaveConversation?: () => Promise<void>;
}

export function MembersModal({
  open,
  onClose,
  title,
  conversationType = "group",
  description = null,
  currentUserId,
  members,
  canManage,
  canModerate = false,
  availableUsers,
  onAddMembers,
  onChangeRole,
  onMuteMember,
  onRemoveMember,
  onLeaveConversation,
}: MembersModalProps) {
  const [selectedToAdd, setSelectedToAdd] = useState<string[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [openMuteMenuUserId, setOpenMuteMenuUserId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSelectedToAdd([]);
      setMemberSearch("");
      setAdding(false);
      setBusyUserId(null);
      setOpenMuteMenuUserId(null);
      setLeaving(false);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!openMuteMenuUserId) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        !target.closest('[data-testid="member-mute-menu"]') &&
        !target.closest('[data-testid="member-mute-btn"]')
      )
        setOpenMuteMenuUserId(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [openMuteMenuUserId]);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return q
      ? members.filter(
          (m) =>
            m.displayName.toLowerCase().includes(q) ||
            (m.email?.toLowerCase().includes(q) ?? false) ||
            ROLE_LABELS[m.role].toLowerCase().includes(q),
        )
      : members;
  }, [members, memberSearch]);

  const memberIds = useMemo(() => members.map((m) => m.userId), [members]);
  const myMembership = useMemo(
    () => (currentUserId ? (members.find((m) => m.userId === currentUserId) ?? null) : null),
    [members, currentUserId],
  );
  const canLeave = Boolean(
    myMembership?.role !== "owner" &&
      onLeaveConversation &&
      (conversationType === "group" || conversationType === "channel"),
  );

  const runMemberAction = async (userId: string, fn: () => Promise<void>, fallbackErr: string) => {
    setBusyUserId(userId);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : fallbackErr);
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      testId="members-modal"
      title={`Участники · ${title}`}
      subtitle={`Всего участников: ${members.length}${description ? ` · ${description}` : ""}`}
      icon={<Users className="h-4 w-4" />}
      size="lg"
    >
      <div className="space-y-4">
        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-950/60 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
          <Input
            data-testid="members-search-input"
            value={memberSearch}
            onChange={(e) => setMemberSearch(e.target.value)}
            placeholder="Поиск участников по имени, email или роли..."
            className="pl-8 text-xs"
          />
        </div>
        <div className="lsm-scroll max-h-60 space-y-2 overflow-y-auto pr-1">
          {filteredMembers.length === 0 ? (
            <div className="py-6 text-center text-xs text-fg-dim">Участники не найдены</div>
          ) : (
            filteredMembers.map((member) => {
              const isOwner = member.role === "owner";
              const isSelf = Boolean(currentUserId && member.userId === currentUserId);
              const isBusy = busyUserId === member.userId;
              const muteBadge = member.chatMutedUntil
                ? formatMuteBadgeLabel(member.chatMutedUntil)
                : null;
              const isMuted = Boolean(muteBadge);
              const actorIsOnlyMod = !canManage && Boolean(canModerate);
              const isMuteProtected =
                isOwner ||
                isSelf ||
                member.userRole === "ai_agent" ||
                (actorIsOnlyMod &&
                  (member.role === "admin" ||
                    member.role === "moderator" ||
                    member.userRole === "admin"));
              const canShowMute = Boolean(
                (canManage || canModerate) && onMuteMember && !isMuteProtected,
              );
              const roleBadgeClass = isOwner
                ? "border border-amber-500/35 bg-amber-500/15 text-amber-200"
                : member.role === "admin"
                  ? "border border-sky-500/35 bg-sky-500/15 text-sky-200"
                  : member.role === "moderator"
                    ? "border border-violet-500/35 bg-violet-500/15 text-violet-200"
                    : "bg-surface-elevated text-fg-secondary";

              return (
                <div
                  key={member.userId}
                  data-testid={`member-row-${member.userId}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas/75 px-3 py-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white shadow-sm ${getAvatarGradient(member.displayName)}`}
                    >
                      {getInitials(member.displayName)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-fg">
                          {member.displayName}
                        </span>
                        {member.role === "moderator" && (
                          <span
                            data-testid="member-role-badge-moderator"
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-violet-500/35 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-200"
                          >
                            <Shield className="h-2.5 w-2.5" />
                            Модератор
                          </span>
                        )}
                        {member.isExternal && (
                          <span className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                            Внешний
                          </span>
                        )}
                        {muteBadge && (
                          <span
                            data-testid="member-muted-badge"
                            className="shrink-0 rounded-md border border-red-500/35 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-medium text-red-200"
                          >
                            {muteBadge}
                          </span>
                        )}
                      </div>
                      {member.email && (
                        <div className="truncate text-xs text-fg-muted">{member.email}</div>
                      )}
                    </div>
                  </div>
                  <div className="relative flex shrink-0 items-center gap-1.5">
                    {canShowMute && (
                      <div className="relative">
                        <button
                          type="button"
                          data-testid="member-mute-btn"
                          disabled={isBusy}
                          onClick={() =>
                            setOpenMuteMenuUserId((p) =>
                              p === member.userId ? null : member.userId,
                            )
                          }
                          title={isMuted ? "Управление мутом" : "Ограничить отправку сообщений"}
                          aria-label={`Ограничить отправку сообщений для ${member.displayName}`}
                          className={`rounded-lg p-1.5 transition disabled:opacity-50 ${isMuted ? "bg-red-500/15 text-red-300 hover:bg-red-500/25" : "text-fg-muted hover:bg-surface-hover hover:text-amber-300"}`}
                        >
                          {isMuted ? (
                            <Volume2 className="h-3.5 w-3.5" />
                          ) : (
                            <VolumeX className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {openMuteMenuUserId === member.userId && onMuteMember && (
                          <div
                            data-testid="member-mute-menu"
                            className="lsm-floating-surface animate-lsm-pop absolute right-0 top-full z-40 mt-1 w-40 rounded-xl border border-line-strong bg-surface p-1 text-xs text-fg shadow-2xl"
                          >
                            {MUTE_OPTIONS.map((opt) => (
                              <button
                                key={opt.testId}
                                type="button"
                                data-testid={opt.testId}
                                onClick={() => {
                                  setOpenMuteMenuUserId(null);
                                  void runMemberAction(
                                    member.userId,
                                    () => onMuteMember(member.userId, opt.payload),
                                    "Не удалось обновить ограничение отправки",
                                  );
                                }}
                                className={`flex w-full items-center rounded-lg px-2.5 py-1.5 text-left ${opt.tone ?? "hover:bg-surface-hover"}`}
                              >
                                {opt.label}
                              </button>
                            ))}
                            {isMuted && (
                              <>
                                <div className="my-1 border-t border-line" />
                                <button
                                  type="button"
                                  data-testid="mute-option-unmute"
                                  onClick={() => {
                                    setOpenMuteMenuUserId(null);
                                    void runMemberAction(
                                      member.userId,
                                      () => onMuteMember(member.userId, { unmute: true }),
                                      "Не удалось обновить ограничение отправки",
                                    );
                                  }}
                                  className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-emerald-300 hover:bg-emerald-500/15"
                                >
                                  Снять мут
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {canManage && !isOwner ? (
                      <>
                        <select
                          aria-label={`Роль для ${member.displayName}`}
                          disabled={isBusy}
                          value={member.role}
                          onChange={(e) =>
                            void runMemberAction(
                              member.userId,
                              () => onChangeRole(member.userId, e.target.value as MemberRole),
                              "Не удалось изменить роль",
                            )
                          }
                          className="rounded-lg border border-line-strong bg-surface px-2 py-1 text-xs text-fg focus:border-accent focus:outline-none disabled:opacity-50"
                        >
                          {(["admin", "moderator", "member", "readonly"] as const).map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runMemberAction(
                              member.userId,
                              () => onRemoveMember(member.userId),
                              "Не удалось удалить участника",
                            )
                          }
                          title="Удалить участника"
                          aria-label={`Удалить ${member.displayName}`}
                          className="rounded-lg p-1.5 text-fg-muted transition hover:bg-red-950/40 hover:text-red-400 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </>
                    ) : (
                      <span
                        className={`rounded-lg px-2 py-0.5 text-[11px] font-medium ${roleBadgeClass}`}
                      >
                        {ROLE_LABELS[member.role]}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
        {canManage && (
          <div className="space-y-2.5 border-t border-line pt-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary">
              <UserPlus className="h-3.5 w-3.5 text-accent" />
              Добавить коллег
            </div>
            <SelectedUsersPicker
              users={availableUsers}
              selectedIds={selectedToAdd}
              onChange={setSelectedToAdd}
              excludeIds={memberIds}
              placeholder="Фильтр коллег для добавления..."
              emptyText="Нет доступных коллег для добавления."
              maxHeightClass="max-h-40"
              searchInputTestId="members-add-search-input"
            />
            {selectedToAdd.length > 0 && (
              <Button
                variant="primary"
                loading={adding}
                icon={!adding ? <UserPlus className="h-3.5 w-3.5" /> : undefined}
                onClick={async () => {
                  setAdding(true);
                  setError(null);
                  try {
                    await onAddMembers(selectedToAdd);
                    setSelectedToAdd([]);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Не удалось добавить участников");
                  } finally {
                    setAdding(false);
                  }
                }}
              >
                Добавить выбранных ({selectedToAdd.length})
              </Button>
            )}
          </div>
        )}
        {canLeave && onLeaveConversation && (
          <div className="border-t border-line pt-3">
            <Button
              variant="danger"
              data-testid="leave-conversation-btn"
              loading={leaving}
              icon={!leaving ? <LogOut className="h-3.5 w-3.5" /> : undefined}
              className="w-full"
              onClick={async () => {
                setLeaving(true);
                setError(null);
                try {
                  await onLeaveConversation();
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Не удалось покинуть чат");
                } finally {
                  setLeaving(false);
                }
              }}
            >
              {conversationType === "channel" ? "Покинуть канал" : "Покинуть группу"}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
