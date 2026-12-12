import { requireOptionalNativeModule } from "expo";
import { classifyDisconnectReason, type DisconnectClassification } from "@lsm/shared/client";
import type { DisconnectReason } from "livekit-client";
import { AppState, NativeModules, type AppStateStatus } from "react-native";
import type { Socket } from "socket.io-client";

const KEEP_AWAKE_TAG = "lsm-comms-active-call";
const nativeUpdater = NativeModules.LsmUpdater as { setKeepScreenOn?: (enabled: boolean) => void } | undefined;

export function setMobileKeepScreenOn(enabled: boolean): void {
  try { nativeUpdater?.setKeepScreenOn?.(enabled); } catch { /* ignore without LsmUpdater */ }
  try {
    const ka = requireOptionalNativeModule<{ activate?: (t: string) => unknown; deactivate?: (t: string) => unknown }>("ExpoKeepAwake");
    if (ka) void Promise.resolve(enabled ? ka.activate?.(KEEP_AWAKE_TAG) : ka.deactivate?.(KEEP_AWAKE_TAG)).catch(() => {});
  } catch { /* ignore */ }
}

export type MobileDisconnectClassification = DisconnectClassification;
export const classifyMobileDisconnectReason = (reason: DisconnectReason | undefined, wasIntentionalLeave: boolean): MobileDisconnectClassification =>
  classifyDisconnectReason(reason as number | undefined, wasIntentionalLeave, {
    clientInitiatedIsFatal: true,
    duplicateMessage: "Вы подключились к этому звонку с другого устройства.",
  });

export function attachMobileAppStateRecovery(socket: Socket | null, onForeground?: () => void): () => void {
  let prevState: AppStateStatus = AppState.currentState;
  const sub = AppState.addEventListener("change", (nextState: AppStateStatus) => {
    const wasBg = prevState === "background" || prevState === "inactive";
    prevState = nextState;
    if (wasBg && nextState === "active") {
      if (socket && !socket.connected && socket.io.opts.reconnection !== false) {
        try { socket.connect(); } catch { /* ignore */ }
      }
      onForeground?.();
    }
  });
  return () => sub.remove();
}
