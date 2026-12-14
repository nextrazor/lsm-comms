import fs from "node:fs";
import path from "node:path";
import {
  app,
  BrowserWindow,
  type DesktopCapturerSource,
  desktopCapturer,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  Notification,
  nativeImage,
  nativeTheme,
  powerMonitor,
  powerSaveBlocker,
  screen,
  session,
  shell,
  Tray,
} from "electron";
import {
  ALLOWED_PERMISSIONS,
  DEFAULT_SERVER_URL,
  type DesktopConfig,
  type DesktopTheme,
  loadConfig,
  normalizeDesktopTheme,
  normalizeServerUrl,
  saveConfig,
  VALID_SCREEN_PRESETS,
  validateBoundsForDisplays,
  type WindowBounds,
} from "./config";
import { createGlobalMicHotkeyController } from "./global-shortcut";
import { createOidcNavigationGuard } from "./oidc-guard";
import { createDesktopUpdater, type UpdaterReleaseInfo, type UpdaterState } from "./updater";

declare const __APP_VERSION__: string;
declare const __APP_BUILD__: number;
const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.1.0";
const APP_BUILD =
  typeof __APP_BUILD__ === "number" && Number.isInteger(__APP_BUILD__) && __APP_BUILD__ > 0
    ? __APP_BUILD__
    : 1;
const TEST_USER_DATA_DIR = process.env.LSM_TEST_USER_DATA_DIR;

if (TEST_USER_DATA_DIR) app.setPath("userData", TEST_USER_DATA_DIR);
for (const [sw, val] of [
  ["autoplay-policy", "no-user-gesture-required"],
  ["js-flags", "--max-old-space-size=768"],
  ["disk-cache-size", "52428800"],
  ["media-cache-size", "33554432"],
  ["renderer-process-limit", "2"],
] as const)
  app.commandLine.appendSwitch(sw, val);
app.setName("LSM.Comms");
if (process.platform === "win32") app.setAppUserModelId("dev.countryclub.lsmcomms.desktop");
if (!TEST_USER_DATA_DIR) app.setAsDefaultProtocolClient("lsmcomms");

let config: DesktopConfig | null = null;
let mainWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let updaterWindow: BrowserWindow | null = null;
let pickerWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let updater: ReturnType<typeof createDesktopUpdater> | null = null;
let isQuitting = false;
let isCallActive = false;
let currentUnreadCount = 0;
let incomingCallNotifiedAt = 0;
let lastLoadError: string | null = null;
let pendingDeepLinkUrl: string | null = null;
let currentScreenSharePreset = "universal";
let activeIncomingCallTooltip: string | null = null;
let activeCallPowerSaveId: number | null = null;
let boundsPersistTimer: ReturnType<typeof setTimeout> | null = null;
let idleCacheClearTimer: ReturnType<typeof setTimeout> | null = null;
let startupUpdateTimer: ReturnType<typeof setTimeout> | null = null;
let periodicUpdateTimer: ReturnType<typeof setInterval> | null = null;
let pendingWindowBounds: WindowBounds | null = null;
const clearIdleCacheTimer = () => {
  if (idleCacheClearTimer) {
    clearTimeout(idleCacheClearTimer);
    idleCacheClearTimer = null;
  }
};
const activeNotifications = new Set<Notification>();
const incomingCallNotifications = new Set<Notification>();

interface ScreenSourcesFetchResult {
  sources: DesktopCapturerSource[];
  permissionError: string | null;
}
let pendingScreenPick: {
  sources: DesktopCapturerSource[];
  permissionError: string | null;
  initialFetchPromise: Promise<ScreenSourcesFetchResult> | null;
  resolve: (result: { video?: DesktopCapturerSource; audio?: "loopback" }) => void;
} | null = null;

const alive = (w: BrowserWindow | null): BrowserWindow | null => (w && !w.isDestroyed() ? w : null);
const closeWin = (w: BrowserWindow | null) => alive(w)?.close();
const sendMain = (ch: string, ...args: unknown[]) =>
  alive(mainWindow)?.webContents.send(ch, ...args);
const saveConfigSafe = (next: DesktopConfig) => {
  config = next;
  try {
    saveConfig(next);
  } catch {
    /* ignore */
  }
};
const globalMicHotkey = createGlobalMicHotkeyController(() => sendMain("desktop:toggle-mic"));
const getActiveTheme = (): DesktopTheme =>
  config?.theme === "light" || config?.theme === "dark"
    ? config.theme
    : nativeTheme.themeSource === "light"
      ? "light"
      : "dark";
const getThemeBg = (theme: DesktopTheme = getActiveTheme()): string =>
  theme === "light" ? "#f5f6f8" : "#0b0d11";
