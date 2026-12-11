import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bell,
  BellOff,
  BookUser,
  Calendar,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Download,
  Edit3,
  FileText,
  Film,
  Folder,
  FolderPlus,
  Globe,
  GripVertical,
  Hash,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MailOpen,
  Megaphone,
  MessageSquare,
  MessagesSquare,
  Moon,
  MoreHorizontal,
  MoreVertical,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Phone,
  PhoneOff,
  Pin,
  PinOff,
  Plus,
  Repeat,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
  Sun,
  Tag,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react";
import {
  ACCESS_POLICY_LABELS_RU,
  formatRecurrenceSummary,
  stripMarkdownForPreview,
  type CalendarEventDTO,
  type CancelMeetingOccurrenceInput,
  type ChatFolderConversationType,
  type ChatFolderDTO,
  type ChatFolderIcon,
  type ChatMessageDTO,
  type ClientToServerEvents,
  type ConversationMemberDTO,
  type ConversationSummaryDTO,
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  type ExchangeAccountDTO,
  type ExchangeExternalEventDTO,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  type ExchangeNotifyMode,
  type JoinMeetingResponse,
  type MeetingRecurrenceRule,
  type MeetingRsvpStatus,
  type MeetingSummary,
  type MemberRole,
  type MuteConversationMemberInput,
  type PublicUser,
  type RecordingDTO,
  type SendExchangeMailInput,
  type ServerToClientEvents,
  type UpdateMeetingOccurrenceInput,
  type UserNotificationItem,
  type UserPresenceDTO,
} from "@lsm/shared";
import { api, ApiError, isLobbyWaitingResponse } from "./api";
import type { CalendarScope, CalendarViewMode } from "./components/CalendarPanel";
import {
  AssignConversationFoldersModal,
  ChatFolderModal,
  doesConversationMatchFolder,
  FolderIconGlyph,
} from "./components/ChatFoldersModal";
import { ChatPanel } from "./components/ChatPanel";
import { LsmLogoMark } from "./components/LsmLogoMark";
import { CommandPalette } from "./components/CommandPalette";
import { EmptyState } from "./components/EmptyState";
import { GlobalSearchModal } from "./components/chat/GlobalSearchModal";
import {
  WorkspaceToastStack,
  useWorkspaceToasts,
} from "./components/WorkspaceToastStack";
import {
  DiscoverChannelsModal,
  ExternalInviteModal,
  MembersModal,
  NewDmModal,
  NewGroupOrChannelModal,
} from "./components/ConversationModals";
import { IncomingCallModal, type IncomingCallPayload } from "./components/IncomingCallModal";
import type { MailComposeInitial } from "./components/MailPanel";
import type { MeetingModalSubmitPayload } from "./components/MeetingModal";
import { NotificationCenterPopover } from "./components/NotificationCenterPopover";
import { StatusEmojiBadge, UserAvatar } from "./components/UserAvatar";
import {
  attachSocketLifecycleRecovery,
  clearActiveCallRecovery,
  createResilientSocket,
  loadActiveCallRecovery,
  saveActiveCallRecovery,
} from "./lib/callResilience";
import {
  loadSavedCalendarViewMode,
  saveCalendarViewMode,
} from "./lib/calendarViewMode";
import { CHAT_DRAFT_CHANGED_EVENT, loadAllChatDraftSummaries } from "./lib/chatDrafts";
import { acquireSharedSocket, retainSharedRoom } from "./lib/sharedSocket";
import { getDesktopBridge } from "./lib/desktopBridge";
import { setWebAutoUpdaterBusy } from "./lib/webAutoUpdater";
import { useTheme } from "./lib/theme";
import { getOpenModalCount } from "./lib/useModalA11y";
import {
  registerAppServiceWorker,
  syncExistingPushSubscription,
  unsubscribeCurrentDeviceFromPush,
} from "./lib/pushClient";
import {
  loadSavedMediaConfig,
  saveMediaConfig,
  type PreJoinMediaConfig,
} from "./lib/mediaStudio";
import {
  formatConversationTime,
  getAvatarGradient,
  getInitials,
} from "./lib/uiHelpers";

const AdminPanel = lazy(() =>
  import("./components/AdminPanel").then((m) => ({ default: m.AdminPanel })),
);
const CalendarPanel = lazy(() =>
  import("./components/CalendarPanel").then((m) => ({ default: m.CalendarPanel })),
);
const CalendarSidebar = lazy(() =>
  import("./components/CalendarPanel").then((m) => ({ default: m.CalendarSidebar })),
);
const ContactsPanel = lazy(() =>
  import("./components/ContactsPanel").then((m) => ({ default: m.ContactsPanel })),
);
const MailPanel = lazy(() =>
  import("./components/MailPanel").then((m) => ({ default: m.MailPanel })),
);
const MailSidebar = lazy(() =>
  import("./components/MailPanel").then((m) => ({ default: m.MailSidebar })),
);
const MeetingModal = lazy(() =>
  import("./components/MeetingModal").then((m) => ({ default: m.MeetingModal })),
);
const MeetingRoom = lazy(() =>
  import("./components/MeetingRoom").then((m) => ({ default: m.MeetingRoom })),
);
const PreJoinScreen = lazy(() =>
  import("./components/PreJoinScreen").then((m) => ({ default: m.PreJoinScreen })),
);
const AiMeetingModal = lazy(() =>
  import("./components/AiMeetingModal").then((m) => ({ default: m.AiMeetingModal })),
);
const ConversationInfoModal = lazy(() =>
  import("./components/ConversationInfoModal").then((m) => ({ default: m.ConversationInfoModal })),
);
const ProfileSettingsModal = lazy(() =>
  import("./components/ProfileSettingsModal").then((m) => ({ default: m.ProfileSettingsModal })),
);
const UserProfileModal = lazy(() =>
  import("./components/UserProfileModal").then((m) => ({ default: m.UserProfileModal })),
);
const ExchangeSettingsModal = lazy(() =>
  import("./components/ExchangeSettingsModal").then((m) => ({ default: m.ExchangeSettingsModal })),
);
const NotificationSettingsModal = lazy(() =>
  import("./components/NotificationSettingsModal").then((m) => ({
    default: m.NotificationSettingsModal,
  })),
);

function startOfIsoWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dow = d.getDay() === 0 ? 7 : d.getDay();
  d.setDate(d.getDate() - (dow - 1));
  return d;
}

function getCalendarQueryRange(anchorDate: Date, viewMode: CalendarViewMode): {
  from: Date;
  to: Date;
} {
  if (viewMode === "week") {
    const start = startOfIsoWeek(anchorDate);
    const from = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1, 0, 0, 0);
    const to = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 8, 23, 59, 59);
    return { from, to };
  }
  if (viewMode === "agenda") {
    const from = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate() - 3, 0, 0, 0);
    const to = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate() + 45, 23, 59, 59);
    return { from, to };
  }
  const firstOfMonth = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
  const gridStart = startOfIsoWeek(firstOfMonth);
  const from = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() - 1, 0, 0, 0);
  const to = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + 43, 23, 59, 59);
  return { from, to };
}

const TOKEN_STORAGE_KEY = "lsm_comms_token";
const SOUND_STORAGE_KEY = "lsm_comms_sound_enabled";
const NAV_RAIL_EXPANDED_KEY = "lsm_nav_rail_expanded";
const MESSAGE_TOAST_DURATION_MS = 7500;

type NotificationSoundProfile = "message" | "invite" | "missed" | "alert";

interface MessageNotificationToast {
  id: string;
  conversationId: string;
  conversationTitle: string;
  senderName: string;
  preview: string;
  createdAt: string;
}

let notificationAudioCtx: AudioContext | null = null;

function getNotificationAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (notificationAudioCtx && notificationAudioCtx.state !== "closed") {
    return notificationAudioCtx;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  notificationAudioCtx = new AudioCtx();
  return notificationAudioCtx;
}

function playNotificationChime(profile: NotificationSoundProfile = "message"): void {
  try {
    const ctx = getNotificationAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const steps: Array<{ freq: number; start: number; dur: number; peak: number }> =
      profile === "invite"
        ? [
            { freq: 523.25, start: 0, dur: 0.13, peak: 0.22 },
            { freq: 659.25, start: 0.1, dur: 0.14, peak: 0.24 },
            { freq: 783.99, start: 0.2, dur: 0.2, peak: 0.24 },
          ]
        : profile === "missed"
          ? [
              { freq: 659.25, start: 0, dur: 0.14, peak: 0.24 },
              { freq: 440, start: 0.14, dur: 0.22, peak: 0.22 },
            ]
          : profile === "alert"
            ? [
                { freq: 783.99, start: 0, dur: 0.12, peak: 0.24 },
                { freq: 1046.5, start: 0.12, dur: 0.18, peak: 0.24 },
              ]
            : [
                { freq: 880, start: 0, dur: 0.11, peak: 0.24 },
                { freq: 1174.66, start: 0.09, dur: 0.16, peak: 0.24 },
              ];

    for (const step of steps) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(step.freq, now + step.start);
      gain.gain.setValueAtTime(0.001, now + step.start);
      gain.gain.exponentialRampToValueAtTime(step.peak, now + step.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + step.start + step.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      };
      osc.start(now + step.start);
      osc.stop(now + step.start + step.dur + 0.02);
    }
  } catch {
    // Ignore autoplay / audio context restrictions
  }
}

