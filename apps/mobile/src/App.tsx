import Ionicons from "@expo/vector-icons/Ionicons";
import { isPlushkinDm, popTabHistory, pushTabHistory } from "@lsm/shared/client";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppAuthShell } from "./components/AppAuthShell";
import { AppOverlaysHost } from "./components/AppOverlaysHost";
import type { ComposeModalMode } from "./components/chat/ComposeChatModals";
import { MobileCallsHost } from "./components/MobileCallsHost";
import type { MeetingFormDraftInput } from "./components/meeting/MeetingFormModal";
import { MobileBottomNav, type MobileNavSection } from "./components/shell/MobileBottomNav";
import { MobileTopHeader } from "./components/shell/MobileTopHeader";
import { WorkspaceChatOverlay } from "./components/WorkspaceChatOverlay";
import { toInAppToastInput, WorkspaceTabBody } from "./components/WorkspaceTabBody";
import { useAppSocket } from "./hooks/useAppSocket";
import { BackPriority, useBackHandler, useRootBackHandler } from "./hooks/useBackHandler";
import { useWorkspaceAuth } from "./hooks/useWorkspaceAuth";
import { useWorkspaceDomains } from "./hooks/useWorkspaceDomains";
import { useNetworkConnected } from "./networkMonitor";
import { MeetingLinkArtifactsScreen } from "./screens/meetings/MeetingLinkArtifactsScreen";
import type { SettingsTabKey } from "./screens/settings/SettingsHubScreen";
import { saveStoredUser } from "./storage";
import { ThemeProvider, useAppTheme } from "./theme";
import type { ActiveCallState, IncomingCallPayload, MeetingSummary } from "./types";
import { createThemedStyles, ToastStack, useToastStack } from "./ui";

