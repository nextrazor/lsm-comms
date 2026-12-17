import type { JoinMeetingResponse } from "./types.js";

export type CallKindValue = "meeting" | "direct_call";

export interface CallMergedEventPayload {
  sourceCallId: string;
  targetCallId: string;
  targetCallKind: CallKindValue;
  targetTitle: string;
  mergedByUserId: string;
  mergedByName: string;
}

export interface MergeCallsResponse {
  ok: true;
  sourceCallId: string;
  targetCallId: string;
  targetCallKind: CallKindValue;
  targetTitle: string;
  movedUserIds: string[];
  targetSession: JoinMeetingResponse;
}

export type ExternalCallHoldReason =
  | "telecom_hold"
  | "phone_call"
  | "audio_focus_loss"
  | "track_interrupted"
  | "audio_playback_blocked";

export interface ExternalCallHoldState {
  active: boolean;
  reason: ExternalCallHoldReason | null;
}

export interface DualCallSlotIdentity {
  meetingId: string;
  directCallId?: string | null;
  title?: string | null;
}

export interface DualCallSlots<T extends DualCallSlotIdentity> {
  /** Primary (first) call that owns the meeting slot when merging. */
  primaryCallId: string | null;
  activeCall: T | null;
  heldCall: T | null;
}

export function getCanonicalCallId(slot: DualCallSlotIdentity | null | undefined): string | null {
  if (!slot) return null;
  return slot.directCallId || slot.meetingId || null;
}

export function isSameCallSlot(
  slot: DualCallSlotIdentity | null | undefined,
  callId: string | null | undefined,
): boolean {
  if (!slot || !callId) return false;
  return slot.meetingId === callId || slot.directCallId === callId;
}

export function hasDualCalls<T extends DualCallSlotIdentity>(slots: DualCallSlots<T>): boolean {
  return Boolean(slots.activeCall && slots.heldCall);
}

/**
 * Resolves which call is the first (target) and which is the second (source)
 * when merging two simultaneous calls so all participants of the second call
 * are moved into the first call.
 */
export function resolveMergeCallsOrder<T extends DualCallSlotIdentity>(
  slots: DualCallSlots<T>,
): { target: T; source: T } | null {
  if (!slots.activeCall || !slots.heldCall) return null;
  if (slots.primaryCallId && isSameCallSlot(slots.heldCall, slots.primaryCallId)) {
    return { target: slots.heldCall, source: slots.activeCall };
  }
  return { target: slots.activeCall, source: slots.heldCall };
}

/**
 * Opens a second call simultaneously while placing the current active call on hold.
 * Keeps `primaryCallId` anchored to the first call so "Merge into first" always
 * transfers participants from the second call into the first one.
 */
export function openSecondCallSlot<T extends DualCallSlotIdentity>(
  slots: DualCallSlots<T>,
  nextCall: T,
): DualCallSlots<T> {
  if (!slots.activeCall) {
    return {
      primaryCallId: getCanonicalCallId(nextCall),
      activeCall: nextCall,
      heldCall: null,
    };
  }
  const primaryId = slots.primaryCallId ?? getCanonicalCallId(slots.activeCall);
  return {
    primaryCallId: primaryId,
    activeCall: nextCall,
    heldCall: slots.activeCall,
  };
}

export function swapDualCallSlots<T extends DualCallSlotIdentity>(
  slots: DualCallSlots<T>,
): DualCallSlots<T> {
  if (!slots.activeCall || !slots.heldCall) return slots;
  return {
    primaryCallId: slots.primaryCallId ?? getCanonicalCallId(slots.heldCall),
    activeCall: slots.heldCall,
    heldCall: slots.activeCall,
  };
}

/**
 * Closes one of the call slots and promotes the remaining call (if any) to active.
 */
export function closeCallSlot<T extends DualCallSlotIdentity>(
  slots: DualCallSlots<T>,
  which: "active" | "held",
): DualCallSlots<T> {
  if (which === "held") {
    return {
      primaryCallId: getCanonicalCallId(slots.activeCall),
      activeCall: slots.activeCall,
      heldCall: null,
    };
  }
  if (slots.heldCall) {
    return {
      primaryCallId: getCanonicalCallId(slots.heldCall),
      activeCall: slots.heldCall,
      heldCall: null,
    };
  }
  return { primaryCallId: null, activeCall: null, heldCall: null };
}

/**
 * Prevents silent call switching when a notification quick action ("accept") arrives
 * while the user is already in another call.
 */
export function shouldInterceptQuickAcceptWhileBusy(opts: {
  hasActiveCall: boolean;
  activeCallId?: string | null;
  heldCallId?: string | null;
  incomingCallId: string;
}): boolean {
  if (!opts.hasActiveCall) return false;
  if (opts.activeCallId === opts.incomingCallId || opts.heldCallId === opts.incomingCallId) {
    return false;
  }
  return true;
}

export function describeExternalCallHoldReason(reason: ExternalCallHoldReason | null): string {
  switch (reason) {
    case "telecom_hold":
    case "phone_call":
      return "Идёт внешний телефонный или мессенджер-звонок";
    case "audio_focus_loss":
      return "Звук временно перехвачен другим приложением";
    case "audio_playback_blocked":
      return "Браузер приостановил воспроизведение звука после прерывания";
    case "track_interrupted":
      return "Микрофон был временно отключён системой или другим звонком";
    default:
      return "Конференция на удержании";
  }
}
