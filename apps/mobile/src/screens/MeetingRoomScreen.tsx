import { LiveKitRoom } from "@livekit/react-native";
import type { MediaDeviceFailure, RoomConnectOptions, RoomOptions } from "livekit-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import {
  setMobileKeepScreenOn,
  startMobileCallForegroundService,
  stopMobileCallForegroundService,
} from "../callResilience";
import {
  buildLiveKitRoomOptions,
  buildMeetingConversationSummary,
  MOBILE_AUDIO_VOL_DEFAULT,
} from "../components/MeetingSubModals";
import { MobileBreakoutModal } from "../components/MobileBreakoutModal";
import { buildMeetingPlushkinProps } from "../components/MobilePlushkinMeetingDialogue";
import { CallInviteModal } from "../components/meeting/CallInviteModal";
import { MeetingChatModal } from "../components/meeting/MeetingChatModal";
import { MeetingRoomContent } from "../components/meeting/MeetingRoomContent";
import { RecordingModal } from "../components/meeting/RecordingModal";
import { PlushkinModal } from "../components/PlushkinModal";
import { BackPriority, useBackHandler } from "../hooks/useBackHandler";
import { useCallAudioRouting } from "../hooks/useCallAudioRouting";
import { type MeetingToastInput, useMeetingSession } from "../hooks/useMeetingSession";
import { useMobileExternalCallHold } from "../hooks/useMobileExternalCallHold";
import { openAppPermissionSettings, requestMeetingMediaPermissions } from "../mediaPermissions";
import { classifyMicEnableError } from "../meetingMicControl";
import type { MobileSocket } from "../socket";
import { playToneProfile, stopToneProfile } from "../soundEffects";
import {
  DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  getAudioOutputPreference,
  getDefaultOutgoingMicVolume,
  getNoiseSuppressionMode,
  getNoiseSuppressionStrength,
  getVideoStreamConfig,
  type MobileNoiseSuppressionMode,
  saveDefaultOutgoingMicVolume,
  saveNoiseSuppressionStrength,
} from "../storage";
import { useAppTheme } from "../theme";
import type { ActiveCallState, UserRole } from "../types";
import { DEFAULT_MOBILE_VIDEO_STREAM_CONFIG, type MobileVideoStreamConfig } from "../videoPresets";
import {
  DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  loadMobileVirtualBackground,
  type MobileVirtualBackgroundSelection,
  saveMobileVirtualBackground,
} from "../virtualBackgrounds";
import { consumePendingPreJoinMediaPrefs } from "./meetingScheduleUi";

interface MeetingRoomScreenProps {
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  callState: ActiveCallState;
  socket: MobileSocket | null;
  minimized: boolean;
  isHeld?: boolean;
  canMinimize?: boolean;
  onMinimize: () => void;
  onExpand: () => void;
  onLeave: () => void;
  onCallEndedRemotely?: (reasonMessage?: string) => void;
  onShowToast?: (toast: MeetingToastInput) => void;
}

