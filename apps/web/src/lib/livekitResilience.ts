import {
  type AudioCaptureOptions,
  AudioPresets,
  createLocalAudioTrack,
  createLocalVideoTrack,
  DisconnectReason,
  type LocalTrackPublication,
  type ReconnectContext,
  type ReconnectPolicy,
  type Room,
  type RoomConnectOptions,
  type RoomOptions,
  Track,
  type VideoCaptureOptions,
} from "livekit-client";
import { DEFAULT_NOISE_SUPPRESSION, type NoiseSuppressionConfig } from "./mediaPrefs";
import { buildAudioCaptureOptions } from "./noiseSuppression";
import {
  buildCameraCaptureOptions,
  buildCameraPublishOptions,
  buildScreenSharePublishOptions,
  DEFAULT_CAMERA_STREAM_CONFIG,
  DEFAULT_SCREEN_STREAM_CONFIG,
  type VideoStreamConfig,
} from "./videoStreaming";

const INTERNAL_RETRY_DELAYS_MS = [
  150, 400, 800, 1200, 1800, 2500, 3500, 4500, 5000, 5000, 5000, 6000,
] as const;

export class MobileResilientReconnectPolicy implements ReconnectPolicy {
  nextRetryDelayInMs(context: ReconnectContext): number | null {
    if (context.retryCount >= INTERNAL_RETRY_DELAYS_MS.length) return null;
    return Math.round(
      (INTERNAL_RETRY_DELAYS_MS[context.retryCount] ?? 5000) * (0.75 + Math.random() * 0.5),
    );
  }
}

export function createMobileRoomOptions(
  noiseSuppression: NoiseSuppressionConfig = DEFAULT_NOISE_SUPPRESSION,
  cameraStream: VideoStreamConfig = DEFAULT_CAMERA_STREAM_CONFIG,
  screenShareStream: VideoStreamConfig = DEFAULT_SCREEN_STREAM_CONFIG,
): RoomOptions {
  const camPub = buildCameraPublishOptions(cameraStream);
  const screenPub = buildScreenSharePublishOptions(screenShareStream);
  return {
    singlePeerConnection: false,
    adaptiveStream: true,
    dynacast: true,
    stopLocalTrackOnUnpublish: true,
    disconnectOnPageLeave: false,
    reconnectPolicy: new MobileResilientReconnectPolicy(),
    audioCaptureDefaults: buildAudioCaptureOptions(noiseSuppression),
    videoCaptureDefaults: buildCameraCaptureOptions(cameraStream),
    publishDefaults: {
      audioPreset: AudioPresets.speech,
      dtx: true,
      red: true,
      stopMicTrackOnMute: false,
      videoCodec: camPub.videoCodec ?? "vp8",
      simulcast: camPub.simulcast ?? true,
      videoEncoding: camPub.videoEncoding,
      videoSimulcastLayers: camPub.videoSimulcastLayers,
      degradationPreference: camPub.degradationPreference,
      screenShareEncoding: screenPub.screenShareEncoding,
      screenShareSimulcastLayers: [],
    },
  };
}

