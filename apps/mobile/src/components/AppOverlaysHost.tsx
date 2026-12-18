import type {
  ExchangeAccountDTO,
  JoinMeetingResponse,
  MeetingSummary,
  PublicUser,
  UserNotificationItem,
} from "@lsm/shared/client";
import { useMemo } from "react";
import { Modal } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { mobileApi } from "../api";
import { BackScopeProvider, useBackScopeModalClose } from "../hooks/useBackHandler";
import { useMobileAutoUpdate } from "../hooks/useMobileAutoUpdate";
import { AdminPanelScreen } from "../screens/admin/AdminPanelScreen";
import { MeetingDetailsScreen } from "../screens/meetings/MeetingDetailsScreen";
import { PreJoinScreen } from "../screens/meetings/PreJoinScreen";
import { SettingsHubScreen, type SettingsTabKey } from "../screens/settings/SettingsHubScreen";
import { saveServerUrl } from "../storage";
import { useAppTheme } from "../theme";
import type { ConversationSummaryDTO } from "../types";
import type { MobileUpdateCheckResult } from "../updater";
import { CommandPaletteModal } from "./CommandPaletteModal";
import { ComposeChatModals, type ComposeModalMode } from "./chat/ComposeChatModals";
import { ExternalInviteModal } from "./chat/ExternalInviteModal";
import { MobileInviteJoinSheet } from "./chat/MobileInviteJoinSheet";
import { FloatingUpdateBubble } from "./FloatingUpdateBubble";
import { MobileUserProfileModal } from "./MobileUserProfileModal";
import { AiMeetingModal } from "./meeting/AiMeetingModal";
import { type MeetingFormDraftInput, MeetingFormModal } from "./meeting/MeetingFormModal";
import { createMeetingAvailabilityRenderers } from "./meeting/meetingAvailabilitySlots";
import { NotificationsModal } from "./NotificationsModal";
import { ComposeMenuSheet } from "./shell/ComposeMenuSheet";
import type { MobileNavSection } from "./shell/MobileBottomNav";
import { ProfileMenuSheet } from "./shell/ProfileMenuSheet";
import { UpdateModal } from "./UpdateModal";

