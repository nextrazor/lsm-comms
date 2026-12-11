import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Briefcase,
  Camera,
  Check,
  FileText,
  Loader2,
  MapPin,
  Phone,
  Shield,
  Smile,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import {
  USER_STATUS_EMOJIS,
  USER_STATUS_PRESETS,
  type PublicUser,
  type UpdateProfileInput,
} from "@lsm/shared";
import { api } from "../api";
import { useModalA11y } from "../lib/useModalA11y";
import { UserAvatar } from "./UserAvatar";

export interface ProfileSettingsModalProps {
  open: boolean;
  token: string;
  user: PublicUser;
  onClose: () => void;
  onUpdated: (user: PublicUser) => void;
}

const ROLE_LABELS: Record<PublicUser["role"], string> = {
  admin: "Администратор",
  employee: "Сотрудник",
  guest: "Внешний пользователь",
  ai_agent: "ИИ-агент",
};

export function ProfileSettingsModal({
  open,
  token,
  user,
  onClose,
  onUpdated,
}: ProfileSettingsModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [displayName, setDisplayName] = useState(user.displayName);
  const [fullName, setFullName] = useState(user.fullName ?? "");
  const [jobTitle, setJobTitle] = useState(user.jobTitle ?? "");
  const [phone, setPhone] = useState(user.phone ?? "");
  const [address, setAddress] = useState(user.address ?? "");
  const [bio, setBio] = useState(user.bio ?? "");
  const [statusText, setStatusText] = useState(user.statusText ?? "");
  const [statusEmoji, setStatusEmoji] = useState(user.statusEmoji ?? "");
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);

  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [deletingAvatar, setDeletingAvatar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const prevOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;
    setDisplayName(user.displayName);
    setFullName(user.fullName ?? "");
    setJobTitle(user.jobTitle ?? "");
    setPhone(user.phone ?? "");
    setAddress(user.address ?? "");
    setBio(user.bio ?? "");
    setStatusText(user.statusText ?? "");
    setStatusEmoji(user.statusEmoji ?? "");
    setEmojiPickerOpen(false);
    setError(null);
    setSavedNotice(null);
  }, [open, user]);

  useModalA11y({ open, onClose, containerRef: modalRef });

  if (!open) return null;

  async function handleAvatarFileChange(e: ChangeEvent<HTMLInputElement>) {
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
      const res = await api.uploadMyAvatar(token, file);
      onUpdated(res.user);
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
      const res = await api.deleteMyAvatar(token);
      onUpdated(res.user);
      setSavedNotice("Аватар удалён");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить аватар");
    } finally {
      setDeletingAvatar(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedDisplayName = displayName.trim();
    if (trimmedDisplayName.length < 2) {
      setError("Отображаемое имя должно содержать минимум 2 символа");
      return;
    }

    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const payload: UpdateProfileInput = {
        displayName: trimmedDisplayName,
        fullName: fullName.trim() || null,
        jobTitle: jobTitle.trim() || null,
        phone: phone.trim() || null,
        address: address.trim() || null,
        bio: bio.trim() || null,
        statusText: statusText.trim() || null,
        statusEmoji: statusEmoji.trim() || null,
      };
      const res = await api.updateMyProfile(token, payload);
      onUpdated(res.user);
      setSavedNotice("Профиль сохранён");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить профиль");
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
        aria-label="Настройки профиля"
        data-testid="profile-settings-modal"
        className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--lsm-surface)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-white">Настройки профиля</h2>
            <p className="text-xs text-slate-400">
              Аватар и эмодзи видны в корпоративном чате; в созвонах отображается только аватар.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Avatar Section */}
          <div className="flex flex-col sm:flex-row items-center gap-4 rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
            <div className="relative">
              <UserAvatar
                displayName={displayName || user.displayName}
                avatarUrl={user.avatarUrl}
                size="2xl"
                testId="profile-settings-avatar"
              />
              {statusEmoji && (
                <span
                  data-testid="profile-settings-avatar-emoji"
                  className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-[var(--lsm-surface)] text-base shadow-md"
                >
                  {statusEmoji}
                </span>
              )}
            </div>
            <div className="flex-1 text-center sm:text-left">
              <div className="text-sm font-semibold text-white">
                {fullName.trim() || displayName || user.displayName}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs text-slate-400">
                <span>{user.email || "Без email"}</span>
                <span className="inline-flex items-center gap-1 rounded-md bg-white/[0.07] px-2 py-0.5 text-[11px] font-medium text-slate-200">
                  <Shield className="h-3 w-3 text-sky-400" />
                  {ROLE_LABELS[user.role]}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  data-testid="profile-avatar-input"
                  onChange={handleAvatarFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  data-testid="profile-avatar-upload-btn"
                  disabled={uploadingAvatar || deletingAvatar}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--lsm-accent)] px-3 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-60 transition"
                >
                  {uploadingAvatar ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5" />
                  )}
                  <span>{user.avatarUrl ? "Сменить фото" : "Загрузить фото"}</span>
                </button>
                {user.avatarUrl && (
                  <button
                    type="button"
                    data-testid="profile-avatar-delete-btn"
                    disabled={uploadingAvatar || deletingAvatar}
                    onClick={handleDeleteAvatar}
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

          {/* Status & Emoji Section */}
          <div className="space-y-2.5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-300">
                <Smile className="h-3.5 w-3.5 text-sky-400" />
                Статус и эмодзи
              </label>
              {(statusEmoji || statusText) && (
                <button
                  type="button"
                  data-testid="profile-clear-status-btn"
                  onClick={() => {
                    setStatusEmoji("");
                    setStatusText("");
                  }}
                  className="text-[11px] text-slate-400 hover:text-white transition"
                >
                  Очистить статус
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="profile-emoji-picker-toggle"
                onClick={() => setEmojiPickerOpen((v) => !v)}
                title="Выбрать эмодзи статуса"
                className="flex h-10 w-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/20 text-lg hover:border-sky-400/50 transition"
              >
                {statusEmoji || <Smile className="h-4 w-4 text-slate-400" />}
              </button>
              <input
                type="text"
                data-testid="profile-status-text-input"
                value={statusText}
                onChange={(e) => setStatusText(e.target.value)}
                maxLength={120}
                placeholder="Например: На встрече, Работаю удалённо..."
                className="h-10 flex-1 rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-white placeholder-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
            </div>

            {emojiPickerOpen && (
              <div
                data-testid="profile-emoji-grid"
                className="grid grid-cols-8 gap-1 rounded-xl border border-white/10 bg-black/30 p-2"
              >
                {USER_STATUS_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    data-testid={`profile-emoji-option-${emoji}`}
                    onClick={() => {
                      setStatusEmoji(emoji);
                      setEmojiPickerOpen(false);
                    }}
                    className={`flex h-8 w-8 items-center justify-center rounded-lg text-base hover:bg-white/10 transition ${
                      statusEmoji === emoji ? "bg-sky-500/25 ring-1 ring-sky-400" : ""
                    }`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 pt-1">
              {USER_STATUS_PRESETS.map((preset) => {
                const active = statusEmoji === preset.emoji && statusText === preset.text;
                return (
                  <button
                    key={preset.text}
                    type="button"
                    onClick={() => {
                      setStatusEmoji(preset.emoji);
                      setStatusText(preset.text);
                    }}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition ${
                      active
                        ? "border-sky-400/60 bg-sky-500/20 text-sky-100"
                        : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]"
                    }`}
                  >
                    <span>{preset.emoji}</span>
                    <span>{preset.text}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Personal & Corporate Info Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <UserIcon className="h-3.5 w-3.5 text-slate-400" />
                Отображаемое имя *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                data-testid="profile-display-name-input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Иван Иванов"
                className="h-10 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-white placeholder-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <UserIcon className="h-3.5 w-3.5 text-slate-400" />
                ФИО
              </label>
              <input
                type="text"
                maxLength={160}
                data-testid="profile-full-name-input"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Иванов Иван Иванович"
                className="h-10 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-white placeholder-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Briefcase className="h-3.5 w-3.5 text-slate-400" />
                Должность
              </label>
              <input
                type="text"
                maxLength={120}
                data-testid="profile-job-title-input"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="Ведущий инженер"
                className="h-10 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-white placeholder-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Phone className="h-3.5 w-3.5 text-slate-400" />
                Номер телефона
              </label>
              <input
                type="tel"
                maxLength={40}
                data-testid="profile-phone-input"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+7 (999) 123-45-67"
                className="h-10 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-white placeholder-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <MapPin className="h-3.5 w-3.5 text-slate-400" />
                Адрес / Офис
              </label>
              <input
                type="text"
                maxLength={240}
                data-testid="profile-address-input"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Москва, БЦ ..., офис 402"
                className="h-10 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-white placeholder-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <FileText className="h-3.5 w-3.5 text-slate-400" />
                Описание / О себе
              </label>
              <textarea
                rows={3}
                maxLength={500}
                data-testid="profile-bio-input"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Зона ответственности, проекты, удобное время связи..."
                className="w-full resize-none rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div
              data-testid="profile-settings-error"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
            >
              {error}
            </div>
          )}

          {savedNotice && (
            <div
              data-testid="profile-settings-saved"
              className="flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300"
            >
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.06] transition"
            >
              Закрыть
            </button>
            <button
              type="submit"
              data-testid="profile-save-btn"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--lsm-accent)] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-60 transition"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Сохранить изменения</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