const getActiveServerUrl = (): string => config?.serverUrl || DEFAULT_SERVER_URL;
const getActiveOrigin = (): string => {
  try {
    return new URL(getActiveServerUrl()).origin;
  } catch {
    return DEFAULT_SERVER_URL;
  }
};
const isMainHiddenOrUnfocused = (): boolean => {
  const w = alive(mainWindow);
  if (!w) return true;
  return !w.isVisible() || !w.isFocused();
};
const showWhenReady = (win: BrowserWindow) =>
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });

function applyDesktopTheme(rawTheme: unknown): void {
  const nextTheme = normalizeDesktopTheme(rawTheme);
  nativeTheme.themeSource = nextTheme;
  const base = config ?? loadConfig();
  if (base.theme !== nextTheme) saveConfigSafe({ ...base, theme: nextTheme });
  const bg = getThemeBg(nextTheme);
  for (const w of [mainWindow, settingsWindow, updaterWindow, pickerWindow])
    alive(w)?.setBackgroundColor(bg);
  for (const mw of [settingsWindow, updaterWindow, pickerWindow]) {
    alive(mw)
      ?.webContents.executeJavaScript(
        `window.__lsmApplyTheme && window.__lsmApplyTheme(${JSON.stringify(nextTheme)})`,
      )
      .catch(() => {});
  }
}