export interface AppOverlaysHostProps {
  serverUrl: string;
  token: string;
  user: PublicUser;
  socketConnected: boolean;
  conversations: ConversationSummaryDTO[];
  users: PublicUser[];
  availableTags: string[];
  meetings: MeetingSummary[];
  activeTab: MobileNavSection | "admin";
  selectedConversationId: string | null;
  exchangeAccount: ExchangeAccountDTO | null;
  notifications: UserNotificationItem[];
  unreadNotificationsCount: number;
  notificationsBusy: boolean;
  notificationsLoading: boolean;
  soundEnabled: boolean;
  updateCheck: MobileUpdateCheckResult | null;
  updateBannerDismissed: boolean;
  isCallBusy: boolean;
  composeMenuOpen: boolean;
  setComposeMenuOpen: (v: boolean) => void;
  composeChatModal: { open: boolean; mode: ComposeModalMode };
  setComposeChatModal: (v: { open: boolean; mode: ComposeModalMode }) => void;
  externalInviteOpen: boolean;
  setExternalInviteOpen: (v: boolean) => void;
  profileMenuOpen: boolean;
  setProfileMenuOpen: (v: boolean) => void;
  ownProfileOpen: boolean;
  setOwnProfileOpen: (v: boolean) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (v: boolean) => void;
  notificationsModalOpen: boolean;
  setNotificationsModalOpen: (v: boolean) => void;
  settingsSheet: { open: boolean; tab: SettingsTabKey };
  setSettingsSheet: (v: { open: boolean; tab: SettingsTabKey }) => void;
  adminOpen: boolean;
  setAdminOpen: (v: boolean) => void;
  updateModalOpen: boolean;
  setUpdateModalOpen: (v: boolean) => void;
  preJoinTarget: {
    meeting?: MeetingSummary | null;
    meetingId?: string;
    slug?: string;
  } | null;
  setPreJoinTarget: (
    v: { meeting?: MeetingSummary | null; meetingId?: string; slug?: string } | null,
  ) => void;
  meetingDetailsTarget: MeetingSummary | null;
  setMeetingDetailsTarget: (m: MeetingSummary | null) => void;
  meetingFormState: {
    open: boolean;
    meeting?: MeetingSummary | null;
    draft?: MeetingFormDraftInput | null;
  };
  setMeetingFormState: (v: {
    open: boolean;
    meeting?: MeetingSummary | null;
    draft?: MeetingFormDraftInput | null;
  }) => void;
  aiMeetingOpen: boolean;
  setAiMeetingOpen: (v: boolean) => void;
  groupInviteCode: string | null;
  onCloseGroupInvite: () => void;
  onToggleSound: (next: boolean) => void;
  onToggleTheme: () => void;
  onNavigateTab: (nav: MobileNavSection | "admin") => void;
  onOpenPlushkin: () => void;
  onCreateDm: (userId: string) => Promise<void>;
  onCreatedConversation: (conv: ConversationSummaryDTO) => void;
  onShowToast: (title: string, body?: string) => void;
  onSelectConversationId: (convId: string, jumpId?: string | null) => void;
  onOpenMeetingChat: (m: MeetingSummary) => void;
  onJoinMeetingFromPreJoin: (
    meetingId: string,
    opts: { initialAudio: boolean; initialVideo: boolean },
  ) => Promise<void>;
  onJoinGuestSession: (
    session: JoinMeetingResponse,
    opts: { initialAudio: boolean; initialVideo: boolean },
  ) => void;
  onComposeMail: (email?: string) => void;
  onMarkRead: (ids: string[]) => void;
  onMarkAllRead: () => void;
  onNotificationAction: (item: UserNotificationItem) => void;
  onUserUpdated: (upd: PublicUser) => void;
  onExchangeAccountUpdated: (acc: ExchangeAccountDTO | null) => void;
  onChangeServerUrl: (nextUrl: string) => Promise<void>;
  onCheckForUpdates: () => Promise<MobileUpdateCheckResult | null>;
  onRefreshWorkspace: () => Promise<void>;
  onLogout: () => void;
  onError: (msg: string) => void;
}

