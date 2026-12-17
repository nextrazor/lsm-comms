import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type AiMeetingDraftHistoryItem,
  type AiMeetingDraftPayloadDTO,
  type AiMeetingDraftResponseDTO,
  type CalendarAvailabilityResponseDTO,
  clampMeetingDuration,
  formatZonedDateStr,
  formatZonedTimeStr,
  getDayWindowInTimezone,
  getLocalTimezone,
  type PublicUser,
  parseDateInTimezone,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared/client";
import { RecordingPresets, requestRecordingPermissionsAsync, useAudioRecorder } from "expo-audio";
import { File } from "expo-file-system";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { RADII, SPACING, useAppTheme } from "../../theme";
import {
  Badge,
  Btn,
  canSubmitInputText,
  createThemedStyles,
  ErrorBanner,
  FormField,
  ModalSheet,
  SwitchRow,
} from "../../ui";
import { AiDraftEditorCard } from "./AiDraftEditor";
import type { MeetingFormDraftInput } from "./MeetingFormModal";

const AI_EXAMPLES = [
  "Синк команды завтра в 11:00 на 45 минут",
  "Еженедельный статус по понедельникам в 10:00",
  "Обсуждение релиза в пятницу после обеда на 1 час",
] as const;

async function uploadVoiceForStt(serverUrl: string, token: string, uri: string): Promise<string> {
  const file = new File(uri);
  const audioBase64 = await file.base64();
  if (file.exists) file.delete();
  const res = await fetch(`${serverUrl.replace(/\/+$/, "")}/api/v1/ai/stt`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ audioBase64, mimeType: "audio/m4a" }),
  });
  if (!res.ok) throw new Error("Голосовой ввод на сервере недоступен — введите текст вручную");
  const json = (await res.json()) as { text?: string; transcript?: string };
  const text = (json.text ?? json.transcript ?? "").trim();
  if (!text) throw new Error("Речь не распознана, попробуйте ещё раз");
  return text;
}

interface AiMeetingModalProps {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  token: string;
  users: PublicUser[];
  currentUserId?: string;
  exchangeConnected?: boolean;
  onCreated: () => void;
  onOpenFullForm: (draft: MeetingFormDraftInput) => void;
  renderAvailabilitySummary?: (props: {
    availability: CalendarAvailabilityResponseDTO | null;
    timezone: string;
    proposedStartAt: string | null;
  }) => ReactNode;
}