export default function App() {
  return (
    <ThemeProvider>
      <SafeAreaProvider>
        <AppContent />
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

function AppContent() {
  const { mode, colors, toggleTheme } = useAppTheme();
  const s = useStyles();
  const networkConnected = useNetworkConnected();

  const [activeTab, setActiveTab] = useState<MobileNavSection>("chats");
  const activeTabRef = useRef<MobileNavSection>(activeTab);
  activeTabRef.current = activeTab;
  const tabHistoryRef = useRef<MobileNavSection[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [pendingJumpMessageId, setPendingJumpMessageId] = useState<string | null>(null);
  const [chatSwipeBackDragging, setChatSwipeBackDragging] = useState(false);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [isCallMinimized, setIsCallMinimized] = useState(false);
  const [incomingCall, setIncomingCall] = useState<IncomingCallPayload | null>(null);
  const [mailComposeEmail, setMailComposeEmail] = useState<string | null>(null);

  const [composeMenuOpen, setComposeMenuOpen] = useState(false);
  const [composeChatModal, setComposeChatModal] = useState<{
    open: boolean;
    mode: ComposeModalMode;
  }>({ open: false, mode: "dm" });
  const [externalInviteOpen, setExternalInviteOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [ownProfileOpen, setOwnProfileOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [settingsSheet, setSettingsSheet] = useState<{ open: boolean; tab: SettingsTabKey }>({
    open: false,
    tab: "profile",
  });
  const [adminOpen, setAdminOpen] = useState(false);
  const [preJoinTarget, setPreJoinTarget] = useState<{
    meeting?: MeetingSummary | null;
    meetingId?: string;
    slug?: string;
  } | null>(null);
  const [meetingDetailsTarget, setMeetingDetailsTarget] = useState<MeetingSummary | null>(null);
  const [meetingFormState, setMeetingFormState] = useState<{
    open: boolean;
    meeting?: MeetingSummary | null;
    draft?: MeetingFormDraftInput | null;
  }>({ open: false, meeting: null, draft: null });
  const [aiMeetingOpen, setAiMeetingOpen] = useState(false);
  const [endedMeetingLinkSlug, setEndedMeetingLinkSlug] = useState<string | null>(null);

  const { toasts, pushToast, dismissToast, clearToasts } = useToastStack(4);
  const showToastRef = useRef(pushToast);
  showToastRef.current = pushToast;
  const activeCallRef = useRef(activeCall);
  activeCallRef.current = activeCall;
  const isCallMinimizedRef = useRef(isCallMinimized);
  isCallMinimizedRef.current = isCallMinimized;
  const selectedConversationIdRef = useRef(selectedConversationId);
  selectedConversationIdRef.current = selectedConversationId;
  const recentMissedCallToastsRef = useRef<Map<string, number>>(new Map());
  const socketDisconnectRef = useRef<(() => void) | null>(null);
  const userRoleRef = useRef<string | undefined>(undefined);
  const cleanupRef = useRef<(url: string, tok: string | null) => Promise<void>>(async () => {});
  const callActionHandlersRef = useRef<{
    accept: (callId: string) => Promise<void>;
    decline: (callId: string) => Promise<void>;
  }>({
    accept: async () => {},
    decline: async () => {},
  });

  const selectConversationId = useCallback((id: string | null, jumpId?: string | null) => {
    setSelectedConversationId(id);
    setPendingJumpMessageId(jumpId ?? null);
  }, []);

  const navigateTab = useCallback((nav: MobileNavSection | "admin") => {
    if (nav === "admin") {
      if (userRoleRef.current === "admin") setAdminOpen(true);
      return;
    }
    const nextTab: MobileNavSection = userRoleRef.current === "guest" ? "chats" : nav;
    tabHistoryRef.current = pushTabHistory(
      tabHistoryRef.current,
      activeTabRef.current,
      nextTab,
      "chats",
    );
    setActiveTab(nextTab);
  }, []);

  const openConversationFromOutside = useCallback((convId: string, jumpId?: string) => {
    setPendingJumpMessageId(jumpId ?? null);
    setSelectedConversationId(convId);
    tabHistoryRef.current = [];
    setActiveTab("chats");
    if (activeCallRef.current) setIsCallMinimized(true);
  }, []);

  const auth = useWorkspaceAuth({
    activeCallRef,
    isCallBusy: Boolean(activeCall || incomingCall),
    setActiveCall,
    setIsCallMinimized,
    setIncomingCall,
    navigateTab,
    openConversationFromOutside,
    onOpenSettings: () => setSettingsSheet({ open: true, tab: "profile" }),
    onOpenPreJoin: (target) => setPreJoinTarget(target),
    onOpenEndedMeetingLink: (slug) => setEndedMeetingLinkSlug(slug),
    onAcceptCallById: (callId) => callActionHandlersRef.current.accept(callId),
    onDeclineCallById: (callId) => callActionHandlersRef.current.decline(callId),
    onCleanupOnSignOut: (u, t) => cleanupRef.current(u, t),
    showToast: pushToast,
  });
  userRoleRef.current = auth.user?.role;
  const userRef = useRef(auth.user);
  userRef.current = auth.user;

  const domain = useWorkspaceDomains({
    serverUrl: auth.serverUrl,
    token: auth.token,
    user: auth.user,
    activeCall,
    setActiveCall,
    setIsCallMinimized,
    setIncomingCall,
    setGlobalError: auth.setGlobalError,
    setOfflineStartupPending: auth.setOfflineStartupPending,
    signOutCleanly: auth.signOutCleanly,
    showToast: pushToast,
    onNavigateTab: navigateTab,
    onSelectConversationId: selectConversationId,
    onOpenPreJoin: (target) => setPreJoinTarget(target),
  });

  cleanupRef.current = async (prevUrl, prevToken) => {
    socketDisconnectRef.current?.();
    await domain.unregisterDevicePushToken(prevUrl, prevToken);
    recentMissedCallToastsRef.current.clear();
    clearToasts();
    setSelectedConversationId(null);
    setPendingJumpMessageId(null);
    setEndedMeetingLinkSlug(null);
    domain.clearDomainState();
    tabHistoryRef.current = [];
    setActiveTab("chats");
    setActiveCall(null);
    domain.resetDualCallsState();
    setIsCallMinimized(false);
    setIncomingCall(null);
    setAdminOpen(false);
    setSettingsSheet({ open: false, tab: "profile" });
  };
  callActionHandlersRef.current = {
    accept: domain.handleAcceptCallById,
    decline: domain.handleDeclineCallById,
  };

  const { persistCallRecovery } = auth;
  useEffect(() => {
    persistCallRecovery(activeCall);
    if (!activeCall) setIsCallMinimized(false);
  }, [activeCall, persistCallRecovery]);

  const scheduleLocalNotifRef = useRef(auth.scheduleLocalNotif);
  scheduleLocalNotifRef.current = auth.scheduleLocalNotif;

  const { socketRef, socketInstance, socketConnected } = useAppSocket({
    serverUrl: auth.serverUrl,
    token: auth.token,
    currentUserId: auth.user?.id ?? null,
    activeDeviceToken: domain.activeDeviceToken,
    activeConversationId:
      selectedConversationId && (!activeCall || isCallMinimized) ? selectedConversationId : null,
    conversations: domain.conversations,
    users: domain.users,
    isCallActive: Boolean(activeCall || domain.heldCall),
    activeCallRef,
    heldCallRef: domain.heldCallRef,
    isCallMinimizedRef,
    userRef,
    selectedConversationIdRef,
    notificationsRef: domain.notificationsRef,
    recentMissedCallToastsRef,
    refreshWorkspace: domain.refreshWorkspace,
    signOutCleanly: auth.signOutCleanly,
    saveStoredUser,
    showToastRef,
    scheduleLocalNotifRef,
    setOfflineStartupPending: auth.setOfflineStartupPending,
    setConversations: domain.setConversations,
    setFolders: domain.setFolders,
    setUsers: domain.setUsers,
    setUser: auth.setUser,
    setMeetings: domain.setMeetings,
    setCalendarEvents: domain.setCalendarEvents,
    setNotifications: domain.setNotifications,
    setUnreadNotificationsCount: domain.setUnreadNotificationsCount,
    setNotificationsModalOpen: domain.setNotificationsModalOpen,
    setActiveCall,
    setIsCallMinimized,
    setIncomingCall,
    openConversation: openConversationFromOutside,
    openMeetingFromNotification: (slug) => {
      if (slug) auth.setPendingMeetingSlug(slug);
      else {
        navigateTab("meetings");
        if (activeCallRef.current) setIsCallMinimized(true);
      }
    },
    openCalendarFromNotification: () => navigateTab("calendar"),
    onUnseenMeetingsUpdated: domain.setUnseenMeetingsCount,
    onCallBack: (opts) => {
      if (opts.conversationId) void domain.handleStartDirectCall(opts.conversationId, false);
      else if (opts.callerId) void domain.handleStartCallWithUser(opts.callerId, false);
    },
    onExchangeUpdated: (scope) => {
      if (!auth.token) return;
      void domain.refreshExchangeSummary(auth.serverUrl, auth.token);
      if (scope === "calendar" || scope === "account")
        domain.setCalendarRefreshSignal((n) => n + 1);
      if (scope === "mail" || scope === "account") domain.setMailRefreshSignal((n) => n + 1);
    },
    onReleasePublished: (rel) => {
      if (rel.platform === "android_arm64" || rel.platform === "android_universal") {
        void auth.runUpdateCheck(auth.serverUrl, !activeCallRef.current);
      }
    },
    onCallMerged: (payload) => void domain.handleCallMergedEvent(payload),
    onHeldCallEnded: domain.handleHeldCallEndedRemotely,
  });
  socketDisconnectRef.current = () => {
    socketRef.current?.removeAllListeners();
    socketRef.current?.disconnect();
  };

  const selectedConversation = useMemo(() => {
    if (!selectedConversationId) return null;
    return (
      domain.conversations.find((c) => c.id === selectedConversationId) ??
      (domain.activeMeetingConversation?.id === selectedConversationId
        ? domain.activeMeetingConversation
        : null)
    );
  }, [domain.conversations, domain.activeMeetingConversation, selectedConversationId]);

  const effectiveNav: MobileNavSection = auth.user?.role === "guest" ? "chats" : activeTab;
  const hideBackgroundWorkspace = Boolean(selectedConversation) && !chatSwipeBackDragging;
  const isAuthenticated = Boolean(!auth.booting && auth.token && auth.user);
  useRootBackHandler();
  useBackHandler(
    () => {
      const popped = popTabHistory(tabHistoryRef.current, effectiveNav, "chats");
      if (!popped) return false;
      tabHistoryRef.current = popped.nextHistory;
      setActiveTab(popped.nextTab);
      return true;
    },
    { enabled: isAuthenticated && !selectedConversation, priority: BackPriority.TAB },
  );
  const openMailComposeFor = useCallback(
    (email?: string) => {
      if (email) setMailComposeEmail(email);
      navigateTab("mail");
    },
    [navigateTab],
  );
  const minimizedTopPad = activeCall && isCallMinimized ? 54 : 0;

  return (
    <SafeAreaView style={s.safeArea} edges={["top", "bottom"]}>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
      {auth.booting || !auth.token || !auth.user ? (
        <AppAuthShell
          booting={auth.booting}
          token={auth.token}
          user={auth.user}
          offlineStartupPending={auth.offlineStartupPending}
          offlineRetryBusy={auth.offlineRetryBusy}
          serverUrl={auth.serverUrl}
          oidcExchanging={auth.oidcExchanging}
          suppressAutoSso={auth.suppressAutoSso}
          networkConnected={networkConnected}
          globalError={auth.globalError}
          activeCall={activeCall}
          pendingChatInviteToken={auth.pendingChatInviteToken}
          pendingMeetingSlug={auth.pendingMeetingSlug}
          onRetryBootstrap={() => void auth.bootstrapAuth()}
          onSignOut={() => void auth.signOutCleanly()}
          onClearGlobalError={() => auth.setGlobalError(null)}
          onSetGlobalError={auth.setGlobalError}
          onOidcCallbackUrl={auth.applyIncomingUrl}
          onAuthenticated={auth.handleAuthenticated}
          onClearChatInvite={() => auth.setPendingChatInviteToken(null)}
          onClearMeetingSlug={() => auth.setPendingMeetingSlug(null)}
          onOpenConvFromInvite={openConversationFromOutside}
          onSetActiveCall={setActiveCall}
          onShowToast={(t) => pushToast({ kind: t.kind ?? "info", title: t.title, body: t.body })}
        />
      ) : (
        <View style={[s.flex1, { paddingTop: minimizedTopPad }]}>
          {auth.offlineStartupPending || !networkConnected ? (
            <Pressable
              style={({ pressed }) => [s.offBanner, pressed && s.pressed]}
              disabled={auth.offlineRetryBusy}
              onPress={() => void auth.bootstrapAuth()}
            >
              <Ionicons name="cloud-offline-outline" size={14} color={colors.warningBannerText} />
              <Text style={s.offBannerTxt}>
                {auth.offlineRetryBusy ? "Подключение..." : "Нет сети — Повторить"}
              </Text>
            </Pressable>
          ) : null}
          {auth.globalError ? (
            <Pressable
              style={({ pressed }) => [s.errBanner, pressed && s.pressed]}
              onPress={() => auth.setGlobalError(null)}
            >
              <Text style={s.errTxt}>{auth.globalError}</Text>
            </Pressable>
          ) : null}

          {/* Chat overlay is positioned against this box, so it stays below banners / call bar. */}
          <View style={s.flex1}>
            <View
              collapsable={false}
              pointerEvents={selectedConversation ? "none" : "auto"}
              style={[s.flex1, hideBackgroundWorkspace && s.hidden]}
              importantForAccessibility={selectedConversation ? "no-hide-descendants" : "auto"}
              accessibilityElementsHidden={Boolean(selectedConversation)}
              aria-hidden={Boolean(selectedConversation)}
            >
              <MobileTopHeader
                serverUrl={auth.serverUrl}
                user={auth.user}
                effectiveNav={effectiveNav}
                socketConnected={socketConnected}
                unreadNotificationsCount={domain.unreadNotificationsCount}
                soundEnabled={domain.soundEnabled}
                isPlushkinActive={Boolean(
                  selectedConversation && isPlushkinDm(selectedConversation),
                )}
                updateAvailable={Boolean(auth.updateCheck?.updateAvailable)}
                onOpenSearch={() => setCommandPaletteOpen(true)}
                onOpenCompose={() => setComposeMenuOpen(true)}
                onOpenPlushkin={() => void domain.handleOpenPlushkinChat()}
                onToggleAdmin={() => navigateTab("admin")}
                onOpenNotifications={() => domain.setNotificationsModalOpen(true)}
                onOpenProfileMenu={() => setProfileMenuOpen(true)}
              />

              <WorkspaceTabBody
                effectiveNav={effectiveNav}
                serverUrl={auth.serverUrl}
                token={auth.token}
                user={auth.user}
                domain={domain}
                setUser={auth.setUser}
                setGlobalError={auth.setGlobalError}
                setActiveCall={setActiveCall}
                onSelectConversation={selectConversationId}
                onOpenCommandPalette={() => setCommandPaletteOpen(true)}
                onOpenExternalInvite={() => setExternalInviteOpen(true)}
                mailComposeEmail={mailComposeEmail}
                onConsumeMailComposeEmail={() => setMailComposeEmail(null)}
                onOpenComposeMail={openMailComposeFor}
                onOpenProfileSettings={() => setSettingsSheet({ open: true, tab: "profile" })}
                onOpenExchangeSettings={() => setSettingsSheet({ open: true, tab: "exchange" })}
                onOpenPreJoin={(t) => setPreJoinTarget(t)}
                onOpenMeetingDetails={(m) => setMeetingDetailsTarget(m)}
                onOpenMeetingForm={setMeetingFormState}
                onOpenAiMeeting={() => setAiMeetingOpen(true)}
                onOpenChatFromOutside={(cid) => openConversationFromOutside(cid)}
                onShowToast={(toast) => pushToast(toInAppToastInput(toast))}
                onRefreshWorkspace={async () => {
                  if (auth.token) await domain.refreshWorkspace(auth.serverUrl, auth.token);
                }}
              />

              <MobileBottomNav
                effectiveNav={effectiveNav}
                isExternalUser={auth.user.role === "guest"}
                totalUnreadMessages={domain.totalUnread}
                unreadInboxCount={domain.unreadInboxCount}
                unseenMeetingsCount={domain.unseenMeetingsCount}
                onSelectNav={navigateTab}
              />
            </View>

            <WorkspaceChatOverlay
              serverUrl={auth.serverUrl}
              token={auth.token}
              user={auth.user}
              domain={domain}
              conversation={selectedConversation}
              socket={socketInstance}
              activeCall={activeCall}
              pendingJumpMessageId={pendingJumpMessageId}
              onJumpHandled={() => setPendingJumpMessageId(null)}
              onClose={() => selectConversationId(null, null)}
              onOpenConversation={openConversationFromOutside}
              onSendEmail={openMailComposeFor}
              onOpenGroupInvite={auth.setPendingGroupInviteCode}
              onOpenAppUrl={auth.applyIncomingUrl}
              onSwipeBackDraggingChange={setChatSwipeBackDragging}
            />
          </View>

          <AppOverlaysHost
            serverUrl={auth.serverUrl}
            token={auth.token}
            user={auth.user}
            socketConnected={socketConnected}
            conversations={domain.conversations}
            users={domain.users}
            availableTags={domain.availableTags}
            meetings={domain.meetings}
            activeTab={effectiveNav}
            selectedConversationId={selectedConversationId}
            exchangeAccount={domain.exchangeAccount}
            notifications={domain.notifications}
            unreadNotificationsCount={domain.unreadNotificationsCount}
            notificationsBusy={domain.notificationsBusy}
            notificationsLoading={domain.notificationsLoading}
            soundEnabled={domain.soundEnabled}
            updateCheck={auth.updateCheck}
            updateBannerDismissed={auth.updateBannerDismissed}
            isCallBusy={Boolean(activeCall || incomingCall)}
            composeMenuOpen={composeMenuOpen}
            setComposeMenuOpen={setComposeMenuOpen}
            composeChatModal={composeChatModal}
            setComposeChatModal={setComposeChatModal}
            externalInviteOpen={externalInviteOpen}
            setExternalInviteOpen={setExternalInviteOpen}
            profileMenuOpen={profileMenuOpen}
            setProfileMenuOpen={setProfileMenuOpen}
            ownProfileOpen={ownProfileOpen}
            setOwnProfileOpen={setOwnProfileOpen}
            commandPaletteOpen={commandPaletteOpen}
            setCommandPaletteOpen={setCommandPaletteOpen}
            notificationsModalOpen={domain.notificationsModalOpen}
            setNotificationsModalOpen={domain.setNotificationsModalOpen}
            settingsSheet={settingsSheet}
            setSettingsSheet={setSettingsSheet}
            adminOpen={adminOpen}
            setAdminOpen={setAdminOpen}
            updateModalOpen={auth.updateModalOpen}
            setUpdateModalOpen={auth.setUpdateModalOpen}
            preJoinTarget={preJoinTarget}
            setPreJoinTarget={setPreJoinTarget}
            meetingDetailsTarget={meetingDetailsTarget}
            setMeetingDetailsTarget={setMeetingDetailsTarget}
            meetingFormState={meetingFormState}
            setMeetingFormState={setMeetingFormState}
            aiMeetingOpen={aiMeetingOpen}
            setAiMeetingOpen={setAiMeetingOpen}
            groupInviteCode={auth.pendingGroupInviteCode}
            onCloseGroupInvite={() => auth.setPendingGroupInviteCode(null)}
            onShowToast={(title, body) => pushToast({ title, body, kind: "info" })}
            onToggleSound={domain.toggleSoundEnabled}
            onToggleTheme={toggleTheme}
            onNavigateTab={navigateTab}
            onOpenPlushkin={() => void domain.handleOpenPlushkinChat()}
            onCreateDm={domain.handleCreateDm}
            onCreatedConversation={(c) => domain.openCreatedConversation(c, true)}
            onSelectConversationId={selectConversationId}
            onOpenMeetingChat={(m) => void domain.handleOpenMeetingChat(m)}
            onJoinMeetingFromPreJoin={domain.handleJoinMeetingImmediate}
            onJoinGuestSession={(session, opts) => {
              setActiveCall({
                session,
                directCallId: null,
                directCallRinging: false,
                initialAudio: opts.initialAudio,
                initialVideo: opts.initialVideo,
              });
            }}
            onComposeMail={openMailComposeFor}
            onMarkRead={(ids) => void domain.handleMarkNotificationsRead(ids)}
            onMarkAllRead={() => void domain.handleMarkNotificationsRead()}
            onNotificationAction={(item) => void domain.handleNotificationAction(item)}
            onUserUpdated={(upd) => {
              auth.setUser(upd);
              void saveStoredUser(upd);
              domain.setUsers((prev) => prev.map((u) => (u.id === upd.id ? upd : u)));
            }}
            onExchangeAccountUpdated={(acc) => {
              domain.setExchangeAccount(acc);
              if (auth.token) void domain.refreshExchangeSummary(auth.serverUrl, auth.token);
              domain.setCalendarRefreshSignal((n) => n + 1);
              domain.setMailRefreshSignal((n) => n + 1);
            }}
            onChangeServerUrl={(saved) => auth.resetSessionState({ nextServerUrl: saved })}
            onCheckForUpdates={() => auth.runUpdateCheck(auth.serverUrl, false)}
            onRefreshWorkspace={async () => {
              if (auth.token) await domain.refreshWorkspace(auth.serverUrl, auth.token);
            }}
            onLogout={() => void auth.signOutCleanly()}
            onError={auth.setGlobalError}
          />
          {endedMeetingLinkSlug && auth.token ? (
            <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}>
              <MeetingLinkArtifactsScreen
                serverUrl={auth.serverUrl}
                slug={endedMeetingLinkSlug}
                token={auth.token}
                onBack={() => setEndedMeetingLinkSlug(null)}
              />
            </View>
          ) : null}
        </View>
      )}

      <MobileCallsHost
        serverUrl={auth.serverUrl}
        token={auth.token}
        currentUserId={auth.user?.id ?? null}
        currentUserRole={auth.user?.role}
        socket={socketInstance}
        activeCall={activeCall}
        heldCall={domain.heldCall}
        isCallMinimized={isCallMinimized}
        incomingCall={incomingCall}
        mergeBusy={domain.mergeBusy}
        targetMergeTitle={domain.targetMergeTitle}
        onMinimize={() => setIsCallMinimized(true)}
        onExpand={() => setIsCallMinimized(false)}
        onLeaveActive={() => void domain.handleLeaveCall()}
        onActiveEndedRemotely={(msg) => {
          void domain.handleLeaveCall();
          if (msg) auth.setGlobalError(msg);
        }}
        onLeaveHeld={() => void domain.handleEndHeldCall()}
        onHeldEndedRemotely={domain.handleHeldCallEndedRemotely}
        onSwapCalls={domain.handleSwapCalls}
        onMergeCalls={() => void domain.handleMergeCalls()}
        onAcceptIncoming={(c) => void domain.handleAcceptIncoming(c)}
        onAcceptIncomingAsSecond={(c) => void domain.handleAcceptIncomingAsSecond(c)}
        onDeclineIncoming={(c) => void domain.handleDeclineCallById(c.callId)}
        onShowToast={(t) => pushToast({ ...t, kind: t.kind ?? "info" })}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </SafeAreaView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  safeArea: { flex: 1, backgroundColor: colors.bg },
  flex1: { flex: 1 },
  hidden: { display: "none" },
  pressed: { opacity: 0.72 },
  errBanner: { backgroundColor: colors.dangerSurface, paddingHorizontal: 14, paddingVertical: 8 },
  errTxt: { color: colors.dangerText, fontSize: 12, textAlign: "center" },
  offBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: colors.warningBannerBg,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  offBannerTxt: { color: colors.warningBannerText, fontSize: 12, fontWeight: "600" },
}));