function resolveBuildAsset(fileName: string): string | null {
  for (const dir of [
    path.join(__dirname, "..", "build"),
    path.join(process.resourcesPath || "", "build"),
  ]) {
    const candidate = path.join(dir, fileName);
    if (dir && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function isAllowedOrigin(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const p = new URL(rawUrl);
    return p.protocol === "file:" || p.origin === getActiveOrigin();
  } catch {
    return false;
  }
}

function mapDeepLinkToServerPath(deepLinkUrl: string): string | null {
  try {
    const p = new URL(deepLinkUrl);
    if (p.protocol !== "lsmcomms:") return null;
    const target =
      `${p.hostname ? `/${p.hostname}` : ""}${p.pathname === "/" ? "" : p.pathname}${p.search}${p.hash}` ||
      "/";
    return `${getActiveOrigin()}${target.startsWith("/") ? target : `/${target}`}`;
  } catch {
    return null;
  }
}

function loadMainServerUrl(targetUrl?: string): void {
  const w = alive(mainWindow);
  if (!w) return;
  lastLoadError = null;
  void w.loadURL(targetUrl || getActiveServerUrl());
}

function clearFlashAndFocusMain(): void {
  alive(mainWindow)?.flashFrame(false);
  focusMainWindow();
}

function showTrackedNotification(
  options: Electron.NotificationConstructorOptions,
  handlers?: { isIncomingCall?: boolean; onClick?: () => void },
): Notification | null {
  if (!Notification.isSupported()) return null;
  const notif = new Notification(options);
  activeNotifications.add(notif);
  if (handlers?.isIncomingCall) incomingCallNotifications.add(notif);
  const cleanup = () => {
    activeNotifications.delete(notif);
    incomingCallNotifications.delete(notif);
  };
  notif.on("click", () => {
    cleanup();
    handlers?.onClick?.();
  });
  notif.on("close", cleanup);
  notif.on("failed", cleanup);
  notif.show();
  return notif;
}

function showAlertNotification(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const p = payload as { title?: unknown; body?: unknown; urgency?: unknown; force?: unknown };
  if (typeof p.title !== "string") return false;
  const title = p.title.trim();
  const body = typeof p.body === "string" ? p.body.trim() : "";
  if (!title) return false;
  const urgency = p.urgency === "critical" ? "critical" : p.urgency === "low" ? "low" : "normal";
  const shouldTrigger = p.force === true || isMainHiddenOrUnfocused();
  if (urgency === "critical" && shouldTrigger) {
    alive(mainWindow)?.flashFrame(true);
    if (process.platform === "darwin") app.dock?.bounce("informational");
  }
  return Notification.isSupported() && shouldTrigger
    ? Boolean(
        showTrackedNotification(
          { title, body, urgency, silent: false },
          { onClick: clearFlashAndFocusMain },
        ),
      )
    : false;
}

function refreshTrayTooltip(): void {
  if (!tray || tray.isDestroyed()) return;
  tray.setToolTip(
    activeIncomingCallTooltip ??
      (currentUnreadCount > 0
        ? `LSM.Comms — непрочитанных: ${currentUnreadCount}`
        : `LSM.Comms (${getActiveServerUrl()})`),
  );
}

function dismissIncomingCallIndicators(): void {
  activeIncomingCallTooltip = null;
  incomingCallNotifiedAt = 0;
  refreshTrayTooltip();
  alive(mainWindow)?.flashFrame(false);
  for (const notif of Array.from(incomingCallNotifications)) {
    incomingCallNotifications.delete(notif);
    activeNotifications.delete(notif);
    try {
      notif.close();
    } catch {
      /* ignore */
    }
  }
}

function setCallActiveState(active: boolean): void {
  isCallActive = active;
  if (active) {
    clearIdleCacheTimer();
    if (activeCallPowerSaveId === null || !powerSaveBlocker.isStarted(activeCallPowerSaveId)) {
      activeCallPowerSaveId = powerSaveBlocker.start("prevent-display-sleep");
    }
  } else if (activeCallPowerSaveId !== null) {
    if (powerSaveBlocker.isStarted(activeCallPowerSaveId))
      powerSaveBlocker.stop(activeCallPowerSaveId);
    activeCallPowerSaveId = null;
  }
  alive(mainWindow)?.webContents.setBackgroundThrottling(!active);
  globalMicHotkey.setCallActive(active);
}

function flushPersistBounds(): void {
  if (boundsPersistTimer) {
    clearTimeout(boundsPersistTimer);
    boundsPersistTimer = null;
  }
  if (!pendingWindowBounds || !config) return;
  const bounds = pendingWindowBounds;
  pendingWindowBounds = null;
  saveConfigSafe({ ...config, windowBounds: bounds });
}

function showConnectErrorPage(errorDesc: string): void {
  const w = alive(mainWindow);
  if (!w) return;
  lastLoadError = errorDesc;
  void w.loadFile(path.join(__dirname, "ui", "connect.html"), {
    query: { mode: "error", theme: getActiveTheme() },
  });
}

type ModalOpts = {
  width: number;
  height: number;
  minWidth?: number;
  minHeight?: number;
  resizable?: boolean;
  title: string;
  html: string;
  query?: Record<string, string>;
};

function openModalWindow(opts: ModalOpts): BrowserWindow {
  const parent = alive(mainWindow);
  const win = new BrowserWindow({
    width: opts.width,
    height: opts.height,
    minWidth: opts.minWidth,
    minHeight: opts.minHeight,
    resizable: opts.resizable ?? false,
    minimizable: false,
    maximizable: false,
    show: false,
    parent: parent ?? undefined,
    modal: Boolean(parent),
    backgroundColor: getThemeBg(),
    title: opts.title,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "dialog-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  showWhenReady(win);
  void win.loadFile(path.join(__dirname, "ui", opts.html), {
    query: { ...opts.query, theme: getActiveTheme() },
  });
  return win;
}

function openSingletonModal(
  getWin: () => BrowserWindow | null,
  setWin: (w: BrowserWindow | null) => void,
  opts: ModalOpts,
  onCreate?: (w: BrowserWindow) => void,
): void {
  const existing = alive(getWin());
  if (existing) {
    existing.show();
    existing.focus();
    return;
  }
  const win = openModalWindow(opts);
  setWin(win);
  onCreate?.(win);
  win.on("closed", () => setWin(null));
}

const openServerSettingsWindow = () =>
  openSingletonModal(
    () => settingsWindow,
    (w) => {
      settingsWindow = w;
    },
    {
      width: 500,
      height: 460,
      title: "Подключение к серверу — LSM.Comms",
      html: "connect.html",
      query: { mode: "settings" },
    },
  );

const openUpdaterWindow = () =>
  openSingletonModal(
    () => updaterWindow,
    (w) => {
      updaterWindow = w;
    },
    { width: 520, height: 480, title: "Обновление LSM.Comms", html: "updater.html" },
    (win) =>
      win.on("close", (e) => {
        if (!isQuitting && updater?.getState().mandatory) e.preventDefault();
      }),
  );

const broadcastUpdaterState = (state: UpdaterState) => {
  alive(updaterWindow)?.webContents.send("desktop:updater-state", state);
  sendMain("desktop:updater-state", state);
};

function notifyUpdateAvailable(release: UpdaterReleaseInfo, mandatory: boolean): void {
  showTrackedNotification(
    {
      title: `${mandatory ? "Обязательное обновление" : "Доступно обновление"} LSM.Comms v${release.version}`,
      body: release.releaseNotes
        ? release.releaseNotes.slice(0, 140)
        : "Нажмите, чтобы скачать и установить обновление.",
    },
    {
      onClick: () => {
        focusMainWindow();
        openUpdaterWindow();
      },
    },
  );
}

function resolvePendingPick(result: { video?: DesktopCapturerSource; audio?: "loopback" }): void {
  if (!pendingScreenPick) return;
  const pick = pendingScreenPick;
  pendingScreenPick = null;
  pick.sources = [];
  pick.initialFetchPromise = null;
  pick.resolve(result);
}

async function fetchScreenSources(): Promise<ScreenSourcesFetchResult> {
  const thumbnailSize = { width: 256, height: 144 };
  try {
    return {
      sources: await desktopCapturer.getSources({
        types: ["screen", "window"],
        thumbnailSize,
        fetchWindowIcons: true,
      }),
      permissionError: null,
    };
  } catch (err) {
    try {
      return {
        sources: await desktopCapturer.getSources({ types: ["screen"], thumbnailSize }),
        permissionError: null,
      };
    } catch (screenErr) {
      const e = screenErr instanceof Error ? screenErr : err instanceof Error ? err : null;
      return { sources: [], permissionError: e ? e.message : "Не удалось получить список экранов" };
    }
  }
}

async function openScreenPickerDialog(): Promise<{
  video?: DesktopCapturerSource;
  audio?: "loopback";
}> {
  closeWin(pickerWindow);
  resolvePendingPick({});
  const initialFetchPromise = fetchScreenSources();
  return new Promise((resolve) => {
    pendingScreenPick = { sources: [], permissionError: null, initialFetchPromise, resolve };
    pickerWindow = openModalWindow({
      width: 780,
      height: 620,
      minWidth: 640,
      minHeight: 480,
      resizable: true,
      title: "Выбор экрана или окна для показа",
      html: "screen-picker.html",
    });
    pickerWindow.on("closed", () => {
      pickerWindow = null;
      resolvePendingPick({});
    });
  });
}

function updateUnreadBadge(count: number): void {
  currentUnreadCount = Math.max(0, Math.floor(count));
  if (process.platform === "darwin")
    app.dock?.setBadge(currentUnreadCount > 0 ? String(currentUnreadCount) : "");
  try {
    app.setBadgeCount(currentUnreadCount);
  } catch {
    /* ignore */
  }
  refreshTrayTooltip();
}

function focusMainWindow(): void {
  if (!app.isReady() || !config) return;
  const w = alive(mainWindow);
  if (!w) {
    createMainWindow();
    return;
  }
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
}

const quitApp = () => {
  isQuitting = true;
  app.quit();
};
const checkUpdatesFromMenu = () => {
  openUpdaterWindow();
  void updater?.checkForUpdates({ silent: false });
};

function setupTray(): void {
  const iconFile =
    process.platform === "darwin"
      ? resolveBuildAsset("tray-mac.png") || resolveBuildAsset("tray.png")
      : resolveBuildAsset("tray.png") || resolveBuildAsset("icon.png");
  tray = new Tray(iconFile ? nativeImage.createFromPath(iconFile) : nativeImage.createEmpty());
  tray.setToolTip(`LSM.Comms (${getActiveServerUrl()})`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Открыть LSM.Comms", click: focusMainWindow },
      {
        label: "Сменить сервер…",
        click: () => {
          focusMainWindow();
          openServerSettingsWindow();
        },
      },
      {
        label: "Проверить обновления…",
        click: () => {
          focusMainWindow();
          checkUpdatesFromMenu();
        },
      },
      {
        label: "Перезагрузить страницу",
        click: () => {
          focusMainWindow();
          loadMainServerUrl();
        },
      },
      { type: "separator" },
      { label: "Выйти", click: quitApp },
    ]),
  );
  tray.on("click", focusMainWindow);
  tray.on("double-click", focusMainWindow);
}

const FORMAT_ITEMS: Array<readonly [string, string, string?] | null> = [
  ["Убрать форматирование", "clear"],
  null,
  ["Зачёркнутый", "strikethrough", "CmdOrCtrl+Shift+X"],
  ["Подчёркнутый", "underline", "CmdOrCtrl+Shift+U"],
  ["Скрытый", "spoiler", "CmdOrCtrl+Shift+P"],
  ["Моноширинный", "monospace", "CmdOrCtrl+Shift+K"],
  ["Курсив", "italic", "CmdOrCtrl+I"],
  ["Жирный", "bold", "CmdOrCtrl+B"],
  ["Добавить ссылку", "link", "CmdOrCtrl+U"],
  ["Дата", "date"],
  ["Цитата", "quote", "CmdOrCtrl+Shift+I"],
  null,
  ["Make Upper Case", "uppercase"],
  ["Make Lower Case", "lowercase"],
  ["Capitalize", "capitalize"],
];
const roleItems = (
  items: Array<readonly [MenuItemConstructorOptions["role"], string] | null>,
): MenuItemConstructorOptions[] =>
  items.map((x) => (x ? { role: x[0], label: x[1] } : { type: "separator" }));

function setupApplicationMenu(): void {
  const isMac = process.platform === "darwin";
  const sharedActions: MenuItemConstructorOptions[] = [
    { label: "Настройки сервера…", accelerator: "CmdOrCtrl+,", click: openServerSettingsWindow },
    { label: "Проверить обновления…", click: checkUpdatesFromMenu },
  ];
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" as const, label: "О LSM.Comms" },
              { type: "separator" as const },
              ...sharedActions,
              { type: "separator" as const },
              ...roleItems([
                ["hide", "Скрыть"],
                ["hideOthers", "Скрыть остальные"],
                ["unhide", "Показать все"],
                null,
              ]),
              { label: "Выйти из LSM.Comms", accelerator: "CmdOrCtrl+Q", click: quitApp },
            ],
          },
        ]
      : []),
    {
      label: "Файл",
      submenu: [
        ...sharedActions,
        { type: "separator" },
        isMac
          ? { role: "close", label: "Скрыть окно" }
          : { label: "Выход", accelerator: "Alt+F4", click: quitApp },
      ],
    },
    {
      label: "Правка",
      submenu: roleItems([
        ["undo", "Отменить"],
        ["redo", "Повторить"],
        null,
        ["cut", "Вырезать"],
        ["copy", "Копировать"],
        ["paste", "Вставить"],
        ["selectAll", "Выделить всё"],
      ]),
    },
    {
      label: "Формат",
      submenu: FORMAT_ITEMS.map(
        (item): MenuItemConstructorOptions =>
          item
            ? {
                label: item[0],
                ...(item[2] ? { accelerator: item[2] } : {}),
                click: () => sendMain("desktop:format-action", item[1]),
              }
            : { type: "separator" },
      ),
    },
    {
      label: "Вид",
      submenu: [
        { label: "Перезагрузить", accelerator: "CmdOrCtrl+R", click: () => loadMainServerUrl() },
        {
          role: "toggleDevTools",
          label: "Инструменты разработчика",
          ...(isMac ? {} : { accelerator: "F12" }),
        },
        { type: "separator" },
        ...roleItems([
          ["resetZoom", "Сбросить масштаб"],
          ["zoomIn", "Увеличить"],
          ["zoomOut", "Уменьшить"],
          null,
          ["togglefullscreen", "Полноэкранный режим"],
        ]),
      ],
    },
    {
      label: "Окно",
      submenu: roleItems([
        ["minimize", "Свернуть"],
        ["zoom", "Масштаб"],
      ]),
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setupPermissionsAndMedia(): void {
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) =>
    cb(ALLOWED_PERMISSIONS.has(perm) && isAllowedOrigin(details.requestingUrl || wc.getURL())),
  );
  session.defaultSession.setPermissionCheckHandler(
    (wc, perm, origin) => ALLOWED_PERMISSIONS.has(perm) && isAllowedOrigin(origin || wc?.getURL()),
  );
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_req, cb) => {
      try {
        const picked = await openScreenPickerDialog();
        cb(
          picked.video
            ? { video: picked.video, ...(picked.audio ? { audio: picked.audio } : {}) }
            : {},
        );
      } catch {
        cb({});
      }
    },
    { useSystemPicker: false },
  );
}

