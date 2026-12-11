import * as SecureStore from "expo-secure-store";

export type MobileVirtualBackgroundPack = "serious" | "meme";

export interface MobileVirtualBackgroundPreset {
  id: string;
  label: string;
  pack: MobileVirtualBackgroundPack;
  audience: "all" | "internal";
  path: string;
}

export interface MobileVirtualBackgroundSelection {
  mode: "none" | "blur" | "image";
  presetId: string | null;
}

export const DEFAULT_MOBILE_VIRTUAL_BACKGROUND: MobileVirtualBackgroundSelection = {
  mode: "none",
  presetId: null,
};

export const MOBILE_VIRTUAL_BACKGROUND_PACK_META: Record<
  MobileVirtualBackgroundPack,
  { id: MobileVirtualBackgroundPack; label: string; audienceLabel: string }
> = {
  serious: {
    id: "serious",
    label: "Деловые",
    audienceLabel: "Для внешних и внутренних встреч",
  },
  meme: {
    id: "meme",
    label: "Мемные",
    audienceLabel: "Только для внутренних встреч",
  },
};

export const MOBILE_VIRTUAL_BACKGROUNDS: readonly MobileVirtualBackgroundPreset[] = [
  // Serious pack (external + internal)
  { id: "serious-modern-office", label: "Панорамный офис", pack: "serious", audience: "all", path: "/backgrounds/serious-modern-office.jpg" },
  { id: "serious-executive-boardroom", label: "Переговорная премиум", pack: "serious", audience: "all", path: "/backgrounds/serious-executive-boardroom.jpg" },
  { id: "serious-home-study", label: "Уютный кабинет", pack: "serious", audience: "all", path: "/backgrounds/serious-home-study.jpg" },
  { id: "serious-architectural-minimal", label: "Светлый минимализм", pack: "serious", audience: "all", path: "/backgrounds/serious-architectural-minimal.jpg" },
  { id: "serious-branded-studio", label: "Студия LSM", pack: "serious", audience: "all", path: "/backgrounds/serious-branded-studio.jpg" },
  { id: "serious-tech-loft", label: "Техно-лофт", pack: "serious", audience: "all", path: "/backgrounds/serious-tech-loft.jpg" },
  { id: "serious-sunset-office", label: "Вечерний офис", pack: "serious", audience: "all", path: "/backgrounds/serious-sunset-office.jpg" },
  { id: "serious-biophilic-office", label: "Эко-офис", pack: "serious", audience: "all", path: "/backgrounds/serious-biophilic-office.jpg" },
  { id: "serious-classic-library", label: "Библиотека", pack: "serious", audience: "all", path: "/backgrounds/serious-classic-library.jpg" },
  { id: "serious-japandi-room", label: "Japandi", pack: "serious", audience: "all", path: "/backgrounds/serious-japandi-room.jpg" },
  { id: "serious-alpine-study", label: "Вид на горы", pack: "serious", audience: "all", path: "/backgrounds/serious-alpine-study.jpg" },
  { id: "serious-boutique-lounge", label: "Бизнес-лаунж", pack: "serious", audience: "all", path: "/backgrounds/serious-boutique-lounge.jpg" },

  // Meme pack (internal only)
  { id: "meme-this-is-fine", label: "Всё хорошо", pack: "meme", audience: "internal", path: "/backgrounds/meme-this-is-fine.jpg" },
  { id: "meme-server-chaos", label: "Серверная в пятницу", pack: "meme", audience: "internal", path: "/backgrounds/meme-server-chaos.jpg" },
  { id: "meme-luxury-yacht", label: "Удалёнка с яхты", pack: "meme", audience: "internal", path: "/backgrounds/meme-luxury-yacht.jpg" },
  { id: "meme-grandma-carpet", label: "Бабушкин ковёр", pack: "meme", audience: "internal", path: "/backgrounds/meme-grandma-carpet.jpg" },
  { id: "meme-cat-boardroom", label: "Совет директоров", pack: "meme", audience: "internal", path: "/backgrounds/meme-cat-boardroom.jpg" },
  { id: "meme-space-station", label: "Орбитальная станция", pack: "meme", audience: "internal", path: "/backgrounds/meme-space-station.jpg" },
  { id: "meme-podcast-studio", label: "Свой подкаст", pack: "meme", audience: "internal", path: "/backgrounds/meme-podcast-studio.jpg" },
  { id: "meme-backrooms", label: "Backrooms", pack: "meme", audience: "internal", path: "/backgrounds/meme-backrooms.jpg" },
  { id: "meme-office-blinds", label: "Офис (жалюзи)", pack: "meme", audience: "internal", path: "/backgrounds/meme-office-blinds.jpg" },
  { id: "meme-red-string-board", label: "Красные нитки", pack: "meme", audience: "internal", path: "/backgrounds/meme-red-string-board.jpg" },
  { id: "meme-trading-wall", label: "6 мониторов", pack: "meme", audience: "internal", path: "/backgrounds/meme-trading-wall.jpg" },
  { id: "meme-swamp-cabin", label: "Моё болото", pack: "meme", audience: "internal", path: "/backgrounds/meme-swamp-cabin.jpg" },
] as const;

const STORAGE_KEY = "lsm_mobile_virtual_background_v1";

export function getMobileVirtualBackgroundsByPack(
  pack: MobileVirtualBackgroundPack,
): readonly MobileVirtualBackgroundPreset[] {
  return MOBILE_VIRTUAL_BACKGROUNDS.filter((item) => item.pack === pack);
}

export function isMobileMemeBackground(presetId: string | null | undefined): boolean {
  if (!presetId) return false;
  return MOBILE_VIRTUAL_BACKGROUNDS.some((item) => item.id === presetId && item.pack === "meme");
}

export function sanitizeMobileVirtualBackground(
  raw: Partial<MobileVirtualBackgroundSelection> | null | undefined,
  allowMemePack: boolean,
): MobileVirtualBackgroundSelection {
  const mode = raw?.mode === "blur" || raw?.mode === "image" || raw?.mode === "none" ? raw.mode : "none";
  if (mode !== "image") {
    return { mode, presetId: null };
  }
  const preset = MOBILE_VIRTUAL_BACKGROUNDS.find((item) => item.id === raw?.presetId);
  if (!preset) {
    return { mode: "none", presetId: null };
  }
  if (!allowMemePack && preset.pack === "meme") {
    return { mode: "none", presetId: null };
  }
  return { mode: "image", presetId: preset.id };
}

export function resolveMobileVirtualBackgroundUrl(serverUrl: string, path: string): string {
  const base = serverUrl.replace(/\/+$/, "");
  return `${base}${path}`;
}

export async function loadMobileVirtualBackground(
  allowMemePack: boolean,
): Promise<MobileVirtualBackgroundSelection> {
  try {
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    if (!raw) return DEFAULT_MOBILE_VIRTUAL_BACKGROUND;
    return sanitizeMobileVirtualBackground(
      JSON.parse(raw) as Partial<MobileVirtualBackgroundSelection>,
      allowMemePack,
    );
  } catch {
    return DEFAULT_MOBILE_VIRTUAL_BACKGROUND;
  }
}

export async function saveMobileVirtualBackground(
  selection: MobileVirtualBackgroundSelection,
): Promise<void> {
  try {
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // Ignore secure store persistence errors
  }
}
