import { shouldInterceptQuickAcceptWhileBusy } from "@lsm/shared/client";

export type PendingCallNotificationDecision = "decline" | "accept_now" | "prompt_waiting" | "open";

export function resolvePendingCallNotificationAction(opts: {
  action?: "accept" | "decline" | null;
  callId: string;
  activeCallId?: string | null;
}): PendingCallNotificationDecision {
  if (opts.action === "decline") return "decline";
  if (opts.action === "accept") {
    return shouldInterceptQuickAcceptWhileBusy({
      hasActiveCall: Boolean(opts.activeCallId),
      activeCallId: opts.activeCallId,
      incomingCallId: opts.callId,
    })
      ? "prompt_waiting"
      : "accept_now";
  }
  return "open";
}

export interface CallUpdateModalState {
  modalOpen: boolean;
  deferredMandatory: boolean;
}

export type CallUpdateModalAction =
  | { type: "mandatory_detected"; isCallBusy: boolean }
  | { type: "call_busy_changed"; isCallBusy: boolean }
  | { type: "set_modal_open"; open: boolean };

/**
 * Pure state machine that defers mandatory update modal prompts while a call or
 * incoming ring is active, automatically opening the modal once the call ends.
 */
export function reduceCallUpdateModalState(
  prev: CallUpdateModalState,
  action: CallUpdateModalAction,
): CallUpdateModalState {
  switch (action.type) {
    case "mandatory_detected":
      if (action.isCallBusy) {
        return { modalOpen: prev.modalOpen, deferredMandatory: true };
      }
      return { modalOpen: true, deferredMandatory: false };
    case "call_busy_changed":
      if (!action.isCallBusy && prev.deferredMandatory) {
        return { modalOpen: true, deferredMandatory: false };
      }
      return prev;
    case "set_modal_open":
      return {
        modalOpen: action.open,
        deferredMandatory: action.open ? false : prev.deferredMandatory,
      };
  }
}
