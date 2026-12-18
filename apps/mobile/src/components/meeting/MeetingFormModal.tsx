import {
  type CalendarAvailabilityResponseDTO,
  clampMeetingDuration,
  formatZonedDateStr,
  formatZonedHM,
  formatZonedTimeStr,
  getDayWindowInTimezone,
  getZonedDayOffset,
  MEETING_DURATION_OPTIONS,
  type MeetingSummary,
  type PublicUser,
} from "@lsm/shared/client";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import {
  buildInitialMeetingFormValues,
  buildMeetingAdvChips,
  buildMeetingRecurrenceSummary,
  buildMeetingSubmitPayload,
  formatAvailabilitySummaryLabel,
  formatAvailabilityTabBadge,
  type MeetingFormDraftInput,
  type MeetingFormValues,
  resolveMobileDurationForSubmit,
  resolveTimezoneOptions,
  serializeMeetingFormValues,
} from "../../screens/meetingScheduleUi";
import { RADII, SPACING, useAppTheme } from "../../theme";
import {
  ActionSheet,
  Badge,
  Btn,
  createThemedStyles,
  ErrorBanner,
  FormField,
  ModalSheet,
  SegmentedTabs,
} from "../../ui";
import { MeetingAdvancedSectionCard } from "./MeetingFormSections";
import { MeetingParticipantsPicker } from "./MeetingParticipantsPicker";
import { MeetingScheduleCard } from "./MeetingScheduleCard";

export type { MeetingFormDraftInput };

