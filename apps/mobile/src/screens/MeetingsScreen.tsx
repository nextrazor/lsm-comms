import Ionicons from "@expo/vector-icons/Ionicons";
import { type CalendarAvailabilityResponseDTO, formatRecurrenceSummary } from "@lsm/shared/client";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { Alert, FlatList, Pressable, RefreshControl, Share, Text, View } from "react-native";
import { mobileApi } from "../api";
import { AiMeetingModal } from "../components/meeting/AiMeetingModal";
import {
  type MeetingAvailabilitySlotRenderProps,
  type MeetingFormDraftInput,
  MeetingFormModal,
} from "../components/meeting/MeetingFormModal";
import { BackPriority, useBackHandler } from "../hooks/useBackHandler";
import { useMobileUnseenMeetingsHighlight } from "../hooks/useUnseenMeetingsHighlight";
import { formatShortDateTime, RADII, SPACING, useAppTheme } from "../theme";
import type { CalendarEventDTO, JoinMeetingResponse, MeetingSummary, PublicUser } from "../types";
import {
  Badge,
  Btn,
  copyText,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  FormField,
  PERF_FLATLIST_PROPS,
  SearchBar,
} from "../ui";
import {
  buildMeetingShareUrl,
  getMeetingParticipantCountLabel,
  getUpcomingEventView,
  parseMeetingSlugOrCode,
  resolveMeetingCardSchedule,
} from "./meetingScheduleUi";
import { MeetingDetailsScreen } from "./meetings/MeetingDetailsScreen";
import { PreJoinScreen } from "./meetings/PreJoinScreen";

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
  onUnseenCountChange?: (count: number) => void;
  exchangeConnected?: boolean;
  availableTags?: string[];
  allowMemeBackgrounds?: boolean;
  onJoinSession?: (
    session: JoinMeetingResponse,
    opts: { initialAudio: boolean; initialVideo: boolean },
  ) => void;
  renderAvailabilityStrip?: (props: MeetingAvailabilitySlotRenderProps) => ReactNode;
  renderSchedulingAssistant?: (props: MeetingAvailabilitySlotRenderProps) => ReactNode;
  renderAvailabilitySummary?: (props: {
    availability: CalendarAvailabilityResponseDTO | null;
    timezone: string;
    proposedStartAt: string | null;
  }) => ReactNode;
}

