import * as Clipboard from "expo-clipboard";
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
