import type { RecordingLayout, RecordingMode } from "@lsm/shared";
import {
  AccessToken,
  EgressClient,
  EncodedFileOutput,
  EncodedFileType,
  EncodingOptionsPreset,
  RoomServiceClient,
  S3Upload,
  TrackSource,
  TrackType,
  WebhookReceiver,
} from "livekit-server-sdk";
import { env } from "../env.js";

export const EGRESS_CLIENT_REQUEST_TIMEOUT_SEC = 30;

const roomService = new RoomServiceClient(
  env.LIVEKIT_HOST,
  env.LIVEKIT_API_KEY,
  env.LIVEKIT_API_SECRET,
);
const egressClient = new EgressClient(
  env.LIVEKIT_HOST,
  env.LIVEKIT_API_KEY,
  env.LIVEKIT_API_SECRET,
  { requestTimeout: EGRESS_CLIENT_REQUEST_TIMEOUT_SEC },
);
const webhookReceiver = new WebhookReceiver(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);

/** LiveKit EgressStatus: 4=FAILED, 5=ABORTED, 6=LIMIT_REACHED. */
export function isLivekitEgressErrorStatus(
  status: number | undefined,
  error?: string | null,
): boolean {
  return Boolean(error) || status === 4 || status === 5 || status === 6;
}

export async function createLivekitParticipantToken(input: {
  roomName: string;
  identity: string;
  name: string;
  isExternal: boolean;
  isAiAgent?: boolean;
  avatarUrl?: string | null;
  canPublish?: boolean;
  canSubscribe?: boolean;
}): Promise<string> {
  const token = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
    identity: input.identity,
    name: input.name,
    ttl: "4h",
    metadata: JSON.stringify({
      isExternal: input.isExternal,
      isAiAgent: Boolean(input.isAiAgent),
      avatarUrl: input.avatarUrl ?? null,
    }),
  });
  token.addGrant({
    room: input.roomName,
    roomJoin: true,
    canPublish: input.canPublish ?? true,
    canSubscribe: input.canSubscribe ?? true,
    canPublishData: input.canPublish ?? true,
  });
  return token.toJwt();
}

function resolveEgressTemplateUrl(): string {
  if (env.EGRESS_TEMPLATE_URL) return env.EGRESS_TEMPLATE_URL.replace(/\/+$/, "");
  if (process.env.NODE_ENV === "production" && env.LIVEKIT_HOST.includes("://livekit"))
    return "http://web/egress-recorder";
  const url = new URL(env.WEB_URL);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    url.hostname = "host.docker.internal";
  url.pathname = "/egress-recorder";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/+$/, "");
}

export async function startMeetingRecording(input: {
  roomName: string;
  s3Key: string;
  mode?: RecordingMode;
  layout?: RecordingLayout;
}): Promise<{ egressId: string; layout: RecordingLayout }> {
  const mode: RecordingMode = input.mode ?? "audio_video";
  const layout: RecordingLayout = input.layout ?? "smart";
  const isAudioOnly = mode === "audio_only";
  const endpoint = env.S3_ENDPOINT.replace("localhost", "seaweedfs").replace(
    "127.0.0.1",
    "seaweedfs",
  );
  const fileOutput = new EncodedFileOutput({
    fileType: isAudioOnly ? EncodedFileType.MP3 : EncodedFileType.MP4,
    filepath: input.s3Key,
    output: {
      case: "s3",
      value: new S3Upload({
        accessKey: env.S3_ACCESS_KEY,
        secret: env.S3_SECRET_KEY,
        region: env.S3_REGION,
        bucket: env.S3_BUCKET,
        endpoint,
        forcePathStyle: true,
      }),
    },
  });
  const encodingOptions =
    env.EGRESS_VIDEO_PRESET === "1080p"
      ? EncodingOptionsPreset.H264_1080P_30
      : EncodingOptionsPreset.H264_720P_30;
  const info = await egressClient.startRoomCompositeEgress(
    input.roomName,
    { file: fileOutput },
    isAudioOnly
      ? { audioOnly: true }
      : { layout, customBaseUrl: resolveEgressTemplateUrl(), encodingOptions },
  );
  return { egressId: info.egressId, layout };
}

export const updateMeetingRecordingLayout = (egressId: string, layout: RecordingLayout) =>
  egressClient.updateLayout(egressId, layout);
export const stopMeetingRecording = async (egressId: string): Promise<void> => {
  await egressClient.stopEgress(egressId);
};
export const removeLivekitParticipant = async (
  roomName: string,
  identity: string,
): Promise<void> => {
  await roomService.removeParticipant(roomName, identity).catch(() => {});
};

export interface LivekitRoomParticipantDTO {
  identity: string;
  name: string;
  isExternal: boolean;
  isAiAgent: boolean;
  audioMuted: boolean;
  videoMuted: boolean;
  hasAudioTrack: boolean;
  hasVideoTrack: boolean;
  hasScreenShare: boolean;
  canPublish: boolean;
}

