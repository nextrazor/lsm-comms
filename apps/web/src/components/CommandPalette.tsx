import type { ConversationSummaryDTO, MeetingSummary, PublicUser } from "@lsm/shared/client";
import {
  Calendar,
  CalendarPlus,
  CornerDownLeft,
  Hash,
  Mail,
  Megaphone,
  MessageSquarePlus,
  MessagesSquare,
  Moon,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { useModalA11y } from "../lib/useModalA11y";

type CommandPaletteTab = "chats" | "contacts" | "meetings" | "calendar" | "mail" | "admin";

interface CommandPaletteActions {
  newDm?: () => void;
  newGroup?: () => void;
  instantMeeting?: () => void;
  scheduleMeeting?: () => void;
  aiScheduleMeeting?: () => void;
  toggleTheme?: () => void;
  switchTab?: (tab: CommandPaletteTab) => void;
}

export interface CommandPaletteProps extends CommandPaletteActions {
  open: boolean;
  onClose: () => void;
  onOpen?: () => void;
  onToggle?: () => void;
  chats?: ConversationSummaryDTO[];
  contacts?: PublicUser[];
  meetings?: MeetingSummary[];
  onSelectChat?: (conversationId: string) => void;
  onSelectContact?: (user: PublicUser) => void;
  onSelectMeeting?: (meeting: MeetingSummary) => void;
  onSearchMessages?: (query: string) => void;
  actions?: CommandPaletteActions;
  currentTheme?: "dark" | "light";
  isAdmin?: boolean;
  isExternalUser?: boolean;
  activeTab?: CommandPaletteTab;
}

type PaletteSection = "messages" | "actions" | "chats" | "contacts" | "meetings" | "navigation";
interface PaletteItem {
  id: string;
  section: PaletteSection;
  label: string;
  subtitle?: string;
  keywords: string[];
  shortcut?: string[];
  badge?: string;
  badgeTone?: "sky" | "emerald" | "violet" | "amber";
  icon: ReactNode;
  onSelect: () => void;
}

const SECTION_LABELS: Record<PaletteSection, string> = {
  messages: "Поиск сообщений",
  actions: "Быстрые действия",
  chats: "Чаты и каналы",
  contacts: "Контакты",
  meetings: "Встречи",
  navigation: "Разделы",
};

const isApplePlatform = () =>
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad|ipod/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
      navigator.platform ??
      navigator.userAgent ??
      "",
  );

function scoreMatch(
  query: string,
  label: string,
  subtitle: string | undefined,
  keywords: string[],
): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const lbl = label.toLowerCase();
  const sub = subtitle?.toLowerCase() ?? "";
  if (lbl === q) return 120;
  if (lbl.startsWith(q)) return 95;
  if (lbl.includes(q)) return 75;
  if (keywords.some((kw) => kw.toLowerCase() === q)) return 70;
  if (keywords.some((kw) => kw.toLowerCase().startsWith(q))) return 60;
  if (keywords.some((kw) => kw.toLowerCase().includes(q))) return 45;
  if (sub.includes(q)) return 35;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const hay = `${lbl} ${sub} ${keywords.join(" ").toLowerCase()}`;
    if (tokens.every((t) => hay.includes(t))) return 30;
  }
  return 0;
}

