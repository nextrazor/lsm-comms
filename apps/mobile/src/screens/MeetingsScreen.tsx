import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, FlatList, Pressable, Share, Text, View } from "react-native";
import { mobileApi } from "../api";
import { MobileUserAvatar } from "../components/MobileUserAvatar";
import { MobileVideoStreamPicker } from "../components/MobileVideoStreamPicker";
import { getVideoStreamConfig, saveVideoStreamConfig } from "../storage";
import { formatShortDateTime, useAppTheme } from "../theme";
import type {
  AiMeetingDraftHistoryItem,
  AiMeetingDraftResponseDTO,
  CalendarEventDTO,
  MeetingAccessPolicy,
  MeetingSummary,
  PublicUser,
} from "../types";
import {
  Btn,
  ChipGroup,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  FormField,
  formatDateInput,
  formatTimeInput,
  ModalSheet,
  PERF_FLATLIST_PROPS,
  SearchBar,
  SegmentedTabs,
  SwitchRow,
} from "../ui";
import {
  DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  type MobileVideoStreamConfig,
  resolveMobileVideoProfile,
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
  { id: "15", label: "15м", minutes: 15 },
  { id: "30", label: "30м", minutes: 30 },
  { id: "45", label: "45м", minutes: 45 },
  { id: "60", label: "1ч", minutes: 60 },
  { id: "90", label: "1.5ч", minutes: 90 },
  { id: "120", label: "2ч", minutes: 120 },
] as const;

const RECURRENCE_OPTIONS: ReadonlyArray<{
  id: "none" | "daily" | "weekdays" | "weekly" | "monthly";
  label: string;
}> = [
  { id: "none", label: "Не повторять" },
  { id: "daily", label: "Ежедневно" },
  { id: "weekdays", label: "По будням" },
  { id: "weekly", label: "Еженедельно" },
  { id: "monthly", label: "Ежемесячно" },
];

const ACCESS_POLICIES: ReadonlyArray<{
  id: MeetingAccessPolicy;
  label: string;
  shortLabel: string;
}> = [
  { id: "participants", label: "Участники встречи", shortLabel: "Участники" },
  { id: "organizer_only", label: "Только организатор", shortLabel: "Организатор" },
  { id: "all_employees", label: "Все сотрудники", shortLabel: "Все" },
  { id: "selected_users", label: "Выбранные", shortLabel: "Выбранные" },
];

const getDefaultSlot = () =>
  new Date(Math.ceil((Date.now() + 300_000) / (30 * 60_000)) * (30 * 60_000));

function parseDateTimeIso(dateStr: string, timeStr: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const tm = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!dm || !tm) return null;
  const [y, mo, d, h, mi] = [
    Number(dm[1]),
    Number(dm[2]),
    Number(dm[3]),
    Number(tm[1]),
    Number(tm[2]),
  ];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const dt = new Date(y, mo - 1, d, h, mi, 0, 0);
  return Number.isFinite(dt.getTime()) &&
    dt.getFullYear() === y &&
    dt.getMonth() === mo - 1 &&
    dt.getDate() === d
    ? dt.toISOString()
    : null;
}

