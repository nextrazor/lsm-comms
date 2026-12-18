export interface ResizableSidebarConfig {
  storageKey: string;
  minWidth: number;
  defaultWidth: number;
  maxWidth: number;
  ariaLabel: string;
  testId: string;
}

export const SIDEBAR_KEYBOARD_STEP = 16;
export const SIDEBAR_KEYBOARD_LARGE_STEP = 32;
export const SIDEBAR_MIN_MAIN_WIDTH = 340;
export const NAV_RAIL_COLLAPSED_WIDTH = 88;
export const NAV_RAIL_EXPANDED_WIDTH = 196;

export const RESIZABLE_SIDEBARS = {
  chats: {
    storageKey: "lsm_chat_sidebar_width",
    minWidth: 260,
    defaultWidth: 336,
    maxWidth: 520,
    ariaLabel: "Изменить ширину списка чатов",
    testId: "chat-sidebar-resize-handle",
  },
  meetings: {
    storageKey: "lsm_meetings_sidebar_width",
    minWidth: 280,
    defaultWidth: 368,
    maxWidth: 540,
    ariaLabel: "Изменить ширину списка встреч",
    testId: "meetings-sidebar-resize-handle",
  },
  calendar: {
    storageKey: "lsm_calendar_sidebar_width",
    minWidth: 272,
    defaultWidth: 272,
    maxWidth: 480,
    ariaLabel: "Изменить ширину панели календаря",
    testId: "calendar-sidebar-resize-handle",
  },
  topics: {
    storageKey: "lsm_topics_sidebar_width",
    minWidth: 220,
    defaultWidth: 260,
    maxWidth: 420,
    ariaLabel: "Изменить ширину списка тем",
    testId: "topics-sidebar-resize-handle",
  },
  mailFolders: {
    storageKey: "lsm_mail_folders_sidebar_width",
    minWidth: 180,
    defaultWidth: 220,
    maxWidth: 340,
    ariaLabel: "Изменить ширину панели папок почты",
    testId: "mail-folders-resize-handle",
  },
  mailList: {
    storageKey: "lsm_mail_list_sidebar_width",
    minWidth: 260,
    defaultWidth: 340,
    maxWidth: 540,
    ariaLabel: "Изменить ширину списка писем",
    testId: "mail-list-resize-handle",
  },
} as const satisfies Record<string, ResizableSidebarConfig>;

function resolveStorage(storage?: Pick<Storage, "getItem" | "setItem"> | null) {
  if (storage !== undefined) return storage;
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function computeSidebarMaxWidth(
  config: Pick<ResizableSidebarConfig, "minWidth" | "maxWidth">,
  opts: {
    viewportWidth: number;
    reservedWidth: number;
  },
): number {
  if (!Number.isFinite(opts.viewportWidth) || opts.viewportWidth <= 0) {
    return config.maxWidth;
  }
  const reserved = Number.isFinite(opts.reservedWidth) ? Math.max(0, opts.reservedWidth) : 0;
  const available = Math.floor(opts.viewportWidth - reserved);
  return Math.max(config.minWidth, Math.min(config.maxWidth, available));
}

export function clampSidebarWidth(
  width: number,
  bounds: { minWidth: number; defaultWidth: number; maxWidth: number },
): number {
  const safeMax = Number.isFinite(bounds.maxWidth)
    ? Math.max(bounds.minWidth, Math.round(bounds.maxWidth))
    : bounds.minWidth;
  if (!Number.isFinite(width)) {
    return Math.max(bounds.minWidth, Math.min(bounds.defaultWidth, safeMax));
  }
  return Math.max(bounds.minWidth, Math.min(safeMax, Math.round(width)));
}

export function parseSidebarWidth(
  raw: string | null | undefined,
  config: Pick<ResizableSidebarConfig, "minWidth" | "defaultWidth" | "maxWidth">,
): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return clampSidebarWidth(parsed, config);
}

export function loadSavedSidebarWidth(
  config: Pick<ResizableSidebarConfig, "storageKey" | "minWidth" | "defaultWidth" | "maxWidth">,
  storage?: Pick<Storage, "getItem"> | null,
): number {
  const target = storage === undefined ? resolveStorage() : storage;
  if (!target) return config.defaultWidth;
  try {
    const parsed = parseSidebarWidth(target.getItem(config.storageKey), config);
    return parsed ?? config.defaultWidth;
  } catch {
    return config.defaultWidth;
  }
}

export function saveSidebarWidth(
  config: Pick<ResizableSidebarConfig, "storageKey" | "minWidth" | "defaultWidth" | "maxWidth">,
  width: number,
  storage?: Pick<Storage, "setItem"> | null,
): boolean {
  const target = storage === undefined ? resolveStorage() : storage;
  if (!target) return false;
  const clamped = clampSidebarWidth(width, config);
  try {
    target.setItem(config.storageKey, String(clamped));
    return true;
  } catch {
    return false;
  }
}

export function resolveSidebarKeyboardResizeWidth(
  currentWidth: number,
  key: string,
  shiftKey: boolean,
  bounds: { minWidth: number; defaultWidth: number; maxWidth: number },
): number | null {
  const step = shiftKey ? SIDEBAR_KEYBOARD_LARGE_STEP : SIDEBAR_KEYBOARD_STEP;
  switch (key) {
    case "ArrowLeft":
      return clampSidebarWidth(currentWidth - step, bounds);
    case "ArrowRight":
      return clampSidebarWidth(currentWidth + step, bounds);
    case "Home":
      return bounds.minWidth;
    case "End":
      return clampSidebarWidth(bounds.maxWidth, bounds);
    default:
      return null;
  }
}
