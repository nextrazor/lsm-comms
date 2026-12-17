import { buildCustomSchemeUrl, type ParsedAppLink, parseAppLink } from "@lsm/shared/client";

export const AUTO_OPEN_IN_APP_KEY = "lsm_auto_open_in_app";
export const AUTO_OPEN_IN_APP_EVENT = "lsm:auto-open-in-app-changed";
const FROM_NOTIF_QUERY_PARAM = "fromNotif";

export interface BrowserHandoffTarget {
  link: ParsedAppLink;
  schemeUrl: string;
  fromNotification: boolean;
}

export function getAutoOpenInApp(): boolean {
  try {
    return (
      typeof localStorage !== "undefined" && localStorage.getItem(AUTO_OPEN_IN_APP_KEY) === "true"
    );
  } catch {
    return false;
  }
}

export function setAutoOpenInApp(enabled: boolean): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(AUTO_OPEN_IN_APP_KEY, enabled ? "true" : "false");
    }
  } catch {
    /* ignore storage errors */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<{ enabled: boolean }>(AUTO_OPEN_IN_APP_EVENT, { detail: { enabled } }),
    );
  }
}

export function isStandalonePwaMode(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true,
  );
}

/**
 * Determines whether the current browser URL should offer (or automatically trigger)
 * handoff to the native LSM.Comms Desktop/Mobile application via `lsmcomms://`.
 */
export function resolveBrowserHandoffTarget(opts: {
  url: string;
  isDesktop: boolean;
  isStandalonePwa: boolean;
}): BrowserHandoffTarget | null {
  if (opts.isDesktop || opts.isStandalonePwa) return null;
  const link = parseAppLink(opts.url);
  if (!link) return null;
  let fromNotification = false;
  try {
    fromNotification = new URL(opts.url).searchParams.get(FROM_NOTIF_QUERY_PARAM) === "1";
  } catch {
    fromNotification = false;
  }
  return {
    link,
    schemeUrl: buildCustomSchemeUrl(link),
    fromNotification,
  };
}

/** Removes transient `fromNotif=1` from a URL string while preserving all other params/hash. */
export function stripFromNotifParam(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (!u.searchParams.has(FROM_NOTIF_QUERY_PARAM)) return `${u.pathname}${u.search}${u.hash}`;
    u.searchParams.delete(FROM_NOTIF_QUERY_PARAM);
    const qs = u.searchParams.toString();
    return `${u.pathname}${qs ? `?${qs}` : ""}${u.hash}`;
  } catch {
    return rawUrl;
  }
}

export function describeAppLink(link: ParsedAppLink): { title: string; subtitle: string } {
  switch (link.kind) {
    case "meeting":
      return {
        title: "Открыть встречу в приложении?",
        subtitle: `Вы перешли по ссылке на видеовстречу (${link.slug}).`,
      };
    case "group_invite":
      return {
        title: "Открыть приглашение в приложении?",
        subtitle: "Вы перешли по ссылке-приглашению в групповой чат или канал.",
      };
    case "chat_invite":
      return {
        title: "Открыть приглашение в приложении?",
        subtitle: "Вы перешли по внешнему приглашению в чат LSM.Comms.",
      };
    case "emoji_pack":
      return {
        title: "Открыть пак эмодзи в приложении?",
        subtitle: "Посмотреть и добавить пользовательский пак эмодзи в LSM.Comms.",
      };
    case "chat":
      return {
        title: "Открыть чат в приложении?",
        subtitle: "Переход к диалогу LSM.Comms.",
      };
    case "call":
      return {
        title: "Открыть звонок в приложении?",
        subtitle: "Переход к вызову в LSM.Comms.",
      };
    case "whiteboard":
      return {
        title: "Открыть доску в приложении?",
        subtitle: `Вы перешли по ссылке на совместную доску (${link.slug}).`,
      };
    case "section":
      return {
        title: "Открыть раздел в приложении?",
        subtitle:
          link.section === "mail"
            ? "Переход в раздел «Почта» в LSM.Comms."
            : "Переход в рабочее пространство LSM.Comms.",
      };
  }
}

/** Triggers the OS custom-scheme handler (`lsmcomms://...`) without navigating away on failure. */
export function launchCustomScheme(schemeUrl: string): void {
  if (typeof window === "undefined") return;
  try {
    window.location.assign(schemeUrl);
  } catch {
    /* ignore blocked protocol launch */
  }
}