const calDuration = (ev: CalendarEventDTO) => {
  const raw = ev.effectiveDurationMinutes ?? ev.durationMinutes ?? ev.meeting?.durationMinutes;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  const diff = Date.parse(ev.endAt) - Date.parse(ev.startAt);
  return Number.isFinite(diff) && diff > 0 ? Math.max(1, Math.round(diff / 60_000)) : 30;
};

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
  const { colors } = useAppTheme();
  const s = useStyles();
  const deviceTz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);

  const [customTitle, setCustomTitle] = useState("");
  const [startingInstant, setStartingInstant] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [specialOpen, setSpecialOpen] = useState(false);
  const [videoQualityOpen, setVideoQualityOpen] = useState(false);
  const [videoStreamCfg, setVideoStreamCfg] = useState<MobileVideoStreamConfig>(
    DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  );
  const [breakoutRoomsEnabled, setBreakoutRoomsEnabled] = useState(false);

  const [schedOpen, setSchedOpen] = useState(false);
  const [createMode, setCreateMode] = useState<"scheduled" | "now">("scheduled");
  const [modalTitle, setModalTitle] = useState("");
  const [modalDateStr, setModalDateStr] = useState(() => formatDateInput(getDefaultSlot()));
  const [modalTimeStr, setModalTimeStr] = useState(() => formatTimeInput(getDefaultSlot()));
  const [modalDuration, setModalDuration] = useState(30);
  const [participantSearch, setParticipantSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [moderatorIds, setModeratorIds] = useState<string[]>([]);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [modalDesc, setModalDesc] = useState("");
  const [recurrenceFreq, setRecurrenceFreq] = useState<
    "none" | "daily" | "weekdays" | "weekly" | "monthly"
  >("none");
  const [allowGuests, setAllowGuests] = useState(true);
  const [lobbyEnabled, setLobbyEnabled] = useState(false);
  const [recMode, setRecMode] = useState<"audio_video" | "audio_only">("audio_video");
  const [recLayout, setRecLayout] = useState<"smart" | "speaker">("smart");
  const [recAccess, setRecAccess] = useState<MeetingAccessPolicy>("participants");
  const [recUsers, setRecUsers] = useState<string[]>([]);
  const [trAccess, setTrAccess] = useState<MeetingAccessPolicy>("participants");
  const [trUsers, setTrUsers] = useState<string[]>([]);
  const [modalBreakouts, setModalBreakouts] = useState(false);
  const [creatingSched, setCreatingSched] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [fallbackUsers, setFallbackUsers] = useState<PublicUser[]>([]);

  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<AiMeetingDraftResponseDTO | null>(null);
  const [aiTurns, setAiTurns] = useState<
    Array<{ id: string; role: "user" | "assistant"; text: string; changes?: string[] }>
  >([]);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDesc, setDraftDesc] = useState("");
  const [selectedStartAt, setSelectedStartAt] = useState("");
  const [creatingDraft, setCreatingDraft] = useState(false);

  useEffect(() => {
    void getVideoStreamConfig().then(setVideoStreamCfg);
  }, []);
  useEffect(() => {
    if (!schedOpen || users.length > 0) return;
    let active = true;
    void mobileApi
      .listUsers(serverUrl, token)
      .then((r) => {
        if (active) setFallbackUsers(r.users);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [schedOpen, serverUrl, token, users.length]);

  const availableUsers = useMemo(
    () =>
      (users.length > 0 ? users : fallbackUsers).filter(
        (u) => u.id !== currentUserId && u.role !== "ai_agent" && u.role !== "guest",
      ),
    [currentUserId, fallbackUsers, users],
  );
  const filteredParticipants = useMemo(() => {
    const q = participantSearch.trim().toLowerCase();
    return q
      ? availableUsers.filter((u) =>
          `${u.displayName} ${u.email ?? ""} ${(u.tags ?? []).join(" ")}`.toLowerCase().includes(q),
        )
      : availableUsers;
  }, [availableUsers, participantSearch]);
  const videoProfile = useMemo(() => resolveMobileVideoProfile(videoStreamCfg), [videoStreamCfg]);

  const toggleArr = (setter: React.Dispatch<React.SetStateAction<string[]>>, id: string) =>
    setter((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const openSchedModal = (mode: "scheduled" | "now" = "scheduled") => {
    const slot = getDefaultSlot();
    setCreateMode(mode);
    setModalTitle(customTitle.trim());
    setModalDateStr(formatDateInput(slot));
    setModalTimeStr(formatTimeInput(slot));
    setModalDuration(30);
    setParticipantSearch("");
    setSelectedIds([]);
    setModeratorIds([]);
    setAdvancedOpen(false);
    setModalDesc("");
    setRecurrenceFreq("none");
    setAllowGuests(true);
    setLobbyEnabled(false);
    setRecMode("audio_video");
    setRecLayout("smart");
    setRecAccess("participants");
    setRecUsers([]);
    setTrAccess("participants");
    setTrUsers([]);
    setModalBreakouts(breakoutRoomsEnabled);
    setModalError(null);
    setSchedOpen(true);
  };

  const advChips = useMemo(() => {
    const c: string[] = [];
    if (modalDesc.trim()) c.push("Повестка");
    if (createMode === "scheduled" && recurrenceFreq !== "none") {
      const l = RECURRENCE_OPTIONS.find((r) => r.id === recurrenceFreq)?.label;
      if (l) c.push(l);
    }
    if (!allowGuests) c.push("Без гостей");
    if (allowGuests && lobbyEnabled) c.push("Лобби");
    if (moderatorIds.length > 0) c.push(`Модераторы: ${moderatorIds.length}`);
    if (recMode === "audio_only") c.push("Запись: аудио");
    else if (recLayout === "speaker") c.push("Запись: спикер");
    if (recAccess !== "participants")
      c.push(`Доступ к записи: ${ACCESS_POLICIES.find((o) => o.id === recAccess)?.shortLabel}`);
    if (trAccess !== "participants")
      c.push(`Транскрипт: ${ACCESS_POLICIES.find((o) => o.id === trAccess)?.shortLabel}`);
    if (modalBreakouts) c.push("Залы");
    return c;
  }, [
    allowGuests,
    createMode,
    lobbyEnabled,
    modalBreakouts,
    modalDesc,
    recAccess,
    recLayout,
    recMode,
    trAccess,
    moderatorIds.length,
    recurrenceFreq,
  ]);

  const resetAiDraft = () => {
    setAiResult(null);
    setAiTurns([]);
    setAiPrompt("");
    setDraftTitle("");
    setDraftDesc("");
    setSelectedStartAt("");
    setAiError(null);
  };

  const handleGenerateAiDraft = async (overrideText?: string) => {
    const text = (overrideText ?? aiPrompt).trim();
    if (text.length < 2) return setAiError("Опишите встречу или правку (минимум 2 символа).");
    setAiGenerating(true);
    setAiError(null);
    const userTurn = { id: `u-${Date.now()}`, role: "user" as const, text };
    setAiTurns((p) => [...p, userTurn]);
    setAiPrompt("");
    try {
      const history: AiMeetingDraftHistoryItem[] = aiTurns
        .slice(-8)
        .map((t) => ({ role: t.role, text: t.text }));
      const currentDraft = aiResult
        ? {
            title: draftTitle.trim() || aiResult.draft.title,
            description: draftDesc.trim(),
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
        timezone: deviceTz,
        referenceNowIso: new Date().toISOString(),
        preferFreeSlot: true,
        currentDraft,
        history,
      });
      setAiResult(res);
      setDraftTitle(res.draft.title);
      setDraftDesc(res.draft.description);
      setSelectedStartAt(res.draft.startAt);
      setAiTurns((p) => [
        ...p,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: res.reasoning,
          changes: res.changesSummary,
        },
      ]);
    } catch (e) {
      setAiError(e instanceof Error ? e.message : "Не удалось собрать черновик");
      setAiPrompt(text);
      setAiTurns((p) => p.filter((t) => t.id !== userTurn.id));
    } finally {
      setAiGenerating(false);
    }
  };

  const handleConfirmAiDraft = async () => {
    if (!aiResult || !draftTitle.trim()) return;
    setCreatingDraft(true);
    setAiError(null);
    try {
      await mobileApi.createScheduledMeeting(serverUrl, token, {
        title: draftTitle.trim(),
        description: draftDesc.trim() || undefined,
        scheduledAt: selectedStartAt || aiResult.draft.startAt,
        durationMinutes: aiResult.draft.durationMinutes,
        timezone: aiResult.draft.timezone || deviceTz,
        participantIds: aiResult.draft.participantIds,
        externalAttendeeEmails: aiResult.draft.externalAttendeeEmails,
        allowExternalGuests: aiResult.draft.allowExternalGuests,
        recurrence: aiResult.draft.recurrence ?? undefined,
      });
      setAiModalOpen(false);
      resetAiDraft();
      onMeetingScheduled?.();
      Alert.alert("Встреча запланирована", `«${draftTitle.trim()}» добавлена в календарь.`);
    } catch (e) {
      setAiError(e instanceof Error ? e.message : "Не удалось создать встречу");
    } finally {
      setCreatingDraft(false);
    }
  };

  const handleInstant = async () => {
    setStartingInstant(true);
    try {
      const t = customTitle.trim();
      if (breakoutRoomsEnabled) {
        const label =
          t ||
          `Встреча ${new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
        const created = await mobileApi.createMeeting(serverUrl, token, label, {
          breakoutRoomsEnabled,
        });
        onMeetingScheduled?.();
        await onJoinMeeting(created.meeting.id);
      } else {
        await onStartInstantMeeting(t || undefined);
      }
      setCustomTitle("");
    } catch (e) {
      Alert.alert(
        "Ошибка создания встречи",
        e instanceof Error ? e.message : "Не удалось создать встречу",
      );
    } finally {
      setStartingInstant(false);
    }
  };

  const handleJoin = useCallback(
    async (id: string) => {
      setBusyId(id);
      try {
        await onJoinMeeting(id);
      } finally {
        setBusyId(null);
      }
    },
    [onJoinMeeting],
  );

  const handleShare = useCallback(
    async (m: MeetingSummary) => {
      const url = `${serverUrl.replace(/\/+$/, "")}/m/${m.inviteSlug}`;
      try {
        await Share.share({
          message: `Присоединяйтесь к встрече «${m.title}» в LSM.Comms: ${url}`,
          url,
        });
      } catch {
        /* cancel */
      }
    },
    [serverUrl],
  );

  const handleCreateFromModal = async () => {
    if (creatingSched) return;
    const trimmed = modalTitle.trim();
    if (createMode === "scheduled" && !trimmed) return setModalError("Укажите название встречи.");
    const scheduledIso =
      createMode === "scheduled" ? parseDateTimeIso(modalDateStr, modalTimeStr) : null;
    if (createMode === "scheduled" && !scheduledIso)
      return setModalError("Некорректная дата или время (формат ГГГГ-ММ-ДД и ЧЧ:ММ).");
    const resolvedTitle =
      trimmed ||
      `Встреча ${new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
    setCreatingSched(true);
    setModalError(null);
    try {
      const validMods = moderatorIds.filter((id) => selectedIds.includes(id));
      const created = await mobileApi.createScheduledMeeting(serverUrl, token, {
        title: resolvedTitle,
        description: modalDesc.trim() || undefined,
        scheduledAt: createMode === "now" ? null : scheduledIso,
        durationMinutes: modalDuration,
        timezone: deviceTz,
        participantIds: selectedIds,
        moderatorUserIds: validMods.length > 0 ? validMods : undefined,
        allowExternalGuests: allowGuests,
        lobbyEnabled: allowGuests ? lobbyEnabled : false,
        breakoutRoomsEnabled: modalBreakouts,
        recordingMode: recMode,
        recordingLayout: recMode === "audio_video" ? recLayout : "smart",
        recordingAccess: recAccess,
        recordingAccessUserIds: recAccess === "selected_users" ? recUsers : [],
        transcriptAccess: trAccess,
        transcriptAccessUserIds: trAccess === "selected_users" ? trUsers : [],
        recurrence:
          createMode === "scheduled" && recurrenceFreq !== "none"
            ? { frequency: recurrenceFreq, interval: 1, endType: "never" }
            : undefined,
        ...(createMode === "now" && selectedIds.length > 0 ? { ringParticipants: true } : {}),
      });
      setSchedOpen(false);
      setCustomTitle("");
      onMeetingScheduled?.();
      if (createMode === "now") await onJoinMeeting(created.meeting.id);
      else
        Alert.alert("Встреча запланирована", `«${created.meeting.title}» добавлена в календарь.`);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Не удалось создать встречу");
    } finally {
      setCreatingSched(false);
    }
  };

  const renderPolicyPicker = (
    title: string,
    policy: MeetingAccessPolicy,
    setPolicy: (p: MeetingAccessPolicy) => void,
    picked: string[],
    setPicked: React.Dispatch<React.SetStateAction<string[]>>,
  ) => (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{title}</Text>
      <ChipGroup options={ACCESS_POLICIES} value={policy} onChange={setPolicy} />
      {policy === "selected_users" && availableUsers.length > 0 ? (
        <View style={s.wrap}>
          {availableUsers.slice(0, 20).map((u) => {
            const on = picked.includes(u.id);
            return (
              <Pressable
                key={u.id}
                onPress={() => toggleArr(setPicked, u.id)}
                style={[s.pill, on && s.pillActive]}
              >
                <Text style={[s.pillText, on && s.pillTextActive]}>{u.displayName}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );

  const upcomingEvents = useMemo(() => calendarEvents.slice(0, 5), [calendarEvents]);
  const aiSlots = aiResult
    ? aiResult.candidateSlots?.length
      ? aiResult.candidateSlots
      : (aiResult.availability?.suggestedSlots ?? [])
    : [];

  const listHeader = useMemo(
    () =>
      upcomingEvents.length > 0 ? (
        <View style={s.calSection}>
          <Text style={s.secTitle}>Ближайшие события календаря</Text>
          {upcomingEvents.map((ev, idx) => {
            const status: string = ev.meeting?.status ?? ev.status ?? "active";
            const meetingId = ev.meetingId ?? ev.meeting?.id ?? null;
            const statusLabel =
              status === "ended" ? " · Завершена" : status === "cancelled" ? " · Отменена" : "";
            return (
              <View
                key={ev.occurrenceId || ev.eventId || `${meetingId ?? "cal"}-${idx}`}
                style={s.calRow}
              >
                <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={s.calTitle} numberOfLines={1}>
                    {ev.effectiveTitle || ev.title || ev.meeting?.title || "Встреча"}
                  </Text>
                  <Text style={s.calTime}>
                    {formatShortDateTime(ev.startAt)} · {calDuration(ev)} мин{statusLabel}
                  </Text>
                </View>
                {meetingId && status !== "ended" && status !== "cancelled" ? (
                  <Btn label="Войти" size="sm" onPress={() => void handleJoin(meetingId)} />
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null,
    [upcomingEvents, s, colors.primary, handleJoin],
  );

  const listEmpty = useMemo(
    () => (
      <EmptyState
        icon="videocam-outline"
        title="Встреч пока нет"
        subtitle="Нажмите «Встреча сейчас» выше, чтобы создать видеокомнату и поделиться ссылкой."
      />
    ),
    [],
  );

  const renderMeeting = useCallback(
    ({ item }: { item: MeetingSummary }) => {
      const isEnded = item.status === "ended";
      const busy = busyId === item.id;
      return (
        <View style={s.card}>
          <View style={s.cardTop}>
            <View style={{ flex: 1 }}>
              <Text style={s.cardTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={s.cardSub}>
                Код: {item.inviteSlug}
                {item.scheduledAt ? ` · ${formatShortDateTime(item.scheduledAt)}` : ""}
              </Text>
            </View>
            <View style={[s.statusPill, isEnded && s.statusEnded]}>
              <Text style={[s.statusText, isEnded && s.statusTextEnded]}>
                {isEnded ? "Завершена" : "Активна"}
              </Text>
            </View>
          </View>
          <View style={s.cardActions}>
            {!isEnded ? (
              <Btn
                testID={`meeting-join-${item.id}`}
                label={busy ? "Вход..." : "Войти"}
                icon="videocam"
                size="sm"
                loading={busy}
                onPress={() => void handleJoin(item.id)}
                style={{ flex: 1 }}
              />
            ) : null}
            <Btn
              label="Чат"
              icon="chatbubble-outline"
              variant="secondary"
              size="sm"
              onPress={() => onOpenMeetingChat(item)}
            />
            <Btn
              label="Ссылка"
              icon="share-outline"
              variant="secondary"
              size="sm"
              onPress={() => void handleShare(item)}
            />
          </View>
        </View>
      );
    },
    [busyId, s, onOpenMeetingChat, handleJoin, handleShare],
  );

  return (
    <View style={s.container}>
      <View style={s.topCard}>
        <FormField
          testID="meetings-title-input"
          placeholder="Название новой встречи (необязательно)"
          value={customTitle}
          onChangeText={setCustomTitle}
        />
        <View style={s.topRow}>
          <Btn
            testID="meetings-instant-btn"
            label="Встреча сейчас"
            icon="videocam"
            loading={startingInstant}
            onPress={() => void handleInstant()}
            style={{ flex: 1 }}
          />
          <Btn
            testID="meetings-schedule-btn"
            label="Запланировать"
            icon="calendar-outline"
            variant="outline"
            onPress={() => openSchedModal("scheduled")}
          />
          <Btn
            testID="meetings-ai-draft-btn"
            label="ИИ"
            icon="sparkles-outline"
            variant="outline"
            onPress={() => {
              setAiError(null);
              setAiModalOpen(true);
            }}
          />
        </View>
        <Pressable
          testID="mobile-meetings-special-toggle"
          onPress={() => setSpecialOpen((p) => !p)}
          style={({ pressed }) => [s.optRow, pressed && { opacity: 0.72 }]}
        >
          <View style={s.optLeft}>
            <Ionicons name="options-outline" size={14} color={colors.primary} />
            <Text style={s.optHint} numberOfLines={1}>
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
        {specialOpen ? (
          <View style={{ gap: 6 }}>
            <Pressable
              testID="meetings-video-quality-btn"
              onPress={() => setVideoQualityOpen(true)}
              style={({ pressed }) => [s.optRow, pressed && { opacity: 0.72 }]}
            >
              <View style={s.optLeft}>
                <Ionicons name="videocam-outline" size={15} color={colors.primary} />
                <Text style={s.optHint} numberOfLines={1}>
                  Стрим видео:{" "}
                  <Text style={{ color: colors.text, fontWeight: "700" }}>
                    {videoProfile.label} ({videoProfile.resLabel} · {videoProfile.frameRate} fps)
                  </Text>
                </Text>
              </View>
              <Text style={s.linkText}>Настроить</Text>
            </Pressable>
            <View style={s.optRow}>
              <SwitchRow
                label="Сессионные залы (разбиение по комнатам)"
                testID="mobile-meetings-breakout-switch"
                value={breakoutRoomsEnabled}
                onValueChange={setBreakoutRoomsEnabled}
                style={{ flex: 1, paddingVertical: 0 }}
              />
            </View>
          </View>
        ) : null}
      </View>

      {videoQualityOpen && (
        <ModalSheet
          visible
          onClose={() => setVideoQualityOpen(false)}
          title="Качество стриминга перед входом"
          scrollable
          maxHeight="82%"
        >
          <MobileVideoStreamPicker
            config={videoStreamCfg}
            onChange={(next) => {
              setVideoStreamCfg(next);
              void saveVideoStreamConfig(next);
            }}
            testIDPrefix="prejoin-mobile-video"
          />
        </ModalSheet>
      )}

      <FlatList
        {...PERF_FLATLIST_PROPS}
        data={meetings}
        keyExtractor={(m) => m.id}
        refreshing={refreshing}
        onRefresh={onRefresh}
        contentContainerStyle={s.listContent}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        renderItem={renderMeeting}
      />

      {schedOpen && (
        <ModalSheet
          visible
          onClose={() => {
            if (!creatingSched) setSchedOpen(false);
          }}
          title={createMode === "now" ? "Новая встреча с участниками" : "Запланировать встречу"}
          scrollable
          maxHeight="92%"
          footer={
            <View style={{ gap: 8 }}>
              <ErrorBanner message={modalError} onDismiss={() => setModalError(null)} />
              <Btn
                testID="meeting-modal-submit-btn"
                label={createMode === "now" ? "Создать и позвонить" : "Запланировать встречу"}
                loading={creatingSched}
                onPress={() => void handleCreateFromModal()}
              />
            </View>
          }
        >
          <SegmentedTabs
            value={createMode}
            onChange={(m) => {
              setCreateMode(m);
              setModalError(null);
            }}
            options={[
              { id: "scheduled", label: "Запланировать", testID: "meeting-modal-mode-scheduled" },
              { id: "now", label: "Начать сейчас", testID: "meeting-modal-mode-instant" },
            ]}
          />
          <FormField
            testID="meeting-modal-title-input"
            label="Название"
            value={modalTitle}
            onChangeText={setModalTitle}
            placeholder={
              createMode === "now"
                ? "Название встречи (необязательно)"
                : "Например: Синк по проекту"
            }
            maxLength={120}
          />

          {createMode === "scheduled" ? (
            <>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <FormField
                  testID="meeting-modal-date-input"
                  label="Дата (ГГГГ-ММ-ДД)"
                  containerStyle={{ flex: 1 }}
                  value={modalDateStr}
                  onChangeText={setModalDateStr}
                  placeholder="2026-12-12"
                  autoCapitalize="none"
                />
                <FormField
                  testID="meeting-modal-time-input"
                  label="Время (ЧЧ:ММ)"
                  containerStyle={{ width: 112 }}
                  value={modalTimeStr}
                  onChangeText={setModalTimeStr}
                  placeholder="14:00"
                  autoCapitalize="none"
                />
              </View>
              <Text style={s.label}>Длительность</Text>
              <ChipGroup
                options={DURATION_PRESETS.map((d) => ({
                  id: d.id,
                  label: d.label,
                  testID: `meeting-modal-duration-${d.minutes}`,
                }))}
                value={String(modalDuration)}
                onChange={(id) => setModalDuration(Number(id))}
              />
            </>
          ) : null}

          <View style={s.rowBetween}>
            <Text style={s.label}>Участники ({selectedIds.length})</Text>
            {createMode === "now" && selectedIds.length > 0 ? (
              <Text style={{ color: colors.successText, fontSize: 11, fontWeight: "600" }}>
                Позвоним при запуске
              </Text>
            ) : null}
          </View>
          <SearchBar
            testID="meeting-modal-participants-search"
            value={participantSearch}
            onChangeText={setParticipantSearch}
            placeholder="Поиск коллеги по имени или тегу..."
          />
          <View style={s.usersBox}>
            {filteredParticipants.length === 0 ? (
              <Text style={s.emptyUsers}>Сотрудники не найдены</Text>
            ) : (
              filteredParticipants.slice(0, 30).map((u) => {
                const on = selectedIds.includes(u.id);
                return (
                  <Pressable
                    key={u.id}
                    style={[s.pickRow, on && { backgroundColor: colors.primarySurface }]}
                    onPress={() => {
                      if (on) {
                        setSelectedIds((p) => p.filter((x) => x !== u.id));
                        setModeratorIds((m) => m.filter((x) => x !== u.id));
                      } else setSelectedIds((p) => [...p, u.id]);
                    }}
                  >
                    <MobileUserAvatar
                      serverUrl={serverUrl}
                      displayName={u.displayName}
                      avatarUrl={u.avatarUrl}
                      size={30}
                      fontSize={11}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={s.pickName} numberOfLines={1}>
                        {u.displayName}
                      </Text>
                      {u.jobTitle ? (
                        <Text style={s.pickMeta} numberOfLines={1}>
                          {u.jobTitle}
                        </Text>
                      ) : null}
                    </View>
                    <Ionicons
                      name={on ? "checkbox" : "square-outline"}
                      size={19}
                      color={on ? colors.primary : colors.textDim}
                    />
                  </Pressable>
                );
              })
            )}
          </View>

          <Pressable
            testID="meeting-modal-advanced-toggle"
            onPress={() => setAdvancedOpen((p) => !p)}
            style={({ pressed }) => [s.optRow, pressed && { opacity: 0.72 }]}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={s.advTitle}>Дополнительные настройки</Text>
              <Text style={s.optHint} numberOfLines={1}>
                {advChips.length > 0
                  ? advChips.join(" · ")
                  : "Повтор, повестка, гости, запись, залы"}
              </Text>
            </View>
            <Ionicons
              name={advancedOpen ? "chevron-up" : "chevron-down"}
              size={17}
              color={colors.textMuted}
            />
          </Pressable>

          {advancedOpen ? (
            <View style={s.advBody}>
              <FormField
                testID="meeting-modal-description-input"
                label="Описание / повестка"
                value={modalDesc}
                onChangeText={setModalDesc}
                placeholder="Темы, ссылки или заметки к встрече"
                multiline
                maxLength={2000}
              />
              {createMode === "scheduled" ? (
                <View style={{ gap: 6 }}>
                  <Text style={s.label}>Повторение</Text>
                  <ChipGroup
                    options={RECURRENCE_OPTIONS}
                    value={recurrenceFreq}
                    onChange={setRecurrenceFreq}
                  />
                </View>
              ) : null}
              <View style={s.subCard}>
                <Text style={s.subCardTitle}>Безопасность</Text>
                <SwitchRow
                  label="Разрешить внешних гостей"
                  value={allowGuests}
                  onValueChange={(n) => {
                    setAllowGuests(n);
                    if (!n) setLobbyEnabled(false);
                  }}
                />
                <SwitchRow
                  label="Комната ожидания (лобби)"
                  subtitle={!allowGuests ? "Доступно только при включённых гостях" : undefined}
                  value={allowGuests ? lobbyEnabled : false}
                  disabled={!allowGuests}
                  onValueChange={setLobbyEnabled}
                />
                {selectedIds.length > 0 ? (
                  <View style={{ gap: 6 }}>
                    <Text style={s.label}>Со-модераторы встречи</Text>
                    <View style={s.wrap}>
                      {selectedIds.map((uid) => {
                        const u = availableUsers.find((i) => i.id === uid);
                        if (!u) return null;
                        const isMod = moderatorIds.includes(uid);
                        return (
                          <Pressable
                            key={uid}
                            style={[s.pill, isMod && s.pillActive]}
                            onPress={() => toggleArr(setModeratorIds, uid)}
                          >
                            <Text style={[s.pillText, isMod && s.pillTextActive]}>
                              {isMod ? "★ " : ""}
                              {u.displayName}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </View>
              <View style={s.subCard}>
                <Text style={s.subCardTitle}>Запись и доступ</Text>
                <Text style={s.label}>Формат записи</Text>
                <ChipGroup
                  options={[
                    { id: "audio_video", label: "Видео + звук" },
                    { id: "audio_only", label: "Только аудио" },
                  ]}
                  value={recMode}
                  onChange={setRecMode}
                />
                {recMode === "audio_video" ? (
                  <>
                    <Text style={s.label}>Раскладка видеозаписи</Text>
                    <ChipGroup
                      options={[
                        { id: "smart", label: "Сетка + экран" },
                        { id: "speaker", label: "Активный докладчик" },
                      ]}
                      value={recLayout}
                      onChange={setRecLayout}
                    />
                  </>
                ) : null}
                {renderPolicyPicker(
                  "Доступ к записи",
                  recAccess,
                  setRecAccess,
                  recUsers,
                  setRecUsers,
                )}
                {renderPolicyPicker(
                  "Доступ к транскрибации",
                  trAccess,
                  setTrAccess,
                  trUsers,
                  setTrUsers,
                )}
              </View>
              <View style={s.subCard}>
                <SwitchRow
                  label="Сессионные залы"
                  value={modalBreakouts}
                  onValueChange={setModalBreakouts}
                />
              </View>
            </View>
          ) : null}
        </ModalSheet>
      )}

      {aiModalOpen && (
        <ModalSheet
          visible
          onClose={() => {
            if (!creatingDraft) setAiModalOpen(false);
          }}
          title="ИИ-планировщик встреч"
          scrollable
          maxHeight="90%"
          headerRight={
            aiResult ? (
              <Btn
                label="Заново"
                size="sm"
                variant="secondary"
                disabled={aiGenerating || creatingDraft}
                onPress={resetAiDraft}
              />
            ) : undefined
          }
        >
          {!aiResult ? (
            <Text style={s.optHint}>
              Опишите встречу текстом или голосовой диктовкой — проверим занятость и подберём
              свободный слот. После этого можно вносить правки.
            </Text>
          ) : (
            <View style={{ gap: 6 }}>
              {aiTurns.map((t) => (
                <View key={t.id} style={[s.turnBubble, t.role === "user" ? s.turnUser : s.turnBot]}>
                  <Text style={[s.turnText, t.role === "user" && { color: "#fff" }]}>{t.text}</Text>
                  {t.changes?.length ? (
                    <Text style={s.turnChanges}>{t.changes.join(" · ")}</Text>
                  ) : null}
                </View>
              ))}
            </View>
          )}
          <FormField
            testID="mobile-ai-draft-prompt"
            multiline
            value={aiPrompt}
            onChangeText={setAiPrompt}
            placeholder={
              aiResult
                ? "Попросите правку: «добавь ещё Елену и найди слот после среды»"
                : "Например: Завтра в 15:00 с Дмитрием и Еленой на 45 мин — синк по релизу"
            }
          />
          {aiResult ? (
            <View style={s.wrap}>
              {["Другой слот", "Найти слот после среды", "На 30 мин"].map((chip) => (
                <Pressable
                  key={chip}
                  disabled={aiGenerating || creatingDraft}
                  style={s.pill}
                  onPress={() => void handleGenerateAiDraft(chip)}
                >
                  <Text style={s.pillText}>{chip}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <Btn
            testID="mobile-ai-draft-generate-btn"
            label={aiResult ? "Применить правку" : "Собрать черновик"}
            icon="sparkles"
            loading={aiGenerating}
            disabled={aiPrompt.trim().length < 2}
            onPress={() => void handleGenerateAiDraft()}
          />
          <ErrorBanner message={aiError} onDismiss={() => setAiError(null)} />
          {aiResult ? (
            <View style={s.subCard}>
              <Text style={s.optHint}>{aiResult.reasoning}</Text>
              <FormField
                label="Название"
                value={draftTitle}
                onChangeText={setDraftTitle}
                placeholder="Название встречи"
              />
              <FormField
                label="Повестка"
                value={draftDesc}
                onChangeText={setDraftDesc}
                placeholder="Описание / повестка"
                multiline
              />
              <Text style={s.label}>
                Время: {formatShortDateTime(selectedStartAt || aiResult.draft.startAt)} ·{" "}
                {aiResult.draft.durationMinutes} мин
              </Text>
              {aiResult.availability?.attendees.length ? (
                <View style={{ gap: 4 }}>
                  <Text style={s.label}>Участники ({aiResult.availability.attendees.length})</Text>
                  {aiResult.availability.attendees.map((att) => (
                    <View key={att.key} style={s.rowBetween}>
                      <Text style={s.pickName} numberOfLines={1}>
                        {att.displayName}
                        {att.isOrganizer ? " (Вы)" : ""}
                      </Text>
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: "700",
                          color:
                            att.selectedSlotStatus === "free" ? colors.successText : colors.danger,
                        }}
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
              ) : null}
              {aiSlots.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <Text style={s.label}>Свободные слоты</Text>
                  <View style={s.wrap}>
                    {aiSlots.slice(0, 6).map((slot) => {
                      const active = selectedStartAt === slot.startAt;
                      return (
                        <Pressable
                          key={slot.startAt}
                          style={[s.pill, active && s.pillActive]}
                          onPress={() => setSelectedStartAt(slot.startAt)}
                        >
                          <Text style={[s.pillText, active && s.pillTextActive]}>
                            {formatShortDateTime(slot.startAt)} ({slot.availableCount}/
                            {slot.totalCount})
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
              <Btn
                testID="mobile-ai-draft-confirm-btn"
                label="Подтвердить и запланировать"
                loading={creatingDraft}
                disabled={!draftTitle.trim()}
                onPress={() => void handleConfirmAiDraft()}
              />
            </View>
          ) : null}
        </ModalSheet>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { flex: 1, backgroundColor: colors.bg },
  topCard: {
    padding: 12,
    gap: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  topRow: { flexDirection: "row", gap: 8 },
  optRow: {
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
  optLeft: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  optHint: { color: colors.textMuted, fontSize: 12, lineHeight: 16 },
  linkText: { color: colors.primary, fontSize: 11.5, fontWeight: "600" },
  listContent: { padding: 12, gap: 10, paddingBottom: 24 },
  calSection: { gap: 6, marginBottom: 6 },
  secTitle: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  calRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 10,
  },
  calTitle: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  calTime: { color: colors.textMuted, fontSize: 11.5 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 12,
    gap: 10,
  },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
  cardSub: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
  statusPill: {
    backgroundColor: colors.successSurface,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statusEnded: { backgroundColor: colors.surfaceHover },
  statusText: { color: colors.successText, fontSize: 11, fontWeight: "700" },
  statusTextEnded: { color: colors.textMuted },
  cardActions: { flexDirection: "row", gap: 8 },
  label: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  pillActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillText: { color: colors.textMuted, fontSize: 12, fontWeight: "500" },
  pillTextActive: { color: "#fff", fontWeight: "700" },
  usersBox: {
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: colors.inputBg,
    overflow: "hidden",
  },
  emptyUsers: { color: colors.textDim, fontSize: 12.5, padding: 14, textAlign: "center" },
  pickRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceBorder,
  },
  pickName: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  pickMeta: { color: colors.textMuted, fontSize: 11.5 },
  advTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  advBody: { gap: 10 },
  subCard: {
    backgroundColor: colors.inputBg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 11,
    gap: 8,
  },
  subCardTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  turnBubble: { borderRadius: 12, padding: 10, gap: 4 },
  turnUser: { backgroundColor: colors.primary, alignSelf: "flex-end", maxWidth: "88%" },
  turnBot: { backgroundColor: colors.inputBg, borderWidth: 1, borderColor: colors.surfaceBorder },
  turnText: { color: colors.text, fontSize: 13, lineHeight: 18 },
  turnChanges: { color: colors.primaryText, fontSize: 11.5, fontWeight: "600" },
}));
