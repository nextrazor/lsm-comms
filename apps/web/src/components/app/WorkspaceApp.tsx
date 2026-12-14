import {
  type ConversationSummaryDTO,
  formatRecurrenceSummary,
  isPlushkinBotConversation,
  type PublicUser,
} from "@lsm/shared/client";
import {
  Archive,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Folder,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  Pin,
  Plus,
  Repeat,
  Search,
  Shield,
  Sparkles,
  Tag,
  TextSearch,
  Users,
  Video,
  X,
} from "lucide-react";
import {
  type Dispatch,
  lazy,
  type MutableRefObject,
  type SetStateAction,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { api } from "../../api";
import { useCalendarDomain } from "../../hooks/useCalendarDomain";
import { usePersistedBool, useWorkspaceNotificationSync } from "../../hooks/useDesktopDeviceSync";
import { useDesktopUpdateNotice } from "../../hooks/useDesktopUpdateNotice";
import type { useDirectCalls } from "../../hooks/useDirectCalls";
import { useMailDomain } from "../../hooks/useMailDomain";
import { type ActiveCallState, useMeetingsDomain } from "../../hooks/useMeetingsDomain";
import { isConversationMuted, useMessengerDomain } from "../../hooks/useMessengerDomain";
import { useWorkspaceMobileBackNav } from "../../hooks/useMobileBackNav";
import { useWorkspaceSocket } from "../../hooks/useWorkspaceSocket";
import { loadSavedCalendarViewMode } from "../../lib/calendarViewMode";
import { getDesktopBridge } from "../../lib/desktopBridge";
import { clearActiveCallRecovery } from "../../lib/mediaPrefs";
import { getOpenModalCount } from "../../lib/useModalA11y";
import type { AdminTab } from "../AdminPanel";
import { ChatPanel } from "../ChatPanel";
import { ConversationPrimaryHeaderAction, openPlushkinBotDm } from "../chat/PlushkinThreadBar";
import { DesktopUpdateBanner } from "../DesktopUpdateBanner";
import { DownloadAppsModal } from "../DownloadAppsModal";
import { EmptyState } from "../EmptyState";
import type { SettingsHubSection } from "../ui/SettingsTabBar";
import { type WorkspaceToastItem, WorkspaceToastStack } from "../WorkspaceToastStack";
import {
  GuestMeetingEntryView,
  LazySpin,
  LobbyWaitingScreen,
  MessageNotificationToastCard,
  type NavSection,
  type PublicMeetingInfo,
} from "./AppAuthGate";
import { ChatFoldersBar } from "./ChatFoldersBar";
import { ConversationHeaderMenu } from "./ConversationHeaderMenu";
import { ConversationListItem } from "./ConversationListItem";
import { MeetingDetailsPane } from "./MeetingDetailsPane";
import {
  ComposeMenuPopover,
  DesktopNavRail,
  MobileBottomNav,
  MobileTopHeader,
  NAV_SECTION_TITLE,
} from "./WorkspaceShellNav";

const AdminPanel = lazy(() => import("../AdminPanel").then((m) => ({ default: m.AdminPanel })));
const CalendarPanel = lazy(() =>
  import("../CalendarPanel").then((m) => ({ default: m.CalendarPanel })),
);
const CalendarSidebar = lazy(() =>
  import("../CalendarPanel").then((m) => ({ default: m.CalendarSidebar })),
);
const ContactsPanel = lazy(() =>
  import("../ContactsPanel").then((m) => ({ default: m.ContactsPanel })),
);
const MailPanel = lazy(() => import("../MailPanel").then((m) => ({ default: m.MailPanel })));
const MeetingModal = lazy(() =>
  import("../MeetingModal").then((m) => ({ default: m.MeetingModal })),
);
const MeetingRoom = lazy(() => import("../MeetingRoom").then((m) => ({ default: m.MeetingRoom })));
const AiMeetingModal = lazy(() =>
  import("../AiMeetingModal").then((m) => ({ default: m.AiMeetingModal })),
);
const ConversationInfoModal = lazy(() =>
  import("../ConversationInfoModal").then((m) => ({ default: m.ConversationInfoModal })),
);
const UserProfileModal = lazy(() =>
  import("../UserProfileModal").then((m) => ({ default: m.UserProfileModal })),
);
const ExchangeSettingsModal = lazy(() =>
  import("../ExchangeSettingsModal").then((m) => ({ default: m.ExchangeSettingsModal })),
);
const SettingsHubModals = lazy(() =>
  import("../SettingsHubModals").then((m) => ({ default: m.SettingsHubModals })),
);
const CommandPalette = lazy(() =>
  import("../CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const GlobalSearchModal = lazy(() =>
  import("../chat/GlobalSearchModal").then((m) => ({ default: m.GlobalSearchModal })),
);
const IncomingCallModal = lazy(() =>
  import("../IncomingCallModal").then((m) => ({ default: m.IncomingCallModal })),
);
const ChatFolderModal = lazy(() =>
  import("../ChatFoldersModal").then((m) => ({ default: m.ChatFolderModal })),
);
const AssignConversationFoldersModal = lazy(() =>
  import("../ChatFoldersModal").then((m) => ({ default: m.AssignConversationFoldersModal })),
);
const NewDmModal = lazy(() =>
  import("../ConversationModals").then((m) => ({ default: m.NewDmModal })),
);
const ExternalInviteModal = lazy(() =>
  import("../ConversationModals").then((m) => ({ default: m.ExternalInviteModal })),
);
const NewGroupOrChannelModal = lazy(() =>
  import("../ConversationModals").then((m) => ({ default: m.NewGroupOrChannelModal })),
);
const DiscoverChannelsModal = lazy(() =>
  import("../ConversationModals").then((m) => ({ default: m.DiscoverChannelsModal })),
);
const MembersModal = lazy(() =>
  import("../ConversationModals").then((m) => ({ default: m.MembersModal })),
);

const RAIL_KEY = "lsm_nav_rail_expanded";
export type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

export interface WorkspaceAppProps {
  token: string;
  user: PublicUser;
  setUser: Dispatch<SetStateAction<PublicUser | null>>;
  guestSlug: string | null;
  setGuestSlug: Dispatch<SetStateAction<string | null>>;
  guestMeetingInfo: PublicMeetingInfo | null;
  guestLoading: boolean;
  guestError: string | null;
  guestWantsEmployeeLogin: boolean;
  initialSelectedConvId: string | null;
  onConsumeInitialSelectedConvId: () => void;
  activeCall: ActiveCallState | null;
  setActiveCall: Dispatch<SetStateAction<ActiveCallState | null>>;
  isCallMinimized: boolean;
  setIsCallMinimized: Dispatch<SetStateAction<boolean>>;
  activeBreakoutRoomName: string | null;
  setActiveBreakoutRoomName: Dispatch<SetStateAction<string | null>>;
  directCalls: ReturnType<typeof useDirectCalls>;
  clearPreJoinRef: MutableRefObject<(() => void) | null>;
  workspaceToasts: WorkspaceToastItem[];
  pushToast: (t: Omit<WorkspaceToastItem, "id"> & { id?: string }) => string;
  dismissToast: (id: string) => void;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
  theme: "dark" | "light";
  toggleTheme: () => void;
  soundEnabled: boolean;
  setSoundEnabled: Dispatch<SetStateAction<boolean>>;
  soundStorageKey: string;
  deferredInstallPrompt: BeforeInstallPromptEvent | null;
  onClearInstallPrompt: () => void;
  onLogoutTokenAndUser: () => void;
}

export function WorkspaceApp({
  token,
  user,
  setUser,
  guestSlug,
  setGuestSlug,
  guestMeetingInfo,
  guestLoading,
  guestError,
  guestWantsEmployeeLogin,
  initialSelectedConvId,
  onConsumeInitialSelectedConvId,
  activeCall,
  setActiveCall,
  isCallMinimized,
  setIsCallMinimized,
  activeBreakoutRoomName,
  setActiveBreakoutRoomName,
  directCalls,
  clearPreJoinRef,
  workspaceToasts,
  pushToast,
  dismissToast,
  setWorkspaceError,
  theme,
  toggleTheme,
  soundEnabled,
  setSoundEnabled,
  soundStorageKey,
  deferredInstallPrompt,
  onClearInstallPrompt,
  onLogoutTokenAndUser,
}: WorkspaceAppProps) {
  const [activeNav, setActiveNav] = useState<NavSection>("chats");
  const [navRailExpanded, toggleNavRailExpanded] = usePersistedBool(RAIL_KEY, false);
  const [sidebarSearch, setSidebarSearch] = useState("");
  const [socketConnected, setSocketConnected] = useState(false);
  const [profileSettingsOpen, setProfileSettingsOpen] = useState(false);
  const [mediaSettingsOpen, setMediaSettingsOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearchInitialQuery, setGlobalSearchInitialQuery] = useState("");
  const [notificationModalOpen, setNotificationModalOpen] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const mobileDetailOpenRef = useRef(mobileDetailOpen);
  mobileDetailOpenRef.current = mobileDetailOpen;
  const [isDesktopViewport, setIsDesktopViewport] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true,
  );
  const [openConvMenuId, setOpenConvMenuId] = useState<string | null>(null);
  const [composeMenuOpen, setComposeMenuOpen] = useState(false);
  const [chatHeaderMenuOpen, setChatHeaderMenuOpen] = useState(false);
  const [chatPanelCmd, setChatPanelCmd] = useState<{ kind: "media" | "clean"; seq: number } | null>(
    null,
  );
  const [railNotificationsOpen, setRailNotificationsOpen] = useState(false);
  const [railProfileOpen, setRailProfileOpen] = useState(false);
  const [downloadAppsOpen, setDownloadAppsOpen] = useState(false);
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTab | undefined>(undefined);
  const desktopUpdate = useDesktopUpdateNotice(token);
  const [desktopCallHeaderSlot, setDesktopCallHeaderSlot] = useState<HTMLDivElement | null>(null);
  const [mobileCallHeaderSlot, setMobileCallHeaderSlot] = useState<HTMLDivElement | null>(null);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const isExternalUser = user.role === "guest";
  const effectiveNav: NavSection = isExternalUser
    ? "chats"
    : activeNav === "admin" && user.role !== "admin"
      ? "chats"
      : activeNav;
  const effectiveNavRef = useRef<NavSection>(effectiveNav);
  effectiveNavRef.current = effectiveNav;
  useEffect(() => {
    if (isExternalUser && activeNav !== "chats") setActiveNav("chats");
  }, [isExternalUser, activeNav]);

  const calendarRefreshCbRef = useRef<(() => void) | null>(null);
  const startDirectCallRef = useRef<(convId: string) => Promise<void>>(async () => {});
  const meetingsDom = useMeetingsDomain({
    token,
    effectiveNav,
    activeCall,
    setActiveCall,
    setIsCallMinimized,
    setActiveNav,
    setWorkspaceError,
    pushToast,
    onCalendarRefreshNeeded: calendarRefreshCbRef,
  });
  clearPreJoinRef.current = () => meetingsDom.setPreJoinMeeting(null);
  startDirectCallRef.current = directCalls.handleStartDirectCall;

  const [activePlushkinThread, setActivePlushkinThread] = useState<ConversationSummaryDTO | null>(
    null,
  );
  const messenger = useMessengerDomain({
    token,
    user,
    setUser,
    isExternalUser,
    effectiveNav,
    activeCall,
    activeCallRef: directCalls.activeCallRef,
    isCallMinimized,
    isCallMinimizedRef: directCalls.isCallMinimizedRef,
    mobileDetailOpen,
    setActiveNav,
    setMobileDetailOpen,
    setWorkspaceError,
    pushToast,
    startDirectCall: (id) => startDirectCallRef.current(id),
    sidebarSearch,
    soundEnabled,
    setSoundEnabled,
    soundStorageKey,
    externalSelectedId: activePlushkinThread?.id ?? null,
  });
  const calendarDom = useCalendarDomain({
    token,
    userLoaded: true,
    isExternalUser,
    effectiveNav,
    loadDirectoryUsers: messenger.loadDirectoryUsers,
    refreshMeetings: meetingsDom.refreshMeetings,
    setMeetings: meetingsDom.setMeetings,
    setSelectedMeeting: meetingsDom.setSelectedMeeting,
    setWorkspaceError,
  });
  calendarRefreshCbRef.current = () => {
    void calendarDom.refreshCalendar(
      token,
      calendarDom.calendarAnchorDate,
      calendarDom.calendarViewMode,
      calendarDom.calendarScope,
      calendarDom.calendarIncludeInstant,
    );
  };
  const mailDom = useMailDomain({
    token,
    user,
    effectiveNav,
    effectiveNavRef,
    isExternalUser,
    directoryUsers: messenger.directoryUsers,
    loadDirectoryUsers: messenger.loadDirectoryUsers,
    refreshMeetings: meetingsDom.refreshMeetings,
    refreshCalendarNow: async () => {
      await calendarDom.refreshCalendar(
        token,
        calendarDom.calendarAnchorDate,
        calendarDom.calendarViewMode,
        calendarDom.calendarScope,
        calendarDom.calendarIncludeInstant,
      );
    },
    setActiveNav,
    openMeetingDraft: (draft) => {
      calendarDom.setMeetingModalInitial(null);
      calendarDom.setMeetingModalDate(null);
      calendarDom.setMeetingModalDraft(draft);
      calendarDom.setMeetingModalOpen(true);
    },
    setWorkspaceError,
  });

  useEffect(() => {
    if (!initialSelectedConvId) return;
    messenger.setSelectedConversationId(initialSelectedConvId);
    onConsumeInitialSelectedConvId();
  }, [initialSelectedConvId, messenger.setSelectedConversationId, onConsumeInitialSelectedConvId]);

  const shownMissedCallToastIdsRef = useRef<Set<string>>(new Set());
  const deletedMeetingToastIdsRef = useRef<Set<string>>(new Set());
  const handleJoinMeetingByIdRef = useRef(meetingsDom.handleJoinMeetingById);
  handleJoinMeetingByIdRef.current = meetingsDom.handleJoinMeetingById;

  const { openChatConv, handleOpenNotificationConversation, handleCallBackNotification } =
    useWorkspaceNotificationSync({
      token,
      user,
      hasActiveCall: Boolean(activeCall),
      activeCallRef: directCalls.activeCallRef,
      conversationsRef: messenger.conversationsRef,
      setActiveNav,
      setActiveFolderId: messenger.setActiveFolderId,
      setSelectedConversationId: messenger.setSelectedConversationId,
      setMobileDetailOpen,
      setOpenConvMenuId,
      setIsCallMinimized,
      setIncomingCall: directCalls.setIncomingCall,
      refreshConversations: messenger.refreshConversations,
      onStartDirectCall: directCalls.handleStartDirectCall,
      onStartCallFromContact: messenger.handleStartCallFromContact,
      onAcceptCallById: directCalls.handleAcceptCallById,
      onDeclineCallById: directCalls.handleDeclineCallById,
      onJoinMeetingById: (id) => handleJoinMeetingByIdRef.current(id),
    });
  useWorkspaceSocket({
    token,
    userId: user.id,
    userRole: user.role,
    effectiveNavRef,
    soundEnabledRef,
    mobileDetailOpenRef,
    activeCallRef: directCalls.activeCallRef,
    incomingCallRef: directCalls.incomingCallRef,
    isCallMinimizedRef: directCalls.isCallMinimizedRef,
    selectedConversationIdRef: messenger.selectedConversationIdRef,
    conversationsRef: messenger.conversationsRef,
    meetingsRef: meetingsDom.meetingsRef,
    notificationsRef: messenger.notificationsRef,
    countedNotifyMsgIdsRef: messenger.countedNotifyMsgIdsRef,
    pendingNotifyByConvRef: messenger.pendingNotifyByConvRef,
    calendarRefreshArgsRef: calendarDom.calendarRefreshArgsRef,
    mailRefreshArgsRef: mailDom.mailRefreshArgsRef,
    setSocketConnected,
    setUser,
    setDirectoryUsers: messenger.setDirectoryUsers,
    setConversations: messenger.setConversations,
    setSelectedMembers: messenger.setSelectedMembers,
    setViewingProfileUser: messenger.setViewingProfileUser,
    setIncomingCall: directCalls.setIncomingCall,
    setActiveCall,
    setSelectedCalendarEvent: calendarDom.setSelectedCalendarEvent,
    setNotifications: messenger.setNotifications,
    setUnreadNotificationsCount: messenger.setUnreadNotificationsCount,
    setUnreadInboxCount: mailDom.setUnreadInboxCount,
    setMessageToasts: messenger.setMessageToasts,
    setActiveNav,
    setActiveFolderId: messenger.setActiveFolderId,
    setSelectedConversationId: messenger.setSelectedConversationId,
    setMobileDetailOpen,
    setIsCallMinimized,
    pushToast,
    refreshConversations: messenger.refreshConversations,
    refreshChatFolders: messenger.refreshChatFolders,
    refreshPresences: messenger.refreshPresences,
    refreshNotifications: messenger.refreshNotifications,
    refreshMembers: messenger.refreshMembers,
    refreshMeetings: meetingsDom.refreshMeetings,
    refreshCalendar: calendarDom.refreshCalendar,
    refreshExchangeAccount: mailDom.refreshExchangeAccount,
    refreshMail: mailDom.refreshMail,
    onStartDirectCall: (id) => directCalls.handleStartDirectCall(id),
    onJoinMeetingById: (id) => handleJoinMeetingByIdRef.current(id),
    onOpenNotificationConversation: handleOpenNotificationConversation,
    onCallBackNotification: handleCallBackNotification,
    shownMissedCallToastIdsRef,
    deletedMeetingToastIdsRef,
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 768px)");
    const onChange = () => setIsDesktopViewport(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    if (!activeBreakoutRoomName)
      document.title =
        messenger.totalUnreadMessages > 0
          ? `(${messenger.totalUnreadMessages}) LSM.Comms`
          : "LSM.Comms";
    getDesktopBridge()?.setUnreadCount(messenger.totalUnreadMessages);
  }, [activeBreakoutRoomName, messenger.totalUnreadMessages]);
  useEffect(() => {
    if (
      !openConvMenuId &&
      !composeMenuOpen &&
      !chatHeaderMenuOpen &&
      !railNotificationsOpen &&
      !railProfileOpen
    )
      return;
    const closeAll = () => {
      setOpenConvMenuId(null);
      setComposeMenuOpen(false);
      setChatHeaderMenuOpen(false);
      setRailNotificationsOpen(false);
      setRailProfileOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest("[data-conv-menu-root]") && !t?.closest("[data-ui-popover-root]")) closeAll();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAll();
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openConvMenuId, composeMenuOpen, chatHeaderMenuOpen, railNotificationsOpen, railProfileOpen]);

  const {
    refreshConversations,
    refreshChatFolders,
    refreshPresences,
    refreshNotifications,
    loadDirectoryUsers,
  } = messenger;
  const { refreshMeetings } = meetingsDom;
  const { refreshExchangeAccount } = mailDom;
  useEffect(() => {
    if (!user.id) return;
    void refreshConversations(token);
    void refreshChatFolders(token);
    void refreshPresences(token);
    void refreshNotifications(token);
    if (user.role !== "guest") {
      void loadDirectoryUsers(token);
      void refreshMeetings(token);
      void refreshExchangeAccount(token);
    }
  }, [
    token,
    user.id,
    user.role,
    refreshConversations,
    refreshChatFolders,
    refreshPresences,
    refreshNotifications,
    loadDirectoryUsers,
    refreshMeetings,
    refreshExchangeAccount,
  ]);

  const callFullscreenOpen = Boolean(activeCall && !isCallMinimized);
  const selectedConvObj =
    messenger.selectedConversation ??
    (activePlushkinThread?.id === messenger.selectedConversationId ? activePlushkinThread : null);
  const selectedMeetingObj = meetingsDom.selectedMeeting;
  const dashTab = meetingsDom.dashboardTab;
  useEffect(() => {
    if (callFullscreenOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        (e.code === "KeyK" || e.key.toLowerCase() === "k")
      ) {
        if (!commandPaletteOpen && getOpenModalCount() === 0) {
          e.preventDefault();
          setCommandPaletteOpen(true);
        }
        return;
      }
      if (e.defaultPrevented || getOpenModalCount() > 0) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable) &&
        !(e.altKey || e.metaKey || e.ctrlKey)
      )
        return;
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const tabs: Record<string, NavSection> = {
          Digit1: "chats",
          "1": "chats",
          Digit2: "contacts",
          "2": "contacts",
          Digit3: "meetings",
          "3": "meetings",
          Digit4: "calendar",
          "4": "calendar",
          Digit5: "mail",
          "5": "mail",
        };
        const target = tabs[e.code] ?? tabs[e.key];
        if (target && (target === "chats" || !isExternalUser)) {
          e.preventDefault();
          setActiveNav(target);
          setMobileDetailOpen(false);
          return;
        }
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        (e.code === "KeyF" || e.key.toLowerCase() === "f")
      ) {
        const chatVisible =
          (effectiveNav === "chats" &&
            Boolean(selectedConvObj) &&
            selectedConvObj?.type !== "meeting" &&
            (!isExternalUser || selectedConvObj?.type !== "channel")) ||
          (effectiveNav === "meetings" && Boolean(selectedMeetingObj) && dashTab === "chat");
        if (chatVisible) {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent("lsm:focus-chat-search"));
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    callFullscreenOpen,
    commandPaletteOpen,
    isExternalUser,
    effectiveNav,
    selectedConvObj,
    selectedMeetingObj,
    dashTab,
  ]);

  const mobileBack = useWorkspaceMobileBackNav({
    activeNav,
    effectiveNav,
    setActiveNav,
    mobileDetailOpen,
    setMobileDetailOpen,
    activeCall: Boolean(activeCall),
    isCallMinimized,
    setIsCallMinimized,
    lobbyWaiting: Boolean(directCalls.lobbyWaiting),
    setLobbyWaiting: directCalls.setLobbyWaiting,
    preJoinOpen: Boolean(meetingsDom.preJoinMeeting),
    setPreJoinMeeting: meetingsDom.setPreJoinMeeting,
    setJoinError: meetingsDom.setJoinError,
    guestSlugActive: Boolean(guestSlug && !guestWantsEmployeeLogin),
    setGuestSlug,
    popoverOpen: Boolean(
      composeMenuOpen ||
        railNotificationsOpen ||
        railProfileOpen ||
        openConvMenuId ||
        chatHeaderMenuOpen,
    ),
    closePopovers: () => {
      setComposeMenuOpen(false);
      setRailNotificationsOpen(false);
      setRailProfileOpen(false);
      setOpenConvMenuId(null);
      setChatHeaderMenuOpen(false);
    },
  });

  const logout = useCallback(() => {
    messenger.resetMessengerState();
    meetingsDom.resetMeetingsState();
    calendarDom.resetCalendarState();
    mailDom.resetMailState();
    setSidebarSearch("");
    setNotificationModalOpen(false);
    setMobileDetailOpen(false);
    mobileBack.resetTabHistory();
    setActiveNav("chats");
    setGlobalSearchOpen(false);
    setOpenConvMenuId(null);
    setRailNotificationsOpen(false);
    shownMissedCallToastIdsRef.current.clear();
    deletedMeetingToastIdsRef.current.clear();
    onLogoutTokenAndUser();
  }, [
    messenger,
    meetingsDom,
    calendarDom,
    mailDom,
    mobileBack.resetTabHistory,
    onLogoutTokenAndUser,
  ]);

  const handleSelectNavSection = (s: NavSection, adminTab?: AdminTab) => {
    if (s === "calendar" && effectiveNav !== "calendar")
      calendarDom.setCalendarViewMode((prev) =>
        prev === "assistant" ? loadSavedCalendarViewMode() : prev,
      );
    setAdminInitialTab(s === "admin" ? adminTab : undefined);
    if (adminTab) setDownloadAppsOpen(false);
    mobileBack.recordTabChange(s);
    setActiveNav(s);
    setMobileDetailOpen(false);
  };

  const draggingPinnedIdRef = useRef(messenger.draggingPinnedId);
  draggingPinnedIdRef.current = messenger.draggingPinnedId;
  const dragOverPinnedIdRef = useRef(messenger.dragOverPinnedId);
  dragOverPinnedIdRef.current = messenger.dragOverPinnedId;
  const handleSelectConv = useCallback(
    (id: string) => {
      setOpenConvMenuId(null);
      messenger.setSelectedConversationId(id);
      setMobileDetailOpen(true);
    },
    [messenger.setSelectedConversationId],
  );
  const handleToggleConvMenu = useCallback(
    (id: string) => setOpenConvMenuId((p) => (p === id ? null : id)),
    [],
  );
  const handleOpenConvFolders = useCallback(
    (c: ConversationSummaryDTO) => {
      setOpenConvMenuId(null);
      messenger.setAssignFoldersConv(c);
    },
    [messenger.setAssignFoldersConv],
  );
  const handleConvToggleMute = useCallback(
    (c: ConversationSummaryDTO) => {
      setOpenConvMenuId(null);
      void messenger.handleToggleMuteConversation(c);
    },
    [messenger.handleToggleMuteConversation],
  );
  const handleConvToggleUnread = useCallback(
    (c: ConversationSummaryDTO) => {
      setOpenConvMenuId(null);
      void messenger.handleToggleUnreadConversation(c);
    },
    [messenger.handleToggleUnreadConversation],
  );
  const handleConvToggleArchive = useCallback(
    (c: ConversationSummaryDTO) => {
      setOpenConvMenuId(null);
      void messenger.handleToggleArchiveConversation(c);
    },
    [messenger.handleToggleArchiveConversation],
  );
  const handleConvDragStart = useCallback(
    (id: string, isPinned: boolean, isArchived: boolean, e: React.DragEvent<HTMLElement>) => {
      if (!isPinned || isArchived) return;
      messenger.setDraggingPinnedId(id);
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", id);
    },
    [messenger.setDraggingPinnedId],
  );
  const handleConvDragOver = useCallback(
    (id: string, isPinned: boolean, isArchived: boolean, e: React.DragEvent<HTMLElement>) => {
      const draggingId = draggingPinnedIdRef.current;
      if (!isPinned || isArchived || !draggingId || draggingId === id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dragOverPinnedIdRef.current !== id) messenger.setDragOverPinnedId(id);
    },
    [messenger.setDragOverPinnedId],
  );
  const handleConvDragLeave = useCallback(
    (id: string) => {
      if (dragOverPinnedIdRef.current === id) messenger.setDragOverPinnedId(null);
    },
    [messenger.setDragOverPinnedId],
  );
  const handleConvDrop = useCallback(
    (id: string, isPinned: boolean, isArchived: boolean, e: React.DragEvent<HTMLElement>) => {
      if (!isPinned || isArchived) return;
      e.preventDefault();
      void messenger.handleDropPinnedConversation(
        draggingPinnedIdRef.current || e.dataTransfer.getData("text/plain"),
        id,
      );
    },
    [messenger.handleDropPinnedConversation],
  );
  const handleConvDragEnd = useCallback(() => {
    messenger.setDraggingPinnedId(null);
    messenger.setDragOverPinnedId(null);
  }, [messenger.setDraggingPinnedId, messenger.setDragOverPinnedId]);

  const renderGlobalOverlays = () => (
    <>
      {directCalls.incomingCall && (
        <Suspense fallback={null}>
          <IncomingCallModal
            call={directCalls.incomingCall}
            isCallWaiting={Boolean(activeCall)}
            busy={directCalls.callBusy}
            soundEnabled={soundEnabled}
            onAccept={() => void directCalls.handleAcceptIncomingCall()}
            onDecline={() => void directCalls.handleDeclineIncomingCall()}
          />
        </Suspense>
      )}
      {(workspaceToasts.length > 0 || messenger.messageToasts.length > 0) && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed top-4 right-4 z-[110] flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2.5"
        >
          {messenger.messageToasts.map((t) => (
            <MessageNotificationToastCard
              key={t.id}
              toast={t}
              onOpen={(x) => {
                messenger.setMessageToasts((p) => p.filter((i) => i.id !== x.id));
                openChatConv(x.conversationId);
              }}
              onDismiss={(id) => messenger.setMessageToasts((p) => p.filter((x) => x.id !== id))}
            />
          ))}
          <WorkspaceToastStack embedded toasts={workspaceToasts} onDismiss={dismissToast} />
        </div>
      )}
      {desktopUpdate.bannerProps && <DesktopUpdateBanner {...desktopUpdate.bannerProps} />}
      {downloadAppsOpen && (
        <DownloadAppsModal
          open
          onClose={() => setDownloadAppsOpen(false)}
          token={token}
          isAdmin={user.role === "admin"}
          deferredInstallPrompt={deferredInstallPrompt}
          onClearInstallPrompt={onClearInstallPrompt}
          {...desktopUpdate.modalUpdateProps}
          onOpenAdminReleases={() => handleSelectNavSection("admin", "releases")}
        />
      )}
    </>
  );

  if (directCalls.lobbyWaiting)
    return (
      <>
        <LobbyWaitingScreen
          lobbyWaiting={directCalls.lobbyWaiting}
          onCancel={() => directCalls.setLobbyWaiting(null)}
        />
        {renderGlobalOverlays()}
      </>
    );
  if (
    (meetingsDom.preJoinMeeting && !activeCall) ||
    (guestSlug && !activeCall && !guestWantsEmployeeLogin)
  ) {
    return (
      <>
        <GuestMeetingEntryView
          user={user}
          token={token}
          isExternalUser={isExternalUser}
          preJoinMeeting={!activeCall ? meetingsDom.preJoinMeeting : null}
          guestSlug={!activeCall ? guestSlug : null}
          guestLoading={guestLoading}
          guestMeetingInfo={guestMeetingInfo}
          guestError={guestError}
          guestWantsEmployeeLogin={guestWantsEmployeeLogin}
          joiningMeeting={meetingsDom.joiningMeeting}
          joinError={meetingsDom.joinError}
          joiningGuest={directCalls.joiningGuest}
          lobbyRejectedReason={directCalls.lobbyRejectedReason}
          onClearPreJoin={mobileBack.clearPreJoin}
          onEmployeeJoin={meetingsDom.handleEmployeePreJoinJoin}
          onClearGuestSlug={mobileBack.clearGuestSlug}
          onSwitchEmployeeLogin={() => {}}
          onGuestJoin={directCalls.handleGuestPreJoinJoin}
        />
        {renderGlobalOverlays()}
      </>
    );
  }

  const activeConversation =
    effectiveNav === "chats" &&
    selectedConvObj &&
    selectedConvObj.type !== "meeting" &&
    (!isExternalUser || selectedConvObj.type !== "channel")
      ? selectedConvObj
      : null;
  const myChatMutedUntilMs = activeConversation?.myChatMutedUntil
    ? Date.parse(activeConversation.myChatMutedUntil)
    : NaN;
  const isMyChatMuted = Number.isFinite(myChatMutedUntilMs) && myChatMutedUntilMs > Date.now();
  const myChatMutedReason = isMyChatMuted
    ? new Date(myChatMutedUntilMs).getUTCFullYear() >= 2090
      ? "Модератор ограничил отправку сообщений в этом чате"
      : `Модератор ограничил отправку сообщений до ${new Date(myChatMutedUntilMs).toLocaleString("ru-RU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}`
    : undefined;
  const canPost = activeConversation
    ? !(
        isMyChatMuted ||
        activeConversation.myRole === "readonly" ||
        (activeConversation.type === "channel" &&
          activeConversation.isBroadcast &&
          activeConversation.myRole !== "owner" &&
          activeConversation.myRole !== "admin" &&
          user.role !== "admin")
      )
    : true;
  const canComment = activeConversation
    ? !(
        isMyChatMuted ||
        activeConversation.myRole === "readonly" ||
        (activeConversation.type === "channel" && !activeConversation.commentsEnabled)
      )
    : true;
  const readOnlyReason = !canPost
    ? isMyChatMuted
      ? myChatMutedReason
      : activeConversation?.type === "channel" && activeConversation.isBroadcast
        ? "В этом канале публиковать сообщения могут только администраторы"
        : "У вас права только на чтение в этом чате"
    : undefined;
  const commentReadOnlyReason = isMyChatMuted
    ? myChatMutedReason
    : activeConversation?.myRole === "readonly"
      ? "У вас права только на чтение в этом чате"
      : undefined;
  const convSubtitle = activeConversation
    ? activeConversation.type === "dm"
      ? activeConversation.hasExternalMember
        ? "Личный чат 1-на-1 • Внешний собеседник"
        : "Личный чат 1-на-1"
      : activeConversation.type === "group"
        ? `Группа • ${activeConversation.memberCount} уч.`
        : activeConversation.isBroadcast
          ? "Канал объявлений (только чтение для подписчиков)"
          : "Тематический канал"
    : undefined;
  const canManageMembers = activeConversation
    ? !isExternalUser &&
      (activeConversation.myRole === "owner" ||
        activeConversation.myRole === "admin" ||
        user.role === "admin")
    : false;
  const canModerateConv = activeConversation
    ? !isExternalUser &&
      (activeConversation.myRole === "owner" ||
        activeConversation.myRole === "admin" ||
        activeConversation.myRole === "moderator" ||
        user.role === "admin")
    : false;
  const activePeerUserId =
    activeConversation?.type === "dm"
      ? (activeConversation.peerUser?.id ?? activeConversation.peerUserId ?? null)
      : null;
  const activeConversationMuted = isConversationMuted(activeConversation);
  const activePeerUser = activePeerUserId
    ? (messenger.usersById[activePeerUserId] ?? activeConversation?.peerUser ?? null)
    : null;

  const openDraftModal = (
    draft: Parameters<typeof calendarDom.setMeetingModalDraft>[0],
    date: Date | null = null,
  ) => {
    calendarDom.setMeetingModalInitial(null);
    calendarDom.setMeetingModalDate(date);
    calendarDom.setMeetingModalDraft(draft);
    calendarDom.setMeetingModalOpen(true);
  };
  const closeMeetingModal = () => {
    calendarDom.setMeetingModalOpen(false);
    calendarDom.setMeetingModalInitial(null);
    calendarDom.setMeetingModalDate(null);
    calendarDom.setMeetingModalDraft(null);
  };
  const openExchangeSettings = () => {
    mailDom.setExchangeModalTab("ews");
    mailDom.setExchangeModalOpen(true);
  };
  const canSendMail =
    !isExternalUser &&
    Boolean(mailDom.exchangeAccount && mailDom.exchangeAccount.status !== "disconnected");

  const handleSwitchSettingsTab = (tab: SettingsHubSection) => {
    setProfileSettingsOpen(tab === "profile");
    setMediaSettingsOpen(tab === "media");
    setNotificationModalOpen(tab === "notifications");
    mailDom.setExchangeModalOpen(tab === "exchange" && !isExternalUser);
  };

  const handleOpenPlushkinChat = async () => {
    if (!token || isExternalUser) return;
    await openPlushkinBotDm(token, messenger.setConversations, (conv) => {
      handleSelectNavSection("chats");
      messenger.setSelectedConversationId(conv.id);
      setMobileDetailOpen(true);
    });
  };

  const activeIsPlushkinBot = Boolean(
    activeConversation && isPlushkinBotConversation(activeConversation),
  );

  const conversationHeaderActions = activeConversation ? (
    <ConversationPrimaryHeaderAction
      conversation={activeConversation}
      token={token}
      conversations={messenger.conversations}
      startingCall={directCalls.startingCall}
      onStartDirectCall={(id) => void directCalls.handleStartDirectCall(id)}
      onOpenThread={(c) => {
        setActivePlushkinThread(c);
        messenger.setSelectedConversationId(c.id);
        setMobileDetailOpen(true);
      }}
      onUpdateThread={(c) => {
        setActivePlushkinThread((p) => (p?.id === c.id ? c : p));
        messenger.setConversations((p) => p.map((x) => (x.id === c.id ? c : x)));
      }}
    />
  ) : undefined;

  const conversationHeaderEndActions = activeConversation ? (
    <div className="flex items-center gap-0.5 sm:gap-1">
      {(activeConversation.type === "group" || activeConversation.type === "channel") && (
        <button
          type="button"
          data-testid="open-members-btn"
          onClick={() => void messenger.handleOpenMembersModal()}
          title="Участники"
          aria-label="Участники"
          className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-tint-strong hover:text-fg transition"
        >
          <Users className="h-4 w-4" />
        </button>
      )}
      <ConversationHeaderMenu
        conv={activeConversation}
        muted={activeConversationMuted}
        open={chatHeaderMenuOpen}
        prefBusy={messenger.prefBusyId === activeConversation.id}
        pinBusy={messenger.pinBusyId === activeConversation.id}
        canModerate={canModerateConv}
        onToggleOpen={() => setChatHeaderMenuOpen((v) => !v)}
        onOpenSharedMedia={() => {
          setChatHeaderMenuOpen(false);
          setChatPanelCmd((p) => ({ kind: "media", seq: (p?.seq ?? 0) + 1 }));
        }}
        onOpenClean={() => {
          setChatHeaderMenuOpen(false);
          setChatPanelCmd((p) => ({ kind: "clean", seq: (p?.seq ?? 0) + 1 }));
        }}
        onToggleMute={() => {
          setChatHeaderMenuOpen(false);
          void messenger.handleToggleMuteConversation(activeConversation);
        }}
        onTogglePin={() => {
          setChatHeaderMenuOpen(false);
          void messenger.handleTogglePinConversation(activeConversation);
        }}
        onOpenFolders={() => {
          setChatHeaderMenuOpen(false);
          messenger.setAssignFoldersConv(activeConversation);
        }}
        onOpenMembers={() => {
          setChatHeaderMenuOpen(false);
          void messenger.handleOpenMembersModal();
        }}
      />
    </div>
  ) : undefined;

  const shellProps = {
    user,
    isExternalUser,
    effectiveNav,
    navRailExpanded,
    toggleNavRailExpanded,
    totalUnreadMessages: messenger.totalUnreadMessages,
    unreadInboxCount: mailDom.unreadInboxCount,
    socketConnected,
    theme,
    toggleTheme,
    soundEnabled,
    notifications: messenger.notifications,
    unreadNotificationsCount: messenger.unreadNotificationsCount,
    notificationsLoading: messenger.notificationsLoading,
    notificationsMarkingRead: messenger.notificationsMarkingRead,
    composeMenuOpen,
    setComposeMenuOpen,
    railNotificationsOpen,
    setRailNotificationsOpen,
    railProfileOpen,
    setRailProfileOpen,
    onSelectNav: handleSelectNavSection,
    onRefreshNotifications: () => void messenger.refreshNotifications(token),
    onToggleSound: messenger.handleToggleSoundNotifications,
    onOpenPushSettings: () => setNotificationModalOpen(true),
    onMarkRead: (ids: string[]) => void messenger.handleMarkNotificationsRead(ids),
    onMarkAllRead: () => void messenger.handleMarkAllNotificationsRead(),
    onJoinMeeting: (id: string) => void meetingsDom.handleJoinMeetingById(id),
    onOpenConversation: handleOpenNotificationConversation,
    onCallBack: (o: { conversationId?: string; callerId?: string }) =>
      void handleCallBackNotification(o),
    onOpenProfileSettings: () => setProfileSettingsOpen(true),
    onOpenOwnProfile: () => messenger.setViewingProfileUser(user),
    onLogout: logout,
    onOpenNewDm: () => void messenger.handleOpenNewDm(),
    onOpenNewGroup: () => void messenger.handleOpenNewGroupOrChannel("group"),
    onOpenNewChannel: () => void messenger.handleOpenNewGroupOrChannel("channel"),
    onOpenDiscover: () => void messenger.handleOpenDiscoverChannels(),
    onOpenExternalInvite: () => messenger.setExternalInviteOpen(true),
    isPlushkinActive: activeIsPlushkinBot,
    onOpenPlushkinChat: () => void handleOpenPlushkinChat(),
    onOpenDownloadApps: () => {
      setComposeMenuOpen(false);
      setRailNotificationsOpen(false);
      setRailProfileOpen(false);
      setDownloadAppsOpen(true);
    },
    ...desktopUpdate.navProps,
  };

  const showMobileMain =
    effectiveNav === "contacts" ||
    effectiveNav === "calendar" ||
    effectiveNav === "admin" ||
    effectiveNav === "mail" ||
    mobileDetailOpen;
  const showMobileBottomNav =
    !mobileDetailOpen ||
    effectiveNav === "contacts" ||
    effectiveNav === "calendar" ||
    effectiveNav === "mail" ||
    effectiveNav === "admin";
  const hideDesktopSidebar = effectiveNav === "mail";
  const normSearch = sidebarSearch.trim().toLowerCase();
  const filteredMeetings = normSearch
    ? meetingsDom.meetings.filter(
        (m) =>
          m.title.toLowerCase().includes(normSearch) ||
          m.inviteSlug.toLowerCase().includes(normSearch),
      )
    : meetingsDom.meetings;
  const isArchiveOpen = messenger.archiveExpanded || Boolean(normSearch);
  const archiveUnreadCount = messenger.archivedInView.reduce(
    (acc, i) => ((i.unreadCount || 0) > 0 ? acc + i.unreadCount : i.markedUnread ? acc + 1 : acc),
    0,
  );

  const renderConvItem = (c: ConversationSummaryDTO, pinnedIndex: number) => (
    <ConversationListItem
      key={c.id}
      conv={c}
      currentUserName={user.displayName}
      pinnedIndex={pinnedIndex}
      pinnedCount={messenger.pinnedInView.length}
      isSelected={
        activeConversation?.id === c.id || (activeIsPlushkinBot && isPlushkinBotConversation(c))
      }
      pinReorderMode={messenger.pinReorderMode}
      isDragging={messenger.draggingPinnedId === c.id}
      isDragTarget={
        messenger.dragOverPinnedId === c.id &&
        messenger.draggingPinnedId !== null &&
        messenger.draggingPinnedId !== c.id
      }
      isMenuOpen={openConvMenuId === c.id}
      pinBusy={messenger.pinBusyId === c.id}
      prefBusy={messenger.prefBusyId === c.id}
      usersById={messenger.usersById}
      onSelect={handleSelectConv}
      onToggleMenu={handleToggleConvMenu}
      onTogglePin={messenger.handleTogglePinConversation}
      onOpenFolders={handleOpenConvFolders}
      onToggleMute={handleConvToggleMute}
      onToggleUnread={handleConvToggleUnread}
      onToggleArchive={handleConvToggleArchive}
      onMovePin={messenger.handleMovePinnedConversation}
      onDragStart={handleConvDragStart}
      onDragOver={handleConvDragOver}
      onDragLeave={handleConvDragLeave}
      onDrop={handleConvDrop}
      onDragEnd={handleConvDragEnd}
    />
  );

  return (
    <div className="flex h-[100dvh] flex-col bg-[var(--lsm-bg)] text-[var(--lsm-text)]">
      {!callFullscreenOpen && !isDesktopViewport && !mobileDetailOpen && (
        <MobileTopHeader {...shellProps} />
      )}
      <div ref={setMobileCallHeaderSlot} className="shrink-0" />
      <div
        ref={setDesktopCallHeaderSlot}
        className="hidden md:flex empty:hidden shrink-0 items-center justify-center border-b border-white/[0.07] bg-[var(--lsm-surface)] px-4 py-1.5"
      />

      <div
        aria-hidden={callFullscreenOpen || undefined}
        className={callFullscreenOpen ? "hidden" : "flex flex-1 min-h-0 overflow-hidden"}
      >
        {isDesktopViewport && <DesktopNavRail {...shellProps} />}

        {!hideDesktopSidebar && (
          <aside
            className={`${showMobileMain ? "hidden md:flex" : "flex"} w-full md:w-[312px] lg:w-[336px] shrink-0 min-h-0 flex-col border-r border-white/[0.07] bg-[var(--lsm-surface)]`}
          >
            {effectiveNav !== "calendar" && (
              <div className="hidden md:flex h-12 shrink-0 items-center justify-between px-3.5 pt-1">
                <h2 className="text-[15px] font-semibold tracking-tight text-white">
                  {NAV_SECTION_TITLE[effectiveNav]}
                </h2>
                {effectiveNav === "chats" && !isExternalUser && isDesktopViewport && (
                  <ComposeMenuPopover
                    open={composeMenuOpen}
                    onToggle={() => setComposeMenuOpen((v) => !v)}
                    onNewDm={() => {
                      setComposeMenuOpen(false);
                      void messenger.handleOpenNewDm();
                    }}
                    onNewGroup={() => {
                      setComposeMenuOpen(false);
                      void messenger.handleOpenNewGroupOrChannel("group");
                    }}
                    onNewChannel={() => {
                      setComposeMenuOpen(false);
                      void messenger.handleOpenNewGroupOrChannel("channel");
                    }}
                    onDiscover={() => {
                      setComposeMenuOpen(false);
                      void messenger.handleOpenDiscoverChannels();
                    }}
                    onExternalInvite={() => {
                      setComposeMenuOpen(false);
                      messenger.setExternalInviteOpen(true);
                    }}
                    onOpenPlushkin={() => {
                      setComposeMenuOpen(false);
                      void handleOpenPlushkinChat();
                    }}
                  />
                )}
              </div>
            )}

            {(effectiveNav === "chats" || effectiveNav === "meetings") && (
              <div className="px-3 pt-2.5 md:pt-0 pb-2">
                <div className="flex items-center gap-1.5">
                  <div className="flex h-8 flex-1 min-w-0 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 focus-within:border-accent transition">
                    <Search className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                    <input
                      type="text"
                      value={sidebarSearch}
                      onChange={(e) => setSidebarSearch(e.target.value)}
                      placeholder={
                        effectiveNav === "meetings" ? "Поиск встреч..." : "Фильтр чатов..."
                      }
                      className="h-full w-full min-w-0 flex-1 bg-transparent text-xs text-fg placeholder:text-fg-muted outline-none"
                    />
                    {sidebarSearch ? (
                      <button
                        type="button"
                        onClick={() => setSidebarSearch("")}
                        aria-label="Очистить поиск"
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-tint-strong hover:text-fg"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid="open-command-palette-btn"
                        onClick={() => setCommandPaletteOpen(true)}
                        title="Командная палитра (⌘K / Ctrl+K)"
                        aria-label="Открыть командную палитру"
                        className="hidden md:inline-flex shrink-0 h-5 items-center rounded border border-line bg-tint px-1.5 font-mono text-[10px] font-medium text-fg-muted transition hover:bg-tint-strong hover:text-fg cursor-pointer"
                      >
                        ⌘K
                      </button>
                    )}
                  </div>
                  {effectiveNav === "chats" && (
                    <button
                      type="button"
                      data-testid="global-search-btn"
                      onClick={() => {
                        setGlobalSearchInitialQuery("");
                        setGlobalSearchOpen(true);
                      }}
                      title="Поиск по всем сообщениям"
                      aria-label="Поиск по всем сообщениям"
                      className="hidden md:flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-surface-elevated text-fg-muted transition hover:bg-surface-hover hover:text-fg"
                    >
                      <TextSearch className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {effectiveNav === "chats" && (
              <>
                <ChatFoldersBar
                  activeFolderId={messenger.activeFolderId}
                  totalConversations={messenger.messengerConversations.length}
                  chatFolders={messenger.chatFolders}
                  folderCounts={messenger.folderCounts}
                  folderUnreadCounts={messenger.folderUnreadCounts}
                  onSelectFolder={messenger.setActiveFolderId}
                  onEditFolder={(f) => {
                    messenger.setEditingFolder(f);
                    messenger.setFolderModalOpen(true);
                  }}
                  onCreateFolder={() => {
                    messenger.setEditingFolder(null);
                    messenger.setFolderModalOpen(true);
                  }}
                />

                <div className="lsm-scroll flex-1 overflow-y-auto p-1.5 space-y-0.5">
                  {messenger.filteredMessengerConversations.length === 0 ? (
                    <EmptyState
                      compact
                      tone="sky"
                      icon={
                        normSearch ? (
                          <Search className="h-5 w-5" />
                        ) : messenger.activeFolder ? (
                          <Folder className="h-5 w-5" />
                        ) : (
                          <MessageSquare className="h-5 w-5" />
                        )
                      }
                      title={
                        normSearch
                          ? "Ничего не найдено"
                          : messenger.activeFolder
                            ? `Папка «${messenger.activeFolder.name}» пуста`
                            : "Нет чатов и каналов"
                      }
                      description={
                        normSearch
                          ? "Попробуйте другой запрос или откройте глобальный поиск сообщений."
                          : messenger.activeFolder
                            ? "Добавьте нужные диалоги или каналы в эту папку."
                            : isExternalUser
                              ? "У вас пока нет доступных чатов."
                              : "Начните диалог с коллегой, создайте группу или откройте «Каталог»."
                      }
                      primaryAction={
                        normSearch
                          ? { label: "Сбросить поиск", onClick: () => setSidebarSearch("") }
                          : messenger.activeFolder
                            ? {
                                label: "Добавить чаты в папку",
                                icon: <Pencil className="h-3.5 w-3.5" />,
                                onClick: () => {
                                  messenger.setEditingFolder(messenger.activeFolder);
                                  messenger.setFolderModalOpen(true);
                                },
                              }
                            : !isExternalUser
                              ? {
                                  label: "Новый диалог",
                                  icon: <Plus className="h-3.5 w-3.5" />,
                                  onClick: () => void messenger.handleOpenNewDm(),
                                }
                              : undefined
                      }
                    />
                  ) : (
                    <>
                      {messenger.pinnedInView.length > 0 && (
                        <div className="space-y-0.5">
                          <div className="flex items-center justify-between px-2.5 pt-1 pb-0.5">
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              <Pin className="h-2.5 w-2.5 text-sky-400" />
                              Закреплённые ({messenger.pinnedInView.length})
                            </span>
                            {messenger.pinnedInView.length >= 2 && (
                              <button
                                type="button"
                                data-testid="toggle-pin-reorder-btn"
                                onClick={() => messenger.setPinReorderMode((v) => !v)}
                                className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${messenger.pinReorderMode ? "bg-accent text-white" : "text-sky-400 hover:bg-sky-500/15"}`}
                              >
                                {messenger.pinReorderMode ? "Готово" : "Порядок"}
                              </button>
                            )}
                          </div>
                          <ul className="space-y-0.5">
                            {messenger.pinnedInView.map((c, idx) => renderConvItem(c, idx))}
                          </ul>
                          {(messenger.unpinnedInView.length > 0 ||
                            messenger.archivedInView.length > 0) && (
                            <div className="my-1.5 border-t border-white/[0.06]" />
                          )}
                        </div>
                      )}
                      {messenger.unpinnedInView.length > 0 && (
                        <ul className="space-y-0.5">
                          {messenger.unpinnedInView.map((c) => renderConvItem(c, -1))}
                        </ul>
                      )}
                      {messenger.archivedInView.length > 0 && (
                        <div className="mt-2 pt-1.5 border-t border-white/[0.06]">
                          <button
                            type="button"
                            data-testid="archive-section-toggle"
                            onClick={() => messenger.setArchiveExpanded((p) => !p)}
                            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-white/[0.05] hover:text-slate-200"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              {isArchiveOpen ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                              <Archive className="h-3.5 w-3.5 text-slate-400" />
                              <span>Архив ({messenger.archivedInView.length})</span>
                            </span>
                            {archiveUnreadCount > 0 && (
                              <span className="rounded-full bg-slate-600/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-100 tabular-nums">
                                {archiveUnreadCount > 99 ? "99+" : archiveUnreadCount}
                              </span>
                            )}
                          </button>
                          {isArchiveOpen && (
                            <ul className="mt-0.5 space-y-0.5">
                              {messenger.archivedInView.map((c) => renderConvItem(c, -1))}
                            </ul>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </>
            )}

            {effectiveNav === "contacts" && !isExternalUser && (
              <div className="flex flex-1 min-h-0 flex-col">
                <div className="border-b border-white/[0.06] px-3.5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Отделы и теги
                </div>
                <div className="lsm-scroll flex-1 overflow-y-auto p-2 space-y-1">
                  <button
                    type="button"
                    data-testid="contacts-tag-filter-all"
                    onClick={() => messenger.setContactsTagFilter(null)}
                    className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition ${messenger.contactsTagFilter === null ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "text-slate-300 hover:bg-white/[0.05] hover:text-slate-100"}`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Users className="h-3.5 w-3.5 text-slate-400" />
                      Все сотрудники
                    </span>
                    <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                      {messenger.directoryUsers.length}
                    </span>
                  </button>
                  {messenger.availableTags
                    .filter((tag) => !normSearch || tag.toLowerCase().includes(normSearch))
                    .map((tag) => {
                      const sel = messenger.contactsTagFilter === tag;
                      return (
                        <button
                          key={tag}
                          type="button"
                          data-testid={`contacts-tag-filter-${tag}`}
                          onClick={() => messenger.setContactsTagFilter(sel ? null : tag)}
                          className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition ${sel ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "text-slate-300 hover:bg-white/[0.05] hover:text-slate-100"}`}
                        >
                          <span className="inline-flex items-center gap-2 truncate">
                            <Tag className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span className="truncate">#{tag}</span>
                          </span>
                          <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                            {messenger.directoryUsers.filter((u) => u.tags?.includes(tag)).length}
                          </span>
                        </button>
                      );
                    })}
                  {messenger.availableTags.length === 0 && (
                    <div className="px-3 py-6 text-center text-xs text-slate-400">
                      Теги ещё не назначены сотрудникам.
                    </div>
                  )}
                </div>
                {user.role === "admin" && (
                  <div className="border-t border-white/[0.06] bg-surface-subtle px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-400">
                    <span className="font-medium text-violet-300">Режим администратора:</span>{" "}
                    нажмите иконку тега на карточке сотрудника справа, чтобы назначить отделы и
                    теги.
                  </div>
                )}
              </div>
            )}

            {effectiveNav === "calendar" && !isExternalUser && (
              <Suspense fallback={<LazySpin full={false} />}>
                <CalendarSidebar
                  anchorDate={calendarDom.calendarAnchorDate}
                  onSelectDate={calendarDom.setCalendarAnchorDate}
                  scope={calendarDom.calendarScope}
                  onScopeChange={calendarDom.setCalendarScope}
                  includeInstant={calendarDom.calendarIncludeInstant}
                  onIncludeInstantChange={calendarDom.setCalendarIncludeInstant}
                  events={calendarDom.calendarEvents}
                  externalEvents={calendarDom.externalCalendarEvents}
                  selectedOccurrenceId={calendarDom.selectedCalendarEvent?.occurrenceId ?? null}
                  selectedExternalEventId={calendarDom.selectedExternalEvent?.id ?? null}
                  onSelectEvent={(ev) => {
                    calendarDom.setSelectedExternalEvent(null);
                    calendarDom.setSelectedCalendarEvent(ev);
                    calendarDom.setCalendarAnchorDate(new Date(ev.startAt));
                  }}
                  onSelectExternalEvent={(ext) => {
                    calendarDom.setSelectedCalendarEvent(null);
                    calendarDom.setSelectedExternalEvent(ext);
                    calendarDom.setCalendarAnchorDate(new Date(ext.startAt));
                  }}
                  onCreateMeeting={calendarDom.handleOpenCreateMeetingModal}
                  onJoinMeeting={meetingsDom.handleOpenPreJoin}
                />
              </Suspense>
            )}

            {effectiveNav === "admin" && user.role === "admin" && (
              <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs text-slate-300">
                <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-violet-200">
                    <Shield className="h-4 w-4 text-violet-400" />
                    Режим администратора
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-300">
                    Управляйте ролями, мгновенной блокировкой пользователей, квотами хранилища S3,
                    журналом аудита и доставкой post-meeting webhooks (call.ended, recording.ready).
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-surface-subtle p-3.5 space-y-1.5">
                  <div className="font-semibold text-slate-200">Безопасность</div>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-400">
                    <li>Блокировка пользователя сразу обрывает его HTTP/Socket.IO сессии.</li>
                    <li>В системе всегда остаётся минимум один активный администратор.</li>
                    <li>Все административные действия фиксируются в журнале аудита.</li>
                  </ul>
                </div>
              </div>
            )}

            {effectiveNav === "meetings" && !isExternalUser && (
              <>
                <div className="space-y-1.5 border-b border-white/[0.07] px-3 pb-3">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      data-testid="instant-meeting-btn"
                      disabled={meetingsDom.startingInstantMeeting}
                      onClick={() => void meetingsDom.handleStartInstantMeeting()}
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-[var(--lsm-accent)] px-2.5 text-xs font-medium text-white hover:bg-[var(--lsm-accent-hover)] disabled:opacity-50 transition cursor-pointer"
                    >
                      <Video className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        {meetingsDom.startingInstantMeeting ? "Запуск..." : "Начать"}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="open-schedule-meeting-modal-btn"
                      onClick={() => calendarDom.handleOpenCreateMeetingModal()}
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-white/[0.09] bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-slate-200 hover:bg-[var(--lsm-surface-hover)] transition cursor-pointer"
                    >
                      <CalendarClock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">Запланировать</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    data-testid="meetings-ai-create-btn"
                    onClick={calendarDom.handleOpenAiMeetingModal}
                    className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-[var(--lsm-text)] hover:bg-[var(--lsm-surface-hover)] transition cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--lsm-accent)]" />
                    <span className="truncate">Создать встречу с ИИ</span>
                  </button>
                </div>
                <div className="lsm-scroll flex-1 overflow-y-auto p-2 space-y-2">
                  {filteredMeetings.length === 0 && (
                    <EmptyState
                      compact
                      tone="sky"
                      icon={
                        normSearch ? <Search className="h-5 w-5" /> : <Video className="h-5 w-5" />
                      }
                      title={normSearch ? "Встречи не найдены" : "Нет встреч ВКС"}
                      description={
                        normSearch
                          ? "Попробуйте изменить строку поиска."
                          : "Создайте первую встречу, чтобы проверить видео, запись, гостевую ссылку и Плюшкина."
                      }
                      primaryAction={
                        normSearch
                          ? { label: "Сбросить поиск", onClick: () => setSidebarSearch("") }
                          : {
                              label: "Запланировать встречу",
                              icon: <CalendarClock className="h-3.5 w-3.5" />,
                              onClick: () => calendarDom.handleOpenCreateMeetingModal(),
                            }
                      }
                    />
                  )}
                  {filteredMeetings.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        meetingsDom.setSelectedMeeting(m);
                        setMobileDetailOpen(true);
                      }}
                      className={`w-full text-left cursor-pointer rounded-lg border px-3 py-2.5 transition ${selectedMeetingObj?.id === m.id ? "border-white/[0.09] bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "border-transparent hover:bg-white/[0.04]"}`}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-medium text-[13px] text-[var(--lsm-text)]">
                          {m.title}
                        </span>
                        {!m.allowExternalGuests && (
                          <span
                            title="Только для сотрудников"
                            className="shrink-0 inline-flex items-center gap-0.5 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-slate-400"
                          >
                            <Lock className="h-2.5 w-2.5" />
                            Внутр.
                          </span>
                        )}
                        {m.lobbyEnabled && m.allowExternalGuests && (
                          <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                            Лобби
                          </span>
                        )}
                        {m.recurrence && m.recurrence.frequency !== "none" && (
                          <span
                            title={formatRecurrenceSummary(m.recurrence, m.scheduledAt)}
                            className="shrink-0 inline-flex items-center rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-slate-400"
                          >
                            <Repeat className="h-2.5 w-2.5" />
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
                        {m.scheduledAt
                          ? `${new Date(m.scheduledAt).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · ${m.durationMinutes} мин${m.participants.length > 0 ? ` · ${m.participants.length} уч.` : ""}`
                          : `${m.inviteSlug} · ${new Date(m.createdAt).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`}
                      </div>
                    </button>
                  ))}
                </div>
              </>
            )}
          </aside>
        )}

        <main
          className={`${showMobileMain ? "flex" : "hidden md:flex"} flex-1 min-w-0 min-h-0 flex-col bg-canvas`}
        >
          {effectiveNav === "calendar" && !isExternalUser ? (
            <Suspense fallback={<LazySpin />}>
              <CalendarPanel
                token={token}
                users={messenger.directoryUsers}
                availableTags={messenger.availableTags}
                currentUserId={user.id}
                anchorDate={calendarDom.calendarAnchorDate}
                onAnchorDateChange={calendarDom.setCalendarAnchorDate}
                viewMode={calendarDom.calendarViewMode}
                onViewModeChange={calendarDom.handleCalendarViewModeChange}
                events={calendarDom.calendarEvents}
                externalEvents={calendarDom.externalCalendarEvents}
                exchangeAccount={mailDom.exchangeAccount}
                exchangeSyncing={mailDom.exchangeSyncing}
                loading={calendarDom.calendarLoading}
                selectedEvent={calendarDom.selectedCalendarEvent}
                selectedExternalEvent={calendarDom.selectedExternalEvent}
                onSelectEvent={(ev) => {
                  calendarDom.setSelectedExternalEvent(null);
                  calendarDom.setSelectedCalendarEvent(ev);
                }}
                onSelectExternalEvent={(ext) => {
                  calendarDom.setSelectedCalendarEvent(null);
                  calendarDom.setSelectedExternalEvent(ext);
                }}
                copiedMeetingId={meetingsDom.copiedId}
                rsvpBusyMeetingId={calendarDom.rsvpBusyMeetingId}
                deletingMeetingId={calendarDom.deletingMeetingId}
                reschedulingMeetingId={calendarDom.reschedulingMeetingId}
                syncingMeetingId={calendarDom.syncingMeetingId}
                onCreateMeetingAt={calendarDom.handleOpenCreateMeetingModal}
                onOpenAiMeetingModal={calendarDom.handleOpenAiMeetingModal}
                onCreateMeetingFromAssistant={(d) => openDraftModal(d, d.startDate)}
                onEditMeeting={calendarDom.handleOpenEditMeetingModal}
                onDeleteMeeting={calendarDom.handleDeleteMeeting}
                onRescheduleOccurrence={calendarDom.handleRescheduleOccurrence}
                onRescheduleSeries={calendarDom.handleRescheduleSeries}
                onCancelOccurrence={calendarDom.handleCancelOccurrence}
                onUpdateRsvp={calendarDom.handleUpdateMeetingRsvp}
                onJoinMeeting={meetingsDom.handleOpenPreJoin}
                onCopyLink={(m) => void meetingsDom.copyLink(m)}
                onDownloadIcs={calendarDom.handleDownloadMeetingIcs}
                onSyncMeetingToExchange={(m) => void calendarDom.handleSyncMeetingToExchange(m)}
                onOpenExchangeSettings={openExchangeSettings}
                onSyncExchangeCalendar={() => void mailDom.handleSyncExchangeCalendarNow()}
                onOpenMeetingWorkspace={meetingsDom.handleOpenMeetingFromCalendar}
              />
            </Suspense>
          ) : effectiveNav === "mail" && !isExternalUser ? (
            <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
              <Suspense fallback={<LazySpin />}>
                <MailPanel
                  account={mailDom.exchangeAccount}
                  folder={mailDom.mailFolder}
                  folders={mailDom.mailFolders}
                  messages={mailDom.mailMessages}
                  threadCounts={mailDom.mailThreadCounts}
                  totalCount={mailDom.mailTotalCount}
                  remoteTotalCount={mailDom.mailRemoteTotalCount}
                  hasMore={mailDom.mailHasMore}
                  hasMoreOnServer={mailDom.mailHasMoreOnServer}
                  loading={mailDom.mailLoading}
                  loadingMore={mailDom.mailLoadingMore}
                  loadError={mailDom.mailLoadError}
                  onRetryLoad={() =>
                    void mailDom.refreshMail(
                      token,
                      mailDom.mailFolder,
                      mailDom.mailSearch.trim() || undefined,
                    )
                  }
                  searchingServer={mailDom.mailSearchingServer}
                  syncing={mailDom.mailSyncing}
                  unreadInboxCount={mailDom.unreadInboxCount}
                  flaggedCount={mailDom.flaggedCount}
                  searchQuery={mailDom.mailSearch}
                  searchAllFolders={mailDom.mailSearchAllFolders}
                  onSearchChange={mailDom.setMailSearch}
                  onToggleSearchAllFolders={() => mailDom.setMailSearchAllFolders((v) => !v)}
                  onSearchServer={mailDom.handleSearchServerMail}
                  filter={mailDom.mailFilter}
                  onFilterChange={mailDom.setMailFilter}
                  sort={mailDom.mailSort}
                  onSortChange={mailDom.setMailSort}
                  selectedMessage={mailDom.selectedMailMessage}
                  threadMessages={mailDom.selectedMailThread}
                  threadLoading={mailDom.mailThreadLoading}
                  contacts={messenger.directoryUsers}
                  mailSettings={mailDom.mailSettings}
                  mailSettingsOpen={mailDom.mailSettingsOpen}
                  mailSettingsSaving={mailDom.mailSettingsSaving}
                  onOpenMailSettings={() => mailDom.setMailSettingsOpen(true)}
                  onCloseMailSettings={() => mailDom.setMailSettingsOpen(false)}
                  onSaveMailSettings={mailDom.handleSaveMailSettings}
                  onFolderChange={(f) => {
                    mailDom.setMailFolder(f);
                    if (f === "flagged" && mailDom.mailFilter === "flagged") {
                      mailDom.setMailFilter("all");
                    }
                    mailDom.setSelectedMailMessage(null);
                    mailDom.setSelectedMailThread([]);
                  }}
                  onCreateFolder={mailDom.handleCreateMailFolder}
                  onRenameFolder={mailDom.handleRenameMailFolder}
                  onDeleteFolder={mailDom.handleDeleteMailFolder}
                  onToggleGroupByConversation={mailDom.handleToggleGroupByConversation}
                  onSelectMessage={(m) => void mailDom.handleSelectMailMessage(m)}
                  onLoadMore={mailDom.handleLoadMoreMail}
                  onSyncMail={() => void mailDom.handleSyncExchangeMailNow()}
                  composeOpen={mailDom.mailComposeOpen}
                  composeInitial={mailDom.mailComposeInitial}
                  sending={mailDom.mailSending}
                  onOpenCompose={() => {
                    if (!isExternalUser && messenger.directoryUsers.length === 0)
                      void messenger.loadDirectoryUsers(token);
                    mailDom.setMailComposeInitial(null);
                    mailDom.setMailComposeOpen(true);
                  }}
                  onCloseCompose={() => {
                    mailDom.setMailComposeOpen(false);
                    mailDom.setMailComposeInitial(null);
                  }}
                  onSendMail={mailDom.handleSendExchangeMail}
                  onQuickReply={mailDom.handleQuickReply}
                  onReply={mailDom.handleReplyToMail}
                  onOpenDraftInCompose={mailDom.handleOpenDraftInCompose}
                  onComposeToEmail={mailDom.handleComposeToEmail}
                  onToggleRead={(m) => void mailDom.handleToggleMailRead(m)}
                  onMarkThreadRead={(m, isRead) => void mailDom.handleMarkThreadRead(m, isRead)}
                  onToggleFlag={(m) => void mailDom.handleToggleMailFlag(m)}
                  onToggleThreadFlag={(msgs, nextFlagged) =>
                    void mailDom.handleToggleThreadFlag(msgs, nextFlagged)
                  }
                  onBulkAction={mailDom.handleBulkMailAction}
                  onMoveMessages={mailDom.handleMoveMessages}
                  onDeleteMessages={mailDom.handleDeleteMessages}
                  onMarkFolderAllRead={mailDom.handleMarkFolderAllRead}
                  onEmptyFolder={mailDom.handleEmptyFolder}
                  onScheduleMeetingFromMail={mailDom.handleScheduleMeetingFromMail}
                  onOpenExchangeSettings={openExchangeSettings}
                  getAttachmentUrl={mailDom.getMailAttachmentUrl}
                  onSearchGal={mailDom.handleSearchExchangeGal}
                  onLoadOof={mailDom.handleLoadExchangeOof}
                  onSaveOof={mailDom.handleSaveExchangeOof}
                  onLoadInviteInfo={mailDom.handleLoadMailInviteInfo}
                  onRsvpInvite={mailDom.handleRsvpMailInvite}
                  onLoadHeaders={mailDom.handleLoadMailHeaders}
                  onDownloadEml={mailDom.handleDownloadMailEml}
                  onSetCategories={mailDom.handleSetMailCategories}
                  scheduledMail={mailDom.scheduledMail}
                  onCancelScheduledMail={mailDom.handleCancelScheduledMail}
                  onTrustImageSender={mailDom.handleTrustImageSender}
                  onDownloadAttachment={mailDom.handleDownloadMailAttachment}
                  onFetchAttachmentBlobUrl={mailDom.handleFetchMailAttachmentBlobUrl}
                  undoToast={mailDom.mailUndoToast}
                  onDismissUndoToast={mailDom.dismissMailUndoToast}
                />
              </Suspense>
            </div>
          ) : effectiveNav === "admin" && user.role === "admin" ? (
            <div className="flex-1 min-h-0">
              <Suspense fallback={<LazySpin tone="text-violet-400" />}>
                <AdminPanel
                  token={token}
                  currentUser={user}
                  initialTab={adminInitialTab}
                  onResetUserPassword={async (uid, pw) => {
                    await api.resetUserPassword(token, uid, pw);
                  }}
                  onUsersChanged={() => void messenger.loadDirectoryUsers(token)}
                />
              </Suspense>
            </div>
          ) : effectiveNav === "contacts" && !isExternalUser ? (
            <div className="flex-1 min-h-0">
              <Suspense fallback={<LazySpin />}>
                <ContactsPanel
                  users={messenger.directoryUsers}
                  availableTags={messenger.availableTags}
                  currentUser={user}
                  searchQuery={messenger.contactsSearch}
                  onSearchChange={messenger.setContactsSearch}
                  selectedTag={messenger.contactsTagFilter}
                  onSelectTag={messenger.setContactsTagFilter}
                  loading={messenger.contactsLoading}
                  busyUserId={messenger.contactBusyUserId}
                  onStartDm={messenger.handleStartDmFromContact}
                  onStartCall={messenger.handleStartCallFromContact}
                  onSendEmail={canSendMail ? mailDom.handleComposeToEmail : undefined}
                  onOpenUserProfile={(u) => messenger.handleOpenUserProfileById(u.id)}
                  onEditOwnProfile={() => setProfileSettingsOpen(true)}
                  onUpdateUserTags={
                    user.role === "admin" ? messenger.handleUpdateContactTags : undefined
                  }
                  onResetUserPassword={
                    user.role === "admin"
                      ? async (uid, pw) => {
                          await api.resetUserPassword(token, uid, pw);
                        }
                      : undefined
                  }
                />
              </Suspense>
            </div>
          ) : effectiveNav === "meetings" ? (
            selectedMeetingObj ? (
              <MeetingDetailsPane
                token={token}
                user={user}
                meeting={selectedMeetingObj}
                copiedId={meetingsDom.copiedId}
                dashboardTab={meetingsDom.dashboardTab}
                setDashboardTab={meetingsDom.setDashboardTab}
                recordings={meetingsDom.recordings}
                recordingsError={meetingsDom.recordingsError}
                transcripts={meetingsDom.transcripts}
                transcriptsError={meetingsDom.transcriptsError}
                callFullscreenOpen={callFullscreenOpen}
                usersById={messenger.usersById}
                onMobileBack={() => setMobileDetailOpen(false)}
                onOpenPreJoin={meetingsDom.handleOpenPreJoin}
                onCopyLink={(m) => void meetingsDom.copyLink(m)}
                onOpenEdit={calendarDom.handleOpenEditMeetingModal}
                onEndMeeting={(id) => void meetingsDom.handleEndMeeting(id)}
                onOpenUserProfile={messenger.handleOpenUserProfileById}
              />
            ) : (
              <div className="flex h-full items-center justify-center p-6">
                <EmptyState
                  tone="sky"
                  icon={<Video className="h-6 w-6" />}
                  title="Выберите встречу"
                  description="Выберите встречу слева, чтобы открыть её персистентный чат, записи и транскрибацию."
                  primaryAction={{
                    label: "Быстрая встреча",
                    icon: <Video className="h-3.5 w-3.5" />,
                    onClick: () => void meetingsDom.handleStartInstantMeeting(),
                  }}
                  secondaryAction={{
                    label: "Запланировать",
                    icon: <CalendarClock className="h-3.5 w-3.5" />,
                    onClick: () => calendarDom.handleOpenCreateMeetingModal(),
                  }}
                />
              </div>
            )
          ) : activeConversation ? (
            <div className={callFullscreenOpen ? "hidden" : "flex-1 min-h-0"}>
              <ChatPanel
                key={activeConversation.id}
                conversationId={activeConversation.id}
                token={token}
                title={activeConversation.title}
                subtitle={convSubtitle}
                conversationType={activeConversation.type}
                isBroadcast={activeConversation.isBroadcast}
                commentsEnabled={Boolean(activeConversation.commentsEnabled)}
                isEmployee={!isExternalUser}
                currentUserId={user.id}
                currentUserName={user.displayName}
                currentUserRole={user.role}
                canPost={canPost}
                canComment={canComment}
                canModerate={canModerateConv}
                readOnlyReason={readOnlyReason}
                commentReadOnlyReason={commentReadOnlyReason}
                members={messenger.selectedMembers}
                conversations={messenger.messengerConversations}
                peerLastReadAt={activeConversation.peerLastReadAt ?? null}
                peerUser={activePeerUser}
                usersById={messenger.usersById}
                onOpenUserProfile={messenger.handleOpenUserProfileById}
                conversationAvatarUrl={activeConversation.avatarUrl}
                onOpenConversationInfo={() => messenger.setConversationInfoOpen(true)}
                initialJumpMessageId={
                  messenger.pendingJumpTarget?.conversationId === activeConversation.id
                    ? messenger.pendingJumpTarget.messageId
                    : null
                }
                onJumpHandled={() => messenger.setPendingJumpTarget(null)}
                headerActions={conversationHeaderActions}
                headerEndActions={conversationHeaderEndActions}
                externalPanelCommand={chatPanelCmd}
                onMobileBack={() => setMobileDetailOpen(false)}
              />
            </div>
          ) : (
            <div className="flex h-full items-center justify-center p-6">
              <EmptyState
                tone="sky"
                icon={<MessageSquare className="h-6 w-6" />}
                title="Выберите чат или канал"
                description="Выберите переписку слева или начните новый диалог, чтобы приступить к общению."
                primaryAction={
                  !isExternalUser
                    ? {
                        label: "Новый диалог",
                        icon: <Plus className="h-3.5 w-3.5" />,
                        onClick: () => void messenger.handleOpenNewDm(),
                      }
                    : undefined
                }
              />
            </div>
          )}
        </main>
      </div>

      {!callFullscreenOpen && showMobileBottomNav && (
        <MobileBottomNav
          effectiveNav={effectiveNav}
          isExternalUser={isExternalUser}
          totalUnreadMessages={messenger.totalUnreadMessages}
          unreadInboxCount={mailDom.unreadInboxCount}
          onSelectNav={handleSelectNavSection}
        />
      )}

      {(notificationModalOpen || profileSettingsOpen || mediaSettingsOpen) && (
        <Suspense fallback={null}>
          <SettingsHubModals
            token={token}
            user={user}
            isExternalUser={isExternalUser}
            profileOpen={profileSettingsOpen}
            mediaOpen={mediaSettingsOpen}
            notificationOpen={notificationModalOpen}
            soundEnabled={soundEnabled}
            deferredInstallPrompt={deferredInstallPrompt}
            onCloseProfile={() => setProfileSettingsOpen(false)}
            onCloseMedia={() => setMediaSettingsOpen(false)}
            onCloseNotifications={() => setNotificationModalOpen(false)}
            onUpdatedProfile={messenger.handleProfileUpdated}
            onToggleSound={messenger.handleToggleSoundNotifications}
            onClearInstallPrompt={onClearInstallPrompt}
            onSwitchSettingsTab={handleSwitchSettingsTab}
          />
        </Suspense>
      )}
      {messenger.viewingProfileUser !== null && (
        <Suspense fallback={null}>
          <UserProfileModal
            user={messenger.viewingProfileUser}
            currentUserId={user.id}
            onClose={() => messenger.setViewingProfileUser(null)}
            onStartDm={
              !isExternalUser ? (uid) => void messenger.handleStartDmFromContact(uid) : undefined
            }
            onStartCall={
              !isExternalUser ? (uid) => void messenger.handleStartCallFromContact(uid) : undefined
            }
            onSendEmail={canSendMail ? mailDom.handleComposeToEmail : undefined}
            onEditOwnProfile={() => setProfileSettingsOpen(true)}
          />
        </Suspense>
      )}

      {messenger.folderModalOpen && (
        <Suspense fallback={null}>
          <ChatFolderModal
            open
            onClose={() => {
              messenger.setFolderModalOpen(false);
              messenger.setEditingFolder(null);
            }}
            initialFolder={messenger.editingFolder}
            conversations={messenger.messengerConversations}
            isExternalUser={isExternalUser}
            busy={messenger.folderBusy}
            onSave={messenger.handleSaveFolder}
            onDelete={messenger.handleDeleteFolder}
          />
        </Suspense>
      )}
      {messenger.assignFoldersConv !== null && (
        <Suspense fallback={null}>
          <AssignConversationFoldersModal
            open
            onClose={() => messenger.setAssignFoldersConv(null)}
            conversation={messenger.assignFoldersConv}
            folders={messenger.chatFolders}
            busy={messenger.folderBusy}
            onSave={messenger.handleSaveConversationFolders}
            onCreateNewFolder={() => {
              messenger.setAssignFoldersConv(null);
              messenger.setEditingFolder(null);
              messenger.setFolderModalOpen(true);
            }}
          />
        </Suspense>
      )}

      {!isExternalUser && (
        <>
          {messenger.newDmOpen && (
            <Suspense fallback={null}>
              <NewDmModal
                open
                onClose={() => messenger.setNewDmOpen(false)}
                users={messenger.directoryUsers}
                currentUserId={user.id}
                busy={messenger.modalBusy}
                onStartDm={messenger.handleStartDm}
              />
            </Suspense>
          )}
          {messenger.externalInviteOpen && (
            <Suspense fallback={null}>
              <ExternalInviteModal
                open
                onClose={() => messenger.setExternalInviteOpen(false)}
                onCreateInvite={async (lbl) => (await api.createExternalInvite(token, lbl)).invite}
              />
            </Suspense>
          )}
          {messenger.newGroupOrChannelMode !== null && (
            <Suspense fallback={null}>
              <NewGroupOrChannelModal
                open
                mode={messenger.newGroupOrChannelMode}
                onClose={() => messenger.setNewGroupOrChannelMode(null)}
                users={messenger.directoryUsers}
                currentUserId={user.id}
                busy={messenger.modalBusy}
                onSubmit={messenger.handleCreateGroupOrChannel}
              />
            </Suspense>
          )}
          {messenger.discoverOpen && (
            <Suspense fallback={null}>
              <DiscoverChannelsModal
                open
                onClose={() => messenger.setDiscoverOpen(false)}
                channels={messenger.discoverChannels}
                busyId={messenger.joiningChannelId}
                onJoin={messenger.handleJoinPublicChannel}
                onOpenChannel={(id) => {
                  openChatConv(id);
                  messenger.setDiscoverOpen(false);
                }}
              />
            </Suspense>
          )}
          {calendarDom.meetingModalOpen && (
            <Suspense fallback={null}>
              <MeetingModal
                open={calendarDom.meetingModalOpen}
                onClose={closeMeetingModal}
                token={token}
                users={messenger.directoryUsers}
                availableTags={messenger.availableTags}
                currentUserId={user.id}
                initialMeeting={calendarDom.meetingModalInitial}
                initialDate={calendarDom.meetingModalDate}
                initialDraft={calendarDom.meetingModalDraft}
                defaultScheduled
                exchangeConnected={mailDom.exchangeAccount?.status === "connected"}
                defaultSyncToExchange={mailDom.exchangeAccount?.pushMeetingsEnabled ?? true}
                onOpenExchangeSettings={() => {
                  closeMeetingModal();
                  handleSwitchSettingsTab("exchange");
                }}
                busy={calendarDom.meetingModalBusy}
                onOpenAiModal={() => {
                  closeMeetingModal();
                  calendarDom.handleOpenAiMeetingModal();
                }}
                onSubmit={calendarDom.handleSubmitMeetingModal}
              />
            </Suspense>
          )}
          {calendarDom.aiMeetingModalOpen && (
            <Suspense fallback={null}>
              <AiMeetingModal
                open={calendarDom.aiMeetingModalOpen}
                onClose={() => calendarDom.setAiMeetingModalOpen(false)}
                token={token}
                users={messenger.directoryUsers}
                currentUserId={user.id}
                exchangeConnected={mailDom.exchangeAccount?.status === "connected"}
                defaultSyncToExchange={mailDom.exchangeAccount?.pushMeetingsEnabled ?? true}
                busy={calendarDom.meetingModalBusy}
                onCreateMeeting={async (payload) => {
                  await calendarDom.handleSubmitMeetingModal(payload);
                  pushToast({
                    tone: "success",
                    title: "Встреча создана",
                    message: `«${payload.title}» добавлена в календарь`,
                    durationMs: 4500,
                  });
                }}
                onOpenFullForm={(d) => openDraftModal(d, d.startDate)}
              />
            </Suspense>
          )}
          {mailDom.exchangeModalOpen && (
            <Suspense fallback={null}>
              <ExchangeSettingsModal
                open={mailDom.exchangeModalOpen}
                onClose={() => mailDom.setExchangeModalOpen(false)}
                token={token}
                userEmail={user.email}
                account={mailDom.exchangeAccount}
                initialTab={mailDom.exchangeModalTab}
                onSwitchSettingsTab={handleSwitchSettingsTab}
                onAccountChanged={(acc) => {
                  mailDom.setExchangeAccount(acc);
                  if (!acc) {
                    calendarDom.setExternalCalendarEvents([]);
                    mailDom.setMailMessages([]);
                    mailDom.setSelectedMailMessage(null);
                    mailDom.setUnreadInboxCount(0);
                  }
                }}
                onSyncCompleted={() => {
                  void meetingsDom.refreshMeetings(token);
                  if (effectiveNav === "calendar") calendarRefreshCbRef.current?.();
                  if (effectiveNav === "mail")
                    void mailDom.refreshMail(
                      token,
                      mailDom.mailFolder,
                      mailDom.mailSearch.trim() || undefined,
                    );
                }}
              />
            </Suspense>
          )}
        </>
      )}

      {messenger.conversationInfoOpen &&
        activeConversation &&
        (activeConversation.type === "group" || activeConversation.type === "channel") && (
          <Suspense fallback={null}>
            <ConversationInfoModal
              open={messenger.conversationInfoOpen}
              token={token}
              conversation={activeConversation}
              canManage={canManageMembers}
              onClose={() => messenger.setConversationInfoOpen(false)}
              onUpdated={(u) =>
                messenger.setConversations((p) => p.map((c) => (c.id === u.id ? u : c)))
              }
              onOpenMembers={() => messenger.setMembersModalOpen(true)}
              onLeaveConversation={messenger.handleLeaveConversation}
            />
          </Suspense>
        )}
      {activeConversation && messenger.membersModalOpen && (
        <Suspense fallback={null}>
          <MembersModal
            open
            onClose={() => messenger.setMembersModalOpen(false)}
            title={activeConversation.title}
            conversationId={activeConversation.id}
            conversationType={activeConversation.type}
            description={activeConversation.description}
            isBroadcast={activeConversation.isBroadcast}
            isPublic={activeConversation.isPublic}
            commentsEnabled={Boolean(activeConversation.commentsEnabled)}
            currentUserId={user.id}
            members={messenger.selectedMembers}
            canManage={canManageMembers}
            canModerate={canModerateConv}
            availableUsers={messenger.directoryUsers}
            onAddMembers={messenger.handleAddMembers}
            onChangeRole={messenger.handleChangeMemberRole}
            onMuteMember={messenger.handleMuteConversationMember}
            onRemoveMember={messenger.handleRemoveMember}
            onUpdateConversation={messenger.handleUpdateConversation}
            onLeaveConversation={messenger.handleLeaveConversation}
          />
        </Suspense>
      )}
      {globalSearchOpen && (
        <Suspense fallback={null}>
          <GlobalSearchModal
            open
            onClose={() => {
              setGlobalSearchOpen(false);
              setGlobalSearchInitialQuery("");
            }}
            token={token}
            currentConversationId={activeConversation?.id ?? null}
            initialQuery={globalSearchInitialQuery}
            onSelectResult={(convId, msgId) => {
              openChatConv(convId);
              messenger.setPendingJumpTarget({ conversationId: convId, messageId: msgId });
            }}
          />
        </Suspense>
      )}
      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open
            onClose={() => setCommandPaletteOpen(false)}
            onToggle={() => {
              if (!callFullscreenOpen) setCommandPaletteOpen((p) => !p);
            }}
            chats={messenger.messengerConversations}
            contacts={messenger.directoryUsers}
            meetings={meetingsDom.meetings}
            currentTheme={theme}
            isAdmin={user.role === "admin"}
            isExternalUser={isExternalUser}
            activeTab={effectiveNav}
            onSelectChat={openChatConv}
            onSelectContact={(u) => void messenger.handleStartDmFromContact(u.id)}
            onSelectMeeting={(m) => {
              setActiveNav("meetings");
              meetingsDom.setSelectedMeeting(m);
              setMobileDetailOpen(true);
            }}
            onSearchMessages={(q) => {
              setGlobalSearchInitialQuery(q);
              setGlobalSearchOpen(true);
            }}
            newDm={isExternalUser ? undefined : () => void messenger.handleOpenNewDm()}
            newGroup={
              isExternalUser ? undefined : () => void messenger.handleOpenNewGroupOrChannel("group")
            }
            instantMeeting={
              isExternalUser ? undefined : () => void meetingsDom.handleStartInstantMeeting()
            }
            scheduleMeeting={
              isExternalUser ? undefined : () => calendarDom.handleOpenCreateMeetingModal()
            }
            aiScheduleMeeting={
              isExternalUser ? undefined : () => calendarDom.handleOpenAiMeetingModal()
            }
            toggleTheme={toggleTheme}
            switchTab={(tab) => handleSelectNavSection(tab)}
          />
        </Suspense>
      )}

      {renderGlobalOverlays()}
      {activeCall && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex h-[100dvh] w-full items-center justify-center bg-surface text-slate-300">
              <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
            </div>
          }
        >
          <MeetingRoom
            key={activeCall.session.meeting.id}
            session={activeCall.session}
            userToken={token}
            userRole={user.role}
            initialMediaConfig={activeCall.mediaConfig}
            directCallId={activeCall.directCallId ?? null}
            directCallRinging={activeCall.directCallRinging ?? false}
            canMinimize
            isMinimized={isCallMinimized}
            onMinimize={() => setIsCallMinimized(true)}
            onExpand={() => setIsCallMinimized(false)}
            desktopHeaderSlot={desktopCallHeaderSlot}
            mobileHeaderSlot={mobileCallHeaderSlot}
            onSessionRefreshed={(fs, st) =>
              setActiveCall((p) =>
                p
                  ? {
                      ...p,
                      session: fs,
                      ...(st !== undefined ? { directCallRinging: st === "ringing" } : {}),
                    }
                  : p,
              )
            }
            onCallEndedRemotely={(reason) => {
              clearActiveCallRecovery();
              setIsCallMinimized(false);
              setActiveBreakoutRoomName(null);
              if (reason) setWorkspaceError(reason);
              setActiveCall(null);
              meetingsDom.refreshMeetingArtifacts();
              void messenger.refreshConversations(token);
            }}
            onBreakoutRoomChange={setActiveBreakoutRoomName}
            onLeave={() => {
              clearActiveCallRecovery();
              setIsCallMinimized(false);
              setActiveBreakoutRoomName(null);
              setActiveCall(null);
              meetingsDom.refreshMeetingArtifacts();
              void messenger.refreshConversations(token);
              if (user.role !== "guest") void meetingsDom.refreshMeetings(token);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
