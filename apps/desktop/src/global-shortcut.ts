import { isGlobalHotkeyValid, normalizeMicHotkey, toElectronAccelerator } from "@lsm/shared/client";
import { type BrowserWindow, globalShortcut, type IpcMain } from "electron";

export interface GlobalShortcutApi {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface GlobalMicHotkeyResult {
  ok: boolean;
  hotkey: string | null;
  registered: boolean;
  error?: string;
}

export interface GlobalMicHotkeyManager {
  getHotkey(): string | null;
  setHotkey(raw: unknown): GlobalMicHotkeyResult;
  setCallActive(active: boolean): void;
  setWindowFocused(focused: boolean): void;
  dispose(): void;
}

export interface CreateGlobalMicHotkeyOptions {
  api?: GlobalShortcutApi;
  platform?: string;
  initialHotkey?: string | null;
  onTrigger: () => void;
}

export function createGlobalMicHotkeyManager(
  opts: CreateGlobalMicHotkeyOptions,
): GlobalMicHotkeyManager {
  const api = opts.api ?? globalShortcut;
  const platform = opts.platform ?? process.platform;
  let hotkey: string | null =
    opts.initialHotkey && isGlobalHotkeyValid(opts.initialHotkey)
      ? normalizeMicHotkey(opts.initialHotkey)
      : null;
  let callActive = false;
  let windowFocused = true;
  let registeredAccelerator: string | null = null;

  const unregisterCurrent = (): void => {
    if (!registeredAccelerator) return;
    const prev = registeredAccelerator;
    registeredAccelerator = null;
    try {
      api.unregister(prev);
    } catch {
      /* ignore */
    }
  };

  const syncRegistration = (): { ok: boolean; registered: boolean } => {
    const accelerator = hotkey ? toElectronAccelerator(hotkey, platform) : null;
    const shouldRegister = Boolean(callActive && !windowFocused && accelerator);

    if (!shouldRegister) {
      unregisterCurrent();
      return { ok: true, registered: false };
    }
    if (!accelerator) {
      unregisterCurrent();
      return { ok: false, registered: false };
    }
    if (registeredAccelerator === accelerator) {
      return { ok: true, registered: true };
    }

    unregisterCurrent();
    let ok = false;
    try {
      ok = api.register(accelerator, opts.onTrigger);
    } catch {
      ok = false;
    }
    if (ok) registeredAccelerator = accelerator;
    return { ok, registered: ok };
  };

  return {
    getHotkey: () => hotkey,

    setHotkey(raw: unknown): GlobalMicHotkeyResult {
      if (raw === null || raw === "") {
        hotkey = null;
        unregisterCurrent();
        return { ok: true, hotkey: null, registered: false };
      }
      const normalized = normalizeMicHotkey(raw);
      if (!normalized || !isGlobalHotkeyValid(normalized)) {
        return {
          ok: false,
          hotkey,
          registered: Boolean(registeredAccelerator),
          error: "Для глобального хоткея используйте модификатор (Ctrl/Alt/⌘) или клавишу F1–F24",
        };
      }
      const accelerator = toElectronAccelerator(normalized, platform);
      if (!accelerator) {
        return {
          ok: false,
          hotkey,
          registered: Boolean(registeredAccelerator),
          error: "Эта клавиша не поддерживается системным хоткеем ОС",
        };
      }

      if (callActive && !windowFocused) {
        const prevHotkey = hotkey;
        hotkey = normalized;
        const res = syncRegistration();
        if (!res.ok) {
          hotkey = prevHotkey;
          syncRegistration();
          return {
            ok: false,
            hotkey,
            registered: Boolean(registeredAccelerator),
            error: "Комбинация занята другой программой или системой",
          };
        }
        return { ok: true, hotkey, registered: res.registered };
      }

      // Probe availability without keeping it grabbed while focused / idle
      let available = false;
      try {
        available = api.register(accelerator, () => {});
        if (available) api.unregister(accelerator);
      } catch {
        available = false;
      }
      if (!available) {
        return {
          ok: false,
          hotkey,
          registered: Boolean(registeredAccelerator),
          error: "Комбинация занята другой программой или системой",
        };
      }
      hotkey = normalized;
      return { ok: true, hotkey, registered: false };
    },

    setCallActive(active: boolean): void {
      callActive = active;
      syncRegistration();
    },

    setWindowFocused(focused: boolean): void {
      windowFocused = focused;
      syncRegistration();
    },

    dispose(): void {
      callActive = false;
      unregisterCurrent();
    },
  };
}

export function bindGlobalMicHotkeyWindow(
  win: BrowserWindow,
  manager: GlobalMicHotkeyManager | null,
): void {
  if (!manager) return;
  manager.setWindowFocused(win.isVisible() && win.isFocused());
  win.on("focus", () => manager.setWindowFocused(true));
  win.on("blur", () => manager.setWindowFocused(false));
  win.on("hide", () => manager.setWindowFocused(false));
  win.on("minimize", () => manager.setWindowFocused(false));
}

export function registerGlobalMicHotkeyIpc(
  ipc: IpcMain,
  getManager: () => GlobalMicHotkeyManager | null,
  onPersistHotkey: (hotkey: string | null) => void,
): void {
  ipc.handle("desktop:get-global-mic-hotkey", () => ({
    hotkey: getManager()?.getHotkey() ?? null,
  }));
  ipc.handle("desktop:set-global-mic-hotkey", (_e, raw: unknown) => {
    const mgr = getManager();
    if (!mgr) {
      return {
        ok: false,
        hotkey: null,
        registered: false,
        error: "Менеджер хоткеев не инициализирован",
      } satisfies GlobalMicHotkeyResult;
    }
    const res = mgr.setHotkey(raw);
    if (res.ok) onPersistHotkey(res.hotkey);
    return res;
  });
}

export interface GlobalMicHotkeyController {
  init(initialHotkey: string | null): void;
  bindWindow(win: BrowserWindow): void;
  registerIpc(ipc: IpcMain, onPersistHotkey: (hotkey: string | null) => void): void;
  setCallActive(active: boolean): void;
  dispose(): void;
}

export function createGlobalMicHotkeyController(onTrigger: () => void): GlobalMicHotkeyController {
  let manager: GlobalMicHotkeyManager | null = null;
  return {
    init(initialHotkey) {
      manager?.dispose();
      manager = createGlobalMicHotkeyManager({ initialHotkey, onTrigger });
    },
    bindWindow(win) {
      bindGlobalMicHotkeyWindow(win, manager);
    },
    registerIpc(ipc, onPersistHotkey) {
      registerGlobalMicHotkeyIpc(ipc, () => manager, onPersistHotkey);
    },
    setCallActive(active) {
      manager?.setCallActive(active);
    },
    dispose() {
      manager?.dispose();
      manager = null;
    },
  };
}
