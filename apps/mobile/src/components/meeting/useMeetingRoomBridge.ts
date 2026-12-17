import {
  isTrackReference,
  type TrackReference,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTracks,
} from "@livekit/react-native";
import {
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  RoomEvent,
  Track,
} from "livekit-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MeetingToastInput, useMeetingSession } from "../../hooks/useMeetingSession";
import type { MobileSocket } from "../../socket";
import type { MobileNoiseSuppressionMode } from "../../storage";
import type { ActiveCallState, BreakoutRoomChatMessage, ServerToClientEvents } from "../../types";
import type { MobileVideoStreamConfig } from "../../videoPresets";
import {
  attachInAppHotkeyListener,
  CONTROL_DATA_TOPIC,
  clampMobileVolumePercent,
  encodeUtf8,
  isAgentParticipant,
  parseRoomControlPacket,
  readFloorSpeakers,
  syncRoomRemoteAudioVolumes,
} from "../MeetingSubModals";
import { collectMinimizedVideoSources, type MinimizedVideoSource } from "./MinimizedCallOverlay";
import type { ParticipantListItem } from "./ParticipantsModal";
import type { ParticipantTrackBundle } from "./ParticipantTile";
import { useLocalMediaControls } from "./useLocalMediaControls";

const ROOM_TRACK_SOURCES: Track.Source[] = [
  Track.Source.Camera,
  Track.Source.ScreenShare,
  Track.Source.ScreenShareAudio,
];
const ROOM_TRACKS_OPTIONS = { onlySubscribed: false };

