import type { PublicUser, UserPresenceDTO } from "@lsm/shared/client";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Tag,
  Users,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { getAvatarGradient, getInitials, getTagBadgeClass } from "../lib/uiHelpers";
import { useAllPresences } from "../lib/workspaceLiveStore";
import { EmptyState } from "./EmptyState";
import { ContactsListSkeleton } from "./Skeletons";
import { StatusEmojiBadge, UserAvatar } from "./UserAvatar";
import { Button, Input, Modal } from "./ui/Primitives";

export interface ContactsPanelProps {
  users: PublicUser[];
  availableTags: string[];
  currentUser: PublicUser;
  presences?: Record<string, UserPresenceDTO>;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  loading?: boolean;
  busyUserId?: string | null;
  onStartDm: (userId: string) => Promise<void> | void;
  onStartCall: (userId: string) => Promise<void> | void;
  onSendEmail?: (email: string) => void;
  onOpenUserProfile?: (user: PublicUser) => void;
  onEditOwnProfile?: () => void;
  onUpdateUserTags?: (userId: string, tags: string[]) => Promise<void>;
  onResetUserPassword?: (userId: string, newPassword: string) => Promise<void>;
}

const PRESET_TAGS = [
  "DevOps",
  "Backend",
  "Frontend",
  "QA",
  "Дизайн",
  "Менеджмент",
  "Продажи",
  "HR",
  "Поддержка",
] as const;
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 32;
const normalizeTag = (raw: string) => raw.trim().replace(/^#+/, "").trim().slice(0, MAX_TAG_LENGTH);
const appendTagUnique = (list: string[], raw: string): string[] => {
  const cleaned = normalizeTag(raw);
  if (!cleaned || list.length >= MAX_TAGS) return list;
  const lower = cleaned.toLowerCase();
  return list.some((i) => i.toLowerCase() === lower) ? list : [...list, cleaned];
};
function generateTempPassword(length = 14): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}
function CardActionBtn({
  testId,
  disabled,
  onClick,
  title,
  ariaLabel,
  hoverTone = "hover:text-fg",
  icon,
}: {
  testId: string;
  disabled: boolean;
  onClick: () => void;
  title: string;
  ariaLabel?: string;
  hoverTone?: string;
  icon: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel ?? title}
      className={`flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted transition hover:bg-tint ${hoverTone} disabled:opacity-50`}
    >
      {icon}
    </button>
  );
}

