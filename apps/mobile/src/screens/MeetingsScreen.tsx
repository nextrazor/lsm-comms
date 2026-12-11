import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { mobileApi } from "../api";
import { MobileUserAvatar } from "../components/MobileUserAvatar";
import { MobileVideoStreamPicker } from "../components/MobileVideoStreamPicker";
import { getVideoStreamConfig, saveVideoStreamConfig } from "../storage";
import { formatShortDateTime, useAppTheme, type ThemePalette } from "../theme";
import type {
  AiMeetingDraftHistoryItem,
  AiMeetingDraftResponseDTO,
  CalendarEventDTO,
  MeetingAccessPolicy,
  MeetingSummary,
  PublicUser,
} from "../types";
import {
  DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  resolveMobileVideoProfile,
  type MobileVideoStreamConfig,
} from "../videoPresets";

interface MeetingsScreenProps {
  serverUrl: string;
  token: string;
  users?: PublicUser[];
  currentUserId?: string;
  meetings: MeetingSummary[];
  calendarEvents: CalendarEventDTO[];
  refreshing: boolean;
  onRefresh: () => void;
  onStartInstantMeeting: (title?: string) => Promise<void>;
  onJoinMeeting: (meetingId: string) => Promise<void>;
  onOpenMeetingChat: (meeting: MeetingSummary) => void;
  onMeetingScheduled?: () => void;
}

const DURATION_PRESETS = [
  { label: "15м", minutes: 15 },
  { label: "30м", minutes: 30 },
  { label: "45м", minutes: 45 },
  { label: "1ч", minutes: 60 },
  { label: "1.5ч", minutes: 90 },
  { label: "2ч", minutes: 120 },
] as const;

const RECURRENCE_OPTIONS: Array<{
  value: "none" | "daily" | "weekdays" | "weekly" | "monthly";
  label: string;
}> = [
  { value: "none", label: "Не повторять" },
  { value: "daily", label: "Ежедневно" },
  { value: "weekdays", label: "По будням" },
  { value: "weekly", label: "Еженедельно" },
  { value: "monthly", label: "Ежемесячно" },
];

const ACCESS_POLICY_OPTIONS: Array<{
  value: MeetingAccessPolicy;
  label: string;
  shortLabel: string;
}> = [
  { value: "participants", label: "Участники встречи", shortLabel: "Участники" },
  { value: "organizer_only", label: "Только организатор", shortLabel: "Организатор" },
  { value: "all_employees", label: "Все сотрудники", shortLabel: "Все" },
  { value: "selected_users", label: "Выбранные", shortLabel: "Выбранные" },
];

function formatDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatTimeInput(date: Date): string {
  const h = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${min}`;
}

function getDefaultSlotDate(): Date {
  const now = new Date();
  const ms = 30 * 60_000;
  return new Date(Math.ceil((now.getTime() + 5 * 60_000) / ms) * ms);
}

function parseLocalDateTimeToIso(dateStr: string, timeStr: string): string | null {
  const dm = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const tm = timeStr.trim().match(/^(\d{2}):(\d{2})$/);
  if (!dm || !tm) return null;
  const year = Number(dm[1]);
  const month = Number(dm[2]);
  const day = Number(dm[3]);
  const hour = Number(tm[1]);
  const minute = Number(tm[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const dt = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    !Number.isFinite(dt.getTime()) ||
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return dt.toISOString();
}

function getCalendarEventKey(ev: CalendarEventDTO, index: number): string {
  return (
    ev.occurrenceId ||
    ev.eventId ||
    `${ev.meetingId ?? ev.meeting?.id ?? "cal"}-${ev.startAt || index}-${index}`
  );
}

function getCalendarEventTitle(ev: CalendarEventDTO): string {
  return ev.effectiveTitle || ev.title || ev.meeting?.title || "Встреча";
}

function getCalendarEventDurationMinutes(ev: CalendarEventDTO): number {
  const raw =
    ev.effectiveDurationMinutes ?? ev.durationMinutes ?? ev.meeting?.durationMinutes;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw);
  }
  const startMs = Date.parse(ev.startAt);
  const endMs = Date.parse(ev.endAt);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
    return Math.max(1, Math.round((endMs - startMs) / 60_000));
  }
  return 30;
}

function getCalendarEventStatus(
  ev: CalendarEventDTO,
): "ringing" | "active" | "ended" | "cancelled" {
  return ev.meeting?.status ?? ev.status ?? "active";
}

export function MeetingsScreen({
  serverUrl,
  token,
  users = [],
  currentUserId,
  meetings,
  calendarEvents,
  refreshing,
  onRefresh,
  onStartInstantMeeting,
  onJoinMeeting,
  onOpenMeetingChat,
  onMeetingScheduled,
}: MeetingsScreenProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [customTitle, setCustomTitle] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [startingInstant, setStartingInstant] = useState(false);
  const [videoStreamCfg, setVideoStreamCfg] = useState<MobileVideoStreamConfig>(
    DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  );
  const [videoQualityOpen, setVideoQualityOpen] = useState(false);
  const [specialOpen, setSpecialOpen] = useState(false);
  const [breakoutRoomsEnabled, setBreakoutRoomsEnabled] = useState(false);

  // Progressive disclosure "Новая встреча" modal state
  const [scheduledModalVisible, setScheduledModalVisible] = useState(false);
  const [createMode, setCreateMode] = useState<"scheduled" | "now">("scheduled");
  const [modalTitle, setModalTitle] = useState("");
  const [modalDateStr, setModalDateStr] = useState(() => formatDateInput(getDefaultSlotDate()));
  const [modalTimeStr, setModalTimeStr] = useState(() => formatTimeInput(getDefaultSlotDate()));
  const [modalDuration, setModalDuration] = useState(30);
  const [participantSearch, setParticipantSearch] = useState("");
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<string[]>([]);
  const [moderatorUserIds, setModeratorUserIds] = useState<string[]>([]);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [modalDescription, setModalDescription] = useState("");
  const [recurrenceFreq, setRecurrenceFreq] = useState<
    "none" | "daily" | "weekdays" | "weekly" | "monthly"
  >("none");
  const [allowExternalGuests, setAllowExternalGuests] = useState(true);
  const [lobbyEnabled, setLobbyEnabled] = useState(false);
  const [modalRecordingMode, setModalRecordingMode] = useState<"audio_video" | "audio_only">(
    "audio_video",
  );
  const [modalRecordingLayout, setModalRecordingLayout] = useState<"smart" | "speaker">("smart");
  const [modalRecordingAccess, setModalRecordingAccess] =
    useState<MeetingAccessPolicy>("participants");
  const [modalRecordingAccessUserIds, setModalRecordingAccessUserIds] = useState<string[]>([]);
  const [modalTranscriptAccess, setModalTranscriptAccess] =
    useState<MeetingAccessPolicy>("participants");
  const [modalTranscriptAccessUserIds, setModalTranscriptAccessUserIds] = useState<string[]>([]);
  const [modalBreakoutRoomsEnabled, setModalBreakoutRoomsEnabled] = useState(false);
  const [creatingScheduled, setCreatingScheduled] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [fallbackUsers, setFallbackUsers] = useState<PublicUser[]>([]);

  useEffect(() => {
    void getVideoStreamConfig().then(setVideoStreamCfg);
  }, []);

  useEffect(() => {
    if (!scheduledModalVisible || users.length > 0) return;
    let active = true;
    void mobileApi
      .listUsers(serverUrl, token)
      .then((res) => {
        if (active) setFallbackUsers(res.users);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [scheduledModalVisible, serverUrl, token, users.length]);

  const availableUsers = useMemo(() => {
    const source = users.length > 0 ? users : fallbackUsers;
    return source.filter(
      (u) => u.id !== currentUserId && u.role !== "ai_agent" && u.role !== "guest",
    );
  }, [currentUserId, fallbackUsers, users]);

  const filteredParticipants = useMemo(() => {
    const q = participantSearch.trim().toLowerCase();
    if (!q) return availableUsers;
    return availableUsers.filter((u) => {
      const hay = `${u.displayName} ${u.email ?? ""} ${(u.tags ?? []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [availableUsers, participantSearch]);

  const videoProfile = useMemo(() => resolveMobileVideoProfile(videoStreamCfg), [videoStreamCfg]);

  const handleVideoStreamChange = (next: MobileVideoStreamConfig) => {
    setVideoStreamCfg(next);
    void saveVideoStreamConfig(next);
  };

  const openScheduledModal = (mode: "scheduled" | "now" = "scheduled") => {
    const slot = getDefaultSlotDate();
    setCreateMode(mode);
    setModalTitle(customTitle.trim());
    setModalDateStr(formatDateInput(slot));
    setModalTimeStr(formatTimeInput(slot));
    setModalDuration(30);
    setParticipantSearch("");
    setSelectedParticipantIds([]);
    setModeratorUserIds([]);
    setAdvancedOpen(false);
    setModalDescription("");
    setRecurrenceFreq("none");
    setAllowExternalGuests(true);
    setLobbyEnabled(false);
    setModalRecordingMode("audio_video");
    setModalRecordingLayout("smart");
    setModalRecordingAccess("participants");
    setModalRecordingAccessUserIds([]);
    setModalTranscriptAccess("participants");
    setModalTranscriptAccessUserIds([]);
    setModalBreakoutRoomsEnabled(breakoutRoomsEnabled);
    setModalError(null);
    setScheduledModalVisible(true);
  };

  const toggleParticipant = (uid: string) => {
    setSelectedParticipantIds((prev) => {
      if (prev.includes(uid)) {
        setModeratorUserIds((mods) => mods.filter((m) => m !== uid));
        return prev.filter((id) => id !== uid);
      }
      return [...prev, uid];
    });
  };

  const toggleModerator = (uid: string) => {
    setModeratorUserIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const toggleAccessUserId = (kind: "recording" | "transcript", uid: string) => {
    const setter =
      kind === "recording" ? setModalRecordingAccessUserIds : setModalTranscriptAccessUserIds;
    setter((prev) => (prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]));
  };

  const advancedSummaryChips = useMemo(() => {
    const chips: string[] = [];
    if (modalDescription.trim()) chips.push("Повестка");
    if (createMode === "scheduled" && recurrenceFreq !== "none") {
      const lbl = RECURRENCE_OPTIONS.find((r) => r.value === recurrenceFreq)?.label;
      if (lbl) chips.push(lbl);
    }
    if (!allowExternalGuests) chips.push("Без гостей");
    if (allowExternalGuests && lobbyEnabled) chips.push("Лобби");
    if (moderatorUserIds.length > 0) chips.push(`Модераторы: ${moderatorUserIds.length}`);
    if (modalRecordingMode === "audio_only") {
      chips.push("Запись: аудио");
    } else if (modalRecordingLayout === "speaker") {
      chips.push("Запись: спикер");
    }
    if (modalRecordingAccess !== "participants") {
      const lbl = ACCESS_POLICY_OPTIONS.find((o) => o.value === modalRecordingAccess)?.shortLabel;
      if (lbl) chips.push(`Доступ к записи: ${lbl}`);
    }
    if (modalTranscriptAccess !== "participants") {
      const lbl = ACCESS_POLICY_OPTIONS.find((o) => o.value === modalTranscriptAccess)?.shortLabel;
      if (lbl) chips.push(`Транскрипт: ${lbl}`);
    }
    if (modalBreakoutRoomsEnabled) chips.push("Залы");
    return chips;
  }, [
    allowExternalGuests,
    createMode,
    lobbyEnabled,
    modalBreakoutRoomsEnabled,
    modalDescription,
    modalRecordingAccess,
    modalRecordingLayout,
    modalRecordingMode,
    modalTranscriptAccess,
    moderatorUserIds.length,
    recurrenceFreq,
  ]);

  // AI Meeting modal state (supports iterative refinements & multi-day slot search)
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<AiMeetingDraftResponseDTO | null>(null);
  const [aiTurns, setAiTurns] = useState<
    Array<{ id: string; role: "user" | "assistant"; text: string; changes?: string[] }>
  >([]);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [selectedStartAt, setSelectedStartAt] = useState("");
  const [creatingFromDraft, setCreatingFromDraft] = useState(false);

  const deviceTimezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  const resetAiDraft = () => {
    setAiPrompt("");
    setAiError(null);
    setAiResult(null);
    setAiTurns([]);
    setDraftTitle("");
    setDraftDescription("");
    setSelectedStartAt("");
  };

  const handleGenerateAiDraft = async (overrideText?: string) => {
    const text = (overrideText ?? aiPrompt).trim();
    if (text.length < 2) {
      setAiError("Опишите встречу или правку (минимум 2 символа).");
      return;
    }
    setAiGenerating(true);
    setAiError(null);
    const userTurn = { id: `u-${Date.now()}`, role: "user" as const, text };
    setAiTurns((prev) => [...prev, userTurn]);
    setAiPrompt("");
    try {
      const historyPayload: AiMeetingDraftHistoryItem[] = aiTurns.slice(-8).map((t) => ({
        role: t.role,
        text: t.text,
      }));
      const currentDraftPayload = aiResult
        ? {
            title: draftTitle.trim() || aiResult.draft.title,
            description: draftDescription.trim(),
            dateStr: aiResult.draft.dateStr,
            timeStr: aiResult.draft.timeStr,
            durationMinutes: aiResult.draft.durationMinutes,
            participantIds: aiResult.draft.participantIds,
            externalAttendeeEmails: aiResult.draft.externalAttendeeEmails,
            matchedTags: aiResult.draft.matchedTags,
            recurrence: aiResult.draft.recurrence,
            allowExternalGuests: aiResult.draft.allowExternalGuests,
          }
        : null;

      const res = await mobileApi.generateAiMeetingDraft(serverUrl, token, {
        prompt: text,
        timezone: deviceTimezone,
        referenceNowIso: new Date().toISOString(),
        preferFreeSlot: true,
        currentDraft: currentDraftPayload,
        history: historyPayload,
      });
      setAiResult(res);
      setDraftTitle(res.draft.title);
      setDraftDescription(res.draft.description);
      setSelectedStartAt(res.draft.startAt);
      setAiTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: res.reasoning,
          changes: res.changesSummary,
        },
      ]);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Не удалось собрать черновик");
      setAiPrompt(text);
      setAiTurns((prev) => prev.filter((t) => t.id !== userTurn.id));
    } finally {
      setAiGenerating(false);
    }
  };

  const handleConfirmAiDraft = async () => {
    if (!aiResult || !draftTitle.trim()) return;
    setCreatingFromDraft(true);
    setAiError(null);
    try {
      await mobileApi.createScheduledMeeting(serverUrl, token, {
        title: draftTitle.trim(),
        description: draftDescription.trim() || undefined,
        scheduledAt: selectedStartAt || aiResult.draft.startAt,
        durationMinutes: aiResult.draft.durationMinutes,
        timezone: aiResult.draft.timezone || deviceTimezone,
        participantIds: aiResult.draft.participantIds,
        externalAttendeeEmails: aiResult.draft.externalAttendeeEmails,
        allowExternalGuests: aiResult.draft.allowExternalGuests,
        recurrence: aiResult.draft.recurrence ?? undefined,
      });
      setAiModalOpen(false);
      resetAiDraft();
      onMeetingScheduled?.();
      Alert.alert("Встреча запланирована", `«${draftTitle.trim()}» добавлена в календарь.`);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Не удалось создать встречу");
    } finally {
      setCreatingFromDraft(false);
    }
  };

  const handleInstant = async () => {
    setStartingInstant(true);
    try {
      const trimmedTitle = customTitle.trim();
      if (breakoutRoomsEnabled) {
        const label =
          trimmedTitle ||
          `Встреча ${new Date().toLocaleTimeString("ru-RU", {
            hour: "2-digit",
            minute: "2-digit",
          })}`;
        const created = await mobileApi.createMeeting(serverUrl, token, label, {
          breakoutRoomsEnabled,
        });
        onMeetingScheduled?.();
        await onJoinMeeting(created.meeting.id);
      } else {
        await onStartInstantMeeting(trimmedTitle || undefined);
      }
      setCustomTitle("");
    } catch (err) {
      Alert.alert(
        "Ошибка создания встречи",
        err instanceof Error ? err.message : "Не удалось создать встречу",
      );
    } finally {
      setStartingInstant(false);
    }
  };

  const handleJoin = async (id: string) => {
    setBusyId(id);
    try {
      await onJoinMeeting(id);
    } finally {
      setBusyId(null);
    }
  };

  const handleShare = async (meeting: MeetingSummary) => {
    const url = `${serverUrl.replace(/\/+$/, "")}/m/${meeting.inviteSlug}`;
    try {
      await Share.share({
        message: `Присоединяйтесь к встрече «${meeting.title}» в LSM.Comms: ${url}`,
        url,
      });
    } catch {
      // Ignore user cancel
    }
  };

  const handleCreateFromModal = async () => {
    if (creatingScheduled) return;
    const trimmed = modalTitle.trim();
    if (createMode === "scheduled" && !trimmed) {
      setModalError("Укажите название встречи.");
      return;
    }

    let scheduledIso: string | null = null;
    if (createMode === "scheduled") {
      scheduledIso = parseLocalDateTimeToIso(modalDateStr, modalTimeStr);
      if (!scheduledIso) {
        setModalError("Некорректная дата или время (формат ГГГГ-ММ-ДД и ЧЧ:ММ).");
        return;
      }
    }

    const resolvedTitle =
      trimmed ||
      `Встреча ${new Date().toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      })}`;

    setCreatingScheduled(true);
    setModalError(null);
    try {
      const validModerators = moderatorUserIds.filter((id) =>
        selectedParticipantIds.includes(id),
      );
      const created = await mobileApi.createScheduledMeeting(serverUrl, token, {
        title: resolvedTitle,
        description: modalDescription.trim() || undefined,
        scheduledAt: createMode === "now" ? null : scheduledIso,
        durationMinutes: modalDuration,
        timezone: deviceTimezone,
        participantIds: selectedParticipantIds,
        moderatorUserIds: validModerators.length > 0 ? validModerators : undefined,
        allowExternalGuests,
        lobbyEnabled: allowExternalGuests ? lobbyEnabled : false,
        breakoutRoomsEnabled: modalBreakoutRoomsEnabled,
        recordingMode: modalRecordingMode,
        recordingLayout: modalRecordingMode === "audio_video" ? modalRecordingLayout : "smart",
        recordingAccess: modalRecordingAccess,
        recordingAccessUserIds:
          modalRecordingAccess === "selected_users" ? modalRecordingAccessUserIds : [],
        transcriptAccess: modalTranscriptAccess,
        transcriptAccessUserIds:
          modalTranscriptAccess === "selected_users" ? modalTranscriptAccessUserIds : [],
        recurrence:
          createMode === "scheduled" && recurrenceFreq !== "none"
            ? { frequency: recurrenceFreq, interval: 1, endType: "never" }
            : undefined,
        ...(createMode === "now" && selectedParticipantIds.length > 0
          ? { ringParticipants: true }
          : {}),
      });

      setScheduledModalVisible(false);
      setCustomTitle("");
      onMeetingScheduled?.();

      if (createMode === "now") {
        await onJoinMeeting(created.meeting.id);
      } else {
        Alert.alert("Встреча запланирована", `«${created.meeting.title}» добавлена в календарь.`);
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "Не удалось создать встречу");
    } finally {
      setCreatingScheduled(false);
    }
  };

  const upcomingEvents = calendarEvents.slice(0, 5);

  return (
    <View style={styles.container}>
      <View style={styles.topCard}>
        <TextInput
          testID="meetings-title-input"
          style={styles.input}
          placeholder="Название новой встречи (необязательно)"
          placeholderTextColor={colors.textDim}
          value={customTitle}
          onChangeText={setCustomTitle}
        />
        <View style={styles.topActionsRow}>
          <Pressable
            testID="meetings-instant-btn"
            style={({ pressed }) => [
              styles.instantBtn,
              { flex: 1 },
              startingInstant && { opacity: 0.6 },
              pressed && { opacity: 0.72 },
            ]}
            disabled={startingInstant}
            onPress={() => void handleInstant()}
          >
            {startingInstant ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <>
                <Ionicons name="videocam" size={17} color="#fff" />
                <Text style={styles.instantBtnText} numberOfLines={1}>
                  Встреча сейчас
                </Text>
              </>
            )}
          </Pressable>
          <Pressable
            testID="meetings-schedule-btn"
            style={({ pressed }) => [styles.aiDraftBtn, pressed && { opacity: 0.72 }]}
            onPress={() => openScheduledModal("scheduled")}
          >
            <Ionicons name="calendar-outline" size={16} color={colors.primary} />
            <Text style={styles.aiDraftBtnText} numberOfLines={1}>
              Запланировать
            </Text>
          </Pressable>
          <Pressable
            testID="meetings-ai-draft-btn"
            style={({ pressed }) => [
              styles.aiDraftBtn,
              { paddingHorizontal: 11 },
              pressed && { opacity: 0.72 },
            ]}
            onPress={() => {
              setAiError(null);
              setAiModalOpen(true);
            }}
          >
            <Ionicons name="sparkles-outline" size={16} color={colors.primary} />
            <Text style={styles.aiDraftBtnText}>ИИ</Text>
          </Pressable>
        </View>
        <Pressable
          testID="mobile-meetings-special-toggle"
          onPress={() => setSpecialOpen((prev) => !prev)}
          style={({ pressed }) => [
            {
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 10,
              backgroundColor: colors.bg,
              borderWidth: 1,
              borderColor: colors.surfaceBorder,
            },
            pressed && { opacity: 0.72 },
          ]}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
            <Ionicons name="options-outline" size={14} color={colors.primary} />
            <Text style={{ color: colors.textMuted, fontSize: 12 }} numberOfLines={1}>
              Параметры запуска ·{" "}
              <Text style={{ color: colors.text, fontWeight: "600" }}>
                {videoProfile.label}
                {breakoutRoomsEnabled ? " · Залы вкл." : ""}
              </Text>
            </Text>
          </View>
          <Ionicons
            name={specialOpen ? "chevron-up" : "chevron-down"}
            size={15}
            color={colors.textMuted}
          />
        </Pressable>
        {specialOpen && (
          <View style={{ gap: 6 }}>
            <Pressable
              testID="meetings-video-quality-btn"
              onPress={() => setVideoQualityOpen(true)}
              style={({ pressed }) => [
                {
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: 10,
                  backgroundColor: colors.bg,
                  borderWidth: 1,
                  borderColor: colors.surfaceBorder,
                },
                pressed && { opacity: 0.72 },
              ]}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                <Ionicons name="videocam-outline" size={15} color={colors.primary} />
                <Text style={{ color: colors.textMuted, fontSize: 12 }} numberOfLines={1}>
                  Стрим видео:{" "}
                  <Text style={{ color: colors.text, fontWeight: "700" }}>
                    {videoProfile.label} ({videoProfile.resLabel} · {videoProfile.frameRate} fps)
                  </Text>
                </Text>
              </View>
              <Text style={{ color: colors.primary, fontSize: 11.5, fontWeight: "600" }}>
                Настроить
              </Text>
            </Pressable>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                paddingHorizontal: 10,
                paddingVertical: 8,
                borderRadius: 10,
                backgroundColor: colors.bg,
                borderWidth: 1,
                borderColor: colors.surfaceBorder,
              }}
            >
              <Text style={{ color: colors.text, fontSize: 12.5, fontWeight: "500", flex: 1 }}>
                Сессионные залы (разбиение по комнатам)
              </Text>
              <Switch
                testID="mobile-meetings-breakout-switch"
                value={breakoutRoomsEnabled}
                onValueChange={setBreakoutRoomsEnabled}
              />
            </View>
          </View>
        )}
      </View>

      <Modal
        visible={videoQualityOpen}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => setVideoQualityOpen(false)}
      >
        <Pressable
          style={{
            flex: 1,
            backgroundColor: colors.backdrop,
            justifyContent: "flex-end",
          }}
          onPress={() => setVideoQualityOpen(false)}
        >
          <Pressable
            style={{
              backgroundColor: colors.surface,
              borderTopLeftRadius: 20,
              borderTopRightRadius: 20,
              padding: 18,
              maxHeight: "82%",
              borderTopWidth: 1,
              borderColor: colors.surfaceBorder,
            }}
            onPress={() => {}}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 12,
              }}
            >
              <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>
                Качество стриминга перед входом
              </Text>
              <Pressable onPress={() => setVideoQualityOpen(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              <MobileVideoStreamPicker
                config={videoStreamCfg}
                onChange={handleVideoStreamChange}
                testIDPrefix="prejoin-mobile-video"
              />
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      <FlatList
        data={meetings}
        keyExtractor={(m) => m.id}
        refreshing={refreshing}
        onRefresh={onRefresh}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          upcomingEvents.length > 0 ? (
            <View style={styles.calSection}>
              <Text style={styles.sectionTitle}>Ближайшие события календаря</Text>
              {upcomingEvents.map((ev, index) => {
                const eventKey = getCalendarEventKey(ev, index);
                const eventTitle = getCalendarEventTitle(ev);
                const durationMinutes = getCalendarEventDurationMinutes(ev);
                const status = getCalendarEventStatus(ev);
                const meetingId = ev.meetingId ?? ev.meeting?.id ?? null;
                const statusLabel =
                  status === "ended"
                    ? " · Завершена"
                    : status === "cancelled"
                      ? " · Отменена"
                      : "";

                return (
                  <View key={eventKey} style={styles.calRow}>
                    <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.calTitle} numberOfLines={1}>
                        {eventTitle}
                      </Text>
                      <Text style={styles.calTime}>
                        {formatShortDateTime(ev.startAt)} · {durationMinutes} мин{statusLabel}
                      </Text>
                    </View>
                    {meetingId && status !== "ended" && status !== "cancelled" && (
                      <Pressable
                        hitSlop={8}
                        style={({ pressed }) => [styles.calJoinBtn, pressed && { opacity: 0.72 }]}
                        onPress={() => void handleJoin(meetingId)}
                      >
                        <Text style={styles.calJoinText}>Войти</Text>
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </View>
          ) : null
        }
        ListEmptyComponent={
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconCircle}>
              <Ionicons name="videocam-outline" size={28} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>Встреч пока нет</Text>
            <Text style={styles.emptyText}>
              Нажмите «Встреча сейчас» выше, чтобы создать видеокомнату и поделиться ссылкой.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const isEnded = item.status === "ended";
          const isBusy = busyId === item.id;
          return (
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.cardSub}>
                    Код: {item.inviteSlug}
                    {item.scheduledAt ? ` · ${formatShortDateTime(item.scheduledAt)}` : ""}
                  </Text>
                </View>
                <View style={[styles.statusPill, isEnded && styles.statusPillEnded]}>
                  <Text style={[styles.statusText, isEnded && styles.statusTextEnded]}>
                    {isEnded ? "Завершена" : "Активна"}
                  </Text>
                </View>
              </View>

              <View style={styles.cardActions}>
                {!isEnded && (
                  <Pressable
                    testID={`meeting-join-${item.id}`}
                    style={({ pressed }) => [
                      styles.joinBtn,
                      isBusy && { opacity: 0.6 },
                      pressed && { opacity: 0.72 },
                    ]}
                    disabled={isBusy}
                    onPress={() => void handleJoin(item.id)}
                  >
                    <Ionicons name="videocam" size={15} color="#fff" />
                    <Text style={styles.joinBtnText}>
                      {isBusy ? "Вход..." : "Войти"}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  style={({ pressed }) => [styles.secondaryBtn, pressed && { opacity: 0.72 }]}
                  onPress={() => onOpenMeetingChat(item)}
                >
                  <Ionicons name="chatbubble-outline" size={15} color={colors.text} />
                  <Text style={styles.secondaryBtnText}>Чат</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.secondaryBtn, pressed && { opacity: 0.72 }]}
                  onPress={() => void handleShare(item)}
                >
                  <Ionicons name="share-outline" size={15} color={colors.text} />
                  <Text style={styles.secondaryBtnText}>Ссылка</Text>
                </Pressable>
              </View>
            </View>
          );
        }}
      />

      <Modal
        visible={scheduledModalVisible}
        animationType="slide"
        transparent
        statusBarTranslucent
        onRequestClose={() => !creatingScheduled && setScheduledModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={[styles.modalSheet, { maxHeight: "92%" }]}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderTitleRow}>
                <Ionicons name="calendar-outline" size={18} color={colors.primary} />
                <Text style={styles.modalTitle}>Новая встреча</Text>
              </View>
              <Pressable
                hitSlop={8}
                onPress={() => !creatingScheduled && setScheduledModalVisible(false)}
              >
                <Ionicons name="close" size={20} color={colors.textMuted} />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={[
                styles.modalBody,
                { paddingBottom: Math.max(insets.bottom, 12) + 12 },
              ]}
              keyboardShouldPersistTaps="handled"
            >
              {/* Mode toggle: Запланировать / Сейчас */}
              <View style={styles.segmentedRow}>
                <Pressable
                  testID="meeting-modal-mode-scheduled"
                  style={[
                    styles.segmentedBtn,
                    createMode === "scheduled" && styles.segmentedBtnActive,
                  ]}
                  onPress={() => setCreateMode("scheduled")}
                >
                  <Ionicons
                    name="calendar-outline"
                    size={14}
                    color={createMode === "scheduled" ? "#fff" : colors.textMuted}
                  />
                  <Text
                    style={[
                      styles.segmentedText,
                      createMode === "scheduled" && styles.segmentedTextActive,
                    ]}
                  >
                    Запланировать
                  </Text>
                </Pressable>
                <Pressable
                  testID="meeting-modal-mode-instant"
                  style={[styles.segmentedBtn, createMode === "now" && styles.segmentedBtnActive]}
                  onPress={() => setCreateMode("now")}
                >
                  <Ionicons
                    name="videocam-outline"
                    size={14}
                    color={createMode === "now" ? "#fff" : colors.textMuted}
                  />
                  <Text
                    style={[
                      styles.segmentedText,
                      createMode === "now" && styles.segmentedTextActive,
                    ]}
                  >
                    Сейчас
                  </Text>
                </Pressable>
              </View>

              <View style={{ gap: 6 }}>
                <Text style={styles.fieldLabel}>Название</Text>
                <TextInput
                  testID="meeting-modal-title-input"
                  style={styles.input}
                  value={modalTitle}
                  onChangeText={setModalTitle}
                  placeholder={
                    createMode === "now"
                      ? "Название встречи (необязательно)"
                      : "Например: Синк по проекту"
                  }
                  placeholderTextColor={colors.textDim}
                  maxLength={120}
                />
              </View>

              {createMode === "scheduled" && (
                <>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <View style={{ flex: 1, gap: 6 }}>
                      <Text style={styles.fieldLabel}>Дата (ГГГГ-ММ-ДД)</Text>
                      <TextInput
                        testID="meeting-modal-date-input"
                        style={styles.input}
                        value={modalDateStr}
                        onChangeText={setModalDateStr}
                        placeholder="2026-12-12"
                        placeholderTextColor={colors.textDim}
                        autoCapitalize="none"
                      />
                    </View>
                    <View style={{ width: 112, gap: 6 }}>
                      <Text style={styles.fieldLabel}>Время (ЧЧ:ММ)</Text>
                      <TextInput
                        testID="meeting-modal-time-input"
                        style={styles.input}
                        value={modalTimeStr}
                        onChangeText={setModalTimeStr}
                        placeholder="14:00"
                        placeholderTextColor={colors.textDim}
                        autoCapitalize="none"
                      />
                    </View>
                  </View>

                  <View style={{ gap: 6 }}>
                    <Text style={styles.fieldLabel}>Длительность</Text>
                    <View style={styles.slotsRow}>
                      {DURATION_PRESETS.map((preset) => {
                        const active = modalDuration === preset.minutes;
                        return (
                          <Pressable
                            key={preset.minutes}
                            testID={`meeting-modal-duration-${preset.minutes}`}
                            style={[styles.slotChip, active && styles.slotChipActive]}
                            onPress={() => setModalDuration(preset.minutes)}
                          >
                            <Text
                              style={[
                                styles.slotChipText,
                                active && { color: "#fff", fontWeight: "700" },
                              ]}
                            >
                              {preset.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                </>
              )}

              {/* Searchable Participants picker */}
              <View style={{ gap: 6 }}>
                <View style={styles.sectionHeaderInline}>
                  <Text style={styles.fieldLabel}>
                    Участники ({selectedParticipantIds.length})
                  </Text>
                  {createMode === "now" && selectedParticipantIds.length > 0 && (
                    <Text style={{ color: colors.successText, fontSize: 11, fontWeight: "600" }}>
                      Позвоним при запуске
                    </Text>
                  )}
                </View>
                <TextInput
                  testID="meeting-modal-participants-search"
                  style={styles.input}
                  value={participantSearch}
                  onChangeText={setParticipantSearch}
                  placeholder="Поиск сотрудников..."
                  placeholderTextColor={colors.textDim}
                />
                {selectedParticipantIds.length > 0 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 6 }}
                  >
                    {selectedParticipantIds.map((uid) => {
                      const u = availableUsers.find((item) => item.id === uid);
                      if (!u) return null;
                      return (
                        <Pressable
                          key={uid}
                          onPress={() => toggleParticipant(uid)}
                          style={styles.selectedParticipantChip}
                        >
                          <Text style={styles.selectedParticipantChipText} numberOfLines={1}>
                            {u.displayName}
                          </Text>
                          <Ionicons name="close" size={13} color={colors.primary} />
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                )}
                <View style={styles.participantsListBox}>
                  {filteredParticipants.length === 0 ? (
                    <Text style={{ color: colors.textMuted, fontSize: 12, padding: 10 }}>
                      Сотрудники не найдены
                    </Text>
                  ) : (
                    <ScrollView nestedScrollEnabled style={{ maxHeight: 164 }}>
                      {filteredParticipants.slice(0, 30).map((u) => {
                        const selected = selectedParticipantIds.includes(u.id);
                        return (
                          <Pressable
                            key={u.id}
                            onPress={() => toggleParticipant(u.id)}
                            style={({ pressed }) => [
                              styles.participantPickerRow,
                              selected && styles.participantPickerRowSelected,
                              pressed && { opacity: 0.72 },
                            ]}
                          >
                            <MobileUserAvatar
                              serverUrl={serverUrl}
                              displayName={u.displayName}
                              avatarUrl={u.avatarUrl}
                              size={30}
                              fontSize={11}
                            />
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={styles.participantPickerName} numberOfLines={1}>
                                {u.displayName}
                              </Text>
                              {u.email ? (
                                <Text style={styles.participantPickerEmail} numberOfLines={1}>
                                  {u.email}
                                </Text>
                              ) : null}
                            </View>
                            <Ionicons
                              name={selected ? "checkmark-circle" : "ellipse-outline"}
                              size={20}
                              color={selected ? colors.primary : colors.textDim}
                            />
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  )}
                </View>
              </View>

              {/* Collapsible Дополнительные настройки accordion */}
              <View style={styles.advancedAccordion}>
                <Pressable
                  testID="meeting-modal-advanced-toggle"
                  onPress={() => setAdvancedOpen((prev) => !prev)}
                  style={({ pressed }) => [
                    styles.advancedHeaderBtn,
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <View style={{ flex: 1, gap: 5 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Ionicons name="options-outline" size={15} color={colors.primary} />
                      <Text style={styles.advancedHeaderTitle}>Дополнительные настройки</Text>
                    </View>
                    {advancedSummaryChips.length > 0 && (
                      <View style={styles.slotsRow}>
                        {advancedSummaryChips.map((chip) => (
                          <View key={chip} style={styles.summaryChip}>
                            <Text style={styles.summaryChipText}>{chip}</Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                  <Ionicons
                    name={advancedOpen ? "chevron-up" : "chevron-down"}
                    size={18}
                    color={colors.textMuted}
                  />
                </Pressable>

                {advancedOpen && (
                  <View style={styles.advancedBody}>
                    <View style={{ gap: 6 }}>
                      <Text style={styles.fieldLabel}>Описание / повестка</Text>
                      <TextInput
                        testID="meeting-modal-description-input"
                        style={[styles.input, { minHeight: 62, textAlignVertical: "top" }]}
                        multiline
                        value={modalDescription}
                        onChangeText={setModalDescription}
                        placeholder="Темы, ссылки или заметки к встрече"
                        placeholderTextColor={colors.textDim}
                        maxLength={2000}
                      />
                    </View>

                    {createMode === "scheduled" && (
                      <View style={{ gap: 6 }}>
                        <Text style={styles.fieldLabel}>Повторение</Text>
                        <View style={styles.slotsRow}>
                          {RECURRENCE_OPTIONS.map((opt) => {
                            const active = recurrenceFreq === opt.value;
                            return (
                              <Pressable
                                key={opt.value}
                                style={[styles.slotChip, active && styles.slotChipActive]}
                                onPress={() => setRecurrenceFreq(opt.value)}
                              >
                                <Text
                                  style={[
                                    styles.slotChipText,
                                    active && { color: "#fff", fontWeight: "700" },
                                  ]}
                                >
                                  {opt.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    )}

                    {/* Безопасность */}
                    <View style={styles.advancedSubCard}>
                      <Text style={styles.advancedSubTitle}>Безопасность</Text>
                      <View style={styles.switchRow}>
                        <Text style={styles.switchLabel}>Разрешить внешних гостей</Text>
                        <Switch
                          value={allowExternalGuests}
                          onValueChange={(next) => {
                            setAllowExternalGuests(next);
                            if (!next) setLobbyEnabled(false);
                          }}
                        />
                      </View>
                      <View style={styles.switchRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.switchLabel}>Комната ожидания (лобби)</Text>
                          {!allowExternalGuests && (
                            <Text style={{ color: colors.textDim, fontSize: 11 }}>
                              Доступно только при включённых гостях
                            </Text>
                          )}
                        </View>
                        <Switch
                          value={allowExternalGuests ? lobbyEnabled : false}
                          disabled={!allowExternalGuests}
                          onValueChange={setLobbyEnabled}
                        />
                      </View>
                      {selectedParticipantIds.length > 0 && (
                        <View style={{ gap: 6, marginTop: 2 }}>
                          <Text style={styles.fieldLabel}>Со-модераторы встречи</Text>
                          <View style={styles.slotsRow}>
                            {selectedParticipantIds.map((uid) => {
                              const u = availableUsers.find((item) => item.id === uid);
                              if (!u) return null;
                              const isMod = moderatorUserIds.includes(uid);
                              return (
                                <Pressable
                                  key={uid}
                                  style={[styles.slotChip, isMod && styles.slotChipActive]}
                                  onPress={() => toggleModerator(uid)}
                                >
                                  <Text
                                    style={[
                                      styles.slotChipText,
                                      isMod && { color: "#fff", fontWeight: "700" },
                                    ]}
                                  >
                                    {isMod ? "★ " : ""}
                                    {u.displayName}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        </View>
                      )}
                    </View>

                    {/* Запись и доступ */}
                    <View style={styles.advancedSubCard}>
                      <Text style={styles.advancedSubTitle}>Запись и доступ</Text>
                      <View style={{ gap: 6 }}>
                        <Text style={styles.fieldLabel}>Формат записи</Text>
                        <View style={styles.slotsRow}>
                          <Pressable
                            style={[
                              styles.slotChip,
                              modalRecordingMode === "audio_video" && styles.slotChipActive,
                            ]}
                            onPress={() => setModalRecordingMode("audio_video")}
                          >
                            <Text
                              style={[
                                styles.slotChipText,
                                modalRecordingMode === "audio_video" && {
                                  color: "#fff",
                                  fontWeight: "700",
                                },
                              ]}
                            >
                              Видео + звук
                            </Text>
                          </Pressable>
                          <Pressable
                            style={[
                              styles.slotChip,
                              modalRecordingMode === "audio_only" && styles.slotChipActive,
                            ]}
                            onPress={() => setModalRecordingMode("audio_only")}
                          >
                            <Text
                              style={[
                                styles.slotChipText,
                                modalRecordingMode === "audio_only" && {
                                  color: "#fff",
                                  fontWeight: "700",
                                },
                              ]}
                            >
                              Только аудио
                            </Text>
                          </Pressable>
                        </View>
                      </View>

                      {modalRecordingMode === "audio_video" && (
                        <View style={{ gap: 6 }}>
                          <Text style={styles.fieldLabel}>Раскладка видеозаписи</Text>
                          <View style={styles.slotsRow}>
                            <Pressable
                              style={[
                                styles.slotChip,
                                modalRecordingLayout === "smart" && styles.slotChipActive,
                              ]}
                              onPress={() => setModalRecordingLayout("smart")}
                            >
                              <Text
                                style={[
                                  styles.slotChipText,
                                  modalRecordingLayout === "smart" && {
                                    color: "#fff",
                                    fontWeight: "700",
                                  },
                                ]}
                              >
                                Сетка + экран
                              </Text>
                            </Pressable>
                            <Pressable
                              style={[
                                styles.slotChip,
                                modalRecordingLayout === "speaker" && styles.slotChipActive,
                              ]}
                              onPress={() => setModalRecordingLayout("speaker")}
                            >
                              <Text
                                style={[
                                  styles.slotChipText,
                                  modalRecordingLayout === "speaker" && {
                                    color: "#fff",
                                    fontWeight: "700",
                                  },
                                ]}
                              >
                                Активный докладчик
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      )}

                      <View style={{ gap: 6 }}>
                        <Text style={styles.fieldLabel}>Доступ к записи</Text>
                        <View style={styles.slotsRow}>
                          {ACCESS_POLICY_OPTIONS.map((opt) => {
                            const active = modalRecordingAccess === opt.value;
                            return (
                              <Pressable
                                key={`rec-${opt.value}`}
                                style={[styles.slotChip, active && styles.slotChipActive]}
                                onPress={() => setModalRecordingAccess(opt.value)}
                              >
                                <Text
                                  style={[
                                    styles.slotChipText,
                                    active && { color: "#fff", fontWeight: "700" },
                                  ]}
                                >
                                  {opt.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                        {modalRecordingAccess === "selected_users" && availableUsers.length > 0 && (
                          <View style={styles.slotsRow}>
                            {availableUsers.slice(0, 20).map((u) => {
                              const picked = modalRecordingAccessUserIds.includes(u.id);
                              return (
                                <Pressable
                                  key={`rec-u-${u.id}`}
                                  style={[styles.slotChip, picked && styles.slotChipActive]}
                                  onPress={() => toggleAccessUserId("recording", u.id)}
                                >
                                  <Text
                                    style={[
                                      styles.slotChipText,
                                      picked && { color: "#fff", fontWeight: "700" },
                                    ]}
                                  >
                                    {u.displayName}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        )}
                      </View>

                      <View style={{ gap: 6 }}>
                        <Text style={styles.fieldLabel}>Доступ к транскрибации</Text>
                        <View style={styles.slotsRow}>
                          {ACCESS_POLICY_OPTIONS.map((opt) => {
                            const active = modalTranscriptAccess === opt.value;
                            return (
                              <Pressable
                                key={`tr-${opt.value}`}
                                style={[styles.slotChip, active && styles.slotChipActive]}
                                onPress={() => setModalTranscriptAccess(opt.value)}
                              >
                                <Text
                                  style={[
                                    styles.slotChipText,
                                    active && { color: "#fff", fontWeight: "700" },
                                  ]}
                                >
                                  {opt.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                        {modalTranscriptAccess === "selected_users" && availableUsers.length > 0 && (
                          <View style={styles.slotsRow}>
                            {availableUsers.slice(0, 20).map((u) => {
                              const picked = modalTranscriptAccessUserIds.includes(u.id);
                              return (
                                <Pressable
                                  key={`tr-u-${u.id}`}
                                  style={[styles.slotChip, picked && styles.slotChipActive]}
                                  onPress={() => toggleAccessUserId("transcript", u.id)}
                                >
                                  <Text
                                    style={[
                                      styles.slotChipText,
                                      picked && { color: "#fff", fontWeight: "700" },
                                    ]}
                                  >
                                    {u.displayName}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        )}
                      </View>
                    </View>

                    {/* Сессионные залы */}
                    <View style={styles.advancedSubCard}>
                      <View style={styles.switchRow}>
                        <Text style={styles.switchLabel}>Сессионные залы</Text>
                        <Switch
                          value={modalBreakoutRoomsEnabled}
                          onValueChange={setModalBreakoutRoomsEnabled}
                        />
                      </View>
                    </View>
                  </View>
                )}
              </View>

              {modalError && <Text style={styles.errorText}>{modalError}</Text>}

              <Pressable
                testID="meeting-modal-submit-btn"
                style={({ pressed }) => [
                  styles.instantBtn,
                  { marginTop: 4 },
                  creatingScheduled && { opacity: 0.6 },
                  pressed && { opacity: 0.75 },
                ]}
                disabled={creatingScheduled}
                onPress={() => void handleCreateFromModal()}
              >
                {creatingScheduled ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <>
                    <Ionicons
                      name={createMode === "now" ? "videocam" : "calendar-outline"}
                      size={16}
                      color="#fff"
                    />
                    <Text style={styles.instantBtnText}>Создать встречу</Text>
                  </>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={aiModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => !creatingFromDraft && setAiModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderTitleRow}>
                <Ionicons name="sparkles-outline" size={18} color={colors.primary} />
                <Text style={styles.modalTitle}>Создать встречу с ИИ</Text>
              </View>
              <View style={styles.modalHeaderTitleRow}>
                {aiResult && (
                  <Pressable
                    hitSlop={8}
                    disabled={aiGenerating || creatingFromDraft}
                    onPress={resetAiDraft}
                    style={styles.resetPill}
                  >
                    <Text style={styles.resetPillText}>Заново</Text>
                  </Pressable>
                )}
                <Pressable
                  hitSlop={8}
                  onPress={() => !creatingFromDraft && setAiModalOpen(false)}
                >
                  <Ionicons name="close" size={20} color={colors.textMuted} />
                </Pressable>
              </View>
            </View>

            <ScrollView contentContainerStyle={styles.modalBody} keyboardShouldPersistTaps="handled">
              {!aiResult ? (
                <Text style={styles.modalHint}>
                  Опишите встречу текстом или голосовой диктовкой — проверим занятость и подберём
                  свободный слот. После этого можно вносить правки.
                </Text>
              ) : (
                <View style={styles.turnsList}>
                  {aiTurns.map((t) => (
                    <View
                      key={t.id}
                      style={[
                        styles.turnBubble,
                        t.role === "user" ? styles.turnBubbleUser : styles.turnBubbleAssistant,
                      ]}
                    >
                      <Text
                        style={[
                          styles.turnText,
                          t.role === "user" && { color: "#fff" },
                        ]}
                      >
                        {t.text}
                      </Text>
                      {t.changes && t.changes.length > 0 && (
                        <Text style={styles.turnChanges}>{t.changes.join(" · ")}</Text>
                      )}
                    </View>
                  ))}
                </View>
              )}

              <TextInput
                testID="mobile-ai-draft-prompt"
                style={[styles.input, styles.multilineInput]}
                multiline
                placeholder={
                  aiResult
                    ? "Попросите правку: «добавь ещё Елену и найди слот после среды»"
                    : "Например: Завтра в 15:00 с Дмитрием и Еленой на 45 мин — синк по релизу"
                }
                placeholderTextColor={colors.textDim}
                value={aiPrompt}
                onChangeText={setAiPrompt}
              />

              {aiResult && (
                <View style={styles.slotsRow}>
                  {["Другой слот", "Найти слот после среды", "На 30 мин"].map((chip) => (
                    <Pressable
                      key={chip}
                      disabled={aiGenerating || creatingFromDraft}
                      style={styles.slotChip}
                      onPress={() => void handleGenerateAiDraft(chip)}
                    >
                      <Text style={styles.slotChipText}>{chip}</Text>
                    </Pressable>
                  ))}
                </View>
              )}

              <Pressable
                testID="mobile-ai-draft-generate-btn"
                style={({ pressed }) => [
                  styles.instantBtn,
                  (aiGenerating || aiPrompt.trim().length < 2) && { opacity: 0.55 },
                  pressed && { opacity: 0.75 },
                ]}
                disabled={aiGenerating || aiPrompt.trim().length < 2}
                onPress={() => void handleGenerateAiDraft()}
              >
                {aiGenerating ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <>
                    <Ionicons name="sparkles" size={16} color="#fff" />
                    <Text style={styles.instantBtnText}>
                      {aiResult ? "Применить правку" : "Собрать черновик"}
                    </Text>
                  </>
                )}
              </Pressable>

              {aiError && <Text style={styles.errorText}>{aiError}</Text>}

              {aiResult && (
                <View style={styles.draftCard}>
                  <Text style={styles.draftReasoning}>{aiResult.reasoning}</Text>

                  <Text style={styles.fieldLabel}>Название</Text>
                  <TextInput
                    style={styles.input}
                    value={draftTitle}
                    onChangeText={setDraftTitle}
                    placeholder="Название встречи"
                    placeholderTextColor={colors.textDim}
                  />

                  <Text style={styles.fieldLabel}>Повестка</Text>
                  <TextInput
                    style={[styles.input, { minHeight: 56 }]}
                    multiline
                    value={draftDescription}
                    onChangeText={setDraftDescription}
                    placeholder="Описание / повестка"
                    placeholderTextColor={colors.textDim}
                  />

                  <Text style={styles.fieldLabel}>
                    Время: {formatShortDateTime(selectedStartAt || aiResult.draft.startAt)} ·{" "}
                    {aiResult.draft.durationMinutes} мин
                  </Text>

                  {aiResult.availability && aiResult.availability.attendees.length > 0 && (
                    <View style={styles.attendeeList}>
                      <Text style={styles.fieldLabel}>
                        Участники ({aiResult.availability.attendees.length})
                      </Text>
                      {aiResult.availability.attendees.map((att) => (
                        <View key={att.key} style={styles.attendeeRow}>
                          <Text style={styles.attendeeName} numberOfLines={1}>
                            {att.displayName}
                            {att.isOrganizer ? " (Вы)" : ""}
                          </Text>
                          <Text
                            style={[
                              styles.attendeeStatus,
                              att.selectedSlotStatus === "free"
                                ? { color: colors.successText }
                                : { color: colors.danger },
                            ]}
                          >
                            {att.selectedSlotStatus === "free"
                              ? "Свободен"
                              : att.selectedSlotStatus === "tentative"
                                ? "Возможно"
                                : "Занят"}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}

                  {(() => {
                    const slots =
                      aiResult.candidateSlots && aiResult.candidateSlots.length > 0
                        ? aiResult.candidateSlots
                        : (aiResult.availability?.suggestedSlots ?? []);
                    if (slots.length === 0) return null;
                    return (
                      <View style={{ gap: 6 }}>
                        <Text style={styles.fieldLabel}>Свободные слоты</Text>
                        <View style={styles.slotsRow}>
                          {slots.slice(0, 6).map((slot) => {
                            const active = selectedStartAt === slot.startAt;
                            return (
                              <Pressable
                                key={slot.startAt}
                                style={[styles.slotChip, active && styles.slotChipActive]}
                                onPress={() => setSelectedStartAt(slot.startAt)}
                              >
                                <Text
                                  style={[
                                    styles.slotChipText,
                                    active && { color: "#fff", fontWeight: "700" },
                                  ]}
                                >
                                  {formatShortDateTime(slot.startAt)} ({slot.availableCount}/
                                  {slot.totalCount})
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })()}

                  <Pressable
                    testID="mobile-ai-draft-confirm-btn"
                    style={({ pressed }) => [
                      styles.instantBtn,
                      { marginTop: 4 },
                      (creatingFromDraft || !draftTitle.trim()) && { opacity: 0.55 },
                      pressed && { opacity: 0.75 },
                    ]}
                    disabled={creatingFromDraft || !draftTitle.trim()}
                    onPress={() => void handleConfirmAiDraft()}
                  >
                    {creatingFromDraft ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <>
                        <Ionicons name="calendar-outline" size={16} color="#fff" />
                        <Text style={styles.instantBtnText}>Создать встречу</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (colors: ThemePalette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    topCard: {
      padding: 12,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
      gap: 8,
    },
    input: {
      backgroundColor: colors.surfaceAlt,
      color: colors.text,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 13,
    },
    instantBtn: {
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingVertical: 11,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    instantBtnText: { color: "#fff", fontWeight: "700", fontSize: 14 },
    listContent: { padding: 12, gap: 10 },
    calSection: {
      backgroundColor: colors.surface,
      borderRadius: 14,
      padding: 12,
      marginBottom: 8,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      gap: 8,
    },
    sectionTitle: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
    calRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    calTitle: { color: colors.text, fontSize: 13, fontWeight: "600" },
    calTime: { color: colors.textMuted, fontSize: 11 },
    calJoinBtn: {
      backgroundColor: colors.primary,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    calJoinText: { color: "#fff", fontSize: 11, fontWeight: "600" },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 14,
      padding: 13,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      gap: 10,
    },
    cardTop: { flexDirection: "row", alignItems: "center", gap: 8 },
    cardTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
    cardSub: { color: colors.textMuted, fontSize: 11, marginTop: 2 },
    statusPill: {
      backgroundColor: colors.successSurface,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    statusPillEnded: { backgroundColor: colors.chipBg },
    statusText: { color: colors.successText, fontSize: 10, fontWeight: "600" },
    statusTextEnded: { color: colors.textMuted },
    cardActions: { flexDirection: "row", gap: 8 },
    joinBtn: {
      flex: 1,
      backgroundColor: colors.primary,
      borderRadius: 9,
      paddingVertical: 8,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    joinBtnText: { color: "#fff", fontSize: 13, fontWeight: "600" },
    secondaryBtn: {
      backgroundColor: colors.surfaceAlt,
      borderRadius: 9,
      paddingHorizontal: 12,
      paddingVertical: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
    },
    secondaryBtnText: { color: colors.text, fontSize: 12, fontWeight: "500" },
    emptyCard: {
      marginTop: 40,
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 24,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      alignItems: "center",
      gap: 10,
    },
    emptyIconCircle: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: colors.primarySurface,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 2,
    },
    emptyTitle: { color: colors.text, fontSize: 16, fontWeight: "700", textAlign: "center" },
    emptyText: {
      color: colors.textMuted,
      fontSize: 13,
      textAlign: "center",
      lineHeight: 18,
    },
    topActionsRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    aiDraftBtn: {
      backgroundColor: colors.surfaceAlt,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      borderRadius: 10,
      paddingHorizontal: 13,
      paddingVertical: 11,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    aiDraftBtnText: { color: colors.text, fontWeight: "600", fontSize: 13 },
    modalBackdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.62)",
      justifyContent: "flex-end",
    },
    modalSheet: {
      maxHeight: "88%",
      backgroundColor: colors.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      overflow: "hidden",
    },
    modalHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    modalHeaderTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    modalTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
    modalBody: { padding: 16, gap: 12 },
    modalHint: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
    multilineInput: { minHeight: 72, textAlignVertical: "top" },
    errorText: { color: colors.danger, fontSize: 12 },
    draftCard: {
      backgroundColor: colors.bg,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      padding: 12,
      gap: 8,
    },
    draftReasoning: { color: colors.successText, fontSize: 12, fontWeight: "600" },
    fieldLabel: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
    attendeeList: { gap: 4 },
    attendeeRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    attendeeName: { flex: 1, color: colors.text, fontSize: 12 },
    attendeeStatus: { fontSize: 11, fontWeight: "600" },
    slotsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    slotChip: {
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      backgroundColor: colors.surfaceAlt,
      paddingHorizontal: 9,
      paddingVertical: 6,
    },
    slotChipActive: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    slotChipText: { color: colors.text, fontSize: 11 },
    resetPill: {
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      backgroundColor: colors.surfaceAlt,
      paddingHorizontal: 9,
      paddingVertical: 4,
    },
    resetPillText: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
    turnsList: { gap: 6 },
    turnBubble: {
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 7,
      gap: 3,
    },
    turnBubbleUser: {
      backgroundColor: colors.primary,
      alignSelf: "flex-end",
      maxWidth: "88%",
    },
    turnBubbleAssistant: {
      backgroundColor: colors.bg,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      alignSelf: "flex-start",
      maxWidth: "94%",
    },
    turnText: { color: colors.text, fontSize: 12, lineHeight: 16 },
    turnChanges: { color: colors.textMuted, fontSize: 10 },
    segmentedRow: {
      flexDirection: "row",
      backgroundColor: colors.bg,
      borderRadius: 10,
      padding: 3,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      gap: 4,
    },
    segmentedBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 8,
      borderRadius: 8,
    },
    segmentedBtnActive: {
      backgroundColor: colors.primary,
    },
    segmentedText: { color: colors.textMuted, fontSize: 12.5, fontWeight: "600" },
    segmentedTextActive: { color: "#fff", fontWeight: "700" },
    sectionHeaderInline: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    selectedParticipantChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.primarySurface,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    selectedParticipantChipText: { color: colors.primary, fontSize: 11.5, fontWeight: "600", maxWidth: 140 },
    participantsListBox: {
      backgroundColor: colors.bg,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      overflow: "hidden",
    },
    participantPickerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.rowSeparator,
    },
    participantPickerRowSelected: {
      backgroundColor: colors.primarySurface,
    },
    participantPickerName: { color: colors.text, fontSize: 13, fontWeight: "600" },
    participantPickerEmail: { color: colors.textMuted, fontSize: 11 },
    advancedAccordion: {
      backgroundColor: colors.bg,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      overflow: "hidden",
    },
    advancedHeaderBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    advancedHeaderTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
    summaryChip: {
      backgroundColor: colors.primarySurface,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    summaryChipText: { color: colors.primary, fontSize: 10.5, fontWeight: "600" },
    advancedBody: {
      padding: 12,
      paddingTop: 4,
      gap: 10,
      borderTopWidth: 1,
      borderTopColor: colors.surfaceBorder,
    },
    advancedSubCard: {
      backgroundColor: colors.surface,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      padding: 10,
      gap: 8,
    },
    advancedSubTitle: { color: colors.text, fontSize: 12.5, fontWeight: "700" },
    switchRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    switchLabel: { color: colors.text, fontSize: 12.5, fontWeight: "500", flex: 1 },
  });
