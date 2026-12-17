import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform, Share } from "react-native";
import {
  computeDownloadPercent,
  resolveSaveMimeType,
  sanitizeCacheFileName,
  sanitizeDownloadError,
  sanitizeSaveFileName,
} from "./mobileFileSaveHelpers";
import { pickSaveDestinationFile } from "./mobileFileSavePicker";

interface DownloadFileProgress {
  bytesWritten: number;
  totalBytes: number;
  percent: number | null;
}

export interface SaveRemoteFileOptions {
  mimeType?: string | null;
  headers?: Record<string, string>;
  cachePrefix?: string;
  onProgress?: (progress: DownloadFileProgress) => void;
}

export type SaveRemoteFileResult =
  | { status: "saved"; uri: string; fileName: string }
  | { status: "shared"; uri: string; fileName: string }
  | { status: "cancelled" };

async function downloadRemoteToDestination(
  url: string,
  destination: File,
  opts?: Pick<SaveRemoteFileOptions, "headers" | "onProgress">,
): Promise<File> {
  const task = File.createDownloadTask(url, destination, {
    headers: opts?.headers,
    onProgress: opts?.onProgress
      ? ({ bytesWritten, totalBytes }) => {
          opts.onProgress?.({
            bytesWritten,
            totalBytes,
            percent: computeDownloadPercent(bytesWritten, totalBytes),
          });
        }
      : undefined,
  });
  try {
    const result = await task.downloadAsync();
    if (!result) {
      throw new Error("Загрузка файла была прервана");
    }
    return result;
  } catch (err) {
    throw sanitizeDownloadError(err);
  } finally {
    task.release();
  }
}

/**
 * Saves an authenticated remote file to the device filesystem.
 *
 * - Android: opens the system "Save" picker immediately (zero network delay), then streams the
 *   download directly into the chosen SAF file with progress reporting.
 * - iOS: downloads to app cache with progress reporting and opens the OS Share Sheet ("Save to
 *   Files").
 *
 * Never passes remote URLs or `?token=` query params into Share/Linking.
 */
export async function saveRemoteFileToDevice(
  url: string,
  fileName: string,
  opts?: SaveRemoteFileOptions,
): Promise<SaveRemoteFileResult> {
  const displayName = sanitizeSaveFileName(fileName);
  const resolvedMime = resolveSaveMimeType(displayName, opts?.mimeType);
  const picked = await pickSaveDestinationFile(displayName, resolvedMime);

  if (picked.status === "cancelled") {
    return { status: "cancelled" };
  }

  if (picked.status === "selected") {
    try {
      const saved = await downloadRemoteToDestination(url, picked.file, opts);
      return { status: "saved", uri: saved.uri, fileName: displayName };
    } catch (err) {
      try {
        picked.file.delete();
      } catch {
        // Best-effort cleanup of empty/partial SAF file on failed download.
      }
      throw err;
    }
  }

  const safeCacheName = sanitizeCacheFileName(displayName, `file-${Date.now()}`);
  const prefix = opts?.cachePrefix ?? "";
  const target = new File(Paths.cache, `${prefix}${Date.now()}-${safeCacheName}`);
  const downloaded = await downloadRemoteToDestination(url, target, opts);

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(downloaded.uri, {
      mimeType: resolvedMime,
      dialogTitle: displayName,
    });
    return { status: "shared", uri: downloaded.uri, fileName: displayName };
  }
  if (Platform.OS === "ios") {
    await Share.share({ url: downloaded.uri, message: displayName });
    return { status: "shared", uri: downloaded.uri, fileName: displayName };
  }
  throw new Error("Не удалось сохранить или поделиться файлом");
}

/**
 * Downloads an authenticated media file into app cache and opens the OS share sheet for the local
 * file URI only. Never passes remote URLs or `?token=` query params into Share/Linking.
 */
export async function downloadAndShareRemoteFile(
  url: string,
  fileName: string,
  opts?: { cachePrefix?: string; mimeType?: string | null; headers?: Record<string, string> },
): Promise<void> {
  const displayName = sanitizeSaveFileName(fileName);
  const resolvedMime = resolveSaveMimeType(displayName, opts?.mimeType);
  const safeName = sanitizeCacheFileName(displayName, `file-${Date.now()}`);
  const prefix = opts?.cachePrefix ?? "";
  const target = new File(Paths.cache, `${prefix}${Date.now()}-${safeName}`);
  const downloaded = await downloadRemoteToDestination(url, target, { headers: opts?.headers });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(downloaded.uri, {
      mimeType: resolvedMime,
      dialogTitle: displayName,
    });
    return;
  }
  if (Platform.OS === "ios") {
    await Share.share({ url: downloaded.uri, message: displayName });
    return;
  }
  throw new Error("Не удалось сохранить или поделиться файлом");
}
