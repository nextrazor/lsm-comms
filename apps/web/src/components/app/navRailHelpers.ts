export function shouldHideDesktopSidebar(nav: string): boolean {
  return nav === "contacts" || nav === "mail" || nav === "whiteboards" || nav === "admin";
}

export interface RailScrollIndicators {
  canScrollUp: boolean;
  canScrollDown: boolean;
}

const SCROLL_EPSILON_PX = 2;

export function computeRailScrollIndicators(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
): RailScrollIndicators {
  const maxScrollTop = Math.max(0, scrollHeight - clientHeight);
  if (maxScrollTop <= SCROLL_EPSILON_PX) {
    return { canScrollUp: false, canScrollDown: false };
  }
  return {
    canScrollUp: scrollTop > SCROLL_EPSILON_PX,
    canScrollDown: scrollTop < maxScrollTop - SCROLL_EPSILON_PX,
  };
}

export interface RailAppsButtonPresentation {
  hasUpdate: boolean;
  label: string;
  title: string;
  ariaLabel: string;
  tone: "default" | "update" | "mandatory";
}

export function resolveRailAppsButtonPresentation(opts: {
  isDesktop: boolean;
  expanded: boolean;
  desktopUpdateVersion?: string | null;
  desktopUpdateMandatory?: boolean;
}): RailAppsButtonPresentation {
  const hasUpdate = Boolean(opts.isDesktop && opts.desktopUpdateVersion);
  if (hasUpdate && opts.desktopUpdateVersion) {
    return {
      hasUpdate: true,
      label: opts.expanded ? `Обновить v${opts.desktopUpdateVersion}` : "Обновить",
      title: `Доступно обновление v${opts.desktopUpdateVersion} • Приложения и версии`,
      ariaLabel: `Доступно обновление v${opts.desktopUpdateVersion}, открыть приложения и обновления`,
      tone: opts.desktopUpdateMandatory ? "mandatory" : "update",
    };
  }
  if (opts.isDesktop) {
    return {
      hasUpdate: false,
      label: opts.expanded ? "Приложения и версия" : "Приложения",
      title: "Приложения и проверка обновлений",
      ariaLabel: "Приложения и проверка обновлений",
      tone: "default",
    };
  }
  return {
    hasUpdate: false,
    label: opts.expanded ? "Скачать приложение" : "Скачать",
    title: "Скачать десктопное и мобильное приложение",
    ariaLabel: "Скачать десктопное и мобильное приложение",
    tone: "default",
  };
}