export function AiMeetingModal({
  visible,
  onClose,
  serverUrl,
  token,
  users,
  currentUserId,
  exchangeConnected = false,
  onCreated,
  onOpenFullForm,
  renderAvailabilitySummary,
}: AiMeetingModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [prompt, setPrompt] = useState("");
  const [preferFreeSlot, setPreferFreeSlot] = useState(true);
  const [history, setHistory] = useState<AiMeetingDraftHistoryItem[]>([]);
  const [draft, setDraft] = useState<AiMeetingDraftPayloadDTO | null>(null);
  const [meta, setMeta] = useState<{
    reasoning: string;
    unresolvedMentions: string[];
    searchedDateRange: { fromDateStr: string; toDateStr: string } | null;
    candidateSlots: SuggestedTimeSlotDTO[];
    availability: CalendarAvailabilityResponseDTO | null;
  } | null>(null);
  const [syncToExchange, setSyncToExchange] = useState(exchangeConnected);
  const [generating, setGenerating] = useState(false);
  const [creating, setCreating] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const userPickedSlotRef = useRef(false);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAvailSigRef = useRef("");
  const recorder = useAudioRecorder(RecordingPresets.LOW_QUALITY);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    setSyncToExchange(exchangeConnected);
  }, [exchangeConnected, visible]);

  useEffect(() => {
    if (!visible || !draft || !token) return;
    const tz = draft.timezone || getLocalTimezone();
    const sig = `${draft.dateStr}|${draft.timeStr}|${draft.durationMinutes}|${tz}|${draft.participantIds.join(",")}|${draft.externalAttendeeEmails.join(",")}`;
    if (lastAvailSigRef.current === sig) return;
    const dw = getDayWindowInTimezone(draft.dateStr, tz);
    const dt = parseDateInTimezone(draft.dateStr, draft.timeStr, tz);
    if (!dw || !dt) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void mobileApi
        .getCalendarAvailability(serverUrl, token, {
          from: dw.from.toISOString(),
          to: dw.to.toISOString(),
          userIds: draft.participantIds,
          emails: draft.externalAttendeeEmails,
          includeOrganizer: true,
          durationMinutes: Math.max(5, Math.min(1440, draft.durationMinutes || 60)),
          slotStepMinutes: 30,
          timezone: tz,
          proposedStartAt: dt.toISOString(),
          forceRefresh: false,
        })
        .then((res) => {
          if (cancelled) return;
          lastAvailSigRef.current = sig;
          setMeta((prev) =>
            prev
              ? {
                  ...prev,
                  availability: res,
                  candidateSlots: res.suggestedSlots?.length
                    ? res.suggestedSlots
                    : prev.candidateSlots,
                }
              : prev,
          );
        })
        .catch(() => {});
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [draft, serverUrl, token, visible]);

  useEffect(
    () => () => {
      if (autoStopRef.current) clearTimeout(autoStopRef.current);
    },
    [],
  );

  const resetAll = () => {
    setPrompt("");
    setHistory([]);
    setDraft(null);
    setMeta(null);
    setError(null);
    userPickedSlotRef.current = false;
  };

  const handleGenerate = async (explicitPrompt?: string) => {
    const clean = (explicitPrompt ?? prompt).trim();
    if (!clean) return setError("Опишите встречу словами или выберите пример");
    setGenerating(true);
    setError(null);
    const tz = draft?.timezone || getLocalTimezone();
    try {
      const res: AiMeetingDraftResponseDTO = await mobileApi.generateAiMeetingDraft(
        serverUrl,
        token,
        {
          prompt: clean,
          timezone: tz,
          referenceNowIso: new Date().toISOString(),
          preferFreeSlot,
          history,
          currentDraft: draft
            ? {
                title: draft.title,
                description: draft.description,
                dateStr: draft.dateStr,
                timeStr: draft.timeStr,
                durationMinutes: draft.durationMinutes,
                participantIds: draft.participantIds,
                externalAttendeeEmails: draft.externalAttendeeEmails,
                matchedTags: draft.matchedTags,
                recurrence: draft.recurrence,
                allowExternalGuests: draft.allowExternalGuests,
              }
            : null,
        },
      );
      const keepSlot = Boolean(
        draft && userPickedSlotRef.current && !res.timeExplicit && !res.slotAdjustedForConflict,
      );
      const nextDraft =
        keepSlot && draft
          ? { ...res.draft, dateStr: draft.dateStr, timeStr: draft.timeStr, startAt: draft.startAt }
          : res.draft;
      if (res.timeExplicit) userPickedSlotRef.current = false;
      const nTz = nextDraft.timezone || tz;
      lastAvailSigRef.current = `${nextDraft.dateStr}|${nextDraft.timeStr}|${nextDraft.durationMinutes}|${nTz}|${nextDraft.participantIds.join(",")}|${nextDraft.externalAttendeeEmails.join(",")}`;
      setDraft(nextDraft);
      setMeta((prev) => ({
        reasoning: res.reasoning,
        unresolvedMentions: res.unresolvedMentions,
        searchedDateRange: res.searchedDateRange ?? prev?.searchedDateRange ?? null,
        candidateSlots: res.candidateSlots?.length
          ? res.candidateSlots
          : (prev?.candidateSlots ?? []),
        availability: res.availability ?? prev?.availability ?? null,
      }));
      setHistory((prev) =>
        [
          ...prev,
          { role: "user" as const, text: clean },
          { role: "assistant" as const, text: res.reasoning || res.draft.title },
        ].slice(-10),
      );
      if (!explicitPrompt) setPrompt("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось разобрать запрос");
    } finally {
      setGenerating(false);
    }
  };

  const stopAndTranscribeVoice = async () => {
    if (autoStopRef.current) clearTimeout(autoStopRef.current);
    autoStopRef.current = null;
    setRecordingVoice(false);
    setTranscribing(true);
    try {
      await recorder.stop();
      if (!recorder.uri) return setError("Не удалось записать аудио");
      const text = await uploadVoiceForStt(serverUrl, token, recorder.uri);
      setPrompt((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось распознать голос — введите запрос текстом",
      );
    } finally {
      setTranscribing(false);
    }
  };

  const toggleVoiceRecording = async () => {
    if (recordingVoice) return stopAndTranscribeVoice();
    setError(null);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) return setError("Нет доступа к микрофону для голосового ввода");
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecordingVoice(true);
      autoStopRef.current = setTimeout(() => void stopAndTranscribeVoice(), 20_000);
    } catch {
      setError("Не удалось запустить запись голоса");
    }
  };

  const handleCreate = async () => {
    if (!draft) return;
    setCreating(true);
    setError(null);
    try {
      const tz = draft.timezone || getLocalTimezone();
      const resolvedDuration = clampMeetingDuration(draft.durationMinutes);
      const dt =
        parseDateInTimezone(draft.dateStr, draft.timeStr, tz) ??
        new Date(draft.startAt || Date.now() + 30 * 60_000);
      await mobileApi.createScheduledMeeting(serverUrl, token, {
        title: draft.title.trim() || "Новая встреча",
        description: draft.description.trim() || null,
        scheduledAt: dt.toISOString(),
        durationMinutes: resolvedDuration,
        timezone: tz,
        recurrence: draft.recurrence ?? null,
        participantIds: draft.participantIds,
        externalAttendeeEmails: draft.externalAttendeeEmails,
        allowExternalGuests: draft.allowExternalGuests,
        syncToExchange,
      });
      onCreated();
      resetAll();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось создать встречу");
    } finally {
      setCreating(false);
    }
  };

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={Boolean(prompt.trim() || draft || history.length > 0)}
      scrollable
      title="Запланировать с ИИ"
      subtitle="Опишите встречу текстом или голосом"
      headerRight={
        draft ? <Btn size="xs" variant="ghost" label="Сброс" onPress={resetAll} /> : undefined
      }
      footer={
        draft ? (
          <View style={s.footerRow}>
            <Btn
              variant="secondary"
              label="Полная форма…"
              onPress={() => {
                onClose();
                onOpenFullForm({
                  title: draft.title,
                  description: draft.description,
                  dateStr: draft.dateStr,
                  timeStr: draft.timeStr,
                  durationMinutes: clampMeetingDuration(draft.durationMinutes),
                  timezone: draft.timezone,
                  participantIds: draft.participantIds,
                  externalAttendeeEmails: draft.externalAttendeeEmails,
                  recurrence: draft.recurrence,
                  allowExternalGuests: draft.allowExternalGuests,
                  syncToExchange,
                });
              }}
              style={{ flex: 1 }}
            />
            <Btn
              variant="primary"
              label="Создать"
              icon="checkmark"
              loading={creating}
              onPress={() => void handleCreate()}
              style={{ flex: 1 }}
            />
          </View>
        ) : undefined
      }
    >
      <View style={s.wrap}>
        <ErrorBanner message={error} onDismiss={() => setError(null)} />
        {!draft ? (
          <View style={s.examplesWrap}>
            <Text style={s.subLabel}>Примеры запросов:</Text>
            {AI_EXAMPLES.map((ex) => (
              <Pressable
                key={ex}
                onPress={() => {
                  setPrompt(ex);
                  void handleGenerate(ex);
                }}
                style={s.exampleChip}
              >
                <Ionicons name="sparkles-outline" size={14} color={colors.accent} />
                <Text style={s.exampleText}>{ex}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <FormField
          label={draft ? "Уточнить черновик" : "Запрос для ИИ"}
          value={prompt}
          onChangeText={setPrompt}
          placeholder="Например: перенеси на 16:30 и добавь Марию"
          multiline
          numberOfLines={2}
          returnKeyType="send"
          submitBehavior="submit"
          enablesReturnKeyAutomatically
          onSubmitEditing={() => {
            if (canSubmitInputText(prompt, generating || transcribing)) void handleGenerate();
          }}
          right={
            <Pressable
              onPress={() => void toggleVoiceRecording()}
              style={[s.micBtn, recordingVoice && s.micBtnActive]}
              accessibilityLabel="Голосовой ввод"
            >
              <Ionicons
                name={recordingVoice ? "stop" : "mic"}
                size={18}
                color={recordingVoice ? "#ffffff" : colors.accent}
              />
            </Pressable>
          }
        />
        <View style={s.rowBetween}>
          <SwitchRow
            label="Искать свободный слот"
            value={preferFreeSlot}
            onValueChange={setPreferFreeSlot}
            style={{ flex: 1 }}
          />
          <Btn
            size="sm"
            variant="primary"
            icon="sparkles"
            label={draft ? "Уточнить" : "Собрать"}
            loading={generating || transcribing}
            onPress={() => void handleGenerate()}
          />
        </View>
        {meta?.unresolvedMentions.length ? (
          <ErrorBanner tone="warn" message={`Не найдены: ${meta.unresolvedMentions.join(", ")}`} />
        ) : null}
        {meta?.searchedDateRange ? (
          <Badge
            tone="accent"
            icon="calendar-outline"
            label={`Диапазон: ${meta.searchedDateRange.fromDateStr} – ${meta.searchedDateRange.toDateStr}`}
          />
        ) : null}
        {draft ? (
          <AiDraftEditorCard
            draft={draft}
            reasoning={meta?.reasoning}
            candidateSlots={meta?.candidateSlots ?? []}
            availability={meta?.availability ?? null}
            users={users}
            currentUserId={currentUserId}
            exchangeConnected={exchangeConnected}
            syncToExchange={syncToExchange}
            onChangeSyncToExchange={setSyncToExchange}
            onChangeDraft={setDraft}
            onError={setError}
            renderAvailabilitySummary={renderAvailabilitySummary}
            onApplyTimeIso={(iso) => {
              userPickedSlotRef.current = true;
              const tz = draft.timezone || getLocalTimezone();
              const dt = new Date(iso);
              setDraft({
                ...draft,
                startAt: dt.toISOString(),
                dateStr: formatZonedDateStr(dt, tz),
                timeStr: formatZonedTimeStr(dt, tz),
              });
            }}
          />
        ) : null}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { gap: SPACING.md },
  examplesWrap: { gap: 6 },
  exampleChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    backgroundColor: colors.accentSoft,
  },
  exampleText: { color: colors.text, fontSize: 13, flex: 1 },
  micBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accentSoft,
  },
  micBtnActive: { backgroundColor: colors.danger },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  subLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  footerRow: { flexDirection: "row", gap: 10 },
}));
