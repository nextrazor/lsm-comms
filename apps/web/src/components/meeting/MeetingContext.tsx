import type { TrackReferenceOrPlaceholder } from "@livekit/components-react";
import type {
  BreakoutHelpRequestDTO,
  CallInviteDTO,
  LobbyRequestDTO,
  MeetingParticipantDTO,
  RecordingLayout,
  RecordingMode,
} from "@lsm/shared/client";
import type {
  ConnectionState,
  LocalAudioTrack,
  LocalVideoTrack,
  Participant,
} from "livekit-client";
import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  createContext,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
  useContext,
} from "react";
import type { NoiseSuppressionConfig } from "../../lib/mediaPrefs";
import type { PreJoinMediaConfig } from "../../lib/mediaStudio";
import type { RemoteMicVolumeInfo } from "../../lib/participantAudioVolume";
import type { ScreenWakeLockState } from "../../lib/screenWakeLock";
import type { VideoGridLayout } from "../../lib/videoGridLayout";
import type { ResolvedVideoStreamProfile } from "../../lib/videoStreaming";
import type { CallToastItem, FloatingReactionItem } from "../CallReactionsLayer";
import type { MeetingRoomProps, OpenPopover, ReconnectPhase, RightPanel } from "./meetingTypes";
import type { useBreakoutSession } from "./useBreakoutSession";
import type { usePlushkinSession } from "./usePlushkinSession";
import type { useWhiteboardSession } from "./useWhiteboardSession";