function createMainWindow(): void {
  if (!app.isReady() || !config) return;
  const bounds = validateBoundsForDisplays(
    config.windowBounds,
    screen.getAllDisplays(),
    screen.getPrimaryDisplay(),
  );
  config = { ...config, windowBounds: bounds };
  const iconPath = resolveBuildAsset("icon.png");

  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    ...(bounds.x !== undefined ? { x: bounds.x } : {}),
    ...(bounds.y !== undefined ? { y: bounds.y } : {}),
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: getThemeBg(),
    title: "LSM.Comms",
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !isCallActive,
    },
  });
  showWhenReady(mainWindow);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedOrigin(url)) return { action: "allow" };
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  const oidcGuard = createOidcNavigationGuard(getActiveOrigin);
  mainWindow.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument)
      oidcGuard.handleNavigationStart(details.url);
  });
  mainWindow.webContents.on("will-redirect", (details) => {
    if (!details.isMainFrame) return;
    oidcGuard.handleWillRedirect(mainWindow?.webContents.getURL() || "", details.url);
  });
  mainWindow.webContents.on("will-navigate", (details) => {
    if (!details.isMainFrame) return;
    if (oidcGuard.isAllowedNavigation(mainWindow?.webContents.getURL() || "", details.url)) return;
    details.preventDefault();
    if (/^https?:\/\//i.test(details.url)) void shell.openExternal(details.url);
  });
  mainWindow.webContents.on("did-fail-load", (_e, code, desc, url, isMainFrame) => {
    if (isMainFrame && code !== -3 && !url.startsWith("file://"))
      showConnectErrorPage(`${desc} (код ${code})`);
  });
  mainWindow.webContents.on("render-process-gone", () => setCallActiveState(false));

  const schedulePersistBounds = () => {
    const w = alive(mainWindow);
    if (!w || w.isMinimized() || !config) return;
    const b = w.getBounds();
    pendingWindowBounds = { width: b.width, height: b.height, x: b.x, y: b.y };
    if (boundsPersistTimer) clearTimeout(boundsPersistTimer);
    boundsPersistTimer = setTimeout(() => {
      boundsPersistTimer = null;
      flushPersistBounds();
    }, 300);
  };
  mainWindow.on("resize", schedulePersistBounds);
  mainWindow.on("move", schedulePersistBounds);
  globalMicHotkey.bindWindow(mainWindow);
  mainWindow.on("focus", () => {
    alive(mainWindow)?.flashFrame(false);
    if (activeIncomingCallTooltip && Date.now() - incomingCallNotifiedAt > 400) {
      activeIncomingCallTooltip = null;
      incomingCallNotifiedAt = 0;
      refreshTrayTooltip();
    }
  });
  mainWindow.on("hide", () => {
    if (isCallActive) return;
    alive(mainWindow)?.webContents.setBackgroundThrottling(true);
    clearIdleCacheTimer();
    idleCacheClearTimer = setTimeout(() => {
      idleCacheClearTimer = null;
      if (!isCallActive && !alive(mainWindow)?.isVisible())
        void session.defaultSession.clearCache().catch(() => {});
    }, 15 * 60_000);
  });
  mainWindow.on("show", clearIdleCacheTimer);
  mainWindow.on("close", (e) => {
    flushPersistBounds();
    if (!isQuitting && config?.minimizeToTray && !TEST_USER_DATA_DIR) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });
  mainWindow.on("closed", () => {
    clearIdleCacheTimer();
    if (boundsPersistTimer) {
      clearTimeout(boundsPersistTimer);
      boundsPersistTimer = null;
    }
    pendingWindowBounds = null;
    setCallActiveState(false);
    mainWindow = null;
  });

  const deepLinkArg =
    pendingDeepLinkUrl || process.argv.find((a) => a.startsWith("lsmcomms://")) || null;
  pendingDeepLinkUrl = null;
  loadMainServerUrl((deepLinkArg && mapDeepLinkToServerPath(deepLinkArg)) || config.serverUrl);
}

