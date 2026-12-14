import {
  type BackHandlerFn,
  BackPriority,
  type BackPriorityLevel,
  popTabHistory,
  pushTabHistory,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef } from "react";
import type { NavSection } from "../components/app/AppAuthGate";
import { getDesktopBridge } from "../lib/desktopBridge";
import {
  createBrowserBackNavEnv,
  createWebBackHistoryController,
  webBackManager,
} from "../lib/mobileBackNav";

export { BackPriority };

const MOBILE_MEDIA_QUERY = "(max-width: 767px)";
const STANDALONE_MEDIA_QUERY = "(display-mode: standalone)";

function isMobileOrStandaloneViewport(): boolean {
  if (typeof window === "undefined" || getDesktopBridge()) return false;
  const isMobileWidth =
    typeof window.matchMedia === "function"
      ? window.matchMedia(MOBILE_MEDIA_QUERY).matches
      : window.innerWidth < 768;
  const isStandalonePwa =
    typeof window.matchMedia === "function"
      ? window.matchMedia(STANDALONE_MEDIA_QUERY).matches
      : false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return isMobileWidth || isStandalonePwa || Boolean(nav.standalone);
}

/**
 * Registers a priority-ordered handler in the web mobile/PWA back stack.
 * Uses a ref for `handler` so closure updates never reorder the stack.
 */
export function useWebBackHandler(
  handler: BackHandlerFn,
  options?: { enabled?: boolean; priority?: BackPriorityLevel },
): void {
  const enabled = options?.enabled ?? true;
  const priority = options?.priority ?? BackPriority.SCREEN;
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return webBackManager.register(() => handlerRef.current(), { priority });
  }, [enabled, priority]);
}

export function useWebBackDismiss(
  enabled: boolean,
  onDismiss: () => void,
  priority: BackPriorityLevel = BackPriority.OVERLAY,
): void {
  useWebBackHandler(
    () => {
      onDismiss();
      return true;
    },
    { enabled, priority },
  );
}

/**
 * Mounts the single History API sentinel controller for mobile browsers and PWAs.
 * Inactive on desktop browser viewports and inside Electron desktop.
 */
export function useWebMobileBackRoot(): void {
  useEffect(() => {
    if (typeof window === "undefined" || getDesktopBridge()) return;
    const controller = createWebBackHistoryController(webBackManager, createBrowserBackNavEnv());
    const updateActive = () => controller.setActive(isMobileOrStandaloneViewport());
    updateActive();

    const mobileMq =
      typeof window.matchMedia === "function" ? window.matchMedia(MOBILE_MEDIA_QUERY) : null;
    const pwaMq =
      typeof window.matchMedia === "function" ? window.matchMedia(STANDALONE_MEDIA_QUERY) : null;

    mobileMq?.addEventListener("change", updateActive);
    pwaMq?.addEventListener("change", updateActive);
    window.addEventListener("resize", updateActive);

    return () => {
      mobileMq?.removeEventListener("change", updateActive);
      pwaMq?.removeEventListener("change", updateActive);
      window.removeEventListener("resize", updateActive);
      controller.destroy();
    };
  }, []);
}

export function useWorkspaceMobileBackNav(opts: {
  activeNav: NavSection;
  effectiveNav: NavSection;
  setActiveNav: (nav: NavSection) => void;
  mobileDetailOpen: boolean;
  setMobileDetailOpen: (open: boolean) => void;
  activeCall: boolean;
  isCallMinimized: boolean;
  setIsCallMinimized: (min: boolean) => void;
  lobbyWaiting: boolean;
  setLobbyWaiting: (v: null) => void;
  preJoinOpen: boolean;
  setPreJoinMeeting: (v: null) => void;
  setJoinError: (v: null) => void;
  guestSlugActive: boolean;
  setGuestSlug: (v: null) => void;
  popoverOpen: boolean;
  closePopovers: () => void;
}): {
  recordTabChange: (nextNav: NavSection) => void;
  resetTabHistory: () => void;
  clearPreJoin: () => void;
  clearGuestSlug: () => void;
} {
  const activeNavRef = useRef(opts.activeNav);
  activeNavRef.current = opts.activeNav;
  const tabHistoryRef = useRef<NavSection[]>([]);

  const recordTabChange = useCallback((nextNav: NavSection) => {
    tabHistoryRef.current = pushTabHistory(
      tabHistoryRef.current,
      activeNavRef.current,
      nextNav,
      "chats",
    );
  }, []);

  const resetTabHistory = useCallback(() => {
    tabHistoryRef.current = [];
  }, []);

  const clearPreJoin = () => {
    opts.setPreJoinMeeting(null);
    opts.setJoinError(null);
  };

  const clearGuestSlug = () => {
    window.history.replaceState(null, "", "/");
    opts.setGuestSlug(null);
    opts.setJoinError(null);
  };

  useWebBackDismiss(opts.popoverOpen, opts.closePopovers, BackPriority.OVERLAY);
  useWebBackDismiss(
    opts.activeCall && !opts.isCallMinimized,
    () => opts.setIsCallMinimized(true),
    BackPriority.CALL,
  );
  useWebBackHandler(
    () => {
      if (opts.lobbyWaiting) {
        opts.setLobbyWaiting(null);
        return true;
      }
      if (opts.preJoinOpen) {
        clearPreJoin();
        return true;
      }
      if (opts.guestSlugActive) {
        clearGuestSlug();
        return true;
      }
      return false;
    },
    {
      enabled:
        opts.lobbyWaiting || (!opts.activeCall && (opts.preJoinOpen || opts.guestSlugActive)),
      priority: BackPriority.SCREEN,
    },
  );
  useWebBackDismiss(
    opts.mobileDetailOpen,
    () => opts.setMobileDetailOpen(false),
    BackPriority.SCREEN,
  );
  useWebBackHandler(
    () => {
      const popped = popTabHistory(tabHistoryRef.current, opts.effectiveNav, "chats");
      if (!popped) return false;
      tabHistoryRef.current = popped.nextHistory;
      opts.setActiveNav(popped.nextTab);
      opts.setMobileDetailOpen(false);
      return true;
    },
    { enabled: opts.effectiveNav !== "chats", priority: BackPriority.TAB },
  );

  return { recordTabChange, resetTabHistory, clearPreJoin, clearGuestSlug };
}

export function useMailMobileBackNav(opts: {
  mobileFolderDrawerOpen: boolean;
  setMobileFolderDrawerOpen: (open: boolean) => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;
  composeOpen: boolean;
  composeMinimized: boolean;
  onCloseCompose: () => void;
  mobileDetailVisible: boolean;
  setMobileDetailVisible: (visible: boolean) => void;
}): void {
  useWebBackHandler(
    () => {
      if (opts.mobileFolderDrawerOpen) {
        opts.setMobileFolderDrawerOpen(false);
        return true;
      }
      if (opts.shortcutsOpen) {
        opts.setShortcutsOpen(false);
        return true;
      }
      return false;
    },
    {
      enabled: opts.mobileFolderDrawerOpen || opts.shortcutsOpen,
      priority: BackPriority.OVERLAY,
    },
  );

  useWebBackHandler(
    () => {
      if (opts.composeOpen && !opts.composeMinimized) {
        opts.onCloseCompose();
        return true;
      }
      if (opts.mobileDetailVisible) {
        opts.setMobileDetailVisible(false);
        return true;
      }
      return false;
    },
    {
      enabled: (opts.composeOpen && !opts.composeMinimized) || opts.mobileDetailVisible,
      priority: BackPriority.SCREEN,
    },
  );
}
