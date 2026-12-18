import {
  type CalendarAvailabilityResponseDTO,
  getLocalTimezone,
  organizeMeetingsList,
  type UserRole,
} from "@lsm/shared/client";
import * as SecureStore from "expo-secure-store";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { mobileApi } from "../api";
import { AiMeetingModal } from "../components/meeting/AiMeetingModal";
import {
  type MeetingAvailabilitySlotRenderProps,
  type MeetingFormDraftInput,
  MeetingFormModal,
} from "../components/meeting/MeetingFormModal";
import { BackPriority, useBackHandler } from "../hooks/useBackHandler";
import { useMobileUnseenMeetingsHighlight } from "../hooks/useUnseenMeetingsHighlight";
import { SPACING, useAppTheme } from "../theme";
import type { CalendarEventDTO, JoinMeetingResponse, MeetingSummary, PublicUser } from "../types";
import { Btn, createThemedStyles, EmptyState, ErrorBanner, FormField, SearchBar } from "../ui";
import { parseMeetingSlugOrCode } from "./meetingScheduleUi";
import { MeetingDetailsScreen } from "./meetings/MeetingDetailsScreen";
import { MobileMeetingsSections } from "./meetings/MobileMeetingsSections";
import { PreJoinScreen } from "./meetings/PreJoinScreen";

