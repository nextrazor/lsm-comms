import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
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
import type { ConversationSummaryDTO, UpdateConversationInput } from "@lsm/shared";
import { api } from "../api";
import { getAvatarGradient, getTagBadgeClass } from "../lib/uiHelpers";
import { useModalA11y } from "../lib/useModalA11y";

const PRESET_CONVERSATION_TAGS = [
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

function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, "").trim().slice(0, 32);
}

function appendUniqueTag(list: string[], raw: string): string[] {
  const clean = normalizeTag(raw);
  if (!clean || list.length >= 20) return list;
  const lower = clean.toLowerCase();
  if (list.some((t) => t.toLowerCase() === lower)) return list;
  return [...list, clean];
}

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
  const modalRef = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    setAvatarFailed(false);
  }, [conversation?.avatarUrl]);

  useModalA11y({ open: Boolean(open && conversation), onClose, containerRef: modalRef });

  if (!open || !conversation) return null;

  const isChannel = conversation.type === "channel";
  const convId = conversation.id;
  const hasAvatarImg = Boolean(conversation.avatarUrl && !avatarFailed);

  async function handleAvatarChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError("Максимальный размер аватара — 5 МБ");
      return;
    }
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

  function handleAddTagInput() {
    if (!tagInput.trim()) return;
    setTags((prev) => appendUniqueTag(prev, tagInput));
    setTagInput("");
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Укажите название");
      return;
    }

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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving && !uploadingAvatar && !deletingAvatar) {
          onClose();
        }
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label={isChannel ? "Информация о канале" : "Информация о группе"}
        data-testid="conversation-info-modal"
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--lsm-surface)] shadow-2xl"
      >
        {/* Top bar (Telegram-style: Title + Edit pencil + Close) */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <h2 className="text-base font-semibold text-white">
            {editing
              ? isChannel
                ? "Настройки канала"
                : "Настройки группы"
              : isChannel
                ? "Информация о канале"
                : "Информация о группе"}
          </h2>
          <div className="flex items-center gap-1">
            {canManage && !editing && (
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
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-sky-300 hover:bg-white/[0.06] transition"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Изменить</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white transition"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Hidden file input for avatar */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          data-testid="conv-info-avatar-input"
          onChange={handleAvatarChange}
          className="hidden"
        />

        {editing ? (
          <form onSubmit={handleSave} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {/* Avatar editor */}
            <div className="flex items-center gap-4 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
              <div className="relative shrink-0">
                {hasAvatarImg ? (
                  <img
                    src={conversation.avatarUrl!}
                    alt={conversation.title}
                    onError={() => setAvatarFailed(true)}
                    data-testid="conv-info-avatar-img"
                    className="h-16 w-16 rounded-full object-cover ring-1 ring-white/15"
                  />
                ) : (
                  <div
                    className={`flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br text-white shadow-md ${getAvatarGradient(title || conversation.title)}`}
                  >
                    {isChannel ? (
                      isBroadcast ? (
                        <Megaphone className="h-7 w-7" />
                      ) : (
                        <Hash className="h-7 w-7" />
                      )
                    ) : (
                      <Users className="h-7 w-7" />
                    )}
                  </div>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-xs font-medium text-slate-200">
                  {isChannel ? "Аватарка канала" : "Аватарка группы"}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-testid="conv-info-avatar-upload-btn"
                    disabled={uploadingAvatar || deletingAvatar}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--lsm-accent)] px-3 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-60 transition"
                  >
                    {uploadingAvatar ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Camera className="h-3.5 w-3.5" />
                    )}
                    <span>{conversation.avatarUrl ? "Сменить фото" : "Загрузить фото"}</span>
                  </button>
                  {conversation.avatarUrl && (
                    <button
                      type="button"
                      data-testid="conv-info-avatar-delete-btn"
                      disabled={uploadingAvatar || deletingAvatar}
                      onClick={() => void handleDeleteAvatar()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-60 transition"
                    >
                      {deletingAvatar ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      <span>Удалить</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Title */}
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300">Название *</label>
              <input
                type="text"
                required
                maxLength={100}
                data-testid="conv-info-title-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={isChannel ? "Название канала" : "Название группы"}
                className="h-10 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-white placeholder-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
            </div>

            {/* Description */}
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300">Описание</label>
              <textarea
                rows={3}
                maxLength={300}
                data-testid="conv-info-description-input"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="О чём этот чат или канал, правила, полезные ссылки..."
                className="w-full resize-none rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
            </div>

            {/* Tags */}
            <div className="space-y-2">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Tag className="h-3.5 w-3.5 text-slate-400" />
                Теги
              </label>

              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5" data-testid="conv-info-tags-list">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${getTagBadgeClass(tag)}`}
                    >
                      <span>#{tag}</span>
                      <button
                        type="button"
                        onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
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
                <input
                  type="text"
                  maxLength={32}
                  data-testid="conv-info-tag-input"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddTagInput();
                    }
                  }}
                  placeholder="Добавить тег (например: DevOps)..."
                  className="h-9 flex-1 rounded-xl border border-white/10 bg-black/20 px-3 text-xs text-white placeholder-slate-500 focus:border-sky-400/60 focus:outline-none"
                />
                <button
                  type="button"
                  data-testid="conv-info-add-tag-btn"
                  onClick={handleAddTagInput}
                  className="inline-flex h-9 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.05] px-3 text-xs font-medium text-slate-200 hover:bg-white/[0.1] transition"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Добавить</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {PRESET_CONVERSATION_TAGS.filter(
                  (preset) => !tags.some((t) => t.toLowerCase() === preset.toLowerCase()),
                ).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTags((prev) => appendUniqueTag(prev, preset))}
                    className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-0.5 text-[11px] text-slate-300 hover:bg-white/[0.08] transition"
                  >
                    +#{preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Channel-specific settings */}
            {isChannel && (
              <div className="space-y-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="text-slate-200">Публичный канал (виден в каталоге)</span>
                  <input
                    type="checkbox"
                    checked={isPublic}
                    onChange={(e) => setIsPublic(e.target.checked)}
                    className="h-4 w-4 accent-sky-500"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="text-slate-200">Только администраторы могут публиковать</span>
                  <input
                    type="checkbox"
                    checked={isBroadcast}
                    onChange={(e) => setIsBroadcast(e.target.checked)}
                    className="h-4 w-4 accent-sky-500"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="text-slate-200">Разрешить комментарии к постам</span>
                  <input
                    type="checkbox"
                    data-testid="edit-channel-comments-checkbox"
                    checked={commentsEnabled}
                    onChange={(e) => setCommentsEnabled(e.target.checked)}
                    className="h-4 w-4 accent-sky-500"
                  />
                </label>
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

            <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-3">
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
                className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.06] transition"
              >
                Отмена
              </button>
              <button
                type="submit"
                data-testid="conv-info-save-btn"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--lsm-accent)] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-60 transition"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Сохранить</span>
              </button>
            </div>
          </form>
        ) : (
          /* Telegram-style View Mode */
          <div className="flex-1 overflow-y-auto">
            <div className="border-b border-white/[0.08] bg-gradient-to-br from-sky-500/15 via-indigo-500/10 to-transparent px-5 py-5">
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
                    <div
                      className={`flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br text-white shadow-lg ${getAvatarGradient(conversation.title)}`}
                    >
                      {isChannel ? (
                        conversation.isBroadcast ? (
                          <Megaphone className="h-8 w-8" />
                        ) : (
                          <Hash className="h-8 w-8" />
                        )
                      ) : (
                        <Users className="h-8 w-8" />
                      )}
                    </div>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Загрузить аватарку"
                      className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-[var(--lsm-accent)] text-white shadow-md hover:brightness-110 transition"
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
                    className="truncate text-lg font-semibold text-white"
                  >
                    {conversation.title}
                  </h3>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
                    <span>
                      {isChannel ? "Канал" : "Группа"} · {conversation.memberCount} уч.
                    </span>
                    {isChannel && (
                      <span className="inline-flex items-center gap-1 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px]">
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
                      <span className="inline-flex items-center gap-1 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px]">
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
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] text-slate-400">Описание</div>
                  <div className="mt-0.5 whitespace-pre-wrap text-sm text-slate-200 break-words">
                    {conversation.description || "Описание не указано"}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5" data-testid="conv-info-view-tags">
                <Tag className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 text-[11px] text-slate-400">Теги</div>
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
                    <div className="text-sm text-slate-400">Теги не заданы</div>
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

            {/* Telegram-style Footer actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] px-5 py-3">
              {onLeaveConversation && conversation.myRole !== "owner" ? (
                <button
                  type="button"
                  disabled={leaving}
                  onClick={async () => {
                    setLeaving(true);
                    try {
                      await onLeaveConversation();
                      onClose();
                    } finally {
                      setLeaving(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{isChannel ? "Отписаться" : "Покинуть группу"}</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                {onOpenMembers && (
                  <button
                    type="button"
                    data-testid="conv-info-open-members-btn"
                    onClick={() => {
                      onClose();
                      onOpenMembers();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.06] transition"
                  >
                    <Users className="h-3.5 w-3.5" />
                    <span>Участники ({conversation.memberCount})</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
