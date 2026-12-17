import type { ExternalCallHoldReason } from "@lsm/shared/client";
import { NativeEventEmitter, NativeModules } from "react-native";

export interface NativeCallInterruptionEvent {
  state: "interrupted" | "resumed";
  reason: ExternalCallHoldReason;
}

interface LsmTelecomNative {
  startTelecomCall: (callId: string, title: string) => Promise<boolean>;
  setTelecomHold: (held: boolean) => Promise<boolean>;
  stopTelecomCall: () => Promise<boolean>;
  addListener?: (eventName: string) => void;
  removeListeners?: (count: number) => void;
}

interface LsmAudioRouteEmitterModule {
  addListener?: (eventName: string) => void;
  removeListeners?: (count: number) => void;
}

const nativeTelecom = NativeModules.LsmTelecom as LsmTelecomNative | undefined;
const nativeAudioRoute = NativeModules.LsmAudioRoute as LsmAudioRouteEmitterModule | undefined;

const AUDIO_INTERRUPTION_EVENT = "lsmAudioInterruption";
const TELECOM_EVENT = "lsmTelecomEvent";

function normalizeReason(raw: unknown): ExternalCallHoldReason {
  if (raw === "telecom_hold" || raw === "telecom_unhold" || raw === "telecom_answer") {
    return "telecom_hold";
  }
  if (raw === "phone_call" || raw === "phone_call_ended") {
    return "phone_call";
  }
  return "audio_focus_loss";
}

function parseInterruptionPayload(raw: unknown): NativeCallInterruptionEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (obj.state !== "interrupted" && obj.state !== "resumed") return null;
  return {
    state: obj.state,
    reason: normalizeReason(obj.reason),
  };
}

export async function startNativeTelecomCall(callId: string, title: string): Promise<boolean> {
  if (!nativeTelecom?.startTelecomCall) return false;
  try {
    return Boolean(await nativeTelecom.startTelecomCall(callId, title));
  } catch {
    return false;
  }
}

export async function stopNativeTelecomCall(): Promise<void> {
  if (!nativeTelecom?.stopTelecomCall) return;
  try {
    await nativeTelecom.stopTelecomCall();
  } catch {
    /* ignore teardown errors */
  }
}

export async function setNativeTelecomHold(held: boolean): Promise<boolean> {
  if (!nativeTelecom?.setTelecomHold) return false;
  try {
    return Boolean(await nativeTelecom.setTelecomHold(held));
  } catch {
    return false;
  }
}

export function subscribeNativeCallInterruptions(
  listener: (event: NativeCallInterruptionEvent) => void,
): () => void {
  const subs: Array<{ remove: () => void }> = [];
  if (nativeAudioRoute) {
    try {
      const emitter = new NativeEventEmitter(
        nativeAudioRoute as unknown as ConstructorParameters<typeof NativeEventEmitter>[0],
      );
      subs.push(
        emitter.addListener(AUDIO_INTERRUPTION_EVENT, (raw: unknown) => {
          const parsed = parseInterruptionPayload(raw);
          if (parsed) listener(parsed);
        }),
      );
    } catch {
      /* ignore unavailable emitter */
    }
  }
  if (nativeTelecom) {
    try {
      const emitter = new NativeEventEmitter(
        nativeTelecom as unknown as ConstructorParameters<typeof NativeEventEmitter>[0],
      );
      subs.push(
        emitter.addListener(TELECOM_EVENT, (raw: unknown) => {
          const parsed = parseInterruptionPayload(raw);
          if (parsed) listener(parsed);
        }),
      );
    } catch {
      /* ignore unavailable emitter */
    }
  }
  return () => {
    for (const s of subs) {
      try {
        s.remove();
      } catch {
        /* ignore */
      }
    }
  };
}
