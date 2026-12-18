import type { ReleaseScreenshotMode } from "@lsm/shared/agent";

export interface ReleaseScreenshotPlanItem {
  target: string;
  caption: string;
  expectedVisual: string;
  clickTestId?: string;
  focusText?: string;
}

interface UiCaptureStep {
  action: "click" | "optional_click" | "wait";
  selector?: string;
  ms?: number;
}

export interface LiveUiScenario {
  key: string;
  defaultCaption: string;
  description: string;
  steps: UiCaptureStep[];
  verifySelector: string;
  filePatterns: RegExp[];
}

export interface ReviewerUiScenario {
  key: string;
  defaultCaption: string;
  description: string;
  buttonText: string;
  filePatterns: RegExp[];
}

const SAFE_TEST_ID_RE = /^[A-Za-z0-9_-]{2,80}$/;

export function sanitizeTestId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return SAFE_TEST_ID_RE.test(trimmed) ? trimmed : undefined;
}

function sanitizeFocusText(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .replace(/["'`[\]\\<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48);
  return cleaned.length >= 2 ? cleaned : undefined;
}

const OPEN_PLUSHKIN_DM_STEPS: UiCaptureStep[] = [
  { action: "click", selector: '[data-testid="nav-tab-chats"]' },
  { action: "wait", ms: 400 },
  { action: "click", selector: '[data-testid="open-compose-menu-btn"]' },
  { action: "wait", ms: 250 },
  { action: "click", selector: '[data-testid="compose-open-plushkin-btn"]' },
  { action: "wait", ms: 900 },
];

const COMMS_LIVE_SCENARIOS: readonly LiveUiScenario[] = [
  {
    key: "chat_conversation",
    defaultCaption: "Чаты и каналы LSM.Comms",
    description:
      "Открытый чат/канал с лентой сообщений, реакциями, цитатами, комментариями и шапкой беседы.",
    steps: [
      { action: "click", selector: '[data-testid="nav-tab-chats"]' },
      { action: "wait", ms: 500 },
      { action: "click", selector: '[data-testid^="conv-item-"]' },
      { action: "wait", ms: 800 },
    ],
    verifySelector: '[data-testid="chat-message-list"]',
    filePatterns: [
      /apps\/web\/src\/components\/(ChatPanel|chat\/MessageRow|chat\/MessageAttachmentsBlock|chat\/MessageDiscussionFooter|chat\/PollCard|app\/ConversationListItem|app\/ChatSidebar|app\/ChatFoldersBar)/i,
    ],
  },
  {
    key: "chat_composer_media",
    defaultCaption: "Пикер эмодзи, стикеров и GIF в чате",
    description:
      "Открытый пикер эмодзи, кастомных эмодзи-паков, стикеров и GIF-коллекций в поле ввода сообщения.",
    steps: [
      ...OPEN_PLUSHKIN_DM_STEPS,
      { action: "click", selector: '[data-testid="chat-media-picker-btn"]' },
      { action: "wait", ms: 500 },
    ],
    verifySelector: '[data-testid="media-picker-popover"]',
    filePatterns: [
      /apps\/web\/src\/components\/(EmojiStickerGifPicker|FullEmojiPicker|EmojiRenderer|chat\/MediaLibraryItemModal)/i,
    ],
  },
  {
    key: "chat_composer_format",
    defaultCaption: "Панель форматирования сообщений в чате",
    description: "Поле ввода сообщения с открытой панелью форматирования текста (Markdown/rich).",
    steps: [
      ...OPEN_PLUSHKIN_DM_STEPS,
      { action: "click", selector: '[data-testid="composer-format-btn"]' },
      { action: "wait", ms: 400 },
    ],
    verifySelector: '[data-testid="composer-format-btn"]',
    filePatterns: [/apps\/web\/src\/components\/chat\/MessageComposer/i],
  },
  {
    key: "chat_compose_menu",
    defaultCaption: "Меню создания чатов, каналов и ботов обратной связи",
    description:
      "Выпадающее меню создания нового чата, группы, канала, открытия Плюшкина и ботов обратной связи.",
    steps: [
      { action: "click", selector: '[data-testid="nav-tab-chats"]' },
      { action: "wait", ms: 400 },
      { action: "click", selector: '[data-testid="open-compose-menu-btn"]' },
      { action: "wait", ms: 400 },
    ],
    verifySelector: '[data-testid="open-new-group-btn"], [data-testid="open-feedback-comms-btn"]',
    filePatterns: [/apps\/web\/src\/components\/app\/ComposeMenuPopover/i],
  },
  {
    key: "plushkin_chat",
    defaultCaption: "Чат с ИИ-ассистентом Плюшкиным",
    description:
      "Личный диалог с ИИ-ассистентом Плюшкиным в мессенджере (история, блоки ответов, кнопки действий).",
    steps: OPEN_PLUSHKIN_DM_STEPS,
    verifySelector: '[data-testid="chat-message-list"]',
    filePatterns: [/apps\/web\/src\/components\/chat\/PlushkinAiBlocks/i],
  },
  {
    key: "notifications_center",
    defaultCaption: "Центр уведомлений LSM.Comms",
    description:
      "Поповер центра уведомлений в навигации (список событий, звук, переход к настройкам push).",
    steps: [
      { action: "click", selector: '[data-testid="nav-notifications-btn"]' },
      { action: "wait", ms: 500 },
    ],
    verifySelector: '[data-testid="notification-center-popover"]',
    filePatterns: [
      /apps\/web\/src\/components\/(NotificationCenterPopover|MessageNotificationToastCard)/i,
    ],
  },
  {
    key: "meeting_create_modal",
    defaultCaption: "Окно планирования и настройки встречи",
    description:
      "Модальное окно создания/планирования встречи: обязательные и опциональные участники, дата/время, повторения, безопасность, запись.",
    steps: [
      { action: "click", selector: '[data-testid="nav-tab-meetings"]' },
      { action: "wait", ms: 500 },
      { action: "click", selector: '[data-testid="open-schedule-meeting-modal-btn"]' },
      { action: "wait", ms: 600 },
    ],
    verifySelector: '[data-testid="meeting-modal"]',
    filePatterns: [
      /apps\/web\/src\/components\/(MeetingModal|MeetingParticipantsSection|SchedulingAssistant)/i,
    ],
  },
  {
    key: "meeting_ai_settings",
    defaultCaption: "Настройки ИИ-агента Плюшкина для встречи",
    description:
      "Вкладка «Плюшкин / ИИ-ассистент» внутри модального окна создания встречи (режимы, автоподключение, доступ к транскрипту).",
    steps: [
      { action: "click", selector: '[data-testid="nav-tab-meetings"]' },
      { action: "wait", ms: 500 },
      { action: "click", selector: '[data-testid="open-schedule-meeting-modal-btn"]' },
      { action: "wait", ms: 500 },
      { action: "click", selector: '[data-testid="meeting-modal-tab-assistant"]' },
      { action: "wait", ms: 400 },
    ],
    verifySelector: '[data-testid="meeting-modal-tab-assistant"]',
    filePatterns: [],
  },
  {
    key: "meeting_ai_draft",
    defaultCaption: "ИИ-планировщик встреч с Плюшкиным",
    description:
      "Модальное окно создания встречи по текстовой или голосовой команде Плюшкину с подбором свободных слотов.",
    steps: [
      { action: "click", selector: '[data-testid="nav-tab-meetings"]' },
      { action: "wait", ms: 500 },
      { action: "click", selector: '[data-testid="meetings-ai-create-btn"]' },
      { action: "wait", ms: 600 },
    ],
    verifySelector: '[data-testid="ai-meeting-prompt-input"]',
    filePatterns: [/apps\/web\/src\/components\/AiMeetingModal/i],
  },
  {
    key: "meetings_list",
    defaultCaption: "Раздел встреч и записей LSM.Comms",
    description:
      "Список встреч, кнопки мгновенного созвона/планирования, карточка деталей встречи и артефактов.",
    steps: [
      { action: "click", selector: '[data-testid="nav-tab-meetings"]' },
      { action: "wait", ms: 700 },
    ],
    verifySelector: '[data-testid="open-schedule-meeting-modal-btn"]',
    filePatterns: [/apps\/web\/src\/components\/app\/(MeetingDetailsPane|MeetingLinkArtifacts)/i],
  },
  {
    key: "calendar_view",
    defaultCaption: "Календарь встреч LSM.Comms",
    description:
      "Сетка календаря (месяц/неделя/список), события, фильтры и синхронизация Exchange.",
    steps: [
      { action: "click", selector: '[data-testid="nav-tab-calendar"]' },
      { action: "wait", ms: 800 },
    ],
    verifySelector: '[data-testid="calendar-panel"]',
    filePatterns: [/apps\/web\/src\/components\/(CalendarPanel|calendar\/)/i],
  },
  {
    key: "contacts_view",
    defaultCaption: "Адресная книга и контакты LSM.Comms",
    description: "Каталог сотрудников, поиск, теги/отделы и быстрый старт чата или звонка.",
    steps: [
      { action: "click", selector: '[data-testid="nav-tab-contacts"]' },
      { action: "wait", ms: 700 },
    ],
    verifySelector: '[data-testid="contacts-panel"]',
    filePatterns: [/apps\/web\/src\/components\/(ContactsPanel|contacts\/|UserProfileModal)/i],
  },
  {
    key: "whiteboards_view",
    defaultCaption: "Интерактивные доски LSM.Comms",
    description: "Раздел совместных досок (Whiteboards) и панель управления холстами.",
    steps: [
      { action: "click", selector: '[data-testid="nav-tab-whiteboards"]' },
      { action: "wait", ms: 900 },
    ],
    verifySelector: '[data-testid="nav-tab-whiteboards"]',
    filePatterns: [/apps\/web\/src\/components\/whiteboard\//i],
  },
  {
    key: "settings_profile",
    defaultCaption: "Настройки профиля и статуса LSM.Comms",
    description: "Модальное окно настроек: вкладка профиля, аватар, эмодзи-статус и описание.",
    steps: [
      { action: "click", selector: '[data-testid="rail-profile-btn"]' },
      { action: "wait", ms: 250 },
      { action: "click", selector: '[data-testid="open-profile-settings-btn"]' },
      { action: "wait", ms: 600 },
    ],
    verifySelector: '[data-testid="profile-save-btn"]',
    filePatterns: [/apps\/web\/src\/components\/ProfileSettingsModal/i],
  },
  {
    key: "settings_media",
    defaultCaption: "Настройки аудио, видео и фонов LSM.Comms",
    description:
      "Вкладка «Аудио и видео» в настройках: выбор гарнитуры/микрофона/камеры, эффекты фона и качество видео.",
    steps: [
      { action: "click", selector: '[data-testid="rail-profile-btn"]' },
      { action: "wait", ms: 250 },
      { action: "click", selector: '[data-testid="open-profile-settings-btn"]' },
      { action: "wait", ms: 500 },
      { action: "click", selector: '[data-testid="settings-hub-tab-media"]' },
      { action: "wait", ms: 600 },
    ],
    verifySelector: '[data-testid="settings-hub-tab-media"]',
    filePatterns: [
      /apps\/web\/src\/components\/(AudioVideoSettingsModal|MediaEffectsModal|VideoStreamSettingsPanel|DeviceSettingsPopover)/i,
    ],
  },
  {
    key: "settings_notifications",
    defaultCaption: "Настройки уведомлений и push LSM.Comms",
    description: "Вкладка «Уведомления» в настройках: звук, браузерные/десктоп push-уведомления.",
    steps: [
      { action: "click", selector: '[data-testid="rail-profile-btn"]' },
      { action: "wait", ms: 250 },
      { action: "click", selector: '[data-testid="open-profile-settings-btn"]' },
      { action: "wait", ms: 500 },
      { action: "click", selector: '[data-testid="settings-hub-tab-notifications"]' },
      { action: "wait", ms: 500 },
    ],
    verifySelector: '[data-testid="settings-hub-tab-notifications"]',
    filePatterns: [
      /apps\/web\/src\/components\/(NotificationSettingsModal|DesktopNotificationSettingsSection)/i,
    ],
  },
  {
    key: "settings_exchange",
    defaultCaption: "Настройки интеграции Exchange (почта и календарь)",
    description:
      "Вкладка «Exchange» в настройках: подключение корпоративной почты, календаря и направления синхронизации.",
    steps: [
      { action: "click", selector: '[data-testid="rail-profile-btn"]' },
      { action: "wait", ms: 250 },
      { action: "click", selector: '[data-testid="open-profile-settings-btn"]' },
      { action: "wait", ms: 500 },
      { action: "click", selector: '[data-testid="settings-hub-tab-exchange"]' },
      { action: "wait", ms: 500 },
    ],
    verifySelector: '[data-testid="settings-hub-tab-exchange"]',
    filePatterns: [
      /apps\/web\/src\/components\/(ExchangeSettingsModal|ExchangeSyncDirectionsCard|ExchangeIcsTab|MailPanel|mail\/)/i,
    ],
  },
  {
    key: "download_apps",
    defaultCaption: "Окно скачивания приложений и версий LSM.Comms",
    description:
      "Модальное окно «Скачать приложение»: сборки для macOS, Windows, Android и установка PWA.",
    steps: [
      { action: "click", selector: '[data-testid="nav-download-app-btn"]' },
      { action: "wait", ms: 600 },
    ],
    verifySelector:
      '[data-testid="download-primary-app-link"], [data-testid="download-modal-pwa-btn"]',
    filePatterns: [
      /apps\/web\/src\/components\/(DownloadAppsModal|MacInstallGuide|DesktopUpdateBanner|WebAutoUpdateBanner)/i,
    ],
  },
  {
    key: "feedback_modal",
    defaultCaption: "Форма обратной связи и баг-репортов",
    description: "Диалог отправки обратной связи или сообщения о проблеме из меню чатов.",
    steps: [
      { action: "click", selector: '[data-testid="nav-tab-chats"]' },
      { action: "wait", ms: 400 },
      { action: "click", selector: '[data-testid="open-compose-menu-btn"]' },
      { action: "wait", ms: 250 },
      { action: "click", selector: '[data-testid="open-feedback-comms-btn"]' },
      { action: "wait", ms: 600 },
    ],
    verifySelector: '[data-testid="chat-message-list"], form, [role="dialog"]',
    filePatterns: [/apps\/web\/src\/components\/.*Feedback/i],
  },
  {
    key: "theme_light",
    defaultCaption: "Светлая тема оформления LSM.Comms",
    description:
      "Интерфейс LSM.Comms в светлой теме оформления (использовать только при изменениях темы/дизайна).",
    steps: [
      { action: "click", selector: '[data-testid="rail-profile-btn"]' },
      { action: "wait", ms: 250 },
      { action: "click", selector: '[data-testid="open-profile-settings-btn"]' },
      { action: "wait", ms: 400 },
      { action: "click", selector: '[data-testid="settings-theme-light"]' },
      { action: "wait", ms: 300 },
      {
        action: "click",
        selector: '[data-testid="profile-settings-modal"] [aria-label="Закрыть"]',
      },
      { action: "wait", ms: 300 },
      { action: "click", selector: '[data-testid="nav-tab-chats"]' },
      { action: "wait", ms: 350 },
      { action: "optional_click", selector: '[data-testid^="conv-item-"]' },
      { action: "wait", ms: 600 },
    ],
    verifySelector: '[data-testid="desktop-nav-rail"]',
    filePatterns: [],
  },
];

const REVIEWER_PREVIEW_SCENARIOS: readonly ReviewerUiScenario[] = [
  {
    key: "dashboard",
    defaultCaption: "LSM AI Reviewer — Проверки и раунды",
    description: "Вкладка «Проверки»: список прогонов AI-ревью, раунды, вердикты и замечания.",
    buttonText: "Проверки",
    filePatterns: [/web\/.*(Dashboard|Run|Review)/i],
  },
  {
    key: "changelog",
    defaultCaption: "LSM AI Reviewer — Чейнджлог и отсечки",
    description:
      "Вкладка «Чейнджлог»: каналы поставки, отсечки релизов и синхронизация с Confluence.",
    buttonText: "Чейнджлог",
    filePatterns: [/web\/.*(Changelog|Delivery|Cut)/i],
  },
  {
    key: "analytics",
    defaultCaption: "LSM AI Reviewer — Затраты и аналитика",
    description: "Вкладка «Затраты»: статистика токенов, моделей, проектов и месячный бюджет.",
    buttonText: "Затраты",
    filePatterns: [/web\/.*(Analytics|Cost)/i],
  },
  {
    key: "settings",
    defaultCaption: "LSM AI Reviewer — Настройки",
    description: "Вкладка «Настройки»: параметры GitLab, Confluence, моделей, контуров и бюджета.",
    buttonText: "Настройки",
    filePatterns: [/web\/.*Settings/i],
  },
];

const LEGACY_COMMS_HINT_MAP: Record<string, string> = {
  chat: "chat_conversation",
  meetings: "meetings_list",
  calendar: "calendar_view",
  mail: "settings_exchange",
  plushkin: "plushkin_chat",
  settings: "settings_profile",
  contacts: "contacts_view",
  whiteboards: "whiteboards_view",
};

export function findCommsScenario(key: string): LiveUiScenario | undefined {
  const mapped = LEGACY_COMMS_HINT_MAP[key] ?? key;
  return COMMS_LIVE_SCENARIOS.find((s) => s.key === mapped);
}

export function findReviewerScenario(key: string): ReviewerUiScenario | undefined {
  return REVIEWER_PREVIEW_SCENARIOS.find((s) => s.key === key);
}

export function buildScreenshotCatalogPrompt(
  mode: ReleaseScreenshotMode,
  maxScreenshots: number,
): string {
  if (maxScreenshots <= 0 || mode === "none") {
    return "Скриншоты отключены (`screenshotPlan`: []).";
  }
  if (mode === "comms_live") {
    const list = COMMS_LIVE_SCENARIOS.map((s) => `  - "${s.key}": ${s.description}`).join("\n");
    return [
      `Доступные живые экраны/модалки LSM.Comms для захвата (выбирай от 0 до ${maxScreenshots}, СТРОГО только то, что РЕАЛЬНО изменилось и визуально видно в веб-интерфейсе):`,
      list,
      "КРИТИЧНО для screenshotPlan:",
      "- НЕ выбирай общие экраны для галочки! Если обновление касается только мобильного приложения, бэкенда/API, активного WebRTC-звонка (который нельзя показать без реального созвона), админки или CI — верни ПУСТОЙ массив `screenshotPlan: []`.",
      "- Лучше 0 или 1 точный скриншот именно новой функции, чем 3 посторонних пустых вкладки.",
      "- В `caption` кратко опиши, что именно НОВОГО показано на этом скрине.",
      "- В `expectedVisual` опиши, какой элемент/раздел должен быть виден на скрине.",
      "- Опционально можешь указать `clickTestId` (ТОЛЬКО если видел конкретный `data-testid` новой кнопки/вкладки в диффе!).",
    ].join("\n");
  }
  if (mode === "reviewer_preview") {
    const list = REVIEWER_PREVIEW_SCENARIOS.map((s) => `  - "${s.key}": ${s.description}`).join(
      "\n",
    );
    return [
      `Доступные вкладки Web UI LSM AI Reviewer для захвата (выбирай от 0 до ${maxScreenshots}, СТРОГО только те вкладки, чей UI изменился в этом обновлении):`,
      list,
      "Если Web UI не менялся (только CLI/воркер/бэкенд) — верни `screenshotPlan: []`.",
    ].join("\n");
  }
  return "Скриншоты берутся из реальных медиафайлов репозитория или списка URL (`screenshotPlan`: []).";
}

export function normalizeScreenshotPlan(
  raw: unknown,
  mode: ReleaseScreenshotMode,
  maxCount: number,
): ReleaseScreenshotPlanItem[] {
  if (maxCount <= 0 || !Array.isArray(raw)) return [];
  const validKeys =
    mode === "comms_live"
      ? new Set(COMMS_LIVE_SCENARIOS.map((s) => s.key))
      : mode === "reviewer_preview"
        ? new Set(REVIEWER_PREVIEW_SCENARIOS.map((s) => s.key))
        : null;
  if (!validKeys) return [];

  const out: ReleaseScreenshotPlanItem[] = [];
  const seenTargets = new Set<string>();

  for (const item of raw) {
    if (out.length >= maxCount) break;
    if (typeof item === "string") {
      const mapped = mode === "comms_live" ? (LEGACY_COMMS_HINT_MAP[item] ?? item) : item;
      if (!validKeys.has(mapped) || seenTargets.has(mapped)) continue;
      seenTargets.add(mapped);
      const def = mode === "comms_live" ? findCommsScenario(mapped) : findReviewerScenario(mapped);
      if (!def) continue;
      out.push({
        target: mapped,
        caption: def.defaultCaption,
        expectedVisual: def.description,
      });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const rawTarget = typeof obj.target === "string" ? obj.target.trim() : "";
    const mapped =
      mode === "comms_live" ? (LEGACY_COMMS_HINT_MAP[rawTarget] ?? rawTarget) : rawTarget;
    if (!mapped || !validKeys.has(mapped) || seenTargets.has(mapped)) continue;
    seenTargets.add(mapped);
    const def = mode === "comms_live" ? findCommsScenario(mapped) : findReviewerScenario(mapped);
    if (!def) continue;
    const caption =
      typeof obj.caption === "string" && obj.caption.trim()
        ? obj.caption.trim().slice(0, 180)
        : def.defaultCaption;
    const expectedVisual =
      typeof obj.expectedVisual === "string" && obj.expectedVisual.trim()
        ? obj.expectedVisual.trim().slice(0, 220)
        : def.description;
    out.push({
      target: mapped,
      caption,
      expectedVisual,
      clickTestId: sanitizeTestId(obj.clickTestId),
      focusText: sanitizeFocusText(obj.focusText),
    });
  }
  return out;
}

export function inferScreenshotPlansFromDiff(
  files: string[],
  mode: ReleaseScreenshotMode,
  maxCount: number,
): ReleaseScreenshotPlanItem[] {
  if (maxCount <= 0 || files.length === 0) return [];
  const out: ReleaseScreenshotPlanItem[] = [];
  if (mode === "comms_live") {
    for (const scenario of COMMS_LIVE_SCENARIOS) {
      if (out.length >= maxCount) break;
      if (scenario.filePatterns.length === 0) continue;
      if (files.some((f) => scenario.filePatterns.some((re) => re.test(f)))) {
        out.push({
          target: scenario.key,
          caption: scenario.defaultCaption,
          expectedVisual: scenario.description,
        });
      }
    }
    return out;
  }
  if (mode === "reviewer_preview") {
    for (const scenario of REVIEWER_PREVIEW_SCENARIOS) {
      if (out.length >= maxCount) break;
      if (files.some((f) => scenario.filePatterns.some((re) => re.test(f)))) {
        out.push({
          target: scenario.key,
          caption: scenario.defaultCaption,
          expectedVisual: scenario.description,
        });
      }
    }
    return out;
  }
  return [];
}
