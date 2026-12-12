export type VirtualBackgroundPack = "serious" | "meme";
export type VirtualBackgroundAudience = "all" | "internal";

export interface VirtualBackgroundPreset {
  id: string;
  label: string;
  pack: VirtualBackgroundPack;
  audience: VirtualBackgroundAudience;
  url: string;
  thumbUrl: string;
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

const buildPack = (
  pack: VirtualBackgroundPack,
  audience: VirtualBackgroundAudience,
  items: ReadonlyArray<readonly [string, string]>,
): VirtualBackgroundPreset[] =>
  items.map(([id, label]) => ({
    id,
    label,
    pack,
    audience,
    url: `/backgrounds/${id}.webp`,
    thumbUrl: `/backgrounds/thumbs/${id}.webp`,
  }));

export const VIRTUAL_BACKGROUNDS: readonly VirtualBackgroundPreset[] = [
  ...buildPack("serious", "all", [
    ["serious-modern-office", "Панорамный офис"],
    ["serious-executive-boardroom", "Переговорная премиум"],
    ["serious-home-study", "Уютный кабинет"],
    ["serious-architectural-minimal", "Светлый минимализм"],
    ["serious-branded-studio", "Студия LSM"],
    ["serious-tech-loft", "Техно-лофт"],
    ["serious-sunset-office", "Вечерний офис"],
    ["serious-biophilic-office", "Эко-офис"],
    ["serious-classic-library", "Библиотека"],
    ["serious-japandi-room", "Japandi"],
    ["serious-alpine-study", "Вид на горы"],
    ["serious-boutique-lounge", "Бизнес-лаунж"],
  ]),
  ...buildPack("meme", "internal", [
    ["meme-this-is-fine", "Всё хорошо"],
    ["meme-server-chaos", "Серверная в пятницу"],
    ["meme-luxury-yacht", "Удалёнка с яхты"],
    ["meme-grandma-carpet", "Бабушкин ковёр"],
    ["meme-cat-boardroom", "Совет директоров"],
    ["meme-space-station", "Орбитальная станция"],
    ["meme-podcast-studio", "Свой подкаст"],
    ["meme-backrooms", "Backrooms"],
    ["meme-office-blinds", "Офис (жалюзи)"],
    ["meme-red-string-board", "Красные нитки"],
    ["meme-trading-wall", "6 мониторов"],
    ["meme-swamp-cabin", "Моё болото"],
  ]),
] as const;

export function getVirtualBackgroundsByPack(
  pack: VirtualBackgroundPack,
): readonly VirtualBackgroundPreset[] {
  return VIRTUAL_BACKGROUNDS.filter((preset) => preset.pack === pack);
}
export function getVirtualBackgroundsForAudience(
  allowMemePack: boolean,
): readonly VirtualBackgroundPreset[] {
  return allowMemePack
    ? VIRTUAL_BACKGROUNDS
    : VIRTUAL_BACKGROUNDS.filter((preset) => preset.audience === "all");
}
export function findVirtualBackgroundPreset(
  presetIdOrUrl: string | null | undefined,
): VirtualBackgroundPreset | null {
  const trimmed = presetIdOrUrl?.trim();
  if (!trimmed) return null;
  const norm = trimmed.replace(/^\/backgrounds\/([^/?#]+)\.jpg$/i, "/backgrounds/$1.webp");
  return (
    VIRTUAL_BACKGROUNDS.find((p) => p.id === norm || p.url === norm || p.thumbUrl === norm) ?? null
  );
}
export function isMemeVirtualBackground(presetIdOrUrl: string | null | undefined): boolean {
  return findVirtualBackgroundPreset(presetIdOrUrl)?.pack === "meme";
}
