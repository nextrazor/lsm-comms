export type VirtualBackgroundPack = "serious" | "meme";

export type VirtualBackgroundAudience = "all" | "internal";

export interface VirtualBackgroundPreset {
  id: string;
  label: string;
  pack: VirtualBackgroundPack;
  audience: VirtualBackgroundAudience;
  url: string;
}

export interface VirtualBackgroundPackMeta {
  id: VirtualBackgroundPack;
  label: string;
  shortLabel: string;
  audienceLabel: string;
}

export const VIRTUAL_BACKGROUND_PACK_META: Record<
  VirtualBackgroundPack,
  VirtualBackgroundPackMeta
> = {
  serious: {
    id: "serious",
    label: "Деловые",
    shortLabel: "Деловые",
    audienceLabel: "Для внешних и внутренних встреч",
  },
  meme: {
    id: "meme",
    label: "Мемные",
    shortLabel: "Мемные",
    audienceLabel: "Только для внутренних встреч",
  },
};

export const VIRTUAL_BACKGROUNDS: readonly VirtualBackgroundPreset[] = [
  // Pack 1: Серьёзные / деловые (доступны внешним и внутренним участникам)
  {
    id: "serious-modern-office",
    label: "Панорамный офис",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-modern-office.jpg",
  },
  {
    id: "serious-executive-boardroom",
    label: "Переговорная премиум",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-executive-boardroom.jpg",
  },
  {
    id: "serious-home-study",
    label: "Уютный кабинет",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-home-study.jpg",
  },
  {
    id: "serious-architectural-minimal",
    label: "Светлый минимализм",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-architectural-minimal.jpg",
  },
  {
    id: "serious-branded-studio",
    label: "Студия LSM",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-branded-studio.jpg",
  },
  {
    id: "serious-tech-loft",
    label: "Техно-лофт",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-tech-loft.jpg",
  },
  {
    id: "serious-sunset-office",
    label: "Вечерний офис",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-sunset-office.jpg",
  },
  {
    id: "serious-biophilic-office",
    label: "Эко-офис",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-biophilic-office.jpg",
  },
  {
    id: "serious-classic-library",
    label: "Библиотека",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-classic-library.jpg",
  },
  {
    id: "serious-japandi-room",
    label: "Japandi",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-japandi-room.jpg",
  },
  {
    id: "serious-alpine-study",
    label: "Вид на горы",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-alpine-study.jpg",
  },
  {
    id: "serious-boutique-lounge",
    label: "Бизнес-лаунж",
    pack: "serious",
    audience: "all",
    url: "/backgrounds/serious-boutique-lounge.jpg",
  },

  // Pack 2: Мемные / командные (только для внутренних участников)
  {
    id: "meme-this-is-fine",
    label: "Всё хорошо",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-this-is-fine.jpg",
  },
  {
    id: "meme-server-chaos",
    label: "Серверная в пятницу",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-server-chaos.jpg",
  },
  {
    id: "meme-luxury-yacht",
    label: "Удалёнка с яхты",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-luxury-yacht.jpg",
  },
  {
    id: "meme-grandma-carpet",
    label: "Бабушкин ковёр",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-grandma-carpet.jpg",
  },
  {
    id: "meme-cat-boardroom",
    label: "Совет директоров",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-cat-boardroom.jpg",
  },
  {
    id: "meme-space-station",
    label: "Орбитальная станция",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-space-station.jpg",
  },
  {
    id: "meme-podcast-studio",
    label: "Свой подкаст",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-podcast-studio.jpg",
  },
  {
    id: "meme-backrooms",
    label: "Backrooms",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-backrooms.jpg",
  },
  {
    id: "meme-office-blinds",
    label: "Офис (жалюзи)",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-office-blinds.jpg",
  },
  {
    id: "meme-red-string-board",
    label: "Красные нитки",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-red-string-board.jpg",
  },
  {
    id: "meme-trading-wall",
    label: "6 мониторов",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-trading-wall.jpg",
  },
  {
    id: "meme-swamp-cabin",
    label: "Моё болото",
    pack: "meme",
    audience: "internal",
    url: "/backgrounds/meme-swamp-cabin.jpg",
  },
] as const;

export function getVirtualBackgroundsByPack(
  pack: VirtualBackgroundPack,
): readonly VirtualBackgroundPreset[] {
  return VIRTUAL_BACKGROUNDS.filter((preset) => preset.pack === pack);
}

export function getVirtualBackgroundsForAudience(
  allowMemePack: boolean,
): readonly VirtualBackgroundPreset[] {
  if (allowMemePack) {
    return VIRTUAL_BACKGROUNDS;
  }
  return VIRTUAL_BACKGROUNDS.filter((preset) => preset.audience === "all");
}

export function findVirtualBackgroundPreset(
  presetIdOrUrl: string | null | undefined,
): VirtualBackgroundPreset | null {
  if (!presetIdOrUrl) return null;
  const trimmed = presetIdOrUrl.trim();
  if (!trimmed) return null;
  return (
    VIRTUAL_BACKGROUNDS.find(
      (preset) => preset.id === trimmed || preset.url === trimmed,
    ) ?? null
  );
}

export function isMemeVirtualBackground(
  presetIdOrUrl: string | null | undefined,
): boolean {
  const preset = findVirtualBackgroundPreset(presetIdOrUrl);
  return preset?.pack === "meme";
}
