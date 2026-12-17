import {
  type CallMergedEventPayload,
  closeCallSlot,
  type DualCallSlotIdentity,
  getCanonicalCallId,
  isSameCallSlot,
  openSecondCallSlot,
  resolveMergeCallsOrder,
  swapDualCallSlots,
} from "@lsm/shared/client";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useRef, useState } from "react";
import { mobileApi } from "../api";
import { cancelNativeCallNotification } from "../nativeNotifications";
import { clearActiveCallRecovery } from "../storage";
import type { ActiveCallState, IncomingCallPayload } from "../types";
import type { ShowToastFn } from "./appSocketHandlers";

interface MobileCallSlotItem extends DualCallSlotIdentity {
  call: ActiveCallState;
}

function toSlotItem(call: ActiveCallState | null): MobileCallSlotItem | null {
  if (!call) return null;
  return {
    meetingId: call.session.meeting.id,
    directCallId: call.directCallId ?? null,
    title: call.session.meeting.title,
    call,
  };
}

export function useMobileDualCalls(p: {
  serverUrl: string;
  token: string | null;
  activeCall: ActiveCallState | null;
  activeCallRef: { current: ActiveCallState | null };
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallState | null>>;
  setIsCallMinimized: (v: boolean) => void;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallPayload | null>>;
  setGlobalError: (msg: string | null) => void;
  showToast: ShowToastFn;
}) {
  const [heldCall, setHeldCall] = useState<ActiveCallState | null>(null);
  const [primaryCallId, setPrimaryCallId] = useState<string | null>(null);
  const [mergeBusy, setMergeBusy] = useState(false);

  const heldCallRef = useRef(heldCall);
  heldCallRef.current = heldCall;
  const primaryCallIdRef = useRef(primaryCallId);
  primaryCallIdRef.current = primaryCallId;
  const pRef = useRef(p);
  pRef.current = p;

  useEffect(() => {
    if (!p.activeCall && !heldCall) {
      if (primaryCallIdRef.current !== null) setPrimaryCallId(null);
      return;
    }
    if (!primaryCallIdRef.current && p.activeCall) {
      setPrimaryCallId(getCanonicalCallId(toSlotItem(p.activeCall)));
    }
  }, [heldCall, p.activeCall]);

  const openAsSecondCall = useCallback((nextCall: ActiveCallState) => {
    const cur = pRef.current;
    const nextSlots = openSecondCallSlot(
      {
        primaryCallId: primaryCallIdRef.current,
        activeCall: toSlotItem(cur.activeCallRef.current),
        heldCall: toSlotItem(heldCallRef.current),
      },
      toSlotItem(nextCall)!,
    );
    setPrimaryCallId(nextSlots.primaryCallId);
    setHeldCall(nextSlots.heldCall?.call ?? null);
    cur.setActiveCall(nextSlots.activeCall?.call ?? null);
    cur.setIsCallMinimized(false);
  }, []);

  const handleAcceptAsSecondCallById = useCallback(
    async (callId: string, withVideoHint = true, callKindHint?: "direct_call" | "meeting") => {
      const cur = pRef.current;
      cancelNativeCallNotification(callId);
      void Notifications.dismissAllNotificationsAsync().catch(() => {});
      cur.setIncomingCall((prev) => (prev?.callId === callId ? null : prev));
      if (!cur.token) return;
      if (heldCallRef.current) {
        cur.showToast({
          title: "Уже открыты 2 звонка",
          body: "Завершите или объедините один из них",
          kind: "warning",
        });
        return;
      }
      try {
        const res = await mobileApi.acceptDirectCall(cur.serverUrl, cur.token, callId);
        openAsSecondCall({
          session: res.session,
          directCallId: res.callKind !== "meeting" && callKindHint !== "meeting" ? callId : null,
          directCallRinging: false,
          initialAudio: true,
          initialVideo: withVideoHint,
        });
      } catch (err) {
        cur.setGlobalError(err instanceof Error ? err.message : "Не удалось открыть второй звонок");
      }
    },
    [openAsSecondCall],
  );

  const handleSwapCalls = useCallback(() => {
    const cur = pRef.current;
    if (!cur.activeCallRef.current || !heldCallRef.current) return;
    const swapped = swapDualCallSlots({
      primaryCallId: primaryCallIdRef.current,
      activeCall: toSlotItem(cur.activeCallRef.current),
      heldCall: toSlotItem(heldCallRef.current),
    });
    setPrimaryCallId(swapped.primaryCallId);
    setHeldCall(swapped.heldCall?.call ?? null);
    cur.setActiveCall(swapped.activeCall?.call ?? null);
    cur.setIsCallMinimized(false);
  }, []);

  const handleEndHeldCall = useCallback(async () => {
    const cur = pRef.current;
    const held = heldCallRef.current;
    if (!held) return;
    const nextSlots = closeCallSlot(
      {
        primaryCallId: primaryCallIdRef.current,
        activeCall: toSlotItem(cur.activeCallRef.current),
        heldCall: toSlotItem(held),
      },
      "held",
    );
    setPrimaryCallId(nextSlots.primaryCallId);
    setHeldCall(null);
    if (held.directCallId && cur.token) {
      await mobileApi.endDirectCall(cur.serverUrl, cur.token, held.directCallId).catch(() => {});
    }
  }, []);

  const handleLeaveCurrentCall = useCallback(async () => {
    const cur = pRef.current;
    const leaving = cur.activeCallRef.current;
    const nextSlots = closeCallSlot(
      {
        primaryCallId: primaryCallIdRef.current,
        activeCall: toSlotItem(leaving),
        heldCall: toSlotItem(heldCallRef.current),
      },
      "active",
    );
    setPrimaryCallId(nextSlots.primaryCallId);
    setHeldCall(nextSlots.heldCall?.call ?? null);
    cur.setActiveCall(nextSlots.activeCall?.call ?? null);
    cur.setIsCallMinimized(false);
    if (!nextSlots.activeCall) await clearActiveCallRecovery();
    if (leaving?.directCallId && cur.token) {
      await mobileApi.endDirectCall(cur.serverUrl, cur.token, leaving.directCallId).catch(() => {});
    }
  }, []);

  const handleMergeCalls = useCallback(async () => {
    const cur = pRef.current;
    if (!cur.token || mergeBusy) return;
    const order = resolveMergeCallsOrder({
      primaryCallId: primaryCallIdRef.current,
      activeCall: toSlotItem(cur.activeCallRef.current),
      heldCall: toSlotItem(heldCallRef.current),
    });
    if (!order) return;
    const sourceId = getCanonicalCallId(order.source);
    const targetId = getCanonicalCallId(order.target);
    if (!sourceId || !targetId) return;
    setMergeBusy(true);
    try {
      const res = await mobileApi.mergeCalls(cur.serverUrl, cur.token, sourceId, targetId);
      const mergedActive: ActiveCallState = {
        ...order.target.call,
        session: res.targetSession,
        directCallRinging: false,
      };
      setHeldCall(null);
      setPrimaryCallId(getCanonicalCallId(toSlotItem(mergedActive)));
      cur.setActiveCall(mergedActive);
      cur.setIsCallMinimized(false);
      cur.showToast({
        title: "Звонки объединены",
        body:
          res.movedUserIds.length > 0
            ? `Участники (${res.movedUserIds.length}) перенесены в «${res.targetTitle}»`
            : `Вы вернулись в «${res.targetTitle}»`,
        kind: "success",
      });
    } catch (err) {
      cur.setGlobalError(err instanceof Error ? err.message : "Не удалось объединить звонки");
    } finally {
      setMergeBusy(false);
    }
  }, [mergeBusy]);

  const handleCallMergedEvent = useCallback(async (payload: CallMergedEventPayload) => {
    const cur = pRef.current;
    if (!cur.token) return;
    const inActive = isSameCallSlot(toSlotItem(cur.activeCallRef.current), payload.sourceCallId);
    const inHeld = isSameCallSlot(toSlotItem(heldCallRef.current), payload.sourceCallId);
    if (!inActive && !inHeld) return;
    try {
      const res = await mobileApi.acceptDirectCall(cur.serverUrl, cur.token, payload.targetCallId);
      const isDirect = res.callKind !== "meeting" && payload.targetCallKind !== "meeting";
      const prevCall = inActive ? cur.activeCallRef.current : heldCallRef.current;
      const nextCall: ActiveCallState = {
        session: res.session,
        directCallId: isDirect ? payload.targetCallId : null,
        directCallRinging: false,
        initialAudio: prevCall?.initialAudio ?? true,
        initialVideo: prevCall?.initialVideo ?? false,
      };
      if (inActive) cur.setActiveCall(nextCall);
      else setHeldCall(nextCall);
      cur.showToast({
        title: "Звонки объединены",
        body: `${payload.mergedByName} перенёс(ла) вас в «${payload.targetTitle}»`,
        kind: "info",
      });
    } catch (err) {
      cur.setGlobalError(
        err instanceof Error ? err.message : "Не удалось перейти в объединённый звонок",
      );
    }
  }, []);

  const handleHeldCallEndedRemotely = useCallback((callId: string) => {
    setHeldCall((prev) => (isSameCallSlot(toSlotItem(prev), callId) ? null : prev));
  }, []);

  const resetDualCallsState = useCallback(() => {
    setHeldCall(null);
    setPrimaryCallId(null);
  }, []);

  const mergeOrder = resolveMergeCallsOrder({
    primaryCallId,
    activeCall: toSlotItem(p.activeCall),
    heldCall: toSlotItem(heldCall),
  });

  return {
    heldCall,
    heldCallRef,
    setHeldCall,
    mergeBusy,
    targetMergeTitle: mergeOrder?.target.title?.trim() || "Первый звонок",
    openAsSecondCall,
    handleAcceptAsSecondCallById,
    handleSwapCalls,
    handleEndHeldCall,
    handleLeaveCurrentCall,
    handleMergeCalls,
    handleCallMergedEvent,
    handleHeldCallEndedRemotely,
    resetDualCallsState,
  };
}