export const MOBILE_CONNECT_OPTIONS: RoomConnectOptions = {
  autoSubscribe: true,
  maxRetries: 5,
  peerConnectionTimeout: 25_000,
  websocketTimeout: 20_000,
};
export const OUTER_RECONNECT_DELAYS_MS = [1000, 2000, 3500, 5000, 8000, 12000, 15000] as const;
export function getOuterReconnectDelayMs(attempt: number): number {
  const base =
    OUTER_RECONNECT_DELAYS_MS[
      Math.min(Math.max(0, attempt), OUTER_RECONNECT_DELAYS_MS.length - 1)
    ] ?? 15000;
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

export interface DisconnectClassification {
  fatal: boolean;
  duplicateIdentity: boolean;
  message: string | null;
}
export function classifyDisconnectReason(
  reason: DisconnectReason | undefined,
  wasIntentionalLeave: boolean,
): DisconnectClassification {
  if (wasIntentionalLeave) return { fatal: true, duplicateIdentity: false, message: null };
  switch (reason) {
    case DisconnectReason.PARTICIPANT_REMOVED:
      return {
        fatal: true,
        duplicateIdentity: false,
        message: "Вы были удалены из встречи организатором или модератором.",
      };
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.ROOM_CLOSED:
      return { fatal: true, duplicateIdentity: false, message: "Встреча завершена." };
    case DisconnectReason.DUPLICATE_IDENTITY:
      return {
        fatal: true,
        duplicateIdentity: true,
        message: "Вы подключились к этому звонку с другого устройства или вкладки.",
      };
    default:
      return { fatal: false, duplicateIdentity: false, message: null };
  }
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timerId: number | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = window.setTimeout(() => {
      const err = new Error(`Превышено время ожидания операции (${label})`);
      err.name = "TimeoutError";
      reject(err);
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timerId !== null) window.clearTimeout(timerId);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const errName = (err: unknown) => (err instanceof Error ? err.name : "");
const isDeviceConstraintOrTransientError = (err: unknown) =>
  [
    "OverconstrainedError",
    "NotFoundError",
    "NotReadableError",
    "AbortError",
    "TimeoutError",
    "TrackStartError",
  ].includes(errName(err));
const isTransientHardwareBusyError = (err: unknown) =>
  ["NotReadableError", "AbortError", "TrackStartError", "TimeoutError"].includes(errName(err));

function isTrackHealthy(pub: LocalTrackPublication | undefined): boolean {
  const mst = pub?.track?.mediaStreamTrack;
  return Boolean(
    pub &&
      !pub.isMuted &&
      pub.track &&
      !pub.track.isStopped &&
      mst &&
      mst.readyState === "live" &&
      mst.enabled,
  );
}
export function isLocalAudioTrackHealthy(pub: LocalTrackPublication | undefined): boolean {
  return isTrackHealthy(pub);
}
export function isLocalVideoTrackHealthy(pub: LocalTrackPublication | undefined): boolean {
  return isTrackHealthy(pub);
}

async function cleanupBrokenPublication(
  room: Room,
  pub: LocalTrackPublication | undefined,
  timeoutMs: number,
): Promise<void> {
  if (!pub?.track) return;
  try {
    await withTimeout(
      room.localParticipant.unpublishTrack(pub.track, true),
      timeoutMs,
      "unpublish",
    );
  } catch {
    /* ignore */
  }
  try {
    pub.track.stop();
  } catch {
    /* ignore */
  }
}

function isPubBroken(
  pub: LocalTrackPublication | undefined,
  forceRecreate: boolean | undefined,
  healthy: boolean,
): boolean {
  return (
    Boolean(pub) &&
    (Boolean(forceRecreate) ||
      !pub!.track ||
      pub!.track.isStopped ||
      pub!.track.mediaStreamTrack?.readyState === "ended" ||
      (!pub!.isMuted && !healthy))
  );
}

export interface ResilientMediaResult {
  clearedStaleDeviceId: boolean;
  usedFallbackDevice: boolean;
  recreated: boolean;
}

async function recoverTrack<TTrack extends { stop: () => void }>(
  room: Room,
  source: Track.Source,
  isHealthy: (p: LocalTrackPublication | undefined) => boolean,
  forceRecreate: boolean | undefined,
  preferredDeviceId: string | undefined,
  enableWithDevice: (deviceId: string | undefined, label?: string) => Promise<unknown>,
  retryBusy: boolean,
  preserveDevicePreference: boolean,
  createFreshTrack: () => Promise<TTrack>,
  publishFreshTrack: (track: TTrack) => Promise<unknown>,
): Promise<ResilientMediaResult> {
  let clearedStaleDeviceId = false;
  let usedFallbackDevice = false;
  let recreated = false;
  const existingPub = room.localParticipant.getTrackPublication(source);
  const existingHealthy = isHealthy(existingPub);
  if (existingHealthy && !forceRecreate) {
    return { clearedStaleDeviceId: false, usedFallbackDevice: false, recreated: false };
  }
  if (isPubBroken(existingPub, forceRecreate, existingHealthy)) {
    recreated = true;
    await cleanupBrokenPublication(room, existingPub, 4_000);
  }

  let lastErr: unknown = null;
  let succeeded = false;
  try {
    await enableWithDevice(preferredDeviceId || undefined);
    succeeded = true;
  } catch (err) {
    lastErr = err;
    // Retry the preferred device first on transient hardware-busy errors (e.g. phone call
    // interruption releasing Bluetooth SCO or microphone hardware) before falling back.
    if (retryBusy && isTransientHardwareBusyError(err)) {
      await sleep(450);
      await cleanupBrokenPublication(
        room,
        room.localParticipant.getTrackPublication(source),
        3_000,
      );
      try {
        await enableWithDevice(preferredDeviceId || undefined, "retry-preferred");
        succeeded = true;
        lastErr = null;
      } catch (re) {
        lastErr = re;
      }
    }
    if (!succeeded && preferredDeviceId && isDeviceConstraintOrTransientError(lastErr)) {
      usedFallbackDevice = true;
      if (!preserveDevicePreference && !isTransientHardwareBusyError(lastErr)) {
        clearedStaleDeviceId = true;
      }
      await cleanupBrokenPublication(
        room,
        room.localParticipant.getTrackPublication(source),
        3_000,
      );
      try {
        await enableWithDevice(undefined, "fallback");
        succeeded = true;
        lastErr = null;
      } catch (fe) {
        lastErr = fe;
      }
    }
    if (retryBusy && !succeeded && isTransientHardwareBusyError(lastErr)) {
      await sleep(450);
      await cleanupBrokenPublication(
        room,
        room.localParticipant.getTrackPublication(source),
        3_000,
      );
      try {
        await enableWithDevice(undefined, "retry-fallback");
        succeeded = true;
        lastErr = null;
      } catch (re) {
        lastErr = re;
      }
    }
  }

  const postPub = room.localParticipant.getTrackPublication(source);
  if (!succeeded || !isHealthy(postPub)) {
    if (lastErr instanceof Error && lastErr.name === "NotAllowedError") throw lastErr;
    recreated = true;
    await cleanupBrokenPublication(room, postPub, 4_000);
    const freshTrack = await createFreshTrack();
    if (preferredDeviceId) {
      usedFallbackDevice = true;
      if (!preserveDevicePreference && !isTransientHardwareBusyError(lastErr)) {
        clearedStaleDeviceId = true;
      }
    }
    try {
      await publishFreshTrack(freshTrack);
    } catch (pubErr) {
      try {
        freshTrack.stop();
      } catch {
        /* ignore */
      }
      throw pubErr;
    }
  }
  return { clearedStaleDeviceId, usedFallbackDevice, recreated };
}

export async function enableMicrophoneResilient(
  room: Room,
  opts: {
    deviceId?: string;
    noiseSuppression?: NoiseSuppressionConfig;
    forceRecreate?: boolean;
    preserveDevicePreference?: boolean;
    timeoutMs?: number;
  } = {},
): Promise<ResilientMediaResult> {
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const buildCaptureOpts = (deviceId?: string): AudioCaptureOptions =>
    buildAudioCaptureOptions(opts.noiseSuppression ?? DEFAULT_NOISE_SUPPRESSION, deviceId);
  const micPubOpts = {
    audioPreset: AudioPresets.speech,
    dtx: true,
    red: true,
    stopMicTrackOnMute: false,
  } as const;
  return recoverTrack(
    room,
    Track.Source.Microphone,
    isLocalAudioTrackHealthy,
    opts.forceRecreate,
    opts.deviceId,
    (deviceId) =>
      withTimeout(
        room.localParticipant.setMicrophoneEnabled(true, buildCaptureOpts(deviceId), micPubOpts),
        timeoutMs,
        "mic-enable",
      ),
    true,
    opts.preserveDevicePreference ?? true,
    () =>
      withTimeout(createLocalAudioTrack(buildCaptureOpts(undefined)), timeoutMs, "mic-recreate"),
    (t) =>
      withTimeout(
        room.localParticipant.publishTrack(t, { source: Track.Source.Microphone, ...micPubOpts }),
        timeoutMs,
        "mic-publish",
      ),
  );
}

export async function disableMicrophoneResilient(room: Room, timeoutMs = 8_000): Promise<void> {
  try {
    await withTimeout(room.localParticipant.setMicrophoneEnabled(false), timeoutMs, "mic-disable");
  } catch {
    const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
    if (pub?.track) {
      try {
        await pub.mute();
      } catch {
        await cleanupBrokenPublication(room, pub, 3_000);
      }
    }
  }
}

export async function enableCameraResilient(
  room: Room,
  opts: {
    deviceId?: string;
    cameraStream?: VideoStreamConfig;
    forceRecreate?: boolean;
    timeoutMs?: number;
  } = {},
): Promise<ResilientMediaResult> {
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const streamCfg = opts.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG;
  const buildCaptureOpts = (deviceId?: string): VideoCaptureOptions =>
    buildCameraCaptureOptions(streamCfg, deviceId);
  const publishOpts = buildCameraPublishOptions(streamCfg);
  const res = await recoverTrack(
    room,
    Track.Source.Camera,
    isLocalVideoTrackHealthy,
    opts.forceRecreate,
    opts.deviceId,
    (deviceId, label = "cam-enable") =>
      withTimeout(
        room.localParticipant.setCameraEnabled(true, buildCaptureOpts(deviceId), publishOpts),
        timeoutMs,
        label,
      ),
    false,
    false,
    () =>
      withTimeout(
        createLocalVideoTrack(buildCaptureOpts(undefined)).catch(() => createLocalVideoTrack()),
        timeoutMs,
        "cam-recreate",
      ),
    (t) =>
      withTimeout(room.localParticipant.publishTrack(t, publishOpts), timeoutMs, "cam-publish"),
  );
  const rawMst = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track
    ?.mediaStreamTrack;
  if (rawMst && "contentHint" in rawMst) {
    try {
      rawMst.contentHint = streamCfg.contentHint;
    } catch {
      /* ignore */
    }
  }
  return res;
}

export async function disableCameraResilient(room: Room, timeoutMs = 8_000): Promise<void> {
  try {
    await withTimeout(room.localParticipant.setCameraEnabled(false), timeoutMs, "cam-disable");
  } catch {
    const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
    if (pub?.track) await cleanupBrokenPublication(room, pub, 3_000);
  }
}