export function MeetingRoomScreen(props: MeetingRoomScreenProps) {
  const {
    serverUrl,
    token,
    currentUserId,
    currentUserRole,
    callState,
    socket,
    minimized,
    isHeld = false,
    canMinimize = true,
    onMinimize,
    onExpand,
    onShowToast,
  } = props;
  const { colors } = useAppTheme();
  const [preJoinPrefs] = useState(() =>
    consumePendingPreJoinMediaPrefs(callState.session.meeting.id),
  );
  const [permissionsReady, setPermissionsReady] = useState(false);
  const [noiseMode, setNoiseMode] = useState<MobileNoiseSuppressionMode>(
    DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  );
  const [noiseStrength, setNoiseStrength] = useState(70);
  const [defaultMicVol, setDefaultMicVol] = useState(MOBILE_AUDIO_VOL_DEFAULT);
  const [videoStreamConfig, setVideoStreamConfig] = useState<MobileVideoStreamConfig>(
    DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  );
  const allowMemeBackgrounds =
    !callState.session.participant.isExternal && currentUserRole !== "guest";
  const [virtualBackground, setVirtualBackground] = useState<MobileVirtualBackgroundSelection>(
    DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  );
  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;
  const audioRouting = useCallAudioRouting(onShowToast);
  const externalCallHold = useMobileExternalCallHold({
    enabled: permissionsReady && !isHeld,
    callId: callState.session.meeting.id,
    title: callState.session.meeting.title?.trim() || "Конференция LSM.Comms",
    onRecoverAudioSession: audioRouting.recoverAfterInterruption,
    onShowToast,
  });

  const [desiredAudio, setDesiredAudio] = useState(
    preJoinPrefs?.initialAudio ?? callState.initialAudio,
  );
  const [desiredVideo, setDesiredVideo] = useState(
    preJoinPrefs?.initialVideo ?? callState.initialVideo,
  );
  const desiredAudioInitRef = useRef(desiredAudio);
  const desiredVideoInitRef = useRef(desiredVideo);
  const initialRoomOptionsRef = useRef<{ key: number; options: RoomOptions } | null>(null);

  const session = useMeetingSession({
    serverUrl,
    token,
    currentUserId,
    currentUserRole,
    callState,
    socket,
    onLeave: props.onLeave,
    onCallEndedRemotely: props.onCallEndedRemotely,
    onShowToast: props.onShowToast,
  });

  const refreshCallForegroundService = useCallback(() => {
    startMobileCallForegroundService(
      callState.session.meeting.title?.trim() || "Активный звонок",
      "Звонок активен",
    );
  }, [callState.session.meeting.title]);

  useBackHandler(
    () => {
      if (canMinimize) {
        onMinimize();
        return true;
      }
      Alert.alert("Покинуть встречу?", "Завершить текущий звонок?", [
        { text: "Остаться", style: "cancel" },
        { text: "Покинуть", style: "destructive", onPress: session.handlePressHangup },
      ]);
      return true;
    },
    { enabled: !minimized && !isHeld, priority: BackPriority.CALL },
  );

  useEffect(() => {
    if (isHeld) return;
    setMobileKeepScreenOn(true);
    return () => setMobileKeepScreenOn(false);
  }, [isHeld]);

  useEffect(() => {
    if (!permissionsReady || isHeld) return;
    refreshCallForegroundService();
    return () => stopMobileCallForegroundService();
  }, [isHeld, permissionsReady, refreshCallForegroundService]);

  useEffect(() => {
    if (!callState.directCallRinging) {
      stopToneProfile();
      return;
    }
    void playToneProfile("ringback");
    const timer = setInterval(() => void playToneProfile("ringback"), 3500);
    return () => {
      clearInterval(timer);
      stopToneProfile();
    };
  }, [callState.directCallRinging]);

  const { cleanupTimers } = session;
  const { startSession: startAudioSession, stopSession: stopAudioSession } = audioRouting;
  useEffect(() => {
    let active = true;
    void (async () => {
      const perms = await requestMeetingMediaPermissions({
        needAudio: true,
        needCamera: desiredVideoInitRef.current,
      });
      const [savedNoise, savedStrength, savedMicVol, savedVideo, savedBg, audioOut] =
        await Promise.all([
          getNoiseSuppressionMode(),
          getNoiseSuppressionStrength(),
          getDefaultOutgoingMicVolume(),
          getVideoStreamConfig(),
          loadMobileVirtualBackground(allowMemeBackgrounds),
          getAudioOutputPreference(),
        ]);
      if (active) {
        setNoiseMode(savedNoise);
        setNoiseStrength(savedStrength);
        setDefaultMicVol(savedMicVol);
        setVideoStreamConfig(savedVideo);
        setVirtualBackground(savedBg);
        initialRoomOptionsRef.current = {
          key: 0,
          options: buildLiveKitRoomOptions(savedNoise, savedVideo),
        };
        if (perms.audio !== "granted" && desiredAudioInitRef.current) {
          setDesiredAudio(false);
          const advice = classifyMicEnableError(null, perms.audio);
          onShowToastRef.current?.({
            title: advice.title,
            body: advice.body,
            kind: "warning",
            actionLabel: advice.shouldOpenSettings ? "Настройки" : undefined,
            onAction: advice.shouldOpenSettings
              ? () => void openAppPermissionSettings()
              : undefined,
          });
        }
        if (perms.camera !== "granted" && desiredVideoInitRef.current) {
          setDesiredVideo(false);
        }
      }
      if (!isHeld) await startAudioSession(audioOut);
      if (active) {
        setPermissionsReady(true);
      }
    })();
    return () => {
      active = false;
      cleanupTimers();
      if (!isHeld) stopAudioSession();
    };
  }, [allowMemeBackgrounds, cleanupTimers, isHeld, startAudioSession, stopAudioSession]);

  // Keep RoomOptions reference stable for the lifetime of a Room instance so toggling
  // noise suppression or video presets mid-call updates tracks in-place instead of
  // tearing down and reconnecting LiveKitRoom.
  if (
    !initialRoomOptionsRef.current ||
    initialRoomOptionsRef.current.key !== session.lkReconnectKey
  ) {
    initialRoomOptionsRef.current = {
      key: session.lkReconnectKey,
      options: buildLiveKitRoomOptions(noiseMode, videoStreamConfig),
    };
  }
  const roomOptions = initialRoomOptionsRef.current.options;

  const handleLiveKitMediaFailure = useCallback(
    (_failure?: MediaDeviceFailure, kind?: MediaDeviceKind) => {
      if (kind === "audioinput" || !kind) {
        setDesiredAudio(false);
        onShowToastRef.current?.({
          title: "Проблема с микрофоном",
          body: "Проверьте разрешение микрофона или нажмите кнопку микрофона ещё раз.",
          kind: "warning",
          actionLabel: "Настройки",
          onAction: () => void openAppPermissionSettings(),
        });
      } else if (kind === "videoinput") {
        setDesiredVideo(false);
        onShowToastRef.current?.({
          title: "Нет доступа к камере",
          body: "Разрешите доступ к камере в настройках Android.",
          kind: "warning",
          actionLabel: "Настройки",
          onAction: () => void openAppPermissionSettings(),
        });
      }
    },
    [],
  );

  const handleLiveKitError = useCallback((err: Error) => {
    const msg = err.message.toLowerCase();
    if (msg.includes("permission") || msg.includes("microphone") || msg.includes("audio")) {
      const advice = classifyMicEnableError(err, "granted");
      onShowToastRef.current?.({
        title: advice.title,
        body: advice.body,
        kind: "warning",
        actionLabel: advice.shouldOpenSettings ? "Настройки" : undefined,
        onAction: advice.shouldOpenSettings ? () => void openAppPermissionSettings() : undefined,
      });
    }
  }, []);

  const roomConnectOptions = useMemo<RoomConnectOptions>(
    () => ({
      autoSubscribe: true,
      maxRetries: 5,
      peerConnectionTimeout: 25_000,
      websocketTimeout: 20_000,
    }),
    [],
  );
  const meetingConv = useMemo(
    () =>
      buildMeetingConversationSummary(
        callState.session.meeting,
        session.meetingTitle,
        session.meetingParticipants.length,
        session.isHost ? "owner" : session.isMeetingModerator ? "moderator" : "member",
      ),
    [
      callState.session.meeting,
      session.isHost,
      session.isMeetingModerator,
      session.meetingParticipants.length,
      session.meetingTitle,
    ],
  );

  if (!permissionsReady) {
    return minimized || isHeld ? null : (
      <View style={[s.fullscreenWrap, s.loadingBox, { backgroundColor: colors.bg }]}>
        <Text style={{ color: colors.text }}>Подготовка камеры и микрофона...</Text>
      </View>
    );
  }

  const effectiveSuspended = isHeld || externalCallHold.externalHold.active;

  return (
    <View
      pointerEvents={isHeld ? "none" : "box-none"}
      style={
        isHeld
          ? s.heldHidden
          : minimized
            ? s.minimizedAnchor
            : [s.fullscreenWrap, { backgroundColor: colors.bg }]
      }
    >
      <LiveKitRoom
        key={session.lkReconnectKey}
        serverUrl={session.livekitUrl}
        token={session.livekitToken}
        connect
        audio={effectiveSuspended ? false : desiredAudio}
        video={effectiveSuspended ? false : desiredVideo}
        options={roomOptions}
        connectOptions={roomConnectOptions}
        onConnected={session.handleRoomConnected}
        onDisconnected={session.handleRoomDisconnected as () => void}
        onMediaDeviceFailure={handleLiveKitMediaFailure}
        onError={handleLiveKitError}
      >
        <MeetingRoomContent
          serverUrl={serverUrl}
          token={token}
          currentUserId={currentUserId}
          callState={callState}
          socket={socket}
          minimized={minimized}
          isHeld={isHeld}
          externalHold={externalCallHold.externalHold}
          resumingExternalHold={externalCallHold.resumingExternalHold}
          onResumeExternalHold={() => void externalCallHold.resumeFromExternalHold()}
          onMinimize={onMinimize}
          onExpand={onExpand}
          session={session}
          desiredAudio={desiredAudio}
          desiredVideo={desiredVideo}
          onDesiredAudioChange={setDesiredAudio}
          onDesiredVideoChange={setDesiredVideo}
          noiseMode={noiseMode}
          noiseStrength={noiseStrength}
          defaultMicVol={defaultMicVol}
          videoStreamConfig={videoStreamConfig}
          allowMemeBackgrounds={allowMemeBackgrounds}
          virtualBackground={virtualBackground}
          activeAudioRoute={audioRouting.activeAudioRoute}
          activeAudioKind={audioRouting.activeAudioKind}
          audioDevices={audioRouting.audioDevices}
          bluetoothPermissionMissing={audioRouting.bluetoothPermissionMissing}
          onRefreshAudioOutputs={audioRouting.refreshAudioOutputs}
          onSelectAudioRoute={audioRouting.selectAudioRoute}
          onRequestBluetoothPermission={audioRouting.requestBluetoothPermission}
          onRecoverAudioSession={audioRouting.recoverAfterInterruption}
          onMicPermissionGranted={refreshCallForegroundService}
          onShowToast={onShowToast}
          initialFacing={preJoinPrefs?.cameraFacing ?? "user"}
          onChangeNoiseMode={setNoiseMode}
          onChangeNoiseStrength={(v) => {
            setNoiseStrength(v);
            void saveNoiseSuppressionStrength(v);
          }}
          onChangeDefaultMicVol={(v) => {
            setDefaultMicVol(v);
            void saveDefaultOutgoingMicVolume(v);
          }}
          onChangeVideoStreamConfig={setVideoStreamConfig}
          onChangeVirtualBackground={(b) => {
            setVirtualBackground(b);
            void saveMobileVirtualBackground(b, allowMemeBackgrounds);
          }}
        />
      </LiveKitRoom>

      {!minimized && session.activeModal === "plushkin" ? (
        <PlushkinModal
          {...buildMeetingPlushkinProps(
            session,
            serverUrl,
            currentUserRole,
            () => session.openOnlyModal(null),
            callState.session.meeting.conversationId,
            socket,
          )}
        />
      ) : null}

      {!minimized && session.activeModal === "breakouts" ? (
        <MobileBreakoutModal
          visible
          onClose={() => session.openOnlyModal(null)}
          serverUrl={serverUrl}
          token={session.breakoutAuthToken}
          meetingId={session.callSessionId}
          meetingTitle={session.meetingTitle}
          canManage={session.canManageBreakouts}
          myIdentity={session.myBreakoutIdentity}
          breakoutState={session.breakoutState}
          activeBreakoutRoomId={session.activeBreakoutRoomId}
          liveParticipantCount={session.liveParticipantCount}
          liveNonManagerCount={session.liveNonManagerCount}
          recordingActive={session.recordingActive}
          agentActive={Boolean(session.activeAgent)}
          switchingRoom={Boolean(session.switchingRoomLabel)}
          onStateChange={(n) => {
            session.setBreakoutState(n);
            session.setBreakoutRoomsEnabled(n.breakoutRoomsEnabled);
          }}
          onSwitchRoom={session.switchLiveKitRoom}
        />
      ) : null}

      {!minimized && session.activeModal === "invite" ? (
        <CallInviteModal
          visible
          onClose={() => session.openOnlyModal(null)}
          serverUrl={serverUrl}
          query={session.inviteQuery}
          onChangeQuery={session.setInviteQuery}
          loading={session.inviteLoading}
          users={session.inviteUsers}
          activeParticipantSet={session.activeParticipantSet}
          latestInviteByUser={session.latestInviteByUser}
          ringingInvites={session.ringingInvites}
          onCall={(id, vid) => void session.handleCallColleague(id, vid)}
          onCancel={(id) => void session.handleCancelInvite(id)}
        />
      ) : null}

      {!minimized && session.activeModal === "recording" ? (
        <RecordingModal
          visible
          onClose={() => session.openOnlyModal(null)}
          recordingActive={session.recordingActive}
          recordingMode={session.recordingMode}
          recordingLayout={session.recordingLayout}
          recordingBusy={session.recordingBusy}
          onStartRecording={(m, l) => void session.handleStartRecording(m, l)}
          onSwitchLayout={(l) => void session.handleSwitchRecordingLayout(l)}
          onStopRecording={() => void session.handleStopRecording()}
        />
      ) : null}

      {!minimized && session.activeModal === "chat" ? (
        <MeetingChatModal
          visible
          onClose={() => session.openOnlyModal(null)}
          serverUrl={serverUrl}
          token={token}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          socket={socket}
          meetingConv={meetingConv}
          activeBreakoutRoomId={session.activeBreakoutRoomId}
          activeBreakoutRoomName={session.activeBreakoutRoomName}
          chatModalTab={session.chatModalTab}
          onChangeChatModalTab={session.setChatModalTab}
          breakoutMessages={session.breakoutRoomChatMessages}
          mainChatUnread={session.mainChatUnread}
          breakoutChatUnread={session.breakoutChatUnread}
          onSendBreakoutChat={async (txt) => {
            await session.sendBreakoutChatRef.current?.(txt);
          }}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  fullscreenWrap: { ...StyleSheet.absoluteFill, zIndex: 80 },
  minimizedAnchor: { ...StyleSheet.absoluteFill, zIndex: 80 },
  heldHidden: { display: "none" },
  loadingBox: { alignItems: "center", justifyContent: "center" },
});
