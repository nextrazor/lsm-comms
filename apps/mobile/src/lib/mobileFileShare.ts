import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform, Share } from "react-native";
import { stripSensitiveUrlParams } from "./mobileChatTelegramHelpers";

/**
 * Downloads an authenticated media file into app cache and opens the OS share sheet for the local
 * file URI only. Never passes remote URLs or `?token=` query params into Share/Linking.
 */
export async function downloadAndShareRemoteFile(
  url: string,
  fileName: string,
  opts?: { cachePrefix?: string },
): Promise<void> {
  const safeName = (fileName || "file").replace(/[^a-zA-Z0-9._-]+/g, "_") || `file-${Date.now()}`;
  const prefix = opts?.cachePrefix ?? "";
  const target = new File(Paths.cache, `${prefix}${Date.now()}-${safeName}`);
  let downloaded: File;
  try {
    downloaded = await File.downloadFileAsync(url, target, { idempotent: true });
  } catch (err) {
    const raw = err instanceof Error ? err.message : "Не удалось загрузить файл";
    throw new Error(raw.replace(/https?:\/\/\S+/g, (m) => stripSensitiveUrlParams(m)));
  }
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(downloaded.uri, { dialogTitle: fileName || "Файл" });
    return;
  }
  if (Platform.OS === "ios") {
    await Share.share({ url: downloaded.uri, message: fileName || undefined });
    return;
  }
  throw new Error("Не удалось сохранить или поделиться файлом");
}
