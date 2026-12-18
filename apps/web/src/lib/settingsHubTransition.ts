export type SettingsHubSection = "profile" | "media" | "notifications" | "exchange";

export type SettingsTransitionDirection = "forward" | "backward" | "none";

const SETTINGS_HUB_ORDER: readonly SettingsHubSection[] = [
  "profile",
  "media",
  "notifications",
  "exchange",
] as const;

export interface SettingsSectionMeta {
  testId: string;
  ariaLabel: string;
  subtitle: string;
  desktopSubtitle?: string;
}

export const SETTINGS_SECTION_META: Record<SettingsHubSection, SettingsSectionMeta> = {
  profile: {
    testId: "profile-settings-modal",
    ariaLabel: "Настройки профиля",
    subtitle: "Профиль, оформление и статус в корпоративном мессенджере",
  },
  media: {
    testId: "audio-video-settings-modal",
    ariaLabel: "Настройки аудио и видео",
    subtitle: "Устройства, звук и виртуальный фон по умолчанию для всех звонков",
  },
  notifications: {
    testId: "notification-settings-modal",
    ariaLabel: "Уведомления и устройства",
    subtitle: "Звуки, фоновые Web Push для звонков и мобильное приложение PWA",
    desktopSubtitle: "Звуки, системные уведомления Desktop и подключённые устройства",
  },
  exchange: {
    testId: "exchange-settings-modal",
    ariaLabel: "Интеграция с Outlook и Exchange",
    subtitle: "Интеграция с On-Premise Exchange (EWS) и календарная подписка .ics / webcal",
  },
};

export function getVisibleSettingsSections(showExchange: boolean): SettingsHubSection[] {
  return showExchange
    ? [...SETTINGS_HUB_ORDER]
    : SETTINGS_HUB_ORDER.filter((section) => section !== "exchange");
}

export function resolveSettingsTransitionDirection(
  prev: SettingsHubSection | null,
  next: SettingsHubSection,
): SettingsTransitionDirection {
  if (!prev || prev === next) return "none";
  const prevIdx = SETTINGS_HUB_ORDER.indexOf(prev);
  const nextIdx = SETTINGS_HUB_ORDER.indexOf(next);
  if (prevIdx === -1 || nextIdx === -1 || prevIdx === nextIdx) return "none";
  return nextIdx > prevIdx ? "forward" : "backward";
}

export function resolveActiveSettingsSection(flags: {
  profile: boolean;
  media: boolean;
  notifications: boolean;
  exchange: boolean;
  isExternalUser: boolean;
}): SettingsHubSection | null {
  if (flags.profile) return "profile";
  if (flags.media) return "media";
  if (flags.notifications) return "notifications";
  if (flags.exchange && !flags.isExternalUser) return "exchange";
  return null;
}

export function getNextSettingsTabByKey(
  sections: readonly SettingsHubSection[],
  active: SettingsHubSection,
  key: string,
): SettingsHubSection | null {
  if (sections.length === 0) return null;
  const idx = sections.indexOf(active);
  if (idx === -1) return null;
  if (key === "ArrowRight") return sections[(idx + 1) % sections.length] ?? null;
  if (key === "ArrowLeft") return sections[(idx - 1 + sections.length) % sections.length] ?? null;
  if (key === "Home") return sections[0] ?? null;
  if (key === "End") return sections[sections.length - 1] ?? null;
  return null;
}
