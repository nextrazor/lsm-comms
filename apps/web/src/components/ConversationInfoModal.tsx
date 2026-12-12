import type { ConversationSummaryDTO, UpdateConversationInput } from "@lsm/shared/client";
import {
  Camera,
  Check,
  FileText,
  Globe,
  Hash,
  Loader2,
  Lock,
  LogOut,
  Megaphone,
  MessageSquare,
  Pencil,
  Plus,
  Tag,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { getAvatarGradient, getTagBadgeClass } from "../lib/uiHelpers";
import { Button, Field, Input, Modal, Textarea } from "./ui/Primitives";

const PRESET_TAGS = [
  "Разработка",
  "DevOps",
  "Дизайн",
  "Продукт",
  "Новости",
  "Анонсы",
  "HR",
  "Поддержка",
  "Важное",
] as const;
const normalizeTag = (raw: string) => raw.trim().replace(/^#+/, "").trim().slice(0, 32);
const appendUniqueTag = (list: string[], raw: string) => {
  const clean = normalizeTag(raw);
  if (!clean || list.length >= 20 || list.some((t) => t.toLowerCase() === clean.toLowerCase()))
    return list;
  return [...list, clean];
};

export interface ConversationInfoModalProps {
  open: boolean;
  token: string;
  conversation: ConversationSummaryDTO | null;
  canManage: boolean;
  onClose: () => void;
  onUpdated: (conversation: ConversationSummaryDTO) => void;
  onOpenMembers?: () => void;
  onLeaveConversation?: () => Promise<void>;
}

export function ConversationInfoModal({
  open,
  token,
  conversation,
  canManage,
  onClose,
  onUpdated,
  onOpenMembers,
  onLeaveConversation,
}: ConversationInfoModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const prevOpenIdRef = useRef<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [isBroadcast, setIsBroadcast] = useState(true);
  const [commentsEnabled, setCommentsEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [deletingAvatar, setDeletingAvatar] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    const key = open && conversation ? conversation.id : null;
    const justOpened = Boolean(key && key !== prevOpenIdRef.current);
    prevOpenIdRef.current = key;
    if (!justOpened || !conversation) return;
    setEditing(false);
    setTitle(conversation.title);
    setDescription(conversation.description ?? "");
    setTags(Array.isArray(conversation.tags) ? conversation.tags : []);
    setTagInput("");
    setIsPublic(conversation.isPublic);
    setIsBroadcast(conversation.isBroadcast);
    setCommentsEnabled(Boolean(conversation.commentsEnabled));
    setError(null);
    setSavedNotice(null);
    setAvatarFailed(false);
  }, [open, conversation]);

  const prevAvatarUrlRef = useRef<string | null | undefined>(conversation?.avatarUrl);
  useEffect(() => {
    if (prevAvatarUrlRef.current !== conversation?.avatarUrl) {
      prevAvatarUrlRef.current = conversation?.avatarUrl;
      setAvatarFailed(false);
    }
  }, [conversation?.avatarUrl]);

  if (!open || !conversation) return null;

  const isChannel = conversation.type === "channel";
  const convId = conversation.id;
  const hasAvatarImg = Boolean(conversation.avatarUrl && !avatarFailed);
  const busy = saving || uploadingAvatar || deletingAvatar;

  async function handleAvatarChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setError("Максимальный размер аватара — 5 МБ");
    setUploadingAvatar(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await api.uploadConversationAvatar(token, convId, file);
      onUpdated(res.conversation);
      setSavedNotice("Аватар обновлён");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить аватар");
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function handleDeleteAvatar() {
    setDeletingAvatar(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await api.deleteConversationAvatar(token, convId);
      onUpdated(res.conversation);
      setSavedNotice("Аватар удалён");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить аватар");
    } finally {
      setDeletingAvatar(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return setError("Укажите название");
    const finalTags = tagInput.trim() ? appendUniqueTag(tags, tagInput) : tags;
    setTags(finalTags);
    setTagInput("");
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const payload: UpdateConversationInput = {
        title: trimmedTitle,
        description: description.trim() || null,
        tags: finalTags,
        ...(isChannel ? { isPublic, isBroadcast, commentsEnabled } : {}),
      };
      const res = await api.updateConversation(token, convId, payload);
      onUpdated(res.conversation);
      setSavedNotice("Изменения сохранены");
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить изменения");
    } finally {
      setSaving(false);
    }
  }

  const avatarFallback = (cls: string, iconCls: string) => (
    <div
      className={`flex items-center justify-center rounded-full bg-gradient-to-br text-white shadow-md ${cls} ${getAvatarGradient((editing ? title : "") || conversation.title)}`}
    >
      {isChannel ? (
        conversation.isBroadcast ? (
          <Megaphone className={iconCls} />
        ) : (
          <Hash className={iconCls} />
        )
      ) : (
        <Users className={iconCls} />
      )}
    </div>
  );

  const modalTitle = editing
    ? isChannel
      ? "Настройки канала"
      : "Настройки группы"
    : isChannel
      ? "Информация о канале"
      : "Информация о группе";

  return (
    <Modal
      open={open}
      onClose={onClose}
      disabled={busy}
      size="lg"
      testId="conversation-info-modal"
      ariaLabel={isChannel ? "Информация о канале" : "Информация о группе"}
      title={modalTitle}
      bodyClassName="flex-1 min-h-0 overflow-y-auto lsm-scroll"
      headerExtra={
        canManage && !editing ? (
          <button
            type="button"
            data-testid="conv-info-edit-btn"
            onClick={() => {
              setTitle(conversation.title);
              setDescription(conversation.description ?? "");
              setTags(Array.isArray(conversation.tags) ? conversation.tags : []);
              setIsPublic(conversation.isPublic);
              setIsBroadcast(conversation.isBroadcast);
              setCommentsEnabled(Boolean(conversation.commentsEnabled));
              setError(null);
              setSavedNotice(null);
              setEditing(true);
            }}
            title="Редактировать"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-accent hover:bg-surface-hover transition"
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>Изменить</span>
          </button>
        ) : undefined
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        data-testid="conv-info-avatar-input"
        onChange={handleAvatarChange}
        className="hidden"
      />
      {editing ? (
        <form onSubmit={handleSave} className="space-y-4 px-5 py-4">
          <div className="flex items-center gap-4 rounded-xl border border-line bg-surface-subtle p-3.5">
            {hasAvatarImg ? (
              <img
                src={conversation.avatarUrl!}
                alt={conversation.title}
                onError={() => setAvatarFailed(true)}
                data-testid="conv-info-avatar-img"
                className="h-16 w-16 shrink-0 rounded-full object-cover ring-1 ring-white/15"
              />
            ) : (
              avatarFallback("h-16 w-16 shrink-0", "h-7 w-7")
            )}
            <div className="flex-1 min-w-0">
              <div className="text-xs font-medium text-fg-secondary">
                {isChannel ? "Аватарка канала" : "Аватарка группы"}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  size="xs"
                  data-testid="conv-info-avatar-upload-btn"
                  disabled={uploadingAvatar || deletingAvatar}
                  loading={uploadingAvatar}
                  icon={!uploadingAvatar ? <Camera className="h-3.5 w-3.5" /> : undefined}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {conversation.avatarUrl ? "Сменить фото" : "Загрузить фото"}
                </Button>
                {conversation.avatarUrl && (
                  <Button
                    variant="ghost"
                    size="xs"
                    data-testid="conv-info-avatar-delete-btn"
                    disabled={uploadingAvatar || deletingAvatar}
                    loading={deletingAvatar}
                    icon={!deletingAvatar ? <Trash2 className="h-3.5 w-3.5" /> : undefined}
                    onClick={() => void handleDeleteAvatar()}
                    className="border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                  >
                    Удалить
                  </Button>
                )}
              </div>
            </div>
          </div>

          <Field label="Название *">
            <Input
              required
              maxLength={100}
              data-testid="conv-info-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isChannel ? "Название канала" : "Название группы"}
            />
          </Field>
          <Field label="Описание">
            <Textarea
              rows={3}
              maxLength={300}
              data-testid="conv-info-description-input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="О чём этот чат или канал, правила, полезные ссылки..."
              className="resize-none"
            />
          </Field>
          <Field
            label={
              <span className="inline-flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5 text-fg-muted" />
                Теги
              </span>
            }
          >
            {tags.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5" data-testid="conv-info-tags-list">
                {tags.map((tag) => (
                  <span
                    key={tag}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${getTagBadgeClass(tag)}`}
                  >
                    #{tag}
                    <button
                      type="button"
                      onClick={() => setTags((p) => p.filter((t) => t !== tag))}
                      aria-label={`Удалить тег ${tag}`}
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
                data-testid="conv-info-tag-input"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (tagInput.trim()) {
                      setTags((p) => appendUniqueTag(p, tagInput));
                      setTagInput("");
                    }
                  }
                }}
                placeholder="Добавить тег (например: DevOps)..."
                className="flex-1 text-xs"
              />
              <Button
                variant="secondary"
                size="sm"
                data-testid="conv-info-add-tag-btn"
                onClick={() => {
                  if (tagInput.trim()) {
                    setTags((p) => appendUniqueTag(p, tagInput));
                    setTagInput("");
                  }
                }}
                icon={<Plus className="h-3.5 w-3.5" />}
              >
                Добавить
              </Button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESET_TAGS.filter(
                (preset) => !tags.some((t) => t.toLowerCase() === preset.toLowerCase()),
              ).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTags((p) => appendUniqueTag(p, preset))}
                  className="rounded-full border border-line bg-tint px-2.5 py-0.5 text-[11px] text-fg-secondary hover:bg-surface-hover transition"
                >
                  +#{preset}
                </button>
              ))}
            </div>
          </Field>

          {isChannel && (
            <div className="space-y-2 rounded-xl border border-line bg-surface-subtle p-3 text-xs">
              {[
                {
                  label: "Публичный канал (виден в каталоге)",
                  checked: isPublic,
                  onChange: setIsPublic,
                },
                {
                  label: "Только администраторы могут публиковать",
                  checked: isBroadcast,
                  onChange: setIsBroadcast,
                },
                {
                  label: "Разрешить комментарии к постам",
                  checked: commentsEnabled,
                  onChange: setCommentsEnabled,
                  testId: "edit-channel-comments-checkbox",
                },
              ].map((opt) => (
                <label
                  key={opt.label}
                  className="flex items-center justify-between gap-3 cursor-pointer"
                >
                  <span className="text-fg-secondary">{opt.label}</span>
                  <input
                    type="checkbox"
                    data-testid={opt.testId}
                    checked={opt.checked}
                    onChange={(e) => opt.onChange(e.target.checked)}
                    className="h-4 w-4 accent-sky-500"
                  />
                </label>
              ))}
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
          {savedNotice && (
            <div className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
            <Button
              variant="secondary"
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
            >
              Отмена
            </Button>
            <Button
              type="submit"
              variant="primary"
              data-testid="conv-info-save-btn"
              loading={saving}
            >
              Сохранить
            </Button>
          </div>
        </form>
      ) : (
        <div>
          <div className="border-b border-line bg-gradient-to-br from-sky-500/15 via-indigo-500/10 to-transparent px-5 py-5">
            <div className="flex items-center gap-4">
              <div className="relative shrink-0">
                {hasAvatarImg ? (
                  <img
                    src={conversation.avatarUrl!}
                    alt={conversation.title}
                    onError={() => setAvatarFailed(true)}
                    data-testid="conv-info-view-avatar"
                    className="h-20 w-20 rounded-full object-cover shadow-lg ring-1 ring-white/15"
                  />
                ) : (
                  avatarFallback("h-20 w-20 shadow-lg", "h-8 w-8")
                )}
                {canManage && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Загрузить аватарку"
                    className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-accent text-white shadow-md hover:brightness-110 transition"
                  >
                    {uploadingAvatar ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Camera className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  data-testid="conv-info-view-title"
                  className="truncate text-lg font-semibold text-fg"
                >
                  {conversation.title}
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-fg-secondary">
                  <span>
                    {isChannel ? "Канал" : "Группа"} · {conversation.memberCount} уч.
                  </span>
                  {isChannel && (
                    <span className="inline-flex items-center gap-1 rounded bg-tint px-1.5 py-0.5 text-[10px]">
                      {conversation.isPublic ? (
                        <>
                          <Globe className="h-2.5 w-2.5 text-sky-400" />
                          Публичный
                        </>
                      ) : (
                        <>
                          <Lock className="h-2.5 w-2.5 text-amber-400" />
                          Приватный
                        </>
                      )}
                    </span>
                  )}
                  {isChannel && conversation.commentsEnabled && (
                    <span className="inline-flex items-center gap-1 rounded bg-tint px-1.5 py-0.5 text-[10px]">
                      <MessageSquare className="h-2.5 w-2.5 text-emerald-400" />
                      Комментарии
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="px-5 py-4 space-y-4 text-xs">
            <div className="flex items-start gap-2.5" data-testid="conv-info-view-description">
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-fg-muted">Описание</div>
                <div className="mt-0.5 whitespace-pre-wrap text-sm text-fg-secondary break-words">
                  {conversation.description || "Описание не указано"}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2.5" data-testid="conv-info-view-tags">
              <Tag className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 text-[11px] text-fg-muted">Теги</div>
                {conversation.tags && conversation.tags.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {conversation.tags.map((tag) => (
                      <span
                        key={tag}
                        className={`rounded-md border px-2 py-0.5 text-xs font-medium ${getTagBadgeClass(tag)}`}
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="text-sm text-fg-muted">Теги не заданы</div>
                )}
              </div>
            </div>
            {savedNotice && (
              <div
                data-testid="conv-info-saved-notice"
                className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300"
              >
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span>{savedNotice}</span>
              </div>
            )}
            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3">
            {onLeaveConversation && conversation.myRole !== "owner" ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={leaving}
                icon={<LogOut className="h-3.5 w-3.5" />}
                className="border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                onClick={async () => {
                  setLeaving(true);
                  try {
                    await onLeaveConversation();
                    onClose();
                  } finally {
                    setLeaving(false);
                  }
                }}
              >
                {isChannel ? "Отписаться" : "Покинуть группу"}
              </Button>
            ) : (
              <div />
            )}
            {onOpenMembers && (
              <Button
                variant="secondary"
                size="sm"
                data-testid="conv-info-open-members-btn"
                icon={<Users className="h-3.5 w-3.5" />}
                onClick={() => {
                  onClose();
                  onOpenMembers();
                }}
              >
                Участники ({conversation.memberCount})
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
