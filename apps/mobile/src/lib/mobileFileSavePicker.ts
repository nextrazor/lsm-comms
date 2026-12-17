import type { File } from "expo-file-system";

export type SaveDestinationResult =
  | { status: "selected"; file: File }
  | { status: "cancelled" }
  | { status: "unsupported" };

/**
 * Non-Android platforms (iOS) use the native Share Sheet ("Save to Files") after download.
 */
export async function pickSaveDestinationFile(
  _fileName: string,
  _mimeType: string,
): Promise<SaveDestinationResult> {
  return { status: "unsupported" };
}