type PreJoinTarget = { meeting?: MeetingSummary | null; meetingId?: string; inviteSlug?: string };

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
  onUnseenCountChange,
  exchangeConnected = false,
  availableTags,
  allowMemeBackgrounds = false,
  onJoinSession,
  renderAvailabilityStrip,
  renderSchedulingAssistant,
  renderAvailabilitySummary,
}: MeetingsScreenProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [searchQuery, setSearchQuery] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [instantLoading, setInstantLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [detailsMeetingId, setDetailsMeetingId] = useState<string | null>(null);
  const [preJoinTarget, setPreJoinTarget] = useState<PreJoinTarget | null>(null);
  const [formVisible, setFormVisible] = useState(false);
  const [editingMeeting, setEditingMeeting] = useState<MeetingSummary | null>(null);
  const [formDraft, setFormDraft] = useState<MeetingFormDraftInput | null>(null);
  const [aiModalVisible, setAiModalVisible] = useState(false);

  const unseen = useMobileUnseenMeetingsHighlight({
    serverUrl,
    token,
    enabled: Boolean(token),
    meetings,
    onUnseenCountChange,
  });

  const filteredMeetings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = !q
      ? meetings
      : meetings.filter((m) =>
          `${m.title} ${m.inviteSlug} ${m.organizerName ?? ""} ${m.description ?? ""}`
            .toLowerCase()
            .includes(q),
        );
    return [...list].sort((a, b) => {
      const aEnded = a.status === "ended" ? 1 : 0;
      const bEnded = b.status === "ended" ? 1 : 0;
      if (aEnded !== bEnded) return aEnded - bEnded;
      return (
        (b.scheduledAt ? Date.parse(b.scheduledAt) : Date.parse(b.createdAt)) -
        (a.scheduledAt ? Date.parse(a.scheduledAt) : Date.parse(a.createdAt))
      );
    });
  }, [meetings, searchQuery]);

  const upcomingEvents = useMemo(
    () =>
      calendarEvents.filter((ev) => Date.parse(ev.endAt) >= Date.now() - 15 * 60_000).slice(0, 6),
    [calendarEvents],
  );
  const activeDetailsMeeting = useMemo(
    () => (detailsMeetingId ? (meetings.find((m) => m.id === detailsMeetingId) ?? null) : null),
    [detailsMeetingId, meetings],
  );

  const handleQuickInstant = async () => {
    setInstantLoading(true);
    setBannerError(null);
    try {
      await onStartInstantMeeting();
    } catch (e) {
      setBannerError(e instanceof Error ? e.message : "Не удалось начать встречу");
    } finally {
      setInstantLoading(false);
    }
  };

  const handleJoinByCode = async () => {
    const slug = parseMeetingSlugOrCode(joinCode);
    if (!slug) {
      setBannerError("Введите код встречи или вставьте ссылку");
      return;
    }
    setLookupLoading(true);
    setBannerError(null);
    try {
      const localMatch = meetings.find(
        (m) => m.inviteSlug.toLowerCase() === slug.toLowerCase() || m.id === slug,
      );
      if (localMatch) {
        setPreJoinTarget({
          meeting: localMatch,
          meetingId: localMatch.id,
          inviteSlug: localMatch.inviteSlug,
        });
        setJoinCode("");
        return;
      }
      const res = await mobileApi.getMeetingBySlug(serverUrl, slug);
      setPreJoinTarget({ meetingId: res.meeting.id, inviteSlug: res.meeting.inviteSlug });
      setJoinCode("");
    } catch {
      setBannerError("Встреча с таким кодом не найдена");
    } finally {
      setLookupLoading(false);
    }
  };

  const notifyScheduled = () => {
    onMeetingScheduled?.();
    onRefresh();
  };

  useBackHandler(
    () => {
      setSearchQuery("");
      return true;
    },
    {
      enabled: !preJoinTarget && !activeDetailsMeeting && searchQuery.trim().length > 0,
      priority: BackPriority.SCREEN_MODE,
    },
  );

  if (preJoinTarget) {
    return (
      <PreJoinScreen
        serverUrl={serverUrl}
        token={token}
        meeting={preJoinTarget.meeting}
        meetingId={preJoinTarget.meetingId}
        inviteSlug={preJoinTarget.inviteSlug}
        allowMemeBackgrounds={allowMemeBackgrounds}
        onBack={() => setPreJoinTarget(null)}
        onJoinGuestSession={onJoinSession}
        onJoinMeeting={async (meetingId) => {
          setPreJoinTarget(null);
          await onJoinMeeting(meetingId);
        }}
      />
    );
  }

  return (
    <View style={s.root}>
      {activeDetailsMeeting ? (
        <MeetingDetailsScreen
          serverUrl={serverUrl}
          token={token}
          meeting={activeDetailsMeeting}
          onBack={() => setDetailsMeetingId(null)}
          onOpenPreJoin={(m) =>
            setPreJoinTarget({ meeting: m, meetingId: m.id, inviteSlug: m.inviteSlug })
          }
          onOpenMeetingChat={onOpenMeetingChat}
          onEditMeeting={(m) => {
            setEditingMeeting(m);
            setFormDraft(null);
            setFormVisible(true);
          }}
          onMeetingChanged={notifyScheduled}
        />
      ) : (
        <FlatList
          {...PERF_FLATLIST_PROPS}
          data={filteredMeetings}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.accent}
            />
          }
          contentContainerStyle={s.listContent}
          ListHeaderComponent={
            <View style={s.headerWrap}>
              <ErrorBanner message={bannerError} onDismiss={() => setBannerError(null)} />
              <View style={s.ctaRow}>
                <Btn
                  variant="primary"
                  icon="videocam"
                  label="Быстрый созвон"
                  loading={instantLoading}
                  onPress={() => {
                    void handleQuickInstant();
                  }}
                  style={{ flex: 1 }}
                />
                <Btn
                  variant="secondary"
                  icon="calendar-outline"
                  label="Создать"
                  onPress={() => {
                    setEditingMeeting(null);
                    setFormDraft(null);
                    setFormVisible(true);
                  }}
                />
                <Btn
                  variant="secondary"
                  icon="sparkles"
                  label="ИИ"
                  onPress={() => setAiModalVisible(true)}
                />
              </View>
              <FormField
                value={joinCode}
                onChangeText={setJoinCode}
                placeholder="Войти по ссылке или коду (abc-def)"
                autoCapitalize="none"
                autoCorrect={false}
                onSubmitEditing={() => {
                  void handleJoinByCode();
                }}
                right={
                  <Btn
                    size="xs"
                    variant="secondary"
                    label="Войти"
                    loading={lookupLoading}
                    onPress={() => {
                      void handleJoinByCode();
                    }}
                  />
                }
              />
              <SearchBar
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Поиск встреч по названию или коду..."
              />
              {upcomingEvents.length > 0 && !searchQuery.trim() ? (
                <View style={s.upcomingBox}>
                  <Text style={s.secTitle}>Ближайшие в календаре</Text>
                  {upcomingEvents.map((ev, idx) => {
                    const view = getUpcomingEventView(ev, idx);
                    return (
                      <Pressable
                        key={view.key}
                        onPress={() => {
                          if (!view.canJoin || !view.meetingId) return;
                          const matched = meetings.find((m) => m.id === view.meetingId) ?? null;
                          setPreJoinTarget({
                            meeting: matched,
                            meetingId: view.meetingId,
                            inviteSlug: matched?.inviteSlug ?? ev.inviteSlug ?? undefined,
                          });
                        }}
                        style={s.upcomingRow}
                      >
                        <View style={s.upcomingText}>
                          <Text style={s.upcomingTitle} numberOfLines={1}>
                            {view.title}
                            {view.statusLabel}
                          </Text>
                          <Text style={s.upcomingSub}>
                            {formatShortDateTime(ev.startAt)} · {view.durationMin} мин
                          </Text>
                        </View>
                        {view.canJoin ? (
                          <Ionicons name="videocam-outline" size={18} color={colors.accent} />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              <Text style={s.secTitle}>Все встречи ({filteredMeetings.length})</Text>
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon="videocam-outline"
              title="Нет встреч"
              description={
                searchQuery.trim()
                  ? "Ничего не найдено по вашему запросу"
                  : "Начните быстрый созвон или запланируйте встречу"
              }
            />
          }
          renderItem={({ item }) => {
            const sched = resolveMeetingCardSchedule(item);
            const isCopied = copiedId === item.id;
            const isNewHl = unseen.isHighlighted("lsm", item.id, item.isNew);
            const shareUrl = buildMeetingShareUrl(serverUrl, item.inviteSlug);
            return (
              <Pressable
                onPress={() => {
                  unseen.markSeenNow("lsm", item.id);
                  setDetailsMeetingId(item.id);
                }}
                style={[s.card, isNewHl && { borderColor: colors.warningBorder, borderWidth: 1.5 }]}
              >
                <View style={s.cardTop}>
                  <Text style={s.cardTitle} numberOfLines={2}>
                    {item.title}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    {isNewHl ? <Badge size="xs" tone="warning" label="Новая" /> : null}
                    <Badge
                      tone={sched.isEnded ? "neutral" : sched.isTooEarly ? "warning" : "success"}
                      label={sched.statusText}
                    />
                  </View>
                </View>
                <Text style={s.cardSub} numberOfLines={1}>
                  {item.scheduledAt
                    ? `${formatShortDateTime(item.scheduledAt)} · ${item.durationMinutes} мин`
                    : "Мгновенная встреча"}{" "}
                  · {getMeetingParticipantCountLabel(item)}
                </Text>
                <View style={s.badgesRow}>
                  {!item.allowExternalGuests ? (
                    <Badge size="xs" tone="accent" label="Внутр." />
                  ) : null}
                  {item.lobbyEnabled ? <Badge size="xs" tone="warning" label="Лобби" /> : null}
                  {item.recurrence && item.recurrence.frequency !== "none" ? (
                    <Badge
                      size="xs"
                      tone="violet"
                      icon="repeat"
                      label={formatRecurrenceSummary(
                        item.recurrence,
                        item.scheduledAt,
                        item.timezone,
                      )}
                    />
                  ) : null}
                  <Badge size="xs" tone="neutral" label={item.inviteSlug} />
                </View>
                <View style={s.cardActions}>
                  <Btn
                    size="sm"
                    variant="primary"
                    icon="videocam"
                    label="Войти"
                    disabled={sched.isEnded}
                    onPress={() =>
                      setPreJoinTarget({
                        meeting: item,
                        meetingId: item.id,
                        inviteSlug: item.inviteSlug,
                      })
                    }
                    style={{ flex: 1 }}
                  />
                  <Btn
                    size="sm"
                    variant="secondary"
                    icon={isCopied ? "checkmark" : "copy-outline"}
                    label={isCopied ? "Скопир." : "Ссылка"}
                    onPress={() => {
                      void copyText(shareUrl).then((ok) => {
                        if (ok) {
                          setCopiedId(item.id);
                          setTimeout(
                            () => setCopiedId((cur) => (cur === item.id ? null : cur)),
                            1800,
                          );
                        }
                      });
                    }}
                  />
                  <Btn
                    size="sm"
                    variant="secondary"
                    icon="share-outline"
                    label=""
                    accessibilityLabel="Поделиться ссылкой"
                    onPress={() => {
                      void Share.share({
                        title: item.title,
                        message: `${item.title}\n${shareUrl}`,
                      }).catch((e) => {
                        if (e instanceof Error) Alert.alert("Ошибка", e.message);
                      });
                    }}
                  />
                  <Btn
                    size="sm"
                    variant="ghost"
                    icon="information-circle-outline"
                    label="Детали"
                    onPress={() => setDetailsMeetingId(item.id)}
                  />
                </View>
              </Pressable>
            );
          }}
        />
      )}
      <MeetingFormModal
        visible={formVisible}
        onClose={() => setFormVisible(false)}
        serverUrl={serverUrl}
        token={token}
        users={users}
        currentUserId={currentUserId}
        meeting={editingMeeting}
        initialDraft={formDraft}
        exchangeConnected={exchangeConnected}
        availableTags={availableTags}
        onSaved={notifyScheduled}
        onSwitchToAi={() => setAiModalVisible(true)}
        renderAvailabilityStrip={renderAvailabilityStrip}
        renderSchedulingAssistant={renderSchedulingAssistant}
      />
      <AiMeetingModal
        visible={aiModalVisible}
        onClose={() => setAiModalVisible(false)}
        serverUrl={serverUrl}
        token={token}
        users={users}
        currentUserId={currentUserId}
        exchangeConnected={exchangeConnected}
        onCreated={notifyScheduled}
        onOpenFullForm={(draft) => {
          setEditingMeeting(null);
          setFormDraft(draft);
          setFormVisible(true);
        }}
        renderAvailabilitySummary={renderAvailabilitySummary}
      />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  listContent: { padding: SPACING.md, gap: SPACING.sm, paddingBottom: 32 },
  headerWrap: { gap: SPACING.sm, marginBottom: SPACING.xs },
  ctaRow: { flexDirection: "row", gap: 8 },
  secTitle: { color: colors.textSecondary, fontSize: 12, fontWeight: "700", marginTop: 4 },
  upcomingBox: {
    gap: 6,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  upcomingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  upcomingText: { flex: 1, minWidth: 0, gap: 2 },
  upcomingTitle: { color: colors.text, fontSize: 13, fontWeight: "600" },
  upcomingSub: { color: colors.textSecondary, fontSize: 11 },
  card: {
    gap: 8,
    padding: 12,
    borderRadius: RADII.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  cardTitle: { flex: 1, color: colors.text, fontSize: 15, fontWeight: "700" },
  cardSub: { color: colors.textSecondary, fontSize: 12 },
  badgesRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  cardActions: { flexDirection: "row", gap: 6, flexWrap: "wrap", marginTop: 2 },
}));
