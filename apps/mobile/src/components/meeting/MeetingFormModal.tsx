import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type CalendarAvailabilityResponseDTO,
  DURATION_PRESETS,
  formatZonedDateStr,
  formatZonedHM,
  formatZonedTimeStr,
  getDayWindowInTimezone,
  type MeetingSummary,
  type PublicUser,
} from "@lsm/shared/client";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { buildRecurrenceRule, resolveTimezoneOptions } from "../../screens/meetingScheduleUi";
import { RADII, SPACING, useAppTheme } from "../../theme";
import {
  ActionSheet,
  Badge,
  Btn,
  ChipGroup,
  createThemedStyles,
  DateTimeField,
  ErrorBanner,
  FormField,
  ModalSheet,
  SegmentedTabs,
} from "../../ui";
import {
  buildInitialMeetingFormValues,
  type MeetingFormValues,
  MeetingSecurityAccessCard,
  RecurrenceEditorCard,
} from "./MeetingFormSections";
import { MeetingParticipantsPicker } from "./MeetingParticipantsPicker";

export interface MeetingFormDraftInput {
  title?: string;
  description?: string;
  dateStr?: string;
  timeStr?: string;
  durationMinutes?: number;
  timezone?: string;
  participantIds?: string[];
  moderatorUserIds?: string[];
  externalAttendeeEmails?: string[];
  recurrence?: ReturnType<typeof buildRecurrenceRule>;
  allowExternalGuests?: boolean;
  syncToExchange?: boolean;
}

export interface MeetingAvailabilitySlotRenderProps {
  proposedStartAt: string | null;
  durationMinutes: number;
  timezone: string;
  participantIds: string[];
  externalEmails: string[];
  excludeMeetingId?: string | null;
  onApplySlot: (startAtIso: string) => void;
}

interface MeetingFormModalProps {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  token: string;
  users: PublicUser[];
  currentUserId?: string;
  meeting?: MeetingSummary | null;
  initialDraft?: MeetingFormDraftInput | null;
  exchangeConnected?: boolean;
  availableTags?: string[];
  onSaved: (meeting: MeetingSummary) => void;
  onSwitchToAi?: () => void;
  renderAvailabilityStrip?: (props: MeetingAvailabilitySlotRenderProps) => ReactNode;
  renderSchedulingAssistant?: (props: MeetingAvailabilitySlotRenderProps) => ReactNode;
}