type LivekitParticipantInfo = Awaited<ReturnType<RoomServiceClient["listParticipants"]>>[number];
function mapLivekitParticipant(p: LivekitParticipantInfo): LivekitRoomParticipantDTO {
  let meta: { isExternal?: boolean; isAiAgent?: boolean } = {};
  if (p.metadata)
    try {
      meta = JSON.parse(p.metadata) as typeof meta;
    } catch {
      /* ignore */
    }
  const audio = p.tracks.filter((t) => t.type === TrackType.AUDIO);
  const video = p.tracks.filter((t) => t.type === TrackType.VIDEO);
  return {
    identity: p.identity,
    name: p.name || p.identity,
    isExternal: Boolean(meta.isExternal) || p.identity.startsWith("guest:"),
    isAiAgent: Boolean(meta.isAiAgent) || p.identity.startsWith("agent:"),
    audioMuted: audio.length === 0 || audio.every((t) => t.muted),
    videoMuted: video.length === 0 || video.every((t) => t.muted),
    hasAudioTrack: audio.length > 0,
    hasVideoTrack: video.length > 0,
    hasScreenShare: video.some((t) => t.source === TrackSource.SCREEN_SHARE),
    canPublish: p.permission?.canPublish ?? true,
  };
}

export function isLivekitRoomNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object")
    return typeof err === "string" && /room does not exist|not found/i.test(err);
  const e = err as { status?: unknown; code?: unknown; message?: unknown };
  return (
    e.status === 404 ||
    e.code === 404 ||
    e.code === "not_found" ||
    (typeof e.message === "string" && /room does not exist|not found/i.test(e.message))
  );
}

export async function listLivekitParticipantsStrict(
  roomName: string,
): Promise<{ exists: boolean; participants: LivekitRoomParticipantDTO[] }> {
  try {
    return {
      exists: true,
      participants: (await roomService.listParticipants(roomName)).map(mapLivekitParticipant),
    };
  } catch (err) {
    if (isLivekitRoomNotFoundError(err)) return { exists: false, participants: [] };
    throw err;
  }
}

export async function listLivekitParticipants(
  roomName: string,
): Promise<LivekitRoomParticipantDTO[]> {
  try {
    return (await listLivekitParticipantsStrict(roomName)).participants;
  } catch {
    return [];
  }
}

async function muteParticipantTrackType(
  roomName: string,
  identity: string,
  tracks: LivekitParticipantInfo["tracks"],
  trackType: TrackType,
): Promise<boolean> {
  let muted = false;
  for (const t of tracks) {
    if (t.type === trackType && !t.muted) {
      try {
        await roomService.mutePublishedTrack(roomName, identity, t.sid, true);
        muted = true;
      } catch {
        /* already unpublished */
      }
    }
  }
  return muted;
}

export async function muteLivekitParticipantAudio(
  roomName: string,
  identity: string,
): Promise<boolean> {
  try {
    return await muteParticipantTrackType(
      roomName,
      identity,
      (await roomService.getParticipant(roomName, identity)).tracks,
      TrackType.AUDIO,
    );
  } catch {
    return false;
  }
}

export async function muteLivekitParticipantVideo(
  roomName: string,
  identity: string,
): Promise<boolean> {
  try {
    return await muteParticipantTrackType(
      roomName,
      identity,
      (await roomService.getParticipant(roomName, identity)).tracks,
      TrackType.VIDEO,
    );
  } catch {
    return false;
  }
}

export async function updateLivekitParticipantPermissions(
  roomName: string,
  identity: string,
  permissions: { canPublish?: boolean; canPublishData?: boolean },
): Promise<boolean> {
  try {
    const cur = (await roomService.getParticipant(roomName, identity)).permission;
    await roomService.updateParticipant(roomName, identity, {
      permission: {
        canSubscribe: cur?.canSubscribe ?? true,
        canPublish: permissions.canPublish ?? cur?.canPublish ?? true,
        canPublishData: permissions.canPublishData ?? cur?.canPublishData ?? true,
        canPublishSources: cur?.canPublishSources ?? [],
        hidden: cur?.hidden ?? false,
        recorder: cur?.recorder ?? false,
        canUpdateMetadata: cur?.canUpdateMetadata ?? false,
        agent: cur?.agent ?? false,
      },
    });
    return true;
  } catch {
    return false;
  }
}

export const deleteLivekitRoom = async (roomName: string): Promise<void> => {
  await roomService.deleteRoom(roomName).catch(() => {});
};

export async function muteAllLivekitAudio(
  roomName: string,
  exceptIdentities?: string | string[],
): Promise<number> {
  const skip = new Set(
    Array.isArray(exceptIdentities)
      ? exceptIdentities.filter(Boolean)
      : exceptIdentities
        ? [exceptIdentities]
        : [],
  );
  try {
    let count = 0;
    for (const p of await roomService.listParticipants(roomName)) {
      if (
        !skip.has(p.identity) &&
        !p.identity.startsWith("agent:") &&
        (await muteParticipantTrackType(roomName, p.identity, p.tracks, TrackType.AUDIO))
      )
        count += 1;
    }
    return count;
  } catch {
    return 0;
  }
}

export interface LivekitRoomSummary {
  name: string;
  numParticipants: number;
  activeRecording: boolean;
}

export async function listLivekitRoomsStrict(): Promise<LivekitRoomSummary[]> {
  const rooms = await roomService.listRooms();
  return rooms.map((r) => ({
    name: r.name,
    numParticipants: Number(r.numParticipants ?? 0),
    activeRecording: Boolean(r.activeRecording),
  }));
}

export const receiveLivekitWebhook = (body: string, authHeader?: string) =>
  webhookReceiver.receive(body, authHeader);