export function AppOverlaysHost(p: AppOverlaysHostProps) {
  const { colors } = useAppTheme();
  const isGuest = p.user.role === "guest";
  const isAdmin = p.user.role === "admin";
  const exchangeConnected = p.exchangeAccount?.status === "connected";
  const settingsBack = useBackScopeModalClose(() =>
    p.setSettingsSheet({ ...p.settingsSheet, open: false }),
  );
  const preJoinBack = useBackScopeModalClose(() => p.setPreJoinTarget(null));
  const meetingDetailsBack = useBackScopeModalClose(() => p.setMeetingDetailsTarget(null));
  const mobileAutoUpdate = useMobileAutoUpdate({
    serverUrl: p.serverUrl,
    release: p.updateCheck?.latest ?? null,
    updateAvailable: Boolean(p.updateCheck?.updateAvailable),
    isCallBusy: p.isCallBusy,
    onOpenChangelogModal: () => p.setUpdateModalOpen(true),
  });

  const onOpenExchangeSettings = p.setSettingsSheet;
  const availabilityRenderers = useMemo(
    () =>
      createMeetingAvailabilityRenderers({
        serverUrl: p.serverUrl,
        token: p.token,
        users: p.users,
        availableTags: p.availableTags,
        currentUserId: p.user.id,
        exchangeConnected,
        onOpenExchangeSettings: () => onOpenExchangeSettings({ open: true, tab: "exchange" }),
      }),
    [
      p.serverUrl,
      p.token,
      p.users,
      p.availableTags,
      p.user.id,
      exchangeConnected,
      onOpenExchangeSettings,
    ],
  );

  return (
    <>
      <ComposeMenuSheet
        visible={p.composeMenuOpen}
        onClose={() => p.setComposeMenuOpen(false)}
        onOpenPlushkin={p.onOpenPlushkin}
        onNewDm={() => p.setComposeChatModal({ open: true, mode: "dm" })}
        onNewGroup={() => p.setComposeChatModal({ open: true, mode: "group" })}
        onNewChannel={() => p.setComposeChatModal({ open: true, mode: "channel" })}
        onDiscoverChannels={() => p.setComposeChatModal({ open: true, mode: "discover" })}
        onExternalInvite={() => p.setExternalInviteOpen(true)}
      />

      <ComposeChatModals
        visible={p.composeChatModal.open}
        initialMode={p.composeChatModal.mode}
        serverUrl={p.serverUrl}
        token={p.token}
        users={p.users}
        currentUserId={p.user.id}
        currentUserRole={p.user.role}
        onClose={() => p.setComposeChatModal({ ...p.composeChatModal, open: false })}
        onCreateDm={p.onCreateDm}
        onCreatedConversation={p.onCreatedConversation}
        onOpenExternalInvite={() => {
          p.setComposeChatModal({ ...p.composeChatModal, open: false });
          p.setExternalInviteOpen(true);
        }}
      />

      <ExternalInviteModal
        visible={p.externalInviteOpen}
        serverUrl={p.serverUrl}
        token={p.token}
        onClose={() => p.setExternalInviteOpen(false)}
      />

      <MobileInviteJoinSheet
        serverUrl={p.serverUrl}
        token={p.token}
        code={p.groupInviteCode}
        onClose={p.onCloseGroupInvite}
        onOpenConversation={p.onCreatedConversation}
        onOpenConversationById={p.onSelectConversationId}
        onShowToast={p.onShowToast}
      />

      <ProfileMenuSheet
        visible={p.profileMenuOpen}
        onClose={() => p.setProfileMenuOpen(false)}
        serverUrl={p.serverUrl}
        user={p.user}
        socketConnected={p.socketConnected}
        updateAvailable={Boolean(p.updateCheck?.updateAvailable)}
        unreadNotificationsCount={p.unreadNotificationsCount}
        onOpenOwnProfile={() => p.setOwnProfileOpen(true)}
        onOpenSettings={() => p.setSettingsSheet({ open: true, tab: "profile" })}
        onOpenExchange={() => p.setSettingsSheet({ open: true, tab: "exchange" })}
        onOpenNotifications={() => p.setNotificationsModalOpen(true)}
        onOpenUpdates={() => p.setUpdateModalOpen(true)}
        onLogout={p.onLogout}
      />

      <MobileUserProfileModal
        visible={p.ownProfileOpen}
        serverUrl={p.serverUrl}
        token={p.token}
        user={p.user}
        currentUserId={p.user.id}
        currentUserRole={p.user.role}
        isSelf
        exchangeConnected={exchangeConnected}
        onClose={() => p.setOwnProfileOpen(false)}
        onEditOwnProfile={() => {
          p.setOwnProfileOpen(false);
          p.setSettingsSheet({ open: true, tab: "profile" });
        }}
        onAdminUpdated={p.onUserUpdated}
      />

      <CommandPaletteModal
        visible={p.commandPaletteOpen}
        onClose={() => p.setCommandPaletteOpen(false)}
        serverUrl={p.serverUrl}
        token={p.token}
        conversations={p.conversations}
        users={p.users}
        meetings={p.meetings}
        activeNav={p.activeTab}
        activeConversationId={p.selectedConversationId}
        isAdmin={isAdmin}
        isExternalUser={isGuest}
        onSelectConversation={(cid) => {
          p.onSelectConversationId(cid, null);
          p.onNavigateTab("chats");
        }}
        onSelectContact={(u) => {
          void p.onCreateDm(u.id).catch((e: unknown) => {
            p.onError(e instanceof Error ? e.message : "Не удалось открыть чат");
          });
        }}
        onSelectMeeting={(m) => p.setMeetingDetailsTarget(m)}
        onJumpToMessage={(cid, mid) => {
          p.onSelectConversationId(cid, mid);
          p.onNavigateTab("chats");
        }}
        onSelectNav={(nav) => {
          if (nav === "admin") p.setAdminOpen(true);
          else p.onNavigateTab(nav);
        }}
        onNewDm={() => p.setComposeChatModal({ open: true, mode: "dm" })}
        onNewGroup={() => p.setComposeChatModal({ open: true, mode: "group" })}
        onNewChannel={() => p.setComposeChatModal({ open: true, mode: "channel" })}
        onOpenPlushkin={p.onOpenPlushkin}
        onInstantMeeting={() => {
          p.onNavigateTab("meetings");
          void mobileApi
            .createMeeting(
              p.serverUrl,
              p.token,
              `Встреча ${new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`,
            )
            .then((r) => p.setPreJoinTarget({ meeting: r.meeting, meetingId: r.meeting.id }))
            .catch((e: unknown) =>
              p.onError(e instanceof Error ? e.message : "Не удалось создать встречу"),
            );
        }}
        onAiMeeting={() => p.setAiMeetingOpen(true)}
        onScheduleMeeting={() => p.setMeetingFormState({ open: true, meeting: null, draft: null })}
        onComposeMail={() => p.onComposeMail()}
        onToggleTheme={p.onToggleTheme}
        onOpenSettings={() => p.setSettingsSheet({ open: true, tab: "profile" })}
      />

      <NotificationsModal
        visible={p.notificationsModalOpen}
        onClose={() => p.setNotificationsModalOpen(false)}
        notifications={p.notifications}
        unreadCount={p.unreadNotificationsCount}
        busy={p.notificationsBusy}
        loading={p.notificationsLoading}
        soundEnabled={p.soundEnabled}
        onToggleSound={p.onToggleSound}
        onMarkRead={p.onMarkRead}
        onMarkAllRead={p.onMarkAllRead}
        onAction={p.onNotificationAction}
        onOpenNotificationSettings={() => {
          p.setNotificationsModalOpen(false);
          p.setSettingsSheet({ open: true, tab: "notifications" });
        }}
      />

      <Modal
        visible={p.settingsSheet.open}
        animationType="slide"
        onRequestClose={settingsBack.handleRequestClose}
      >
        <BackScopeProvider value={settingsBack.scopeId}>
          <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "bottom"]}>
            <SettingsHubScreen
              serverUrl={p.serverUrl}
              token={p.token}
              user={p.user}
              socketConnected={p.socketConnected}
              initialTab={p.settingsSheet.tab}
              updateCheck={p.updateCheck}
              onUserUpdated={p.onUserUpdated}
              onExchangeAccountUpdated={p.onExchangeAccountUpdated}
              onChangeServerUrl={async (next) => {
                const saved = await saveServerUrl(next);
                await p.onChangeServerUrl(saved);
              }}
              onCheckForUpdates={p.onCheckForUpdates}
              onOpenUpdateModal={() => p.setUpdateModalOpen(true)}
              onClose={() => p.setSettingsSheet({ ...p.settingsSheet, open: false })}
              onLogout={() => {
                p.setSettingsSheet({ ...p.settingsSheet, open: false });
                p.onLogout();
              }}
            />
          </SafeAreaView>
        </BackScopeProvider>
      </Modal>

      {isAdmin ? (
        <AdminPanelScreen
          visible={p.adminOpen}
          serverUrl={p.serverUrl}
          token={p.token}
          currentUser={p.user}
          onClose={() => p.setAdminOpen(false)}
        />
      ) : null}

      <Modal
        visible={Boolean(p.preJoinTarget)}
        animationType="slide"
        onRequestClose={preJoinBack.handleRequestClose}
      >
        <BackScopeProvider value={preJoinBack.scopeId}>
          {p.preJoinTarget ? (
            <PreJoinScreen
              serverUrl={p.serverUrl}
              token={p.token}
              meeting={p.preJoinTarget.meeting}
              meetingId={p.preJoinTarget.meetingId}
              inviteSlug={p.preJoinTarget.slug}
              displayNameDefault={p.user.displayName}
              allowMemeBackgrounds={!isGuest}
              onBack={() => p.setPreJoinTarget(null)}
              onJoinMeeting={async (meetingId, opts) => {
                p.setPreJoinTarget(null);
                await p.onJoinMeetingFromPreJoin(meetingId, opts);
              }}
              onJoinGuestSession={(session, opts) => {
                p.setPreJoinTarget(null);
                p.onJoinGuestSession(session, opts);
              }}
            />
          ) : null}
        </BackScopeProvider>
      </Modal>

      <Modal
        visible={Boolean(p.meetingDetailsTarget)}
        animationType="slide"
        onRequestClose={meetingDetailsBack.handleRequestClose}
      >
        <BackScopeProvider value={meetingDetailsBack.scopeId}>
          {p.meetingDetailsTarget ? (
            <MeetingDetailsScreen
              serverUrl={p.serverUrl}
              token={p.token}
              meeting={p.meetingDetailsTarget}
              onBack={() => p.setMeetingDetailsTarget(null)}
              onOpenPreJoin={(m) => {
                p.setMeetingDetailsTarget(null);
                p.setPreJoinTarget({ meeting: m, meetingId: m.id });
              }}
              onOpenMeetingChat={(m) => {
                p.setMeetingDetailsTarget(null);
                p.onOpenMeetingChat(m);
              }}
              onEditMeeting={(m) => {
                p.setMeetingDetailsTarget(null);
                p.setMeetingFormState({ open: true, meeting: m, draft: null });
              }}
              onMeetingChanged={() => {
                void p.onRefreshWorkspace();
              }}
            />
          ) : null}
        </BackScopeProvider>
      </Modal>

      <MeetingFormModal
        visible={p.meetingFormState.open}
        onClose={() => p.setMeetingFormState({ open: false, meeting: null, draft: null })}
        serverUrl={p.serverUrl}
        token={p.token}
        users={p.users}
        currentUserId={p.user.id}
        meeting={p.meetingFormState.meeting}
        initialDraft={p.meetingFormState.draft}
        exchangeConnected={exchangeConnected}
        availableTags={p.availableTags}
        onSaved={() => {
          void p.onRefreshWorkspace();
        }}
        onSwitchToAi={() => p.setAiMeetingOpen(true)}
        renderAvailabilityStrip={availabilityRenderers.renderAvailabilityStrip}
        renderSchedulingAssistant={availabilityRenderers.renderSchedulingAssistant}
      />

      <AiMeetingModal
        visible={p.aiMeetingOpen}
        onClose={() => p.setAiMeetingOpen(false)}
        serverUrl={p.serverUrl}
        token={p.token}
        users={p.users}
        currentUserId={p.user.id}
        exchangeConnected={exchangeConnected}
        onCreated={() => {
          void p.onRefreshWorkspace();
        }}
        onOpenFullForm={(draft) => {
          p.setAiMeetingOpen(false);
          p.setMeetingFormState({ open: true, meeting: null, draft });
        }}
        renderAvailabilitySummary={availabilityRenderers.renderAvailabilitySummary}
      />

      <FloatingUpdateBubble
        visible={Boolean(
          p.updateCheck?.updateAvailable && p.updateCheck.latest && !p.updateBannerDismissed,
        )}
        release={p.updateCheck?.latest ?? null}
        state={mobileAutoUpdate.state}
        onOpenChangelog={() => p.setUpdateModalOpen(true)}
        onDownload={() => void mobileAutoUpdate.startDownload()}
        onInstallOrRetry={mobileAutoUpdate.handleInstallPress}
      />

      {p.updateModalOpen && p.updateCheck?.latest ? (
        <UpdateModal
          visible
          serverUrl={p.serverUrl}
          currentVersion={p.updateCheck?.currentVersion ?? "0.2.0"}
          currentBuild={p.updateCheck?.currentBuild ?? 3}
          release={p.updateCheck?.latest ?? null}
          mandatory={Boolean(p.updateCheck?.mandatory)}
          onDismiss={() => p.setUpdateModalOpen(false)}
          onStartBackgroundDownload={() => void mobileAutoUpdate.startDownload()}
        />
      ) : null}
    </>
  );
}
