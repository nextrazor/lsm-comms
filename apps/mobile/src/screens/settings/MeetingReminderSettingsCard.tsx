import Ionicons from "@expo/vector-icons/Ionicons";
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
import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { mobileApi } from "../../api";
import { RADII, useAppTheme } from "../../theme";
import { Badge, Btn, Card, createThemedStyles, SectionHeader, SwitchRow } from "../../ui";

type CustomUnit = "minutes" | "hours" | "days";

const UNIT_OPTIONS: Array<{ id: CustomUnit; label: string; mult: number }> = [
  { id: "minutes", label: "мин", mult: 1 },
  { id: "hours", label: "ч", mult: 60 },
  { id: "days", label: "дн", mult: 1440 },
];

export function MeetingReminderSettingsCard({
  serverUrl,
  token,
}: {
  serverUrl: string;
  token: string;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [prefs, setPrefs] = useState<MeetingNotificationPreferencesDTO>(
    DEFAULT_MEETING_NOTIFICATION_PREFERENCES,
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customVal, setCustomVal] = useState("10");
  const [customUnit, setCustomUnit] = useState<CustomUnit>("minutes");
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await mobileApi.getMeetingNotificationPreferences(serverUrl, token);
      setPrefs(res.preferences);
    } catch {
      /* keep defaults */
    } finally {
      setLoading(false);
    }
  }, [serverUrl, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const savePatch = async (patch: Partial<MeetingNotificationPreferencesDTO>) => {
    setSaving(true);
    setErrMsg(null);
    try {
      const res = await mobileApi.updateMeetingNotificationPreferences(serverUrl, token, patch);
      setPrefs(res.preferences);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Не удалось сохранить настройки встреч");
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
      setErrMsg("Укажите интервал от 1 минуты до 7 дней");
      return;
    }
    if (prefs.reminderMinutes.includes(rounded)) {
      setErrMsg("Такое напоминание уже добавлено");
      return;
    }
    const next = normalizeMeetingReminderMinutes([...prefs.reminderMinutes, rounded]);
    void savePatch({ reminderMinutes: next, remindersEnabled: true });
  };

  const handleRemoveMinutes = (minutes: number) => {
    const next = prefs.reminderMinutes.filter((m) => m !== minutes);
    void savePatch({ reminderMinutes: next });
  };

  const handleAddCustom = () => {
    const num = Number(customVal.trim().replace(",", "."));
    if (!Number.isFinite(num) || num <= 0) {
      setErrMsg("Введите положительное число");
      return;
    }
    const mult = UNIT_OPTIONS.find((u) => u.id === customUnit)?.mult ?? 1;
    handleAddMinutes(Math.round(num * mult));
  };

  return (
    <Card>
      <View style={s.hdrRow}>
        <SectionHeader title="Напоминания о встречах" />
        <Badge
          label={`${prefs.reminderMinutes.length}/${MAX_MEETING_REMINDERS}`}
          tone={prefs.remindersEnabled ? "accent" : "neutral"}
        />
      </View>

      <SwitchRow
        testID="mobile-meeting-reminders-switch"
        label="Напоминать о встречах (LSM и почта)"
        subtitle={`До ${MAX_MEETING_REMINDERS} напоминаний на встречу (по умолчанию за 15 мин)`}
        value={prefs.remindersEnabled}
        disabled={loading || saving}
        onValueChange={(v) => void savePatch({ remindersEnabled: v })}
      />

      {errMsg ? <Text style={s.errTxt}>{errMsg}</Text> : null}

      {prefs.remindersEnabled ? (
        <View style={s.bodyBox}>
          {prefs.reminderMinutes.length === 0 ? (
            <Text style={s.muted}>Напоминания не выбраны — выберите интервал ниже.</Text>
          ) : (
            <View style={s.chipsRow}>
              {prefs.reminderMinutes.map((min) => (
                <View key={min} style={s.activeChip}>
                  <Ionicons name="alarm-outline" size={13} color={colors.warningText} />
                  <Text style={s.activeChipTxt}>За {formatReminderOffsetRu(min)}</Text>
                  <Pressable hitSlop={6} disabled={saving} onPress={() => handleRemoveMinutes(min)}>
                    <Ionicons name="close" size={14} color={colors.warningText} />
                  </Pressable>
                </View>
              ))}
            </View>
          )}

          {canAddMore ? (
            <View style={s.addWrap}>
              <View style={s.chipsRow}>
                {MEETING_REMINDER_PRESET_MINUTES.filter(
                  (m) => !prefs.reminderMinutes.includes(m),
                ).map((preset) => (
                  <Pressable
                    key={preset}
                    disabled={saving}
                    onPress={() => handleAddMinutes(preset)}
                    style={({ pressed }) => [s.presetChip, pressed && { opacity: 0.7 }]}
                  >
                    <Ionicons name="add" size={13} color={colors.primary} />
                    <Text style={s.presetTxt}>{formatReminderOffsetRu(preset)}</Text>
                  </Pressable>
                ))}
              </View>

              <View style={s.customRow}>
                <TextInput
                  value={customVal}
                  onChangeText={(t) => {
                    setCustomVal(t);
                    setErrMsg(null);
                  }}
                  keyboardType="numeric"
                  placeholder="10"
                  placeholderTextColor={colors.textDim}
                  style={s.input}
                />
                <View style={s.unitGroup}>
                  {UNIT_OPTIONS.map((u) => (
                    <Pressable
                      key={u.id}
                      onPress={() => setCustomUnit(u.id)}
                      style={[s.unitBtn, customUnit === u.id && s.unitBtnActive]}
                    >
                      <Text style={[s.unitTxt, customUnit === u.id && s.unitTxtActive]}>
                        {u.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Btn
                  label="Добавить"
                  size="sm"
                  variant="secondary"
                  disabled={saving}
                  onPress={handleAddCustom}
                />
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      <SwitchRow
        testID="mobile-meeting-notify-new-switch"
        label="Уведомлять о новых встречах"
        subtitle="Внутренние приглашения и новые встречи из почты Exchange"
        value={prefs.notifyNewMeetings}
        disabled={loading || saving}
        onValueChange={(v) => void savePatch({ notifyNewMeetings: v })}
      />
    </Card>
  );
}

const useStyles = createThemedStyles((colors) => ({
  hdrRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  bodyBox: {
    gap: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
  },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  activeChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    backgroundColor: colors.warningSurface,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  activeChipTxt: { color: colors.warningText, fontSize: 12, fontWeight: "700" },
  addWrap: { gap: 8 },
  presetChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  presetTxt: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  customRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  input: {
    width: 60,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    color: colors.text,
    fontSize: 13,
    paddingHorizontal: 8,
    paddingVertical: 6,
    textAlign: "center",
  },
  unitGroup: { flexDirection: "row", gap: 4 },
  unitBtn: {
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  unitBtnActive: {
    borderColor: colors.primary,
    backgroundColor: colors.accentSoft,
  },
  unitTxt: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  unitTxtActive: { color: colors.primaryText },
  muted: { color: colors.textMuted, fontSize: 12 },
  errTxt: { color: colors.dangerText, fontSize: 12, fontWeight: "600" },
}));
