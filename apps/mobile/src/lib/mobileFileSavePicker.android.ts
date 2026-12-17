import { Directory, File } from "expo-file-system";
import { NativeModules } from "react-native";
import { isPickerCancelledError } from "./mobileFileSaveHelpers";

export type SaveDestinationResult =
  | { status: "selected"; file: File }
  | { status: "cancelled" }
  | { status: "unsupported" };

interface LsmUpdaterSavePickerNative {
  pickSaveFileUri?: (fileName: string, mimeType: string) => Promise<string | null>;
}

const nativeUpdater = NativeModules.LsmUpdater as LsmUpdaterSavePickerNative | undefined;

/**
 * Opens Android's native "Save as" dialog (`ACTION_CREATE_DOCUMENT`) immediately before download
 * so the user can choose Downloads or any folder and edit the filename. Falls back to SAF
 * directory picker (`Directory.pickDirectoryAsync`) if running on an older native build without
 * `pickSaveFileUri`.
 */
export async function pickSaveDestinationFile(
  fileName: string,
  mimeType: string,
): Promise<SaveDestinationResult> {
  if (typeof nativeUpdater?.pickSaveFileUri === "function") {
    const uri = await nativeUpdater.pickSaveFileUri(fileName, mimeType);
    if (!uri) {
      return { status: "cancelled" };
    }
    return { status: "selected", file: new File(uri) };
  }

  try {
    const directory = await Directory.pickDirectoryAsync();
    const destFile = directory.createFile(fileName, mimeType);
    return { status: "selected", file: destFile };
  } catch (err) {
    if (isPickerCancelledError(err)) {
      return { status: "cancelled" };
    }
    throw err;
  }
}
