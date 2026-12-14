import {
  formatMicHotkeyLabel,
  hasHotkeyModifier,
  type MicHotkeysConfig,
  matchesMicHotkey,
  sanitizeMicHotkeysConfig,
} from "@lsm/shared/client";
import { useEffect, useRef, useState } from "react";
import { getDesktopBridge } from "../../lib/desktopBridge";
import {
  loadSavedMediaConfig,
  MEDIA_CONFIG_UPDATED_EVENT,
  type PreJoinMediaConfig,
} from "../../lib/mediaPrefs";
import { playToneProfile } from "../../lib/soundEffects";
import { getOpenModalCount } from "../../lib/useModalA11y";

export interface UseMicHotkeysOptions {
  micHotkeys: MicHotkeysConfig | undefined;
  connected: boolean;
  micBusy: boolean;
  isMicrophoneEnabled: boolean;
  isMinimized: boolean;
  blockedByModal: boolean;
  toggleMic: () => void | Promise<void>;
}

interface MediaSessionMicApi {
  setActionHandler?: (action: string, handler: (() => void) | null) => void;
  setMicrophoneActive?: (active: boolean) => Promise<void> | void;
}

export function isEditableElement(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable ||
    Boolean(el.closest?.("input, textarea, select, [contenteditable='true']"))
  );
}

export function useMicHotkeys(opts: UseMicHotkeysOptions): {
  micHotkeyLabel: string | null;
} {
  const [hotkeys, setHotkeys] = useState<MicHotkeysConfig>(() =>
    sanitizeMicHotkeysConfig(opts.micHotkeys ?? loadSavedMediaConfig().micHotkeys),
  );

  useEffect(() => {
    if (opts.micHotkeys) {
      setHotkeys(sanitizeMicHotkeysConfig(opts.micHotkeys));
    }
  }, [opts.micHotkeys]);

  useEffect(() => {
    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<PreJoinMediaConfig>).detail;
      if (detail?.micHotkeys) {
        setHotkeys(sanitizeMicHotkeysConfig(detail.micHotkeys));
      }
    };
    window.addEventListener(MEDIA_CONFIG_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(MEDIA_CONFIG_UPDATED_EVENT, onUpdated);
  }, []);

  const stateRef = useRef({
    connected: opts.connected,
    micBusy: opts.micBusy,
    isMicrophoneEnabled: opts.isMicrophoneEnabled,
    isMinimized: opts.isMinimized,
    blockedByModal: opts.blockedByModal,
    toggleMic: opts.toggleMic,
    hotkeys,
  });
  stateRef.current = {
    connected: opts.connected,
    micBusy: opts.micBusy,
    isMicrophoneEnabled: opts.isMicrophoneEnabled,
    isMinimized: opts.isMinimized,
    blockedByModal: opts.blockedByModal,
    toggleMic: opts.toggleMic,
    hotkeys,
  };

  // Sync saved global hotkey into Desktop main process if Desktop has none yet
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.getGlobalMicHotkey || !bridge.setGlobalMicHotkey) return;
    let cancelled = false;
    void bridge
      .getGlobalMicHotkey()
      .then((res) => {
        if (cancelled) return;
        const desired = stateRef.current.hotkeys.global;
        if (!res?.hotkey && desired) {
          void bridge.setGlobalMicHotkey?.(desired).catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Desktop globalShortcut trigger (unfocused window)
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.onToggleMic) return;
    return bridge.onToggleMic(() => {
      const s = stateRef.current;
      if (!s.connected || s.micBusy) return;
      playToneProfile(s.isMicrophoneEnabled ? "mic_mute" : "mic_unmute");
      void s.toggleMic();
    });
  }, []);

  // Web/PWA fallback when unfocused: Media Session API ("togglemicrophone" for headset / browser overlay)
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession as unknown as MediaSessionMicApi;
    try {
      ms.setActionHandler?.("togglemicrophone", () => {
        const s = stateRef.current;
        if (!s.connected || s.micBusy) return;
        if (typeof document !== "undefined" && document.hidden) {
          playToneProfile(s.isMicrophoneEnabled ? "mic_mute" : "mic_unmute");
        }
        void s.toggleMic();
      });
    } catch {
      /* browser does not support togglemicrophone action */
    }
    return () => {
      try {
        ms.setActionHandler?.("togglemicrophone", null);
      } catch {
        /* ignore */
      }
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession as unknown as MediaSessionMicApi;
    try {
      void ms.setMicrophoneActive?.(opts.isMicrophoneEnabled);
    } catch {
      /* ignore */
    }
  }, [opts.isMicrophoneEnabled]);

  // In-app configurable hotkey listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = stateRef.current;
      const inApp = s.hotkeys.inApp;
      if (!inApp || e.repeat || e.defaultPrevented || !s.connected || s.micBusy) return;
      if (s.blockedByModal || getOpenModalCount() > 0) return;
      if (isEditableElement(e.target)) return;
      // Plain single-key hotkeys (e.g. M) only fire when the call view is expanded;
      // modifier combos (e.g. Ctrl+Shift+M) also work while minimized inside the app.
      if (s.isMinimized && !hasHotkeyModifier(inApp)) return;
      if (!matchesMicHotkey(inApp, e)) return;
      e.preventDefault();
      void s.toggleMic();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const platform =
    getDesktopBridge()?.platform ?? (typeof navigator !== "undefined" ? navigator.platform : "");
  return {
    micHotkeyLabel: hotkeys.inApp ? formatMicHotkeyLabel(hotkeys.inApp, platform) : null,
  };
}
