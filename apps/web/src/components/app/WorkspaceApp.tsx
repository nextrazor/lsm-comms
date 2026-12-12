import {
  type ConversationSummaryDTO,
  formatRecurrenceSummary,
  type PublicUser,
} from "@lsm/shared/client";
import {
  Archive,
  ArrowLeft,
  Bell,
  BellOff,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderPlus,
  Loader2,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Phone,
  Pin,
  PinOff,
  Plus,
  Repeat,
  Search,
  Shield,
  Sparkles,
  Tag,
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
import type { useDirectCalls } from "../../hooks/useDirectCalls";
import { useMailDomain } from "../../hooks/useMailDomain";
import { type ActiveCallState, useMeetingsDomain } from "../../hooks/useMeetingsDomain";
import { isConversationMuted, useMessengerDomain } from "../../hooks/useMessengerDomain";
import { useWorkspacePushLinks, useWorkspaceSocket } from "../../hooks/useWorkspaceSocket";
import { loadSavedCalendarViewMode } from "../../lib/calendarViewMode";
import { getDesktopBridge } from "../../lib/desktopBridge";
import { clearActiveCallRecovery } from "../../lib/mediaPrefs";
import { getOpenModalCount } from "../../lib/useModalA11y";
import { ChatPanel } from "../ChatPanel";
import { EmptyState } from "../EmptyState";
import { type WorkspaceToastItem, WorkspaceToastStack } from "../WorkspaceToastStack";
import {
  GuestMeetingEntryView,
  LobbyWaitingScreen,
  MessageNotificationToastCard,
  type NavSection,
  type PublicMeetingInfo,
} from "./AppAuthGate";
import { ConversationListItem } from "./ConversationListItem";
import { MeetingDetailsPane } from "./MeetingDetailsPane";
import {
  ComposeMenuPopover,
  DesktopNavRail,
  FolderIconGlyph,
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
const MailSidebar = lazy(() => import("../MailPanel").then((m) => ({ default: m.MailSidebar })));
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
const ProfileSettingsModal = lazy(() =>
  import("../ProfileSettingsModal").then((m) => ({ default: m.ProfileSettingsModal })),
);
const UserProfileModal = lazy(() =>
  import("../UserProfileModal").then((m) => ({ default: m.UserProfileModal })),
);
const ExchangeSettingsModal = lazy(() =>
  import("../ExchangeSettingsModal").then((m) => ({ default: m.ExchangeSettingsModal })),
);
const NotificationSettingsModal = lazy(() =>
  import("../NotificationSettingsModal").then((m) => ({ default: m.NotificationSettingsModal })),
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
const readBool = (k: string, def: boolean) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? def : v === "true";
  } catch {
    return def;
  }
};
function LazySpin({ full = true, tone = "text-sky-400" }: { full?: boolean; tone?: string }) {
  return (
    <div
      className={`${full ? "flex h-full flex-1 min-h-0 bg-canvas" : "flex flex-1 p-4"} items-center justify-center text-slate-400`}
    >
      <Loader2 className={`h-5 w-5 animate-spin ${tone}`} />
    </div>
  );
}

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
  const [navRailExpanded, setNavRailExpanded] = useState<boolean>(() => readBool(RAIL_KEY, false));
  const toggleNavRailExpanded = useCallback(
    () =>
      setNavRailExpanded((p) => {
        const n = !p;
        try {
          localStorage.setItem(RAIL_KEY, String(n));
        } catch {}
        return n;
      }),
    [],
  );
  const [sidebarSearch, setSidebarSearch] = useState("");
  const [socketConnected, setSocketConnected] = useState(false);
  const [profileSettingsOpen, setProfileSettingsOpen] = useState(false);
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
  const [railNotificationsOpen, setRailNotificationsOpen] = useState(false);
  const [railProfileOpen, setRailProfileOpen] = useState(false);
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

  const openChatConv = useCallback(
    (convId: string) => {
      setOpenConvMenuId(null);
      setActiveNav("chats");
      messenger.setActiveFolderId("all");
      messenger.setSelectedConversationId(convId);
      setMobileDetailOpen(true);
    },
    [messenger],
  );
  const handleOpenNotificationConversation = useCallback(
    (convId: string) => {
      openChatConv(convId);
      void messenger.refreshConversations(token);
    },
    [token, messenger, openChatConv],
  );
  const handleCallBackNotification = useCallback(
    async (o: { conversationId?: string; callerId?: string }) => {
      if (o.conversationId) await directCalls.handleStartDirectCall(o.conversationId);
      else if (o.callerId) await messenger.handleStartCallFromContact(o.callerId);
    },
    [directCalls, messenger],
  );

  useWorkspacePushLinks({
    token,
    user,
    setActiveNav,
    setSelectedConversationId: messenger.setSelectedConversationId,
    setMobileDetailOpen,
    setIncomingCall: directCalls.setIncomingCall,
    setActiveCall,
    setWorkspaceError,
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
    const bridge = getDesktopBridge();
    return bridge?.onOpenConversation ? bridge.onOpenConversation(openChatConv) : undefined;
  }, [openChatConv]);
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
  const selectedConvObj = messenger.selectedConversation;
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

  const logout = useCallback(() => {
    messenger.resetMessengerState();
    meetingsDom.resetMeetingsState();
    calendarDom.resetCalendarState();
    mailDom.resetMailState();
    setSidebarSearch("");
    setNotificationModalOpen(false);
    setMobileDetailOpen(false);
    setActiveNav("chats");
    setGlobalSearchOpen(false);
    setOpenConvMenuId(null);
    setRailNotificationsOpen(false);
    shownMissedCallToastIdsRef.current.clear();
    deletedMeetingToastIdsRef.current.clear();
    onLogoutTokenAndUser();
  }, [messenger, meetingsDom, calendarDom, mailDom, onLogoutTokenAndUser]);

  const handleSelectNavSection = (s: NavSection) => {
    if (s === "calendar" && effectiveNav !== "calendar")
      calendarDom.setCalendarViewMode((prev) =>
        prev === "assistant" ? loadSavedCalendarViewMode() : prev,
      );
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
          onClearPreJoin={() => {
            meetingsDom.setPreJoinMeeting(null);
            meetingsDom.setJoinError(null);
          }}
          onEmployeeJoin={meetingsDom.handleEmployeePreJoinJoin}
          onClearGuestSlug={() => {
            window.history.replaceState(null, "", "/");
            setGuestSlug(null);
            meetingsDom.setJoinError(null);
          }}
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

  const conversationHeaderActions = activeConversation ? (
    <div className="flex items-center gap-1">
      {(activeConversation.type === "dm" || activeConversation.type === "group") && (
        <button
          type="button"
          data-testid="direct-call-btn"
          disabled={directCalls.startingCall}
          onClick={() => void directCalls.handleStartDirectCall(activeConversation.id)}
          title="Позвонить"
          aria-label="Позвонить"
          className="lsm-call-btn inline-flex h-8 items-center gap-1.5 rounded-lg px-2 sm:px-2.5 text-xs font-medium disabled:opacity-50 transition"
        >
          {directCalls.startingCall ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />
          ) : (
            <Phone className="h-3.5 w-3.5 text-emerald-500" />
          )}
          <span className="hidden sm:inline">Позвонить</span>
        </button>
      )}
      {(activeConversation.type === "group" || activeConversation.type === "channel") && (
        <button
          type="button"
          data-testid="open-members-btn"
          onClick={() => void messenger.handleOpenMembersModal()}
          title="Участники"
          aria-label="Участники"
          className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 transition"
        >
          <Users className="h-4 w-4" />
        </button>
      )}
      <div className="relative" data-ui-popover-root>
        <button
          type="button"
          data-testid="conv-header-more-btn"
          onClick={() => setChatHeaderMenuOpen((v) => !v)}
          title="Действия с чатом"
          aria-label="Действия с чатом"
          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition ${chatHeaderMenuOpen ? "bg-white/[0.08] text-slate-100" : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
        {chatHeaderMenuOpen && (
          <div className="animate-lsm-popover absolute right-0 top-full z-40 mt-1.5 w-48 rounded-xl border border-white/[0.1] bg-[var(--lsm-surface)] p-1 text-xs text-slate-200 shadow-xl">
            <button
              type="button"
              data-testid="conv-header-mute-btn"
              disabled={messenger.prefBusyId === activeConversation.id}
              onClick={() => {
                setChatHeaderMenuOpen(false);
                void messenger.handleToggleMuteConversation(activeConversation);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] disabled:opacity-50 transition"
            >
              {activeConversationMuted ? (
                <BellOff className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Bell className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span>{activeConversationMuted ? "Включить звук" : "Без звука"}</span>
            </button>
            <button
              type="button"
              data-testid="conv-header-pin-btn"
              disabled={messenger.pinBusyId === activeConversation.id}
              onClick={() => {
                setChatHeaderMenuOpen(false);
                void messenger.handleTogglePinConversation(activeConversation);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] disabled:opacity-50 transition"
            >
              {activeConversation.isPinned ? (
                <PinOff className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <Pin className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span>{activeConversation.isPinned ? "Открепить чат" : "Закрепить чат"}</span>
            </button>
            <button
              type="button"
              data-testid="conv-header-folders-btn"
              onClick={() => {
                setChatHeaderMenuOpen(false);
                messenger.setAssignFoldersConv(activeConversation);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
            >
              <Folder className="h-3.5 w-3.5 text-slate-400" />
              <span>Папки чата</span>
            </button>
            {(activeConversation.type === "group" || activeConversation.type === "channel") && (
              <button
                type="button"
                onClick={() => {
                  setChatHeaderMenuOpen(false);
                  void messenger.handleOpenMembersModal();
                }}
                className="flex sm:hidden w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
              >
                <Users className="h-3.5 w-3.5 text-slate-400" />
                <span>Участники</span>
              </button>
            )}
          </div>
        )}
      </div>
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
  };

  const showMobileMain =
    effectiveNav === "contacts" ||
    effectiveNav === "calendar" ||
    effectiveNav === "admin" ||
    (effectiveNav === "mail" && !mailDom.exchangeAccount) ||
    mobileDetailOpen;
  const showMobileBottomNav =
    !mobileDetailOpen ||
    effectiveNav === "contacts" ||
    effectiveNav === "calendar" ||
    effectiveNav === "admin";
  const hideDesktopSidebar = effectiveNav === "mail" && !mailDom.exchangeAccount;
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
      pinnedIndex={pinnedIndex}
      pinnedCount={messenger.pinnedInView.length}
      isSelected={activeConversation?.id === c.id}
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
      {!isDesktopViewport && !mobileDetailOpen && <MobileTopHeader {...shellProps} />}
      <div ref={setMobileCallHeaderSlot} className="shrink-0" />
      <div
        ref={setDesktopCallHeaderSlot}
        className="hidden md:flex empty:hidden shrink-0 items-center justify-center border-b border-white/[0.07] bg-[var(--lsm-surface)] px-4 py-1.5"
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {isDesktopViewport && <DesktopNavRail {...shellProps} />}

        {!hideDesktopSidebar && (
          <aside
            className={`${showMobileMain ? "hidden md:flex" : "flex"} w-full md:w-[312px] lg:w-[336px] shrink-0 min-h-0 flex-col border-r border-white/[0.07] bg-[var(--lsm-surface)]`}
          >
            {effectiveNav !== "calendar" && effectiveNav !== "mail" && (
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
                  />
                )}
              </div>
            )}

            {(effectiveNav === "chats" || effectiveNav === "meetings") && (
              <div className="px-3 pt-2.5 md:pt-0 pb-2">
                <div className="flex items-center gap-1.5">
                  <div className="relative flex flex-1 items-center">
                    <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={sidebarSearch}
                      onChange={(e) => setSidebarSearch(e.target.value)}
                      placeholder={effectiveNav === "meetings" ? "Поиск встреч..." : "Поиск..."}
                      className="h-8 w-full rounded-lg border border-white/[0.07] bg-[var(--lsm-surface-elevated)] pl-8 pr-7 md:pr-12 text-xs text-slate-100 placeholder-slate-400 outline-none focus:border-[var(--lsm-accent)]/60 transition"
                    />
                    {sidebarSearch ? (
                      <button
                        type="button"
                        onClick={() => setSidebarSearch("")}
                        aria-label="Очистить поиск"
                        className="absolute right-2 flex h-4 w-4 items-center justify-center rounded text-slate-400 hover:bg-white/10 hover:text-slate-100"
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
                        className="hidden md:inline-flex absolute right-1.5 h-5 items-center rounded border border-white/[0.08] bg-white/[0.03] px-1.5 font-mono text-[10px] font-medium text-slate-400 transition hover:bg-white/[0.08] hover:text-slate-200 cursor-pointer"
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
                      title="Поиск по сообщениям"
                      aria-label="Поиск по сообщениям"
                      className="hidden md:flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.07] bg-[var(--lsm-surface-elevated)] text-slate-400 transition hover:bg-white/[0.08] hover:text-slate-100"
                    >
                      <Search className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {effectiveNav === "chats" && (
              <>
                <div
                  data-testid="chat-folders-bar"
                  className="flex items-center border-b border-white/[0.07] px-2.5 pb-2"
                >
                  <div className="lsm-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                    <button
                      type="button"
                      data-testid="folder-tab-all"
                      onClick={() => messenger.setActiveFolderId("all")}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${messenger.activeFolderId === "all" ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"}`}
                    >
                      <span>Все</span>
                      <span className="text-[11px] opacity-70 tabular-nums">
                        {messenger.messengerConversations.length}
                      </span>
                    </button>
                    {messenger.chatFolders.map((f) => {
                      const active = messenger.activeFolderId === f.id;
                      const cnt = messenger.folderCounts.get(f.id) ?? 0;
                      const unrd = messenger.folderUnreadCounts.get(f.id) ?? 0;
                      return (
                        <div
                          key={f.id}
                          className={`inline-flex shrink-0 items-center rounded-md transition ${active ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]" : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"}`}
                        >
                          <button
                            type="button"
                            data-testid={`folder-tab-${f.id}`}
                            onClick={() => messenger.setActiveFolderId(f.id)}
                            className="inline-flex items-center gap-1.5 py-1 pl-2.5 pr-1.5 text-xs font-medium"
                          >
                            <FolderIconGlyph icon={f.icon} className="h-3.5 w-3.5 shrink-0" />
                            <span className="max-w-[110px] truncate">{f.name}</span>
                            {unrd > 0 ? (
                              <span
                                data-testid={`folder-unread-${f.id}`}
                                className="rounded-full bg-[var(--lsm-accent)] px-1.5 py-0.25 text-[10px] font-semibold text-white tabular-nums"
                              >
                                {unrd > 99 ? "99+" : unrd}
                              </span>
                            ) : (
                              <span className="text-[11px] opacity-65 tabular-nums">{cnt}</span>
                            )}
                          </button>
                          <button
                            type="button"
                            data-testid={`folder-edit-${f.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              messenger.setEditingFolder(f);
                              messenger.setFolderModalOpen(true);
                            }}
                            title={`Настроить папку «${f.name}»`}
                            aria-label={`Настроить папку ${f.name}`}
                            className="mr-1 rounded p-0.5 opacity-60 hover:opacity-100 transition"
                          >
                            <Pencil className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    data-testid="open-new-folder-btn"
                    onClick={() => {
                      messenger.setEditingFolder(null);
                      messenger.setFolderModalOpen(true);
                    }}
                    title="Новая папка чатов"
                    aria-label="Новая папка чатов"
                    className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 transition"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                  </button>
                </div>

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

            {effectiveNav === "mail" && !isExternalUser && (
              <Suspense fallback={<LazySpin full={false} />}>
                <MailSidebar
                  account={mailDom.exchangeAccount}
                  folder={mailDom.mailFolder}
                  folders={mailDom.mailFolders}
                  onFolderChange={(f) => {
                    mailDom.setMailFolder(f);
                    mailDom.setSelectedMailMessage(null);
                    mailDom.setSelectedMailThread([]);
                  }}
                  onCreateFolder={mailDom.handleCreateMailFolder}
                  onRenameFolder={mailDom.handleRenameMailFolder}
                  onDeleteFolder={mailDom.handleDeleteMailFolder}
                  unreadInboxCount={mailDom.unreadInboxCount}
                  searchQuery={mailDom.mailSearch}
                  onSearchChange={mailDom.setMailSearch}
                  messages={mailDom.mailMessages}
                  selectedMessageId={mailDom.selectedMailMessage?.id ?? null}
                  selectedThreadKey={mailDom.selectedMailMessage?.threadKey ?? null}
                  loading={mailDom.mailLoading}
                  syncing={mailDom.mailSyncing}
                  mailSettings={mailDom.mailSettings}
                  onToggleGroupByConversation={mailDom.handleToggleGroupByConversation}
                  onSelectMessage={(m) => {
                    setMobileDetailOpen(true);
                    void mailDom.handleSelectMailMessage(m);
                  }}
                  onSyncMail={() => void mailDom.handleSyncExchangeMailNow()}
                  onOpenCompose={() => {
                    if (!isExternalUser && messenger.directoryUsers.length === 0)
                      void messenger.loadDirectoryUsers(token);
                    mailDom.setMailComposeInitial(null);
                    mailDom.setMailComposeOpen(true);
                  }}
                  onOpenExchangeSettings={openExchangeSettings}
                  onOpenMailSettings={() => mailDom.setMailSettingsOpen(true)}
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
            <div className="flex flex-1 min-h-0 flex-col">
              <div className="md:hidden shrink-0 flex items-center gap-2 border-b border-white/[0.06] bg-surface px-3 py-2">
                <button
                  type="button"
                  data-testid="mobile-mail-back-btn"
                  onClick={() => setMobileDetailOpen(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-sky-300 hover:bg-white/[0.06]"
                >
                  <ArrowLeft className="h-4 w-4" />К списку писем
                </button>
              </div>
              <div className="flex flex-1 min-h-0 flex-col">
                <Suspense fallback={<LazySpin />}>
                  <MailPanel
                    account={mailDom.exchangeAccount}
                    selectedMessage={mailDom.selectedMailMessage}
                    threadMessages={mailDom.selectedMailThread}
                    threadLoading={mailDom.mailThreadLoading}
                    folders={mailDom.mailFolders}
                    contacts={messenger.directoryUsers}
                    recentMessages={mailDom.mailMessages}
                    mailSettings={mailDom.mailSettings}
                    mailSettingsOpen={mailDom.mailSettingsOpen}
                    mailSettingsSaving={mailDom.mailSettingsSaving}
                    onCloseMailSettings={() => mailDom.setMailSettingsOpen(false)}
                    onSaveMailSettings={mailDom.handleSaveMailSettings}
                    composeOpen={mailDom.mailComposeOpen}
                    composeInitial={mailDom.mailComposeInitial}
                    sending={mailDom.mailSending}
                    onCloseCompose={() => {
                      mailDom.setMailComposeOpen(false);
                      mailDom.setMailComposeInitial(null);
                    }}
                    onSendMail={mailDom.handleSendExchangeMail}
                    onReply={mailDom.handleReplyToMail}
                    onComposeToEmail={mailDom.handleComposeToEmail}
                    onToggleRead={(m) => void mailDom.handleToggleMailRead(m)}
                    onMoveMessage={mailDom.handleMoveMailMessage}
                    onDeleteMessage={mailDom.handleDeleteMailMessage}
                    onScheduleMeetingFromMail={mailDom.handleScheduleMeetingFromMail}
                    onOpenExchangeSettings={openExchangeSettings}
                    onOpenCompose={() => {
                      mailDom.setMailComposeInitial(null);
                      mailDom.setMailComposeOpen(true);
                    }}
                  />
                </Suspense>
              </div>
            </div>
          ) : effectiveNav === "admin" && user.role === "admin" ? (
            <div className="flex-1 min-h-0">
              <Suspense fallback={<LazySpin tone="text-violet-400" />}>
                <AdminPanel
                  token={token}
                  currentUser={user}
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

      {showMobileBottomNav && (
        <MobileBottomNav
          effectiveNav={effectiveNav}
          isExternalUser={isExternalUser}
          totalUnreadMessages={messenger.totalUnreadMessages}
          unreadInboxCount={mailDom.unreadInboxCount}
          onSelectNav={handleSelectNavSection}
        />
      )}

      {notificationModalOpen && (
        <Suspense fallback={null}>
          <NotificationSettingsModal
            open={notificationModalOpen}
            onClose={() => setNotificationModalOpen(false)}
            token={token}
            soundEnabled={soundEnabled}
            onToggleSound={messenger.handleToggleSoundNotifications}
            deferredInstallPrompt={deferredInstallPrompt}
            onTriggerInstallPrompt={async () => {
              if (!deferredInstallPrompt) return;
              await deferredInstallPrompt.prompt();
              await deferredInstallPrompt.userChoice.catch(() => {});
              onClearInstallPrompt();
            }}
          />
        </Suspense>
      )}
      {profileSettingsOpen && (
        <Suspense fallback={null}>
          <ProfileSettingsModal
            open={profileSettingsOpen}
            token={token}
            user={user}
            onClose={() => setProfileSettingsOpen(false)}
            onUpdated={messenger.handleProfileUpdated}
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
