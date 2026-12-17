import {
  DEFAULT_MEETING_NOTIFICATION_PREFERENCES,
  formatReminderOffsetRu,
  MAX_MEETING_REMINDER_MINUTES,
  MAX_MEETING_REMINDERS,
  MEETING_REMINDER_PRESET_MINUTES,
  type MeetingNotificationPreferencesDTO,
  MIN_MEETING_REMINDER_MINUTES,
  normalizeMeetingReminderMinutes,
} from "@lsm/shared/client";
import { BellRing, CalendarClock, Plus, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Button, SectionCard } from "./ui/Primitives";

type CustomUnit = "minutes" | "hours" | "days";

export function MeetingReminderSettingsSection({
  token,
  onError,
}: {
  token: string;
  onError?: (msg: string | null) => void;
}) {
  const [prefs, setPrefs] = useState<MeetingNotificationPreferencesDTO>(
    DEFAULT_MEETING_NOTIFICATION_PREFERENCES,
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customValue, setCustomValue] = useState("10");
  const [customUnit, setCustomUnit] = useState<CustomUnit>("minutes");
  const [localError, setLocalError] = useState<string | null>(null);

  const loadPrefs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getMeetingNotificationPreferences(token);
      setPrefs(res.preferences);
    } catch {
      /* keep defaults on transient error */
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadPrefs();
  }, [loadPrefs]);

  const savePatch = async (patch: Partial<MeetingNotificationPreferencesDTO>) => {
    setSaving(true);
    setLocalError(null);
    onError?.(null);
    try {
      const res = await api.updateMeetingNotificationPreferences(token, patch);
      setPrefs(res.preferences);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось сохранить настройки встреч";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSaving(false);
    }
  };

  const canAddMore = prefs.reminderMinutes.length < MAX_MEETING_REMINDERS;

  const handleAddMinutes = (minutes: number) => {
    if (!canAddMore) return;
    const rounded = Math.round(minutes);
    if (
      !Number.isFinite(rounded) ||
      rounded < MIN_MEETING_REMINDER_MINUTES ||
      rounded > MAX_MEETING_REMINDER_MINUTES
    ) {
      setLocalError("Укажите интервал от 1 минуты до 7 дней");
      return;
    }
    if (prefs.reminderMinutes.includes(rounded)) {
      setLocalError("Такое напоминание уже добавлено");
      return;
    }
    const next = normalizeMeetingReminderMinutes([...prefs.reminderMinutes, rounded]);
    void savePatch({ reminderMinutes: next, remindersEnabled: true });
  };

  const handleRemoveMinutes = (minutes: number) => {
    const next = prefs.reminderMinutes.filter((m) => m !== minutes);
    void savePatch({ reminderMinutes: next });
  };

  const handleCustomAdd = () => {
    const num = Number(customValue.trim().replace(",", "."));
    if (!Number.isFinite(num) || num <= 0) {
      setLocalError("Введите положительное число");
      return;
    }
    const mult = customUnit === "days" ? 1440 : customUnit === "hours" ? 60 : 1;
    handleAddMinutes(Math.round(num * mult));
  };

  return (
    <SectionCard
      className="space-y-3 bg-surface-elevated p-3.5 sm:p-4"
      data-testid="meeting-reminder-settings-section"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <CalendarClock className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-fg">
                Напоминания о встречах (LSM и почта)
              </span>
              <span className="rounded-full bg-tint px-2 py-0.5 text-[10px] font-medium text-fg-secondary tabular-nums">
                {prefs.reminderMinutes.length}/{MAX_MEETING_REMINDERS}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-fg-muted">
              Напоминания для внутренних встреч и событий календаря из почты Exchange (до{" "}
              {MAX_MEETING_REMINDERS} на встречу)
            </div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={prefs.remindersEnabled}
          aria-label="Напоминать о предстоящих встречах"
          data-testid="meeting-reminders-enabled-switch"
          disabled={loading || saving}
          onClick={() => void savePatch({ remindersEnabled: !prefs.remindersEnabled })}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-50 ${prefs.remindersEnabled ? "bg-accent justify-end" : "bg-tint-strong border border-line-strong justify-start"}`}
        >
          <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
        </button>
      </div>

      {localError && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {localError}
        </div>
      )}

      {prefs.remindersEnabled && (
        <div className="space-y-2.5 border-t border-line pt-3">
          <div className="text-[11px] font-medium text-fg-secondary">Активные напоминания:</div>
          {prefs.reminderMinutes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-line-strong px-3 py-2 text-[11px] text-fg-muted">
              Напоминания не выбраны — выберите готовый интервал ниже или добавьте свой.
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {prefs.reminderMinutes.map((min) => (
                <span
                  key={min}
                  data-testid={`meeting-reminder-chip-${min}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/12 px-2.5 py-1 text-xs font-medium text-amber-200"
                >
                  <BellRing className="h-3 w-3 text-amber-400" />
                  <span>За {formatReminderOffsetRu(min)}</span>
                  <button
                    type="button"
                    aria-label={`Удалить напоминание за ${formatReminderOffsetRu(min)}`}
                    disabled={saving}
                    onClick={() => handleRemoveMinutes(min)}
                    className="rounded p-0.5 text-amber-300/80 hover:bg-amber-500/20 hover:text-white disabled:opacity-50"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {canAddMore && (
            <div className="space-y-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {MEETING_REMINDER_PRESET_MINUTES.filter(
                  (m) => !prefs.reminderMinutes.includes(m),
                ).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    data-testid={`meeting-reminder-preset-${preset}`}
                    disabled={saving}
                    onClick={() => handleAddMinutes(preset)}
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-fg-secondary hover:border-accent/50 hover:text-fg disabled:opacity-50 transition"
                  >
                    <Plus className="h-3 w-3 text-accent" />
                    <span>{formatReminderOffsetRu(preset)}</span>
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={10080}
                  value={customValue}
                  onChange={(e) => {
                    setCustomValue(e.target.value);
                    setLocalError(null);
                  }}
                  aria-label="Свой интервал напоминания"
                  data-testid="meeting-reminder-custom-input"
                  className="w-20 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-fg focus:border-accent focus:outline-none"
                />
                <select
                  value={customUnit}
                  onChange={(e) => setCustomUnit(e.target.value as CustomUnit)}
                  aria-label="Единица времени напоминания"
                  className="rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-fg focus:border-accent focus:outline-none"
                >
                  <option value="minutes">минут</option>
                  <option value="hours">часов</option>
                  <option value="days">дней</option>
                </select>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="meeting-reminder-add-custom-btn"
                  disabled={saving}
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={handleCustomAdd}
                >
                  Добавить
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-line pt-3 text-xs">
        <span className="flex items-center gap-2 text-fg-secondary">
          <Sparkles className="h-3.5 w-3.5 text-sky-400 shrink-0" />
          <span>Уведомлять о новых назначенных встречах (внутренних и из почты)</span>
        </span>
        <input
          type="checkbox"
          data-testid="meeting-notify-new-checkbox"
          checked={prefs.notifyNewMeetings}
          disabled={loading || saving}
          onChange={() => void savePatch({ notifyNewMeetings: !prefs.notifyNewMeetings })}
          className="h-4 w-4 accent-[#3390ec]"
        />
      </label>
    </SectionCard>
  );
}