function formatMeetingTimeHint(m: MeetingSummary): string {
  if (m.status === "active") return "Идёт сейчас";
  if (m.status === "ringing") return "Вызов";
  if (!m.scheduledAt) return "Быстрая встреча";
  const d = new Date(m.scheduledAt);
  return Number.isNaN(d.getTime())
    ? "Запланирована"
    : d.toLocaleString("ru-RU", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function getConversationSubtitle(c: ConversationSummaryDTO): string {
  const kind =
    c.type === "channel"
      ? c.isBroadcast
        ? "Канал"
        : "Открытый канал"
      : c.type === "group"
        ? `Группа · ${c.memberCount} уч.`
        : c.type === "meeting"
          ? "Чат встречи"
          : c.peerUser?.email || "Личный чат";
  return c.lastMessage?.content ? `${kind} · ${c.lastMessage.content}` : kind;
}

const BADGE_CLS = {
  emerald: "bg-emerald-500/15 text-emerald-300",
  violet: "bg-violet-500/15 text-violet-300",
  amber: "bg-amber-500/15 text-amber-300",
  sky: "bg-accent/20 text-sky-300",
} as const;

export function CommandPalette(props: CommandPaletteProps) {
  const {
    open,
    onClose,
    onOpen,
    onToggle,
    chats = [],
    contacts = [],
    meetings = [],
    onSelectChat,
    onSelectContact,
    onSelectMeeting,
    onSearchMessages,
    actions,
    currentTheme = "dark",
    isAdmin = false,
    isExternalUser = false,
    activeTab,
  } = props;
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isMac = useMemo(isApplePlatform, []);
  const modKey = isMac ? "⌘" : "Ctrl";

  const newDm = props.newDm ?? actions?.newDm;
  const newGroup = props.newGroup ?? actions?.newGroup;
  const instantMeeting = props.instantMeeting ?? actions?.instantMeeting;
  const scheduleMeeting = props.scheduleMeeting ?? actions?.scheduleMeeting;
  const aiScheduleMeeting = props.aiScheduleMeeting ?? actions?.aiScheduleMeeting;
  const toggleTheme = props.toggleTheme ?? actions?.toggleTheme;
  const switchTab = props.switchTab ?? actions?.switchTab;

  useModalA11y({ open, onClose, containerRef: dialogRef, initialFocusRef: inputRef });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        e.shiftKey ||
        (e.code !== "KeyK" && e.key.toLowerCase() !== "k")
      )
        return;
      if (open) {
        e.preventDefault();
        onClose();
      } else if (onToggle || onOpen) {
        e.preventDefault();
        (onToggle ?? onOpen)!();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, onOpen, onToggle]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  const executeItem = useCallback(
    (item: PaletteItem) => {
      onClose();
      item.onSelect();
    },
    [onClose],
  );
  const normalizedQuery = useMemo(
    () =>
      query
        .trim()
        .replace(/^[>/]+/, "")
        .trim(),
    [query],
  );

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];
    if (onSearchMessages) {
      const trimmed = query.trim();
      items.push({
        id: "action-search-messages",
        section: "messages",
        label: trimmed
          ? `Искать «${trimmed}» во всех сообщениях`
          : "Поиск по всем сообщениях".replace("сообщениях", "сообщениям"),
        subtitle: "Глобальный полнотекстовый поиск и поиск по вложениям",
        keywords: [
          "search",
          "messages",
          "global search",
          "find",
          "поиск",
          "сообщения",
          "найти",
          "файлы",
        ],
        shortcut: [modKey, "⇧", "F"],
        icon: <Search className="h-4 w-4 text-sky-400" />,
        onSelect: () => onSearchMessages(trimmed),
      });
    }
    if (newDm)
      items.push({
        id: "action-new-dm",
        section: "actions",
        label: "Новое личное сообщение",
        subtitle: "Начать диалог 1-на-1 с коллегой",
        keywords: [
          "new dm",
          "direct message",
          "dm",
          "chat",
          "write",
          "новый чат",
          "личное сообщение",
          "диалог",
          "написать",
        ],
        shortcut: [modKey, "N"],
        icon: <MessageSquarePlus className="h-4 w-4 text-sky-400" />,
        onSelect: newDm,
      });
    if (newGroup && !isExternalUser)
      items.push({
        id: "action-new-group",
        section: "actions",
        label: "Создать группу или канал",
        subtitle: "Новый групповой чат или трансляционный канал",
        keywords: [
          "new group",
          "channel",
          "create group",
          "новая группа",
          "создать группу",
          "канал",
        ],
        shortcut: [modKey, "G"],
        icon: <Users className="h-4 w-4 text-emerald-400" />,
        onSelect: newGroup,
      });
    if (instantMeeting && !isExternalUser)
      items.push({
        id: "action-instant-meeting",
        section: "actions",
        label: "Быстрая видеовстреча",
        subtitle: "Создать комнату и перейти к подключению",
        keywords: [
          "instant meeting",
          "start meeting",
          "video call",
          "meet now",
          "быстрая встреча",
          "созвон",
          "видеозвонок",
          "конференция",
        ],
        shortcut: [modKey, "M"],
        icon: <Video className="h-4 w-4 text-violet-400" />,
        onSelect: instantMeeting,
      });
    if (aiScheduleMeeting && !isExternalUser)
      items.push({
        id: "action-ai-schedule-meeting",
        section: "actions",
        label: "Создать встречу с ИИ",
        subtitle: "Описать встречу текстом или голосом, уточнить правками и подобрать слот",
        keywords: [
          "ai meeting",
          "ai draft",
          "ии встреча",
          "ии драфт",
          "умная встреча",
          "подобрать слот",
          "запланировать с ии",
        ],
        icon: <Sparkles className="h-4 w-4 text-accent" />,
        onSelect: aiScheduleMeeting,
      });
    if (scheduleMeeting && !isExternalUser)
      items.push({
        id: "action-schedule-meeting",
        section: "actions",
        label: "Запланировать встречу",
        subtitle: "Выбрать дату, время, участников и настройки доступа",
        keywords: [
          "schedule meeting",
          "plan meeting",
          "calendar event",
          "запланировать встречу",
          "новая встреча",
          "календарь",
        ],
        shortcut: [modKey, "⇧", "M"],
        icon: <CalendarPlus className="h-4 w-4 text-amber-400" />,
        onSelect: scheduleMeeting,
      });
    if (toggleTheme)
      items.push({
        id: "action-toggle-theme",
        section: "actions",
        label:
          currentTheme === "light" ? "Переключить на тёмную тему" : "Переключить на светлую тему",
        subtitle:
          currentTheme === "light"
            ? "Obsidian — тёмная рабочая тема"
            : "Paper — светлая рабочая тема",
        keywords: [
          "theme",
          "dark",
          "light",
          "appearance",
          "mode",
          "тема",
          "оформление",
          "светлая",
          "тёмная",
          "темная",
          "день",
          "ночь",
        ],
        shortcut: [modKey, "⇧", "L"],
        icon:
          currentTheme === "light" ? (
            <Moon className="h-4 w-4 text-indigo-400" />
          ) : (
            <Sun className="h-4 w-4 text-amber-400" />
          ),
        onSelect: toggleTheme,
      });

    if (onSelectChat) {
      for (const c of chats) {
        if (c.isArchived && !normalizedQuery) continue;
        const inner =
          c.type === "channel" ? (
            c.isBroadcast ? (
              <Megaphone className="h-3.5 w-3.5 text-white" />
            ) : (
              <Hash className="h-3.5 w-3.5 text-white" />
            )
          ) : c.type === "group" ? (
            <Users className="h-3.5 w-3.5 text-white" />
          ) : c.type === "meeting" ? (
            <Video className="h-3.5 w-3.5 text-white" />
          ) : (
            <span>{getInitials(c.title)}</span>
          );
        items.push({
          id: `chat-${c.id}`,
          section: "chats",
          label: c.title,
          subtitle: getConversationSubtitle(c),
          keywords: [
            c.type,
            c.peerUser?.email ?? "",
            c.peerUser?.displayName ?? "",
            c.description ?? "",
            c.lastMessage?.content ?? "",
            "chat",
            "чат",
          ].filter(Boolean),
          badge:
            c.unreadCount > 0
              ? `${c.unreadCount > 99 ? "99+" : c.unreadCount}`
              : c.isArchived
                ? "Архив"
                : undefined,
          badgeTone: c.unreadCount > 0 ? "sky" : undefined,
          icon: (
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white ${getAvatarGradient(c.title)}`}
            >
              {inner}
            </div>
          ),
          onSelect: () => onSelectChat(c.id),
        });
      }
    }
    if (onSelectContact) {
      for (const p of contacts) {
        items.push({
          id: `contact-${p.id}`,
          section: "contacts",
          label: p.displayName,
          subtitle: [p.email, p.tags.length > 0 ? p.tags.map((t) => `#${t}`).join(" ") : null]
            .filter(Boolean)
            .join(" · "),
          keywords: [
            p.email ?? "",
            p.role,
            ...p.tags,
            ...p.tags.map((t) => `#${t}`),
            "contact",
            "user",
            "контакт",
            "сотрудник",
          ].filter(Boolean),
          badge: p.role === "ai_agent" ? "AI" : p.role === "guest" ? "Внешний" : undefined,
          badgeTone: p.role === "ai_agent" ? "violet" : "amber",
          icon: (
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white ${getAvatarGradient(p.displayName)}`}
            >
              {getInitials(p.displayName)}
            </div>
          ),
          onSelect: () => onSelectContact(p),
        });
      }
    }
    if (onSelectMeeting) {
      for (const m of meetings) {
        if (m.status === "ended" && !normalizedQuery) continue;
        items.push({
          id: `meeting-${m.id}`,
          section: "meetings",
          label: m.title,
          subtitle: [
            formatMeetingTimeHint(m),
            m.organizerName ? `Организатор: ${m.organizerName}` : null,
          ]
            .filter(Boolean)
            .join(" · "),
          keywords: [
            m.inviteSlug,
            m.organizerName ?? "",
            m.description ?? "",
            "meeting",
            "call",
            "встреча",
            "созвон",
          ].filter(Boolean),
          badge: m.status === "active" ? "Идёт" : m.status === "ringing" ? "Вызов" : undefined,
          badgeTone: m.status === "active" ? "emerald" : "amber",
          icon: (
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-sky-400/25 bg-sky-500/15 text-sky-400">
              <Video className="h-3.5 w-3.5" />
            </div>
          ),
          onSelect: () => onSelectMeeting(m),
        });
      }
    }
    if (switchTab) {
      const navs: Array<{
        tab: CommandPaletteTab;
        label: string;
        subtitle: string;
        keywords: string[];
        shortcut: string[];
        icon: ReactNode;
        hidden?: boolean;
      }> = [
        {
          tab: "chats",
          label: "Раздел: Чаты",
          subtitle: "Личные диалоги, группы и каналы",
          keywords: ["chats", "messages", "messenger", "чаты", "сообщения", "мессенджер"],
          shortcut: ["1"],
          icon: <MessagesSquare className="h-4 w-4 text-sky-400" />,
        },
        {
          tab: "contacts",
          label: "Раздел: Контакты",
          subtitle: "Адресная книга сотрудников и теги отделов",
          keywords: ["contacts", "people", "directory", "users", "контакты", "люди", "сотрудники"],
          shortcut: ["2"],
          icon: <Users className="h-4 w-4 text-emerald-400" />,
          hidden: isExternalUser,
        },
        {
          tab: "meetings",
          label: "Раздел: Встречи",
          subtitle: "Активные и предстоящие видеоконференции",
          keywords: ["meetings", "video", "calls", "встречи", "вкс", "звонки"],
          shortcut: ["3"],
          icon: <Video className="h-4 w-4 text-violet-400" />,
          hidden: isExternalUser,
        },
        {
          tab: "calendar",
          label: "Раздел: Календарь",
          subtitle: "Расписание встреч и календарь Exchange",
          keywords: ["calendar", "schedule", "events", "календарь", "расписание", "события"],
          shortcut: ["4"],
          icon: <Calendar className="h-4 w-4 text-amber-400" />,
          hidden: isExternalUser,
        },
        {
          tab: "mail",
          label: "Раздел: Почта",
          subtitle: "Корпоративная почта Exchange",
          keywords: ["mail", "email", "inbox", "почта", "письма", "входящие"],
          shortcut: ["5"],
          icon: <Mail className="h-4 w-4 text-cyan-400" />,
          hidden: isExternalUser,
        },
        {
          tab: "admin",
          label: "Раздел: Админ-панель",
          subtitle: "Пользователи, квоты, аудит, вебхуки и ИИ-агент",
          keywords: ["admin", "settings", "audit", "админ", "администрирование", "настройки"],
          shortcut: ["6"],
          icon: <ShieldCheck className="h-4 w-4 text-violet-400" />,
          hidden: !isAdmin,
        },
      ];
      for (const { tab, label, subtitle, keywords, shortcut, icon, hidden } of navs) {
        if (!hidden)
          items.push({
            id: `nav-${tab}`,
            section: "navigation",
            label,
            subtitle,
            keywords,
            shortcut,
            badge: activeTab === tab ? "Открыто" : undefined,
            icon,
            onSelect: () => switchTab(tab),
          });
      }
    }
    return items;
  }, [
    activeTab,
    chats,
    contacts,
    currentTheme,
    instantMeeting,
    isAdmin,
    isExternalUser,
    meetings,
    modKey,
    newDm,
    newGroup,
    normalizedQuery,
    onSearchMessages,
    onSelectChat,
    onSelectContact,
    onSelectMeeting,
    aiScheduleMeeting,
    query,
    scheduleMeeting,
    switchTab,
    toggleTheme,
  ]);

  const filteredItems = useMemo(() => {
    if (!normalizedQuery) {
      const limits: Record<PaletteSection, number> = {
        messages: 1,
        actions: 8,
        chats: 5,
        contacts: 4,
        meetings: 4,
        navigation: 6,
      };
      const counts: Record<PaletteSection, number> = {
        messages: 0,
        actions: 0,
        chats: 0,
        contacts: 0,
        meetings: 0,
        navigation: 0,
      };
      return allItems.filter((item) => {
        if (counts[item.section] >= limits[item.section]) return false;
        counts[item.section] += 1;
        return true;
      });
    }
    return allItems
      .map((item) => ({
        item,
        score:
          item.id === "action-search-messages"
            ? 40
            : scoreMatch(normalizedQuery, item.label, item.subtitle, item.keywords),
      }))
      .filter((e) => e.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 24)
      .map((e) => e.item);
  }, [allItems, normalizedQuery]);

  const { groupedSections, orderedItems } = useMemo(() => {
    const order: PaletteSection[] = normalizedQuery
      ? ["actions", "chats", "contacts", "meetings", "navigation", "messages"]
      : ["messages", "actions", "chats", "contacts", "meetings", "navigation"];
    const map = new Map<PaletteSection, PaletteItem[]>();
    for (const it of filteredItems) {
      map.set(it.section, [...(map.get(it.section) ?? []), it]);
    }
    const flat: PaletteItem[] = [];
    const groupedSections = order.flatMap((sec) => {
      const list = map.get(sec);
      if (!list?.length) return [];
      return [
        { section: sec, entries: list.map((item) => ({ item, flatIndex: flat.push(item) - 1 })) },
      ];
    });
    return { groupedSections, orderedItems: flat };
  }, [filteredItems, normalizedQuery]);

  useEffect(() => {
    setActiveIndex((prev) => (orderedItems.length === 0 || prev >= orderedItems.length ? 0 : prev));
  }, [orderedItems.length]);
  useEffect(() => {
    itemRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const handleInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (orderedItems.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((p) => (p + 1) % orderedItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((p) => (p - 1 + orderedItems.length) % orderedItems.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIndex(orderedItems.length - 1);
    } else if (e.key === "Enter" && orderedItems[activeIndex]) {
      e.preventDefault();
      executeItem(orderedItems[activeIndex]!);
    }
  };

  if (!open) return null;
  const activeItem = orderedItems[activeIndex];

  return (
    <div
      data-testid="command-palette"
      role="dialog"
      aria-modal="true"
      aria-label="Быстрые команды и поиск"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      className="animate-lsm-fade-in fixed inset-0 z-[70] flex items-start justify-center bg-black/70 px-4 pt-[10vh] pb-6 backdrop-blur-xs"
    >
      <div
        ref={dialogRef}
        className="animate-lsm-pop flex max-h-[76vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-fg shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-line bg-surface-subtle px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-sky-400" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-activedescendant={activeItem ? `cmd-palette-item-${activeItem.id}` : undefined}
            data-testid="command-palette-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Перейти к чату, контакту, встрече или команде..."
            className="min-w-0 flex-1 bg-transparent text-sm text-fg placeholder:text-fg-dim focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Очистить запрос"
              className="rounded-full p-1 text-fg-muted hover:bg-tint-strong hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <kbd className="hidden sm:inline-flex items-center rounded border border-line bg-tint px-1.5 py-0.5 text-[10px] font-medium text-fg-muted">
            Esc
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть палитру команд"
            className="rounded-full p-1 text-fg-muted hover:bg-tint-strong hover:text-fg sm:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          id="command-palette-listbox"
          role="listbox"
          className="lsm-scroll flex-1 overflow-y-auto p-2 space-y-2"
        >
          {groupedSections.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-center">
              <UserPlus className="h-6 w-6 text-fg-dim opacity-70" />
              <p className="text-xs font-medium text-fg-secondary">Ничего не найдено</p>
              <p className="text-[11px] text-fg-dim">
                Попробуйте ввести имя коллеги, название чата или команду (например, «тема» или
                «meeting»)
              </p>
            </div>
          ) : (
            groupedSections.map(({ section, entries }) => (
              <div key={section} className="space-y-0.5">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-fg-dim">
                  {SECTION_LABELS[section]}
                </div>
                {entries.map(({ item, flatIndex }) => {
                  const isActive = flatIndex === activeIndex;
                  return (
                    <button
                      key={item.id}
                      id={`cmd-palette-item-${item.id}`}
                      ref={(el) => {
                        itemRefs.current[flatIndex] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-testid={`command-palette-item-${item.id}`}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => executeItem(item)}
                      className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition ${isActive ? "bg-selection text-selection-fg" : "text-fg hover:bg-tint"}`}
                    >
                      <div className="shrink-0">{item.icon}</div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs sm:text-sm font-medium">
                            {item.label}
                          </span>
                          {item.badge && (
                            <span
                              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${isActive ? "bg-white/20 text-white" : BADGE_CLS[item.badgeTone ?? "sky"]}`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </div>
                        {item.subtitle && (
                          <div
                            className={`truncate text-[11px] ${isActive ? "text-sky-100/80" : "text-fg-muted"}`}
                          >
                            {item.subtitle}
                          </div>
                        )}
                      </div>
                      {item.shortcut?.length ? (
                        <div className="hidden sm:flex shrink-0 items-center gap-1">
                          {item.shortcut.map((k) => (
                            <kbd
                              key={`${item.id}-kbd-${k}`}
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${isActive ? "border-white/25 bg-white/15 text-white" : "border-line bg-tint text-fg-muted"}`}
                            >
                              {k}
                            </kbd>
                          ))}
                        </div>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-subtle px-3.5 py-2 text-[11px] text-fg-muted">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-line bg-tint px-1 py-0.5 text-[10px]">↑↓</kbd>
              Навигация
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="inline-flex items-center rounded border border-line bg-tint px-1 py-0.5 text-[10px]">
                <CornerDownLeft className="h-2.5 w-2.5" />
              </kbd>
              Открыть
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-line bg-tint px-1.5 py-0.5 text-[10px]">
                Esc
              </kbd>
              Закрыть
            </span>
          </div>
          <span className="hidden sm:inline-flex items-center text-[11px] font-mono text-fg-dim">
            {isMac ? "⌘K" : "Ctrl+K"}
          </span>
        </div>
      </div>
    </div>
  );
}
