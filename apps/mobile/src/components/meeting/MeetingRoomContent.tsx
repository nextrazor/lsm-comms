import { useConnectionState } from "@livekit/react-native";
import type { ExternalCallHoldState } from "@lsm/shared/client";
import { memo, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  type AudioOutputDeviceInfo,
  type AudioOutputKind,
  formatAudioRouteIcon,
  formatAudioRouteShortLabel,
} from "../../audioRouting";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import type { MeetingToastInput, useMeetingSession } from "../../hooks/useMeetingSession";
import { useMeetingWhiteboards } from "../../hooks/useMeetingWhiteboards";
import { buildMeetingShareUrl } from "../../screens/meetingScheduleUi";
import type { MobileSocket } from "../../socket";
import {
  type MobileNoiseSuppressionMode,
  saveNoiseSuppressionMode,
  saveVideoStreamConfig,
} from "../../storage";
import { RADII, useAppTheme } from "../../theme";
import type { ActiveCallState } from "../../types";
import { copyText } from "../../ui";
import type { MobileVideoStreamConfig } from "../../videoPresets";
import type { MobileVirtualBackgroundSelection } from "../../virtualBackgrounds";
import { FullEmojiPickerModal } from "../FullEmojiPickerModal";
import { MOBILE_AUDIO_VOL_DEFAULT } from "../MeetingSubModals";
import { MobileMeetingWhiteboardOverlay } from "../whiteboard/MobileMeetingWhiteboardOverlay";
import { BreakoutOverlays } from "./BreakoutOverlays";
import { CallReactionsLayer } from "./CallReactionsLayer";
import { ExternalCallHoldBanner } from "./ExternalCallHoldBanner";
import { LobbyBanner } from "./LobbyBanner";
import { MediaSettingsModal } from "./MediaSettingsModal";
import { MeetingChrome } from "./MeetingChrome";
import { MeetingMoreMenu } from "./MeetingMoreMenu";
import { MinimizedCallOverlay } from "./MinimizedCallOverlay";
import { ParticipantsModal } from "./ParticipantsModal";
import { useMeetingRoomBridge } from "./useMeetingRoomBridge";
import { VideoStage, type VideoViewMode } from "./VideoStage";