export interface MeetingAvailabilitySlotRenderProps {
  proposedStartAt: string | null;
  durationMinutes: number;
  timezone: string;
  participantIds: string[];
  externalEmails: string[];
  excludeMeetingId?: string | null;
  onApplySlot: (startAtIso: string) => void;
  onOpenAssistant: () => void;
  onChangeStartAt: (startAtIso: string) => void;
  onChangeDurationMinutes: (minutes: number) => void;
  onChangeParticipantIds: (ids: string[]) => void;
  onChangeExternalEmails: (emails: string[]) => void;
  onSummaryChange?: (summary: CalendarAvailabilityResponseDTO["proposedSummary"]) => void;
  initialData?: CalendarAvailabilityResponseDTO | null;
  onDataChange?: (data: CalendarAvailabilityResponseDTO | null) => void;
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
  const [initialSig, setInitialSig] = useState(() =>
    serializeMeetingFormValues(values, clampMeetingDuration(Number(values.durationStr) || 60)),
  );
  const [tzSheetOpen, setTzSheetOpen] = useState(false);
  const [durationSheetOpen, setDurationSheetOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [availability, setAvailability] = useState<CalendarAvailabilityResponseDTO | null>(null);
  const [cachedAvail, setCachedAvail] = useState<CalendarAvailabilityResponseDTO | null>(null);
  const [extAvailSummary, setExtAvailSummary] =
    useState<CalendarAvailabilityResponseDTO["proposedSummary"]>(null);
  const [openSeq, setOpenSeq] = useState(0);
  const [availLoading, setAvailLoading] = useState(false);

  const patchValues = useCallback((patch: Partial<MeetingFormValues>) => {
    setValues((prev) => ({ ...prev, ...patch }));
  }, []);

  const lastValidDurationRef = useRef(clampMeetingDuration(Number(values.durationStr) || 60));

  useEffect(() => {
    if (!visible) return;
    setTab("details");
    setError(null);
    setAdvancedOpen(false);
    setDurationSheetOpen(false);
    setExtAvailSummary(null);
    setCachedAvail(null);
    setOpenSeq((n) => n + 1);
    const next = buildInitialMeetingFormValues({
      meeting,
      initialDraft,
      currentUserId,
      exchangeConnected,
    });
    const initDur = clampMeetingDuration(Number(next.durationStr) || 60);
    lastValidDurationRef.current = initDur;
    setValues(next);
    setInitialSig(serializeMeetingFormValues(next, initDur));
  }, [currentUserId, exchangeConnected, initialDraft, meeting, visible]);

  const durationMinutes = useMemo(() => {
    const raw = values.durationStr.trim();
    const parsed = Number(raw);
    if (raw && Number.isFinite(parsed) && parsed >= 5 && parsed <= 1440) {
      const rounded = Math.round(parsed);
      lastValidDurationRef.current = rounded;
      return rounded;
    }
    return lastValidDurationRef.current;
  }, [values.durationStr]);

  const advChips = useMemo(() => buildMeetingAdvChips(values), [values]);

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
    if (!visible || values.scheduleMode !== "scheduled") return;
    if (
      (tab === "details" && Boolean(renderAvailabilityStrip)) ||
      (tab === "assistant" && Boolean(renderSchedulingAssistant))
    ) {
      return;
    }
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
  }, [
    loadAvailability,
    renderAvailabilityStrip,
    renderSchedulingAssistant,
    tab,
    values.externalEmails.length,
    values.participantIds.length,
    values.scheduleMode,
    visible,
  ]);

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
    const resolvedDur = resolveMobileDurationForSubmit(values.durationStr, durationMinutes);
    if (String(resolvedDur) !== values.durationStr)
      patchValues({ durationStr: String(resolvedDur) });
    const payload = buildMeetingSubmitPayload(values, cleanTitle, resolvedDur, isEdit);
    if (
      values.scheduleMode === "scheduled" &&
      payload.recurrence?.endType === "until" &&
      (!payload.recurrence.until ||
        Date.parse(payload.recurrence.until) < values.dateValue.getTime())
    ) {
      return setError("Дата окончания повторений должна быть не раньше начала встречи");
    }
    setSaving(true);
    setError(null);
    try {
      const res = meeting
        ? await mobileApi.updateMeeting(serverUrl, token, meeting.id, payload)
        : await mobileApi.createScheduledMeeting(serverUrl, token, payload);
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
    onOpenAssistant: () => setTab("assistant"),
    onChangeStartAt: (iso) => {
      const dt = new Date(iso);
      if (Number.isFinite(dt.getTime())) patchValues({ dateValue: dt });
    },
    onChangeDurationMinutes: (m) => patchValues({ durationStr: String(clampMeetingDuration(m)) }),
    onChangeParticipantIds: (ids) => {
      const set = new Set(ids);
      patchValues({
        participantIds: ids,
        optionalParticipantIds: values.optionalParticipantIds.filter((id) => set.has(id)),
        moderatorIds: values.moderatorIds.filter((id) => set.has(id)),
      });
    },
    onChangeExternalEmails: (emails) => {
      const set = new Set(emails.map((e) => e.toLowerCase()));
      patchValues({
        externalEmails: emails,
        optionalExternalEmails: values.optionalExternalEmails.filter((e) =>
          set.has(e.toLowerCase()),
        ),
      });
    },
    onSummaryChange: setExtAvailSummary,
    initialData: cachedAvail,
    onDataChange: setCachedAvail,
  };
  const tzOptions = useMemo(() => resolveTimezoneOptions(values.timezone), [values.timezone]);
  const recurrenceSummary = useMemo(() => buildMeetingRecurrenceSummary(values), [values]);
  const availSummary = availability?.proposedSummary ?? null;
  const availBadge = availSummary ? (
    <Badge
      tone={availSummary.allFree ? "success" : "warning"}
      icon={availSummary.allFree ? "checkmark-circle" : "alert-circle"}
      label={formatAvailabilitySummaryLabel(availSummary)}
    />
  ) : null;

  const isScheduled = values.scheduleMode === "scheduled";
  const effectiveSummary = isScheduled ? (extAvailSummary ?? availSummary) : null;
  const hasConflict = Boolean(effectiveSummary && effectiveSummary.conflictCount > 0);
  const tabBadge = formatAvailabilityTabBadge(effectiveSummary);
  const organizerUserId =
    meeting?.participants.find((p) => p.role === "organizer")?.userId ?? currentUserId;
  const isDirty = useMemo(
    () => serializeMeetingFormValues(values, durationMinutes) !== initialSig,
    [durationMinutes, initialSig, values],
  );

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
          : isScheduled
            ? `${formatZonedDateStr(values.dateValue, values.timezone)} ${formatZonedTimeStr(values.dateValue, values.timezone)}`
            : "Мгновенная встреча"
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
        ) : durationSheetOpen ? (
          <ActionSheet
            visible
            onClose={() => setDurationSheetOpen(false)}
            title="Длительность (до 24 ч)"
            items={MEETING_DURATION_OPTIONS.map((opt) => ({
              key: String(opt.minutes),
              label: opt.label,
              icon: opt.minutes === durationMinutes ? "checkmark" : "time-outline",
              tone: opt.minutes === durationMinutes ? "accent" : "default",
              onPress: () => patchValues({ durationStr: String(opt.minutes) }),
            }))}
          />
        ) : null
      }
      footer={({ requestClose }) => (
        <View style={s.footerRow}>
          <Btn variant="secondary" label="Отмена" onPress={requestClose} style={s.flex1} />
          <Btn
            variant={hasConflict ? "secondary" : "primary"}
            label={
              hasConflict
                ? isEdit
                  ? "Сохранить (конфликт)"
                  : "Создать с конфликтом"
                : isEdit
                  ? "Сохранить"
                  : isScheduled
                    ? "Запланировать"
                    : "Создать и начать"
            }
            icon={hasConflict ? "warning-outline" : "checkmark"}
            loading={saving}
            onPress={() => void handleSave()}
            style={s.flex2}
          />
        </View>
      )}
    >
      {isScheduled ? (
        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { id: "details", label: "Детали встречи", icon: "document-text-outline" },
            {
              id: "assistant",
              label: "Помощник времени",
              icon: "calendar-outline",
              badge: tabBadge,
            },
          ]}
        />
      ) : null}
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {visible && tab === "assistant" && isScheduled ? (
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
                        {(() => {
                          const dayOff = getZonedDayOffset(
                            slot.startAt,
                            slot.endAt,
                            values.timezone,
                          );
                          return dayOff > 0 ? ` (+${dayOff} д.)` : "";
                        })()}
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
          <MeetingScheduleCard
            scheduleMode={values.scheduleMode}
            dateValue={values.dateValue}
            durationMinutes={durationMinutes}
            timezone={values.timezone}
            participantCount={values.participantIds.length + values.externalEmails.length}
            recurrenceSummary={recurrenceSummary}
            onChangeScheduleMode={(scheduleMode) => {
              if (scheduleMode === "now") setTab("details");
              patchValues({ scheduleMode });
            }}
            onChangeDate={(dateValue) => patchValues({ dateValue })}
            onChangeDurationMinutes={(m) =>
              patchValues({ durationStr: String(clampMeetingDuration(m)) })
            }
            onOpenTimezoneSheet={() => setTzSheetOpen(true)}
            onOpenDurationSheet={() => setDurationSheetOpen(true)}
            onPressRecurrence={() => setAdvancedOpen(true)}
          />

          {visible && isScheduled
            ? renderAvailabilityStrip
              ? renderAvailabilityStrip(slotProps)
              : availBadge
            : null}

          <MeetingParticipantsPicker
            serverUrl={serverUrl}
            token={token}
            users={users}
            currentUserId={currentUserId}
            organizerUserId={organizerUserId}
            exchangeConnected={exchangeConnected}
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
            resetKey={openSeq}
          />

          <MeetingAdvancedSectionCard
            open={advancedOpen}
            onToggle={() => setAdvancedOpen((v) => !v)}
            advChips={advChips}
            isScheduled={isScheduled}
            isEdit={isEdit}
            exchangeConnected={exchangeConnected}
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
  mutedText: { color: colors.textDim, fontSize: 12 },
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