function handleIncomingCallNotification(payload: unknown): void {
  if (!payload || typeof payload !== "object") return;
  const p = payload as {
    callerName?: unknown;
    withVideo?: unknown;
    callKind?: unknown;
    conversationTitle?: unknown;
  };
  const callerName = typeof p.callerName === "string" ? p.callerName : "Коллега";
  const isMeeting = p.callKind === "meeting";
  const convTitle = typeof p.conversationTitle === "string" ? p.conversationTitle.trim() : "";

  activeIncomingCallTooltip =
    isMeeting && convTitle
      ? `LSM.Comms — Приглашение в созвон: ${convTitle}`
      : `LSM.Comms — Входящий звонок: ${callerName}`;
  incomingCallNotifiedAt = Date.now();
  refreshTrayTooltip();
  focusMainWindow();
  alive(mainWindow)?.flashFrame(true);
  if (process.platform === "darwin") app.dock?.bounce("critical");
  showTrackedNotification(
    {
      title: isMeeting
        ? "Приглашение в созвон"
        : `Входящий ${p.withVideo ? "видеозвонок" : "аудиозвонок"}`,
      body:
        isMeeting && convTitle
          ? `${callerName} приглашает вас в созвон «${convTitle}»`
          : `${callerName} приглашает вас в звонок LSM.Comms`,
      urgency: "critical",
    },
    { isIncomingCall: true, onClick: clearFlashAndFocusMain },
  );
}

