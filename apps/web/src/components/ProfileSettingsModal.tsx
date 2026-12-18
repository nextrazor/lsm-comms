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
  ChevronDown,
  FileText,
  IdCard,
  MapPin,
  Moon,
  Phone,
  Shield,
  Smile,
  Sun,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useTheme } from "../lib/theme";
import { UserAvatar } from "./UserAvatar";
import { Button, Field, Input, SectionCard, Textarea } from "./ui/Primitives";

export interface ProfileSettingsModalProps {
  token: string;
  user: PublicUser;
  onClose: () => void;
  onUpdated: (user: PublicUser) => void;
  onGuardStateChange?: (guard: { dirty: boolean; disabled: boolean }) => void;
  panelAnimClass?: string;
}
const ROLE_LABELS: Record<PublicUser["role"], string> = {
  admin: "Администратор",
  employee: "Сотрудник",
  guest: "Внешний пользователь",
  ai_agent: "ИИ-агент",
};

export function ProfileSettingsModal({
  token,
  user,
  onClose,
  onUpdated,
  onGuardStateChange,
  panelAnimClass = "",
}: ProfileSettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { theme, setTheme } = useTheme();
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
          <span>
            Отображаемое имя <span className="text-rose-400">*</span>
          </span>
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
          <IdCard className="h-3.5 w-3.5 text-fg-muted" />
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

  const isDirty =
    displayName !== user.displayName ||
    fullName !== (user.fullName ?? "") ||
    jobTitle !== (user.jobTitle ?? "") ||
    phone !== (user.phone ?? "") ||
    address !== (user.address ?? "") ||
    bio !== (user.bio ?? "") ||
    statusText !== (user.statusText ?? "") ||
    statusEmoji !== (user.statusEmoji ?? "");
  const isBusy = saving || uploadingAvatar || deletingAvatar;

  useEffect(() => {
    onGuardStateChange?.({ dirty: isDirty, disabled: isBusy });
  }, [isDirty, isBusy, onGuardStateChange]);

  useEffect(() => {
    return () => onGuardStateChange?.({ dirty: false, disabled: false });
  }, [onGuardStateChange]);

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
      <form
        id="profile-settings-form"
        onSubmit={handleSubmit}
        className={`lsm-scroll flex-1 min-h-0 overflow-y-auto px-3.5 sm:px-5 pt-2.5 pb-3 space-y-2 ${panelAnimClass}`}
      >
        <SectionCard className="flex flex-col sm:flex-row items-center gap-3 p-2.5">
          <button
            type="button"
            disabled={uploadingAvatar || deletingAvatar}
            onClick={() => fileInputRef.current?.click()}
            title={user.avatarUrl ? "Сменить фото профиля" : "Загрузить фото профиля"}
            className="group relative rounded-full focus:outline-none focus:ring-2 focus:ring-accent"
          >
            <UserAvatar
              displayName={displayName || user.displayName}
              avatarUrl={user.avatarUrl}
              size="2xl"
              testId="profile-settings-avatar"
            />
            {statusEmoji ? (
              <span
                data-testid="profile-settings-avatar-emoji"
                className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border border-line-strong bg-surface text-[15px] leading-none shadow-md ring-2 ring-surface"
              >
                <span className="block translate-y-[0.5px]">{statusEmoji}</span>
              </span>
            ) : (
              <span className="absolute -bottom-0.5 -right-0.5 flex h-7 w-7 items-center justify-center rounded-full border border-line-strong bg-surface-elevated text-fg-secondary shadow-md group-hover:bg-accent group-hover:text-white transition">
                <Camera className="h-3.5 w-3.5" />
              </span>
            )}
          </button>
          <div className="flex-1 text-center sm:text-left min-w-0">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
              <span className="text-sm font-semibold text-fg">
                {displayName.trim() || user.displayName}
              </span>
              <span className="inline-flex items-center gap-1 rounded-md border border-line bg-tint px-2 py-0.5 text-[11px] font-medium text-fg-secondary">
                <Shield className="h-3 w-3 text-accent" />
                {ROLE_LABELS[user.role]}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-0.5 text-xs text-fg-muted">
              {jobTitle.trim() && <span className="text-fg-secondary">{jobTitle.trim()}</span>}
              {jobTitle.trim() && <span aria-hidden="true">·</span>}
              <span>{user.email || "Без email"}</span>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-center sm:justify-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              data-testid="profile-avatar-input"
              onChange={handleAvatarFileChange}
              className="hidden"
            />
            <Button
              variant="secondary"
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
                className="border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20"
              >
                Удалить
              </Button>
            )}
          </div>
        </SectionCard>

        <SectionCard className="flex flex-wrap items-center justify-between gap-3 p-2.5 sm:px-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-tint text-accent">
              {theme === "dark" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-fg">Тема оформления</div>
              <div className="text-[11px] text-fg-muted">Светлая или тёмная тема интерфейса</div>
            </div>
          </div>
          <div className="lsm-segment-track inline-flex shrink-0 items-center gap-1 rounded-xl p-1">
            <button
              type="button"
              aria-pressed={theme === "dark"}
              data-testid="settings-theme-dark"
              onClick={() => setTheme("dark")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${theme === "dark" ? "lsm-segment-active" : "text-fg-muted hover:text-fg"}`}
            >
              <Moon className="h-3.5 w-3.5" />
              <span>Тёмная</span>
            </button>
            <button
              type="button"
              aria-pressed={theme === "light"}
              data-testid="settings-theme-light"
              onClick={() => setTheme("light")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${theme === "light" ? "lsm-segment-active" : "text-fg-muted hover:text-fg"}`}
            >
              <Sun className="h-3.5 w-3.5" />
              <span>Светлая</span>
            </button>
          </div>
        </SectionCard>

        <SectionCard className="space-y-2 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="profile-status-text-input"
              className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-fg-secondary"
            >
              <Smile className="h-3.5 w-3.5 text-accent" />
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
                className="rounded-md border border-line bg-tint px-2 py-0.5 text-[11px] font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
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
              className="flex h-10 w-14 shrink-0 items-center justify-center gap-1 rounded-xl border border-line-strong bg-surface text-base hover:border-accent/60 hover:bg-surface-hover transition"
            >
              <span>{statusEmoji || <Smile className="h-4 w-4 text-fg-muted" />}</span>
              <ChevronDown className="h-3 w-3 text-fg-muted" />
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
              className="grid grid-cols-6 sm:grid-cols-8 gap-1 rounded-xl border border-line-strong bg-surface-elevated p-2"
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
                  className={`flex h-8 w-8 items-center justify-center rounded-lg text-base hover:bg-surface-hover transition ${statusEmoji === emoji ? "bg-accent-soft ring-1 ring-accent" : ""}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {USER_STATUS_PRESETS.map((preset) => {
              const exact = statusEmoji === preset.emoji && statusText === preset.text;
              return (
                <button
                  key={preset.text}
                  type="button"
                  onClick={() => {
                    setStatusEmoji(preset.emoji);
                    setStatusText(preset.text);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs whitespace-nowrap transition ${exact ? "border-accent bg-accent-soft text-accent font-semibold" : "border-line-strong bg-surface-elevated text-fg-secondary hover:bg-surface-hover hover:text-fg"}`}
                >
                  <span className="shrink-0">{preset.emoji}</span>
                  <span>{preset.text}</span>
                </button>
              );
            })}
          </div>
        </SectionCard>

        <SectionCard className="space-y-1.5 p-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
            Контактные данные
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {TEXT_FIELDS.map((f) => (
              <Field
                key={f.testId}
                label={f.label}
                className={f.span2 ? "sm:col-span-2" : undefined}
              >
                <Input
                  type={f.type ?? "text"}
                  required={f.required}
                  minLength={f.minLength}
                  maxLength={f.maxLength}
                  data-testid={f.testId}
                  value={f.value}
                  onChange={(e) => f.onChange(e.target.value)}
                  placeholder={f.placeholder}
                  className="h-9"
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
                rows={2}
                maxLength={500}
                data-testid="profile-bio-input"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Зона ответственности, проекты, удобное время связи..."
                className="resize-none"
              />
            </Field>
          </div>
        </SectionCard>

        {error && (
          <div
            data-testid="profile-settings-error"
            className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
          >
            {error}
          </div>
        )}
        {savedNotice && (
          <div
            data-testid="profile-settings-saved"
            className="flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400"
          >
            <Check className="h-3.5 w-3.5 shrink-0" />
            <span>{savedNotice}</span>
          </div>
        )}
      </form>
      <div className="border-t border-line bg-surface-subtle/60 px-3.5 sm:px-5 py-3 sm:py-3.5 shrink-0">
        <div className="animate-lsm-settings-footer flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <span className="text-[11px] text-fg-muted">
            {isDirty ? "Есть несохранённые изменения" : "Все изменения сохранены"}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="secondary" size="md" onClick={onClose}>
              Закрыть
            </Button>
            <Button
              type="submit"
              form="profile-settings-form"
              variant="primary"
              size="md"
              data-testid="profile-save-btn"
              title={!isDirty ? "Внесите изменения в профиль, чтобы сохранить" : undefined}
              disabled={!isDirty || saving}
              loading={saving}
              className={!isDirty ? "lsm-btn-primary-disabled" : undefined}
            >
              Сохранить изменения
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
