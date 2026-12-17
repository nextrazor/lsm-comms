import { MeetingRoomScreen } from "../screens/MeetingRoomScreen";
import type { MobileSocket } from "../socket";
import type { ActiveCallState, IncomingCallPayload, UserRole } from "../types";
import { IncomingCallOverlay } from "./IncomingCallOverlay";
import { MultiCallBar } from "./meeting/MultiCallBar";

export function MobileCallsHost(props: {
  serverUrl: string;
  token: string | null;
  currentUserId: string | null;
  currentUserRole?: UserRole;
  socket: MobileSocket | null;
  activeCall: ActiveCallState | null;
  heldCall: ActiveCallState | null;
  isCallMinimized: boolean;
  incomingCall: IncomingCallPayload | null;
  mergeBusy: boolean;
  targetMergeTitle: string;
  onMinimize: () => void;
  onExpand: () => void;
  onLeaveActive: () => void;
  onActiveEndedRemotely: (msg?: string) => void;
  onLeaveHeld: () => void;
  onHeldEndedRemotely: (callId: string) => void;
  onSwapCalls: () => void;
  onMergeCalls: () => void;
  onAcceptIncoming: (c: IncomingCallPayload) => void;
  onAcceptIncomingAsSecond: (c: IncomingCallPayload) => void;
  onDeclineIncoming: (c: IncomingCallPayload) => void;
  onShowToast: (t: {
    title: string;
    body?: string;
    kind?: "info" | "success" | "warning" | "error";
    actionLabel?: string;
    onAction?: () => void;
  }) => void;
}) {
  const {
    serverUrl,
    token,
    currentUserId,
    currentUserRole,
    socket,
    activeCall,
    heldCall,
    isCallMinimized,
    incomingCall,
    mergeBusy,
    targetMergeTitle,
  } = props;

  return (
    <>
      {token && currentUserId && activeCall ? (
        <MeetingRoomScreen
          key={activeCall.session.meeting.id}
          serverUrl={serverUrl}
          token={token}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          callState={activeCall}
          socket={socket}
          minimized={isCallMinimized}
          onMinimize={props.onMinimize}
          onExpand={props.onExpand}
          onLeave={props.onLeaveActive}
          onCallEndedRemotely={props.onActiveEndedRemotely}
          onShowToast={props.onShowToast}
        />
      ) : null}

      {token && currentUserId && heldCall ? (
        <MeetingRoomScreen
          key={heldCall.session.meeting.id}
          serverUrl={serverUrl}
          token={token}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          callState={heldCall}
          socket={socket}
          minimized={false}
          isHeld
          onMinimize={() => {}}
          onExpand={() => {}}
          onLeave={props.onLeaveHeld}
          onCallEndedRemotely={() =>
            props.onHeldEndedRemotely(heldCall.directCallId ?? heldCall.session.meeting.id)
          }
          onShowToast={props.onShowToast}
        />
      ) : null}

      {activeCall && heldCall ? (
        <MultiCallBar
          heldTitle={heldCall.session.meeting.title || "Второй звонок"}
          targetMergeTitle={targetMergeTitle}
          mergeBusy={mergeBusy}
          onSwap={props.onSwapCalls}
          onMerge={props.onMergeCalls}
          onEndHeld={props.onLeaveHeld}
        />
      ) : null}

      {incomingCall ? (
        <IncomingCallOverlay
          serverUrl={serverUrl}
          call={incomingCall}
          isCallWaiting={Boolean(activeCall)}
          activeCallTitle={activeCall?.session.meeting.title ?? null}
          canOpenSecondCall={Boolean(activeCall && !heldCall)}
          onAccept={props.onAcceptIncoming}
          onAcceptAsSecond={props.onAcceptIncomingAsSecond}
          onDecline={props.onDeclineIncoming}
        />
      ) : null}
    </>
  );
}