function registerIpcHandlers(): void {
  const onMap: Array<[string, (...args: unknown[]) => void]> = [
    [
      "desktop:set-unread-count",
      (c) => {
        if (typeof c === "number") updateUnreadBadge(c);
      },
    ],
    ["desktop:set-call-active", (a) => setCallActiveState(Boolean(a))],
    ["desktop:set-theme", applyDesktopTheme],
    [
      "desktop:set-screen-share-preset",
      (id) => {
        if (typeof id === "string" && VALID_SCREEN_PRESETS.has(id)) currentScreenSharePreset = id;
      },
    ],
    ["desktop:dismiss-incoming-call", dismissIncomingCallIndicators],
    ["desktop:open-server-settings", openServerSettingsWindow],
    ["desktop:open-updater", openUpdaterWindow],
    ["desktop:notify-incoming-call", handleIncomingCallNotification],
    [
      "desktop:notify-message",
      (payload) => {
        if (!payload || typeof payload !== "object" || !isMainHiddenOrUnfocused()) return;
        const p = payload as { title?: unknown; body?: unknown; conversationId?: unknown };
        const convId = typeof p.conversationId === "string" ? p.conversationId : "";
        showTrackedNotification(
          {
            title: typeof p.title === "string" ? p.title : "Новое сообщение",
            body: typeof p.body === "string" ? p.body : "",
          },
          {
            onClick: () => {
              focusMainWindow();
              if (convId) sendMain("desktop:open-conversation", convId);
            },
          },
        );
      },
    ],
  ];
  for (const [ch, fn] of onMap) ipcMain.on(ch, (_e, ...args) => fn(...args));

  const badUrl = { ok: false, error: "Некорректный URL" };
  const handleMap: Record<
    string,
    (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown
  > = {
    "desktop:get-info": () => ({
      version: APP_VERSION,
      buildNumber: APP_BUILD,
      platform: process.platform,
      serverUrl: getActiveServerUrl(),
    }),
    "desktop:notify-alert": (_e, p) => showAlertNotification(p),
    "desktop:check-updates": (_e, p) =>
      updater?.checkForUpdates({
        silent: Boolean(p && typeof p === "object" && (p as { silent?: unknown }).silent === true),
      }) ?? null,
    "desktop:updater-get-state": () => updater?.getState() ?? null,
    "desktop:updater-download": () => updater?.downloadUpdate() ?? null,
    "desktop:updater-install": () =>
      updater ? updater.installDownloadedUpdate() : { ok: false, error: "Updater is not ready" },
    "desktop:updater-close": () => {
      if (!updater?.getState().mandatory) closeWin(updaterWindow);
    },
    "desktop:retry-connect": () => loadMainServerUrl(),
    "desktop:close-connect-window": () => closeWin(settingsWindow),
    "desktop:open-screen-privacy": () => {
      if (process.platform === "darwin")
        void shell.openExternal(
          "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
        );
    },
    "desktop:cancel-screen-source": () => {
      resolvePendingPick({});
      closeWin(pickerWindow);
    },
    "desktop:clear-cache-and-reload": async (event) => {
      await session.defaultSession.clearCache().catch(() => {});
      await session.defaultSession.clearStorageData({ storages: ["cachestorage"] }).catch(() => {});
      if (!event.sender.isDestroyed()) event.sender.reloadIgnoringCache();
      else alive(mainWindow)?.webContents.reloadIgnoringCache();
      return { ok: true };
    },
    "desktop:get-connect-state": (event) => {
      let mode: "error" | "settings" = "settings";
      try {
        if (new URL(event.sender.getURL()).searchParams.get("mode") === "error") mode = "error";
      } catch {
        /* default */
      }
      return {
        serverUrl: getActiveServerUrl(),
        defaultServerUrl: DEFAULT_SERVER_URL,
        version: APP_VERSION,
        platform: process.platform,
        errorMessage: lastLoadError,
        mode,
        theme: getActiveTheme(),
      };
    },
    "desktop:test-server-url": async (_e, rawUrl: unknown) => {
      if (typeof rawUrl !== "string") return badUrl;
      try {
        const normalizedUrl = normalizeServerUrl(rawUrl);
        const res = await fetch(`${normalizedUrl}/api/v1/auth/providers`, {
          signal: AbortSignal.timeout(6000),
        });
        return res.ok
          ? { ok: true, normalizedUrl }
          : { ok: false, error: `Сервер ответил HTTP ${res.status}` };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Сервер недоступен" };
      }
    },
    "desktop:set-server-url": (_e, rawUrl: unknown) => {
      if (typeof rawUrl !== "string") return badUrl;
      try {
        const normalized = normalizeServerUrl(rawUrl);
        config = { ...(config ?? loadConfig()), serverUrl: normalized };
        saveConfig(config);
        closeWin(settingsWindow);
        loadMainServerUrl(normalized);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Ошибка сохранения URL" };
      }
    },
    "desktop:get-screen-sources": async () => {
      const pick = pendingScreenPick;
      if (!pick)
        return {
          sources: [],
          permissionError: null,
          platform: process.platform,
          theme: getActiveTheme(),
        };
      const pendingFetch = pick.initialFetchPromise;
      pick.initialFetchPromise = null;
      const result = await (pendingFetch ?? fetchScreenSources());
      if (pendingScreenPick !== pick || !alive(pickerWindow)) {
        result.sources = [];
        return {
          sources: [],
          permissionError: null,
          platform: process.platform,
          theme: getActiveTheme(),
        };
      }
      pick.sources = result.sources;
      pick.permissionError = result.permissionError;
      return {
        sources: result.sources.map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.id.startsWith("screen:") ? ("screen" as const) : ("window" as const),
          thumbnailDataUrl: `data:image/jpeg;base64,${s.thumbnail.toJPEG(70).toString("base64")}`,
          appIconDataUrl: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
        })),
        permissionError: result.permissionError,
        platform: process.platform,
        theme: getActiveTheme(),
        selectedPreset: currentScreenSharePreset,
      };
    },
    "desktop:select-screen-source": (_e, rawPayload: unknown) => {
      if (!pendingScreenPick) return;
      const payload =
        rawPayload && typeof rawPayload === "object"
          ? (rawPayload as { sourceId?: unknown; withSystemAudio?: unknown; presetId?: unknown })
          : null;
      const sourceId = typeof payload?.sourceId === "string" ? payload.sourceId : "";
      const presetId =
        typeof payload?.presetId === "string" && VALID_SCREEN_PRESETS.has(payload.presetId)
          ? payload.presetId
          : null;
      if (presetId && presetId !== "custom") {
        currentScreenSharePreset = presetId;
        sendMain("desktop:screen-share-preset-selected", presetId);
      }
      const selected = pendingScreenPick.sources.find((s) => s.id === sourceId);
      resolvePendingPick(
        selected
          ? { video: selected, ...(payload?.withSystemAudio ? { audio: "loopback" } : {}) }
          : {},
      );
      closeWin(pickerWindow);
    },
  };
  for (const [ch, fn] of Object.entries(handleMap)) ipcMain.handle(ch, fn);
  globalMicHotkey.registerIpc(ipcMain, (hotkey) =>
    saveConfigSafe({ ...(config ?? loadConfig()), globalMicHotkey: hotkey }),
  );
}