export const MeetingRoomContent = memo(function MeetingRoomContent({
  serverUrl,
  token,
  currentUserId,
  callState,
  socket,
  minimized,
  isHeld = false,
  externalHold,
  resumingExternalHold = false,
  onResumeExternalHold,
  onMinimize,
  onExpand,
  session,
  desiredAudio,
  desiredVideo,
  onDesiredAudioChange,
  onDesiredVideoChange,
  noiseMode,
  noiseStrength,
  defaultMicVol,
  videoStreamConfig,
  allowMemeBackgrounds,
  virtualBackground,
  activeAudioRoute,
  activeAudioKind,
  audioDevices,
  bluetoothPermissionMissing,
  onRefreshAudioOutputs,
  onSelectAudioRoute,
  onRequestBluetoothPermission,
  onRecoverAudioSession,
  onMicPermissionGranted,
  onShowToast,
  onChangeNoiseMode,
  onChangeNoiseStrength,
  onChangeDefaultMicVol,
  onChangeVideoStreamConfig,
  onChangeVirtualBackground,
  initialFacing,
}: {
  serverUrl: string;
  token: string;
  currentUserId: string;
  callState: ActiveCallState;
  socket: MobileSocket | null;
  minimized: boolean;
  isHeld?: boolean;
  externalHold?: ExternalCallHoldState;
  resumingExternalHold?: boolean;
  onResumeExternalHold?: () => void;
  onMinimize: () => void;
  onExpand: () => void;
  session: ReturnType<typeof useMeetingSession>;
  desiredAudio: boolean;
  desiredVideo: boolean;
  onDesiredAudioChange: (next: boolean) => void;
  onDesiredVideoChange: (next: boolean) => void;
  noiseMode: MobileNoiseSuppressionMode;
  noiseStrength: number;
  defaultMicVol: number;
  videoStreamConfig: MobileVideoStreamConfig;
  allowMemeBackgrounds: boolean;
  virtualBackground: MobileVirtualBackgroundSelection;
  activeAudioRoute: string;
  activeAudioKind: AudioOutputKind;
  audioDevices: readonly AudioOutputDeviceInfo[];
  bluetoothPermissionMissing: boolean;
  onRefreshAudioOutputs: () => Promise<void>;
  onSelectAudioRoute: (deviceId: string) => Promise<void>;
  onRequestBluetoothPermission: () => Promise<void>;
  onRecoverAudioSession: () => Promise<void>;
  onMicPermissionGranted: () => void;
  onShowToast?: (toast: MeetingToastInput) => void;
  onChangeNoiseMode: (m: MobileNoiseSuppressionMode) => void;
  onChangeNoiseStrength: (v: number) => void;
  onChangeDefaultMicVol: (v: number) => void;
  onChangeVideoStreamConfig: (c: MobileVideoStreamConfig) => void;
  onChangeVirtualBackground: (b: MobileVirtualBackgroundSelection) => void;
  initialFacing: "user" | "environment";
}) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [moreOpen, setMoreOpen] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [viewMode, setViewMode] = useState<VideoViewMode>("speaker");
  const [screenFullscreen, setScreenFullscreen] = useState(false);
  useBackHandler(
    () => {
      setScreenFullscreen(false);
      return true;
    },
    { enabled: !minimized && screenFullscreen, priority: BackPriority.OVERLAY },
  );
  const [noiseApplying, setNoiseApplying] = useState(false);
  const [videoApplying, setVideoApplying] = useState(false);

  const wb = useMeetingWhiteboards({
    serverUrl,
    authToken: token || callState.session.chatToken,
    meetingId: callState.session.meeting.id,
    breakoutRoomId: session.activeBreakoutRoomId,
    breakoutRoomName: session.activeBreakoutRoomName,
    canModerate: session.canModerateMeeting,
    socket,
    onToast: (t) =>
      onShowToast?.(
        typeof t === "string" ? { title: t, kind: "info" } : { ...t, kind: t.kind ?? "info" },
      ),
  });

  useBackHandler(
    () => {
      wb.hideStageLocally();
      return true;
    },
    { enabled: !minimized && wb.stageOpen, priority: BackPriority.OVERLAY },
  );

  const bridge = useMeetingRoomBridge({
    currentUserId,
    callState,
    socket,
    session,
    desiredAudio,
    desiredVideo,
    isSuspended: isHeld || Boolean(externalHold?.active),
    onDesiredAudioChange,
    onDesiredVideoChange,
    onRecoverAudioSession,
    onMicPermissionGranted,
    onShowToast,
    noiseMode,
    noiseStrength,
    onChangeNoiseMode: (mode) => {
      onChangeNoiseMode(mode);
      void saveNoiseSuppressionMode(mode);
    },
    onChangeNoiseStrength,
    defaultMicVol,
    videoStreamConfig,
    initialFacing,
  });
  const connectionState = useConnectionState(bridge.room);
  const isTrueScreenFullscreen = Boolean(screenFullscreen && bridge.screenRef);
  useEffect(() => {
    if (!bridge.screenRef && screenFullscreen) setScreenFullscreen(false);
  }, [bridge.screenRef, screenFullscreen]);
  const handleModerate = (body: Parameters<typeof session.handleModerate>[0]) => {
    if (
      body.action === "set_participant_noise_suppression" &&
      body.identity &&
      body.noiseSuppressionMode
    ) {
      const targetId = body.identity;
      const nextMode = body.noiseSuppressionMode;
      bridge.setRemoteNoiseSuppressions((prev) => ({
        ...prev,
        [targetId]: {
          mode: nextMode,
          strength: body.noiseSuppressionStrength ?? prev[targetId]?.strength ?? 85,
        },
      }));
    }
    void session.handleModerate(body);
  };

  if (isHeld) {
    return null;
  }

  if (minimized) {
    return (
      <MinimizedCallOverlay
        title={session.meetingTitle}
        breakoutRoomName={session.activeBreakoutRoomName}
        recordingActive={session.recordingActive}
        startedAt={session.startedAtRef.current}
        micEnabled={bridge.isMicrophoneEnabled}
        camEnabled={bridge.isCameraEnabled}
        videoSources={bridge.minimizedVideoSources}
        onToggleMic={() => void bridge.toggleMic()}
        onToggleCam={() => void bridge.toggleCam()}
        onHangup={session.handlePressHangup}
        onExpand={onExpand}
      />
    );
  }

  return (
    <View style={[s.roomFill, { backgroundColor: colors.bg }]}>
      {!isTrueScreenFullscreen ? (
        <MeetingChrome
          title={session.meetingTitle}
          subtitle={session.activeBreakoutRoomName}
          startedAt={session.startedAtRef.current}
          connectionState={connectionState}
          duplicateIdentity={session.duplicateIdentity}
          errorBanner={session.lkErrorBanner}
          recordingActive={session.recordingActive}
          participantCount={bridge.participantsCount}
          lobbyWaitingCount={session.lobbyRequests.length}
          chatUnreadCount={session.mainChatUnread + session.breakoutChatUnread}
          whiteboardOpen={wb.stageOpen}
          whiteboardCount={wb.boards.length}
          onOpenWhiteboard={wb.toggleWhiteboardStage}
          micEnabled={bridge.isMicrophoneEnabled}
          micBusy={bridge.micBusy}
          camEnabled={bridge.isCameraEnabled}
          activeAudioRoute={activeAudioRoute}
          audioDevices={audioDevices}
          bluetoothPermissionMissing={bluetoothPermissionMissing}
          speakerRouteLabel={formatAudioRouteShortLabel(activeAudioKind)}
          speakerRouteIcon={formatAudioRouteIcon(activeAudioKind)}
          hasAttentionDot={
            bridge.handRaised || Boolean(session.activeAgent) || session.recordingActive
          }
          onMinimize={onMinimize}
          onOpenParticipants={() => session.openOnlyModal("participants")}
          onOpenChat={() => session.openOnlyModal("chat")}
          onToggleMic={() => void bridge.toggleMic()}
          onToggleCam={() => void bridge.toggleCam()}
          onRefreshAudioOutputs={onRefreshAudioOutputs}
          onSelectAudioOutput={onSelectAudioRoute}
          onRequestBluetoothPermission={onRequestBluetoothPermission}
          onHangup={session.handlePressHangup}
          onOpenMore={() => setMoreOpen(true)}
          onTakeOverDuplicate={() => void session.triggerExternalReconnect(true)}
          onManualRetry={() => void session.triggerExternalReconnect(true)}
        />
      ) : null}

      {externalHold && onResumeExternalHold ? (
        <ExternalCallHoldBanner
          state={externalHold}
          resuming={resumingExternalHold}
          onResume={onResumeExternalHold}
        />
      ) : null}

      {session.canModerateMeeting ? (
        <LobbyBanner
          requests={session.lobbyRequests}
          busyId={session.lobbyBusyId}
          onAdmit={(id) => void session.handleAdmitLobby(id)}
          onReject={(id) => void session.handleRejectLobby(id)}
          onOpenList={() => session.openOnlyModal("participants")}
        />
      ) : null}

      <BreakoutOverlays
        activeBreakoutRoomId={session.activeBreakoutRoomId}
        activeBreakoutRoomName={session.activeBreakoutRoomName}
        breakoutState={session.breakoutState}
        canManageBreakouts={session.canManageBreakouts}
        lastBroadcast={session.lastBreakoutBroadcast}
        onDismissBroadcast={(id) => {
          session.dismissedBroadcastIdRef.current = id;
          session.setLastBreakoutBroadcast(null);
        }}
        incomingHelpAlert={session.incomingHelpAlert}
        onJoinHelpRoom={(id, name) => void session.switchLiveKitRoom(id, name)}
        onResolveHelp={(id) => void session.handleResolveHelpAlert(id)}
        onHideHelp={session.handleHideHelpAlert}
        onRequestHelp={() => void session.handleRequestBreakoutHelpFromRoom()}
        onReturnMain={() => void session.switchLiveKitRoom(null, "Общий зал")}
        switchingRoomLabel={session.switchingRoomLabel}
        pendingInvite={session.pendingBreakoutInvite}
        onAcceptInvite={() => {
          if (session.pendingBreakoutInvite) {
            void session.switchLiveKitRoom(
              session.pendingBreakoutInvite.targetRoomId,
              session.pendingBreakoutInvite.targetRoomName,
            );
          }
        }}
        onDeclineInvite={() => session.setPendingBreakoutInvite(null)}
      />

      <View
        style={[
          s.stageArea,
          {
            paddingTop: isTrueScreenFullscreen ? insets.top : 0,
            paddingBottom: isTrueScreenFullscreen ? 0 : Math.max(78, insets.bottom + 72),
          },
        ]}
      >
        <VideoStage
          serverUrl={serverUrl}
          bundles={bridge.bundles}
          screenShareTrackRef={bridge.screenRef}
          screenShareOwnerName={
            bridge.screenRef
              ? bridge.screenRef.participant.name || bridge.screenRef.participant.identity
              : undefined
          }
          screenShareVolume={
            bridge.screenRef
              ? (bridge.remoteScreenVolumes[bridge.screenRef.participant.identity] ??
                MOBILE_AUDIO_VOL_DEFAULT)
              : MOBILE_AUDIO_VOL_DEFAULT
          }
          onChangeScreenShareVolume={(v) => {
            const ownerId = bridge.screenRef?.participant.identity;
            if (ownerId) {
              bridge.setRemoteScreenVolumes((prev) => ({ ...prev, [ownerId]: v }));
            }
          }}
          screenFullscreen={screenFullscreen}
          onToggleScreenFullscreen={() => setScreenFullscreen((v) => !v)}
          viewMode={viewMode}
          handRaisedMap={bridge.handMap}
          recentReactions={session.recentReactions}
          clownTargetIdentity={session.clownTarget?.identity ?? null}
          remotePlayVolumes={bridge.remotePlayVolumes}
          onChangeRemotePlayVolume={(id, v) =>
            bridge.setRemotePlayVolumes((prev) => ({ ...prev, [id]: v }))
          }
          onFlipCamera={bridge.flipCamera}
          canModerate={session.canModerateMeeting}
          remoteNoiseSuppressions={bridge.remoteNoiseSuppressions}
          onModerate={handleModerate}
        />
        <CallReactionsLayer reactions={session.floatingReactions} />
        {wb.remoteBanner && !wb.stageOpen ? (
          <Pressable onPress={wb.openStage} style={s.wbBanner}>
            <Text style={s.wbBannerTxt} numberOfLines={1}>
              {wb.remoteBanner} — Открыть доску
            </Text>
          </Pressable>
        ) : null}
        {session.lastSpeechBanner ? (
          <Pressable onPress={() => session.openOnlyModal("plushkin")} style={s.speechBanner}>
            <Text style={s.speechBannerName}>{session.lastSpeechBanner.agentName}</Text>
            <Text style={s.speechBannerTxt} numberOfLines={2}>
              {session.lastSpeechBanner.text}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <MeetingMoreMenu
        visible={moreOpen}
        onClose={() => setMoreOpen(false)}
        handRaised={bridge.handRaised}
        onToggleHand={bridge.toggleHand}
        viewMode={viewMode}
        onToggleViewMode={() => setViewMode((v) => (v === "grid" ? "speaker" : "grid"))}
        showBreakouts={session.breakoutRoomsEnabled || session.canManageBreakouts}
        onOpenBreakouts={() => session.openOnlyModal("breakouts")}
        whiteboardOpen={wb.stageOpen}
        whiteboardCount={wb.boards.length}
        onOpenWhiteboard={wb.toggleWhiteboardStage}
        canRecord={session.canModerateMeeting}
        recordingActive={session.recordingActive}
        onOpenRecording={() => session.openOnlyModal("recording")}
        canInvite={Boolean(
          callState.session.meeting.allowExternalGuests || session.canModerateMeeting,
        )}
        onOpenInvite={() => session.openOnlyModal("invite")}
        agentActive={Boolean(session.activeAgent)}
        onOpenPlushkin={() => session.openOnlyModal("plushkin")}
        onCopyInviteLink={() =>
          void copyText(buildMeetingShareUrl(serverUrl, callState.session.meeting.inviteSlug))
        }
        onOpenMediaSettings={() => session.openOnlyModal("micSettings")}
        canManageRoom={session.canModerateMeeting}
        lobbyEnabled={session.lobbyEnabled}
        lobbyToggleBusy={session.lobbyToggleBusy}
        onToggleLobby={(val) => void session.handleToggleLobby(val)}
        onSendReaction={bridge.sendReaction}
        onOpenFullEmojiPicker={() => setEmojiPickerOpen(true)}
      />

      <FullEmojiPickerModal
        visible={emojiPickerOpen}
        onClose={() => setEmojiPickerOpen(false)}
        onSelect={bridge.sendReaction}
      />

      <ParticipantsModal
        visible={session.activeModal === "participants"}
        onClose={() => session.openOnlyModal(null)}
        serverUrl={serverUrl}
        participants={bridge.listItems}
        meetingParticipants={session.meetingParticipants}
        canModerate={session.canModerateMeeting}
        canInvite={Boolean(
          callState.session.meeting.allowExternalGuests || session.canModerateMeeting,
        )}
        raisedHands={bridge.handMap}
        remoteMicVolumes={bridge.remoteMicVolumes}
        remoteNoiseSuppressions={bridge.remoteNoiseSuppressions}
        remotePlayVolumes={bridge.remotePlayVolumes}
        onChangeRemotePlayVolume={(id, v) =>
          bridge.setRemotePlayVolumes((prev) => ({ ...prev, [id]: v }))
        }
        onModerate={handleModerate}
        onChangeRole={(uid, role) =>
          void import("../../api")
            .then(({ mobileApi }) =>
              mobileApi
                .updateMeetingParticipantRole(serverUrl, token, session.callSessionId, uid, role)
                .then((r) => session.setMeetingParticipants(r.participants)),
            )
            .catch(() => {})
        }
        onOpenInvite={() => session.openOnlyModal("invite")}
        lobbyRequests={session.lobbyRequests}
        lobbyBusyId={session.lobbyBusyId}
        onAdmitLobby={(id) => void session.handleAdmitLobby(id)}
        onRejectLobby={(id) => void session.handleRejectLobby(id)}
      />

      <MobileMeetingWhiteboardOverlay
        visible={wb.stageOpen}
        serverUrl={serverUrl}
        token={token || callState.session.chatToken}
        meetingId={callState.session.meeting.id}
        breakoutRoomId={session.activeBreakoutRoomId}
        breakoutRoomName={session.activeBreakoutRoomName}
        boards={wb.boards}
        activeBoardId={wb.activeBoardId}
        canModerate={session.canModerateMeeting}
        onSelectTab={wb.selectTab}
        onCreateBoard={() => void wb.createBoard()}
        onDeleteBoard={(id) => void wb.deleteBoard(id)}
        onHideStage={wb.hideStageLocally}
        onCloseStageForAll={wb.closeStageForAll}
        onToast={(msg) => onShowToast?.({ title: msg, kind: "info" })}
      />

      <MediaSettingsModal
        visible={session.activeModal === "micSettings"}
        onClose={() => session.openOnlyModal(null)}
        serverUrl={serverUrl}
        noiseMode={noiseMode}
        onChangeNoiseMode={(mode) => {
          if (noiseApplying) return;
          setNoiseApplying(true);
          onChangeNoiseMode(mode);
          void saveNoiseSuppressionMode(mode).finally(() => setNoiseApplying(false));
        }}
        noiseStrength={noiseStrength}
        onChangeNoiseStrength={onChangeNoiseStrength}
        defaultMicVolume={bridge.selfMicVol}
        onChangeDefaultMicVolume={(v) => {
          bridge.setSelfMicVol(v);
          onChangeDefaultMicVol(v);
        }}
        videoConfig={videoStreamConfig}
        applyingVideo={videoApplying}
        onChangeVideoConfig={(cfg) => {
          setVideoApplying(true);
          onChangeVideoStreamConfig(cfg);
          void saveVideoStreamConfig(cfg).finally(() => setVideoApplying(false));
        }}
        bgSelection={virtualBackground}
        onChangeBgSelection={onChangeVirtualBackground}
        allowMemeBackgrounds={allowMemeBackgrounds}
        canManageRoom={session.canModerateMeeting}
        lobbyEnabled={session.lobbyEnabled}
        onToggleLobby={(val) => void session.handleToggleLobby(val)}
        breakoutRoomsEnabled={session.breakoutRoomsEnabled}
        onToggleBreakoutRooms={(val) => void session.handleToggleBreakoutRoomsEnabled(val)}
        roomToggleBusy={session.lobbyToggleBusy || session.togglingBreakoutsEnabled}
      />
    </View>
  );
});

const s = StyleSheet.create({
  roomFill: { flex: 1 },
  stageArea: { flex: 1, position: "relative" },
  speechBanner: {
    position: "absolute",
    left: 14,
    right: 14,
    bottom: 86,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: "rgba(15,23,42,0.88)",
    borderWidth: 1,
    borderColor: "rgba(139,92,246,0.5)",
    gap: 2,
  },
  speechBannerName: { color: "#c4b5fd", fontSize: 11, fontWeight: "700" },
  speechBannerTxt: { color: "#ffffff", fontSize: 12 },
  wbBanner: {
    position: "absolute",
    left: 14,
    right: 14,
    top: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.lg,
    backgroundColor: "rgba(16,185,129,0.2)",
    borderWidth: 1,
    borderColor: "rgba(52,211,153,0.5)",
  },
  wbBannerTxt: { color: "#a7f3d0", fontSize: 12, fontWeight: "600", textAlign: "center" },
});