export function useMeetingRoomBridge({
  currentUserId,
  callState,
  socket,
  session,
  desiredAudio,
  desiredVideo,
  isSuspended = false,
  onDesiredAudioChange,
  onDesiredVideoChange,
  onRecoverAudioSession,
  onMicPermissionGranted,
  onShowToast,
  noiseMode,
  noiseStrength,
  onChangeNoiseMode,
  onChangeNoiseStrength,
  defaultMicVol,
  videoStreamConfig,
  initialFacing,
}: {
  currentUserId: string;
  callState: ActiveCallState;
  socket: MobileSocket | null;
  session: ReturnType<typeof useMeetingSession>;
  desiredAudio: boolean;
  desiredVideo: boolean;
  isSuspended?: boolean;
  onDesiredAudioChange: (next: boolean) => void;
  onDesiredVideoChange: (next: boolean) => void;
  onRecoverAudioSession: () => Promise<void>;
  onMicPermissionGranted: () => void;
  onShowToast?: (toast: MeetingToastInput) => void;
  noiseMode: MobileNoiseSuppressionMode;
  noiseStrength: number;
  onChangeNoiseMode: (m: MobileNoiseSuppressionMode) => void;
  onChangeNoiseStrength: (v: number) => void;
  defaultMicVol: number;
  videoStreamConfig: MobileVideoStreamConfig;
  initialFacing: "user" | "environment";
}) {
  const room = useRoomContext();
  const participants = useParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const tracks = useTracks(ROOM_TRACK_SOURCES, ROOM_TRACKS_OPTIONS);

  const [handRaised, setHandRaised] = useState(false);
  const [selfMicVol, setSelfMicVol] = useState(defaultMicVol);
  const [remotePlayVolumes, setRemotePlayVolumes] = useState<Record<string, number>>({});
  const [remoteScreenVolumes, setRemoteScreenVolumes] = useState<Record<string, number>>({});
  const [remoteMicVolumes, setRemoteMicVolumes] = useState<
    Record<string, { volumePercent: number; appliedLocally: boolean }>
  >({});
  const [remoteNoiseSuppressions, setRemoteNoiseSuppressions] = useState<
    Record<string, { mode: MobileNoiseSuppressionMode; strength: number }>
  >({});

  const selfMicVolRef = useRef(selfMicVol);
  selfMicVolRef.current = selfMicVol;
  const noiseModeRef = useRef(noiseMode);
  noiseModeRef.current = noiseMode;
  const noiseStrengthRef = useRef(noiseStrength);
  noiseStrengthRef.current = noiseStrength;

  useEffect(() => setSelfMicVol(defaultMicVol), [defaultMicVol]);

  const { setParticipantIdentities } = session;
  useEffect(() => {
    const next = participants.map((x) => x.identity);
    setParticipantIdentities((prev) =>
      prev.length === next.length && prev.every((id, i) => id === next[i]) ? prev : next,
    );
  }, [participants, setParticipantIdentities]);

  const { micBusy, flipCamera, toggleMic, toggleCam } = useLocalMediaControls({
    room,
    localParticipant,
    isMicrophoneEnabled,
    isCameraEnabled,
    socket,
    switchingRoomRef: session.switchingRoomRef,
    refreshInvites: session.refreshInvites,
    desiredAudio,
    desiredVideo,
    isSuspended,
    onDesiredAudioChange,
    onDesiredVideoChange,
    onRecoverAudioSession,
    onMicPermissionGranted,
    onShowToast,
    noiseMode,
    videoStreamConfig,
    initialFacing,
  });

  const sendControl = useCallback(
    (payload: Record<string, unknown>) => {
      void localParticipant
        .publishData(encodeUtf8(JSON.stringify(payload)), {
          reliable: true,
          topic: CONTROL_DATA_TOPIC,
        })
        .catch(() => {});
    },
    [localParticipant],
  );

  useEffect(() => {
    const fn = async (raw: string) => {
      const text = raw.trim();
      if (!text) return;
      const msg: BreakoutRoomChatMessage = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        senderIdentity: localParticipant.identity,
        senderName:
          localParticipant.name ||
          callState.session.participant.displayName ||
          localParticipant.identity,
        text,
        sentAt: new Date().toISOString(),
      };
      sendControl({ type: "breakout_chat", ...msg });
      session.handleReceiveBreakoutChat(msg);
    };
    session.sendBreakoutChatRef.current = fn;
    return () => {
      if (session.sendBreakoutChatRef.current === fn) session.sendBreakoutChatRef.current = null;
    };
  }, [callState.session.participant.displayName, localParticipant, sendControl, session]);

  useEffect(() => {
    const onData = (
      payload: Uint8Array,
      participant?: RemoteParticipant,
      _k?: unknown,
      topic?: string,
    ) => {
      if (topic !== CONTROL_DATA_TOPIC || !participant) return;
      const pkt = parseRoomControlPacket(payload);
      if (!pkt) return;
      if (pkt.kind === "mic_volume") {
        setRemoteMicVolumes((prev) => ({
          ...prev,
          [participant.identity]: {
            volumePercent: pkt.volumePercent,
            appliedLocally: pkt.appliedLocally,
          },
        }));
      } else if (pkt.kind === "noise_suppression") {
        setRemoteNoiseSuppressions((prev) => ({
          ...prev,
          [participant.identity]: { mode: pkt.mode, strength: pkt.strength },
        }));
      } else if (pkt.kind === "breakout_chat") {
        session.handleReceiveBreakoutChat({
          id: pkt.id,
          senderIdentity: pkt.senderIdentity || participant.identity,
          senderName: pkt.senderName || participant.name || participant.identity,
          text: pkt.text,
          sentAt: pkt.sentAt || new Date().toISOString(),
        });
      } else if (pkt.kind === "reaction") {
        session.handleIncomingReaction({
          id: pkt.id,
          emoji: pkt.emoji,
          senderIdentity: participant.identity,
          senderName: pkt.senderName || participant.name || participant.identity,
        });
      } else if (pkt.kind === "hand") {
        session.handleIncomingHand(
          participant.identity,
          participant.name || participant.identity,
          pkt.raised,
        );
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
    };
  }, [room, session]);

  useEffect(() => {
    const broadcastMic = () => {
      sendControl({
        type: "mic_volume",
        volumePercent: selfMicVolRef.current,
        appliedLocally: false,
      });
      sendControl({
        type: "noise_suppression",
        mode: noiseModeRef.current,
        strength: noiseStrengthRef.current,
      });
    };
    room.on(RoomEvent.ParticipantConnected, broadcastMic).on(RoomEvent.Connected, broadcastMic);
    return () => {
      room.off(RoomEvent.ParticipantConnected, broadcastMic).off(RoomEvent.Connected, broadcastMic);
    };
  }, [room, sendControl]);

  useEffect(() => {
    sendControl({ type: "mic_volume", volumePercent: selfMicVol, appliedLocally: false });
  }, [selfMicVol, sendControl]);

  useEffect(() => {
    sendControl({ type: "noise_suppression", mode: noiseMode, strength: noiseStrength });
  }, [noiseMode, noiseStrength, sendControl]);

  useEffect(() => {
    const syncVols = () => {
      if (isSuspended) {
        for (const p of room.remoteParticipants.values()) {
          for (const pub of p.audioTrackPublications.values()) {
            const track = pub.audioTrack as { setVolume?: (v: number) => void } | undefined;
            try {
              track?.setVolume?.(0);
            } catch {
              /* ignore */
            }
          }
        }
        return;
      }
      syncRoomRemoteAudioVolumes(room, remotePlayVolumes, remoteScreenVolumes, remoteMicVolumes);
    };
    syncVols();
    room.on(RoomEvent.TrackSubscribed, syncVols).on(RoomEvent.TrackUnmuted, syncVols);
    return () => {
      room.off(RoomEvent.TrackSubscribed, syncVols).off(RoomEvent.TrackUnmuted, syncVols);
    };
  }, [isSuspended, remoteMicVolumes, remotePlayVolumes, remoteScreenVolumes, room]);

  useEffect(() => {
    if (!socket) return;
    const onMod: ServerToClientEvents["meeting:moderated"] = (ev) => {
      if (ev.meetingId !== session.callSessionId) return;
      const myId = localParticipant.identity;
      const byMe = ev.targetIdentity === myId || ev.targetUserId === currentUserId;
      if (
        ev.action === "set_participant_mic_volume" &&
        typeof ev.volumePercent === "number" &&
        byMe
      ) {
        setSelfMicVol(clampMobileVolumePercent(ev.volumePercent));
      } else if (ev.action === "set_participant_noise_suppression" && ev.noiseSuppressionMode) {
        const nextMode = ev.noiseSuppressionMode;
        const nextStrength =
          typeof ev.noiseSuppressionStrength === "number" ? ev.noiseSuppressionStrength : undefined;
        if (byMe) {
          onChangeNoiseMode(nextMode);
          if (typeof nextStrength === "number") onChangeNoiseStrength(nextStrength);
        }
        if (ev.targetIdentity) {
          setRemoteNoiseSuppressions((prev) => ({
            ...prev,
            [ev.targetIdentity!]: {
              mode: nextMode,
              strength: nextStrength ?? prev[ev.targetIdentity!]?.strength ?? 85,
            },
          }));
        }
      } else if (ev.action === "mute_video" && byMe) {
        onDesiredVideoChange(false);
        void localParticipant.setCameraEnabled(false).catch(() => {});
      } else if (
        (ev.action === "mute_participant" && byMe) ||
        (ev.action === "mute_all" && !session.isHost && !session.isMeetingModerator)
      ) {
        onDesiredAudioChange(false);
        void localParticipant.setMicrophoneEnabled(false).catch(() => {});
      }
    };
    socket.on("meeting:moderated", onMod);
    return () => {
      socket.off("meeting:moderated", onMod);
    };
  }, [
    currentUserId,
    localParticipant,
    onChangeNoiseMode,
    onChangeNoiseStrength,
    onDesiredAudioChange,
    onDesiredVideoChange,
    session.callSessionId,
    session.isHost,
    session.isMeetingModerator,
    socket,
  ]);

  useEffect(() => {
    if (session.activeAgent?.mode !== "active_voice" || session.activeBreakoutRoomId !== null)
      return;
    const onSpeakers = (sp: Parameters<typeof readFloorSpeakers>[1]) => {
      session.handleFloorUpdate(readFloorSpeakers(room, sp), false);
    };
    const hb = setInterval(() => {
      session.handleFloorUpdate(readFloorSpeakers(room), false);
    }, 1800);
    room.on(RoomEvent.ActiveSpeakersChanged, onSpeakers);
    return () => {
      clearInterval(hb);
      room.off(RoomEvent.ActiveSpeakersChanged, onSpeakers);
    };
  }, [room, session.activeAgent?.mode, session.activeBreakoutRoomId, session.handleFloorUpdate]);

  useEffect(() => {
    const syncAgentSub = (pub: RemoteTrackPublication, part: RemoteParticipant) => {
      if (
        isAgentParticipant(part) &&
        pub.kind === Track.Kind.Audio &&
        typeof pub.setSubscribed === "function"
      ) {
        pub.setSubscribed(!session.agentVoiceMuted);
      }
    };
    const onAll = () => {
      for (const rp of room.remoteParticipants.values()) {
        for (const pub of rp.audioTrackPublications.values()) syncAgentSub(pub, rp);
      }
    };
    onAll();
    const onSub = (_t: RemoteTrack, pub: RemoteTrackPublication, part: RemoteParticipant) =>
      syncAgentSub(pub, part);
    room.on(RoomEvent.TrackSubscribed, onSub).on(RoomEvent.TrackPublished, onAll);
    return () => {
      room.off(RoomEvent.TrackSubscribed, onSub).off(RoomEvent.TrackPublished, onAll);
    };
  }, [room, session.agentVoiceMuted]);

  useEffect(
    () => attachInAppHotkeyListener(session.hotkeysConfig.inApp, () => void toggleMic()),
    [session.hotkeysConfig.inApp, toggleMic],
  );

  const sendReaction = useCallback(
    (emoji: string) => {
      const id = `${localParticipant.identity}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const senderName = localParticipant.name || callState.session.participant.displayName || "Вы";
      sendControl({ type: "reaction", id, emoji, senderName });
      session.handleIncomingReaction({
        id,
        emoji,
        senderIdentity: localParticipant.identity,
        senderName,
      });
    },
    [callState.session.participant.displayName, localParticipant, sendControl, session],
  );

  const toggleHand = useCallback(() => {
    const next = !handRaised;
    setHandRaised(next);
    sendControl({ type: "hand", raised: next });
    session.handleIncomingHand(localParticipant.identity, localParticipant.name || "Вы", next);
  }, [handRaised, localParticipant, sendControl, session]);

  const screenRef = useMemo(
    () =>
      tracks.find(
        (t): t is TrackReference =>
          isTrackReference(t) &&
          t.source === Track.Source.ScreenShare &&
          !t.publication.isMuted &&
          Boolean(t.publication.track),
      ),
    [tracks],
  );

  const bundles = useMemo<ParticipantTrackBundle[]>(() => {
    const camMap = new Map<string, TrackReference>();
    for (const t of tracks) {
      if (isTrackReference(t) && t.source === Track.Source.Camera)
        camMap.set(t.participant.identity, t);
    }
    return participants.map((p) => {
      const ref = camMap.get(p.identity);
      const isAi = isAgentParticipant(p);
      return {
        identity: p.identity,
        name:
          p.name ||
          (p.isLocal ? callState.session.participant.displayName : undefined) ||
          p.identity,
        metadata: p.metadata,
        isLocal: p.isLocal,
        cameraTrackRef: ref,
        cameraEnabled: Boolean(ref && !ref.publication.isMuted && ref.publication.track),
        micEnabled: p.isLocal ? isMicrophoneEnabled : p.isMicrophoneEnabled,
        isSpeaking: p.isSpeaking || (isAi && session.agentAudioSpeaking),
      };
    });
  }, [
    callState.session.participant.displayName,
    isMicrophoneEnabled,
    participants,
    session.agentAudioSpeaking,
    tracks,
  ]);

  const listItems = useMemo<ParticipantListItem[]>(
    () =>
      bundles.map((b) => ({
        identity: b.identity,
        name: b.name,
        metadata: b.metadata,
        isLocal: b.isLocal,
        micOn: b.micEnabled,
        camOn: b.cameraEnabled,
        isSpeaking: b.isSpeaking,
        handRaised: b.isLocal ? handRaised : Boolean(session.raisedHands[b.identity]),
      })),
    [bundles, handRaised, session.raisedHands],
  );

  const minimizedVideoSources = useMemo<MinimizedVideoSource[]>(
    () => collectMinimizedVideoSources(screenRef, bundles),
    [bundles, screenRef],
  );

  const handMap = useMemo(
    () => ({ ...session.raisedHands, [localParticipant.identity]: handRaised }),
    [handRaised, localParticipant.identity, session.raisedHands],
  );

  return {
    room,
    participantsCount: participants.length,
    isMicrophoneEnabled,
    isCameraEnabled,
    micBusy,
    handRaised,
    handMap,
    selfMicVol,
    setSelfMicVol,
    remotePlayVolumes,
    setRemotePlayVolumes,
    remoteScreenVolumes,
    setRemoteScreenVolumes,
    remoteMicVolumes,
    remoteNoiseSuppressions,
    setRemoteNoiseSuppressions,
    screenRef,
    bundles,
    listItems,
    minimizedVideoSources,
    flipCamera,
    toggleMic,
    toggleCam,
    sendReaction,
    toggleHand,
  };
}
