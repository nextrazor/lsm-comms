import {
  type PublicUser,
  type UpdateProfileInput,
  USER_STATUS_EMOJIS,
  USER_STATUS_PRESETS,
} from "@lsm/shared/client";
import {
  Briefcase,
  Camera,
  Check,
  FileText,
  MapPin,
  Phone,
  Shield,
  Smile,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { UserAvatar } from "./UserAvatar";
import { Button, Field, Input, Modal, SectionCard, Textarea } from "./ui/Primitives";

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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const prevOpenRef = useRef(false);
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
  if (!open) return null;

  async function runAvatarAction(
    setBusy: (b: boolean) => void,
    fn: () => Promise<{ user: PublicUser }>,
    okMsg: string,
    failMsg: string,
  ) {
    setBusy(true);
    setError(null);
    setSavedNotice(null);
    try {
      onUpdated((await fn()).user);
      setSavedNotice(okMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : failMsg);
    } finally {
      setBusy(false);
    }
  }

  async function handleAvatarFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setError("Максимальный размер аватара — 5 МБ");
    await runAvatarAction(
      setUploadingAvatar,
      () => api.uploadMyAvatar(token, file),
      "Аватар обновлён",
      "Не удалось загрузить аватар",
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed.length < 2) return setError("Отображаемое имя должно содержать минимум 2 символа");
    const payload: UpdateProfileInput = {
      displayName: trimmed,
      fullName: fullName.trim() || null,
      jobTitle: jobTitle.trim() || null,
      phone: phone.trim() || null,
      address: address.trim() || null,
      bio: bio.trim() || null,
      statusText: statusText.trim() || null,
      statusEmoji: statusEmoji.trim() || null,
    };
    await runAvatarAction(
      setSaving,
      () => api.updateMyProfile(token, payload),
      "Профиль сохранён",
      "Не удалось сохранить профиль",
    );
  }

  const TEXT_FIELDS = [
    {
      label: (
        <span className="inline-flex items-center gap-1.5">
          <UserIcon className="h-3.5 w-3.5 text-fg-muted" />
          Отображаемое имя *
        </span>
      ),
      testId: "profile-display-name-input",
      value: displayName,
      onChange: setDisplayName,
      placeholder: "Иван Иванов",
      required: true,
      minLength: 2,
      maxLength: 80,
    },
    {
      label: (
        <span className="inline-flex items-center gap-1.5">
          <UserIcon className="h-3.5 w-3.5 text-fg-muted" />
          ФИО
        </span>
      ),
      testId: "profile-full-name-input",
      value: fullName,
      onChange: setFullName,
      placeholder: "Иванов Иван Иванович",
      maxLength: 160,
    },
    {
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Briefcase className="h-3.5 w-3.5 text-fg-muted" />
          Должность
        </span>
      ),
      testId: "profile-job-title-input",
      value: jobTitle,
      onChange: setJobTitle,
      placeholder: "Ведущий инженер",
      maxLength: 120,
    },
    {
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Phone className="h-3.5 w-3.5 text-fg-muted" />
          Номер телефона
        </span>
      ),
      testId: "profile-phone-input",
      value: phone,
      onChange: setPhone,
      placeholder: "+7 (999) 123-45-67",
      type: "tel",
      maxLength: 40,
    },
    {
      label: (
        <span className="inline-flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 text-fg-muted" />
          Адрес / Офис
        </span>
      ),
      testId: "profile-address-input",
      value: address,
      onChange: setAddress,
      placeholder: "Москва, БЦ ..., офис 402",
      maxLength: 240,
      span2: true,
    },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      disabled={saving || uploadingAvatar || deletingAvatar}
      size="xl"
      testId="profile-settings-modal"
      ariaLabel="Настройки профиля"
      title="Настройки профиля"
      subtitle="Аватар и эмодзи видны в корпоративном чате; в созвонах отображается только аватар."
      bodyClassName="lsm-scroll flex-1 min-h-0 overflow-y-auto px-5 py-4"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <SectionCard className="flex flex-col sm:flex-row items-center gap-4 p-4">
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
                className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-surface text-base shadow-md"
              >
                {statusEmoji}
              </span>
            )}
          </div>
          <div className="flex-1 text-center sm:text-left">
            <div className="text-sm font-semibold text-fg">
              {fullName.trim() || displayName || user.displayName}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs text-fg-muted">
              <span>{user.email || "Без email"}</span>
              <span className="inline-flex items-center gap-1 rounded-md bg-tint px-2 py-0.5 text-[11px] font-medium text-fg-secondary">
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
              <Button
                variant="primary"
                size="xs"
                data-testid="profile-avatar-upload-btn"
                disabled={uploadingAvatar || deletingAvatar}
                loading={uploadingAvatar}
                icon={!uploadingAvatar ? <Camera className="h-3.5 w-3.5" /> : undefined}
                onClick={() => fileInputRef.current?.click()}
              >
                {user.avatarUrl ? "Сменить фото" : "Загрузить фото"}
              </Button>
              {user.avatarUrl && (
                <Button
                  variant="ghost"
                  size="xs"
                  data-testid="profile-avatar-delete-btn"
                  disabled={uploadingAvatar || deletingAvatar}
                  loading={deletingAvatar}
                  icon={!deletingAvatar ? <Trash2 className="h-3.5 w-3.5" /> : undefined}
                  onClick={() =>
                    void runAvatarAction(
                      setDeletingAvatar,
                      () => api.deleteMyAvatar(token),
                      "Аватар удалён",
                      "Не удалось удалить аватар",
                    )
                  }
                  className="border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                >
                  Удалить
                </Button>
              )}
            </div>
          </div>
        </SectionCard>

        <SectionCard className="space-y-2.5 p-4">
          <div className="flex items-center justify-between">
            <label
              htmlFor="profile-status-text-input"
              className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-secondary"
            >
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
                className="text-[11px] text-fg-muted hover:text-fg transition"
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
              className="flex h-10 w-12 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-canvas text-lg hover:border-accent/50 transition"
            >
              {statusEmoji || <Smile className="h-4 w-4 text-fg-muted" />}
            </button>
            <Input
              id="profile-status-text-input"
              data-testid="profile-status-text-input"
              value={statusText}
              onChange={(e) => setStatusText(e.target.value)}
              maxLength={120}
              placeholder="Например: На встрече, Работаю удалённо..."
              className="h-10 flex-1"
            />
          </div>
          {emojiPickerOpen && (
            <div
              data-testid="profile-emoji-grid"
              className="grid grid-cols-8 gap-1 rounded-xl border border-line-strong bg-black/30 p-2"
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
                  className={`flex h-8 w-8 items-center justify-center rounded-lg text-base hover:bg-white/10 transition ${statusEmoji === emoji ? "bg-sky-500/25 ring-1 ring-sky-400" : ""}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {USER_STATUS_PRESETS.map((preset) => (
              <button
                key={preset.text}
                type="button"
                onClick={() => {
                  setStatusEmoji(preset.emoji);
                  setStatusText(preset.text);
                }}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition ${statusEmoji === preset.emoji && statusText === preset.text ? "border-sky-400/60 bg-sky-500/20 text-sky-100" : "border-line bg-tint text-fg-secondary hover:bg-surface-hover"}`}
              >
                <span>{preset.emoji}</span>
                <span>{preset.text}</span>
              </button>
            ))}
          </div>
        </SectionCard>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {TEXT_FIELDS.map((f) => (
            <Field key={f.testId} label={f.label} className={f.span2 ? "sm:col-span-2" : undefined}>
              <Input
                type={f.type ?? "text"}
                required={f.required}
                minLength={f.minLength}
                maxLength={f.maxLength}
                data-testid={f.testId}
                value={f.value}
                onChange={(e) => f.onChange(e.target.value)}
                placeholder={f.placeholder}
                className="h-10"
              />
            </Field>
          ))}
          <Field
            label={
              <span className="inline-flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-fg-muted" />
                Описание / О себе
              </span>
            }
            className="sm:col-span-2"
          >
            <Textarea
              rows={3}
              maxLength={500}
              data-testid="profile-bio-input"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Зона ответственности, проекты, удобное время связи..."
              className="resize-none"
            />
          </Field>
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

        <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
          <Button variant="secondary" onClick={onClose}>
            Закрыть
          </Button>
          <Button type="submit" variant="primary" data-testid="profile-save-btn" loading={saving}>
            Сохранить изменения
          </Button>
        </div>
      </form>
    </Modal>
  );
}
