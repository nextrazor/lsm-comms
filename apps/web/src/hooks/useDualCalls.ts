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
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import type { IncomingCallPayload } from "../components/IncomingCallModal";
import { getDesktopBridge } from "../lib/desktopBridge";
import { clearActiveCallRecovery, loadSavedMediaConfig } from "../lib/mediaPrefs";
import type { ActiveCallState } from "./useMeetingsDomain";

interface CallSlotItem extends DualCallSlotIdentity {
  call: ActiveCallState;
}

function toSlotItem(call: ActiveCallState | null): CallSlotItem | null {
  if (!call) return null;
  return {
    meetingId: call.session.meeting.id,
    directCallId: call.directCallId ?? null,
    title: call.session.meeting.title,
    call,
  };
}

export function useDualCalls(opts: {
  token: string | null;
  activeCall: ActiveCallState | null;
  activeCallRef: MutableRefObject<ActiveCallState | null>;
  setActiveCall: Dispatch<SetStateAction<ActiveCallState | null>>;
  incomingCallRef: MutableRefObject<IncomingCallPayload | null>;
  setIncomingCall: Dispatch<SetStateAction<IncomingCallPayload | null>>;
  setIsCallMinimized: Dispatch<SetStateAction<boolean>>;
  setActiveBreakoutRoomName: Dispatch<SetStateAction<string | null>>;
  setPreJoinMeeting?: (v: null) => void;
  clearPreJoinRef?: MutableRefObject<(() => void) | null>;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
  onNotify?: (t: { tone: "info" | "success" | "warning"; title: string; message: string }) => void;
}) {
  const {
    token,
    activeCall,
    activeCallRef,
    setActiveCall,
    incomingCallRef,
    setIncomingCall,
    setIsCallMinimized,
    setActiveBreakoutRoomName,
    setPreJoinMeeting,
    clearPreJoinRef,
    setWorkspaceError,
    onNotify,
  } = opts;

  const [heldCall, setHeldCall] = useState<ActiveCallState | null>(null);
  const [primaryCallId, setPrimaryCallId] = useState<string | null>(null);
  const [mergeBusy, setMergeBusy] = useState(false);

  const heldCallRef = useRef(heldCall);
  heldCallRef.current = heldCall;
  const primaryCallIdRef = useRef(primaryCallId);
  primaryCallIdRef.current = primaryCallId;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  useEffect(() => {
    if (!activeCall && !heldCall) {
      if (primaryCallIdRef.current !== null) setPrimaryCallId(null);
      return;
    }
    if (!primaryCallIdRef.current && activeCall) {
      setPrimaryCallId(getCanonicalCallId(toSlotItem(activeCall)));
    }
  }, [activeCall, heldCall]);

  const openAsSecondCall = useCallback(
    (nextCall: ActiveCallState) => {
      const nextSlots = openSecondCallSlot(
        {
          primaryCallId: primaryCallIdRef.current,
          activeCall: toSlotItem(activeCallRef.current),
          heldCall: toSlotItem(heldCallRef.current),
        },
        toSlotItem(nextCall)!,
      );
      setPrimaryCallId(nextSlots.primaryCallId);
      setHeldCall(nextSlots.heldCall?.call ?? null);
      setActiveCall(nextSlots.activeCall?.call ?? null);
      setIsCallMinimized(false);
    },
    [activeCallRef, setActiveCall, setIsCallMinimized],
  );

  const handleAcceptAsSecondCallById = useCallback(
    async (callId: string, withVideoHint?: boolean, callKindHint?: "direct_call" | "meeting") => {
      if (!token) return;
      if (heldCallRef.current) {
        setWorkspaceError(
          "Уже открыты 2 одновременных звонка. Завершите или объедините один из них.",
        );
        return;
      }
      setWorkspaceError(null);
      try {
        const res = await api.acceptCall(token, callId);
        const savedMedia = loadSavedMediaConfig();
        const resolvedVideo =
          withVideoHint ??
          (incomingCallRef.current?.callId === callId
            ? incomingCallRef.current.withVideo
            : savedMedia.videoEnabled);
        const isDirectCall = res.callKind !== "meeting" && callKindHint !== "meeting";
        setPreJoinMeeting?.(null);
        clearPreJoinRef?.current?.();
        setIncomingCall((prev) => (prev?.callId === callId ? null : prev));
        getDesktopBridge()?.dismissIncomingCall?.();
        openAsSecondCall({
          session: res.session,
          mediaConfig: { ...savedMedia, videoEnabled: resolvedVideo },
          directCallId: isDirectCall ? callId : undefined,
          directCallRinging: false,
        });
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось открыть второй звонок");
        setIncomingCall((prev) => (prev?.callId === callId ? null : prev));
      }
    },
    [
      clearPreJoinRef,
      incomingCallRef,
      openAsSecondCall,
      setIncomingCall,
      setPreJoinMeeting,
      setWorkspaceError,
      token,
    ],
  );

  const handleSwapCalls = useCallback(() => {
    if (!activeCallRef.current || !heldCallRef.current) return;
    const swapped = swapDualCallSlots({
      primaryCallId: primaryCallIdRef.current,
      activeCall: toSlotItem(activeCallRef.current),
      heldCall: toSlotItem(heldCallRef.current),
    });
    setPrimaryCallId(swapped.primaryCallId);
    setHeldCall(swapped.heldCall?.call ?? null);
    setActiveCall(swapped.activeCall?.call ?? null);
    setIsCallMinimized(false);
  }, [activeCallRef, setActiveCall, setIsCallMinimized]);

  const handleEndHeldCall = useCallback(async () => {
    const held = heldCallRef.current;
    if (!held) return;
    const nextSlots = closeCallSlot(
      {
        primaryCallId: primaryCallIdRef.current,
        activeCall: toSlotItem(activeCallRef.current),
        heldCall: toSlotItem(held),
      },
      "held",
    );
    setPrimaryCallId(nextSlots.primaryCallId);
    setHeldCall(null);
    if (held.directCallId && token) {
      await api.endCall(token, held.directCallId).catch(() => {});
    }
  }, [activeCallRef, token]);

  const handleLeaveCurrentCall = useCallback(() => {
    clearActiveCallRecovery();
    setIsCallMinimized(false);
    setActiveBreakoutRoomName(null);
    const nextSlots = closeCallSlot(
      {
        primaryCallId: primaryCallIdRef.current,
        activeCall: toSlotItem(activeCallRef.current),
        heldCall: toSlotItem(heldCallRef.current),
      },
      "active",
    );
    setPrimaryCallId(nextSlots.primaryCallId);
    setHeldCall(nextSlots.heldCall?.call ?? null);
    setActiveCall(nextSlots.activeCall?.call ?? null);
  }, [activeCallRef, setActiveBreakoutRoomName, setActiveCall, setIsCallMinimized]);

  const handleMergeCalls = useCallback(async () => {
    if (!token || mergeBusy) return;
    const order = resolveMergeCallsOrder({
      primaryCallId: primaryCallIdRef.current,
      activeCall: toSlotItem(activeCallRef.current),
      heldCall: toSlotItem(heldCallRef.current),
    });
    if (!order) return;
    const sourceId = getCanonicalCallId(order.source);
    const targetId = getCanonicalCallId(order.target);
    if (!sourceId || !targetId) return;
    setMergeBusy(true);
    setWorkspaceError(null);
    try {
      const res = await api.mergeCalls(token, sourceId, targetId);
      const mergedActive: ActiveCallState = {
        ...order.target.call,
        session: res.targetSession,
        directCallRinging: false,
      };
      setHeldCall(null);
      setPrimaryCallId(getCanonicalCallId(toSlotItem(mergedActive)));
      setActiveCall(mergedActive);
      setIsCallMinimized(false);
      onNotifyRef.current?.({
        tone: "success",
        title: "Звонки объединены",
        message:
          res.movedUserIds.length > 0
            ? `Участники второго звонка (${res.movedUserIds.length}) перенесены в «${res.targetTitle}»`
            : `Вы вернулись в общий звонок «${res.targetTitle}»`,
      });
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось объединить звонки");
    } finally {
      setMergeBusy(false);
    }
  }, [activeCallRef, mergeBusy, setActiveCall, setIsCallMinimized, setWorkspaceError, token]);

  const handleCallMergedEvent = useCallback(
    async (payload: CallMergedEventPayload) => {
      if (!token) return;
      const inActive = isSameCallSlot(toSlotItem(activeCallRef.current), payload.sourceCallId);
      const inHeld = isSameCallSlot(toSlotItem(heldCallRef.current), payload.sourceCallId);
      if (!inActive && !inHeld) return;
      try {
        const res = await api.acceptCall(token, payload.targetCallId);
        const isDirect = res.callKind !== "meeting" && payload.targetCallKind !== "meeting";
        const mediaConfig =
          (inActive ? activeCallRef.current?.mediaConfig : heldCallRef.current?.mediaConfig) ??
          loadSavedMediaConfig();
        const nextCall: ActiveCallState = {
          session: res.session,
          mediaConfig,
          directCallId: isDirect ? payload.targetCallId : undefined,
          directCallRinging: false,
        };
        if (inActive) {
          setActiveCall(nextCall);
        } else {
          setHeldCall(nextCall);
        }
        onNotifyRef.current?.({
          tone: "info",
          title: "Звонки объединены",
          message: `${payload.mergedByName} перенёс(ла) вас в «${payload.targetTitle}»`,
        });
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось перейти в объединённый звонок",
        );
      }
    },
    [activeCallRef, setActiveCall, setWorkspaceError, token],
  );

  const handleHeldCallEndedRemotely = useCallback((callId: string) => {
    setHeldCall((prev) => (isSameCallSlot(toSlotItem(prev), callId) ? null : prev));
  }, []);

  const resetDualCallsState = useCallback(() => {
    setHeldCall(null);
    setPrimaryCallId(null);
  }, []);

  const mergeOrder = resolveMergeCallsOrder({
    primaryCallId,
    activeCall: toSlotItem(activeCall),
    heldCall: toSlotItem(heldCall),
  });

  return {
    heldCall,
    heldCallRef,
    setHeldCall,
    primaryCallId,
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
