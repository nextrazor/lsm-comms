import type { ExternalCallHoldReason } from "@lsm/shared/client";

export interface NativeCallInterruptionEvent {
  state: "interrupted" | "resumed";
  reason: ExternalCallHoldReason;
}

export async function startNativeTelecomCall(_callId: string, _title: string): Promise<boolean> {
  return false;
}

export async function stopNativeTelecomCall(): Promise<void> {}

export async function setNativeTelecomHold(_held: boolean): Promise<boolean> {
  return false;
}

export function subscribeNativeCallInterruptions(
  _listener: (event: NativeCallInterruptionEvent) => void,
): () => void {
  return () => {};
}