export function MeetingFormModal({
  visible,
  onClose,
  serverUrl,
  token,
  users,
  currentUserId,
  meeting,
  initialDraft,
  exchangeConnected = false,
  availableTags,
  onSaved,
  onSwitchToAi,
  renderAvailabilityStrip,
  renderSchedulingAssistant,
}: MeetingFormModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const isEdit = Boolean(meeting);

  const [tab, setTab] = useState<"details" | "assistant">("details");
  const [values, setValues] = useState<MeetingFormValues>(() =>
    buildInitialMeetingFormValues({ meeting, initialDraft, currentUserId, exchangeConnected }),
  );
  const [initialSig, setInitialSig] = useState(() => JSON.stringify(values));
  const [tzSheetOpen, setTzSheetOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [availability, setAvailability] = useState<CalendarAvailabilityResponseDTO | null>(null);
  const [availLoading, setAvailLoading] = useState(false);

  const patchValues = useCallback((patch: Partial<MeetingFormValues>) => {
    setValues((prev) => ({ ...prev, ...patch }));
  }, []);

  useEffect(() => {
    if (!visible) return;
    setTab("details");
    setError(null);
    const next = buildInitialMeetingFormValues({
      meeting,
      initialDraft,
      currentUserId,
      exchangeConnected,
    });
    setValues(next);
    setInitialSig(JSON.stringify(next));
  }, [currentUserId, exchangeConnected, initialDraft, meeting, visible]);

  const durationMinutes = useMemo(() => {
    const parsed = Number(values.durationStr.trim());
    return Number.isFinite(parsed) ? Math.max(5, Math.min(1440, Math.round(parsed))) : 60;
  }, [values.durationStr]);

  const proposedStartIso = useMemo(() => values.dateValue.toISOString(), [values.dateValue]);

  const loadAvailability = useCallback(async () => {
    setAvailLoading(true);
    try {
      const win = getDayWindowInTimezone(
        formatZonedDateStr(values.dateValue, values.timezone),
        values.timezone,
      );
      if (!win) {
        setAvailability(null);
        return;
      }
      const res = await mobileApi.getCalendarAvailability(serverUrl, token, {
        from: win.from.toISOString(),
        to: win.to.toISOString(),
        userIds: values.participantIds,
        emails: values.externalEmails,
        includeOrganizer: true,
        durationMinutes,
        slotStepMinutes: 30,
        timezone: values.timezone,
        proposedStartAt: proposedStartIso,
        excludeMeetingId: meeting?.id ?? null,
        forceRefresh: false,
      });
      setAvailability(res);
    } catch {
      setAvailability(null);
    } finally {
      setAvailLoading(false);
    }
  }, [
    durationMinutes,
    meeting?.id,
    proposedStartIso,
    serverUrl,
    token,
    values.dateValue,
    values.externalEmails,
    values.participantIds,
    values.timezone,
  ]);

  useEffect(() => {
    if (!visible) return;
    if (
      values.participantIds.length === 0 &&
      values.externalEmails.length === 0 &&
      tab !== "assistant"
    ) {
      setAvailability(null);
      return;
    }
    const timer = setTimeout(() => void loadAvailability(), 350);
    return () => clearTimeout(timer);
  }, [loadAvailability, tab, values.externalEmails.length, values.participantIds.length, visible]);

  const handleApplySlot = useCallback(
    (iso: string) => {
      const dt = new Date(iso);
      if (Number.isFinite(dt.getTime())) {
        patchValues({ dateValue: dt });
        setTab("details");
      }
    },
    [patchValues],
  );

  const handleSave = async () => {
    const cleanTitle = values.title.trim();
    if (!cleanTitle) return setError("Введите название встречи");
    const rawDuration = Number(values.durationStr.trim());
    if (!Number.isFinite(rawDuration) || rawDuration < 5 || rawDuration > 1440) {
      return setError("Длительность должна быть от 5 до 1440 минут");
    }
    setSaving(true);
    setError(null);
    try {
      const partSet = new Set(values.participantIds);
      const optEmailSet = new Set(values.optionalExternalEmails.map((e) => e.toLowerCase()));
      const payload = {
        title: cleanTitle,
        description: values.description.trim() || null,
        scheduledAt: values.dateValue.toISOString(),
        durationMinutes: Math.round(rawDuration),
        timezone: values.timezone,
        recurrence: buildRecurrenceRule(values.recurrenceState),
        participantIds: values.participantIds,
        optionalParticipantIds: values.optionalParticipantIds.filter((id) => partSet.has(id)),
        moderatorUserIds: values.moderatorIds,
        externalAttendeeEmails: values.externalEmails.filter(
          (e) => !optEmailSet.has(e.toLowerCase()),
        ),
        optionalExternalAttendeeEmails: values.externalEmails.filter((e) =>
          optEmailSet.has(e.toLowerCase()),
        ),
        allowExternalGuests: values.allowExternalGuests,
        lobbyEnabled: values.lobbyEnabled,
        breakoutRoomsEnabled: values.breakoutEnabled,
        recordingMode: values.recordingMode,
        recordingLayout: meeting?.recordingLayout ?? ("smart" as const),
        autoStartRecording: values.autoStartRecording,
        autoGenerateSummary: values.autoGenerateSummary,
        sendSummaryByEmail: values.sendSummaryByEmail,
        recordingAccess: values.recordingAccess,
        recordingAccessUserIds:
          values.recordingAccess === "selected_users" ? values.recordingAccessUserIds : [],
        transcriptAccess: values.transcriptAccess,
        transcriptAccessUserIds:
          values.transcriptAccess === "selected_users" ? values.transcriptAccessUserIds : [],
      };
      const res = meeting
        ? await mobileApi.updateMeeting(serverUrl, token, meeting.id, {
            ...payload,
            notifyAttendees: values.notifyAttendees,
          })
        : await mobileApi.createScheduledMeeting(serverUrl, token, {
            ...payload,
            syncToExchange: values.syncToExchange,
          });
      onSaved(res.meeting);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить встречу");
    } finally {
      setSaving(false);
    }
  };

  const slotProps: MeetingAvailabilitySlotRenderProps = {
    proposedStartAt: proposedStartIso,
    durationMinutes,
    timezone: values.timezone,
    participantIds: values.participantIds,
    externalEmails: values.externalEmails,
    excludeMeetingId: meeting?.id ?? null,
    onApplySlot: handleApplySlot,
  };
  const tzOptions = useMemo(() => resolveTimezoneOptions(values.timezone), [values.timezone]);
  const availSummary = availability?.proposedSummary ?? null;
  const availBadge = availSummary ? (
    <Badge
      tone={availSummary.allFree ? "success" : "warning"}
      icon={availSummary.allFree ? "checkmark-circle" : "alert-circle"}
      label={
        availSummary.allFree
          ? `Все свободны (${availSummary.freeCount}/${availSummary.totalCount})`
          : `Занято участников: ${availSummary.conflictCount}`
      }
    />
  ) : null;

  const isDirty = useMemo(() => JSON.stringify(values) !== initialSig, [values, initialSig]);

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={isDirty}
      scrollable
      title={isEdit ? "Настройки встречи" : "Новая встреча"}
      subtitle={
        meeting?.inviteSlug
          ? `Код: ${meeting.inviteSlug}`
          : `${formatZonedDateStr(values.dateValue, values.timezone)} ${formatZonedTimeStr(values.dateValue, values.timezone)}`
      }
      headerRight={
        !isEdit && onSwitchToAi ? (
          <Btn
            size="xs"
            variant="secondary"
            icon="sparkles"
            label="С ИИ"
            onPress={() => {
              onClose();
              onSwitchToAi();
            }}
          />
        ) : undefined
      }
      overlay={
        tzSheetOpen ? (
          <ActionSheet
            visible
            onClose={() => setTzSheetOpen(false)}
            title="Часовой пояс"
            items={tzOptions.map((tz) => ({
              key: tz,
              label: tz,
              icon: tz === values.timezone ? "checkmark" : "globe-outline",
              tone: tz === values.timezone ? "accent" : "default",
              onPress: () => patchValues({ timezone: tz }),
            }))}
          />
        ) : null
      }
      footer={({ requestClose }) => (
        <View style={s.footerRow}>
          <Btn variant="secondary" label="Отмена" onPress={requestClose} style={s.flex1} />
          <Btn
            variant="primary"
            label={isEdit ? "Сохранить" : "Запланировать"}
            icon="checkmark"
            loading={saving}
            onPress={() => void handleSave()}
            style={s.flex2}
          />
        </View>
      )}
    >
      <SegmentedTabs
        value={tab}
        onChange={setTab}
        options={[
          { id: "details", label: "Детали встречи", icon: "document-text-outline" },
          { id: "assistant", label: "Помощник времени", icon: "calendar-outline" },
        ]}
      />
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {tab === "assistant" ? (
        <View style={s.section}>
          {renderSchedulingAssistant ? (
            renderSchedulingAssistant(slotProps)
          ) : (
            <View style={s.section}>
              <View style={s.rowBetween}>
                <Text style={s.secTitle}>
                  Свободные слоты на {formatZonedDateStr(values.dateValue, values.timezone)}
                </Text>
                {availLoading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
              </View>
              {availBadge}
              {availability?.suggestedSlots.length ? (
                availability.suggestedSlots.slice(0, 8).map((slot) => (
                  <Pressable
                    key={slot.startAt}
                    onPress={() => handleApplySlot(slot.startAt)}
                    style={s.slotCard}
                  >
                    <View>
                      <Text style={s.slotTime}>
                        {formatZonedHM(slot.startAt, values.timezone)} –{" "}
                        {formatZonedHM(slot.endAt, values.timezone)}
                      </Text>
                      <Text style={s.slotSub}>
                        Свободно: {slot.availableCount}/{slot.totalCount}
                      </Text>
                    </View>
                    <Badge
                      tone={slot.allFree ? "success" : "neutral"}
                      label={slot.allFree ? "Идеально" : "Выбрать"}
                    />
                  </Pressable>
                ))
              ) : (
                <Text style={s.mutedText}>
                  {availLoading ? "Проверяем расписание..." : "Нет данных о занятости за этот день"}
                </Text>
              )}
            </View>
          )}
        </View>
      ) : (
        <View style={s.section}>
          <FormField
            label="Название"
            value={values.title}
            onChangeText={(title) => patchValues({ title })}
            placeholder="Например, Еженедельная планёрка"
          />
          <FormField
            label="Описание / повестка"
            value={values.description}
            onChangeText={(description) => patchValues({ description })}
            placeholder="Цели и повестка встречи..."
            multiline
            numberOfLines={3}
          />
          <DateTimeField
            label="Дата и время начала"
            value={values.dateValue}
            onChange={(dateValue) => patchValues({ dateValue })}
            mode="datetime"
            minuteInterval={5}
          />
          <View style={s.rowBetween}>
            <Text style={s.subLabel}>Длительность</Text>
            <Pressable onPress={() => setTzSheetOpen(true)} style={s.tzPill}>
              <Ionicons name="globe-outline" size={13} color={colors.accent} />
              <Text style={s.tzText}>{values.timezone}</Text>
            </Pressable>
          </View>
          <ChipGroup
            scrollable
            value={String(durationMinutes)}
            onChange={(durationStr) => patchValues({ durationStr })}
            options={DURATION_PRESETS.map((p) => ({ id: String(p.minutes), label: p.label }))}
          />
          <FormField
            label="Своя длительность (минуты, 5–1440)"
            value={values.durationStr}
            onChangeText={(durationStr) => patchValues({ durationStr })}
            keyboardType="number-pad"
            placeholder="60"
          />

          {renderAvailabilityStrip ? renderAvailabilityStrip(slotProps) : availBadge}

          <RecurrenceEditorCard
            state={values.recurrenceState}
            dateValue={values.dateValue}
            timezone={values.timezone}
            onChange={(recurrenceState) => patchValues({ recurrenceState })}
          />
          <MeetingParticipantsPicker
            serverUrl={serverUrl}
            token={token}
            users={users}
            currentUserId={currentUserId}
            selectedIds={values.participantIds}
            onChangeSelectedIds={(participantIds) => patchValues({ participantIds })}
            optionalIds={values.optionalParticipantIds}
            onChangeOptionalIds={(optionalParticipantIds) =>
              patchValues({ optionalParticipantIds })
            }
            moderatorIds={values.moderatorIds}
            onChangeModeratorIds={(moderatorIds) => patchValues({ moderatorIds })}
            externalEmails={values.externalEmails}
            onChangeExternalEmails={(externalEmails) => patchValues({ externalEmails })}
            optionalExternalEmails={values.optionalExternalEmails}
            onChangeOptionalExternalEmails={(optionalExternalEmails) =>
              patchValues({ optionalExternalEmails })
            }
            availableTags={availableTags}
          />
          <MeetingSecurityAccessCard
            isEdit={isEdit}
            exchangeSynced={Boolean(meeting?.exchangeSynced)}
            users={users}
            values={values}
            onPatch={patchValues}
          />
        </View>
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  section: { gap: SPACING.md },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  secTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  subLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  mutedText: { color: colors.textDim, fontSize: 12 },
  tzPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.accentSoft,
  },
  tzText: { color: colors.primaryText, fontSize: 11, fontWeight: "700" },
  slotCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  slotTime: { color: colors.text, fontSize: 14, fontWeight: "700" },
  slotSub: { color: colors.textSecondary, fontSize: 12 },
  footerRow: { flexDirection: "row", gap: 10 },
  flex1: { flex: 1 },
  flex2: { flex: 2 },
}));
