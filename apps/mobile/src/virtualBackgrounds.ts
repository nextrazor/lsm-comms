import * as SecureStore from "expo-secure-store";
import {
  VIRTUAL_BACKGROUNDS, VIRTUAL_BACKGROUND_PACK_META,
  findVirtualBackgroundPreset, getVirtualBackgroundsByPack, isMemeVirtualBackground,
  type VirtualBackgroundPack, type VirtualBackgroundPreset,
} from "@lsm/shared/client";

export type { VirtualBackgroundPack as MobileVirtualBackgroundPack, VirtualBackgroundPreset as MobileVirtualBackgroundPreset };
export interface MobileVirtualBackgroundSelection { mode: "none" | "blur" | "image"; presetId: string | null }
export const DEFAULT_MOBILE_VIRTUAL_BACKGROUND: MobileVirtualBackgroundSelection = { mode: "none", presetId: null };
export {
  VIRTUAL_BACKGROUND_PACK_META as MOBILE_VIRTUAL_BACKGROUND_PACK_META,
  VIRTUAL_BACKGROUNDS as MOBILE_VIRTUAL_BACKGROUNDS,
  getVirtualBackgroundsByPack as getMobileVirtualBackgroundsByPack,
  isMemeVirtualBackground as isMobileMemeBackground,
};
const KEY_BG = "lsm_mobile_virtual_background_v1";
export function sanitizeMobileVirtualBackground(raw: Partial<MobileVirtualBackgroundSelection> | null | undefined, allowMemePack: boolean): MobileVirtualBackgroundSelection {
  if (!raw || (raw.mode !== "none" && raw.mode !== "blur" && raw.mode !== "image")) return { ...DEFAULT_MOBILE_VIRTUAL_BACKGROUND };
  if (raw.mode !== "image") return { mode: raw.mode, presetId: null };
  const preset = findVirtualBackgroundPreset(raw.presetId);
  if (!preset || (!allowMemePack && preset.pack === "meme")) return { ...DEFAULT_MOBILE_VIRTUAL_BACKGROUND };
  return { mode: "image", presetId: preset.id };
}
export const resolveMobileVirtualBackgroundUrl = (serverUrl: string, path: string) =>
  !path ? "" : /^https?:\/\//i.test(path) ? path : `${serverUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
export async function loadMobileVirtualBackground(allowMemePack: boolean): Promise<MobileVirtualBackgroundSelection> {
  try {
    const raw = await SecureStore.getItemAsync(KEY_BG);
    return raw ? sanitizeMobileVirtualBackground(JSON.parse(raw) as Partial<MobileVirtualBackgroundSelection>, allowMemePack) : { ...DEFAULT_MOBILE_VIRTUAL_BACKGROUND };
  } catch { return { ...DEFAULT_MOBILE_VIRTUAL_BACKGROUND }; }
}
export async function saveMobileVirtualBackground(sel: MobileVirtualBackgroundSelection, allowMemePack: boolean): Promise<MobileVirtualBackgroundSelection> {
  const clean = sanitizeMobileVirtualBackground(sel, allowMemePack);
  try { await SecureStore.setItemAsync(KEY_BG, JSON.stringify(clean)); } catch { /* ignore */ }
  return clean;
}
