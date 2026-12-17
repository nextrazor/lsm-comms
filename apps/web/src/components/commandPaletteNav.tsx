import { Calendar, Mail, MessagesSquare, PenTool, ShieldCheck, Users, Video } from "lucide-react";
import type { ReactNode } from "react";

export type CommandPaletteTab =
  | "chats"
  | "contacts"
  | "meetings"
  | "calendar"
  | "mail"
  | "whiteboards"
  | "admin";

export type PaletteSection =
  | "messages"
  | "actions"
  | "chats"
  | "contacts"
  | "meetings"
  | "navigation";

export interface PaletteItem {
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

export function buildNavigationPaletteItems(opts: {
  activeTab?: CommandPaletteTab;
  isAdmin: boolean;
  isExternalUser: boolean;
  switchTab: (tab: CommandPaletteTab) => void;
}): PaletteItem[] {
  const { activeTab, isAdmin, isExternalUser, switchTab } = opts;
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
      tab: "whiteboards",
      label: "Раздел: Доски",
      subtitle: "Совместные доски для рисования и шаблонов",
      keywords: ["whiteboard", "boards", "draw", "miro", "excalidraw", "доски", "рисование"],
      shortcut: ["6"],
      icon: <PenTool className="h-4 w-4 text-emerald-400" />,
      hidden: isExternalUser,
    },
    {
      tab: "admin",
      label: "Раздел: Админ-панель",
      subtitle: "Пользователи, квоты, аудит, вебхуки и ИИ-агент",
      keywords: ["admin", "settings", "audit", "админ", "администрирование", "настройки"],
      shortcut: ["7"],
      icon: <ShieldCheck className="h-4 w-4 text-violet-400" />,
      hidden: !isAdmin,
    },
  ];
  return navs
    .filter((n) => !n.hidden)
    .map(({ tab, label, subtitle, keywords, shortcut, icon }) => ({
      id: `nav-${tab}`,
      section: "navigation",
      label,
      subtitle,
      keywords,
      shortcut,
      badge: activeTab === tab ? "Открыто" : undefined,
      icon,
      onSelect: () => switchTab(tab),
    }));
}
