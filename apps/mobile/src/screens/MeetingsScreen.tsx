import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { mobileApi } from "../api";
import { MobileVideoStreamPicker } from "../components/MobileVideoStreamPicker";
import { getVideoStreamConfig, saveVideoStreamConfig } from "../storage";
import { formatShortDateTime, useAppTheme, type ThemePalette } from "../theme";
import type {
  AiMeetingDraftHistoryItem,
  AiMeetingDraftResponseDTO,
  CalendarEventDTO,
  MeetingSummary,
} from "../types";
import {
  DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  resolveMobileVideoProfile,
  type MobileVideoStreamConfig,
} from "../videoPresets";

interface MeetingsScreenProps {
  serverUrl: string;
  token: string;
  meetings: MeetingSummary[];
  calendarEvents: CalendarEventDTO[];
  refreshing: boolean;
  onRefresh: () => void;
  onStartInstantMeeting: (title?: string) => Promise<void>;
  onJoinMeeting: (meetingId: string) => Promise<void>;
  onOpenMeetingChat: (meeting: MeetingSummary) => void;
  onMeetingScheduled?: () => void;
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

  useEffect(() => {
    void getVideoStreamConfig().then(setVideoStreamCfg);
  }, []);

  const videoProfile = useMemo(() => resolveMobileVideoProfile(videoStreamCfg), [videoStreamCfg]);

  const handleVideoStreamChange = (next: MobileVideoStreamConfig) => {
    setVideoStreamCfg(next);
    void saveVideoStreamConfig(next);
  };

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
                <Ionicons name="videocam" size={18} color="#fff" />
                <Text style={styles.instantBtnText}>Встреча сейчас</Text>
              </>
            )}
          </Pressable>
          <Pressable
            testID="meetings-ai-draft-btn"
            style={({ pressed }) => [styles.aiDraftBtn, pressed && { opacity: 0.72 }]}
            onPress={() => {
              setAiError(null);
              setAiModalOpen(true);
            }}
          >
            <Ionicons name="sparkles-outline" size={17} color={colors.primary} />
            <Text style={styles.aiDraftBtnText}>Создать с ИИ</Text>
          </Pressable>
        </View>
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
            <Ionicons name="options-outline" size={15} color={colors.primary} />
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
        <Pressable
          testID="mobile-meetings-special-toggle"
          onPress={() => setSpecialOpen((prev) => !prev)}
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
            <Ionicons name="grid-outline" size={15} color={colors.textMuted} />
            <Text style={{ color: colors.textMuted, fontSize: 12 }} numberOfLines={1}>
              Особые настройки
              {breakoutRoomsEnabled ? " · Сессионные залы вкл." : ""}
            </Text>
          </View>
          <Ionicons
            name={specialOpen ? "chevron-up" : "chevron-down"}
            size={16}
            color={colors.textMuted}
          />
        </Pressable>
        {specialOpen && (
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
  });
