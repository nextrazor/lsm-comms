import * as Clipboard from "expo-clipboard";
import { File, Paths } from "expo-file-system";
import { hapticLight } from "./haptics";

export async function copyText(text: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(text);
    hapticLight();
    return true;
  } catch {
    return false;
  }
}

export async function hasClipboardImage(): Promise<boolean> {
  try {
    return await Clipboard.hasImageAsync();
  } catch {
    return false;
  }
}

export async function readClipboardImageToCache(): Promise<{
  uri: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
} | null> {
  try {
    let ext: "png" | "jpeg" = "png";
    let img = await Clipboard.getImageAsync({ format: "png" });
    if (!img?.data) {
      ext = "jpeg";
      img = await Clipboard.getImageAsync({ format: "jpeg", jpegQuality: 0.92 });
    }
    if (!img?.data) return null;
    const base64 = img.data.replace(/^data:image\/[^;]+;base64,/i, "");
    if (!base64) return null;
    const name = `clipboard-${Date.now()}.${ext === "png" ? "png" : "jpg"}`;
    const file = new File(Paths.cache, name);
    file.write(base64, { encoding: "base64" });
    hapticLight();
    return {
      uri: file.uri,
      name,
      mimeType: ext === "png" ? "image/png" : "image/jpeg",
      sizeBytes: file.size > 0 ? file.size : undefined,
    };
  } catch {
    return null;
  }
}

export function subscribeClipboardChanges(onChange: () => void): () => void {
  try {
    const sub = Clipboard.addClipboardListener(onChange);
    return () => {
      try {
        sub.remove();
      } catch {
        /* ignore */
      }
    };
  } catch {
    return () => {};
  }
}