export interface MeetingRoomContextValue {
  outerProps: MeetingRoomProps;
  connectionState: ConnectionState;
  participants: Participant[];
  meetingParticipants: MeetingParticipantDTO[];
  meetingTitle: string;
  callStartedAt: number;
  isEmployee: boolean;
  isHost: boolean;
  canManageAgent: boolean;
  canModerateMeeting: boolean;
  remoteHumanParticipantsCount: number;
  userToken: string | null;
  canPlayAudio: boolean;
  startAudioProps: ButtonHTMLAttributes<HTMLButtonElement>;
  isMicrophoneEnabled: boolean;
  isCameraEnabled: boolean;
  isScreenShareEnabled: boolean;
  localCamVideoTrack?: LocalVideoTrack;
  localScreenVideoTrack?: LocalVideoTrack;
  localScreenAudioTrack?: LocalAudioTrack;
  micStreamTrack: MediaStreamTrack | null;
  mediaConfig: PreJoinMediaConfig;
  onModalConfigChange: (next: PreJoinMediaConfig) => void;
  micBusy: boolean;
  camBusy: boolean;
  screenBusy: boolean;
  effectBusy: boolean;
  noiseBusy: boolean;
  noiseWarning: string | null;
  camStreamBusy: boolean;
  screenStreamBusy: boolean;
  streamWarning: string | null;
  resolvedScreenProfile: ResolvedVideoStreamProfile;
  micRecoveryPrompt: boolean;
  clearActionError: () => void;
  openPopover: OpenPopover;
  setOpenPopover: Dispatch<SetStateAction<OpenPopover>>;
  showFullCallEmojiPicker: boolean;
  setShowFullCallEmojiPicker: Dispatch<SetStateAction<boolean>>;
  bottomBarRef: RefObject<HTMLDivElement | null>;
  handRaised: boolean;
  raisedHands: Set<string>;
  toggleMic: () => void;
  micHotkeyLabel: string | null;
  handleRestartMic: () => void;
  toggleCamera: () => void;
  toggleScreenShare: () => void;
  toggleRaiseHand: () => void;
  sendReaction: (emoji: string) => void;
  handleLeaveClick: () => void;
  viewMode: "grid" | "speaker";
  setViewMode: (m: "grid" | "speaker") => void;
  mediaModalOpen: boolean;
  setMediaModalOpen: Dispatch<SetStateAction<boolean>>;
  inviteModalOpen: boolean;
  setInviteModalOpen: Dispatch<SetStateAction<boolean>>;
  ringingInvites: CallInviteDTO[];
  handleCancelCallInvite: (id: string) => void;
  rightPanel: RightPanel;
  setRightPanel: Dispatch<SetStateAction<RightPanel>>;
  unreadChatCount: number;
  floatingReactions: FloatingReactionItem[];
  recentReactions: Record<string, string>;
  clownTarget: { identity: string; name: string } | null;
  activeScreenTrack: Extract<
    TrackReferenceOrPlaceholder,
    { publication: NonNullable<unknown> }
  > | null;
  speakerTrack: TrackReferenceOrPlaceholder | null;
  otherCameraTracks: TrackReferenceOrPlaceholder[];
  cameraTracks: TrackReferenceOrPlaceholder[];
  visibleCameraTracks: TrackReferenceOrPlaceholder[];
  videoGridContainerRef: MutableRefObject<HTMLDivElement | null>;
  gridLayout: VideoGridLayout | null;
  gridTileStyle?: CSSProperties;
  isCompactGridTile: boolean;
  totalPages: number;
  safePage: number;
  setPage: Dispatch<SetStateAction<number>>;
  reconnectPhase: ReconnectPhase;
  reconnectAttempt: number;
  reconnectMessage: string | null;
  reconnectBusy: boolean;
  onManualReconnect: () => void;
  wakeLock: ScreenWakeLockState;
  toasts: CallToastItem[];
  dismissToast: (id: string) => void;
  actionError: string | null;
  copied: boolean;
  onCopyInviteLink: () => void;
  recordingActive: boolean;
  recordingMode: RecordingMode | null;
  recordingLayout: RecordingLayout | null;
  recordingBusy: boolean;
  onStartRecording: (mode: RecordingMode, layout?: RecordingLayout) => void;
  onChangeRecordingLayout: (layout: RecordingLayout) => void;
  onStopRecording: () => void;
  lobbyEnabled: boolean;
  lobbyBusy: boolean;
  onToggleLobby: () => void;
  lobbyRequests: LobbyRequestDTO[];
  resolvingLobbyId: string | null;
  onAdmitGuest: (id: string) => void;
  onRejectGuest: (id: string) => void;
  breakout: ReturnType<typeof useBreakoutSession>;
  activeRoomHasOpenHelp: boolean;
  showBreakoutButton: boolean;
  isBreakoutActive: boolean;
  openHelpRequests: BreakoutHelpRequestDTO[];
  plushkin: ReturnType<typeof usePlushkinSession>;
  aiActive: boolean;
  localParticipantVolumes: Record<string, number>;
  onChangeLocalParticipantVolume: (id: string, v: number) => void;
  localScreenShareVolumes: Record<string, number>;
  onChangeLocalScreenShareVolume: (id: string, v: number) => void;
  participantHasScreenAudio: (participant: Participant) => boolean;
  activeMicVolumePercent: number;
  activeScreenShareAudioVolumePercent: number;
  updateAudioVolConfig: (
    field: "micVolumePercent" | "screenShareAudioVolumePercent",
    val: number,
  ) => void;
  lastNonZeroSelfScreenVolRef: MutableRefObject<number>;
  lastNonZeroScreenVolRef: MutableRefObject<Record<string, number>>;
  canModerateParticipant: (participant: Participant) => boolean;
  canModerateVolumeForParticipant: (participant: Participant) => boolean;
  remoteMicVolumes: Record<string, RemoteMicVolumeInfo>;
  onRemoteMicVolumeReceived: (id: string, info: RemoteMicVolumeInfo) => void;
  remoteNoiseSuppressions: Record<string, NoiseSuppressionConfig>;
  onRemoteNoiseSuppressionReceived: (id: string, cfg: NoiseSuppressionConfig) => void;
  handleModerateParticipantMicVolume: (id: string, v: number, immediate?: boolean) => void;
  handleModerateParticipantNoiseSuppression: (
    id: string,
    cfg: NoiseSuppressionConfig,
    immediate?: boolean,
  ) => void;
  adminAllMicVolume: number;
  setAdminAllMicVolume: Dispatch<SetStateAction<number>>;
  adminAllMicVolumeBusy: boolean;
  handleModerateAllMicVolume: (v: number) => void;
  moderatingIdentity: string | null;
  muteAllBusy: boolean;
  handleMuteAll: () => void;
  handleModerateParticipant: (
    id: string,
    name: string,
    action: "mute_participant" | "mute_video" | "kick_participant",
  ) => void;
  handleToggleParticipantRole: (
    uid: string,
    name: string,
    nextRole: "moderator" | "participant",
  ) => void;
  whiteboard: ReturnType<typeof useWhiteboardSession>;
}

export const MeetingRoomContext = createContext<MeetingRoomContextValue | null>(null);

export function useMeetingCtx(): MeetingRoomContextValue {
  const ctx = useContext(MeetingRoomContext);
  if (!ctx) throw new Error("useMeetingCtx must be used inside MeetingRoomContext.Provider");
  return ctx;
}