export function ContactsPanel({
  users,
  currentUser,
  presences: presencesProp,
  searchQuery,
  onSearchChange,
  selectedTag,
  onSelectTag,
  loading = false,
  busyUserId = null,
  onStartDm,
  onStartCall,
  onSendEmail,
  onOpenUserProfile,
  onEditOwnProfile,
  onUpdateUserTags,
  onResetUserPassword,
}: ContactsPanelProps) {
  const livePresences = useAllPresences();
  const presences = presencesProp ?? livePresences;
  const [editingUser, setEditingUser] = useState<PublicUser | null>(null);
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [savingTags, setSavingTags] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [resetTargetUser, setResetTargetUser] = useState<PublicUser | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccessPassword, setResetSuccessPassword] = useState<string | null>(null);
  const [copiedResetPassword, setCopiedResetPassword] = useState(false);
  const canManageTags = currentUser.role === "admin" && typeof onUpdateUserTags === "function";
  const canResetPassword =
    currentUser.role === "admin" && typeof onResetUserPassword === "function";

  const openTagEditor = (u: PublicUser) => {
    setEditingUser(u);
    setDraftTags(u.tags.slice(0, MAX_TAGS));
    setTagInput("");
    setSaveError(null);
  };
  const closeTagEditor = () => {
    if (!savingTags) {
      setEditingUser(null);
      setDraftTags([]);
      setTagInput("");
      setSaveError(null);
    }
  };
  const resetPwdState = (target: PublicUser | null) => {
    setResetTargetUser(target);
    setNewPassword("");
    setConfirmNewPassword("");
    setShowResetPassword(false);
    setResetError(null);
    setResetSuccessPassword(null);
    setCopiedResetPassword(false);
  };
  const closeResetModal = () => {
    if (!resettingPassword) resetPwdState(null);
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTargetUser || !onResetUserPassword || resettingPassword) return;
    if (newPassword.length < 8) return setResetError("Пароль должен содержать минимум 8 символов");
    if (newPassword !== confirmNewPassword) return setResetError("Пароли не совпадают");
    setResettingPassword(true);
    setResetError(null);
    try {
      await onResetUserPassword(resetTargetUser.id, newPassword);
      setResetSuccessPassword(newPassword);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : "Не удалось сбросить пароль пользователя");
    } finally {
      setResettingPassword(false);
    }
  };
  const handleSaveTags = async () => {
    if (!editingUser || !onUpdateUserTags || savingTags) return;
    setSavingTags(true);
    setSaveError(null);
    try {
      await onUpdateUserTags(editingUser.id, appendTagUnique(draftTags, tagInput));
      setEditingUser(null);
      setDraftTags([]);
      setTagInput("");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Не удалось сохранить теги пользователя");
    } finally {
      setSavingTags(false);
    }
  };

  return (
    <div data-testid="contacts-panel" className="flex h-full min-h-0 flex-col bg-canvas text-fg">
      <div className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-5">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="truncate text-[15px] font-semibold tracking-tight text-fg">
            {selectedTag ? `#${selectedTag}` : "Все сотрудники"}
          </h1>
          <span className="inline-flex items-center rounded-md bg-tint px-2 py-0.5 text-xs font-medium text-fg-muted tabular-nums">
            {users.length}
          </span>
        </div>
        <div className="relative w-56 sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
          <input
            type="text"
            data-testid="contacts-search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Поиск по имени, email или тегу..."
            className="h-8 w-full rounded-lg border border-line bg-surface-elevated pr-7 pl-8 text-xs text-fg placeholder:text-fg-dim outline-none transition focus:border-accent/60"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              title="Очистить поиск"
              aria-label="Очистить поиск"
              className="absolute top-1/2 right-2 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-fg-muted hover:bg-tint-strong hover:text-fg"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="lsm-scroll min-h-0 flex-1 overflow-y-auto px-5 py-3">
        {loading ? (
          <ContactsListSkeleton />
        ) : users.length === 0 ? (
          <EmptyState
            tone="sky"
            icon={<Users className="h-6 w-6" />}
            title="Контакты не найдены"
            description={
              searchQuery || selectedTag
                ? "Попробуйте изменить поисковый запрос или сбросить фильтр по тегу."
                : "Список сотрудников пока пуст."
            }
            primaryAction={
              searchQuery || selectedTag
                ? {
                    label: "Сбросить фильтры",
                    onClick: () => {
                      onSearchChange("");
                      onSelectTag(null);
                    },
                  }
                : undefined
            }
          />
        ) : (
          <div className="mx-auto max-w-3xl divide-y divide-line rounded-xl border border-line bg-surface">
            {users.map((u) => {
              const isSelf = u.id === currentUser.id;
              const isBusy = busyUserId === u.id;
              const ps = presences?.[u.id]?.status ?? "offline";
              return (
                <div
                  key={u.id}
                  data-testid={`contact-card-${u.id}`}
                  className="group flex items-center justify-between gap-4 px-4 py-2.5 transition hover:bg-tint"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      data-testid={`contact-profile-trigger-${u.id}`}
                      onClick={() => onOpenUserProfile?.(u)}
                      title={`Открыть профиль: ${u.displayName}`}
                      className="relative shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-sky-400/60"
                    >
                      <UserAvatar
                        displayName={u.displayName}
                        avatarUrl={u.avatarUrl}
                        size="lg"
                        testId={`contact-avatar-${u.id}`}
                      />
                      {ps !== "offline" && (
                        <span
                          data-testid={`contact-presence-${u.id}`}
                          data-presence={ps}
                          title={ps === "in_call" ? "В звонке" : "В сети"}
                          className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface ${ps === "in_call" ? "bg-accent" : "bg-emerald-500"}`}
                        />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenUserProfile?.(u)}
                          className="truncate text-[13px] font-medium text-fg hover:underline text-left"
                        >
                          {u.displayName}
                        </button>
                        {u.statusEmoji && (
                          <StatusEmojiBadge
                            emoji={u.statusEmoji}
                            statusText={u.statusText}
                            className="text-sm"
                            testId={`contact-status-emoji-${u.id}`}
                          />
                        )}
                        {u.role === "admin" && (
                          <span className="inline-flex items-center gap-1 rounded bg-tint px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary">
                            <ShieldCheck className="h-2.5 w-2.5" />
                            Админ
                          </span>
                        )}
                        {isSelf && (
                          <span className="inline-flex items-center rounded bg-tint px-1.5 py-0.5 text-[10px] font-medium text-fg-muted">
                            Вы
                          </span>
                        )}
                        {ps === "in_call" && (
                          <span className="text-[11px] font-medium text-accent">В звонке</span>
                        )}
                        {ps === "online" && (
                          <span className="text-[11px] text-emerald-400">В сети</span>
                        )}
                      </div>
                      {(u.jobTitle || u.statusText) && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-secondary">
                          {u.jobTitle && <span className="truncate">{u.jobTitle}</span>}
                          {u.jobTitle && u.statusText && <span className="text-fg-dim">·</span>}
                          {u.statusText && (
                            <span className="truncate text-sky-400">{u.statusText}</span>
                          )}
                        </div>
                      )}
                      <div className="mt-0.5 flex flex-wrap items-center gap-2">
                        <span className="truncate text-xs text-fg-muted">
                          {u.email ?? "Нет email"}
                        </span>
                        {u.phone && (
                          <span className="truncate text-xs text-fg-muted">· {u.phone}</span>
                        )}
                        {u.tags.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {u.tags.map((tag) => (
                              <button
                                key={tag}
                                type="button"
                                data-testid="contact-tag-pill"
                                onClick={() => onSelectTag(tag)}
                                className={`inline-flex items-center rounded border px-1.5 py-0.25 text-[10px] font-medium transition hover:border-line-strong ${getTagBadgeClass(tag)}`}
                              >
                                #{tag}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {isSelf && onEditOwnProfile && (
                      <button
                        type="button"
                        data-testid="contact-edit-own-profile-btn"
                        onClick={onEditOwnProfile}
                        className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-fg-secondary hover:bg-tint transition"
                      >
                        Мой профиль
                      </button>
                    )}
                    {!isSelf && (
                      <>
                        <CardActionBtn
                          testId="contact-dm-btn"
                          disabled={isBusy}
                          onClick={() => void onStartDm(u.id)}
                          title="Написать"
                          icon={<MessageSquare className="h-4 w-4" />}
                        />
                        <CardActionBtn
                          testId="contact-call-btn"
                          disabled={isBusy}
                          onClick={() => void onStartCall(u.id)}
                          title="Позвонить"
                          hoverTone="hover:text-emerald-400"
                          icon={<Phone className="h-4 w-4" />}
                        />
                        {onSendEmail && u.email && (
                          <CardActionBtn
                            testId="contact-email-btn"
                            disabled={isBusy}
                            onClick={() => onSendEmail(u.email!)}
                            title={`Написать письмо (${u.email})`}
                            ariaLabel="Написать письмо"
                            icon={<Mail className="h-4 w-4" />}
                          />
                        )}
                      </>
                    )}
                    {canManageTags && (
                      <CardActionBtn
                        testId="edit-contact-tags-btn"
                        disabled={isBusy}
                        onClick={() => openTagEditor(u)}
                        title="Редактировать теги"
                        icon={<Tag className="h-3.5 w-3.5" />}
                      />
                    )}
                    {canResetPassword && u.authProvider === "local" && (
                      <CardActionBtn
                        testId="reset-user-password-btn"
                        disabled={isBusy}
                        onClick={() => resetPwdState(u)}
                        title="Сбросить пароль"
                        hoverTone="hover:text-amber-400"
                        icon={<KeyRound className="h-3.5 w-3.5" />}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Modal
        open={Boolean(editingUser)}
        onClose={closeTagEditor}
        disabled={savingTags}
        testId="contact-tags-modal"
        ariaLabel={editingUser ? `Теги сотрудника ${editingUser.displayName}` : "Теги сотрудника"}
        size="md"
        icon={
          editingUser ? (
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br text-sm font-semibold text-white ${getAvatarGradient(editingUser.displayName)}`}
            >
              {getInitials(editingUser.displayName)}
            </div>
          ) : undefined
        }
        title={editingUser?.displayName ?? ""}
        subtitle={`Теги сотрудника (${draftTags.length}/${MAX_TAGS})`}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" disabled={savingTags} onClick={closeTagEditor}>
              Отмена
            </Button>
            <Button
              data-testid="save-contact-tags-btn"
              loading={savingTags}
              onClick={() => void handleSaveTags()}
            >
              Сохранить
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <div className="mb-2 text-xs font-medium text-fg-muted">Текущие теги</div>
            <div className="flex min-h-[38px] flex-wrap items-center gap-1.5 rounded-xl border border-line bg-canvas/70 p-2.5">
              {draftTags.length > 0 ? (
                draftTags.map((tag) => (
                  <span
                    key={tag}
                    className={`inline-flex items-center gap-1 rounded-full border py-0.5 pr-1.5 pl-2.5 text-xs font-medium ${getTagBadgeClass(tag)}`}
                  >
                    #{tag}
                    <button
                      type="button"
                      onClick={() =>
                        setDraftTags((p) => p.filter((i) => i.toLowerCase() !== tag.toLowerCase()))
                      }
                      aria-label={`Удалить тег ${tag}`}
                      className="flex h-4 w-4 items-center justify-center rounded-full hover:bg-black/25"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))
              ) : (
                <span className="text-xs text-fg-muted">Теги не назначены</span>
              )}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium text-fg-muted">Добавить тег</div>
            <div className="flex items-center gap-2">
              <Input
                data-testid="contact-tag-input"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const c = normalizeTag(tagInput);
                    if (c) setDraftTags((p) => appendTagUnique(p, c));
                    setTagInput("");
                  }
                }}
                maxLength={MAX_TAG_LENGTH + 4}
                placeholder="Например: Backend, DevOps..."
                disabled={savingTags || draftTags.length >= MAX_TAGS}
                className="flex-1"
              />
              <Button
                disabled={savingTags || draftTags.length >= MAX_TAGS || !normalizeTag(tagInput)}
                onClick={() => {
                  const c = normalizeTag(tagInput);
                  if (c) setDraftTags((p) => appendTagUnique(p, c));
                  setTagInput("");
                }}
                title="Добавить тег"
                aria-label="Добавить тег"
                className="h-9 w-9 !px-0 shrink-0"
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div>
            <div className="mb-2 text-xs font-medium text-fg-muted">Быстрый выбор</div>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_TAGS.map((preset) => {
                const selected = draftTags.some((t) => t.toLowerCase() === preset.toLowerCase());
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={savingTags || (!selected && draftTags.length >= MAX_TAGS)}
                    onClick={() =>
                      setDraftTags((p) =>
                        selected
                          ? p.filter((i) => i.toLowerCase() !== preset.toLowerCase())
                          : appendTagUnique(p, preset),
                      )
                    }
                    className={`rounded-full px-2.5 py-1 text-xs font-medium transition disabled:opacity-45 ${selected ? "bg-accent text-white shadow-sm" : "border border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover hover:text-fg"}`}
                  >
                    #{preset}
                  </button>
                );
              })}
            </div>
          </div>
          {saveError && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-2 text-xs text-rose-300">
              {saveError}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(resetTargetUser)}
        onClose={closeResetModal}
        disabled={resettingPassword}
        testId="reset-password-modal"
        ariaLabel={
          resetTargetUser ? `Сброс пароля для ${resetTargetUser.displayName}` : "Сброс пароля"
        }
        size="md"
        icon={
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
            <KeyRound className="h-5 w-5" />
          </div>
        }
        title="Сброс пароля"
        subtitle={
          resetTargetUser
            ? `${resetTargetUser.displayName} (${resetTargetUser.email ?? "без email"})`
            : ""
        }
      >
        {resetSuccessPassword ? (
          <div className="space-y-4">
            <div
              data-testid="reset-password-success"
              className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-200"
            >
              Пароль для{" "}
              <span className="font-semibold text-fg">{resetTargetUser?.displayName}</span> успешно
              обновлён. Передайте новый пароль пользователю по защищённому каналу.
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2.5">
              <code className="min-w-0 flex-1 truncate font-mono text-sm text-fg">
                {resetSuccessPassword}
              </code>
              <Button
                variant="secondary"
                size="xs"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(resetSuccessPassword)
                    .then(() => {
                      setCopiedResetPassword(true);
                      setTimeout(() => setCopiedResetPassword(false), 2000);
                    })
                    .catch(() => {})
                }
              >
                {copiedResetPassword ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Скопировано
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Копировать
                  </>
                )}
              </Button>
            </div>
            <div className="flex justify-end">
              <Button data-testid="reset-password-done-btn" onClick={closeResetModal}>
                Готово
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleConfirmResetPassword} className="space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-fg-muted">Новый пароль</span>
              <button
                type="button"
                data-testid="admin-generate-password-btn"
                disabled={resettingPassword}
                onClick={() => {
                  const g = generateTempPassword();
                  setNewPassword(g);
                  setConfirmNewPassword(g);
                  setShowResetPassword(true);
                  setResetError(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-sky-400 hover:bg-surface-hover disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" />
                Сгенерировать
              </button>
            </div>
            <div className="relative">
              <Input
                type={showResetPassword ? "text" : "password"}
                required
                minLength={8}
                maxLength={128}
                data-testid="admin-reset-password-input"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setResetError(null);
                }}
                placeholder="Новый пароль (минимум 8 символов)"
                disabled={resettingPassword}
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowResetPassword((v) => !v)}
                title={showResetPassword ? "Скрыть пароль" : "Показать пароль"}
                aria-label={showResetPassword ? "Скрыть пароль" : "Показать пароль"}
                className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-fg-muted hover:bg-tint hover:text-fg"
              >
                {showResetPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <div>
              <Input
                type={showResetPassword ? "text" : "password"}
                required
                minLength={8}
                maxLength={128}
                data-testid="admin-reset-password-confirm"
                value={confirmNewPassword}
                onChange={(e) => {
                  setConfirmNewPassword(e.target.value);
                  setResetError(null);
                }}
                placeholder="Повторите новый пароль"
                disabled={resettingPassword}
                className={
                  confirmNewPassword && newPassword !== confirmNewPassword
                    ? "border-rose-500/70"
                    : ""
                }
              />
              {confirmNewPassword && newPassword !== confirmNewPassword && (
                <p className="mt-1 text-xs text-rose-400">Пароли не совпадают</p>
              )}
            </div>
            {resetError && (
              <div
                data-testid="reset-password-error"
                className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-2 text-xs text-rose-300"
              >
                {resetError}
              </div>
            )}
            <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
              <Button variant="secondary" disabled={resettingPassword} onClick={closeResetModal}>
                Отмена
              </Button>
              <button
                type="submit"
                data-testid="submit-reset-password-btn"
                disabled={
                  resettingPassword || newPassword.length < 8 || newPassword !== confirmNewPassword
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                Сбросить пароль
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
