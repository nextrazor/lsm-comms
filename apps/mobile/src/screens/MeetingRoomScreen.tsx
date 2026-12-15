import { AudioSession, LiveKitRoom } from "@livekit/react-native";
import type { RoomConnectOptions } from "livekit-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import {
  AUDIO_RECOVERY_RETRY_DELAYS_MS,
  buildMobileAudioSessionConfig,
  resolveEffectiveAudioRoute,
} from "../audioRouting";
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
import { type MeetingToastInput, useMeetingSession } from "../hooks/useMeetingSession";
import { requestMeetingMediaPermissions } from "../mediaPermissions";
import type { MobileSocket } from "../socket";
import { playToneProfile, stopToneProfile } from "../soundEffects";
import {
  DEFAULT_MOBILE_NOISE_SUPPRESSION_MODE,
  getAudioOutputPreference,
  getDefaultOutgoingMicVolume,
  getNoiseSuppressionMode,
  getNoiseSuppressionStrength,
  getVideoStreamConfig,
  type MobileAudioOutputPreference,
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
    canMinimize = true,
    onMinimize,
    onExpand,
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
  const [audioOutputPref, setAudioOutputPref] = useState<MobileAudioOutputPreference>("auto");
  const audioOutputPrefRef = useRef<MobileAudioOutputPreference>("auto");
  audioOutputPrefRef.current = audioOutputPref;
  const [manualAudioRoute, setManualAudioRoute] = useState<string | null>(null);
  const manualAudioRouteRef = useRef<string | null>(null);
  manualAudioRouteRef.current = manualAudioRoute;
  const [activeAudioRoute, setActiveAudioRoute] = useState<string>("speaker");
  const audioRecoveryTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearAudioRecoveryTimers = useCallback(() => {
    for (const t of audioRecoveryTimersRef.current) clearTimeout(t);
    audioRecoveryTimersRef.current = [];
  }, []);

  const syncActiveAudioRoute = useCallback(async (applySelection = false) => {
    try {
      const outputs = await AudioSession.getAudioOutputs();
      const target = resolveEffectiveAudioRoute({
        availableOutputs: outputs,
        manualRoute: manualAudioRouteRef.current,
        pref: audioOutputPrefRef.current,
      });
      setActiveAudioRoute(target);
      if (applySelection && outputs.includes(target)) {
        await AudioSession.selectAudioOutput(target).catch(() => {});
      }
    } catch {
      /* ignore */
    }
  }, []);

  const handleSelectAudioRoute = useCallback(async (deviceId: string) => {
    manualAudioRouteRef.current = deviceId;
    setManualAudioRoute(deviceId);
    setActiveAudioRoute(deviceId);
    await AudioSession.selectAudioOutput(deviceId).catch(() => {});
  }, []);

  const recoverAudioSessionAfterInterruption = useCallback(async () => {
    clearAudioRecoveryTimers();
    const cfg = buildMobileAudioSessionConfig(audioOutputPrefRef.current);
    // Restart AudioSwitch so Android actually reclaims audio focus & Bluetooth SCO
    // after a cellular phone call interruption (startAudioSession alone is a no-op if already started).
    await AudioSession.stopAudioSession().catch(() => {});
    await AudioSession.configureAudio(cfg)
      .then(() => AudioSession.startAudioSession())
      .catch(() => {});
    await syncActiveAudioRoute(true);
    for (const delayMs of AUDIO_RECOVERY_RETRY_DELAYS_MS) {
      const id = setTimeout(() => {
        void syncActiveAudioRoute(true);
      }, delayMs);
      audioRecoveryTimersRef.current.push(id);
    }
  }, [clearAudioRecoveryTimers, syncActiveAudioRoute]);

  const [desiredAudio, setDesiredAudio] = useState(
    preJoinPrefs?.initialAudio ?? callState.initialAudio,
  );
  const [desiredVideo, setDesiredVideo] = useState(
    preJoinPrefs?.initialVideo ?? callState.initialVideo,
  );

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
    { enabled: !minimized, priority: BackPriority.CALL },
  );

  useEffect(() => {
    setMobileKeepScreenOn(true);
    return () => setMobileKeepScreenOn(false);
  }, []);

  useEffect(() => {
    if (!permissionsReady) return;
    startMobileCallForegroundService(
      callState.session.meeting.title?.trim() || "Активный звонок",
      "Звонок активен",
    );
    return () => stopMobileCallForegroundService();
  }, [permissionsReady, callState.session.meeting.title]);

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
  useEffect(() => {
    let active = true;
    void (async () => {
      await requestMeetingMediaPermissions();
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
        setAudioOutputPref(audioOut);
        audioOutputPrefRef.current = audioOut;
      }
      await AudioSession.configureAudio(buildMobileAudioSessionConfig(audioOut))
        .then(() => AudioSession.startAudioSession())
        .catch(() => {});
      if (active) {
        await syncActiveAudioRoute(true);
        const btSettleTimer = setTimeout(() => {
          void syncActiveAudioRoute(true);
        }, 650);
        audioRecoveryTimersRef.current.push(btSettleTimer);
        setPermissionsReady(true);
      }
    })();
    return () => {
      active = false;
      clearAudioRecoveryTimers();
      cleanupTimers();
      void AudioSession.stopAudioSession().catch(() => {});
    };
  }, [allowMemeBackgrounds, cleanupTimers, clearAudioRecoveryTimers, syncActiveAudioRoute]);

  const roomOptions = useMemo(
    () => buildLiveKitRoomOptions(noiseMode, videoStreamConfig),
    [noiseMode, videoStreamConfig],
  );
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
    return minimized ? null : (
      <View style={[s.fullscreenWrap, s.loadingBox, { backgroundColor: colors.bg }]}>
        <Text style={{ color: colors.text }}>Подготовка камеры и микрофона...</Text>
      </View>
    );
  }

  return (
    <View
      pointerEvents="box-none"
      style={minimized ? s.minimizedAnchor : [s.fullscreenWrap, { backgroundColor: colors.bg }]}
    >
      <LiveKitRoom
        key={session.lkReconnectKey}
        serverUrl={session.livekitUrl}
        token={session.livekitToken}
        connect
        audio={desiredAudio}
        video={desiredVideo}
        options={roomOptions}
        connectOptions={roomConnectOptions}
        onConnected={session.handleRoomConnected}
        onDisconnected={session.handleRoomDisconnected as () => void}
      >
        <MeetingRoomContent
          serverUrl={serverUrl}
          token={token}
          currentUserId={currentUserId}
          callState={callState}
          socket={socket}
          minimized={minimized}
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
          audioOutputPref={audioOutputPref}
          activeAudioRoute={activeAudioRoute}
          onSelectAudioRoute={handleSelectAudioRoute}
          onRecoverAudioSession={recoverAudioSessionAfterInterruption}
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
  loadingBox: { alignItems: "center", justifyContent: "center" },
});