function handleDeepLink(deepLinkUrl?: string): void {
  if (!app.isReady() || !config || !alive(mainWindow)) {
    if (deepLinkUrl) pendingDeepLinkUrl = deepLinkUrl;
    if (app.isReady() && config) focusMainWindow();
    return;
  }
  focusMainWindow();
  const target = deepLinkUrl ? mapDeepLinkToServerPath(deepLinkUrl) : null;
  if (target) loadMainServerUrl(target);
}

if (!(TEST_USER_DATA_DIR ? true : app.requestSingleInstanceLock())) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) =>
    handleDeepLink(argv.find((a) => a.startsWith("lsmcomms://"))),
  );
  app.on("open-url", (e, url) => {
    e.preventDefault();
    handleDeepLink(url);
  });
  app.on("before-quit", () => {
    isQuitting = true;
    clearIdleCacheTimer();
    if (startupUpdateTimer) clearTimeout(startupUpdateTimer);
    if (periodicUpdateTimer) clearInterval(periodicUpdateTimer);
    startupUpdateTimer = periodicUpdateTimer = null;
    flushPersistBounds();
    setCallActiveState(false);
    globalMicHotkey.dispose();
    dismissIncomingCallIndicators();
    activeNotifications.clear();
    updater?.abortDownload();
  });
  app.on("activate", focusMainWindow);
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" && (!config?.minimizeToTray || isQuitting)) app.quit();
  });

  void app.whenReady().then(() => {
    config = loadConfig();
    globalMicHotkey.init(config.globalMicHotkey);
    nativeTheme.themeSource = config.theme || "dark";
    updater = createDesktopUpdater({
      appVersion: APP_VERSION,
      appBuild: APP_BUILD,
      getServerUrl: getActiveServerUrl,
      onStateChange: broadcastUpdaterState,
      onOpenUpdaterWindow: () => {
        focusMainWindow();
        openUpdaterWindow();
      },
      onNotifyAvailable: notifyUpdateAvailable,
      onBeforeQuitForInstall: () => {
        isQuitting = true;
      },
    });
    powerMonitor.on("resume", () => sendMain("desktop:system-resumed"));
    setupApplicationMenu();
    setupPermissionsAndMedia();
    registerIpcHandlers();
    if (!TEST_USER_DATA_DIR) setupTray();
    createMainWindow();
    if (process.env.LSM_DISABLE_AUTO_UPDATE_CHECK !== "1") {
      startupUpdateTimer = setTimeout(() => {
        startupUpdateTimer = null;
        void updater?.checkForUpdates({ silent: true });
      }, 8000);
      periodicUpdateTimer = setInterval(
        () => void updater?.checkForUpdates({ silent: true }),
        4 * 60 * 60 * 1000,
      );
      periodicUpdateTimer.unref();
    }
  });
}