interface MeetingsScreenProps {
  serverUrl: string;
  token: string;
  users?: PublicUser[];
  currentUserId?: string;
  currentUserRole?: UserRole;
  meetings: MeetingSummary[];
  calendarEvents?: CalendarEventDTO[];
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

const UPCOMING_SECTION_KEY = "lsm_meetings_upcoming_open";
const RECURRING_POOL_KEY = "lsm_meetings_recurring_open";
const PAST_SECTION_KEY = "lsm_meetings_past_open";

type PreJoinTarget = { meeting?: MeetingSummary | null; meetingId?: string; inviteSlug?: string };

export function MeetingsScreen({
  serverUrl,
  token,
  users = [],
  currentUserId,
  currentUserRole,
  meetings,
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
  const [joinCodeOpen, setJoinCodeOpen] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [instantLoading, setInstantLoading] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [detailsMeetingId, setDetailsMeetingId] = useState<string | null>(null);
  const [preJoinTarget, setPreJoinTarget] = useState<PreJoinTarget | null>(null);
  const [formVisible, setFormVisible] = useState(false);
  const [editingMeeting, setEditingMeeting] = useState<MeetingSummary | null>(null);
  const [formDraft, setFormDraft] = useState<MeetingFormDraftInput | null>(null);
  const [aiModalVisible, setAiModalVisible] = useState(false);
  const [savedUpcomingPref, setSavedUpcomingPref] = useState<boolean | null>(null);
  const [savedRecurringPref, setSavedRecurringPref] = useState<boolean | null>(null);
  const [savedPastPref, setSavedPastPref] = useState<boolean | null>(null);
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);
  const [showAllPast, setShowAllPast] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const parseBool = (v: string | null): boolean | null =>
      v === "1" ? true : v === "0" ? false : null;
    void Promise.all([
      SecureStore.getItemAsync(UPCOMING_SECTION_KEY).catch(() => null),
      SecureStore.getItemAsync(RECURRING_POOL_KEY).catch(() => null),
      SecureStore.getItemAsync(PAST_SECTION_KEY).catch(() => null),
    ]).then(([upVal, recVal, pastVal]) => {
      const up = parseBool(upVal);
      const rec = parseBool(recVal);
      const past = parseBool(pastVal);
      if (up !== null) setSavedUpcomingPref(up);
      if (rec !== null) setSavedRecurringPref(rec);
      if (past !== null) setSavedPastPref(past);
    });
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const unseen = useMobileUnseenMeetingsHighlight({
    serverUrl,
    token,
    enabled: Boolean(token),
    meetings,
    onUnseenCountChange,
  });

  const timezone = useMemo(() => getLocalTimezone(), []);
  const normSearch = searchQuery.trim();
  const organized = useMemo(
    () => organizeMeetingsList(meetings, { nowMs, timezone, searchQuery: normSearch }),
    [meetings, nowMs, timezone, normSearch],
  );

  const upcomingOpen = savedUpcomingPref ?? false;
  const recurringOpen = savedRecurringPref ?? false;
  const pastOpen = savedPastPref ?? false;

  const toggleUpcoming = () => {
    const next = !upcomingOpen;
    setSavedUpcomingPref(next);
    void SecureStore.setItemAsync(UPCOMING_SECTION_KEY, next ? "1" : "0").catch(() => {});
  };

  const toggleRecurring = () => {
    const next = !recurringOpen;
    setSavedRecurringPref(next);
    void SecureStore.setItemAsync(RECURRING_POOL_KEY, next ? "1" : "0").catch(() => {});
  };

  const togglePast = () => {
    const next = !pastOpen;
    setSavedPastPref(next);
    void SecureStore.setItemAsync(PAST_SECTION_KEY, next ? "1" : "0").catch(() => {});
  };

  const todayHeaderDate = useMemo(
    () =>
      new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" })
        .format(new Date(nowMs))
        .replace(/\.$/, ""),
    [nowMs],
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
        setJoinCodeOpen(false);
        return;
      }
      const res = await mobileApi.getMeetingBySlug(serverUrl, slug);
      setPreJoinTarget({ meetingId: res.meeting.id, inviteSlug: res.meeting.inviteSlug });
      setJoinCode("");
      setJoinCodeOpen(false);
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

  const openDetails = (m: MeetingSummary) => {
    unseen.markSeenNow("lsm", m.id);
    setDetailsMeetingId(m.id);
  };

  const openPreJoin = (m: MeetingSummary) => {
    setPreJoinTarget({ meeting: m, meetingId: m.id, inviteSlug: m.inviteSlug });
  };

  const openEdit = (m: MeetingSummary) => {
    setEditingMeeting(m);
    setFormDraft(null);
    setFormVisible(true);
  };

  useBackHandler(
    () => {
      setSearchQuery("");
      return true;
    },
    {
      enabled: !preJoinTarget && !activeDetailsMeeting && normSearch.length > 0,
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
          currentUserRole={currentUserRole}
          onBack={() => setDetailsMeetingId(null)}
          onOpenPreJoin={openPreJoin}
          onOpenMeetingChat={onOpenMeetingChat}
          onEditMeeting={openEdit}
          onMeetingChanged={notifyScheduled}
        />
      ) : (
        <ScrollView
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.accent}
            />
          }
          contentContainerStyle={s.listContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <ErrorBanner message={bannerError} onDismiss={() => setBannerError(null)} />

          <View style={s.ctaRow}>
            <Btn
              variant="primary"
              icon="videocam"
              label="Начать"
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
              style={{ flex: 1 }}
            />
            <Btn
              variant="secondary"
              icon="sparkles"
              label="ИИ"
              onPress={() => setAiModalVisible(true)}
            />
            <Btn
              variant={joinCodeOpen ? "primary" : "secondary"}
              icon="keypad-outline"
              label=""
              accessibilityLabel="Войти по коду"
              onPress={() => setJoinCodeOpen((v) => !v)}
            />
          </View>

          {joinCodeOpen ? (
            <FormField
              value={joinCode}
              onChangeText={setJoinCode}
              placeholder="Ссылка или код встречи (abc-def)"
              autoCapitalize="none"
              autoCorrect={false}
              onSubmitEditing={() => {
                void handleJoinByCode();
              }}
              right={
                <Btn
                  size="xs"
                  variant="primary"
                  label="Войти"
                  loading={lookupLoading}
                  onPress={() => {
                    void handleJoinByCode();
                  }}
                />
              }
            />
          ) : null}

          <SearchBar
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Поиск встреч..."
          />

          {organized.totalVisibleCount === 0 ? (
            <EmptyState
              icon={normSearch ? "search-outline" : "videocam-outline"}
              title={normSearch ? "Встречи не найдены" : "Нет запланированных встреч"}
              description={
                normSearch
                  ? "Ничего не найдено по вашему запросу"
                  : "Запланируйте встречу или начните созвон. История 1-на-1 звонков хранится в чате с коллегой."
              }
              actionLabel={normSearch ? "Сбросить поиск" : undefined}
              onAction={normSearch ? () => setSearchQuery("") : undefined}
            />
          ) : (
            <MobileMeetingsSections
              organized={organized}
              normSearch={normSearch}
              todayHeaderDate={todayHeaderDate}
              nowMs={nowMs}
              timezone={timezone}
              isAdmin={currentUserRole === "admin"}
              upcomingOpen={upcomingOpen}
              onToggleUpcoming={toggleUpcoming}
              recurringOpen={recurringOpen}
              onToggleRecurring={toggleRecurring}
              pastOpen={pastOpen}
              onTogglePast={togglePast}
              showAllUpcoming={showAllUpcoming}
              onToggleShowAllUpcoming={() => setShowAllUpcoming((v) => !v)}
              showAllPast={showAllPast}
              onToggleShowAllPast={() => setShowAllPast((v) => !v)}
              isNewHighlighted={(m) => unseen.isHighlighted("lsm", m.id, m.isNew)}
              onOpenDetails={openDetails}
              onOpenPreJoin={openPreJoin}
              onOpenEdit={openEdit}
            />
          )}
        </ScrollView>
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
  ctaRow: { flexDirection: "row", gap: 8 },
}));