function MessageNotificationToastCard({
  toast,
  onOpen,
  onDismiss,
}: {
  toast: MessageNotificationToast;
  onOpen: (toast: MessageNotificationToast) => void;
  onDismiss: (id: string) => void;
}) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const remainingRef = useRef<number>(MESSAGE_TOAST_DURATION_MS);
  const startedAtRef = useRef<number>(0);
  const pausedRef = useRef<boolean>(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleTimer = useCallback(() => {
    clearTimer();
    if (pausedRef.current || typeof window === "undefined") return;
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      onDismissRef.current(toast.id);
    }, Math.max(0, remainingRef.current));
  }, [clearTimer, toast.id]);

  useEffect(() => {
    remainingRef.current = MESSAGE_TOAST_DURATION_MS;
    scheduleTimer();
    return clearTimer;
  }, [clearTimer, scheduleTimer, toast.createdAt, toast.preview]);

  const pauseTimer = useCallback(() => {
    if (pausedRef.current) return;
    pausedRef.current = true;
    if (startedAtRef.current > 0) {
      remainingRef.current = Math.max(500, remainingRef.current - (Date.now() - startedAtRef.current));
    }
    clearTimer();
  }, [clearTimer]);

  const resumeTimer = useCallback(() => {
    if (!pausedRef.current) return;
    pausedRef.current = false;
    scheduleTimer();
  }, [scheduleTimer]);

  return (
    <div
      data-testid="message-notification-toast"
      onMouseEnter={pauseTimer}
      onMouseLeave={resumeTimer}
      onFocusCapture={pauseTimer}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          resumeTimer();
        }
      }}
      className="animate-lsm-toast-in pointer-events-auto relative overflow-hidden flex items-start gap-3 rounded-2xl border border-sky-500/40 bg-[#17212b]/98 p-3.5 pl-4 text-slate-100 shadow-2xl backdrop-blur-md transition hover:border-sky-400/65"
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-1 bg-[var(--lsm-accent)]"
      />
      <button
        type="button"
        onClick={() => onOpen(toast)}
        className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
      >
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(toast.conversationTitle)}`}
        >
          {getInitials(toast.conversationTitle)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm font-semibold text-slate-100">
              {toast.conversationTitle}
            </span>
            <span className="shrink-0 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
              новое
            </span>
          </div>
          <div className="mt-0.5 line-clamp-2 text-xs leading-snug text-slate-300 break-words">
            {toast.senderName !== toast.conversationTitle ? (
              <>
                <span className="font-semibold text-slate-200">{toast.senderName}: </span>
                {toast.preview}
              </>
            ) : (
              toast.preview
            )}
          </div>
          <div className="mt-1.5">
            <span className="inline-flex items-center rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
              Перейти к чату
            </span>
          </div>
        </div>
      </button>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Скрыть уведомление"
        className="shrink-0 rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-slate-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

type NavSection = "chats" | "contacts" | "meetings" | "calendar" | "mail" | "admin";

function getGuestSlugFromUrl(): string | null {
  const match = window.location.pathname.match(/^\/m\/([a-z0-9-]+)$/i);
  return match?.[1] ?? null;
}

function getExternalInviteTokenFromUrl(): string | null {
  const match = window.location.pathname.match(/^\/chat-invite\/([^/]+)$/i);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function formatDuration(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec < 0) return "—";
  const mins = Math.floor(sec / 60);
  const rem = Math.floor(sec % 60);
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

function isConversationMuted(conv: ConversationSummaryDTO | undefined | null): boolean {
  if (!conv?.mutedUntil) return false;
  const ts = Date.parse(conv.mutedUntil);
  return Number.isFinite(ts) && ts > Date.now();
}

function formatLastMessageSnippet(conv: ConversationSummaryDTO): string {
  const last = conv.lastMessage;
  if (!last) return "Нет сообщений";

  let body: string;
  switch (last.type) {
    case "sticker":
      body = "Стикер";
      break;
    case "gif":
      body = "GIF";
      break;
    case "voice":
      body = "Голосовое сообщение";
      break;
    case "poll": {
      const clean = stripMarkdownForPreview(last.content);
      body = clean ? `📊 ${clean}` : "📊 Опрос";
      break;
    }
    case "media":
    case "file": {
      const clean = stripMarkdownForPreview(last.content);
      body = clean || "Файл";
      break;
    }
    case "call_log":
    case "system":
      return stripMarkdownForPreview(last.content);
    default:
      body = stripMarkdownForPreview(last.content);
      break;
  }

  return `${last.senderName}: ${body}`;
}

export function App() {
  const [guestSlug, setGuestSlug] = useState<string | null>(() => getGuestSlugFromUrl());
  const [externalInviteToken, setExternalInviteToken] = useState<string | null>(() =>
    getExternalInviteTokenFromUrl(),
  );
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_STORAGE_KEY));
  const [user, setUser] = useState<PublicUser | null>(null);
  const userRef = useRef<PublicUser | null>(null);
  userRef.current = user;
  const userId = user?.id ?? null;
  const userRole = user?.role ?? null;
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const { toasts: workspaceToasts, pushToast, dismissToast } = useWorkspaceToasts();
  const [socketConnected, setSocketConnected] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [globalSearchInitialQuery, setGlobalSearchInitialQuery] = useState("");

  // Auth form
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  // External 1-on-1 invite onboarding (/chat-invite/:token)
  const [inviteInfo, setInviteInfo] = useState<{
    valid: boolean;
    reason?: string;
    inviterName?: string;
    label?: string | null;
    expiresAt?: string;
  } | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteDisplayName, setInviteDisplayName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitePassword, setInvitePassword] = useState("");
  const [inviteConfirmPassword, setInviteConfirmPassword] = useState("");
  const [acceptingInvite, setAcceptingInvite] = useState(false);

  // Guest / direct-link meeting state
  const [guestMeetingInfo, setGuestMeetingInfo] = useState<{
    id: string;
    title: string;
    description: string | null;
    inviteSlug: string;
    allowExternalGuests: boolean;
    lobbyEnabled: boolean;
    status: string;
    scheduledAt: string | null;
    durationMinutes: number;
    timezone: string;
  } | null>(null);
  const [guestWantsEmployeeLogin, setGuestWantsEmployeeLogin] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null);
  const [joiningGuest, setJoiningGuest] = useState(false);

  // Guest waiting room (lobby)
  const [lobbyWaiting, setLobbyWaiting] = useState<{
    requestId: string;
    waitingToken: string;
    meeting: { id: string; title: string; inviteSlug: string; lobbyEnabled: boolean };
    mediaConfig: PreJoinMediaConfig;
  } | null>(null);
  const [lobbyRejectedReason, setLobbyRejectedReason] = useState<string | null>(null);

  // Unified workspace navigation & messenger state
  const [activeNav, setActiveNav] = useState<NavSection>("chats");
  const [conversations, setConversations] = useState<ConversationSummaryDTO[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [selectedMembers, setSelectedMembers] = useState<ConversationMemberDTO[]>([]);
  const [directoryUsers, setDirectoryUsers] = useState<PublicUser[]>([]);
  const [profileSettingsOpen, setProfileSettingsOpen] = useState(false);
  const [viewingProfileUser, setViewingProfileUser] = useState<PublicUser | null>(null);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [contactsSearch, setContactsSearch] = useState("");
  const [contactsTagFilter, setContactsTagFilter] = useState<string | null>(null);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactBusyUserId, setContactBusyUserId] = useState<string | null>(null);
  const [sidebarSearch, setSidebarSearch] = useState("");
  const [discoverChannels, setDiscoverChannels] = useState<ConversationSummaryDTO[]>([]);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  // User chat folders (Telegram-style)
  const [chatFolders, setChatFolders] = useState<ChatFolderDTO[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string>("all");
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<ChatFolderDTO | null>(null);
  const [assignFoldersConv, setAssignFoldersConv] = useState<ConversationSummaryDTO | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);

  // Pinned chats reorder & message notifications
  const [pinReorderMode, setPinReorderMode] = useState(false);
  const [draggingPinnedId, setDraggingPinnedId] = useState<string | null>(null);
  const [dragOverPinnedId, setDragOverPinnedId] = useState<string | null>(null);
  const [pinBusyId, setPinBusyId] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem(SOUND_STORAGE_KEY);
    return saved === null ? true : saved !== "false";
  });
  const [navRailExpanded, setNavRailExpanded] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem(NAV_RAIL_EXPANDED_KEY) === "true";
  });
  const toggleNavRailExpanded = useCallback(() => {
    setNavRailExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(NAV_RAIL_EXPANDED_KEY, String(next));
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const notificationsRef = useRef<UserNotificationItem[]>(notifications);
  notificationsRef.current = notifications;
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsMarkingRead, setNotificationsMarkingRead] = useState(false);
  const [messageToasts, setMessageToasts] = useState<MessageNotificationToast[]>([]);
  const [notificationModalOpen, setNotificationModalOpen] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<
    (Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
    }) | null
  >(null);

  // Modals state
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [externalInviteOpen, setExternalInviteOpen] = useState(false);
  const [newGroupOrChannelMode, setNewGroupOrChannelMode] = useState<"group" | "channel" | null>(
    null,
  );
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [membersModalOpen, setMembersModalOpen] = useState(false);
  const [conversationInfoOpen, setConversationInfoOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [pendingJumpTarget, setPendingJumpTarget] = useState<{
    conversationId: string;
    messageId: string;
  } | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [joiningChannelId, setJoiningChannelId] = useState<string | null>(null);

  // Presence, typing, drafts, archive, per-chat quick actions
  const [userPresences, setUserPresences] = useState<Record<string, UserPresenceDTO>>({});
  const [typingByConv, setTypingByConv] = useState<
    Record<string, Array<{ userId: string; displayName: string; expiresAt: number }>>
  >({});
  const [draftSnippets, setDraftSnippets] = useState<Record<string, string>>({});
  const [archiveExpanded, setArchiveExpanded] = useState(false);
  const [openConvMenuId, setOpenConvMenuId] = useState<string | null>(null);
  const [composeMenuOpen, setComposeMenuOpen] = useState(false);
  const [chatHeaderMenuOpen, setChatHeaderMenuOpen] = useState(false);
  const [railNotificationsOpen, setRailNotificationsOpen] = useState(false);
  const [railProfileOpen, setRailProfileOpen] = useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 768px)");
    const onChange = () => setIsDesktopViewport(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const [prefBusyId, setPrefBusyId] = useState<string | null>(null);

  // Direct calls state
  const [incomingCall, setIncomingCall] = useState<IncomingCallPayload | null>(null);
  const [callBusy, setCallBusy] = useState(false);
  const [startingCall, setStartingCall] = useState(false);

  // Dashboard meetings & call state
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [selectedMeeting, setSelectedMeeting] = useState<MeetingSummary | null>(null);
  const [startingInstantMeeting, setStartingInstantMeeting] = useState(false);
  const [preJoinMeeting, setPreJoinMeeting] = useState<{
    id: string;
    title: string;
    inviteSlug: string;
    lobbyEnabled: boolean;
  } | null>(null);
  const [joiningMeeting, setJoiningMeeting] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [activeCall, setActiveCall] = useState<{
    session: JoinMeetingResponse;
    mediaConfig: PreJoinMediaConfig;
    directCallId?: string;
    directCallRinging?: boolean;
  } | null>(null);
  const [isCallMinimized, setIsCallMinimized] = useState(false);
  const [activeBreakoutRoomName, setActiveBreakoutRoomName] = useState<string | null>(null);
  const [desktopCallHeaderSlot, setDesktopCallHeaderSlot] = useState<HTMLDivElement | null>(null);
  const [mobileCallHeaderSlot, setMobileCallHeaderSlot] = useState<HTMLDivElement | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Dashboard recordings & transcripts
  const [recordings, setRecordings] = useState<RecordingDTO[]>([]);
  const [recordingsError, setRecordingsError] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<ChatMessageDTO[]>([]);
  const [transcriptsError, setTranscriptsError] = useState<string | null>(null);
  const [recordingsRefreshNonce, setRecordingsRefreshNonce] = useState(0);
  const [dashboardTab, setDashboardTab] = useState<"chat" | "recordings" | "transcripts">("chat");

  // Calendar & Meeting scheduling modal state
  const [calendarAnchorDate, setCalendarAnchorDate] = useState<Date>(() => new Date());
  const [calendarViewMode, setCalendarViewMode] = useState<CalendarViewMode>(() =>
    loadSavedCalendarViewMode(),
  );
  const handleCalendarViewModeChange = useCallback((mode: CalendarViewMode) => {
    setCalendarViewMode(mode);
    saveCalendarViewMode(mode);
  }, []);
  const [calendarScope, setCalendarScope] = useState<CalendarScope>("mine");
  const [calendarIncludeInstant, setCalendarIncludeInstant] = useState(false);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventDTO[]>([]);
  const [externalCalendarEvents, setExternalCalendarEvents] = useState<ExchangeExternalEventDTO[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [selectedCalendarEvent, setSelectedCalendarEvent] = useState<CalendarEventDTO | null>(null);
  const [selectedExternalEvent, setSelectedExternalEvent] =
    useState<ExchangeExternalEventDTO | null>(null);
  const [rsvpBusyMeetingId, setRsvpBusyMeetingId] = useState<string | null>(null);
  const [deletingMeetingId, setDeletingMeetingId] = useState<string | null>(null);
  const [syncingMeetingId, setSyncingMeetingId] = useState<string | null>(null);
  const pendingDashboardTabRef = useRef<"chat" | "recordings" | "transcripts" | null>(null);

  // Outlook / Exchange & Mail state
  const [exchangeAccount, setExchangeAccount] = useState<ExchangeAccountDTO | null>(null);
  const [exchangeModalOpen, setExchangeModalOpen] = useState(false);
  const [exchangeModalTab, setExchangeModalTab] = useState<"ews" | "ics">("ews");
  const [exchangeSyncing, setExchangeSyncing] = useState(false);

  const [mailFolder, setMailFolder] = useState<ExchangeMailFolder>("inbox");
  const [mailFolders, setMailFolders] = useState<ExchangeMailFolderDTO[]>([]);
  const [mailSearch, setMailSearch] = useState("");
  const [mailMessages, setMailMessages] = useState<ExchangeMailMessageDTO[]>([]);
  const [unreadInboxCount, setUnreadInboxCount] = useState(0);
  const [mailLoading, setMailLoading] = useState(false);
  const [mailSyncing, setMailSyncing] = useState(false);
  const [selectedMailMessage, setSelectedMailMessage] = useState<ExchangeMailMessageDTO | null>(
    null,
  );
  const [selectedMailThread, setSelectedMailThread] = useState<ExchangeMailMessageDTO[]>([]);
  const [mailThreadLoading, setMailThreadLoading] = useState(false);
  const [mailSettingsOpen, setMailSettingsOpen] = useState(false);
  const [mailSettingsSaving, setMailSettingsSaving] = useState(false);
  const [mailComposeOpen, setMailComposeOpen] = useState(false);
  const [mailComposeInitial, setMailComposeInitial] = useState<MailComposeInitial | null>(null);
  const [mailSending, setMailSending] = useState(false);

  const mailSettings: ExchangeMailSettingsDTO =
    exchangeAccount?.mailSettings ?? DEFAULT_EXCHANGE_MAIL_SETTINGS;

  const [meetingModalOpen, setMeetingModalOpen] = useState(false);
  const [aiMeetingModalOpen, setAiMeetingModalOpen] = useState(false);
  const [meetingModalInitial, setMeetingModalInitial] = useState<MeetingSummary | null>(null);
  const [meetingModalDate, setMeetingModalDate] = useState<Date | null>(null);
  const [meetingModalDraft, setMeetingModalDraft] = useState<{
    title?: string;
    description?: string;
    participantIds?: string[];
    externalAttendeeEmails?: string[];
    durationMinutes?: number;
    recurrence?: MeetingRecurrenceRule | null;
    allowExternalGuests?: boolean;
  } | null>(null);
  const [meetingModalBusy, setMeetingModalBusy] = useState(false);
  const [reschedulingMeetingId, setReschedulingMeetingId] = useState<string | null>(null);

  const activeCallRef = useRef(activeCall);
  const incomingCallRef = useRef(incomingCall);
  incomingCallRef.current = incomingCall;
  const isCallMinimizedRef = useRef(isCallMinimized);
  const selectedConversationIdRef = useRef(selectedConversationId);
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const meetingsRef = useRef(meetings);
  meetingsRef.current = meetings;
  const shownMissedCallToastIdsRef = useRef<Set<string>>(new Set());
  const deletedMeetingToastIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!workspaceError) return;
    pushToast({
      tone: "error",
      title: "Ошибка",
      message: workspaceError,
      durationMs: 6500,
    });
    setWorkspaceError(null);
  }, [workspaceError, pushToast]);

  const effectiveNavRef = useRef<NavSection>("chats");
  const soundEnabledRef = useRef(soundEnabled);
  const countedNotifyMsgIdsRef = useRef<Set<string>>(new Set());
  const pendingNotifyByConvRef = useRef<
    Map<
      string,
      {
        messageId: string;
        senderName: string;
        content: string;
        createdAt: string;
        expiresAt: number;
      }
    >
  >(new Map());
  const skipAutoReadConvIdRef = useRef<string | null>(null);

  useEffect(() => {
    isCallMinimizedRef.current = isCallMinimized;
  }, [isCallMinimized]);

  useEffect(() => {
    activeCallRef.current = activeCall;
    if (!activeCall) {
      setIsCallMinimized(false);
    }
    if (activeCall) {
      if (activeCall.directCallId) {
        saveActiveCallRecovery({
          kind: "direct_call",
          callId: activeCall.directCallId,
          meetingId: activeCall.session.meeting.id,
          mediaConfig: activeCall.mediaConfig,
        });
      } else if (activeCall.session.participant.isExternal) {
        saveActiveCallRecovery({
          kind: "guest_meeting",
          meetingId: activeCall.session.meeting.id,
          guestChatToken: activeCall.session.chatToken,
          mediaConfig: activeCall.mediaConfig,
        });
      } else {
        saveActiveCallRecovery({
          kind: "meeting",
          meetingId: activeCall.session.meeting.id,
          mediaConfig: activeCall.mediaConfig,
        });
      }
    }
  }, [activeCall]);

  // Авто-восстановление активного звонка/встречи после перезагрузки мобильной вкладки (iOS Safari / Android Chrome)
  const callRecoveryAttemptedRef = useRef(false);
  useEffect(() => {
    if (callRecoveryAttemptedRef.current || activeCallRef.current) return;
    const saved = loadActiveCallRecovery();
    if (!saved) {
      callRecoveryAttemptedRef.current = true;
      return;
    }

    if (saved.kind === "guest_meeting") {
      if (!saved.guestChatToken) {
        clearActiveCallRecovery();
        callRecoveryAttemptedRef.current = true;
        return;
      }
      callRecoveryAttemptedRef.current = true;
      void api
        .rejoinMeetingAsGuest(saved.guestChatToken, saved.meetingId, { timeoutMs: 10_000 })
        .then((session) => {
          if (!activeCallRef.current) {
            setActiveCall({ session, mediaConfig: saved.mediaConfig });
          }
        })
        .catch(() => {
          clearActiveCallRecovery();
        });
      return;
    }

    // Для авторизованного пользователя ждём загрузки user + token
    if (!token || !user) return;
    callRecoveryAttemptedRef.current = true;

    if (saved.kind === "direct_call" && saved.callId) {
      const callId = saved.callId;
      void api
        .rejoinDirectCall(token, callId, { timeoutMs: 10_000 })
        .then((res) => {
          if (!activeCallRef.current) {
            setActiveCall({
              session: res.session,
              mediaConfig: saved.mediaConfig,
              directCallId: callId,
              directCallRinging: res.status === "ringing",
            });
          }
        })
        .catch(() => {
          clearActiveCallRecovery();
        });
    } else if (saved.kind === "meeting") {
      void api
        .joinMeeting(token, saved.meetingId, { timeoutMs: 10_000 })
        .then((session) => {
          if (!activeCallRef.current) {
            setActiveCall({ session, mediaConfig: saved.mediaConfig });
          }
        })
        .catch(() => {
          clearActiveCallRecovery();
        });
    }
  }, [token, user]);

  useEffect(() => {
    selectedConversationIdRef.current = selectedConversationId;
  }, [selectedConversationId]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const isExternalUser = user?.role === "guest";
  const effectiveNav: NavSection = isExternalUser
    ? "chats"
    : activeNav === "admin" && user?.role !== "admin"
      ? "chats"
      : activeNav;

  useEffect(() => {
    effectiveNavRef.current = effectiveNav;
  }, [effectiveNav]);

  useEffect(() => {
    if (isExternalUser && activeNav !== "chats") {
      setActiveNav("chats");
    }
  }, [isExternalUser, activeNav]);

  const messengerConversations = useMemo(
    () =>
      conversations.filter((c) => {
        if (c.type === "meeting") return false;
        if (isExternalUser && c.type === "channel") return false;
        return true;
      }),
    [conversations, isExternalUser],
  );

  const activeFolder = useMemo(
    () => (activeFolderId === "all" ? null : chatFolders.find((f) => f.id === activeFolderId) ?? null),
    [activeFolderId, chatFolders],
  );

  useEffect(() => {
    if (activeFolderId !== "all" && !chatFolders.some((f) => f.id === activeFolderId)) {
      setActiveFolderId("all");
    }
  }, [activeFolderId, chatFolders]);

  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const folder of chatFolders) {
      counts.set(
        folder.id,
        messengerConversations.filter((c) => doesConversationMatchFolder(c, folder)).length,
      );
    }
    return counts;
  }, [chatFolders, messengerConversations]);

  const folderUnreadCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const folder of chatFolders) {
      const sum = messengerConversations
        .filter((c) => doesConversationMatchFolder(c, folder))
        .reduce((acc, c) => acc + (c.unreadCount || 0), 0);
      counts.set(folder.id, sum);
    }
    return counts;
  }, [chatFolders, messengerConversations]);

  const totalUnreadMessages = useMemo(
    () =>
      messengerConversations.reduce((acc, c) => {
        if (c.isArchived) return acc;
        if ((c.unreadCount || 0) > 0) return acc + c.unreadCount;
        if (c.markedUnread) return acc + 1;
        return acc;
      }, 0),
    [messengerConversations],
  );

  const normalizedSidebarSearch = sidebarSearch.trim().toLowerCase();

  const filteredMessengerConversations = useMemo(() => {
    const inFolder = activeFolder
      ? messengerConversations.filter((c) => doesConversationMatchFolder(c, activeFolder))
      : messengerConversations;

    if (!normalizedSidebarSearch) return inFolder;
    return inFolder.filter(
      (c) =>
        c.title.toLowerCase().includes(normalizedSidebarSearch) ||
        formatLastMessageSnippet(c).toLowerCase().includes(normalizedSidebarSearch),
    );
  }, [messengerConversations, activeFolder, normalizedSidebarSearch]);

  const activeInView = useMemo(
    () => filteredMessengerConversations.filter((c) => !c.isArchived),
    [filteredMessengerConversations],
  );

  const archivedInView = useMemo(
    () => filteredMessengerConversations.filter((c) => Boolean(c.isArchived)),
    [filteredMessengerConversations],
  );

  const pinnedInView = useMemo(
    () => activeInView.filter((c) => c.isPinned),
    [activeInView],
  );

  const unpinnedInView = useMemo(
    () => activeInView.filter((c) => !c.isPinned),
    [activeInView],
  );

  useEffect(() => {
    if (pinnedInView.length < 2 && pinReorderMode) {
      setPinReorderMode(false);
    }
  }, [pinnedInView.length, pinReorderMode]);

  useEffect(() => {
    if (!activeBreakoutRoomName) {
      document.title =
        totalUnreadMessages > 0 ? `(${totalUnreadMessages}) LSM.Comms` : "LSM.Comms";
    }
    getDesktopBridge()?.setUnreadCount(totalUnreadMessages);
  }, [activeBreakoutRoomName, totalUnreadMessages]);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.onOpenConversation) return;
    return bridge.onOpenConversation((conversationId) => {
      setActiveNav("chats");
      setActiveFolderId("all");
      setSelectedConversationId(conversationId);
      setMobileDetailOpen(true);
    });
  }, []);

  const isInCall = Boolean(activeCall);
  useEffect(() => {
    if (!isInCall) {
      setActiveBreakoutRoomName(null);
    }
    setWebAutoUpdaterBusy(isInCall);
    getDesktopBridge()?.setCallActive?.(isInCall);
    return () => {
      if (isInCall) {
        setWebAutoUpdaterBusy(false);
        getDesktopBridge()?.setCallActive?.(false);
      }
    };
  }, [isInCall]);

  const hadIncomingCallRef = useRef(false);
  useEffect(() => {
    const hasIncoming = Boolean(incomingCall);
    if (hadIncomingCallRef.current && !hasIncoming) {
      getDesktopBridge()?.dismissIncomingCall?.();
    }
    hadIncomingCallRef.current = hasIncoming;
  }, [incomingCall]);

  const filteredMeetings = useMemo(() => {
    if (!normalizedSidebarSearch) return meetings;
    return meetings.filter(
      (m) =>
        m.title.toLowerCase().includes(normalizedSidebarSearch) ||
        m.inviteSlug.toLowerCase().includes(normalizedSidebarSearch),
    );
  }, [meetings, normalizedSidebarSearch]);

  const selectedConversation = useMemo(() => {
    if (!selectedConversationId) return null;
    return conversations.find((c) => c.id === selectedConversationId) ?? null;
  }, [conversations, selectedConversationId]);
  const selectedConversationUnreadCount = selectedConversation?.unreadCount ?? 0;
  const selectedConversationMarkedUnread = Boolean(selectedConversation?.markedUnread);

  const refreshConversations = useCallback(async (authToken: string) => {
    try {
      const res = await api.listConversations(authToken);
      const now = Date.now();
      setConversations((prev) => {
        const prevMap = new Map(prev.map((item) => [item.id, item]));
        return res.conversations.map((serverConv) => {
          const pending = pendingNotifyByConvRef.current.get(serverConv.id);
          if (!pending) return serverConv;
          if (pending.expiresAt < now) {
            pendingNotifyByConvRef.current.delete(serverConv.id);
            return serverConv;
          }
          const serverLastId = serverConv.lastMessage?.id;
          const serverLastTs = serverConv.lastMessage?.createdAt
            ? Date.parse(serverConv.lastMessage.createdAt)
            : 0;
          const pendingTs = Date.parse(pending.createdAt);
          if (
            serverLastId === pending.messageId ||
            (Number.isFinite(serverLastTs) && Number.isFinite(pendingTs) && serverLastTs >= pendingTs)
          ) {
            pendingNotifyByConvRef.current.delete(serverConv.id);
            return serverConv;
          }
          const prevConv = prevMap.get(serverConv.id);
          return {
            ...serverConv,
            unreadCount: Math.max(serverConv.unreadCount || 0, prevConv?.unreadCount || 0),
            lastMessage: prevConv?.lastMessage ?? serverConv.lastMessage,
          };
        });
      });
    } catch {
      // Ignore transient refresh errors
    }
  }, []);

  const refreshPresences = useCallback(async (authToken: string) => {
    try {
      const res = await api.getUsersPresence(authToken);
      const next: Record<string, UserPresenceDTO> = {};
      for (const p of res.presences) {
        next[p.userId] = p;
      }
      setUserPresences((prev) => ({ ...prev, ...next }));
    } catch {
      // Ignore transient presence errors
    }
  }, []);

  // Load local draft summaries and subscribe to draft edits from MessageComposer
  useEffect(() => {
    if (!user) {
      setDraftSnippets({});
      return;
    }
    setDraftSnippets(loadAllChatDraftSummaries());
    const onDraftChanged = (event: Event) => {
      const detail = (
        event as CustomEvent<{ conversationId?: string; text?: string; hasReply?: boolean }>
      ).detail;
      if (!detail?.conversationId) return;
      const trimmed = (detail.text ?? "").trim();
      setDraftSnippets((prev) => {
        if (!trimmed) {
          if (!(detail.conversationId! in prev)) return prev;
          const next = { ...prev };
          delete next[detail.conversationId!];
          return next;
        }
        if (prev[detail.conversationId!] === trimmed) return prev;
        return { ...prev, [detail.conversationId!]: trimmed };
      });
    };
    window.addEventListener(CHAT_DRAFT_CHANGED_EVENT, onDraftChanged);
    return () => window.removeEventListener(CHAT_DRAFT_CHANGED_EVENT, onDraftChanged);
  }, [user]);

  // Prune stale sidebar typing indicators
  const hasAnyTyping = Object.keys(typingByConv).length > 0;
  useEffect(() => {
    if (!hasAnyTyping) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTypingByConv((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [convId, list] of Object.entries(prev)) {
          const valid = list.filter((entry) => entry.expiresAt > now);
          if (valid.length !== list.length) changed = true;
          if (valid.length > 0) {
            next[convId] = valid;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasAnyTyping]);

  // Close open popovers on outside click or Escape
  useEffect(() => {
    const anyOpen =
      Boolean(openConvMenuId) ||
      composeMenuOpen ||
      chatHeaderMenuOpen ||
      railNotificationsOpen ||
      railProfileOpen;
    if (!anyOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-conv-menu-root]") || target?.closest("[data-ui-popover-root]")) {
        return;
      }
      setOpenConvMenuId(null);
      setComposeMenuOpen(false);
      setChatHeaderMenuOpen(false);
      setRailNotificationsOpen(false);
      setRailProfileOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenConvMenuId(null);
        setComposeMenuOpen(false);
        setChatHeaderMenuOpen(false);
        setRailNotificationsOpen(false);
        setRailProfileOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    openConvMenuId,
    composeMenuOpen,
    chatHeaderMenuOpen,
    railNotificationsOpen,
    railProfileOpen,
  ]);

  const refreshChatFolders = useCallback(async (authToken: string) => {
    try {
      const res = await api.listChatFolders(authToken);
      setChatFolders(res.folders);
    } catch {
      // Ignore transient refresh errors
    }
  }, []);

  const refreshMeetings = useCallback(async (authToken: string) => {
    try {
      const res = await api.listMeetings(authToken);
      setMeetings(res.meetings);
      setSelectedMeeting((prev) => {
        if (!prev) return res.meetings[0] ?? null;
        return res.meetings.find((m) => m.id === prev.id) ?? res.meetings[0] ?? null;
      });
    } catch {
      // Ignore transient refresh errors
    }
  }, []);

  const refreshCalendar = useCallback(
    async (
      authToken: string,
      anchor: Date,
      viewMode: CalendarViewMode,
      scope: CalendarScope,
      includeInstant = false,
    ) => {
      const { from, to } = getCalendarQueryRange(anchor, viewMode);
      setCalendarLoading(true);
      try {
        const res = await api.listCalendarEvents(authToken, {
          from: from.toISOString(),
          to: to.toISOString(),
          scope,
          includeInstant,
        });
        setCalendarEvents(res.events);
        setExternalCalendarEvents(res.externalEvents ?? []);
        setSelectedCalendarEvent((prev) => {
          if (!prev) return null;
          return (
            res.events.find((e) => e.occurrenceId === prev.occurrenceId) ??
            res.events.find((e) => e.meetingId === prev.meetingId) ??
            null
          );
        });
        setSelectedExternalEvent((prev) => {
          if (!prev) return null;
          return (res.externalEvents ?? []).find((e) => e.id === prev.id) ?? null;
        });
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось загрузить события календаря",
        );
      } finally {
        setCalendarLoading(false);
      }
    },
    [],
  );

  const refreshExchangeAccount = useCallback(async (authToken: string) => {
    try {
      const res = await api.getExchangeAccount(authToken);
      setExchangeAccount(res.account);
      if (res.account?.status === "connected" && effectiveNavRef.current !== "mail") {
        void api
          .listExchangeMail(authToken, { folder: "inbox" })
          .then((mailRes) => {
            setUnreadInboxCount(mailRes.unreadInboxCount);
          })
          .catch(() => {});
      }
    } catch {
      // Ignore transient errors
    }
  }, []);

  const refreshNotifications = useCallback(async (authToken: string) => {
    setNotificationsLoading(true);
    try {
      const res = await api.getNotifications(authToken);
      notificationsRef.current = res.items;
      setNotifications(res.items);
      setUnreadNotificationsCount(res.unreadCount);
    } catch {
      // Ignore transient errors
    } finally {
      setNotificationsLoading(false);
    }
  }, []);

  const refreshMail = useCallback(
    async (authToken: string, folder: ExchangeMailFolder, q?: string) => {
      setMailLoading(true);
      try {
        const [res, foldersRes] = await Promise.all([
          api.listExchangeMail(authToken, { folder, q }),
          api.listExchangeMailFolders(authToken).catch(() => null),
        ]);
        setMailMessages(res.messages);
        setUnreadInboxCount(res.unreadInboxCount);
        if (foldersRes) {
          setMailFolders(foldersRes.folders);
        }
        setSelectedMailMessage((prev) => {
          if (!prev) return null;
          return res.messages.find((m) => m.id === prev.id) ?? prev;
        });
      } catch {
        // Ignore transient errors
      } finally {
        setMailLoading(false);
      }
    },
    [],
  );

  const mailRefreshArgsRef = useRef({ folder: mailFolder, search: mailSearch });
  useEffect(() => {
    mailRefreshArgsRef.current = { folder: mailFolder, search: mailSearch };
  }, [mailFolder, mailSearch]);

  const calendarRefreshArgsRef = useRef({
    anchorDate: calendarAnchorDate,
    viewMode: calendarViewMode,
    scope: calendarScope,
    includeInstant: calendarIncludeInstant,
  });

  useEffect(() => {
    calendarRefreshArgsRef.current = {
      anchorDate: calendarAnchorDate,
      viewMode: calendarViewMode,
      scope: calendarScope,
      includeInstant: calendarIncludeInstant,
    };
  }, [calendarAnchorDate, calendarViewMode, calendarScope, calendarIncludeInstant]);

  const refreshMembers = useCallback(async (authToken: string, conversationId: string) => {
    try {
      const res = await api.listConversationMembers(authToken, conversationId);
      setSelectedMembers(res.members);
    } catch {
      setSelectedMembers([]);
    }
  }, []);

  const loadDirectoryUsers = useCallback(
    async (authToken: string, opts?: { q?: string; tag?: string }) => {
      setContactsLoading(true);
      try {
        const res = await api.listUsers(authToken, opts);
        setDirectoryUsers(res.users);
        setAvailableTags(res.availableTags);
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось загрузить список пользователей",
        );
      } finally {
        setContactsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    api
      .getAuthProviders()
      .then((res) => setOidcEnabled(res.oidc))
      .catch(() => {});
  }, []);

  // External 1-on-1 invite lookup (/chat-invite/:token)
  useEffect(() => {
    if (!externalInviteToken || user) {
      setInviteInfo(null);
      setInviteError(null);
      setInviteLoading(false);
      return;
    }
    let active = true;
    setInviteLoading(true);
    setInviteError(null);
    api
      .getExternalInvite(externalInviteToken)
      .then((res) => {
        if (active) setInviteInfo(res);
      })
      .catch((err) => {
        if (active) {
          setInviteInfo(null);
          setInviteError(
            err instanceof Error ? err.message : "Приглашение не найдено или недействительно",
          );
        }
      })
      .finally(() => {
        if (active) setInviteLoading(false);
      });

    return () => {
      active = false;
    };
  }, [externalInviteToken, user]);

  useEffect(() => {
    if (!guestSlug) {
      setGuestMeetingInfo(null);
      setGuestError(null);
      setGuestLoading(false);
      return;
    }
    let active = true;
    setGuestLoading(true);
    setGuestError(null);
    api
      .getPublicMeeting(guestSlug)
      .then((res) => {
        if (active) setGuestMeetingInfo(res.meeting);
      })
      .catch((err) => {
        if (active) {
          setGuestMeetingInfo(null);
          setGuestError(err instanceof Error ? err.message : "Встреча не найдена");
        }
      })
      .finally(() => {
        if (active) setGuestLoading(false);
      });

    return () => {
      active = false;
    };
  }, [guestSlug]);

  const mobileDetailOpenRef = useRef(mobileDetailOpen);
  mobileDetailOpenRef.current = mobileDetailOpen;
  const mailSelectReqIdRef = useRef(0);

  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    let active = true;
    api
      .me(token)
      .then((res) => {
        if (active) setUser(res.user);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
          setToken(null);
        }
      });
    return () => {
      active = false;
    };
  }, [token]);

  // Initial data load after authentication
  useEffect(() => {
    if (!token || !userId || !userRole) return;
    void refreshConversations(token);
    void refreshChatFolders(token);
    void refreshPresences(token);
    void refreshNotifications(token);

    if (userRole !== "guest") {
      void loadDirectoryUsers(token);
      void refreshMeetings(token);
      void refreshExchangeAccount(token);
    }
  }, [
    token,
    userId,
    userRole,
    refreshConversations,
    refreshChatFolders,
    refreshPresences,
    refreshNotifications,
    loadDirectoryUsers,
    refreshMeetings,
    refreshExchangeAccount,
  ]);

  // Exchange Mail list sync when Mail tab or filters change
  useEffect(() => {
    if (!token || !user || user.role === "guest" || effectiveNav !== "mail") return;
    if (directoryUsers.length === 0) {
      void loadDirectoryUsers(token);
    }
    if (!exchangeAccount || exchangeAccount.status === "disconnected") return;
    const trimmed = mailSearch.trim();
    const delayMs = trimmed ? 200 : 0;
    const timer = window.setTimeout(() => {
      void refreshMail(token, mailFolder, trimmed || undefined);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [
    token,
    user,
    effectiveNav,
    exchangeAccount,
    mailFolder,
    mailSearch,
    refreshMail,
    directoryUsers.length,
    loadDirectoryUsers,
  ]);

  // Restore last non-assistant calendar view mode when re-entering Calendar tab
  const prevEffectiveNavRef = useRef<NavSection>(effectiveNav);
  useEffect(() => {
    const prevNav = prevEffectiveNavRef.current;
    prevEffectiveNavRef.current = effectiveNav;
    if (effectiveNav === "calendar" && prevNav !== "calendar") {
      setCalendarViewMode((prev) =>
        prev === "assistant" ? loadSavedCalendarViewMode() : prev,
      );
    }
  }, [effectiveNav]);

  // Calendar events sync when Calendar tab is active or range/scope changes
  useEffect(() => {
    if (!token || !user || user.role === "guest" || effectiveNav !== "calendar") return;
    void refreshCalendar(
      token,
      calendarAnchorDate,
      calendarViewMode,
      calendarScope,
      calendarIncludeInstant,
    );
  }, [
    token,
    user,
    effectiveNav,
    calendarAnchorDate,
    calendarViewMode,
    calendarScope,
    calendarIncludeInstant,
    refreshCalendar,
  ]);

  // Contacts directory filter sync (debounced on search, immediate on tag/tab switch)
  useEffect(() => {
    if (!token || !user || user.role === "guest" || effectiveNav !== "contacts") return;
    const trimmed = contactsSearch.trim();
    const delayMs = trimmed ? 200 : 0;
    const timer = window.setTimeout(() => {
      void loadDirectoryUsers(token, {
        q: trimmed || undefined,
        tag: contactsTagFilter ?? undefined,
      });
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [token, user, effectiveNav, contactsSearch, contactsTagFilter, loadDirectoryUsers]);

  // Auto-select first conversation in active nav tab if nothing valid is selected
  useEffect(() => {
    if (effectiveNav === "chats") {
      const currentValid = messengerConversations.some((c) => c.id === selectedConversationId);
      const preferred =
        messengerConversations.find((c) => !c.isArchived) ?? messengerConversations[0];
      if (!currentValid && preferred) {
        setSelectedConversationId(preferred.id);
      }
    }
  }, [effectiveNav, messengerConversations, selectedConversationId]);

  // Clear temporary "skip auto-read" guard once user switches away from that conversation
  useEffect(() => {
    if (
      skipAutoReadConvIdRef.current &&
      skipAutoReadConvIdRef.current !== selectedConversationId
    ) {
      skipAutoReadConvIdRef.current = null;
    }
  }, [selectedConversationId]);

  // Subscribe to conversation rooms so sidebar shows live typing updates
  const retainedRoomKey = useMemo(() => {
    const ids = messengerConversations.slice(0, 50).map((c) => c.id);
    if (selectedConversationId && !ids.includes(selectedConversationId)) {
      ids.push(selectedConversationId);
    }
    ids.sort();
    return ids.join(",");
  }, [messengerConversations, selectedConversationId]);

  useEffect(() => {
    if (!token || !user || !retainedRoomKey) return;
    const { socket, release } = acquireSharedSocket(token);
    const ids = retainedRoomKey.split(",").filter(Boolean);
    const releases = ids.map((id) =>
      retainSharedRoom(socket, "conversation:join", "conversation:leave", id),
    );
    return () => {
      for (const rel of releases) rel();
      release();
    };
  }, [token, user, retainedRoomKey]);

  // Load members for selected conversation
  useEffect(() => {
    if (!token || !user || !selectedConversationId) {
      setSelectedMembers([]);
      return;
    }
    void refreshMembers(token, selectedConversationId);
  }, [token, user, selectedConversationId, refreshMembers]);

  // Mark active conversation as read when opened or when window regains focus
  useEffect(() => {
    if (
      !token ||
      !user ||
      effectiveNav !== "chats" ||
      !selectedConversationId ||
      (selectedConversationUnreadCount <= 0 && !selectedConversationMarkedUnread) ||
      skipAutoReadConvIdRef.current === selectedConversationId ||
      (activeCall && !isCallMinimized)
    )
      return;
    const isMobileViewport =
      typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
    if (isMobileViewport && !mobileDetailOpen) return;

    const markNow = () => {
      if (document.hidden || (activeCallRef.current && !isCallMinimizedRef.current)) return;
      if (skipAutoReadConvIdRef.current === selectedConversationId) return;
      const conv = conversationsRef.current.find((c) => c.id === selectedConversationId);
      if (!conv || (!conv.unreadCount && !conv.markedUnread)) return;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === selectedConversationId ? { ...c, unreadCount: 0, markedUnread: false } : c,
        ),
      );
      void api.markConversationRead(token, selectedConversationId).catch(() => {});
    };

    markNow();
    const onVisChange = () => {
      if (!document.hidden) markNow();
    };
    document.addEventListener("visibilitychange", onVisChange);
    return () => document.removeEventListener("visibilitychange", onVisChange);
  }, [
    token,
    user,
    effectiveNav,
    selectedConversationId,
    selectedConversationUnreadCount,
    selectedConversationMarkedUnread,
    activeCall,
    isCallMinimized,
    mobileDetailOpen,
  ]);

  // PWA Service Worker registration & install prompt
  useEffect(() => {
    void registerAppServiceWorker();

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(
        e as Event & {
          prompt: () => Promise<void>;
          userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
        },
      );
    };
    const onAppInstalled = () => {
      setDeferredInstallPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  // Sync existing Web Push subscription & handle push notification deep-links
  useEffect(() => {
    if (!token || !user) return;
    void syncExistingPushSubscription(token);

    const handleDeepLinkParams = async (params: URLSearchParams) => {
      const openChat = params.get("openChat");
      const openSection = params.get("openSection");
      const openCall = params.get("openCall");
      const callAction = params.get("callAction");

      if (openChat) {
        setActiveNav("chats");
        setSelectedConversationId(openChat);
        setMobileDetailOpen(true);
      } else if (openSection === "mail" && user.role !== "guest") {
        setActiveNav("mail");
        setMobileDetailOpen(false);
      } else if (openCall) {
        if (callAction === "decline") {
          await api.declineCall(token, openCall).catch(() => {});
          setIncomingCall((prev) => (prev?.callId === openCall ? null : prev));
        } else if (callAction === "accept") {
          try {
            const res = await api.acceptCall(token, openCall);
            const mediaConfig = { ...loadSavedMediaConfig() };
            const isDirectCall = res.callKind !== "meeting";
            setIncomingCall(null);
            setActiveCall({
              session: res.session,
              mediaConfig,
              directCallId: isDirectCall ? openCall : undefined,
              directCallRinging: false,
            });
          } catch (err) {
            setWorkspaceError(
              err instanceof Error ? err.message : "Звонок уже завершён или недоступен",
            );
          }
        } else {
          // Просто открыть — подтягиваем список активных звонков
          const activeRes = await api.listActiveCalls(token).catch(() => null);
          const matched = activeRes?.incomingCalls.find((c) => c.callId === openCall);
          if (matched) {
            setIncomingCall({
              callId: matched.callId,
              conversationId: matched.conversationId,
              conversationTitle: matched.conversationTitle,
              callerName: matched.callerName,
              withVideo: matched.withVideo,
              callKind: matched.callKind,
              inviteId: matched.inviteId ?? null,
            });
          } else {
            const convId = params.get("conv");
            if (convId) {
              setActiveNav("chats");
              setSelectedConversationId(convId);
              setMobileDetailOpen(true);
            }
          }
        }
      }
    };

    const initialParams = new URLSearchParams(window.location.search);
    if (
      initialParams.has("openChat") ||
      initialParams.has("openCall") ||
      initialParams.has("openSection")
    ) {
      void handleDeepLinkParams(initialParams).finally(() => {
        const cleanUrl = `${window.location.pathname}${window.location.hash}`;
        window.history.replaceState({}, "", cleanUrl);
      });
    }

    const onSwMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.type !== "LSM_PUSH_NOTIFICATION_CLICK") return;
      if (typeof data.url === "string") {
        try {
          const parsedUrl = new URL(data.url, window.location.origin);
          void handleDeepLinkParams(parsedUrl.searchParams);
        } catch {
          // ignore malformed URL
        }
      }
    };

    navigator.serviceWorker?.addEventListener("message", onSwMessage);
    return () => {
      navigator.serviceWorker?.removeEventListener("message", onSwMessage);
    };
  }, [token, user]);

  // Global user Socket.IO client + active ringing poll + mobile reconnect recovery
  useEffect(() => {
    if (!token || !userId || !userRole) return;
    let active = true;

    const syncIncomingCalls = () => {
      api
        .listActiveCalls(token)
        .then((res) => {
          if (!active) return;
          const activeMeetingId = activeCallRef.current?.session.meeting.id;
          const activeDirectId = activeCallRef.current?.directCallId;
          const first = res.incomingCalls.find(
            (c) => c.callId !== activeMeetingId && c.callId !== activeDirectId,
          );
          if (first) {
            const isCallWaiting = Boolean(activeCallRef.current);
            if (incomingCallRef.current?.callId !== first.callId) {
              getDesktopBridge()?.notifyIncomingCall({
                callId: first.callId,
                callerName: first.callerName,
                withVideo: first.withVideo,
                callKind: first.callKind,
                conversationTitle: first.conversationTitle,
              });
            }
            setIncomingCall({
              callId: first.callId,
              conversationId: first.conversationId,
              conversationTitle: first.conversationTitle,
              callerName: first.callerName,
              callerAvatarUrl: first.callerAvatarUrl ?? null,
              withVideo: first.withVideo,
              callKind: first.callKind,
              inviteId: first.inviteId ?? null,
              isCallWaiting,
            });
          } else {
            setIncomingCall(null);
          }
        })
        .catch(() => {});
    };

    syncIncomingCalls();

    const { socket, release } = acquireSharedSocket(token);
    setSocketConnected(socket.connected);
    if (socket.connected) {
      void refreshPresences(token);
    }

    let convRefreshTimer: number | null = null;
    let meetingRefreshTimer: number | null = null;

    const scheduleConversationsRefresh = () => {
      if (!active) return;
      if (convRefreshTimer !== null) {
        window.clearTimeout(convRefreshTimer);
      }
      convRefreshTimer = window.setTimeout(() => {
        convRefreshTimer = null;
        if (active) {
          void refreshConversations(token);
        }
      }, 150);
    };

    const scheduleMeetingsAndCalendarRefresh = () => {
      if (!active || userRole === "guest") return;
      if (meetingRefreshTimer !== null) {
        window.clearTimeout(meetingRefreshTimer);
      }
      meetingRefreshTimer = window.setTimeout(() => {
        meetingRefreshTimer = null;
        if (!active) return;
        void refreshMeetings(token);
        if (effectiveNavRef.current === "calendar") {
          const { anchorDate, viewMode, scope, includeInstant } = calendarRefreshArgsRef.current;
          void refreshCalendar(token, anchorDate, viewMode, scope, includeInstant);
        }
      }, 150);
    };

    const onConnect = () => {
      if (!active) return;
      setSocketConnected(true);
      syncIncomingCalls();
      void refreshConversations(token);
      void refreshPresences(token);
      void refreshNotifications(token);
    };

    const onDisconnect = () => {
      if (!active) return;
      setSocketConnected(false);
    };

    const onConversationUpdated: ServerToClientEvents["conversation:updated"] = () => {
      if (!active) return;
      scheduleConversationsRefresh();
    };

    const onConversationMembersUpdated = (payload: { conversationId?: string }) => {
      if (!active) return;
      scheduleConversationsRefresh();
      if (
        payload?.conversationId &&
        payload.conversationId === selectedConversationIdRef.current
      ) {
        void refreshMembers(token, payload.conversationId);
      }
    };

    const onPresenceUpdate: ServerToClientEvents["presence:update"] = (payload) => {
      if (!active || !payload?.userId) return;
      setUserPresences((prev) => ({
        ...prev,
        [payload.userId]: payload,
      }));
    };

    const onUserProfileUpdated: ServerToClientEvents["user:profile_updated"] = (updatedUser) => {
      if (!active || !updatedUser?.id) return;
      setUser((prev) => (prev && prev.id === updatedUser.id ? updatedUser : prev));
      setDirectoryUsers((prev) =>
        prev.map((u) => (u.id === updatedUser.id ? updatedUser : u)),
      );
      setConversations((prev) =>
        prev.map((c) => {
          if (c.type === "dm" && (c.peerUser?.id === updatedUser.id || c.peerUserId === updatedUser.id)) {
            return {
              ...c,
              title: updatedUser.displayName,
              peerUser: updatedUser,
            };
          }
          return c;
        }),
      );
      setSelectedMembers((prev) =>
        prev.map((m) =>
          m.userId === updatedUser.id
            ? {
                ...m,
                displayName: updatedUser.displayName,
                fullName: updatedUser.fullName,
                avatarUrl: updatedUser.avatarUrl,
                jobTitle: updatedUser.jobTitle,
                statusText: updatedUser.statusText,
                statusEmoji: updatedUser.statusEmoji,
              }
            : m,
        ),
      );
      setViewingProfileUser((prev) => (prev && prev.id === updatedUser.id ? updatedUser : prev));
    };

    const onConversationTyping: ServerToClientEvents["conversation:typing"] = (payload) => {
      if (!active || !payload?.conversationId || payload.userId === userId) return;
      setTypingByConv((prev) => {
        const existing = prev[payload.conversationId] ?? [];
        const filtered = existing.filter((entry) => entry.userId !== payload.userId);
        if (!payload.isTyping) {
          if (filtered.length === existing.length) return prev;
          if (filtered.length === 0) {
            const next = { ...prev };
            delete next[payload.conversationId];
            return next;
          }
          return { ...prev, [payload.conversationId]: filtered };
        }
        return {
          ...prev,
          [payload.conversationId]: [
            ...filtered,
            {
              userId: payload.userId,
              displayName: payload.displayName,
              expiresAt: Date.now() + 6500,
            },
          ],
        };
      });
    };

    const onConversationRead: ServerToClientEvents["conversation:read"] = (payload) => {
      if (!active || !payload?.conversationId || payload.userId === userId) return;
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== payload.conversationId) return c;
          if (c.peerUserId && payload.userId !== c.peerUserId) return c;
          const prevTs = c.peerLastReadAt ? Date.parse(c.peerLastReadAt) : 0;
          const nextTs = Date.parse(payload.lastReadAt);
          if (Number.isFinite(prevTs) && Number.isFinite(nextTs) && nextTs <= prevTs) {
            return c;
          }
          return { ...c, peerLastReadAt: payload.lastReadAt };
        }),
      );
    };

    const onCallIncoming: ServerToClientEvents["call:incoming"] = (payload) => {
      if (!active) return;
      if (
        activeCallRef.current?.session.meeting.id === payload.callId ||
        activeCallRef.current?.directCallId === payload.callId
      ) {
        return;
      }
      const isCallWaiting = Boolean(activeCallRef.current);
      getDesktopBridge()?.notifyIncomingCall({
        callId: payload.callId,
        callerName: payload.callerName,
        withVideo: payload.withVideo,
        callKind: payload.callKind,
        conversationTitle: payload.conversationTitle,
      });
      setIncomingCall({
        callId: payload.callId,
        conversationId: payload.conversationId,
        conversationTitle: payload.conversationTitle,
        callerName: payload.callerName,
        callerAvatarUrl: payload.callerAvatarUrl ?? null,
        withVideo: payload.withVideo,
        callKind: payload.callKind,
        inviteId: payload.inviteId ?? null,
        isCallWaiting,
      });
    };

    const onCallAnsweredElsewhere: ServerToClientEvents["call:answered_elsewhere"] = (
      payload,
    ) => {
      if (!active) return;
      setIncomingCall((prev) => (prev?.callId === payload.callId ? null : prev));
    };

    const onCallAccepted: ServerToClientEvents["call:accepted"] = (payload) => {
      if (!active) return;
      setActiveCall((prev) =>
        prev?.directCallId === payload.callId ? { ...prev, directCallRinging: false } : prev,
      );
    };

    const onCallEnded: ServerToClientEvents["call:ended"] = (payload) => {
      if (!active) return;
      const endedIncoming =
        incomingCallRef.current?.callId === payload.callId ? incomingCallRef.current : null;
      const endedActiveDirect =
        activeCallRef.current?.directCallId === payload.callId ? activeCallRef.current : null;

      setIncomingCall((prev) => (prev?.callId === payload.callId ? null : prev));
      setActiveCall((prev) => {
        if (prev?.directCallId === payload.callId) {
          clearActiveCallRecovery();
          if (payload.reason === "declined") {
            pushToast({
              tone: "warning",
              title: "Вызов отклонён",
              message: "Собеседник отклонил входящий звонок",
              durationMs: 7500,
            });
          } else if (payload.reason === "missed") {
            if (soundEnabledRef.current) {
              playNotificationChime("missed");
            }
            const convId = prev.session.meeting.conversationId;
            pushToast({
              id: `missed-caller-${payload.callId}`,
              tone: "warning",
              title: "Абонент не ответил",
              message: "Собеседник не успел ответить на звонок",
              durationMs: 8500,
              action: convId
                ? {
                    label: "Перезвонить",
                    onClick: () => {
                      void handleStartDirectCallRef.current(convId);
                    },
                  }
                : undefined,
            });
          }
          return null;
        }
        return prev;
      });

      if (!endedActiveDirect && payload.reason === "missed" && endedIncoming) {
        if (!shownMissedCallToastIdsRef.current.has(payload.callId)) {
          shownMissedCallToastIdsRef.current.add(payload.callId);
          if (soundEnabledRef.current) {
            playNotificationChime("missed");
          }
          const convId = endedIncoming.conversationId;
          pushToast({
            id: `missed-callee-${payload.callId}`,
            tone: "warning",
            title: "Пропущенный звонок",
            message: `${endedIncoming.callerName} — ${endedIncoming.conversationTitle}`,
            durationMs: 9000,
            action: convId
              ? {
                  label: "Перезвонить",
                  onClick: () => {
                    void handleStartDirectCallRef.current(convId);
                  },
                }
              : undefined,
          });
        }
      }

      scheduleConversationsRefresh();
    };

    const onFoldersUpdated: ServerToClientEvents["folders:updated"] = () => {
      if (!active) return;
      void refreshChatFolders(token);
    };

    const onMessageNotify: ServerToClientEvents["conversation:message_notify"] = (payload) => {
      if (!active) return;

      // Clear typing badge for sender immediately upon message arrival
      if (payload.senderId) {
        const senderId = payload.senderId;
        setTypingByConv((prev) => {
          const list = prev[payload.conversationId];
          if (!list || list.length === 0) return prev;
          const remaining = list.filter((entry) => entry.userId !== senderId);
          if (remaining.length === list.length) return prev;
          if (remaining.length === 0) {
            const next = { ...prev };
            delete next[payload.conversationId];
            return next;
          }
          return { ...prev, [payload.conversationId]: remaining };
        });
      }

      if (payload.senderId && payload.senderId === userId) {
        return;
      }

      const isMobileViewport =
        typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
      const isViewingThisConv =
        effectiveNavRef.current === "chats" &&
        selectedConversationIdRef.current === payload.conversationId &&
        !document.hidden &&
        (!activeCallRef.current || isCallMinimizedRef.current) &&
        (!isMobileViewport || mobileDetailOpenRef.current);

      if (isViewingThisConv) {
        if (payload.messageId) {
          countedNotifyMsgIdsRef.current.add(payload.messageId);
          if (countedNotifyMsgIdsRef.current.size > 200) {
            const firstKey = countedNotifyMsgIdsRef.current.values().next().value;
            if (firstKey) countedNotifyMsgIdsRef.current.delete(firstKey);
          }
        }
        setConversations((prev) =>
          prev.map((c) =>
            c.id === payload.conversationId
              ? {
                  ...c,
                  unreadCount: 0,
                  markedUnread: false,
                  lastMessage: {
                    id: payload.messageId,
                    senderName: payload.senderName,
                    content: payload.preview,
                    type: c.lastMessage?.id === payload.messageId ? c.lastMessage.type : "text",
                    createdAt: payload.createdAt,
                  },
                }
              : c,
          ),
        );
        void api.markConversationRead(token, payload.conversationId).catch(() => {});
        return;
      }

      if (payload.messageId && countedNotifyMsgIdsRef.current.has(payload.messageId)) {
        return;
      }
      if (payload.messageId) {
        countedNotifyMsgIdsRef.current.add(payload.messageId);
        if (countedNotifyMsgIdsRef.current.size > 200) {
          const firstKey = countedNotifyMsgIdsRef.current.values().next().value;
          if (firstKey) countedNotifyMsgIdsRef.current.delete(firstKey);
        }
        pendingNotifyByConvRef.current.set(payload.conversationId, {
          messageId: payload.messageId,
          senderName: payload.senderName,
          content: payload.preview,
          createdAt: payload.createdAt,
          expiresAt: Date.now() + 8000,
        });
      }

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== payload.conversationId) return c;
          const alreadyHasThisMsg = Boolean(
            payload.messageId && c.lastMessage?.id === payload.messageId,
          );
          return {
            ...c,
            unreadCount: alreadyHasThisMsg ? c.unreadCount || 0 : (c.unreadCount || 0) + 1,
            markedUnread: false,
            lastMessage: alreadyHasThisMsg
              ? c.lastMessage
              : {
                  id: payload.messageId,
                  senderName: payload.senderName,
                  content: payload.preview,
                  type: "text",
                  createdAt: payload.createdAt,
                },
          };
        }),
      );

      const targetConv = conversationsRef.current.find((c) => c.id === payload.conversationId);
      if (isConversationMuted(targetConv)) {
        return;
      }

      if (soundEnabledRef.current) {
        playNotificationChime("message");
      }

      const toastId = payload.messageId || `${payload.conversationId}-${Date.now()}`;
      setMessageToasts((prev) => {
        const next = [
          ...prev.filter((t) => t.id !== toastId),
          {
            id: toastId,
            conversationId: payload.conversationId,
            conversationTitle: payload.conversationTitle,
            senderName: payload.senderName,
            preview: payload.preview,
            createdAt: payload.createdAt,
          },
        ];
        return next.slice(-3);
      });

      const title =
        payload.conversationType === "dm"
          ? payload.senderName
          : `${payload.conversationTitle} · ${payload.senderName}`;
      getDesktopBridge()?.notifyMessage({
        title,
        body: payload.preview,
        conversationId: payload.conversationId,
      });

      if (
        !getDesktopBridge() &&
        document.hidden &&
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          const notif = new Notification(title, {
            body: payload.preview,
            tag: `chat-${payload.conversationId}`,
          });
          notif.onclick = () => {
            window.focus();
            setActiveNav("chats");
            setActiveFolderId("all");
            setSelectedConversationId(payload.conversationId);
            setMobileDetailOpen(true);
            notif.close();
          };
        } catch {
          // Ignore browser notification errors
        }
      }
    };

    const onMeetingUpdated: ServerToClientEvents["meeting:updated"] = () => {
      scheduleMeetingsAndCalendarRefresh();
    };

    const onMeetingDeleted: ServerToClientEvents["meeting:deleted"] = (payload) => {
      if (!active || userRole === "guest") return;
      const deletedTitle = meetingsRef.current.find((m) => m.id === payload.meetingId)?.title;
      setSelectedCalendarEvent((prev) => (prev?.meetingId === payload.meetingId ? null : prev));
      scheduleMeetingsAndCalendarRefresh();
      if (!deletedMeetingToastIdsRef.current.has(payload.meetingId)) {
        deletedMeetingToastIdsRef.current.add(payload.meetingId);
        if (soundEnabledRef.current) {
          playNotificationChime("alert");
        }
        pushToast({
          id: `meeting-deleted-${payload.meetingId}`,
          tone: "warning",
          title: "Встреча отменена",
          message: deletedTitle ? `«${deletedTitle}» удалена организатором` : "Встреча отменена",
          durationMs: 7500,
        });
      }
    };

    const onExchangeUpdated: ServerToClientEvents["exchange:updated"] = (payload) => {
      if (!active || userRole === "guest") return;
      void refreshExchangeAccount(token);
      if (payload.scope === "calendar" || payload.scope === "account") {
        scheduleMeetingsAndCalendarRefresh();
      }
      if (payload.scope === "mail" || payload.scope === "account") {
        if (effectiveNavRef.current === "mail") {
          const { folder, search } = mailRefreshArgsRef.current;
          void refreshMail(token, folder, search.trim() || undefined);
        } else {
          void api
            .listExchangeMail(token, { folder: "inbox" })
            .then((mailRes) => {
              if (active) setUnreadInboxCount(mailRes.unreadInboxCount);
            })
            .catch(() => {});
        }
      }
    };

    const onUserNotification: ServerToClientEvents["user:notification"] = (item) => {
      if (!active || !item?.id) return;
      const alreadyExists = notificationsRef.current.some((n) => n.id === item.id);
      if (!alreadyExists) {
        const nextItems = [item, ...notificationsRef.current].slice(0, 50);
        notificationsRef.current = nextItems;
        setNotifications(nextItems);
        if (!item.readAt) {
          setUnreadNotificationsCount((c) => c + 1);
        }
      }

      const callId =
        typeof item.payload?.callId === "string" ? item.payload.callId : undefined;
      const meetingId =
        typeof item.payload?.meetingId === "string" ? item.payload.meetingId : undefined;
      const conversationId =
        typeof item.payload?.conversationId === "string"
          ? item.payload.conversationId
          : undefined;
      const callerId =
        typeof item.payload?.callerId === "string" ? item.payload.callerId : undefined;

      if (item.type === "missed_call" && callId) {
        if (shownMissedCallToastIdsRef.current.has(callId)) {
          return;
        }
        shownMissedCallToastIdsRef.current.add(callId);
      }

      if (item.type === "meeting_deleted" && meetingId) {
        if (deletedMeetingToastIdsRef.current.has(meetingId)) {
          return;
        }
        deletedMeetingToastIdsRef.current.add(meetingId);
      }

      if (soundEnabledRef.current) {
        const soundProfile: NotificationSoundProfile =
          item.type === "meeting_invited"
            ? "invite"
            : item.type === "missed_call"
              ? "missed"
              : "alert";
        playNotificationChime(soundProfile);
      }

      const tone =
        item.type === "missed_call" || item.type === "meeting_deleted" || item.type === "lobby_request"
          ? "warning"
          : "info";

      pushToast({
        id: `user-notif-${item.id}`,
        tone,
        title: item.title,
        message: item.body,
        durationMs: item.type === "meeting_invited" || item.type === "lobby_request" ? 9500 : 8000,
        action:
          item.type === "meeting_invited" && meetingId
            ? {
                label: "Войти во встречу",
                onClick: () => {
                  void handleJoinMeetingByIdRef.current(meetingId);
                },
              }
            : item.type === "missed_call" && (conversationId || callerId)
              ? {
                  label: "Перезвонить",
                  onClick: () => {
                    void handleCallBackNotificationRef.current({ conversationId, callerId });
                  },
                }
              : item.type === "added_to_conversation" && conversationId
                ? {
                    label: "Перейти к чату",
                    onClick: () => {
                      handleOpenNotificationConversationRef.current(conversationId);
                    },
                  }
                : undefined,
      });

      const isUrgentType =
        item.type === "meeting_invited" ||
        item.type === "missed_call" ||
        item.type === "lobby_request";
      if (isUrgentType) {
        void getDesktopBridge()?.notifyAlert?.({
          title: item.title,
          body: item.body,
          urgency:
            item.type === "missed_call" || item.type === "lobby_request"
              ? "critical"
              : "normal",
          force: false,
        });
      }
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("conversation:updated", onConversationUpdated);
    (socket as Socket).on("conversation:members_updated", onConversationMembersUpdated);
    socket.on("presence:update", onPresenceUpdate);
    socket.on("user:profile_updated", onUserProfileUpdated);
    socket.on("conversation:typing", onConversationTyping);
    socket.on("conversation:read", onConversationRead);
    socket.on("call:incoming", onCallIncoming);
    socket.on("call:answered_elsewhere", onCallAnsweredElsewhere);
    socket.on("call:accepted", onCallAccepted);
    socket.on("call:ended", onCallEnded);
    socket.on("folders:updated", onFoldersUpdated);
    socket.on("conversation:message_notify", onMessageNotify);
    socket.on("meeting:updated", onMeetingUpdated);
    socket.on("meeting:deleted", onMeetingDeleted);
    socket.on("exchange:updated", onExchangeUpdated);
    socket.on("user:notification", onUserNotification);

    const detachLifecycle = attachSocketLifecycleRecovery(socket, () => {
      if (!active) return;
      syncIncomingCalls();
      void refreshConversations(token);
      void refreshPresences(token);
      void refreshNotifications(token);
    });

    return () => {
      active = false;
      if (convRefreshTimer !== null) {
        window.clearTimeout(convRefreshTimer);
        convRefreshTimer = null;
      }
      if (meetingRefreshTimer !== null) {
        window.clearTimeout(meetingRefreshTimer);
        meetingRefreshTimer = null;
      }
      detachLifecycle();
      setSocketConnected(false);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("conversation:updated", onConversationUpdated);
      (socket as Socket).off("conversation:members_updated", onConversationMembersUpdated);
      socket.off("presence:update", onPresenceUpdate);
      socket.off("user:profile_updated", onUserProfileUpdated);
      socket.off("conversation:typing", onConversationTyping);
      socket.off("conversation:read", onConversationRead);
      socket.off("call:incoming", onCallIncoming);
      socket.off("call:answered_elsewhere", onCallAnsweredElsewhere);
      socket.off("call:accepted", onCallAccepted);
      socket.off("call:ended", onCallEnded);
      socket.off("folders:updated", onFoldersUpdated);
      socket.off("conversation:message_notify", onMessageNotify);
      socket.off("meeting:updated", onMeetingUpdated);
      socket.off("meeting:deleted", onMeetingDeleted);
      socket.off("exchange:updated", onExchangeUpdated);
      socket.off("user:notification", onUserNotification);
      release();
    };
  }, [
    token,
    userId,
    userRole,
    pushToast,
    refreshConversations,
    refreshChatFolders,
    refreshPresences,
    refreshNotifications,
    refreshMembers,
    refreshMeetings,
    refreshCalendar,
    refreshExchangeAccount,
    refreshMail,
  ]);

  useEffect(() => {
    if (pendingDashboardTabRef.current) {
      setDashboardTab(pendingDashboardTabRef.current);
      pendingDashboardTabRef.current = null;
    } else {
      setDashboardTab("chat");
    }
  }, [selectedMeeting?.id]);

  useEffect(() => {
    if (!token || !selectedMeeting) {
      setRecordings([]);
      setRecordingsError(null);
      return;
    }
    if (!selectedMeeting.canAccessRecordings) {
      setRecordings([]);
      setRecordingsError("Доступ к записям этой встречи ограничен настройками организатора");
      return;
    }
    let active = true;
    setRecordingsError(null);
    api
      .listRecordings(token, selectedMeeting.id)
      .then((res) => {
        if (active) setRecordings(res.recordings);
      })
      .catch((err) => {
        if (active) {
          setRecordings([]);
          setRecordingsError(err instanceof Error ? err.message : "Не удалось загрузить записи");
        }
      });
    return () => {
      active = false;
    };
  }, [token, selectedMeeting?.id, selectedMeeting?.canAccessRecordings, recordingsRefreshNonce]);

  useEffect(() => {
    if (!token || !selectedMeeting) {
      setTranscripts([]);
      setTranscriptsError(null);
      return;
    }
    if (!selectedMeeting.canAccessTranscript) {
      setTranscripts([]);
      setTranscriptsError("Доступ к транскрибации этой встречи ограничен настройками организатора");
      return;
    }
    let active = true;
    setTranscriptsError(null);
    api
      .listTranscripts(token, selectedMeeting.id)
      .then((res) => {
        if (active) setTranscripts(res.transcripts);
      })
      .catch((err) => {
        if (active) {
          setTranscripts([]);
          setTranscriptsError(
            err instanceof Error ? err.message : "Не удалось загрузить транскрибацию",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [token, selectedMeeting?.id, selectedMeeting?.canAccessTranscript, recordingsRefreshNonce]);

  useEffect(() => {
    if (!lobbyWaiting) return;
    let active = true;

    const socket = createResilientSocket({
      lobbyRequestId: lobbyWaiting.requestId,
      waitingToken: lobbyWaiting.waitingToken,
    });

    let resolved = false;
    socket.on("lobby:admitted", (session) => {
      if (!active || resolved) return;
      resolved = true;
      setActiveCall({ session, mediaConfig: lobbyWaiting.mediaConfig });
      setLobbyWaiting(null);
      setLobbyRejectedReason(null);
    });

    socket.on("lobby:rejected", (payload) => {
      if (!active || resolved) return;
      resolved = true;
      setLobbyRejectedReason(payload.reason || "Организатор отклонил ваш запрос на вход.");
      setLobbyWaiting(null);
    });

    const pollStatus = async () => {
      if (resolved) return;
      try {
        const res = await api.getLobbyStatus(
          lobbyWaiting.meeting.inviteSlug,
          lobbyWaiting.requestId,
          lobbyWaiting.waitingToken,
        );
        if (!active || resolved) return;
        if (res.status === "admitted") {
          resolved = true;
          setActiveCall({ session: res.session, mediaConfig: lobbyWaiting.mediaConfig });
          setLobbyWaiting(null);
          setLobbyRejectedReason(null);
        } else if (res.status === "rejected") {
          resolved = true;
          setLobbyRejectedReason(res.reason || "Организатор отклонил ваш запрос на вход.");
          setLobbyWaiting(null);
        }
      } catch {
        // Ignore transient polling errors
      }
    };

    socket.on("connect", () => {
      void pollStatus();
    });

    const intervalId = window.setInterval(() => {
      if (!socket.connected) {
        void pollStatus();
      }
    }, 2500);

    const detachLifecycle = attachSocketLifecycleRecovery(socket, () => {
      void pollStatus();
    });

    return () => {
      active = false;
      detachLifecycle();
      window.clearInterval(intervalId);
      socket.disconnect();
    };
  }, [lobbyWaiting]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (authMode === "register" && password !== confirmPassword) {
      setAuthError("Пароли не совпадают");
      return;
    }
    try {
      const res =
        authMode === "register"
          ? await api.register({ email, password, displayName })
          : await api.login({ email, password });

      localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
      setToken(res.token);
      setUser(res.user);
      setConfirmPassword("");
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Ошибка авторизации");
    }
  }

  async function handleAcceptExternalInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!externalInviteToken || acceptingInvite) return;
    if (invitePassword !== inviteConfirmPassword) {
      setInviteError("Пароли не совпадают");
      return;
    }
    setAcceptingInvite(true);
    setInviteError(null);
    try {
      const res = await api.acceptExternalInvite(externalInviteToken, {
        displayName: inviteDisplayName.trim(),
        email: inviteEmail.trim(),
        password: invitePassword,
      });
      localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
      window.history.replaceState(null, "", "/");
      setExternalInviteToken(null);
      setInviteConfirmPassword("");
      setToken(res.token);
      setUser(res.user);
      setActiveNav("chats");
      setConversations((prev) => [
        res.conversation,
        ...prev.filter((c) => c.id !== res.conversation.id),
      ]);
      setSelectedConversationId(res.conversation.id);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : "Не удалось принять приглашение");
    } finally {
      setAcceptingInvite(false);
    }
  }

  async function handleGuestPreJoinJoin(
    mediaConfig: PreJoinMediaConfig,
    guestDisplayName?: string,
  ) {
    const trimmed = guestDisplayName?.trim() ?? "";
    if (!guestSlug || !trimmed) return;
    setJoiningGuest(true);
    setGuestError(null);
    setLobbyRejectedReason(null);
    try {
      saveMediaConfig(mediaConfig);
      const res = await api.joinMeetingAsGuest(guestSlug, trimmed);
      if (isLobbyWaitingResponse(res)) {
        setLobbyWaiting({
          requestId: res.requestId,
          waitingToken: res.waitingToken,
          meeting: res.meeting,
          mediaConfig,
        });
      } else {
        setActiveCall({ session: res, mediaConfig });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось войти во встречу";
      setGuestError(msg);
      throw err;
    } finally {
      setJoiningGuest(false);
    }
  }

  async function handleStartInstantMeeting() {
    if (!token || startingInstantMeeting) return;
    setStartingInstantMeeting(true);
    try {
      const timeLabel = new Date().toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      });
      const res = await api.createMeeting(token, {
        title: `Встреча сейчас (${timeLabel})`,
        lobbyEnabled: false,
      });
      setMeetings((prev) => [res.meeting, ...prev]);
      setSelectedMeeting(res.meeting);
      if (effectiveNav === "calendar") {
        void refreshCalendar(
          token,
          calendarAnchorDate,
          calendarViewMode,
          calendarScope,
          calendarIncludeInstant,
        );
      }
      handleOpenPreJoin(res.meeting);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось создать встречу";
      setJoinError(msg);
      pushToast({
        tone: "error",
        title: "Не удалось создать встречу",
        message: msg,
        durationMs: 8000,
      });
    } finally {
      setStartingInstantMeeting(false);
    }
  }

  function handleOpenCreateMeetingModal(initialDate?: Date) {
    if (token && !isExternalUser && directoryUsers.length === 0) {
      void loadDirectoryUsers(token);
    }
    setMeetingModalInitial(null);
    setMeetingModalDraft(null);
    setMeetingModalDate(initialDate ?? null);
    setMeetingModalOpen(true);
  }

  function handleOpenAiMeetingModal() {
    if (token && !isExternalUser && directoryUsers.length === 0) {
      void loadDirectoryUsers(token);
    }
    setAiMeetingModalOpen(true);
  }

  function handleOpenEditMeetingModal(meeting: MeetingSummary) {
    if (token && !isExternalUser && directoryUsers.length === 0) {
      void loadDirectoryUsers(token);
    }
    setMeetingModalInitial(meeting);
    setMeetingModalDraft(null);
    setMeetingModalDate(null);
    setMeetingModalOpen(true);
  }

  function handleDownloadMeetingIcs(meeting: MeetingSummary) {
    if (!token) return;
    const url = api.getMeetingIcsUrl(token, meeting.id);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lsm-meeting-${meeting.inviteSlug}.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  async function handleSyncMeetingToExchange(meeting: MeetingSummary) {
    if (!token || syncingMeetingId) return;
    setSyncingMeetingId(meeting.id);
    setWorkspaceError(null);
    try {
      await api.syncMeetingToExchange(token, meeting.id);
      await refreshMeetings(token);
      await refreshCalendar(
        token,
        calendarAnchorDate,
        calendarViewMode,
        calendarScope,
        calendarIncludeInstant,
      );
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Не удалось отправить встречу в Exchange",
      );
    } finally {
      setSyncingMeetingId(null);
    }
  }

  async function handleSyncExchangeCalendarNow() {
    if (!token || exchangeSyncing) return;
    setExchangeSyncing(true);
    setWorkspaceError(null);
    try {
      await api.syncExchangeCalendar(token);
      await refreshExchangeAccount(token);
      await refreshCalendar(
        token,
        calendarAnchorDate,
        calendarViewMode,
        calendarScope,
        calendarIncludeInstant,
      );
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Ошибка синхронизации календаря Exchange",
      );
    } finally {
      setExchangeSyncing(false);
    }
  }

  async function handleSyncExchangeMailNow() {
    if (!token || mailSyncing) return;
    setMailSyncing(true);
    setWorkspaceError(null);
    try {
      await api.syncExchangeMail(token);
      await refreshExchangeAccount(token);
      await refreshMail(token, mailFolder, mailSearch.trim() || undefined);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Ошибка синхронизации почты Exchange");
    } finally {
      setMailSyncing(false);
    }
  }

  async function handleSelectMailMessage(msg: ExchangeMailMessageDTO) {
    if (!token) return;
    const reqId = ++mailSelectReqIdRef.current;
    setMailComposeOpen(false);
    setSelectedMailMessage(msg);
    setSelectedMailThread([msg]);
    setMailThreadLoading(true);
    try {
      const [fullRes, threadRes] = await Promise.all([
        api.getExchangeMailMessage(token, msg.id),
        api
          .getExchangeMailThread(token, {
            threadKey: msg.threadKey,
            conversationId: msg.conversationId ?? undefined,
          })
          .catch(() => null),
      ]);
      if (reqId !== mailSelectReqIdRef.current) return;
      let latestSelected = fullRes.message;
      let nextThread =
        threadRes && threadRes.messages.length > 0
          ? threadRes.messages.map((m) => (m.id === latestSelected.id ? latestSelected : m))
          : [latestSelected];

      setSelectedMailMessage(latestSelected);
      setSelectedMailThread(nextThread);
      setMailMessages((prev) => prev.map((m) => (m.id === msg.id ? latestSelected : m)));

      if (mailSettings.markReadOnOpen && !latestSelected.isRead) {
        const readRes = await api.markExchangeMailRead(token, msg.id, true);
        if (reqId !== mailSelectReqIdRef.current) return;
        latestSelected = readRes.message;
        nextThread = nextThread.map((m) => (m.id === msg.id ? readRes.message : m));
        setSelectedMailMessage(latestSelected);
        setSelectedMailThread(nextThread);
        setMailMessages((prev) => prev.map((m) => (m.id === msg.id ? readRes.message : m)));
        if (latestSelected.folder === "inbox") {
          setUnreadInboxCount((c) => Math.max(0, c - 1));
        }
        setMailFolders((prev) =>
          prev.map((f) =>
            f.id === latestSelected.folder
              ? { ...f, unreadCount: Math.max(0, f.unreadCount - 1) }
              : f,
          ),
        );
      }
    } catch {
      // Keep cached preview
    } finally {
      if (reqId === mailSelectReqIdRef.current) {
        setMailThreadLoading(false);
      }
    }
  }

  async function handleToggleMailRead(msg: ExchangeMailMessageDTO) {
    if (!token) return;
    try {
      const nextRead = !msg.isRead;
      const res = await api.markExchangeMailRead(token, msg.id, nextRead);
      if (selectedMailMessage?.id === msg.id) {
        setSelectedMailMessage(res.message);
      }
      setSelectedMailThread((prev) => prev.map((m) => (m.id === msg.id ? res.message : m)));
      setMailMessages((prev) => prev.map((m) => (m.id === msg.id ? res.message : m)));
      if (msg.folder === "inbox") {
        setUnreadInboxCount((c) => Math.max(0, c + (nextRead ? -1 : 1)));
      }
      setMailFolders((prev) =>
        prev.map((f) =>
          f.id === msg.folder
            ? { ...f, unreadCount: Math.max(0, f.unreadCount + (nextRead ? -1 : 1)) }
            : f,
        ),
      );
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось обновить статус письма");
    }
  }

  async function handleCreateMailFolder(name: string) {
    if (!token) return;
    const res = await api.createExchangeMailFolder(token, name);
    setMailFolders((prev) => [...prev, res.folder]);
  }

  async function handleRenameMailFolder(folderKey: string, name: string) {
    if (!token) return;
    await api.renameExchangeMailFolder(token, folderKey, name);
    setMailFolders((prev) => prev.map((f) => (f.id === folderKey ? { ...f, name } : f)));
  }

  async function handleDeleteMailFolder(folderKey: string) {
    if (!token) return;
    await api.deleteExchangeMailFolder(token, folderKey);
    if (mailFolder === folderKey) {
      setMailFolder("inbox");
      setSelectedMailMessage(null);
      setSelectedMailThread([]);
    }
    await refreshMail(token, mailFolder === folderKey ? "inbox" : mailFolder, mailSearch.trim() || undefined);
  }

  async function handleMoveMailMessage(
    msg: ExchangeMailMessageDTO,
    targetFolder: ExchangeMailFolder,
  ) {
    if (!token) return;
    try {
      await api.moveExchangeMailMessage(token, msg.id, targetFolder);
      setSelectedMailThread((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, folder: targetFolder } : m)),
      );
      if (selectedMailMessage?.id === msg.id && mailFolder !== targetFolder) {
        setSelectedMailMessage(null);
        setSelectedMailThread([]);
      }
      await refreshMail(token, mailFolder, mailSearch.trim() || undefined);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось переместить письмо");
    }
  }

  async function handleDeleteMailMessage(msg: ExchangeMailMessageDTO) {
    if (!token) return;
    try {
      await api.deleteExchangeMailMessage(token, msg.id);
      if (selectedMailMessage?.id === msg.id) {
        setSelectedMailMessage(null);
        setSelectedMailThread([]);
      } else {
        setSelectedMailThread((prev) => prev.filter((m) => m.id !== msg.id));
      }
      await refreshMail(token, mailFolder, mailSearch.trim() || undefined);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось удалить письмо");
    }
  }

  async function handleSaveMailSettings(next: ExchangeMailSettingsDTO) {
    if (!token) return;
    setMailSettingsSaving(true);
    try {
      const res = await api.updateExchangeMailSettings(token, next);
      setExchangeAccount(res.account);
    } finally {
      setMailSettingsSaving(false);
    }
  }

  function handleToggleGroupByConversation() {
    void handleSaveMailSettings({
      ...mailSettings,
      groupByConversation: !mailSettings.groupByConversation,
    });
  }

  async function handleSendExchangeMail(payload: SendExchangeMailInput) {
    if (!token || mailSending) return;
    setMailSending(true);
    try {
      const res = await api.sendExchangeMail(token, payload);
      await refreshMail(token, mailFolder, mailSearch.trim() || undefined);
      if (res.message && selectedMailMessage && res.message.threadKey === selectedMailMessage.threadKey) {
        const threadRes = await api
          .getExchangeMailThread(token, {
            threadKey: selectedMailMessage.threadKey,
            conversationId: selectedMailMessage.conversationId ?? undefined,
          })
          .catch(() => null);
        if (threadRes) {
          setSelectedMailThread(threadRes.messages);
        }
      }
    } finally {
      setMailSending(false);
    }
  }

  function handleReplyToMail(
    msg: ExchangeMailMessageDTO,
    mode: "reply" | "reply_all" | "forward",
  ) {
    if (token && !isExternalUser && directoryUsers.length === 0) {
      void loadDirectoryUsers(token);
    }
    const myEmail = (exchangeAccount?.email || user?.email || "").toLowerCase();
    const dedupe = (list: string[]) => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const raw of list) {
        const cleaned = raw.trim();
        if (!cleaned) continue;
        const lower = cleaned.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        out.push(cleaned);
      }
      return out;
    };

    let to: string[] = [];
    let cc: string[] = [];
    let subject = msg.subject;

    if (mode === "forward") {
      subject = /^(?:fwd|fw|пересл):/i.test(msg.subject) ? msg.subject : `Fwd: ${msg.subject}`;
    } else {
      subject = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`;
      const senderEmail = msg.fromEmail || "";
      if (mode === "reply") {
        if (senderEmail && senderEmail.toLowerCase() !== myEmail) {
          to = [senderEmail];
        } else {
          to = dedupe(msg.toRecipients.map((r) => r.email));
        }
      } else {
        // reply_all
        const allTo = [
          ...(senderEmail ? [senderEmail] : []),
          ...msg.toRecipients.map((r) => r.email),
        ].filter((e) => e.toLowerCase() !== myEmail);
        to = dedupe(allTo);
        const toLower = new Set(to.map((e) => e.toLowerCase()));
        cc = dedupe(
          msg.ccRecipients
            .map((r) => r.email)
            .filter((e) => e.toLowerCase() !== myEmail && !toLower.has(e.toLowerCase())),
        );
        if (to.length === 0 && senderEmail) {
          to = [senderEmail];
        }
      }
    }

    const headerLabel =
      mode === "forward" ? "Пересылаемое сообщение" : "Исходное сообщение";
    const dateStr = new Date(msg.receivedAt).toLocaleString("ru-RU");
    const quotedText = [
      `--- ${headerLabel} ---`,
      `От: ${msg.fromName ? `${msg.fromName} <${msg.fromEmail || ""}>` : msg.fromEmail || ""}`,
      `Дата: ${dateStr}`,
      `Тема: ${msg.subject}`,
      ...(msg.toRecipients.length > 0
        ? [`Кому: ${msg.toRecipients.map((r) => r.email).join(", ")}`]
        : []),
      "",
      msg.bodyText || msg.bodyPreview || "",
    ].join("\n");

    setMailComposeInitial({
      mode,
      to,
      cc,
      bcc: [],
      subject,
      body: "",
      quotedHtml: msg.bodyHtml,
      quotedText,
      replyToMessageId: msg.id,
    });
    setMailComposeOpen(true);
  }

  function handleComposeToEmail(email: string) {
    if (token && !isExternalUser && directoryUsers.length === 0) {
      void loadDirectoryUsers(token);
    }
    setActiveNav("mail");
    setMailComposeInitial({
      mode: "new",
      to: [email],
      cc: [],
      bcc: [],
      subject: "",
      body: "",
    });
    setMailComposeOpen(true);
  }

  function handleScheduleMeetingFromMail(msg: ExchangeMailMessageDTO) {
    if (token && !isExternalUser && directoryUsers.length === 0) {
      void loadDirectoryUsers(token);
    }
    const candidateEmails = new Set<string>(
      [
        msg.fromEmail,
        ...msg.toRecipients.map((r) => r.email),
        ...msg.ccRecipients.map((r) => r.email),
      ]
        .filter((e): e is string => Boolean(e))
        .map((e) => e.toLowerCase()),
    );
    const matchedIds = directoryUsers
      .filter((u) => u.id !== user?.id && u.email && candidateEmails.has(u.email.toLowerCase()))
      .map((u) => u.id);

    setMeetingModalInitial(null);
    setMeetingModalDate(null);
    setMeetingModalDraft({
      title: msg.subject.replace(/^(re|fwd):\s*/i, "").slice(0, 120),
      description: msg.bodyPreview ? `По письму: ${msg.bodyPreview}` : undefined,
      participantIds: matchedIds,
    });
    setMeetingModalOpen(true);
  }

  async function handleSubmitMeetingModal(
    payload: MeetingModalSubmitPayload,
    editingMeetingId?: string,
  ) {
    if (!token) return;
    setMeetingModalBusy(true);
    setWorkspaceError(null);
    try {
      const res = editingMeetingId
        ? await api.updateMeeting(token, editingMeetingId, payload)
        : await api.createMeeting(token, payload);

      const saved = res.meeting;
      setMeetings((prev) => {
        const exists = prev.some((m) => m.id === saved.id);
        return exists ? prev.map((m) => (m.id === saved.id ? saved : m)) : [saved, ...prev];
      });
      setSelectedMeeting((prev) => (prev?.id === saved.id || !prev ? saved : prev));

      // Jump calendar anchor to newly scheduled meeting date if user is on calendar
      const targetAnchor = saved.scheduledAt ? new Date(saved.scheduledAt) : calendarAnchorDate;
      if (effectiveNav === "calendar") {
        if (saved.scheduledAt) {
          setCalendarAnchorDate(targetAnchor);
        }
        await refreshCalendar(
          token,
          targetAnchor,
          calendarViewMode,
          calendarScope,
          calendarIncludeInstant,
        );
      }

      setMeetingModalOpen(false);
      setMeetingModalInitial(null);
      setMeetingModalDate(null);
    } finally {
      setMeetingModalBusy(false);
    }
  }

  async function handleEndMeeting(meetingId: string) {
    if (!token) return;
    setWorkspaceError(null);
    try {
      await api.endMeeting(token, meetingId);
      await refreshMeetings(token);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось завершить встречу");
    }
  }

  async function handleDeleteMeeting(meetingId: string, notify?: ExchangeNotifyMode) {
    if (!token || deletingMeetingId) return;
    setDeletingMeetingId(meetingId);
    setWorkspaceError(null);
    try {
      await api.deleteMeeting(token, meetingId, notify);
      setMeetings((prev) => prev.filter((m) => m.id !== meetingId));
      setSelectedMeeting((prev) => (prev?.id === meetingId ? null : prev));
      setSelectedCalendarEvent((prev) => (prev?.meetingId === meetingId ? null : prev));
      if (effectiveNav === "calendar") {
        await refreshCalendar(
          token,
          calendarAnchorDate,
          calendarViewMode,
          calendarScope,
          calendarIncludeInstant,
        );
      }
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось удалить встречу");
    } finally {
      setDeletingMeetingId(null);
    }
  }

  async function handleRescheduleOccurrence(
    meetingId: string,
    body: UpdateMeetingOccurrenceInput,
  ) {
    if (!token || reschedulingMeetingId) return;
    setReschedulingMeetingId(meetingId);
    setWorkspaceError(null);
    try {
      await api.updateMeetingOccurrence(token, meetingId, body);
      const currentRange = getCalendarQueryRange(calendarAnchorDate, calendarViewMode);
      const movedDate = body.newStartAt ? new Date(body.newStartAt) : null;
      const shouldJump =
        Boolean(movedDate) &&
        (movedDate!.getTime() < currentRange.from.getTime() ||
          movedDate!.getTime() > currentRange.to.getTime());
      const targetAnchor = shouldJump && movedDate ? movedDate : calendarAnchorDate;
      if (effectiveNav === "calendar" && shouldJump && movedDate) {
        setCalendarAnchorDate(movedDate);
      }
      await refreshCalendar(
        token,
        targetAnchor,
        calendarViewMode,
        calendarScope,
        calendarIncludeInstant,
      );
      setSelectedCalendarEvent(null);
    } finally {
      setReschedulingMeetingId(null);
    }
  }

  async function handleRescheduleSeries(
    meetingId: string,
    body: { scheduledAt: string; durationMinutes: number; notifyAttendees: ExchangeNotifyMode },
  ) {
    if (!token || reschedulingMeetingId) return;
    setReschedulingMeetingId(meetingId);
    setWorkspaceError(null);
    try {
      const res = await api.updateMeeting(token, meetingId, body);
      const saved = res.meeting;
      setMeetings((prev) => prev.map((m) => (m.id === saved.id ? saved : m)));
      setSelectedMeeting((prev) => (prev?.id === saved.id ? saved : prev));
      const targetAnchor = saved.scheduledAt ? new Date(saved.scheduledAt) : calendarAnchorDate;
      if (effectiveNav === "calendar") {
        if (saved.scheduledAt) {
          setCalendarAnchorDate(targetAnchor);
        }
        await refreshCalendar(
          token,
          targetAnchor,
          calendarViewMode,
          calendarScope,
          calendarIncludeInstant,
        );
      }
      setSelectedCalendarEvent(null);
    } finally {
      setReschedulingMeetingId(null);
    }
  }

  async function handleCancelOccurrence(meetingId: string, body: CancelMeetingOccurrenceInput) {
    if (!token || deletingMeetingId) return;
    setDeletingMeetingId(meetingId);
    setWorkspaceError(null);
    try {
      await api.cancelMeetingOccurrence(token, meetingId, body);
      setSelectedCalendarEvent(null);
      await refreshCalendar(
        token,
        calendarAnchorDate,
        calendarViewMode,
        calendarScope,
        calendarIncludeInstant,
      );
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось отменить встречу серии");
    } finally {
      setDeletingMeetingId(null);
    }
  }

  async function handleUpdateMeetingRsvp(meetingId: string, status: MeetingRsvpStatus) {
    if (!token || rsvpBusyMeetingId) return;
    setRsvpBusyMeetingId(meetingId);
    setWorkspaceError(null);
    try {
      const res = await api.updateMeetingRsvp(token, meetingId, status);
      const updated = res.meeting;
      setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setSelectedMeeting((prev) => (prev?.id === updated.id ? updated : prev));
      setCalendarEvents((prev) =>
        prev.map((ev) => (ev.meetingId === updated.id ? { ...ev, meeting: updated } : ev)),
      );
      setSelectedCalendarEvent((prev) =>
        prev?.meetingId === updated.id ? { ...prev, meeting: updated } : prev,
      );
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось обновить статус участия");
    } finally {
      setRsvpBusyMeetingId(null);
    }
  }

  function handleOpenMeetingFromCalendar(
    meeting: MeetingSummary,
    tab: "chat" | "recordings" | "transcripts" = "chat",
  ) {
    pendingDashboardTabRef.current = tab;
    setSelectedMeeting(meeting);
    setDashboardTab(tab);
    setActiveNav("meetings");
  }

  function handleOpenPreJoin(meeting: MeetingSummary) {
    if (activeCall) {
      if (activeCall.session.meeting.id === meeting.id) {
        setIsCallMinimized(false);
        return;
      }
      setWorkspaceError("Сначала завершите текущий созвон, чтобы войти в другую встречу.");
      return;
    }
    setJoinError(null);
    setPreJoinMeeting({
      id: meeting.id,
      title: meeting.title,
      inviteSlug: meeting.inviteSlug,
      lobbyEnabled: meeting.lobbyEnabled,
    });
  }

  async function handleEmployeePreJoinJoin(mediaConfig: PreJoinMediaConfig, meetingId: string) {
    if (!token) return;
    setJoiningMeeting(true);
    setJoinError(null);
    try {
      saveMediaConfig(mediaConfig);
      const joined = await api.joinMeeting(token, meetingId);
      setActiveCall({ session: joined, mediaConfig });
      setPreJoinMeeting(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось подключиться к встрече";
      setJoinError(msg);
      throw err;
    } finally {
      setJoiningMeeting(false);
    }
  }

  async function copyLink(meeting: MeetingSummary) {
    const url = `${window.location.origin}/m/${meeting.inviteSlug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(meeting.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setWorkspaceError("Не удалось скопировать ссылку в буфер обмена");
    }
  }

  // Messenger modal handlers
  async function handleOpenNewDm() {
    if (!token) return;
    setWorkspaceError(null);
    setNewDmOpen(true);
    await loadDirectoryUsers(token);
  }

  async function handleStartDm(targetUserId: string) {
    if (!token || modalBusy) return;
    setModalBusy(true);
    setWorkspaceError(null);
    try {
      const res = await api.createDm(token, targetUserId);
      setConversations((prev) => [
        res.conversation,
        ...prev.filter((c) => c.id !== res.conversation.id),
      ]);
      setActiveNav("chats");
      setSelectedConversationId(res.conversation.id);
      setMobileDetailOpen(true);
      setNewDmOpen(false);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось создать личный чат");
    } finally {
      setModalBusy(false);
    }
  }

  async function handleOpenNewGroupOrChannel(mode: "group" | "channel") {
    if (!token) return;
    setWorkspaceError(null);
    setNewGroupOrChannelMode(mode);
    await loadDirectoryUsers(token);
  }

  async function handleCreateGroupOrChannel(data: {
    title: string;
    description?: string;
    tags?: string[];
    avatarFile?: File | null;
    memberIds: string[];
    isBroadcast?: boolean;
    isPublic?: boolean;
    commentsEnabled?: boolean;
  }) {
    if (!token || !newGroupOrChannelMode || modalBusy) return;
    setModalBusy(true);
    setWorkspaceError(null);
    try {
      const res =
        newGroupOrChannelMode === "group"
          ? await api.createGroup(token, {
              title: data.title,
              description: data.description,
              tags: data.tags,
              memberIds: data.memberIds,
            })
          : await api.createChannel(token, {
              title: data.title,
              description: data.description,
              tags: data.tags,
              memberIds: data.memberIds,
              isBroadcast: data.isBroadcast,
              isPublic: data.isPublic,
              commentsEnabled: data.commentsEnabled,
            });
      let createdConv = res.conversation;
      if (data.avatarFile) {
        try {
          const avRes = await api.uploadConversationAvatar(token, createdConv.id, data.avatarFile);
          createdConv = avRes.conversation;
        } catch {
          // Non-fatal: conversation is created even if avatar upload fails
        }
      }
      setConversations((prev) => [
        createdConv,
        ...prev.filter((c) => c.id !== createdConv.id),
      ]);
      setActiveNav("chats");
      if (activeFolder && !doesConversationMatchFolder(createdConv, activeFolder)) {
        setActiveFolderId("all");
      }
      setSelectedConversationId(createdConv.id);
      setNewGroupOrChannelMode(null);
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Не удалось создать чат или канал",
      );
    } finally {
      setModalBusy(false);
    }
  }

  async function handleOpenDiscoverChannels() {
    if (!token) return;
    setWorkspaceError(null);
    setDiscoverOpen(true);
    try {
      const res = await api.discoverChannels(token);
      setDiscoverChannels(res.channels);
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Не удалось загрузить каталог каналов",
      );
    }
  }

  async function handleJoinPublicChannel(channelId: string) {
    if (!token || joiningChannelId) return;
    setJoiningChannelId(channelId);
    setWorkspaceError(null);
    try {
      const res = await api.joinPublicChannel(token, channelId);
      setConversations((prev) => [
        res.conversation,
        ...prev.filter((c) => c.id !== res.conversation.id),
      ]);
      setDiscoverChannels((prev) =>
        prev.map((ch) => (ch.id === channelId ? res.conversation : ch)),
      );
      setActiveNav("chats");
      if (activeFolder && !doesConversationMatchFolder(res.conversation, activeFolder)) {
        setActiveFolderId("all");
      }
      setSelectedConversationId(res.conversation.id);
      setDiscoverOpen(false);
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Не удалось присоединиться к каналу",
      );
    } finally {
      setJoiningChannelId(null);
    }
  }

  function handleOpenNewFolder() {
    setEditingFolder(null);
    setFolderModalOpen(true);
  }

  function handleOpenEditFolder(folder: ChatFolderDTO) {
    setEditingFolder(folder);
    setFolderModalOpen(true);
  }

  async function handleSaveFolder(payload: {
    folderId?: string;
    name: string;
    icon: ChatFolderIcon;
    includeTypes: ChatFolderConversationType[];
    conversationIds: string[];
  }) {
    if (!token || folderBusy) return;
    setFolderBusy(true);
    setWorkspaceError(null);
    try {
      if (payload.folderId) {
        const res = await api.updateChatFolder(token, payload.folderId, {
          name: payload.name,
          icon: payload.icon,
          includeTypes: payload.includeTypes,
          conversationIds: payload.conversationIds,
        });
        setChatFolders(res.folders);
      } else {
        const res = await api.createChatFolder(token, {
          name: payload.name,
          icon: payload.icon,
          includeTypes: payload.includeTypes,
          conversationIds: payload.conversationIds,
        });
        setChatFolders(res.folders);
        setActiveFolderId(res.folder.id);
      }
      setFolderModalOpen(false);
      setEditingFolder(null);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось сохранить папку");
    } finally {
      setFolderBusy(false);
    }
  }

  async function handleDeleteFolder(folderId: string) {
    if (!token || folderBusy) return;
    setFolderBusy(true);
    setWorkspaceError(null);
    try {
      const res = await api.deleteChatFolder(token, folderId);
      setChatFolders(res.folders);
      if (activeFolderId === folderId) {
        setActiveFolderId("all");
      }
      setFolderModalOpen(false);
      setEditingFolder(null);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось удалить папку");
    } finally {
      setFolderBusy(false);
    }
  }

  async function handleSaveConversationFolders(conversationId: string, folderIds: string[]) {
    if (!token || folderBusy) return;
    setFolderBusy(true);
    setWorkspaceError(null);
    try {
      const res = await api.setConversationFolders(token, conversationId, folderIds);
      setChatFolders(res.folders);
      setAssignFoldersConv(null);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось обновить папки для чата");
    } finally {
      setFolderBusy(false);
    }
  }

  async function handleTogglePinConversation(conv: ConversationSummaryDTO) {
    if (!token || pinBusyId) return;
    const nextPinned = !conv.isPinned;
    setPinBusyId(conv.id);
    setWorkspaceError(null);
    try {
      await api.pinConversation(token, conv.id, nextPinned);
      await refreshConversations(token);
      pushToast({
        tone: "info",
        title: nextPinned ? "Чат закреплён" : "Чат откреплён",
        message: conv.title,
        durationMs: 5500,
        action: {
          label: "Отменить",
          onClick: () => {
            void api
              .pinConversation(token, conv.id, !nextPinned)
              .then(() => refreshConversations(token))
              .catch((undoErr) => {
                setWorkspaceError(
                  undoErr instanceof Error
                    ? undoErr.message
                    : "Не удалось отменить закрепление",
                );
              });
          },
        },
      });
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Не удалось изменить закрепление чата",
      );
    } finally {
      setPinBusyId(null);
    }
  }

  async function handleReorderPinnedConversations(nextPinnedIds: string[]) {
    if (!token) return;
    // Optimistically reorder local conversations
    const orderMap = new Map(nextPinnedIds.map((id, idx) => [id, idx]));
    setConversations((prev) => {
      const updated = prev.map((c) =>
        c.isPinned && orderMap.has(c.id) ? { ...c, pinOrder: orderMap.get(c.id)! } : c,
      );
      updated.sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        if (a.isPinned && b.isPinned) {
          const oa = a.pinOrder ?? Number.MAX_SAFE_INTEGER;
          const ob = b.pinOrder ?? Number.MAX_SAFE_INTEGER;
          if (oa !== ob) return oa - ob;
        }
        return (
          Date.parse(b.lastMessage?.createdAt ?? b.createdAt) -
          Date.parse(a.lastMessage?.createdAt ?? a.createdAt)
        );
      });
      return updated;
    });

    try {
      await api.reorderPinnedConversations(token, nextPinnedIds);
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Не удалось сохранить порядок закреплённых чатов",
      );
      void refreshConversations(token);
    }
  }

  async function handleMovePinnedConversation(conversationId: string, direction: "up" | "down") {
    const allPinned = messengerConversations.filter((c) => c.isPinned);
    const visiblePinnedIds = pinnedInView.map((c) => c.id);
    const idxInView = visiblePinnedIds.indexOf(conversationId);
    if (idxInView === -1) return;
    const targetIdxInView = direction === "up" ? idxInView - 1 : idxInView + 1;
    if (targetIdxInView < 0 || targetIdxInView >= visiblePinnedIds.length) return;

    const targetId = visiblePinnedIds[targetIdxInView]!;
    const allIds = allPinned.map((c) => c.id);
    const fromIdx = allIds.indexOf(conversationId);
    const toIdx = allIds.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const nextIds = [...allIds];
    nextIds[fromIdx] = targetId;
    nextIds[toIdx] = conversationId;
    await handleReorderPinnedConversations(nextIds);
  }

  async function handleDropPinnedConversation(sourceId: string, targetId: string) {
    setDraggingPinnedId(null);
    setDragOverPinnedId(null);
    if (!sourceId || !targetId || sourceId === targetId) return;

    const allPinnedIds = messengerConversations.filter((c) => c.isPinned).map((c) => c.id);
    const fromIdx = allPinnedIds.indexOf(sourceId);
    const toIdx = allPinnedIds.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const nextIds = [...allPinnedIds];
    nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, sourceId);
    await handleReorderPinnedConversations(nextIds);
  }

  function handleToggleSoundNotifications() {
    const next = !soundEnabled;
    setSoundEnabled(next);
    localStorage.setItem(SOUND_STORAGE_KEY, String(next));
    if (
      next &&
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "default"
    ) {
      void Notification.requestPermission().catch(() => {});
    }
  }

  function handleOpenToastConversation(toast: MessageNotificationToast) {
    setMessageToasts((prev) => prev.filter((t) => t.id !== toast.id));
    setActiveNav("chats");
    setActiveFolderId("all");
    setSelectedConversationId(toast.conversationId);
    setMobileDetailOpen(true);
  }

  async function handleMarkNotificationsRead(ids: string[]) {
    if (!token || ids.length === 0) return;
    const idSet = new Set(ids);
    const nowIso = new Date().toISOString();
    setNotifications((prev) => {
      const next = prev.map((item) =>
        idSet.has(item.id) && !item.readAt ? { ...item, readAt: nowIso } : item,
      );
      notificationsRef.current = next;
      return next;
    });
    try {
      const res = await api.markNotificationsRead(token, { ids });
      setUnreadNotificationsCount(res.unreadCount);
    } catch {
      void refreshNotifications(token);
    }
  }

  async function handleMarkAllNotificationsRead() {
    if (!token || notificationsMarkingRead) return;
    setNotificationsMarkingRead(true);
    const nowIso = new Date().toISOString();
    setNotifications((prev) => {
      const next = prev.map((item) => (item.readAt ? item : { ...item, readAt: nowIso }));
      notificationsRef.current = next;
      return next;
    });
    setUnreadNotificationsCount(0);
    try {
      const res = await api.markNotificationsRead(token, { all: true });
      setUnreadNotificationsCount(res.unreadCount);
    } catch {
      void refreshNotifications(token);
    } finally {
      setNotificationsMarkingRead(false);
    }
  }

  async function handleJoinMeetingById(meetingId: string) {
    if (!token) return;
    const cached = meetingsRef.current.find((m) => m.id === meetingId);
    if (cached) {
      handleOpenPreJoin(cached);
      return;
    }
    try {
      const res = await api.getMeeting(token, meetingId);
      setMeetings((prev) => [res.meeting, ...prev.filter((m) => m.id !== res.meeting.id)]);
      handleOpenPreJoin(res.meeting);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Встреча не найдена или завершена");
    }
  }

  function handleOpenNotificationConversation(conversationId: string) {
    setActiveNav("chats");
    setActiveFolderId("all");
    setSelectedConversationId(conversationId);
    setMobileDetailOpen(true);
    if (token) {
      void refreshConversations(token);
    }
  }

  async function handleCallBackNotification(opts: {
    conversationId?: string;
    callerId?: string;
  }) {
    if (opts.conversationId) {
      await handleStartDirectCall(opts.conversationId);
      return;
    }
    if (opts.callerId) {
      await handleStartCallFromContact(opts.callerId);
    }
  }

  async function handleOpenMembersModal() {
    if (!token || !selectedConversation) return;
    setWorkspaceError(null);
    setMembersModalOpen(true);
    if (!isExternalUser) {
      await loadDirectoryUsers(token);
    }
    await refreshMembers(token, selectedConversation.id);
  }

  async function handleAddMembers(userIds: string[]) {
    if (!token || !selectedConversation) return;
    const res = await api.addConversationMembers(token, selectedConversation.id, userIds);
    setSelectedMembers(res.members);
    await refreshConversations(token);
  }

  async function handleChangeMemberRole(userId: string, role: MemberRole) {
    if (!token || !selectedConversation) return;
    await api.updateConversationMemberRole(token, selectedConversation.id, userId, role);
    await refreshMembers(token, selectedConversation.id);
    await refreshConversations(token);
  }

  async function handleMuteConversationMember(
    userId: string,
    payload: MuteConversationMemberInput,
  ) {
    if (!token || !selectedConversation) return;
    await api.muteConversationMember(token, selectedConversation.id, userId, payload);
    await refreshMembers(token, selectedConversation.id);
    await refreshConversations(token);
  }

  async function handleRemoveMember(userId: string) {
    if (!token || !selectedConversation) return;
    await api.removeConversationMember(token, selectedConversation.id, userId);
    await refreshMembers(token, selectedConversation.id);
    await refreshConversations(token);
  }

  async function handleUpdateConversation(data: {
    title?: string;
    description?: string | null;
    isBroadcast?: boolean;
    isPublic?: boolean;
    commentsEnabled?: boolean;
  }) {
    if (!token || !selectedConversation) return;
    const res = await api.updateConversation(token, selectedConversation.id, data);
    setConversations((prev) =>
      prev.map((c) => (c.id === selectedConversation.id ? { ...c, ...res.conversation } : c)),
    );
    await refreshConversations(token);
  }

  async function handleLeaveConversation() {
    if (!token || !user || !selectedConversation) return;
    const targetId = selectedConversation.id;
    await api.removeConversationMember(token, targetId, user.id);
    setMembersModalOpen(false);
    setMobileDetailOpen(false);
    setConversations((prev) => prev.filter((c) => c.id !== targetId));
    setSelectedConversationId((prev) => (prev === targetId ? null : prev));
    await refreshConversations(token);
  }

  async function handleToggleMuteConversation(conv: ConversationSummaryDTO) {
    if (!token || prefBusyId) return;
    const nextMutedUntil = isConversationMuted(conv) ? null : "2099-12-31T23:59:59.000Z";
    setPrefBusyId(conv.id);
    setOpenConvMenuId(null);
    setWorkspaceError(null);
    setConversations((prev) =>
      prev.map((c) => (c.id === conv.id ? { ...c, mutedUntil: nextMutedUntil } : c)),
    );
    try {
      await api.updateConversationPreferences(token, conv.id, { mutedUntil: nextMutedUntil });
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Не удалось обновить настройки уведомлений",
      );
      await refreshConversations(token);
    } finally {
      setPrefBusyId(null);
    }
  }

  async function handleToggleArchiveConversation(conv: ConversationSummaryDTO) {
    if (!token || prefBusyId) return;
    const nextArchived = !conv.isArchived;
    setPrefBusyId(conv.id);
    setOpenConvMenuId(null);
    setWorkspaceError(null);
    setConversations((prev) =>
      prev.map((c) => (c.id === conv.id ? { ...c, isArchived: nextArchived } : c)),
    );
    try {
      await api.updateConversationPreferences(token, conv.id, { isArchived: nextArchived });
      pushToast({
        tone: "info",
        title: nextArchived ? "Чат в архиве" : "Чат возвращён из архива",
        message: conv.title,
        durationMs: 5500,
        action: {
          label: "Отменить",
          onClick: () => {
            setConversations((prev) =>
              prev.map((c) => (c.id === conv.id ? { ...c, isArchived: !nextArchived } : c)),
            );
            void api
              .updateConversationPreferences(token, conv.id, { isArchived: !nextArchived })
              .catch((undoErr) => {
                setWorkspaceError(
                  undoErr instanceof Error
                    ? undoErr.message
                    : "Не удалось отменить архивацию",
                );
                void refreshConversations(token);
              });
          },
        },
      });
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Не удалось переместить чат в архив",
      );
      await refreshConversations(token);
    } finally {
      setPrefBusyId(null);
    }
  }

  async function handleToggleUnreadConversation(conv: ConversationSummaryDTO) {
    if (!token || prefBusyId) return;
    const currentlyUnread = (conv.unreadCount || 0) > 0 || Boolean(conv.markedUnread);
    setPrefBusyId(conv.id);
    setOpenConvMenuId(null);
    setWorkspaceError(null);
    if (currentlyUnread) {
      if (skipAutoReadConvIdRef.current === conv.id) {
        skipAutoReadConvIdRef.current = null;
      }
      setConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, unreadCount: 0, markedUnread: false } : c)),
      );
      try {
        await api.markConversationRead(token, conv.id);
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось отметить чат прочитанным",
        );
        await refreshConversations(token);
      } finally {
        setPrefBusyId(null);
      }
      return;
    }

    if (selectedConversationIdRef.current === conv.id) {
      skipAutoReadConvIdRef.current = conv.id;
    }
    setConversations((prev) =>
      prev.map((c) => (c.id === conv.id ? { ...c, markedUnread: true } : c)),
    );
    try {
      await api.updateConversationPreferences(token, conv.id, { markedUnread: true });
    } catch (err) {
      if (skipAutoReadConvIdRef.current === conv.id) {
        skipAutoReadConvIdRef.current = null;
      }
      setWorkspaceError(
        err instanceof Error ? err.message : "Не удалось отметить чат непрочитанным",
      );
      await refreshConversations(token);
    } finally {
      setPrefBusyId(null);
    }
  }

  const handleSelectGlobalSearchResult = useCallback(
    (conversationId: string, messageId: string) => {
      setActiveNav("chats");
      setActiveFolderId("all");
      setSelectedConversationId(conversationId);
      setMobileDetailOpen(true);
      setPendingJumpTarget({ conversationId, messageId });
    },
    [],
  );

  // Direct calls handlers
  async function handleStartDirectCall(conversationId: string) {
    if (!token || startingCall) return;
    if (activeCall) {
      setWorkspaceError("Сначала завершите текущий созвон, чтобы начать новый звонок.");
      return;
    }
    setStartingCall(true);
    setWorkspaceError(null);
    try {
      const res = await api.startDirectCall(token, conversationId, true);
      const mediaConfig = loadSavedMediaConfig();
      setActiveCall({
        session: res.session,
        mediaConfig,
        directCallId: res.call.callId,
        directCallRinging: true,
      });
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось начать звонок");
    } finally {
      setStartingCall(false);
    }
  }

  async function handleLeaveActiveCallForSwitch() {
    const prev = activeCallRef.current;
    if (!prev) return;
    clearActiveCallRecovery();
    setIsCallMinimized(false);
    setActiveBreakoutRoomName(null);
    setActiveCall(null);
    activeCallRef.current = null;
    if (prev.directCallId && token) {
      await api.endCall(token, prev.directCallId).catch(() => {});
    }
    await new Promise((resolve) => window.setTimeout(resolve, 60));
  }

  async function handleAcceptIncomingCall() {
    if (!token || !incomingCall || callBusy) return;
    setCallBusy(true);
    setWorkspaceError(null);
    const targetCall = incomingCall;
    try {
      if (
        activeCallRef.current &&
        activeCallRef.current.session.meeting.id !== targetCall.callId &&
        activeCallRef.current.directCallId !== targetCall.callId
      ) {
        await handleLeaveActiveCallForSwitch();
      }
      const res = await api.acceptCall(token, targetCall.callId);
      const mediaConfig = {
        ...loadSavedMediaConfig(),
        videoEnabled: targetCall.withVideo,
      };
      const acceptedCallId = targetCall.callId;
      const isDirectCall =
        res.callKind !== "meeting" && targetCall.callKind !== "meeting";
      setPreJoinMeeting(null);
      setIncomingCall(null);
      setActiveCall({
        session: res.session,
        mediaConfig,
        directCallId: isDirectCall ? acceptedCallId : undefined,
        directCallRinging: false,
      });
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось принять звонок");
      setIncomingCall(null);
    } finally {
      setCallBusy(false);
    }
  }

  async function handleDeclineIncomingCall() {
    if (!token || !incomingCall || callBusy) return;
    setCallBusy(true);
    try {
      await api.declineCall(token, incomingCall.callId).catch(() => {});
      setIncomingCall(null);
    } finally {
      setCallBusy(false);
    }
  }

  // Contacts Book handlers
  async function handleStartDmFromContact(targetUserId: string) {
    if (!token || contactBusyUserId) return;
    setContactBusyUserId(targetUserId);
    setWorkspaceError(null);
    try {
      const res = await api.createDm(token, targetUserId);
      setConversations((prev) => [
        res.conversation,
        ...prev.filter((c) => c.id !== res.conversation.id),
      ]);
      setActiveNav("chats");
      setSelectedConversationId(res.conversation.id);
      setMobileDetailOpen(true);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось открыть личный чат");
    } finally {
      setContactBusyUserId(null);
    }
  }

  async function handleStartCallFromContact(targetUserId: string) {
    if (!token || contactBusyUserId || startingCall) return;
    setContactBusyUserId(targetUserId);
    setWorkspaceError(null);
    try {
      const res = await api.createDm(token, targetUserId);
      setConversations((prev) => [
        res.conversation,
        ...prev.filter((c) => c.id !== res.conversation.id),
      ]);
      await handleStartDirectCall(res.conversation.id);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось начать звонок");
    } finally {
      setContactBusyUserId(null);
    }
  }

  async function handleUpdateContactTags(userId: string, tags: string[]) {
    if (!token) return;
    const res = await api.updateUserTags(token, userId, tags);
    setDirectoryUsers((prev) => prev.map((u) => (u.id === userId ? res.user : u)));
    if (user && userId === user.id) {
      setUser(res.user);
    }
    await loadDirectoryUsers(
      token,
      effectiveNav === "contacts"
        ? {
            q: contactsSearch.trim() || undefined,
            tag: contactsTagFilter ?? undefined,
          }
        : undefined,
    );
  }

  async function handleResetUserPassword(userId: string, newPassword: string) {
    if (!token) return;
    await api.resetUserPassword(token, userId, newPassword);
  }

  function logout() {
    const currentToken = token;
    if (currentToken) {
      void unsubscribeCurrentDeviceFromPush(currentToken).catch(() => {});
    }
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    clearActiveCallRecovery();
    setToken(null);
    setUser(null);
    setActiveCall(null);
    setPreJoinMeeting(null);
    setIncomingCall(null);
    setConversations([]);
    setChatFolders([]);
    setActiveFolderId("all");
    setMessageToasts([]);
    setDiscoverChannels([]);
    setSelectedConversationId(null);
    setSelectedMembers([]);
    setDirectoryUsers([]);
    setAvailableTags([]);
    setContactsSearch("");
    setContactsTagFilter(null);
    setContactsLoading(false);
    setContactBusyUserId(null);
    setSidebarSearch("");
    setMeetings([]);
    setSelectedMeeting(null);
    setCalendarEvents([]);
    setExternalCalendarEvents([]);
    setSelectedCalendarEvent(null);
    setSelectedExternalEvent(null);
    setExchangeAccount(null);
    setExchangeModalOpen(false);
    setMailMessages([]);
    setMailFolders([]);
    setSelectedMailMessage(null);
    setSelectedMailThread([]);
    setUnreadInboxCount(0);
    setMailComposeOpen(false);
    setMailSettingsOpen(false);
    setNotificationModalOpen(false);
    setFolderModalOpen(false);
    setEditingFolder(null);
    setAssignFoldersConv(null);
    setMobileDetailOpen(false);
    setMeetingModalOpen(false);
    setAiMeetingModalOpen(false);
    setMeetingModalInitial(null);
    setMeetingModalDate(null);
    setMeetingModalDraft(null);
    setActiveNav("chats");
    setNewDmOpen(false);
    setExternalInviteOpen(false);
    setNewGroupOrChannelMode(null);
    setDiscoverOpen(false);
    setMembersModalOpen(false);
    setGlobalSearchOpen(false);
    setPendingJumpTarget(null);
    setUserPresences({});
    setTypingByConv({});
    setDraftSnippets({});
    setArchiveExpanded(false);
    setOpenConvMenuId(null);
    notificationsRef.current = [];
    setNotifications([]);
    setUnreadNotificationsCount(0);
    setNotificationsLoading(false);
    setRailNotificationsOpen(false);
    shownMissedCallToastIdsRef.current.clear();
    deletedMeetingToastIdsRef.current.clear();
    countedNotifyMsgIdsRef.current.clear();
    pendingNotifyByConvRef.current.clear();
    skipAutoReadConvIdRef.current = null;
    setWorkspaceError(null);
  }

  const handleStartDirectCallRef = useRef(handleStartDirectCall);
  handleStartDirectCallRef.current = handleStartDirectCall;
  const handleJoinMeetingByIdRef = useRef(handleJoinMeetingById);
  handleJoinMeetingByIdRef.current = handleJoinMeetingById;
  const handleOpenNotificationConversationRef = useRef(handleOpenNotificationConversation);
  handleOpenNotificationConversationRef.current = handleOpenNotificationConversation;
  const handleCallBackNotificationRef = useRef(handleCallBackNotification);
  handleCallBackNotificationRef.current = handleCallBackNotification;

  useEffect(() => {
    if (!user || !token) return;
    if (activeCall && !isCallMinimized) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || getOpenModalCount() > 0) return;

      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable),
      );
      const hasModifier = e.altKey || e.metaKey || e.ctrlKey;
      if (inEditable && !hasModifier) return;

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        let targetTab: NavSection | null = null;
        if (e.code === "Digit1" || e.key === "1") targetTab = "chats";
        else if (!isExternalUser && (e.code === "Digit2" || e.key === "2")) targetTab = "contacts";
        else if (!isExternalUser && (e.code === "Digit3" || e.key === "3")) targetTab = "meetings";
        else if (!isExternalUser && (e.code === "Digit4" || e.key === "4")) targetTab = "calendar";
        else if (!isExternalUser && (e.code === "Digit5" || e.key === "5")) targetTab = "mail";

        if (targetTab) {
          e.preventDefault();
          setActiveNav(targetTab);
          setMobileDetailOpen(false);
          return;
        }
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        const isF = e.code === "KeyF" || e.key.toLowerCase() === "f";
        if (isF) {
          const chatVisible =
            (effectiveNav === "chats" &&
              Boolean(selectedConversation) &&
              selectedConversation?.type !== "meeting" &&
              (!isExternalUser || selectedConversation?.type !== "channel")) ||
            (effectiveNav === "meetings" && Boolean(selectedMeeting) && dashboardTab === "chat");

          if (chatVisible) {
            e.preventDefault();
            window.dispatchEvent(new CustomEvent("lsm:focus-chat-search"));
          }
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    user,
    token,
    activeCall,
    isCallMinimized,
    isExternalUser,
    effectiveNav,
    selectedConversation,
    selectedMeeting,
    dashboardTab,
  ]);

  const usersById = useMemo(() => {
    const map: Record<string, PublicUser> = {};
    if (user) map[user.id] = user;
    for (const u of directoryUsers) {
      map[u.id] = u;
    }
    for (const c of conversations) {
      if (c.peerUser && !map[c.peerUser.id]) {
        map[c.peerUser.id] = c.peerUser;
      }
    }
    return map;
  }, [user, directoryUsers, conversations]);

  const handleProfileUpdated = useCallback((updatedUser: PublicUser) => {
    setUser((prev) => (prev && prev.id === updatedUser.id ? updatedUser : prev));
    setDirectoryUsers((prev) => prev.map((u) => (u.id === updatedUser.id ? updatedUser : u)));
    setConversations((prev) =>
      prev.map((c) =>
        c.type === "dm" && (c.peerUser?.id === updatedUser.id || c.peerUserId === updatedUser.id)
          ? { ...c, title: updatedUser.displayName, peerUser: updatedUser }
          : c,
      ),
    );
    setViewingProfileUser((prev) => (prev && prev.id === updatedUser.id ? updatedUser : prev));
  }, []);

  const handleOpenUserProfileById = useCallback(
    (userId: string) => {
      if (!token) return;
      const cached = usersById[userId] ?? null;
      if (cached) {
        setViewingProfileUser(cached);
      }
      void api
        .getUserProfile(token, userId)
        .then((res) => {
          setViewingProfileUser(res.user);
          handleProfileUpdated(res.user);
        })
        .catch(() => {
          // Keep cached user if fetch fails
        });
    },
    [token, usersById, handleProfileUpdated],
  );

  const renderActiveMeetingRoom = (canMinimize: boolean) => {
    if (!activeCall) return null;
    return (
      <Suspense
        fallback={
          <div
            className={
              canMinimize
                ? "fixed inset-0 z-50 flex h-[100dvh] w-full items-center justify-center bg-[#18191B] text-slate-300"
                : "flex min-h-screen items-center justify-center bg-[#18191B] text-slate-300"
            }
          >
            <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
          </div>
        }
      >
        <MeetingRoom
          key={activeCall.session.meeting.id}
          session={activeCall.session}
          userToken={token}
          userRole={user?.role}
          initialMediaConfig={activeCall.mediaConfig}
          directCallId={activeCall.directCallId ?? null}
          directCallRinging={activeCall.directCallRinging ?? false}
          canMinimize={canMinimize}
          isMinimized={canMinimize ? isCallMinimized : false}
          onMinimize={canMinimize ? () => setIsCallMinimized(true) : undefined}
          onExpand={canMinimize ? () => setIsCallMinimized(false) : undefined}
          desktopHeaderSlot={canMinimize ? desktopCallHeaderSlot : null}
          mobileHeaderSlot={canMinimize ? mobileCallHeaderSlot : null}
          onSessionRefreshed={(freshSession, directCallStatus) => {
            setActiveCall((prev) =>
              prev
                ? {
                    ...prev,
                    session: freshSession,
                    ...(directCallStatus !== undefined
                      ? { directCallRinging: directCallStatus === "ringing" }
                      : {}),
                  }
                : prev,
            );
          }}
          onCallEndedRemotely={(reasonMessage) => {
            clearActiveCallRecovery();
            setIsCallMinimized(false);
            setActiveBreakoutRoomName(null);
            if (reasonMessage) {
              setWorkspaceError(reasonMessage);
            }
            setActiveCall(null);
            setRecordingsRefreshNonce((n) => n + 1);
            if (token) {
              void refreshConversations(token);
            }
          }}
          onBreakoutRoomChange={setActiveBreakoutRoomName}
          onLeave={() => {
            clearActiveCallRecovery();
            setIsCallMinimized(false);
            setActiveBreakoutRoomName(null);
            setActiveCall(null);
            setRecordingsRefreshNonce((n) => n + 1);
            if (token) {
              void refreshConversations(token);
              if (user && user.role !== "guest") {
                api
                  .listMeetings(token)
                  .then((res) => {
                    setMeetings(res.meetings);
                    setSelectedMeeting((prev) =>
                      prev ? (res.meetings.find((m) => m.id === prev.id) ?? prev) : prev,
                    );
                  })
                  .catch(() => {});
              }
            }
          }}
        />
      </Suspense>
    );
  };

  const renderGlobalCallAndToastOverlays = () => (
    <>
      <IncomingCallModal
        call={incomingCall}
        isCallWaiting={Boolean(activeCall)}
        busy={callBusy}
        onAccept={() => void handleAcceptIncomingCall()}
        onDecline={() => void handleDeclineIncomingCall()}
      />

      {(workspaceToasts.length > 0 || messageToasts.length > 0) && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed top-4 right-4 z-[110] flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2.5"
        >
          {messageToasts.map((toast) => (
            <MessageNotificationToastCard
              key={toast.id}
              toast={toast}
              onOpen={handleOpenToastConversation}
              onDismiss={(id) =>
                setMessageToasts((prev) => prev.filter((item) => item.id !== id))
              }
            />
          ))}
          <WorkspaceToastStack
            embedded
            toasts={workspaceToasts}
            onDismiss={dismissToast}
          />
        </div>
      )}
    </>
  );

  // 1. Активный звонок ВКС для анонимного гостя (без авторизованного workspace)
  if (activeCall && (!user || !token)) {
    return (
      <>
        {renderActiveMeetingRoom(false)}
        {renderGlobalCallAndToastOverlays()}
      </>
    );
  }

  // 2. Комната ожидания (лобби) для гостя
  if (lobbyWaiting) {
    return (
      <>
        <div
          data-testid="guest-waiting-room"
          className="flex min-h-screen items-center justify-center bg-[#0e1621] p-4 text-slate-100"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#17212b] p-8 text-center shadow-2xl space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-sky-500/30 bg-sky-500/10 text-sky-400">
              <Loader2 className="h-7 w-7 animate-spin" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-xl font-semibold text-white">{lobbyWaiting.meeting.title}</h1>
              <p className="text-sm text-slate-300">Ожидаем допуска организатором...</p>
            </div>
            <p className="text-xs text-slate-400">
              Как только организатор примет запрос, вы автоматически подключитесь к встрече с
              выбранными настройками камеры и микрофона.
            </p>
            <button
              type="button"
              onClick={() => setLobbyWaiting(null)}
              className="w-full rounded-xl border border-white/10 bg-[#242f3d] px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-[#2c394a] transition cursor-pointer"
            >
              Отменить
            </button>
          </div>
        </div>
        {renderGlobalCallAndToastOverlays()}
      </>
    );
  }

  // 3. Pre-Join экран для сотрудника (из дашборда)
  if (preJoinMeeting && user && token && !activeCall) {
    return (
      <>
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-[#0e1621] p-4 text-slate-300">
              <div className="inline-flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#17212b] px-5 py-4 text-sm">
                <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                Загрузка экрана подключения...
              </div>
            </div>
          }
        >
          <PreJoinScreen
            isGuest={false}
            allowMemeBackgrounds={!isExternalUser}
            meetingTitle={preJoinMeeting.title}
            meetingSlug={preJoinMeeting.inviteSlug}
            lobbyEnabled={preJoinMeeting.lobbyEnabled}
            initialDisplayName={user.displayName}
            error={joinError}
            joining={joiningMeeting}
            onBack={() => {
              setPreJoinMeeting(null);
              setJoinError(null);
            }}
            onJoin={(mediaConfig) => handleEmployeePreJoinJoin(mediaConfig, preJoinMeeting.id)}
          />
        </Suspense>
        {renderGlobalCallAndToastOverlays()}
      </>
    );
  }

  // 4. Прямая ссылка /m/:slug для уже авторизованного сотрудника
  if (guestSlug && user && token && !activeCall) {
    if (guestLoading) {
      return (
        <>
          <div className="flex min-h-screen items-center justify-center bg-[#0e1621] p-4 text-slate-300">
            <div className="inline-flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#17212b] px-5 py-4 text-sm">
              <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
              Загрузка встречи...
            </div>
          </div>
          {renderGlobalCallAndToastOverlays()}
        </>
      );
    }

    if (!guestMeetingInfo) {
      return (
        <>
          <div className="flex min-h-screen items-center justify-center bg-[#0e1621] p-4 text-slate-100">
            <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#17212b] p-6 text-center shadow-xl space-y-4">
              <h1 className="text-lg font-semibold text-white">Встреча недоступна</h1>
              <p className="text-sm text-rose-300">{guestError || "Встреча не найдена"}</p>
              <button
                type="button"
                onClick={() => {
                  window.history.replaceState(null, "", "/");
                  setGuestSlug(null);
                  setJoinError(null);
                }}
                className="rounded-lg bg-[#3390ec] px-4 py-2 text-sm font-medium text-white hover:bg-[#2b82da] transition"
              >
                Вернуться к встречам
              </button>
            </div>
          </div>
          {renderGlobalCallAndToastOverlays()}
        </>
      );
    }

    return (
      <>
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-[#0e1621] p-4 text-slate-300">
              <div className="inline-flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#17212b] px-5 py-4 text-sm">
                <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                Загрузка экрана подключения...
              </div>
            </div>
          }
        >
          <PreJoinScreen
            isGuest={false}
            allowMemeBackgrounds={!isExternalUser}
            meetingTitle={guestMeetingInfo.title}
            meetingSlug={guestMeetingInfo.inviteSlug}
            lobbyEnabled={guestMeetingInfo.lobbyEnabled}
            initialDisplayName={user.displayName}
            error={joinError}
            joining={joiningMeeting}
            onBack={() => {
              window.history.replaceState(null, "", "/");
              setGuestSlug(null);
              setJoinError(null);
            }}
            onJoin={(mediaConfig) => handleEmployeePreJoinJoin(mediaConfig, guestMeetingInfo.id)}
          />
        </Suspense>
        {renderGlobalCallAndToastOverlays()}
      </>
    );
  }

  // 5. Гостевой вход по ссылке /m/:slug (если пользователь не залогинен как сотрудник)
  if (guestSlug && !user && !guestWantsEmployeeLogin) {
    if (guestLoading) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0e1621] p-4 text-slate-300">
          <div className="inline-flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#17212b] px-5 py-4 text-sm">
            <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
            Загрузка встречи...
          </div>
        </div>
      );
    }

    if (!guestMeetingInfo && guestError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0e1621] p-4 text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#17212b] p-6 text-center shadow-xl space-y-3">
            <div className="inline-flex items-center gap-2 text-sky-400">
              <Video className="h-5 w-5" />
              <span className="text-sm font-semibold">LSM.Comms</span>
            </div>
            <h1 className="text-lg font-semibold text-white">Встреча не найдена</h1>
            <p className="text-sm text-rose-300">{guestError}</p>
          </div>
        </div>
      );
    }

    if (guestMeetingInfo && !guestMeetingInfo.allowExternalGuests) {
      return (
        <div
          data-testid="guest-external-disabled-screen"
          className="flex min-h-screen items-center justify-center bg-[#0e1621] p-4 text-slate-100"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#17212b] p-7 text-center shadow-2xl space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/15 text-amber-400">
              <Lock className="h-7 w-7" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold text-white">{guestMeetingInfo.title}</h1>
              <p className="text-sm text-amber-300">
                Подключение внешних участников отключено организатором
              </p>
              {guestMeetingInfo.description && (
                <p className="pt-1 text-xs text-slate-400">{guestMeetingInfo.description}</p>
              )}
            </div>
            <p className="text-xs text-slate-400">
              Эта встреча доступна только авторизованным сотрудникам компании. Войдите в
              корпоративный аккаунт, чтобы подключиться.
            </p>
            <button
              type="button"
              data-testid="guest-switch-to-employee-login-btn"
              onClick={() => setGuestWantsEmployeeLogin(true)}
              className="w-full rounded-xl bg-[#3390ec] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#2b82da] transition"
            >
              Войти как сотрудник
            </button>
          </div>
        </div>
      );
    }

    return (
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-[#0e1621] p-4 text-slate-300">
            <div className="inline-flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#17212b] px-5 py-4 text-sm">
              <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
              Загрузка экрана подключения...
            </div>
          </div>
        }
      >
        <PreJoinScreen
          isGuest={true}
          allowMemeBackgrounds={false}
          meetingTitle={guestMeetingInfo?.title ?? `Встреча ${guestSlug}`}
          meetingSlug={guestSlug}
          lobbyEnabled={guestMeetingInfo?.lobbyEnabled}
          error={guestError || lobbyRejectedReason}
          joining={joiningGuest}
          onJoin={handleGuestPreJoinJoin}
        />
      </Suspense>
    );
  }

  // 6. Принятие внешнего приглашения 1-на-1 (/chat-invite/:token)
  if (externalInviteToken && !user) {
    return (
      <div
        data-testid="external-invite-accept-screen"
        className="flex min-h-screen items-center justify-center bg-[#0e1621] p-4 text-slate-100"
      >
        <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#17212b] p-6 shadow-2xl space-y-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#3390ec] text-white shadow-sm shadow-[#3390ec]/25">
              <Link2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">LSM.Comms</h1>
              <p className="text-xs text-slate-400">Приглашение в личный чат 1-на-1</p>
            </div>
          </div>

          {inviteLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
              Проверка приглашения...
            </div>
          ) : !inviteInfo?.valid ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-200">
                {inviteError ||
                  inviteInfo?.reason ||
                  "Ссылка-приглашение недействительна или срок её действия истёк."}
              </div>
              <button
                type="button"
                onClick={() => {
                  window.history.replaceState(null, "", "/");
                  setExternalInviteToken(null);
                }}
                className="w-full rounded-xl border border-white/10 bg-[#242f3d] px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-[#2c394a] transition"
              >
                Перейти ко входу
              </button>
            </div>
          ) : (
            <form onSubmit={handleAcceptExternalInvite} className="space-y-4">
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 space-y-1">
                <div className="text-xs font-medium text-amber-300">
                  Вас пригласил(а):{" "}
                  <span className="font-semibold text-white">
                    {inviteInfo.inviterName || "Сотрудник компании"}
                  </span>
                </div>
                {inviteInfo.label && (
                  <div className="text-xs text-slate-200">Тема: {inviteInfo.label}</div>
                )}
                <p className="text-[11px] text-slate-400 pt-0.5">
                  Создайте гостевой аккаунт, чтобы начать переписку и звонки 1-на-1.
                </p>
              </div>

              {inviteError && (
                <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
                  {inviteError}
                </div>
              )}

              <div className="space-y-3">
                <input
                  type="text"
                  required
                  minLength={2}
                  data-testid="invite-display-name"
                  value={inviteDisplayName}
                  onChange={(e) => setInviteDisplayName(e.target.value)}
                  placeholder="Имя и фамилия"
                  className="w-full rounded-lg border border-white/10 bg-[#0e1621] px-3 py-2 text-sm text-slate-100 placeholder-slate-400 focus:border-sky-500 focus:outline-none"
                />
                <input
                  type="email"
                  required
                  data-testid="invite-email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="Email"
                  className="w-full rounded-lg border border-white/10 bg-[#0e1621] px-3 py-2 text-sm text-slate-100 placeholder-slate-400 focus:border-sky-500 focus:outline-none"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  data-testid="invite-password"
                  value={invitePassword}
                  onChange={(e) => setInvitePassword(e.target.value)}
                  placeholder="Пароль (минимум 8 символов)"
                  className="w-full rounded-lg border border-white/10 bg-[#0e1621] px-3 py-2 text-sm text-slate-100 placeholder-slate-400 focus:border-sky-500 focus:outline-none"
                />
                <div>
                  <input
                    type="password"
                    required
                    minLength={8}
                    data-testid="invite-confirm-password"
                    value={inviteConfirmPassword}
                    onChange={(e) => setInviteConfirmPassword(e.target.value)}
                    placeholder="Повторите пароль"
                    className={`w-full rounded-lg border bg-[#0e1621] px-3 py-2 text-sm text-slate-100 placeholder-slate-400 focus:outline-none ${
                      inviteConfirmPassword && invitePassword !== inviteConfirmPassword
                        ? "border-rose-500/70 focus:border-rose-500"
                        : "border-white/10 focus:border-sky-500"
                    }`}
                  />
                  {inviteConfirmPassword && invitePassword !== inviteConfirmPassword && (
                    <p className="mt-1 text-xs text-rose-400">Пароли не совпадают</p>
                  )}
                </div>
              </div>

              <button
                type="submit"
                data-testid="invite-accept-submit"
                disabled={acceptingInvite}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#3390ec] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#2b82da] disabled:opacity-50 transition"
              >
                {acceptingInvite && <Loader2 className="h-4 w-4 animate-spin" />}
                Присоединиться к чату
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // 7. Экран авторизации / регистрации сотрудника
  if (!user || !token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--lsm-bg)] p-5">
        <div className="w-full max-w-[400px] rounded-xl border border-white/[0.08] bg-[var(--lsm-surface)] p-7 shadow-xl">
          <div className="mb-6 flex items-center gap-3">
            <LsmLogoMark className="h-9 w-9" iconClassName="h-[18px] w-[18px]" />
            <div>
              <h1 className="text-[17px] font-semibold tracking-tight text-white">LSM.Comms</h1>
              <p className="text-xs text-slate-400">Корпоративные коммуникации</p>
            </div>
          </div>

          <div className="lsm-segment-track mb-5 grid grid-cols-2 rounded-lg p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setAuthMode("login");
                setConfirmPassword("");
                setAuthError(null);
              }}
              className={`rounded-md py-1.5 transition ${
                authMode === "login"
                  ? "lsm-segment-active"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Вход
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode("register");
                setConfirmPassword("");
                setAuthError(null);
              }}
              className={`rounded-md py-1.5 transition ${
                authMode === "register"
                  ? "lsm-segment-active"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Регистрация
            </button>
          </div>

          {authError && (
            <div
              data-testid="auth-error"
              className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200"
            >
              {authError}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-3.5">
            {authMode === "register" && (
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-300">Имя и фамилия</label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Иван Петров"
                  className="h-10 w-full rounded-lg border border-white/[0.12] bg-[var(--lsm-bg)] px-3 text-sm text-slate-100 placeholder-slate-400 focus:border-[var(--lsm-accent)] focus:outline-none transition"
                />
              </div>
            )}
            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-300">Корпоративный email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.local"
                className="h-10 w-full rounded-lg border border-white/[0.12] bg-[var(--lsm-bg)] px-3 text-sm text-slate-100 placeholder-slate-400 focus:border-[var(--lsm-accent)] focus:outline-none transition"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-slate-300">Пароль</label>
              <input
                type="password"
                required
                minLength={authMode === "register" ? 8 : 1}
                data-testid="auth-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={authMode === "register" ? "Минимум 8 символов" : "Введите пароль"}
                className="h-10 w-full rounded-lg border border-white/[0.12] bg-[var(--lsm-bg)] px-3 text-sm text-slate-100 placeholder-slate-400 focus:border-[var(--lsm-accent)] focus:outline-none transition"
              />
            </div>
            {authMode === "register" && (
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-300">Повторите пароль</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  data-testid="register-confirm-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Повторите пароль"
                  className={`h-10 w-full rounded-lg border bg-[var(--lsm-bg)] px-3 text-sm text-slate-100 placeholder-slate-400 focus:outline-none transition ${
                    confirmPassword && password !== confirmPassword
                      ? "border-rose-500/70 focus:border-rose-500"
                      : "border-white/[0.12] focus:border-[var(--lsm-accent)]"
                  }`}
                />
                {confirmPassword && password !== confirmPassword && (
                  <p className="mt-1 text-xs text-rose-400">Пароли не совпадают</p>
                )}
              </div>
            )}
            <button
              type="submit"
              className="mt-1 h-10 w-full rounded-lg bg-[var(--lsm-accent)] px-4 text-sm font-medium text-white hover:bg-[var(--lsm-accent-hover)] transition"
            >
              {authMode === "register" ? "Создать аккаунт" : "Войти"}
            </button>
          </form>

          {oidcEnabled && (
            <div className="mt-5 border-t border-white/[0.08] pt-4">
              <button
                type="button"
                onClick={() => {
                  window.location.href = "/api/v1/auth/oidc/login";
                }}
                className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-transparent px-4 text-xs font-medium text-slate-200 hover:bg-white/[0.05] transition"
              >
                <Shield className="h-3.5 w-3.5 text-slate-400" />
                Войти через корпоративный SSO
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Вычисляем свойства выбранного чата / канала
  const activeConversation =
    effectiveNav === "chats" &&
    selectedConversation &&
    selectedConversation.type !== "meeting" &&
    (!isExternalUser || selectedConversation.type !== "channel")
      ? selectedConversation
      : null;

  const myChatMutedUntilMs = activeConversation?.myChatMutedUntil
    ? Date.parse(activeConversation.myChatMutedUntil)
    : NaN;
  const isMyChatMuted = Number.isFinite(myChatMutedUntilMs) && myChatMutedUntilMs > Date.now();
  const myChatMutedReason = isMyChatMuted
    ? new Date(myChatMutedUntilMs).getUTCFullYear() >= 2090
      ? "Модератор ограничил отправку сообщений в этом чате"
      : `Модератор ограничил отправку сообщений до ${new Date(myChatMutedUntilMs).toLocaleString(
          "ru-RU",
          {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          },
        )}`
    : undefined;

  const canPostToConversation = activeConversation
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

  const canCommentInConversation = activeConversation
    ? !(
        isMyChatMuted ||
        activeConversation.myRole === "readonly" ||
        (activeConversation.type === "channel" && !activeConversation.commentsEnabled)
      )
    : true;

  const conversationReadOnlyReason = !canPostToConversation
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

  const conversationSubtitle = activeConversation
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

  const canManageConversationMembers = activeConversation
    ? !isExternalUser &&
      (activeConversation.myRole === "owner" ||
        activeConversation.myRole === "admin" ||
        user.role === "admin")
    : false;

  const canModerateConversation = activeConversation
    ? !isExternalUser &&
      (activeConversation.myRole === "owner" ||
        activeConversation.myRole === "admin" ||
        activeConversation.myRole === "moderator" ||
        user.role === "admin")
    : false;

  const selectedMeetingCanModerate = Boolean(
    selectedMeeting &&
      (selectedMeeting.canModerate ||
        selectedMeeting.isOrganizer ||
        selectedMeeting.isModerator ||
        user.role === "admin" ||
        selectedMeeting.participants.some(
          (p) => p.userId === user.id && (p.role === "organizer" || p.role === "moderator"),
        )),
  );

  const activePeerUserId =
    activeConversation?.type === "dm"
      ? (activeConversation.peerUser?.id ?? activeConversation.peerUserId ?? null)
      : null;
  const activePeerPresence = activePeerUserId ? (userPresences[activePeerUserId] ?? null) : null;
  const activeConversationMuted = isConversationMuted(activeConversation);

  const activePeerUser = activePeerUserId
    ? (usersById[activePeerUserId] ?? activeConversation?.peerUser ?? null)
    : null;

  const conversationHeaderActions = activeConversation ? (
    <div className="flex items-center gap-1">
      {(activeConversation.type === "dm" || activeConversation.type === "group") && (
        <button
          type="button"
          data-testid="direct-call-btn"
          disabled={startingCall}
          onClick={() => void handleStartDirectCall(activeConversation.id)}
          title="Позвонить"
          aria-label="Позвонить"
          className="lsm-call-btn inline-flex h-8 items-center gap-1.5 rounded-lg px-2 sm:px-2.5 text-xs font-medium disabled:opacity-50 transition"
        >
          {startingCall ? (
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
          onClick={() => void handleOpenMembersModal()}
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
          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition ${
            chatHeaderMenuOpen
              ? "bg-white/[0.08] text-slate-100"
              : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
          }`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
        {chatHeaderMenuOpen && (
          <div className="animate-lsm-popover absolute right-0 top-full z-40 mt-1.5 w-48 rounded-xl border border-white/[0.1] bg-[var(--lsm-surface)] p-1 text-xs text-slate-200 shadow-xl">
            <button
              type="button"
              data-testid="conv-header-mute-btn"
              disabled={prefBusyId === activeConversation.id}
              onClick={() => {
                setChatHeaderMenuOpen(false);
                void handleToggleMuteConversation(activeConversation);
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
              disabled={pinBusyId === activeConversation.id}
              onClick={() => {
                setChatHeaderMenuOpen(false);
                void handleTogglePinConversation(activeConversation);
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
                setAssignFoldersConv(activeConversation);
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
                  void handleOpenMembersModal();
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

  // 8. Единое рабочее пространство (Obsidian & Paper)
  const showMobileMain =
    effectiveNav === "contacts" ||
    effectiveNav === "calendar" ||
    effectiveNav === "admin" ||
    (effectiveNav === "mail" && !exchangeAccount) ||
    mobileDetailOpen;
  const showMobileBottomNav =
    !mobileDetailOpen ||
    effectiveNav === "contacts" ||
    effectiveNav === "calendar" ||
    effectiveNav === "admin";
  const showMobileTopHeader = !isDesktopViewport && !mobileDetailOpen;
  const hideDesktopSidebar = effectiveNav === "mail" && !exchangeAccount;

  const handleSelectNavSection = (section: NavSection) => {
    if (section === "calendar" && effectiveNav !== "calendar") {
      setCalendarViewMode((prev) =>
        prev === "assistant" ? loadSavedCalendarViewMode() : prev,
      );
    }
    setActiveNav(section);
    setMobileDetailOpen(false);
  };

  const navSectionTitle: Record<NavSection, string> = {
    chats: "Чаты",
    contacts: "Контакты",
    meetings: "Встречи",
    calendar: "Календарь",
    mail: "Почта",
    admin: "Администрирование",
  };

  return (
    <div className="flex h-[100dvh] flex-col bg-[var(--lsm-bg)] text-[var(--lsm-text)]">
      {/* Мобильный верхний бар (скрыт на десктопе и в открытом чате/встрече) */}
      {showMobileTopHeader && (
        <header className="flex md:hidden h-[52px] items-center justify-between gap-2 border-b border-white/[0.07] bg-[var(--lsm-surface)] px-3 pt-[env(safe-area-inset-top,0px)] shrink-0">
          <div className="flex min-w-0 items-center gap-2.5">
            <LsmLogoMark className="h-7 w-7" iconClassName="h-3.5 w-3.5" />
            <span className="truncate text-[15px] font-semibold tracking-tight text-white">
              {navSectionTitle[effectiveNav]}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {effectiveNav === "chats" && !isExternalUser && (
              <div className="relative" data-ui-popover-root>
                <button
                  type="button"
                  data-testid="open-compose-menu-btn"
                  onClick={() => {
                    setRailNotificationsOpen(false);
                    setRailProfileOpen(false);
                    setComposeMenuOpen((v) => !v);
                  }}
                  title="Новый чат, группа или канал"
                  aria-label="Новый чат, группа или канал"
                  className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
                    composeMenuOpen
                      ? "bg-white/[0.08] text-slate-100"
                      : "text-slate-300 hover:bg-white/[0.06] hover:text-white"
                  }`}
                >
                  <Plus className="h-[18px] w-[18px]" />
                </button>
                {composeMenuOpen && (
                  <div className="animate-lsm-popover absolute right-0 top-full z-50 mt-1.5 w-52 rounded-xl border border-white/[0.1] bg-[var(--lsm-surface)] p-1 text-xs text-slate-200 shadow-xl">
                    <button
                      type="button"
                      data-testid="open-new-dm-btn"
                      onClick={() => {
                        setComposeMenuOpen(false);
                        void handleOpenNewDm();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
                    >
                      <SquarePen className="h-3.5 w-3.5 text-slate-400" />
                      <span>Личное сообщение</span>
                    </button>
                    <button
                      type="button"
                      data-testid="open-new-group-btn"
                      onClick={() => {
                        setComposeMenuOpen(false);
                        void handleOpenNewGroupOrChannel("group");
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
                    >
                      <Users className="h-3.5 w-3.5 text-slate-400" />
                      <span>Новая группа</span>
                    </button>
                    <button
                      type="button"
                      data-testid="open-new-channel-btn"
                      onClick={() => {
                        setComposeMenuOpen(false);
                        void handleOpenNewGroupOrChannel("channel");
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
                    >
                      <Hash className="h-3.5 w-3.5 text-slate-400" />
                      <span>Новый канал</span>
                    </button>
                    <button
                      type="button"
                      data-testid="open-discover-channels-btn"
                      onClick={() => {
                        setComposeMenuOpen(false);
                        void handleOpenDiscoverChannels();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
                    >
                      <Compass className="h-3.5 w-3.5 text-slate-400" />
                      <span>Каталог каналов</span>
                    </button>
                    <div className="my-1 border-t border-white/[0.07]" />
                    <button
                      type="button"
                      data-testid="open-external-invite-btn"
                      onClick={() => {
                        setComposeMenuOpen(false);
                        setExternalInviteOpen(true);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
                    >
                      <UserPlus className="h-3.5 w-3.5 text-slate-400" />
                      <span>Пригласить внешнего</span>
                    </button>
                  </div>
                )}
              </div>
            )}
            {user.role === "admin" && (
              <button
                type="button"
                data-testid="nav-tab-admin"
                onClick={() =>
                  handleSelectNavSection(effectiveNav === "admin" ? "chats" : "admin")
                }
                title="Администрирование"
                aria-label="Администрирование"
                className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
                  effectiveNav === "admin"
                    ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)]"
                    : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
                }`}
              >
                <ShieldCheck className="h-4 w-4" />
              </button>
            )}
            <div className="relative" data-ui-popover-root>
              <button
                type="button"
                data-testid="nav-notifications-btn"
                onClick={() => {
                  setComposeMenuOpen(false);
                  setRailProfileOpen(false);
                  setRailNotificationsOpen((v) => {
                    const next = !v;
                    if (next && token) {
                      void refreshNotifications(token);
                    }
                    return next;
                  });
                }}
                title="Уведомления"
                aria-label="Уведомления"
                className={`relative flex h-8 w-8 items-center justify-center rounded-lg transition ${
                  railNotificationsOpen
                    ? "bg-white/[0.08] text-slate-100"
                    : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
                }`}
              >
                <span className="relative inline-flex items-center justify-center">
                  {soundEnabled || unreadNotificationsCount > 0 ? (
                    <Bell className="h-4 w-4" />
                  ) : (
                    <BellOff className="h-4 w-4" />
                  )}
                  {unreadNotificationsCount > 0 && (
                    <span
                      data-testid="nav-notifications-unread-badge"
                      className="absolute -right-2 -top-1.5 flex min-w-[15px] items-center justify-center rounded-full bg-[var(--lsm-accent)] px-1 text-[9px] font-semibold leading-tight text-white ring-2 ring-[var(--lsm-surface)] tabular-nums"
                    >
                      {unreadNotificationsCount > 99 ? "99+" : unreadNotificationsCount}
                    </span>
                  )}
                </span>
              </button>
              <NotificationCenterPopover
                open={railNotificationsOpen}
                onClose={() => setRailNotificationsOpen(false)}
                items={notifications}
                unreadCount={unreadNotificationsCount}
                loading={notificationsLoading}
                markingRead={notificationsMarkingRead}
                soundEnabled={soundEnabled}
                onToggleSound={handleToggleSoundNotifications}
                onOpenPushSettings={() => setNotificationModalOpen(true)}
                onMarkRead={(ids) => void handleMarkNotificationsRead(ids)}
                onMarkAllRead={() => void handleMarkAllNotificationsRead()}
                onJoinMeeting={(meetingId) => void handleJoinMeetingById(meetingId)}
                onOpenConversation={handleOpenNotificationConversation}
                onCallBack={(opts) => void handleCallBackNotification(opts)}
                placement="top-right"
                showDevicePushSettings={!getDesktopBridge()}
              />
            </div>
            <div className="relative" data-ui-popover-root>
              <button
                type="button"
                data-testid="mobile-profile-btn"
                onClick={() => {
                  setComposeMenuOpen(false);
                  setRailNotificationsOpen(false);
                  setRailProfileOpen((v) => !v);
                }}
                aria-label="Профиль"
                className="relative flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/[0.06] transition"
              >
                <UserAvatar
                  displayName={user.displayName}
                  avatarUrl={user.avatarUrl}
                  size="sm"
                  testId="mobile-self-avatar"
                />
                <span
                  data-testid="self-socket-status-dot"
                  className={`absolute bottom-0.5 right-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--lsm-surface)] ${
                    socketConnected ? "bg-emerald-500" : "bg-amber-400 animate-pulse"
                  }`}
                />
              </button>
              {railProfileOpen && (
                <div className="animate-lsm-popover absolute right-0 top-full z-50 mt-1.5 w-60 rounded-xl border border-white/[0.1] bg-[var(--lsm-surface)] p-1.5 text-xs shadow-xl">
                  <div className="border-b border-white/[0.07] px-2.5 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-semibold text-white">{user.displayName}</span>
                      <StatusEmojiBadge
                        emoji={user.statusEmoji}
                        statusText={user.statusText}
                        className="text-sm"
                        testId="mobile-profile-status-emoji"
                      />
                    </div>
                    {user.statusText && (
                      <div className="mt-0.5 truncate text-[11px] text-sky-300/90">
                        {user.statusText}
                      </div>
                    )}
                    <div className="truncate text-[11px] text-slate-400">{user.email}</div>
                  </div>
                  <button
                    type="button"
                    data-testid="open-profile-settings-btn"
                    onClick={() => {
                      setRailProfileOpen(false);
                      setProfileSettingsOpen(true);
                    }}
                    className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06] transition"
                  >
                    <Pencil className="h-3.5 w-3.5 text-slate-400" />
                    <span>Настройки профиля</span>
                  </button>
                  <button
                    type="button"
                    data-testid="open-own-profile-btn"
                    onClick={() => {
                      setRailProfileOpen(false);
                      setViewingProfileUser(user);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06] transition"
                  >
                    <BookUser className="h-3.5 w-3.5 text-slate-400" />
                    <span>Мой профиль</span>
                  </button>
                  <button
                    type="button"
                    data-testid="toggle-theme-btn"
                    onClick={() => {
                      toggleTheme();
                      setRailProfileOpen(false);
                    }}
                    className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06] transition"
                  >
                    {theme === "dark" ? (
                      <Sun className="h-3.5 w-3.5 text-slate-400" />
                    ) : (
                      <Moon className="h-3.5 w-3.5 text-slate-400" />
                    )}
                    <span>{theme === "dark" ? "Светлая тема" : "Тёмная тема"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={logout}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-rose-400 hover:bg-rose-500/10 transition"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Выйти из аккаунта</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
      )}

      {/* Слот свёрнутого созвона под шапкой (Mobile) */}
      <div ref={setMobileCallHeaderSlot} className="shrink-0" />

      {/* Слот свёрнутого созвона (Desktop — рендерится только когда активен) */}
      <div
        ref={setDesktopCallHeaderSlot}
        className="hidden md:flex empty:hidden shrink-0 items-center justify-center border-b border-white/[0.07] bg-[var(--lsm-surface)] px-4 py-1.5"
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Левый вертикальный Navigation Rail (Desktop — с чёткими подписями и режимом разворачивания) */}
        {isDesktopViewport && (
          <nav
            aria-label="Основная навигация"
            className={`hidden md:flex shrink-0 flex-col justify-between border-r border-white/[0.07] bg-[var(--lsm-rail)] py-2.5 select-none transition-[width] duration-200 ${
              navRailExpanded ? "w-[196px] px-2" : "w-[84px] px-1"
            }`}
          >
            <div className="flex flex-col gap-1">
              {/* Brand Header + Expand/Collapse toggle */}
              <div
                className={`mb-1.5 flex border-b border-white/[0.07] pb-2 ${
                  navRailExpanded
                    ? "flex-row items-center justify-between px-1.5"
                    : "flex-col items-center gap-1"
                }`}
              >
                <div
                  className={`flex items-center ${
                    navRailExpanded ? "gap-2 min-w-0" : "flex-col gap-0.5"
                  }`}
                  title="LSM.Comms"
                >
                  <LsmLogoMark className="h-8 w-8" iconClassName="h-4 w-4" />
                  {navRailExpanded ? (
                    <span className="truncate text-[13px] font-bold tracking-tight text-white">
                      LSM.Comms
                    </span>
                  ) : (
                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                      LSM
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  data-testid="nav-rail-toggle-btn"
                  aria-expanded={navRailExpanded}
                  onClick={toggleNavRailExpanded}
                  title={navRailExpanded ? "Свернуть панель" : "Развернуть панель"}
                  aria-label={navRailExpanded ? "Свернуть панель навигации" : "Развернуть панель навигации"}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 transition"
                >
                  {navRailExpanded ? (
                    <PanelLeftClose className="h-3.5 w-3.5" />
                  ) : (
                    <PanelLeftOpen className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              <button
                type="button"
                data-testid="nav-tab-chats"
                onClick={() => handleSelectNavSection("chats")}
                title="Чаты"
                aria-label="Чаты"
                className={`relative flex w-full items-center rounded-xl transition ${
                  navRailExpanded
                    ? "flex-row gap-2.5 px-3 py-2 text-left"
                    : "flex-col justify-center gap-1 px-1 py-2 text-center"
                } ${
                  effectiveNav === "chats"
                    ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)] font-semibold"
                    : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 font-medium"
                }`}
              >
                {effectiveNav === "chats" && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--lsm-accent)]"
                  />
                )}
                <span className="relative inline-flex items-center justify-center shrink-0">
                  <MessagesSquare className="h-[19px] w-[19px]" />
                  {totalUnreadMessages > 0 && (
                    <span
                      data-testid="nav-chats-unread-badge"
                      className="absolute -right-2 -top-1.5 flex min-w-[16px] items-center justify-center rounded-full bg-[var(--lsm-accent)] px-1 text-[9px] font-semibold leading-tight text-white ring-2 ring-[var(--lsm-rail)] tabular-nums"
                    >
                      {totalUnreadMessages > 99 ? "99+" : totalUnreadMessages}
                    </span>
                  )}
                </span>
                <span
                  className={
                    navRailExpanded
                      ? "truncate text-[13px] leading-tight"
                      : "w-full truncate text-[10.5px] leading-tight"
                  }
                >
                  Чаты
                </span>
              </button>

              {!isExternalUser && (
                <>
                  <button
                    type="button"
                    data-testid="nav-tab-contacts"
                    onClick={() => handleSelectNavSection("contacts")}
                    title="Контакты"
                    aria-label="Контакты"
                    className={`relative flex w-full items-center rounded-xl transition ${
                      navRailExpanded
                        ? "flex-row gap-2.5 px-3 py-2 text-left"
                        : "flex-col justify-center gap-1 px-1 py-2 text-center"
                    } ${
                      effectiveNav === "contacts"
                        ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)] font-semibold"
                        : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 font-medium"
                    }`}
                  >
                    {effectiveNav === "contacts" && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--lsm-accent)]"
                      />
                    )}
                    <span className="relative inline-flex items-center justify-center shrink-0">
                      <Users className="h-[19px] w-[19px]" />
                    </span>
                    <span
                      className={
                        navRailExpanded
                          ? "truncate text-[13px] leading-tight"
                          : "w-full truncate text-[10.5px] leading-tight"
                      }
                    >
                      Контакты
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="nav-tab-meetings"
                    onClick={() => handleSelectNavSection("meetings")}
                    title="Встречи"
                    aria-label="Встречи"
                    className={`relative flex w-full items-center rounded-xl transition ${
                      navRailExpanded
                        ? "flex-row gap-2.5 px-3 py-2 text-left"
                        : "flex-col justify-center gap-1 px-1 py-2 text-center"
                    } ${
                      effectiveNav === "meetings"
                        ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)] font-semibold"
                        : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 font-medium"
                    }`}
                  >
                    {effectiveNav === "meetings" && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--lsm-accent)]"
                      />
                    )}
                    <span className="relative inline-flex items-center justify-center shrink-0">
                      <Video className="h-[19px] w-[19px]" />
                    </span>
                    <span
                      className={
                        navRailExpanded
                          ? "truncate text-[13px] leading-tight"
                          : "w-full truncate text-[10.5px] leading-tight"
                      }
                    >
                      Встречи
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="nav-tab-calendar"
                    onClick={() => handleSelectNavSection("calendar")}
                    title="Календарь"
                    aria-label="Календарь"
                    className={`relative flex w-full items-center rounded-xl transition ${
                      navRailExpanded
                        ? "flex-row gap-2.5 px-3 py-2 text-left"
                        : "flex-col justify-center gap-1 px-1 py-2 text-center"
                    } ${
                      effectiveNav === "calendar"
                        ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)] font-semibold"
                        : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 font-medium"
                    }`}
                  >
                    {effectiveNav === "calendar" && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--lsm-accent)]"
                      />
                    )}
                    <span className="relative inline-flex items-center justify-center shrink-0">
                      <Calendar className="h-[19px] w-[19px]" />
                    </span>
                    <span
                      className={
                        navRailExpanded
                          ? "truncate text-[13px] leading-tight"
                          : "w-full text-[10px] leading-tight whitespace-nowrap"
                      }
                    >
                      Календарь
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="nav-tab-mail"
                    onClick={() => handleSelectNavSection("mail")}
                    title="Почта"
                    aria-label="Почта"
                    className={`relative flex w-full items-center rounded-xl transition ${
                      navRailExpanded
                        ? "flex-row gap-2.5 px-3 py-2 text-left"
                        : "flex-col justify-center gap-1 px-1 py-2 text-center"
                    } ${
                      effectiveNav === "mail"
                        ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)] font-semibold"
                        : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 font-medium"
                    }`}
                  >
                    {effectiveNav === "mail" && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--lsm-accent)]"
                      />
                    )}
                    <span className="relative inline-flex items-center justify-center shrink-0">
                      <Mail className="h-[19px] w-[19px]" />
                      {unreadInboxCount > 0 && (
                        <span
                          data-testid="nav-mail-unread-badge"
                          className="absolute -right-2 -top-1.5 flex min-w-[16px] items-center justify-center rounded-full bg-[var(--lsm-accent)] px-1 text-[9px] font-semibold leading-tight text-white ring-2 ring-[var(--lsm-rail)] tabular-nums"
                        >
                          {unreadInboxCount > 99 ? "99+" : unreadInboxCount}
                        </span>
                      )}
                    </span>
                    <span
                      className={
                        navRailExpanded
                          ? "truncate text-[13px] leading-tight"
                          : "w-full truncate text-[10.5px] leading-tight"
                      }
                    >
                      Почта
                    </span>
                  </button>
                </>
              )}

              {user.role === "admin" && (
                <>
                  <div className="my-1 border-t border-white/[0.07]" />
                  <button
                    type="button"
                    data-testid="nav-tab-admin"
                    onClick={() =>
                      handleSelectNavSection(effectiveNav === "admin" ? "chats" : "admin")
                    }
                    title="Администрирование"
                    aria-label="Администрирование"
                    className={`relative flex w-full items-center rounded-xl transition ${
                      navRailExpanded
                        ? "flex-row gap-2.5 px-3 py-2 text-left"
                        : "flex-col justify-center gap-1 px-1 py-2 text-center"
                    } ${
                      effectiveNav === "admin"
                        ? "bg-[var(--lsm-accent-soft)] text-[var(--lsm-accent)] font-semibold"
                        : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 font-medium"
                    }`}
                  >
                    {effectiveNav === "admin" && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--lsm-accent)]"
                      />
                    )}
                    <span className="relative inline-flex items-center justify-center shrink-0">
                      <ShieldCheck className="h-[19px] w-[19px]" />
                    </span>
                    <span
                      className={
                        navRailExpanded
                          ? "truncate text-[13px] leading-tight"
                          : "w-full truncate text-[10.5px] leading-tight"
                      }
                    >
                      Админ
                    </span>
                  </button>
                </>
              )}
            </div>

            {/* Нижний блок утилитарных кнопок Rail */}
            <div className="flex flex-col gap-1 border-t border-white/[0.07] pt-2">
              <button
                type="button"
                data-testid="toggle-theme-btn"
                onClick={toggleTheme}
                title={theme === "dark" ? "Светлая тема" : "Тёмная тема"}
                aria-label={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
                className={`flex w-full items-center rounded-xl text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 transition ${
                  navRailExpanded
                    ? "flex-row gap-2.5 px-3 py-1.5 text-left"
                    : "flex-col justify-center gap-0.5 px-1 py-1.5 text-center"
                }`}
              >
                {theme === "dark" ? (
                  <Sun className="h-[17px] w-[17px] shrink-0" />
                ) : (
                  <Moon className="h-[17px] w-[17px] shrink-0" />
                )}
                <span
                  className={
                    navRailExpanded
                      ? "truncate text-xs font-medium"
                      : "w-full truncate text-[10px] leading-tight font-medium"
                  }
                >
                  {navRailExpanded
                    ? theme === "dark"
                      ? "Светлая тема"
                      : "Тёмная тема"
                    : "Тема"}
                </span>
              </button>

              <div className="relative" data-ui-popover-root>
                <button
                  type="button"
                  data-testid="nav-notifications-btn"
                  onClick={() => {
                    setRailProfileOpen(false);
                    setRailNotificationsOpen((v) => {
                      const next = !v;
                      if (next && token) {
                        void refreshNotifications(token);
                      }
                      return next;
                    });
                  }}
                  title="Уведомления"
                  aria-label="Уведомления"
                  className={`flex w-full items-center rounded-xl transition ${
                    navRailExpanded
                      ? "flex-row gap-2.5 px-3 py-1.5 text-left"
                      : "flex-col justify-center gap-0.5 px-1 py-1.5 text-center"
                  } ${
                    railNotificationsOpen
                      ? "bg-white/[0.08] text-slate-100"
                      : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
                  }`}
                >
                  <span className="relative inline-flex items-center justify-center shrink-0">
                    {soundEnabled || unreadNotificationsCount > 0 ? (
                      <Bell className="h-[17px] w-[17px]" />
                    ) : (
                      <BellOff className="h-[17px] w-[17px]" />
                    )}
                    {unreadNotificationsCount > 0 && (
                      <span
                        data-testid="nav-notifications-unread-badge"
                        className="absolute -right-2 -top-1.5 flex min-w-[15px] items-center justify-center rounded-full bg-[var(--lsm-accent)] px-1 text-[9px] font-semibold leading-tight text-white ring-2 ring-[var(--lsm-rail)] tabular-nums"
                      >
                        {unreadNotificationsCount > 99 ? "99+" : unreadNotificationsCount}
                      </span>
                    )}
                  </span>
                  <span
                    className={
                      navRailExpanded
                        ? "truncate text-xs font-medium"
                        : "w-full truncate text-[10px] leading-tight font-medium"
                    }
                  >
                    {navRailExpanded ? "Уведомления" : "Уведомл."}
                  </span>
                </button>
                <NotificationCenterPopover
                  open={railNotificationsOpen}
                  onClose={() => setRailNotificationsOpen(false)}
                  items={notifications}
                  unreadCount={unreadNotificationsCount}
                  loading={notificationsLoading}
                  markingRead={notificationsMarkingRead}
                  soundEnabled={soundEnabled}
                  onToggleSound={handleToggleSoundNotifications}
                  onOpenPushSettings={() => setNotificationModalOpen(true)}
                  onMarkRead={(ids) => void handleMarkNotificationsRead(ids)}
                  onMarkAllRead={() => void handleMarkAllNotificationsRead()}
                  onJoinMeeting={(meetingId) => void handleJoinMeetingById(meetingId)}
                  onOpenConversation={handleOpenNotificationConversation}
                  onCallBack={(opts) => void handleCallBackNotification(opts)}
                  placement="rail"
                  showDevicePushSettings={!getDesktopBridge()}
                />
              </div>

              <div className="relative" data-ui-popover-root>
                <button
                  type="button"
                  data-testid="rail-profile-btn"
                  onClick={() => {
                    setRailNotificationsOpen(false);
                    setRailProfileOpen((v) => !v);
                  }}
                  title={`${user.displayName} (${socketConnected ? "в сети" : "переподключение..."})`}
                  aria-label="Профиль пользователя"
                  className={`relative flex w-full items-center rounded-xl hover:bg-white/[0.06] transition ${
                    navRailExpanded
                      ? "flex-row gap-2.5 px-2.5 py-1.5 text-left"
                      : "flex-col justify-center gap-0.5 px-1 py-1.5 text-center"
                  }`}
                >
                  <span className="relative inline-flex items-center justify-center shrink-0">
                    <UserAvatar
                      displayName={user.displayName}
                      avatarUrl={user.avatarUrl}
                      size="sm"
                      testId="rail-self-avatar"
                    />
                    <span
                      data-testid="self-socket-status-dot"
                      title={socketConnected ? "Соединение активно" : "Переподключение..."}
                      className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--lsm-rail)] transition-colors ${
                        socketConnected ? "bg-emerald-500" : "bg-amber-400 animate-pulse"
                      }`}
                    />
                  </span>
                  <span
                    className={
                      navRailExpanded
                        ? "truncate text-xs font-medium text-slate-200"
                        : "w-full truncate text-[10px] leading-tight font-medium text-slate-400"
                    }
                  >
                    {navRailExpanded ? user.displayName : "Профиль"}
                  </span>
                </button>
                {railProfileOpen && (
                  <div className="animate-lsm-popover absolute bottom-0 left-full z-50 ml-2 w-64 rounded-xl border border-white/[0.1] bg-[var(--lsm-surface)] p-1.5 text-xs shadow-2xl">
                    <div className="border-b border-white/[0.07] px-2.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-semibold text-white">
                            {user.displayName}
                          </span>
                          <StatusEmojiBadge
                            emoji={user.statusEmoji}
                            statusText={user.statusText}
                            className="text-sm"
                            testId="rail-profile-status-emoji"
                          />
                        </div>
                        {user.role === "admin" && (
                          <span className="rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                            Админ
                          </span>
                        )}
                        {user.role === "guest" && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                            Гость
                          </span>
                        )}
                      </div>
                      {user.statusText && (
                        <div className="mt-0.5 truncate text-[11px] text-sky-300/90">
                          {user.statusText}
                        </div>
                      )}
                      {user.jobTitle && (
                        <div className="mt-0.5 truncate text-[11px] text-slate-300/80">
                          {user.jobTitle}
                        </div>
                      )}
                      <div className="mt-0.5 truncate text-[11px] text-slate-400">
                        {user.email}
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="open-profile-settings-btn"
                      onClick={() => {
                        setRailProfileOpen(false);
                        setProfileSettingsOpen(true);
                      }}
                      className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06] transition"
                    >
                      <Pencil className="h-3.5 w-3.5 text-slate-400" />
                      <span>Настройки профиля</span>
                    </button>
                    <button
                      type="button"
                      data-testid="open-own-profile-btn"
                      onClick={() => {
                        setRailProfileOpen(false);
                        setViewingProfileUser(user);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-200 hover:bg-white/[0.06] transition"
                    >
                      <BookUser className="h-3.5 w-3.5 text-slate-400" />
                      <span>Мой профиль</span>
                    </button>
                    <button
                      type="button"
                      onClick={logout}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-rose-400 hover:bg-rose-500/10 transition"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Выйти из аккаунта</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </nav>
        )}

        {/* Левая колонка раздела */}
        {!hideDesktopSidebar && (
          <aside
            className={`${
              showMobileMain ? "hidden md:flex" : "flex"
            } w-full md:w-[312px] lg:w-[336px] shrink-0 min-h-0 flex-col border-r border-white/[0.07] bg-[var(--lsm-surface)]`}
          >
            {/* Заголовок колонки + единая кнопка создания (только на Desktop; на Mobile уже в шапке) */}
            {effectiveNav !== "calendar" && effectiveNav !== "mail" && (
              <div className="hidden md:flex h-12 shrink-0 items-center justify-between px-3.5 pt-1">
                <h2 className="text-[15px] font-semibold tracking-tight text-white">
                  {navSectionTitle[effectiveNav]}
                </h2>

                {effectiveNav === "chats" && !isExternalUser && isDesktopViewport && (
                  <div className="relative" data-ui-popover-root>
                    <button
                      type="button"
                      data-testid="open-compose-menu-btn"
                      onClick={() => setComposeMenuOpen((v) => !v)}
                      title="Новый чат, группа или канал"
                      aria-label="Новый чат, группа или канал"
                      className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                        composeMenuOpen
                          ? "bg-white/[0.08] text-slate-100"
                          : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
                      }`}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    {composeMenuOpen && (
                      <div className="animate-lsm-popover absolute right-0 top-full z-40 mt-1.5 w-52 rounded-xl border border-white/[0.1] bg-[var(--lsm-surface)] p-1 text-xs text-slate-200 shadow-xl">
                        <button
                          type="button"
                          data-testid="open-new-dm-btn"
                          onClick={() => {
                            setComposeMenuOpen(false);
                            void handleOpenNewDm();
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
                        >
                          <SquarePen className="h-3.5 w-3.5 text-slate-400" />
                          <span>Личное сообщение</span>
                        </button>
                        <button
                          type="button"
                          data-testid="open-new-group-btn"
                          onClick={() => {
                            setComposeMenuOpen(false);
                            void handleOpenNewGroupOrChannel("group");
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
                        >
                          <Users className="h-3.5 w-3.5 text-slate-400" />
                          <span>Новая группа</span>
                        </button>
                        <button
                          type="button"
                          data-testid="open-new-channel-btn"
                          onClick={() => {
                            setComposeMenuOpen(false);
                            void handleOpenNewGroupOrChannel("channel");
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
                        >
                          <Hash className="h-3.5 w-3.5 text-slate-400" />
                          <span>Новый канал</span>
                        </button>
                        <button
                          type="button"
                          data-testid="open-discover-channels-btn"
                          onClick={() => {
                            setComposeMenuOpen(false);
                            void handleOpenDiscoverChannels();
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
                        >
                          <Compass className="h-3.5 w-3.5 text-slate-400" />
                          <span>Каталог каналов</span>
                        </button>
                        <div className="my-1 border-t border-white/[0.07]" />
                        <button
                          type="button"
                          data-testid="open-external-invite-btn"
                          onClick={() => {
                            setComposeMenuOpen(false);
                            setExternalInviteOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06] transition"
                        >
                          <UserPlus className="h-3.5 w-3.5 text-slate-400" />
                          <span>Пригласить внешнего</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Поиск по сайдбару (в Контактах поиск в основной области, не дублируем) */}
            {effectiveNav !== "calendar" &&
              effectiveNav !== "mail" &&
              effectiveNav !== "admin" &&
              effectiveNav !== "contacts" && (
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

            {/* Содержимое вкладки ЧАТЫ (объединяет ЛС, группы и каналы + пользовательские папки) */}
            {effectiveNav === "chats" && (
              <>
                {/* Компактная полоса папок без визуального шума */}
                <div
                  data-testid="chat-folders-bar"
                  className="flex items-center border-b border-white/[0.07] px-2.5 pb-2"
                >
                  <div className="lsm-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                    <button
                      type="button"
                      data-testid="folder-tab-all"
                      onClick={() => setActiveFolderId("all")}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                        activeFolderId === "all"
                          ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
                          : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"
                      }`}
                    >
                      <span>Все</span>
                      <span className="text-[11px] opacity-70 tabular-nums">
                        {messengerConversations.length}
                      </span>
                    </button>

                    {chatFolders.map((folder) => {
                      const isActive = activeFolderId === folder.id;
                      const count = folderCounts.get(folder.id) ?? 0;
                      const folderUnread = folderUnreadCounts.get(folder.id) ?? 0;
                      return (
                        <div
                          key={folder.id}
                          className={`inline-flex shrink-0 items-center rounded-md transition ${
                            isActive
                              ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
                              : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"
                          }`}
                        >
                          <button
                            type="button"
                            data-testid={`folder-tab-${folder.id}`}
                            onClick={() => setActiveFolderId(folder.id)}
                            className="inline-flex items-center gap-1.5 py-1 pl-2.5 pr-1.5 text-xs font-medium"
                          >
                            <FolderIconGlyph icon={folder.icon} className="h-3.5 w-3.5 shrink-0" />
                            <span className="max-w-[110px] truncate">{folder.name}</span>
                            {folderUnread > 0 ? (
                              <span
                                data-testid={`folder-unread-${folder.id}`}
                                className="rounded-full bg-[var(--lsm-accent)] px-1.5 py-0.25 text-[10px] font-semibold text-white tabular-nums"
                              >
                                {folderUnread > 99 ? "99+" : folderUnread}
                              </span>
                            ) : (
                              <span className="text-[11px] opacity-65 tabular-nums">{count}</span>
                            )}
                          </button>
                          <button
                            type="button"
                            data-testid={`folder-edit-${folder.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenEditFolder(folder);
                            }}
                            title={`Настроить папку «${folder.name}»`}
                            aria-label={`Настроить папку ${folder.name}`}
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
                    onClick={handleOpenNewFolder}
                    title="Новая папка чатов"
                    aria-label="Новая папка чатов"
                    className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 transition"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                  </button>
                </div>

              <div className="lsm-scroll flex-1 overflow-y-auto p-1.5 space-y-0.5">
                {filteredMessengerConversations.length === 0 ? (
                  <EmptyState
                    compact
                    tone="sky"
                    icon={
                      normalizedSidebarSearch ? (
                        <Search className="h-5 w-5" />
                      ) : activeFolder ? (
                        <Folder className="h-5 w-5" />
                      ) : (
                        <MessageSquare className="h-5 w-5" />
                      )
                    }
                    title={
                      normalizedSidebarSearch
                        ? "Ничего не найдено"
                        : activeFolder
                          ? `Папка «${activeFolder.name}» пуста`
                          : "Нет чатов и каналов"
                    }
                    description={
                      normalizedSidebarSearch
                        ? "Попробуйте другой запрос или откройте глобальный поиск сообщений."
                        : activeFolder
                          ? "Добавьте нужные диалоги или каналы в эту папку."
                          : isExternalUser
                            ? "У вас пока нет доступных чатов."
                            : "Начните диалог с коллегой, создайте группу или откройте «Каталог»."
                    }
                    primaryAction={
                      normalizedSidebarSearch
                        ? {
                            label: "Сбросить поиск",
                            onClick: () => setSidebarSearch(""),
                          }
                        : activeFolder
                          ? {
                              label: "Добавить чаты в папку",
                              icon: <Pencil className="h-3.5 w-3.5" />,
                              onClick: () => handleOpenEditFolder(activeFolder),
                            }
                          : !isExternalUser
                            ? {
                                label: "Новый диалог",
                                icon: <Plus className="h-3.5 w-3.5" />,
                                onClick: () => void handleOpenNewDm(),
                              }
                            : undefined
                    }
                  />
                ) : (
                  (() => {
                    const renderConversationRow = (
                      c: ConversationSummaryDTO,
                      pinnedIndex: number,
                    ) => {
                      const isSelected = activeConversation?.id === c.id;
                      const ts = formatConversationTime(c.lastMessage?.createdAt ?? c.createdAt);
                      const isDragging = draggingPinnedId === c.id;
                      const isDragTarget =
                        dragOverPinnedId === c.id && draggingPinnedId !== null && draggingPinnedId !== c.id;
                      const unread = c.unreadCount || 0;
                      const hasMarkedUnread = Boolean(c.markedUnread);
                      const muted = isConversationMuted(c);
                      const peerId =
                        c.type === "dm" ? (c.peerUser?.id ?? c.peerUserId ?? null) : null;
                      const peerPresence = peerId ? userPresences[peerId] : undefined;
                      const typingUsers = typingByConv[c.id] ?? [];
                      const draftText = draftSnippets[c.id];
                      const isMenuOpen = openConvMenuId === c.id;

                      return (
                        <div
                          key={c.id}
                          draggable={c.isPinned && !c.isArchived}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setOpenConvMenuId((prev) => (prev === c.id ? null : c.id));
                          }}
                          onDragStart={(e) => {
                            if (!c.isPinned || c.isArchived) return;
                            setDraggingPinnedId(c.id);
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", c.id);
                          }}
                          onDragOver={(e) => {
                            if (!c.isPinned || c.isArchived || !draggingPinnedId || draggingPinnedId === c.id)
                              return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = "move";
                            if (dragOverPinnedId !== c.id) {
                              setDragOverPinnedId(c.id);
                            }
                          }}
                          onDragLeave={() => {
                            if (dragOverPinnedId === c.id) {
                              setDragOverPinnedId(null);
                            }
                          }}
                          onDrop={(e) => {
                            if (!c.isPinned || c.isArchived) return;
                            e.preventDefault();
                            const sourceId =
                              draggingPinnedId || e.dataTransfer.getData("text/plain");
                            void handleDropPinnedConversation(sourceId, c.id);
                          }}
                          onDragEnd={() => {
                            setDraggingPinnedId(null);
                            setDragOverPinnedId(null);
                          }}
                          className={`group relative flex items-center rounded-xl transition ${
                            isMenuOpen ? "z-30" : ""
                          } ${
                            isSelected
                              ? "bg-[#2b5278] text-white"
                              : c.isPinned && !c.isArchived
                                ? "bg-white/[0.025] text-slate-100 hover:bg-[#202b36]"
                                : "text-slate-100 hover:bg-[#202b36]"
                          } ${isDragging ? "opacity-50" : ""} ${
                            isDragTarget ? "ring-2 ring-sky-400/80" : ""
                          }`}
                        >
                          {c.isPinned && !c.isArchived && pinReorderMode && (
                            <div className="flex shrink-0 items-center pl-1.5 text-slate-400">
                              <GripVertical className="h-4 w-4 cursor-grab" />
                            </div>
                          )}

                          <button
                            type="button"
                            data-testid={`conv-item-${c.id}`}
                            onClick={() => {
                              setOpenConvMenuId(null);
                              setSelectedConversationId(c.id);
                              setMobileDetailOpen(true);
                            }}
                            className={`flex min-w-0 flex-1 items-center gap-3 px-2.5 py-2 text-left ${
                              c.isPinned && !c.isArchived && pinReorderMode ? "pr-16" : "pr-3"
                            }`}
                          >
                            <div className="relative shrink-0">
                              {c.type === "dm" && c.peerUser ? (
                                <UserAvatar
                                  displayName={c.peerUser.displayName || c.title}
                                  avatarUrl={
                                    (peerId ? usersById[peerId]?.avatarUrl : undefined) ??
                                    c.peerUser.avatarUrl
                                  }
                                  size="lg"
                                  className="h-11 w-11 shadow-sm"
                                  testId={`conv-avatar-${c.id}`}
                                />
                              ) : c.avatarUrl ? (
                                <img
                                  src={c.avatarUrl}
                                  alt={c.title}
                                  data-testid={`conv-avatar-${c.id}`}
                                  className="h-11 w-11 rounded-full object-cover shadow-sm ring-1 ring-white/10"
                                />
                              ) : (
                                <div
                                  className={`flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br text-sm font-semibold text-white shadow-sm ${getAvatarGradient(c.title)}`}
                                >
                                  {c.type === "channel" ? (
                                    c.isBroadcast ? (
                                      <Megaphone className="h-5 w-5" />
                                    ) : (
                                      <Hash className="h-5 w-5" />
                                    )
                                  ) : c.type === "group" ? (
                                    <Users className="h-5 w-5" />
                                  ) : (
                                    getInitials(c.title)
                                  )}
                                </div>
                              )}
                              {peerPresence &&
                                (peerPresence.status === "online" ||
                                  peerPresence.status === "in_call") && (
                                  <span
                                    data-testid={`conv-presence-${c.id}`}
                                    title={peerPresence.status === "in_call" ? "В звонке" : "В сети"}
                                    className={`absolute bottom-0 right-0 h-3 w-3 rounded-full ring-2 ring-[#17212b] ${
                                      peerPresence.status === "in_call"
                                        ? "bg-sky-400"
                                        : "bg-emerald-400"
                                    }`}
                                  />
                                )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-1">
                                  <span className="truncate text-sm font-semibold">{c.title}</span>
                                  {c.type === "dm" &&
                                    ((peerId ? usersById[peerId]?.statusEmoji : null) ??
                                      c.peerUser?.statusEmoji) && (
                                      <StatusEmojiBadge
                                        emoji={
                                          (peerId ? usersById[peerId]?.statusEmoji : null) ??
                                          c.peerUser?.statusEmoji
                                        }
                                        statusText={
                                          (peerId ? usersById[peerId]?.statusText : null) ??
                                          c.peerUser?.statusText
                                        }
                                        className="text-sm"
                                        testId={`conv-status-emoji-${c.id}`}
                                      />
                                    )}
                                  {muted && (
                                    <BellOff
                                      data-testid={`conv-muted-icon-${c.id}`}
                                      aria-label="Уведомления отключены"
                                      className={`h-3 w-3 shrink-0 ${
                                        isSelected ? "text-sky-200/80" : "text-slate-400"
                                      }`}
                                    />
                                  )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  {c.isPinned && !c.isArchived && (
                                    <Pin
                                      data-testid={`conv-pinned-icon-${c.id}`}
                                      className={`h-3 w-3 ${
                                        isSelected ? "text-sky-200" : "text-sky-400/80"
                                      }`}
                                    />
                                  )}
                                  {ts && (
                                    <span
                                      className={`text-[11px] tabular-nums ${
                                        isSelected ? "text-sky-100/80" : "text-slate-400"
                                      }`}
                                    >
                                      {ts}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="mt-0.5 flex items-center justify-between gap-2">
                                {typingUsers.length > 0 ? (
                                  <span
                                    data-testid={`conv-typing-${c.id}`}
                                    className={`truncate text-xs font-medium ${
                                      isSelected ? "text-emerald-200" : "text-emerald-400"
                                    }`}
                                  >
                                    {typingUsers.length === 1
                                      ? `${typingUsers[0]?.displayName ?? ""} печатает...`
                                      : `${typingUsers.length} печатают...`}
                                  </span>
                                ) : draftText ? (
                                  <span
                                    data-testid={`conv-draft-${c.id}`}
                                    className="truncate text-xs"
                                  >
                                    <span className="font-medium text-rose-400">Черновик:</span>{" "}
                                    <span
                                      className={isSelected ? "text-sky-100/90" : "text-slate-300"}
                                    >
                                      {draftText}
                                    </span>
                                  </span>
                                ) : (
                                  <span
                                    className={`truncate text-xs ${
                                      isSelected
                                        ? "text-[var(--lsm-text-secondary)]"
                                        : "text-slate-400"
                                    }`}
                                  >
                                    {formatLastMessageSnippet(c)}
                                  </span>
                                )}
                                <div className="flex items-center gap-1 shrink-0">
                                  {c.hasExternalMember && (
                                    <span className="rounded px-1.5 py-0.5 text-[10px] font-medium border border-amber-500/30 bg-amber-500/12 text-amber-400">
                                      Внешний
                                    </span>
                                  )}
                                  {c.type === "group" && (
                                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-slate-400 tabular-nums">
                                      {c.memberCount} уч.
                                    </span>
                                  )}
                                  {c.type === "channel" && (
                                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                                      {c.isBroadcast ? "Трансляция" : "Канал"}
                                    </span>
                                  )}
                                  {unread > 0 ? (
                                    <span
                                      data-testid={`conv-unread-badge-${c.id}`}
                                      className={`flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                                        muted
                                          ? "bg-slate-600/80 text-slate-200"
                                          : "bg-[var(--lsm-accent)] text-white"
                                      }`}
                                    >
                                      {unread > 99 ? "99+" : unread}
                                    </span>
                                  ) : hasMarkedUnread ? (
                                    <span
                                      data-testid={`conv-marked-unread-${c.id}`}
                                      title="Отмечено непрочитанным"
                                      className={`h-2.5 w-2.5 rounded-full ${
                                        isSelected
                                          ? "bg-white"
                                          : muted
                                            ? "bg-slate-500"
                                            : "bg-[#3390ec]"
                                      }`}
                                    />
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          </button>

                          {c.isPinned && !c.isArchived && pinReorderMode ? (
                            <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                              <button
                                type="button"
                                data-testid={`pin-move-up-${c.id}`}
                                disabled={pinnedIndex <= 0}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleMovePinnedConversation(c.id, "up");
                                }}
                                title="Поднять выше"
                                aria-label={`Поднять ${c.title} выше`}
                                className="rounded-lg p-1 text-slate-300 hover:bg-white/15 hover:text-white disabled:opacity-25"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                data-testid={`pin-move-down-${c.id}`}
                                disabled={pinnedIndex >= pinnedInView.length - 1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleMovePinnedConversation(c.id, "down");
                                }}
                                title="Опустить ниже"
                                aria-label={`Опустить ${c.title} ниже`}
                                className="rounded-lg p-1 text-slate-300 hover:bg-white/15 hover:text-white disabled:opacity-25"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div
                              data-conv-menu-root
                              className={`absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-lg bg-[#17212b]/95 p-0.5 shadow-sm backdrop-blur-sm transition ${
                                isMenuOpen
                                  ? "opacity-100"
                                  : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                              }`}
                            >
                              <button
                                type="button"
                                data-testid={`conv-pin-btn-${c.id}`}
                                disabled={pinBusyId === c.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleTogglePinConversation(c);
                                }}
                                title={c.isPinned ? "Открепить чат" : "Закрепить чат"}
                                aria-label={
                                  c.isPinned ? `Открепить ${c.title}` : `Закрепить ${c.title}`
                                }
                                className={`rounded-md p-1.5 transition ${
                                  c.isPinned
                                    ? "text-sky-400 hover:bg-white/10"
                                    : "text-slate-300 hover:bg-white/10 hover:text-white"
                                }`}
                              >
                                {c.isPinned ? (
                                  <PinOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Pin className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                data-testid={`conv-folders-btn-${c.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenConvMenuId(null);
                                  setAssignFoldersConv(c);
                                }}
                                title="Добавить или убрать из папок"
                                aria-label={`Папки для ${c.title}`}
                                className="rounded-md p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white"
                              >
                                <FolderPlus className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                data-testid={`conv-actions-btn-${c.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenConvMenuId((prev) => (prev === c.id ? null : c.id));
                                }}
                                title="Действия с чатом"
                                aria-label={`Действия для ${c.title}`}
                                className="rounded-md p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white"
                              >
                                <MoreVertical className="h-3.5 w-3.5" />
                              </button>

                              {isMenuOpen && (
                                <div
                                  data-testid={`conv-actions-menu-${c.id}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="absolute right-0 top-full z-40 mt-1 w-52 rounded-xl border border-white/10 bg-[#17212b] p-1 text-xs text-slate-100 shadow-2xl"
                                >
                                  <button
                                    type="button"
                                    data-testid={`conv-mute-action-${c.id}`}
                                    disabled={prefBusyId === c.id}
                                    onClick={() => void handleToggleMuteConversation(c)}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/10 disabled:opacity-50"
                                  >
                                    {muted ? (
                                      <Bell className="h-3.5 w-3.5 text-sky-400" />
                                    ) : (
                                      <BellOff className="h-3.5 w-3.5 text-amber-300" />
                                    )}
                                    <span>{muted ? "Включить звук" : "Без звука"}</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`conv-unread-action-${c.id}`}
                                    disabled={prefBusyId === c.id}
                                    onClick={() => void handleToggleUnreadConversation(c)}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/10 disabled:opacity-50"
                                  >
                                    <MailOpen className="h-3.5 w-3.5 text-sky-400" />
                                    <span>
                                      {unread > 0 || hasMarkedUnread
                                        ? "Отметить прочитанным"
                                        : "Отметить непрочитанным"}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`conv-archive-action-${c.id}`}
                                    disabled={prefBusyId === c.id}
                                    onClick={() => void handleToggleArchiveConversation(c)}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-white/10 disabled:opacity-50"
                                  >
                                    {c.isArchived ? (
                                      <ArchiveRestore className="h-3.5 w-3.5 text-emerald-400" />
                                    ) : (
                                      <Archive className="h-3.5 w-3.5 text-slate-300" />
                                    )}
                                    <span>{c.isArchived ? "Из архива" : "В архив"}</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    };

                    const archiveUnreadCount = archivedInView.reduce((acc, item) => {
                      if ((item.unreadCount || 0) > 0) return acc + item.unreadCount;
                      if (item.markedUnread) return acc + 1;
                      return acc;
                    }, 0);
                    const isArchiveOpen = archiveExpanded || Boolean(normalizedSidebarSearch);

                    return (
                      <>
                        {pinnedInView.length > 0 && (
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-between px-2.5 pt-1 pb-0.5">
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                <Pin className="h-2.5 w-2.5 text-sky-400" />
                                Закреплённые ({pinnedInView.length})
                              </span>
                              {pinnedInView.length >= 2 && (
                                <button
                                  type="button"
                                  data-testid="toggle-pin-reorder-btn"
                                  onClick={() => setPinReorderMode((v) => !v)}
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                                    pinReorderMode
                                      ? "bg-[#3390ec] text-white"
                                      : "text-sky-400 hover:bg-sky-500/15"
                                  }`}
                                >
                                  {pinReorderMode ? "Готово" : "Порядок"}
                                </button>
                              )}
                            </div>
                            {pinnedInView.map((c, idx) => renderConversationRow(c, idx))}
                            {(unpinnedInView.length > 0 || archivedInView.length > 0) && (
                              <div className="my-1.5 border-t border-white/[0.06]" />
                            )}
                          </div>
                        )}
                        {unpinnedInView.map((c) => renderConversationRow(c, -1))}
                        {archivedInView.length > 0 && (
                          <div className="mt-2 pt-1.5 border-t border-white/[0.06]">
                            <button
                              type="button"
                              data-testid="archive-section-toggle"
                              onClick={() => setArchiveExpanded((prev) => !prev)}
                              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-white/[0.05] hover:text-slate-200"
                            >
                              <span className="inline-flex items-center gap-1.5">
                                {isArchiveOpen ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                                <Archive className="h-3.5 w-3.5 text-slate-400" />
                                <span>Архив ({archivedInView.length})</span>
                              </span>
                              {archiveUnreadCount > 0 && (
                                <span className="rounded-full bg-slate-600/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-100 tabular-nums">
                                  {archiveUnreadCount > 99 ? "99+" : archiveUnreadCount}
                                </span>
                              )}
                            </button>
                            {isArchiveOpen && (
                              <div className="mt-0.5 space-y-0.5">
                                {archivedInView.map((c) => renderConversationRow(c, -1))}
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()
                )}
              </div>
            </>
          )}

          {/* Содержимое вкладки КОНТАКТЫ (быстрый фильтр по тегам/отделам) */}
          {effectiveNav === "contacts" && !isExternalUser && (
            <div className="flex flex-1 min-h-0 flex-col">
              <div className="border-b border-white/[0.06] px-3.5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Отделы и теги
              </div>
              <div className="lsm-scroll flex-1 overflow-y-auto p-2 space-y-1">
                <button
                  type="button"
                  data-testid="contacts-tag-filter-all"
                  onClick={() => setContactsTagFilter(null)}
                  className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                    contactsTagFilter === null
                      ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
                      : "text-slate-300 hover:bg-white/[0.05] hover:text-slate-100"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Users className="h-3.5 w-3.5 text-slate-400" />
                    Все сотрудники
                  </span>
                  <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                    {directoryUsers.length}
                  </span>
                </button>

                {availableTags
                  .filter(
                    (tag) =>
                      !normalizedSidebarSearch ||
                      tag.toLowerCase().includes(normalizedSidebarSearch),
                  )
                  .map((tag) => {
                    const isSelected = contactsTagFilter === tag;
                    const tagCount = directoryUsers.filter((u) => u.tags?.includes(tag)).length;
                    return (
                      <button
                        key={tag}
                        type="button"
                        data-testid={`contacts-tag-filter-${tag}`}
                        onClick={() => setContactsTagFilter(isSelected ? null : tag)}
                        className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                          isSelected
                            ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
                            : "text-slate-300 hover:bg-white/[0.05] hover:text-slate-100"
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <Tag className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="truncate">#{tag}</span>
                        </span>
                        <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                          {tagCount}
                        </span>
                      </button>
                    );
                  })}

                {availableTags.length === 0 && (
                  <div className="px-3 py-6 text-center text-xs text-slate-400">
                    Теги ещё не назначены сотрудникам.
                  </div>
                )}
              </div>

              {user.role === "admin" && (
                <div className="border-t border-white/[0.06] bg-[#141d26] px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-400">
                  <span className="font-medium text-violet-300">Режим администратора:</span>{" "}
                  нажмите иконку тега на карточке сотрудника справа, чтобы назначить отделы и теги.
                </div>
              )}
            </div>
          )}

          {/* Содержимое вкладки КАЛЕНДАРЬ (только для сотрудников) */}
          {effectiveNav === "calendar" && !isExternalUser && (
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center p-4 text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                </div>
              }
            >
              <CalendarSidebar
                anchorDate={calendarAnchorDate}
                onSelectDate={(d) => setCalendarAnchorDate(d)}
                scope={calendarScope}
                onScopeChange={setCalendarScope}
                includeInstant={calendarIncludeInstant}
                onIncludeInstantChange={setCalendarIncludeInstant}
                events={calendarEvents}
                externalEvents={externalCalendarEvents}
                selectedOccurrenceId={selectedCalendarEvent?.occurrenceId ?? null}
                selectedExternalEventId={selectedExternalEvent?.id ?? null}
                onSelectEvent={(ev) => {
                  setSelectedExternalEvent(null);
                  setSelectedCalendarEvent(ev);
                  setCalendarAnchorDate(new Date(ev.startAt));
                }}
                onSelectExternalEvent={(ext) => {
                  setSelectedCalendarEvent(null);
                  setSelectedExternalEvent(ext);
                  setCalendarAnchorDate(new Date(ext.startAt));
                }}
                onCreateMeeting={handleOpenCreateMeetingModal}
                onJoinMeeting={handleOpenPreJoin}
              />
            </Suspense>
          )}

          {/* Содержимое вкладки ПОЧТА (Exchange EWS) */}
          {effectiveNav === "mail" && !isExternalUser && (
            <Suspense
              fallback={
                <div className="flex flex-1 items-center justify-center p-4 text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                </div>
              }
            >
              <MailSidebar
                account={exchangeAccount}
                folder={mailFolder}
                folders={mailFolders}
                onFolderChange={(f) => {
                  setMailFolder(f);
                  setSelectedMailMessage(null);
                  setSelectedMailThread([]);
                }}
                onCreateFolder={handleCreateMailFolder}
                onRenameFolder={handleRenameMailFolder}
                onDeleteFolder={handleDeleteMailFolder}
                unreadInboxCount={unreadInboxCount}
                searchQuery={mailSearch}
                onSearchChange={setMailSearch}
                messages={mailMessages}
                selectedMessageId={selectedMailMessage?.id ?? null}
                selectedThreadKey={selectedMailMessage?.threadKey ?? null}
                loading={mailLoading}
                syncing={mailSyncing}
                mailSettings={mailSettings}
                onToggleGroupByConversation={handleToggleGroupByConversation}
                onSelectMessage={(m) => {
                  setMobileDetailOpen(true);
                  void handleSelectMailMessage(m);
                }}
                onSyncMail={() => void handleSyncExchangeMailNow()}
                onOpenCompose={() => {
                  if (token && !isExternalUser && directoryUsers.length === 0) {
                    void loadDirectoryUsers(token);
                  }
                  setMailComposeInitial(null);
                  setMailComposeOpen(true);
                }}
                onOpenExchangeSettings={() => {
                  setExchangeModalTab("ews");
                  setExchangeModalOpen(true);
                }}
                onOpenMailSettings={() => setMailSettingsOpen(true)}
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
              <div className="rounded-xl border border-white/[0.06] bg-[#131c26] p-3.5 space-y-1.5">
                <div className="font-semibold text-slate-200">Безопасность</div>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-400">
                  <li>Блокировка пользователя сразу обрывает его HTTP/Socket.IO сессии.</li>
                  <li>В системе всегда остаётся минимум один активный администратор.</li>
                  <li>Все административные действия фиксируются в журнале аудита.</li>
                </ul>
              </div>
            </div>
          )}

          {/* Содержимое вкладки ВСТРЕЧИ (только для сотрудников) */}
          {effectiveNav === "meetings" && !isExternalUser && (
            <>
              <div className="space-y-1.5 border-b border-white/[0.07] px-3 pb-3">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    data-testid="instant-meeting-btn"
                    disabled={startingInstantMeeting}
                    onClick={() => void handleStartInstantMeeting()}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-[var(--lsm-accent)] px-2.5 text-xs font-medium text-white hover:bg-[var(--lsm-accent-hover)] disabled:opacity-50 transition cursor-pointer"
                  >
                    <Video className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {startingInstantMeeting ? "Запуск..." : "Начать"}
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="open-schedule-meeting-modal-btn"
                    onClick={() => handleOpenCreateMeetingModal()}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-white/[0.09] bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-slate-200 hover:bg-[var(--lsm-surface-hover)] transition cursor-pointer"
                  >
                    <CalendarClock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="truncate">Запланировать</span>
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="meetings-ai-create-btn"
                  onClick={handleOpenAiMeetingModal}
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
                    icon={normalizedSidebarSearch ? <Search className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                    title={normalizedSidebarSearch ? "Встречи не найдены" : "Нет встреч ВКС"}
                    description={
                      normalizedSidebarSearch
                        ? "Попробуйте изменить строку поиска."
                        : "Создайте первую встречу, чтобы проверить видео, запись, гостевую ссылку и Плюшкина."
                    }
                    primaryAction={
                      normalizedSidebarSearch
                        ? {
                            label: "Сбросить поиск",
                            onClick: () => setSidebarSearch(""),
                          }
                        : {
                            label: "Запланировать встречу",
                            icon: <CalendarClock className="h-3.5 w-3.5" />,
                            onClick: () => handleOpenCreateMeetingModal(),
                          }
                    }
                  />
                )}

                {filteredMeetings.map((m) => {
                  const isSelected = selectedMeeting?.id === m.id;
                  return (
                    <div
                      key={m.id}
                      onClick={() => {
                        setSelectedMeeting(m);
                        setMobileDetailOpen(true);
                      }}
                      className={`cursor-pointer rounded-lg border px-3 py-2.5 transition ${
                        isSelected
                          ? "border-white/[0.09] bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
                          : "border-transparent hover:bg-white/[0.04]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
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
                            {m.scheduledAt ? (
                              <>
                                {new Date(m.scheduledAt).toLocaleString("ru-RU", {
                                  day: "2-digit",
                                  month: "2-digit",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}{" "}
                                · {m.durationMinutes} мин
                                {m.participants.length > 0 && ` · ${m.participants.length} уч.`}
                              </>
                            ) : (
                              <>
                                {m.inviteSlug} ·{" "}
                                {new Date(m.createdAt).toLocaleDateString("ru-RU", {
                                  day: "2-digit",
                                  month: "2-digit",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          </aside>
        )}

        {/* Правая область */}
        <main
          className={`${
            showMobileMain ? "flex" : "hidden md:flex"
          } flex-1 min-w-0 min-h-0 flex-col bg-[#0e1621]`}
        >
          {effectiveNav === "calendar" && !isExternalUser ? (
            <Suspense
              fallback={
                <div className="flex flex-1 min-h-0 items-center justify-center bg-[#0e1621] text-slate-400">
                  <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
                </div>
              }
            >
              <CalendarPanel
                token={token}
                users={directoryUsers}
                availableTags={availableTags}
                currentUserId={user.id}
                anchorDate={calendarAnchorDate}
                onAnchorDateChange={setCalendarAnchorDate}
                viewMode={calendarViewMode}
                onViewModeChange={handleCalendarViewModeChange}
                events={calendarEvents}
                externalEvents={externalCalendarEvents}
                exchangeAccount={exchangeAccount}
                exchangeSyncing={exchangeSyncing}
                loading={calendarLoading}
                selectedEvent={selectedCalendarEvent}
                selectedExternalEvent={selectedExternalEvent}
                onSelectEvent={(ev) => {
                  setSelectedExternalEvent(null);
                  setSelectedCalendarEvent(ev);
                }}
                onSelectExternalEvent={(ext) => {
                  setSelectedCalendarEvent(null);
                  setSelectedExternalEvent(ext);
                }}
                copiedMeetingId={copiedId}
                rsvpBusyMeetingId={rsvpBusyMeetingId}
                deletingMeetingId={deletingMeetingId}
                reschedulingMeetingId={reschedulingMeetingId}
                syncingMeetingId={syncingMeetingId}
                onCreateMeetingAt={handleOpenCreateMeetingModal}
                onOpenAiMeetingModal={handleOpenAiMeetingModal}
                onCreateMeetingFromAssistant={({
                  startDate,
                  durationMinutes,
                  participantIds,
                  externalAttendeeEmails,
                  title,
                  description,
                  recurrence,
                  allowExternalGuests,
                }) => {
                  setMeetingModalInitial(null);
                  setMeetingModalDate(startDate);
                  setMeetingModalDraft({
                    title,
                    description,
                    durationMinutes,
                    participantIds,
                    externalAttendeeEmails,
                    recurrence,
                    allowExternalGuests,
                  });
                  setMeetingModalOpen(true);
                }}
                onEditMeeting={handleOpenEditMeetingModal}
                onDeleteMeeting={handleDeleteMeeting}
                onRescheduleOccurrence={handleRescheduleOccurrence}
                onRescheduleSeries={handleRescheduleSeries}
                onCancelOccurrence={handleCancelOccurrence}
                onUpdateRsvp={handleUpdateMeetingRsvp}
                onJoinMeeting={handleOpenPreJoin}
                onCopyLink={(m) => void copyLink(m)}
                onDownloadIcs={handleDownloadMeetingIcs}
                onSyncMeetingToExchange={(m) => void handleSyncMeetingToExchange(m)}
                onOpenExchangeSettings={() => {
                  setExchangeModalTab("ews");
                  setExchangeModalOpen(true);
                }}
                onSyncExchangeCalendar={() => void handleSyncExchangeCalendarNow()}
                onOpenMeetingWorkspace={handleOpenMeetingFromCalendar}
              />
            </Suspense>
          ) : effectiveNav === "mail" && !isExternalUser ? (
            <div className="flex flex-1 min-h-0 flex-col">
              <div className="md:hidden shrink-0 flex items-center gap-2 border-b border-white/[0.06] bg-[#17212b] px-3 py-2">
                <button
                  type="button"
                  data-testid="mobile-mail-back-btn"
                  onClick={() => setMobileDetailOpen(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-sky-300 hover:bg-white/[0.06]"
                >
                  <ArrowLeft className="h-4 w-4" />
                  К списку писем
                </button>
              </div>
              <div className="flex flex-1 min-h-0 flex-col">
                <Suspense
                  fallback={
                    <div className="flex flex-1 min-h-0 items-center justify-center bg-[#0e1621] text-slate-400">
                      <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
                    </div>
                  }
                >
                  <MailPanel
                    account={exchangeAccount}
                    selectedMessage={selectedMailMessage}
                    threadMessages={selectedMailThread}
                    threadLoading={mailThreadLoading}
                    folders={mailFolders}
                    contacts={directoryUsers}
                    recentMessages={mailMessages}
                    mailSettings={mailSettings}
                    mailSettingsOpen={mailSettingsOpen}
                    mailSettingsSaving={mailSettingsSaving}
                    onCloseMailSettings={() => setMailSettingsOpen(false)}
                    onSaveMailSettings={handleSaveMailSettings}
                    composeOpen={mailComposeOpen}
                    composeInitial={mailComposeInitial}
                    sending={mailSending}
                    onCloseCompose={() => {
                      setMailComposeOpen(false);
                      setMailComposeInitial(null);
                    }}
                    onSendMail={handleSendExchangeMail}
                    onReply={handleReplyToMail}
                    onComposeToEmail={handleComposeToEmail}
                    onToggleRead={(m) => void handleToggleMailRead(m)}
                    onMoveMessage={handleMoveMailMessage}
                    onDeleteMessage={handleDeleteMailMessage}
                    onScheduleMeetingFromMail={handleScheduleMeetingFromMail}
                    onOpenExchangeSettings={() => {
                      setExchangeModalTab("ews");
                      setExchangeModalOpen(true);
                    }}
                    onOpenCompose={() => {
                      setMailComposeInitial(null);
                      setMailComposeOpen(true);
                    }}
                  />
                </Suspense>
              </div>
            </div>
          ) : effectiveNav === "admin" && user.role === "admin" ? (
            <div className="flex-1 min-h-0">
              <Suspense
                fallback={
                  <div className="flex h-full flex-1 min-h-0 items-center justify-center bg-[#0e1621] text-slate-400">
                    <Loader2 className="h-5 w-5 animate-spin text-violet-400" />
                  </div>
                }
              >
                <AdminPanel
                  token={token}
                  currentUser={user}
                  onResetUserPassword={handleResetUserPassword}
                  onUsersChanged={() => void loadDirectoryUsers(token)}
                />
              </Suspense>
            </div>
          ) : effectiveNav === "contacts" && !isExternalUser ? (
            <div className="flex-1 min-h-0">
              <Suspense
                fallback={
                  <div className="flex h-full flex-1 min-h-0 items-center justify-center bg-[#0e1621] text-slate-400">
                    <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
                  </div>
                }
              >
                <ContactsPanel
                  users={directoryUsers}
                  availableTags={availableTags}
                  currentUser={user}
                  presences={userPresences}
                  searchQuery={contactsSearch}
                  onSearchChange={setContactsSearch}
                  selectedTag={contactsTagFilter}
                  onSelectTag={setContactsTagFilter}
                  loading={contactsLoading}
                  busyUserId={contactBusyUserId}
                  onStartDm={handleStartDmFromContact}
                  onStartCall={handleStartCallFromContact}
                  onSendEmail={
                    exchangeAccount && exchangeAccount.status !== "disconnected"
                      ? handleComposeToEmail
                      : undefined
                  }
                  onOpenUserProfile={(u) => handleOpenUserProfileById(u.id)}
                  onEditOwnProfile={() => setProfileSettingsOpen(true)}
                  onUpdateUserTags={user.role === "admin" ? handleUpdateContactTags : undefined}
                  onResetUserPassword={user.role === "admin" ? handleResetUserPassword : undefined}
                />
              </Suspense>
            </div>
          ) : effectiveNav === "meetings" ? (
            selectedMeeting ? (
              <>
                {/* Карточка метаданных встречи */}
                <div className="border-b border-white/[0.06] bg-[#131c26] px-3 sm:px-4 py-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <button
                        type="button"
                        data-testid="mobile-meeting-back-btn"
                        onClick={() => setMobileDetailOpen(false)}
                        aria-label="Назад к списку встреч"
                        className="md:hidden inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-white/[0.08] hover:text-white transition"
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <span className="truncate text-sm font-semibold text-white">
                        {selectedMeeting.title}
                      </span>
                      {selectedMeeting.scheduledAt && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-200">
                          <CalendarClock className="h-3 w-3" />
                          {new Date(selectedMeeting.scheduledAt).toLocaleString("ru-RU", {
                            day: "2-digit",
                            month: "2-digit",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}{" "}
                          ({selectedMeeting.durationMinutes} мин)
                        </span>
                      )}
                      {selectedMeeting.recurrence &&
                        selectedMeeting.recurrence.frequency !== "none" && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2 py-0.5 text-[11px] text-indigo-200">
                            <Repeat className="h-3 w-3" />
                            {formatRecurrenceSummary(
                              selectedMeeting.recurrence,
                              selectedMeeting.scheduledAt,
                            )}
                          </span>
                        )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`join-meeting-${selectedMeeting.id}`}
                        onClick={() => handleOpenPreJoin(selectedMeeting)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--lsm-accent)] px-3 text-xs font-medium text-white hover:bg-[var(--lsm-accent-hover)] transition"
                      >
                        <Video className="h-3.5 w-3.5" />
                        Войти в ВКС
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyLink(selectedMeeting)}
                        title="Скопировать ссылку на встречу"
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-slate-200 hover:bg-[var(--lsm-surface-hover)] transition"
                      >
                        {copiedId === selectedMeeting.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        <span className="hidden sm:inline">
                          {copiedId === selectedMeeting.id ? "Скопировано" : "Ссылка"}
                        </span>
                      </button>
                      {selectedMeeting.isOrganizer && (
                        <button
                          type="button"
                          data-testid="meeting-header-edit-btn"
                          onClick={() => handleOpenEditMeetingModal(selectedMeeting)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[var(--lsm-surface-elevated)] px-2.5 text-xs font-medium text-slate-200 hover:bg-[var(--lsm-surface-hover)] transition"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" />
                          <span className="hidden sm:inline">Настройки</span>
                        </button>
                      )}
                      {(selectedMeeting.isOrganizer || user.role === "admin") &&
                        selectedMeeting.status !== "ended" && (
                          <button
                            type="button"
                            data-testid="meeting-header-end-btn"
                            onClick={() => void handleEndMeeting(selectedMeeting.id)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition"
                          >
                            <PhoneOff className="h-3.5 w-3.5" />
                            <span className="hidden md:inline">Завершить</span>
                          </button>
                        )}
                    </div>
                  </div>

                  {selectedMeeting.description && (
                    <p className="text-xs text-slate-400 line-clamp-2">
                      {selectedMeeting.description}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400 tabular-nums">
                    <span>{Math.max(1, selectedMeeting.participants.length)} участника</span>
                    <span className="opacity-40">·</span>
                    <span>
                      {selectedMeeting.allowExternalGuests
                        ? selectedMeeting.lobbyEnabled
                          ? "Внешний доступ с лобби"
                          : "Внешний доступ"
                        : "Только сотрудники"}
                    </span>
                    <span className="opacity-40">·</span>
                    <span>Запись и транскрибация</span>
                  </div>
                </div>

                <div className="flex items-center gap-1 border-b border-white/[0.07] bg-[var(--lsm-surface)] px-4 py-1.5">
                  <button
                    type="button"
                    onClick={() => setDashboardTab("chat")}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                      dashboardTab === "chat"
                        ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
                        : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Чат
                  </button>
                  <button
                    type="button"
                    data-testid="dashboard-recordings-tab"
                    onClick={() => setDashboardTab("recordings")}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                      dashboardTab === "recordings"
                        ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
                        : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"
                    }`}
                  >
                    {selectedMeeting.canAccessRecordings ? (
                      <Film className="h-3.5 w-3.5" />
                    ) : (
                      <Lock className="h-3.5 w-3.5 opacity-70" />
                    )}
                    <span className="tabular-nums">
                      Записи ({selectedMeeting.canAccessRecordings ? recordings.length : "—"})
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="dashboard-transcripts-tab"
                    onClick={() => setDashboardTab("transcripts")}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                      dashboardTab === "transcripts"
                        ? "bg-[var(--lsm-selection-bg)] text-[var(--lsm-selection-text)]"
                        : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"
                    }`}
                  >
                    {selectedMeeting.canAccessTranscript ? (
                      <FileText className="h-3.5 w-3.5" />
                    ) : (
                      <Lock className="h-3.5 w-3.5 opacity-70" />
                    )}
                    <span className="tabular-nums">
                      Транскрибация ({selectedMeeting.canAccessTranscript ? transcripts.length : "—"})
                    </span>
                  </button>
                </div>

                {dashboardTab === "recordings" ? (
                  <div
                    data-testid="recordings-panel"
                    className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-slate-100">
                        Записи встречи: {selectedMeeting.title}
                      </h2>
                      <span className="text-xs text-slate-400">
                        Доступ: {ACCESS_POLICY_LABELS_RU[selectedMeeting.recordingAccess]}
                      </span>
                    </div>

                    {!selectedMeeting.canAccessRecordings || recordingsError ? (
                      <div
                        data-testid="recordings-access-denied"
                        className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-center space-y-2"
                      >
                        <Lock className="mx-auto h-6 w-6 text-amber-400" />
                        <div className="text-sm font-medium text-amber-200">
                          Доступ к записям ограничен
                        </div>
                        <p className="text-xs text-slate-300">
                          {recordingsError ||
                            "Организатор ограничил просмотр записей этой встречи."}
                        </p>
                      </div>
                    ) : recordings.length === 0 ? (
                      <div className="rounded-xl border border-white/[0.06] bg-[#17212b]/70 p-6 text-center text-sm text-slate-400">
                        Записей пока нет. Во время встречи нажмите «Запись» (требуется профиль
                        LiveKit Egress: <code className="text-slate-200">pnpm infra:up:recording</code>
                        ).
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-4">
                        {recordings.map((rec) => {
                          const authStreamUrl = `${rec.streamUrl}?token=${encodeURIComponent(token)}`;
                          const isAudioOnly =
                            rec.mode === "audio_only" ||
                            rec.s3Key.endsWith(".mp3") ||
                            rec.s3Key.endsWith(".ogg");
                          return (
                            <div
                              key={rec.id}
                              data-testid={`recording-item-${rec.mode}`}
                              className="rounded-xl border border-white/[0.06] bg-[#17212b] p-4 space-y-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-slate-200">
                                    {new Date(rec.createdAt).toLocaleString([], {
                                      day: "2-digit",
                                      month: "2-digit",
                                      year: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                      isAudioOnly
                                        ? "bg-emerald-500/15 text-emerald-300"
                                        : "bg-sky-500/15 text-sky-300"
                                    }`}
                                  >
                                    {isAudioOnly
                                      ? "Только звук (MP3)"
                                      : rec.layout === "speaker"
                                        ? "Видео • Докладчик (MP4)"
                                        : "Видео • Сетка + экран (MP4)"}
                                  </span>
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                      rec.status === "completed"
                                        ? "bg-emerald-500/15 text-emerald-300"
                                        : rec.status === "failed"
                                          ? "bg-red-500/15 text-red-300"
                                          : "bg-amber-500/15 text-amber-300"
                                    }`}
                                  >
                                    {rec.status === "completed"
                                      ? "Готово"
                                      : rec.status === "active"
                                        ? "Идет запись"
                                        : rec.status === "starting"
                                          ? "Запуск..."
                                          : "Ошибка"}
                                  </span>
                                  <span className="text-slate-400">
                                    Длительность: {formatDuration(rec.durationSec)}
                                  </span>
                                </div>

                                {rec.status === "completed" && (
                                  <a
                                    href={`${authStreamUrl}&download=1`}
                                    download
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#242f3d] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-[#2e3c4e]"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                    Скачать
                                  </a>
                                )}
                              </div>

                              {rec.status === "completed" &&
                                (isAudioOnly ? (
                                  <div className="rounded-lg border border-white/[0.08] bg-[#0e1621] p-3">
                                    <audio
                                      data-testid="recording-audio-player"
                                      controls
                                      preload="metadata"
                                      src={authStreamUrl}
                                      className="w-full"
                                    />
                                  </div>
                                ) : (
                                  <video
                                    data-testid="recording-video-player"
                                    controls
                                    preload="metadata"
                                    src={authStreamUrl}
                                    className="w-full max-h-[420px] rounded-lg border border-white/[0.08] bg-black"
                                  />
                                ))}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : dashboardTab === "transcripts" ? (
                  <div
                    data-testid="transcripts-panel"
                    className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-slate-100">
                        Транскрибация и итоги ИИ: {selectedMeeting.title}
                      </h2>
                      <span className="text-xs text-slate-400">
                        Доступ: {ACCESS_POLICY_LABELS_RU[selectedMeeting.transcriptAccess]}
                      </span>
                    </div>

                    {!selectedMeeting.canAccessTranscript || transcriptsError ? (
                      <div
                        data-testid="transcripts-access-denied"
                        className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-center space-y-2"
                      >
                        <Lock className="mx-auto h-6 w-6 text-amber-400" />
                        <div className="text-sm font-medium text-amber-200">
                          Доступ к транскрибации ограничен
                        </div>
                        <p className="text-xs text-slate-300">
                          {transcriptsError ||
                            "Организатор ограничил просмотр транскрибации и итогов этой встречи."}
                        </p>
                      </div>
                    ) : transcripts.length === 0 ? (
                      <div className="rounded-xl border border-white/[0.06] bg-[#17212b]/70 p-6 text-center text-sm text-slate-400">
                        Транскрибаций и итогов ИИ пока нет. Подключите ИИ-агента во время встречи,
                        чтобы получить расшифровку и резюме.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {transcripts.map((item) => (
                          <div
                            key={item.id}
                            className="rounded-xl border border-violet-500/25 bg-[#17212b] p-4 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-violet-300">
                                {item.senderName}
                              </span>
                              <span className="text-slate-400">
                                {new Date(item.createdAt).toLocaleString("ru-RU", {
                                  day: "2-digit",
                                  month: "2-digit",
                                  year: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                            </div>
                            <div className="text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                              {item.content}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex-1 min-h-0">
                    {!(activeCall && !isCallMinimized) && (
                      <ChatPanel
                        key={selectedMeeting.conversationId}
                        conversationId={selectedMeeting.conversationId}
                        token={token}
                        title={`Чат: ${selectedMeeting.title}`}
                        conversationType="meeting"
                        hideHeader
                        isEmployee={true}
                        currentUserId={user.id}
                        currentUserName={user.displayName}
                        canModerate={selectedMeetingCanModerate}
                        usersById={usersById}
                        onOpenUserProfile={handleOpenUserProfileById}
                      />
                    )}
                  </div>
                )}
              </>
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
                    onClick: () => void handleStartInstantMeeting(),
                  }}
                  secondaryAction={{
                    label: "Запланировать",
                    icon: <CalendarClock className="h-3.5 w-3.5" />,
                    onClick: () => handleOpenCreateMeetingModal(),
                  }}
                />
              </div>
            )
          ) : activeConversation ? (
            <div className="flex-1 min-h-0">
              {!(activeCall && !isCallMinimized) && (
                <ChatPanel
                  key={activeConversation.id}
                  conversationId={activeConversation.id}
                  token={token}
                  title={activeConversation.title}
                  subtitle={conversationSubtitle}
                  conversationType={activeConversation.type}
                  isBroadcast={activeConversation.isBroadcast}
                  commentsEnabled={Boolean(activeConversation.commentsEnabled)}
                  isEmployee={!isExternalUser}
                  currentUserId={user.id}
                  currentUserName={user.displayName}
                  currentUserRole={user.role}
                  canPost={canPostToConversation}
                  canComment={canCommentInConversation}
                  canModerate={canModerateConversation}
                  readOnlyReason={conversationReadOnlyReason}
                  commentReadOnlyReason={commentReadOnlyReason}
                  members={selectedMembers}
                  conversations={messengerConversations}
                  peerPresence={activePeerPresence}
                  peerLastReadAt={activeConversation.peerLastReadAt ?? null}
                  peerUser={activePeerUser}
                  usersById={usersById}
                  onOpenUserProfile={handleOpenUserProfileById}
                  conversationAvatarUrl={activeConversation.avatarUrl}
                  onOpenConversationInfo={() => setConversationInfoOpen(true)}
                  initialJumpMessageId={
                    pendingJumpTarget?.conversationId === activeConversation.id
                      ? pendingJumpTarget.messageId
                      : null
                  }
                  onJumpHandled={() => setPendingJumpTarget(null)}
                  headerActions={conversationHeaderActions}
                  onMobileBack={() => setMobileDetailOpen(false)}
                />
              )}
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
                        onClick: () => void handleOpenNewDm(),
                      }
                    : undefined
                }
              />
            </div>
          )}
        </main>
      </div>

      {/* Мобильный нижний таббар (PWA Bottom Navigation) */}
      {showMobileBottomNav && (
        <nav
          data-testid="mobile-bottom-nav"
          aria-label="Основная навигация"
          className="md:hidden pb-safe flex items-center border-t border-white/[0.08] bg-[var(--lsm-surface)] shrink-0 px-1"
        >
          <button
            type="button"
            data-testid="mobile-nav-chats"
            onClick={() => handleSelectNavSection("chats")}
            className={`flex-1 inline-flex flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] transition ${
              effectiveNav === "chats"
                ? "text-[var(--lsm-accent)] font-semibold"
                : "text-slate-400 font-medium"
            }`}
          >
            <span
              className={`relative inline-flex items-center justify-center rounded-xl px-3 py-1 transition ${
                effectiveNav === "chats" ? "bg-[var(--lsm-accent-soft)]" : ""
              }`}
            >
              <MessagesSquare className="h-[19px] w-[19px]" />
              {totalUnreadMessages > 0 && (
                <span className="absolute right-1 top-0 rounded-full bg-[var(--lsm-accent)] px-1.5 text-[9px] font-semibold leading-tight text-white ring-2 ring-[var(--lsm-surface)] tabular-nums">
                  {totalUnreadMessages > 99 ? "99+" : totalUnreadMessages}
                </span>
              )}
            </span>
            <span>Чаты</span>
          </button>

          {!isExternalUser && (
            <>
              <button
                type="button"
                data-testid="mobile-nav-contacts"
                onClick={() => handleSelectNavSection("contacts")}
                className={`flex-1 inline-flex flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] transition ${
                  effectiveNav === "contacts"
                    ? "text-[var(--lsm-accent)] font-semibold"
                    : "text-slate-400 font-medium"
                }`}
              >
                <span
                  className={`relative inline-flex items-center justify-center rounded-xl px-3 py-1 transition ${
                    effectiveNav === "contacts" ? "bg-[var(--lsm-accent-soft)]" : ""
                  }`}
                >
                  <Users className="h-[19px] w-[19px]" />
                </span>
                <span>Контакты</span>
              </button>

              <button
                type="button"
                data-testid="mobile-nav-meetings"
                onClick={() => handleSelectNavSection("meetings")}
                className={`flex-1 inline-flex flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] transition ${
                  effectiveNav === "meetings"
                    ? "text-[var(--lsm-accent)] font-semibold"
                    : "text-slate-400 font-medium"
                }`}
              >
                <span
                  className={`relative inline-flex items-center justify-center rounded-xl px-3 py-1 transition ${
                    effectiveNav === "meetings" ? "bg-[var(--lsm-accent-soft)]" : ""
                  }`}
                >
                  <Video className="h-[19px] w-[19px]" />
                </span>
                <span>Встречи</span>
              </button>

              <button
                type="button"
                data-testid="mobile-nav-calendar"
                onClick={() => handleSelectNavSection("calendar")}
                className={`flex-1 inline-flex flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] transition ${
                  effectiveNav === "calendar"
                    ? "text-[var(--lsm-accent)] font-semibold"
                    : "text-slate-400 font-medium"
                }`}
              >
                <span
                  className={`relative inline-flex items-center justify-center rounded-xl px-3 py-1 transition ${
                    effectiveNav === "calendar" ? "bg-[var(--lsm-accent-soft)]" : ""
                  }`}
                >
                  <Calendar className="h-[19px] w-[19px]" />
                </span>
                <span>Календарь</span>
              </button>

              <button
                type="button"
                data-testid="mobile-nav-mail"
                onClick={() => handleSelectNavSection("mail")}
                className={`flex-1 inline-flex flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] transition ${
                  effectiveNav === "mail"
                    ? "text-[var(--lsm-accent)] font-semibold"
                    : "text-slate-400 font-medium"
                }`}
              >
                <span
                  className={`relative inline-flex items-center justify-center rounded-xl px-3 py-1 transition ${
                    effectiveNav === "mail" ? "bg-[var(--lsm-accent-soft)]" : ""
                  }`}
                >
                  <Mail className="h-[19px] w-[19px]" />
                  {unreadInboxCount > 0 && (
                    <span className="absolute right-1 top-0 rounded-full bg-[var(--lsm-accent)] px-1.5 text-[9px] font-semibold leading-tight text-white ring-2 ring-[var(--lsm-surface)] tabular-nums">
                      {unreadInboxCount > 99 ? "99+" : unreadInboxCount}
                    </span>
                  )}
                </span>
                <span>Почта</span>
              </button>
            </>
          )}
        </nav>
      )}

      {/* Настройки Web Push и PWA */}
      {notificationModalOpen && (
        <Suspense fallback={null}>
          <NotificationSettingsModal
            open={notificationModalOpen}
            onClose={() => setNotificationModalOpen(false)}
            token={token}
            soundEnabled={soundEnabled}
            onToggleSound={handleToggleSoundNotifications}
            deferredInstallPrompt={deferredInstallPrompt}
            onTriggerInstallPrompt={async () => {
              if (!deferredInstallPrompt) return;
              await deferredInstallPrompt.prompt();
              await deferredInstallPrompt.userChoice.catch(() => {});
              setDeferredInstallPrompt(null);
            }}
          />
        </Suspense>
      )}

      {/* Настройки профиля пользователя */}
      {profileSettingsOpen && (
        <Suspense fallback={null}>
          <ProfileSettingsModal
            open={profileSettingsOpen}
            token={token}
            user={user}
            onClose={() => setProfileSettingsOpen(false)}
            onUpdated={handleProfileUpdated}
          />
        </Suspense>
      )}

      {/* Карточка профиля пользователя */}
      {viewingProfileUser !== null && (
        <Suspense fallback={null}>
          <UserProfileModal
            user={viewingProfileUser}
            currentUserId={user.id}
            presence={viewingProfileUser ? (userPresences[viewingProfileUser.id] ?? null) : null}
            onClose={() => setViewingProfileUser(null)}
            onStartDm={
              !isExternalUser ? (uid) => void handleStartDmFromContact(uid) : undefined
            }
            onStartCall={
              !isExternalUser ? (uid) => void handleStartCallFromContact(uid) : undefined
            }
            onSendEmail={
              !isExternalUser && exchangeAccount && exchangeAccount.status !== "disconnected"
                ? handleComposeToEmail
                : undefined
            }
            onEditOwnProfile={() => setProfileSettingsOpen(true)}
          />
        </Suspense>
      )}

      {/* Модальные окна папок (доступны всем авторизованным пользователям) */}
      <ChatFolderModal
        open={folderModalOpen}
        onClose={() => {
          setFolderModalOpen(false);
          setEditingFolder(null);
        }}
        initialFolder={editingFolder}
        conversations={messengerConversations}
        isExternalUser={isExternalUser}
        busy={folderBusy}
        onSave={handleSaveFolder}
        onDelete={handleDeleteFolder}
      />

      <AssignConversationFoldersModal
        open={assignFoldersConv !== null}
        onClose={() => setAssignFoldersConv(null)}
        conversation={assignFoldersConv}
        folders={chatFolders}
        busy={folderBusy}
        onSave={handleSaveConversationFolders}
        onCreateNewFolder={() => {
          setAssignFoldersConv(null);
          handleOpenNewFolder();
        }}
      />

      {/* Модальные окна мессенджера */}
      {!isExternalUser && (
        <>
          <NewDmModal
            open={newDmOpen}
            onClose={() => setNewDmOpen(false)}
            users={directoryUsers}
            currentUserId={user.id}
            busy={modalBusy}
            onStartDm={handleStartDm}
          />

          <ExternalInviteModal
            open={externalInviteOpen}
            onClose={() => setExternalInviteOpen(false)}
            onCreateInvite={async (label) => {
              const res = await api.createExternalInvite(token, label);
              return res.invite;
            }}
          />

          <NewGroupOrChannelModal
            open={newGroupOrChannelMode !== null}
            mode={newGroupOrChannelMode ?? "group"}
            onClose={() => setNewGroupOrChannelMode(null)}
            users={directoryUsers}
            currentUserId={user.id}
            busy={modalBusy}
            onSubmit={handleCreateGroupOrChannel}
          />

          <DiscoverChannelsModal
            open={discoverOpen}
            onClose={() => setDiscoverOpen(false)}
            channels={discoverChannels}
            busyId={joiningChannelId}
            onJoin={handleJoinPublicChannel}
            onOpenChannel={(channelId) => {
              setActiveNav("chats");
              setActiveFolderId("all");
              setSelectedConversationId(channelId);
              setDiscoverOpen(false);
            }}
          />

          {meetingModalOpen && (
            <Suspense fallback={null}>
              <MeetingModal
                open={meetingModalOpen}
                onClose={() => {
                  setMeetingModalOpen(false);
                  setMeetingModalInitial(null);
                  setMeetingModalDate(null);
                  setMeetingModalDraft(null);
                }}
                token={token}
                users={directoryUsers}
                availableTags={availableTags}
                currentUserId={user.id}
                initialMeeting={meetingModalInitial}
                initialDate={meetingModalDate}
                initialDraft={meetingModalDraft}
                defaultScheduled={true}
                exchangeConnected={exchangeAccount?.status === "connected"}
                defaultSyncToExchange={exchangeAccount?.pushMeetingsEnabled ?? true}
                busy={meetingModalBusy}
                onOpenAiModal={() => {
                  setMeetingModalOpen(false);
                  setMeetingModalInitial(null);
                  setMeetingModalDate(null);
                  setMeetingModalDraft(null);
                  handleOpenAiMeetingModal();
                }}
                onSubmit={handleSubmitMeetingModal}
              />
            </Suspense>
          )}

          {aiMeetingModalOpen && (
            <Suspense fallback={null}>
              <AiMeetingModal
                open={aiMeetingModalOpen}
                onClose={() => setAiMeetingModalOpen(false)}
                token={token}
                users={directoryUsers}
                currentUserId={user.id}
                exchangeConnected={exchangeAccount?.status === "connected"}
                defaultSyncToExchange={exchangeAccount?.pushMeetingsEnabled ?? true}
                busy={meetingModalBusy}
                onCreateMeeting={async (payload) => {
                  await handleSubmitMeetingModal(payload);
                  pushToast({
                    tone: "success",
                    title: "Встреча создана",
                    message: `«${payload.title}» добавлена в календарь`,
                    durationMs: 4500,
                  });
                }}
                onOpenFullForm={(draft) => {
                  setMeetingModalInitial(null);
                  setMeetingModalDate(draft.startDate);
                  setMeetingModalDraft({
                    title: draft.title,
                    description: draft.description,
                    durationMinutes: draft.durationMinutes,
                    participantIds: draft.participantIds,
                    externalAttendeeEmails: draft.externalAttendeeEmails,
                    recurrence: draft.recurrence,
                    allowExternalGuests: draft.allowExternalGuests,
                  });
                  setMeetingModalOpen(true);
                }}
              />
            </Suspense>
          )}

          {exchangeModalOpen && (
            <Suspense fallback={null}>
              <ExchangeSettingsModal
                open={exchangeModalOpen}
                onClose={() => setExchangeModalOpen(false)}
                token={token}
                userEmail={user.email}
                account={exchangeAccount}
                initialTab={exchangeModalTab}
                onAccountChanged={(acc) => {
                  setExchangeAccount(acc);
                  if (!acc) {
                    setExternalCalendarEvents([]);
                    setMailMessages([]);
                    setSelectedMailMessage(null);
                    setUnreadInboxCount(0);
                  }
                }}
                onSyncCompleted={() => {
                  void refreshMeetings(token);
                  if (effectiveNav === "calendar") {
                    void refreshCalendar(
                      token,
                      calendarAnchorDate,
                      calendarViewMode,
                      calendarScope,
                      calendarIncludeInstant,
                    );
                  }
                  if (effectiveNav === "mail") {
                    void refreshMail(token, mailFolder, mailSearch.trim() || undefined);
                  }
                }}
              />
            </Suspense>
          )}
        </>
      )}

      {conversationInfoOpen && activeConversation && (activeConversation.type === "group" || activeConversation.type === "channel") && (
        <Suspense fallback={null}>
          <ConversationInfoModal
            open={conversationInfoOpen}
            token={token}
            conversation={activeConversation}
            canManage={canManageConversationMembers}
            onClose={() => setConversationInfoOpen(false)}
            onUpdated={(updatedConv) => {
              setConversations((prev) =>
                prev.map((c) => (c.id === updatedConv.id ? updatedConv : c)),
              );
            }}
            onOpenMembers={() => setMembersModalOpen(true)}
            onLeaveConversation={handleLeaveConversation}
          />
        </Suspense>
      )}

      {activeConversation && (
        <MembersModal
          open={membersModalOpen}
          onClose={() => setMembersModalOpen(false)}
          title={activeConversation.title}
          conversationId={activeConversation.id}
          conversationType={activeConversation.type}
          description={activeConversation.description}
          isBroadcast={activeConversation.isBroadcast}
          isPublic={activeConversation.isPublic}
          commentsEnabled={Boolean(activeConversation.commentsEnabled)}
          currentUserId={user.id}
          members={selectedMembers}
          canManage={canManageConversationMembers}
          canModerate={canModerateConversation}
          availableUsers={directoryUsers}
          onAddMembers={handleAddMembers}
          onChangeRole={handleChangeMemberRole}
          onMuteMember={handleMuteConversationMember}
          onRemoveMember={handleRemoveMember}
          onUpdateConversation={handleUpdateConversation}
          onLeaveConversation={handleLeaveConversation}
        />
      )}

      <GlobalSearchModal
        open={globalSearchOpen}
        onClose={() => {
          setGlobalSearchOpen(false);
          setGlobalSearchInitialQuery("");
        }}
        token={token}
        currentConversationId={activeConversation?.id ?? null}
        initialQuery={globalSearchInitialQuery}
        onSelectResult={handleSelectGlobalSearchResult}
      />

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onToggle={() => {
          if (activeCall && !isCallMinimized) return;
          setCommandPaletteOpen((prev) => !prev);
        }}
        chats={messengerConversations}
        contacts={directoryUsers}
        meetings={meetings}
        currentTheme={theme}
        isAdmin={user.role === "admin"}
        isExternalUser={isExternalUser}
        activeTab={effectiveNav}
        onSelectChat={(chatId) => {
          setActiveNav("chats");
          setActiveFolderId("all");
          setSelectedConversationId(chatId);
          setMobileDetailOpen(true);
        }}
        onSelectContact={(contactUser) => {
          void handleStartDmFromContact(contactUser.id);
        }}
        onSelectMeeting={(meeting) => {
          setActiveNav("meetings");
          setSelectedMeeting(meeting);
          setMobileDetailOpen(true);
        }}
        onSearchMessages={(q) => {
          setGlobalSearchInitialQuery(q);
          setGlobalSearchOpen(true);
        }}
        newDm={
          isExternalUser
            ? undefined
            : () => {
                void handleOpenNewDm();
              }
        }
        newGroup={
          isExternalUser
            ? undefined
            : () => {
                void handleOpenNewGroupOrChannel("group");
              }
        }
        instantMeeting={
          isExternalUser
            ? undefined
            : () => {
                void handleStartInstantMeeting();
              }
        }
        scheduleMeeting={
          isExternalUser ? undefined : () => handleOpenCreateMeetingModal()
        }
        aiScheduleMeeting={
          isExternalUser ? undefined : () => handleOpenAiMeetingModal()
        }
        toggleTheme={toggleTheme}
        switchTab={(tab) => handleSelectNavSection(tab)}
      />

      {/* Входящие звонки, Call-Waiting и единый верхний стек уведомлений */}
      {renderGlobalCallAndToastOverlays()}

      {/* Активный созвон (развёрнутый поверх workspace или свёрнутый в шапку / плавающее окно / PiP) */}
      {activeCall && renderActiveMeetingRoom(true)}
    </div>
  );
}
