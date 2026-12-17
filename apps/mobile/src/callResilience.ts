import { classifyDisconnectReason, type DisconnectClassification } from "@lsm/shared/client";
import { requireOptionalNativeModule } from "expo";
import * as Network from "expo-network";
import type { DisconnectReason } from "livekit-client";
import { AppState, type AppStateStatus, NativeModules } from "react-native";
import type { MobileSocket } from "./socket";

const KEEP_AWAKE_TAG = "lsm-comms-active-call";
const nativeUpdater = NativeModules.LsmUpdater as
  | { setKeepScreenOn?: (enabled: boolean) => void }
  | undefined;
const nativeCallService = NativeModules.LsmCallService as
  | {
      startCallService?: (title: string, body: string) => void;
      stopCallService?: () => void;
    }
  | undefined;

export function startMobileCallForegroundService(
  title = "LSM.Comms — Активный звонок",
  body = "Нажмите, чтобы вернуться во встречу",
): void {
  try {
    nativeCallService?.startCallService?.(title, body);
  } catch {
    /* ignore without LsmCallService (iOS or dev client without plugin) */
  }
}

export function stopMobileCallForegroundService(): void {
  try {
    nativeCallService?.stopCallService?.();
  } catch {
    /* ignore */
  }
}

export function setMobileKeepScreenOn(enabled: boolean): void {
  try {
    nativeUpdater?.setKeepScreenOn?.(enabled);
  } catch {
    /* ignore without LsmUpdater */
  }
  try {
    const ka = requireOptionalNativeModule<{
      activate?: (t: string) => unknown;
      deactivate?: (t: string) => unknown;
    }>("ExpoKeepAwake");
    if (ka) {
      void Promise.resolve(
        enabled ? ka.activate?.(KEEP_AWAKE_TAG) : ka.deactivate?.(KEEP_AWAKE_TAG),
      ).catch(() => {});
    }
  } catch {
    /* ignore */
  }
}

export type MobileDisconnectClassification = DisconnectClassification;
export const classifyMobileDisconnectReason = (
  reason: DisconnectReason | undefined,
  wasIntentionalLeave: boolean,
): MobileDisconnectClassification =>
  classifyDisconnectReason(reason as number | undefined, wasIntentionalLeave, {
    clientInitiatedIsFatal: false,
    duplicateMessage: "Вы подключились к этому звонку с другого устройства.",
  });

export function attachMobileAppStateRecovery(
  socket: MobileSocket | null,
  onForeground?: () => void,
): () => void {
  let prevState: AppStateStatus = AppState.currentState;
  let lastConnectedType: string | null = null;

  const triggerReconnect = () => {
    if (socket && !socket.connected && socket.io.opts.reconnection !== false) {
      try {
        socket.connect();
      } catch {
        /* ignore */
      }
    }
    onForeground?.();
  };

  const appSub = AppState.addEventListener("change", (nextState: AppStateStatus) => {
    const wasBg = prevState === "background" || prevState === "inactive";
    prevState = nextState;
    if (wasBg && nextState === "active") {
      triggerReconnect();
    }
  });

  let netSub: { remove(): void } | null = null;
  try {
    netSub = Network.addNetworkStateListener((state) => {
      if (!state.isConnected) {
        lastConnectedType = "none";
        return;
      }
      const nextType = String(state.type ?? "unknown");
      if (lastConnectedType !== null && lastConnectedType !== nextType) {
        triggerReconnect();
      }
      lastConnectedType = nextType;
    });
  } catch {
    /* non-native environment */
  }

  return () => {
    appSub.remove();
    netSub?.remove();
  };
}
