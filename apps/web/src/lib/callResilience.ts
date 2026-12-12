import { io, type Socket } from "socket.io-client";
import {
  AudioPresets, DisconnectReason, Track, createLocalAudioTrack, createLocalVideoTrack,
  type AudioCaptureOptions, type LocalTrackPublication, type ReconnectContext, type ReconnectPolicy,
  type Room, type RoomConnectOptions, type RoomOptions, type VideoCaptureOptions,
} from "livekit-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@lsm/shared/client";
import { getDesktopBridge } from "./desktopBridge";
import type { PreJoinMediaConfig } from "./mediaStudio";
import { buildAudioCaptureOptions, DEFAULT_NOISE_SUPPRESSION, type NoiseSuppressionConfig } from "./noiseSuppression";
import { buildCameraCaptureOptions, buildCameraPublishOptions, buildScreenSharePublishOptions, DEFAULT_CAMERA_STREAM_CONFIG, DEFAULT_SCREEN_STREAM_CONFIG, type VideoStreamConfig } from "./videoStreaming";

const ACTIVE_CALL_RECOVERY_KEY = "lsm_comms_active_call_recovery_v1";
const ACTIVE_CALL_RECOVERY_TTL_MS = 2 * 60 * 60 * 1000;

export interface ActiveCallRecoveryRecord {
  kind: "direct_call" | "meeting" | "guest_meeting";
  callId?: string; meetingId: string; guestChatToken?: string; mediaConfig: PreJoinMediaConfig; savedAt: number;
}

export function saveActiveCallRecovery(record: Omit<ActiveCallRecoveryRecord, "savedAt">): void {
  if (typeof window === "undefined") return;
  try { window.sessionStorage.setItem(ACTIVE_CALL_RECOVERY_KEY, JSON.stringify({ ...record, savedAt: Date.now() } satisfies ActiveCallRecoveryRecord)); } catch { /* ignore */ }
}

export function loadActiveCallRecovery(): ActiveCallRecoveryRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_CALL_RECOVERY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveCallRecoveryRecord>;
    const validKind = parsed?.kind === "direct_call" || parsed?.kind === "meeting" || parsed?.kind === "guest_meeting";
    if (!validKind || typeof parsed.meetingId !== "string" || !parsed.meetingId || typeof parsed.savedAt !== "number" || Date.now() - parsed.savedAt > ACTIVE_CALL_RECOVERY_TTL_MS) {
      window.sessionStorage.removeItem(ACTIVE_CALL_RECOVERY_KEY); return null;
    }
    return parsed as ActiveCallRecoveryRecord;
  } catch { return null; }
}

export function clearActiveCallRecovery(): void {
  if (typeof window === "undefined") return;
  try { window.sessionStorage.removeItem(ACTIVE_CALL_RECOVERY_KEY); } catch { /* ignore */ }
}

const INTERNAL_RETRY_DELAYS_MS = [150, 400, 800, 1200, 1800, 2500, 3500, 4500, 5000, 5000, 5000, 6000] as const;

export class MobileResilientReconnectPolicy implements ReconnectPolicy {
  nextRetryDelayInMs(context: ReconnectContext): number | null {
    if (context.retryCount >= INTERNAL_RETRY_DELAYS_MS.length) return null;
    return Math.round((INTERNAL_RETRY_DELAYS_MS[context.retryCount] ?? 5000) * (0.75 + Math.random() * 0.5));
  }
}

export function createMobileRoomOptions(
  noiseSuppression: NoiseSuppressionConfig = DEFAULT_NOISE_SUPPRESSION,
  cameraStream: VideoStreamConfig = DEFAULT_CAMERA_STREAM_CONFIG,
  screenShareStream: VideoStreamConfig = DEFAULT_SCREEN_STREAM_CONFIG,
): RoomOptions {
  const camPub = buildCameraPublishOptions(cameraStream), screenPub = buildScreenSharePublishOptions(screenShareStream);
  return {
    singlePeerConnection: false, adaptiveStream: true, dynacast: true, stopLocalTrackOnUnpublish: true,
    disconnectOnPageLeave: false, reconnectPolicy: new MobileResilientReconnectPolicy(),
    audioCaptureDefaults: buildAudioCaptureOptions(noiseSuppression),
    videoCaptureDefaults: buildCameraCaptureOptions(cameraStream),
    publishDefaults: {
      audioPreset: AudioPresets.speech, dtx: true, red: true, stopMicTrackOnMute: false,
      videoCodec: camPub.videoCodec ?? "vp8", simulcast: camPub.simulcast ?? true,
      videoEncoding: camPub.videoEncoding, videoSimulcastLayers: camPub.videoSimulcastLayers,
      degradationPreference: camPub.degradationPreference, screenShareEncoding: screenPub.screenShareEncoding, screenShareSimulcastLayers: [],
    },
  };
}

export const MOBILE_CONNECT_OPTIONS: RoomConnectOptions = { autoSubscribe: true, maxRetries: 5, peerConnectionTimeout: 25_000, websocketTimeout: 20_000 };
export const OUTER_RECONNECT_DELAYS_MS = [1000, 2000, 3500, 5000, 8000, 12000, 15000] as const;
export function getOuterReconnectDelayMs(attempt: number): number {
  const base = OUTER_RECONNECT_DELAYS_MS[Math.min(Math.max(0, attempt), OUTER_RECONNECT_DELAYS_MS.length - 1)] ?? 15000;
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

export interface DisconnectClassification { fatal: boolean; duplicateIdentity: boolean; message: string | null; }
export function classifyDisconnectReason(reason: DisconnectReason | undefined, wasIntentionalLeave: boolean): DisconnectClassification {
  if (wasIntentionalLeave) return { fatal: true, duplicateIdentity: false, message: null };
  switch (reason) {
    case DisconnectReason.PARTICIPANT_REMOVED: return { fatal: true, duplicateIdentity: false, message: "Вы были удалены из встречи организатором или модератором." };
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.ROOM_CLOSED: return { fatal: true, duplicateIdentity: false, message: "Встреча завершена." };
    case DisconnectReason.DUPLICATE_IDENTITY: return { fatal: true, duplicateIdentity: true, message: "Вы подключились к этому звонку с другого устройства или вкладки." };
    default: return { fatal: false, duplicateIdentity: false, message: null };
  }
}

export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timerId: number | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = window.setTimeout(() => { const err = new Error(`Превышено время ожидания операции (${label})`); err.name = "TimeoutError"; reject(err); }, timeoutMs);
  });
  try { return await Promise.race([promise, timeoutPromise]); } finally { if (timerId !== null) window.clearTimeout(timerId); }
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const errName = (err: unknown) => (err instanceof Error ? err.name : "");
const isDeviceConstraintOrTransientError = (err: unknown) => ["OverconstrainedError", "NotFoundError", "NotReadableError", "AbortError", "TimeoutError", "TrackStartError"].includes(errName(err));
const isTransientHardwareBusyError = (err: unknown) => ["NotReadableError", "AbortError", "TrackStartError"].includes(errName(err));

function isTrackHealthy(pub: LocalTrackPublication | undefined): boolean {
  const mst = pub?.track?.mediaStreamTrack;
  return Boolean(pub && !pub.isMuted && pub.track && !pub.track.isStopped && mst && mst.readyState === "live" && mst.enabled);
}
export function isLocalAudioTrackHealthy(pub: LocalTrackPublication | undefined): boolean { return isTrackHealthy(pub); }
export function isLocalVideoTrackHealthy(pub: LocalTrackPublication | undefined): boolean { return isTrackHealthy(pub); }

async function cleanupBrokenPublication(room: Room, pub: LocalTrackPublication | undefined, timeoutMs: number): Promise<void> {
  if (!pub?.track) return;
  try { await withTimeout(room.localParticipant.unpublishTrack(pub.track, true), timeoutMs, "unpublish"); } catch { /* ignore */ }
  try { pub.track.stop(); } catch { /* ignore */ }
}

function isPubBroken(pub: LocalTrackPublication | undefined, forceRecreate: boolean | undefined, healthy: boolean): boolean {
  return Boolean(pub) && (Boolean(forceRecreate) || !pub!.track || pub!.track.isStopped || pub!.track.mediaStreamTrack?.readyState === "ended" || (!pub!.isMuted && !healthy));
}

export interface ResilientMediaResult { clearedStaleDeviceId: boolean; recreated: boolean; }

export async function enableMicrophoneResilient(
  room: Room, opts: { deviceId?: string; noiseSuppression?: NoiseSuppressionConfig; forceRecreate?: boolean; timeoutMs?: number } = {},
): Promise<ResilientMediaResult> {
  const timeoutMs = opts.timeoutMs ?? 12_000;
  let clearedStaleDeviceId = false, recreated = false;
  const existingPub = room.localParticipant.getTrackPublication(Track.Source.Microphone), existingHealthy = isLocalAudioTrackHealthy(existingPub);
  if (existingHealthy && !opts.forceRecreate) return { clearedStaleDeviceId: false, recreated: false };
  if (isPubBroken(existingPub, opts.forceRecreate, existingHealthy)) { recreated = true; await cleanupBrokenPublication(room, existingPub, 4_000); }

  const buildCaptureOpts = (deviceId?: string): AudioCaptureOptions => buildAudioCaptureOptions(opts.noiseSuppression ?? DEFAULT_NOISE_SUPPRESSION, deviceId);
  const micPubOpts = { audioPreset: AudioPresets.speech, dtx: true, red: true, stopMicTrackOnMute: false } as const;
  const attemptEnable = (deviceId?: string) => withTimeout(room.localParticipant.setMicrophoneEnabled(true, buildCaptureOpts(deviceId), micPubOpts), timeoutMs, "mic-enable");

  let lastErr: unknown = null, succeeded = false;
  try { await attemptEnable(opts.deviceId || undefined); succeeded = true; } catch (err) {
    lastErr = err;
    if (opts.deviceId && isDeviceConstraintOrTransientError(err)) {
      clearedStaleDeviceId = true;
      await cleanupBrokenPublication(room, room.localParticipant.getTrackPublication(Track.Source.Microphone), 3_000);
      try { await attemptEnable(undefined); succeeded = true; lastErr = null; } catch (fe) { lastErr = fe; }
    }
    if (!succeeded && isTransientHardwareBusyError(lastErr)) {
      await sleep(400);
      await cleanupBrokenPublication(room, room.localParticipant.getTrackPublication(Track.Source.Microphone), 3_000);
      try { await attemptEnable(clearedStaleDeviceId ? undefined : opts.deviceId || undefined); succeeded = true; lastErr = null; } catch (re) { lastErr = re; }
    }
  }

  const postPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
  if (!succeeded || !isLocalAudioTrackHealthy(postPub)) {
    if (lastErr instanceof Error && lastErr.name === "NotAllowedError") throw lastErr;
    recreated = true;
    await cleanupBrokenPublication(room, postPub, 4_000);
    const freshTrack = await withTimeout(createLocalAudioTrack(buildCaptureOpts(undefined)), timeoutMs, "mic-recreate");
    if (opts.deviceId) clearedStaleDeviceId = true;
    try { await withTimeout(room.localParticipant.publishTrack(freshTrack, { source: Track.Source.Microphone, ...micPubOpts }), timeoutMs, "mic-publish"); }
    catch (pubErr) { try { freshTrack.stop(); } catch { /* ignore */ } throw pubErr; }
  }
  return { clearedStaleDeviceId, recreated };
}

export async function disableMicrophoneResilient(room: Room, timeoutMs = 8_000): Promise<void> {
  try { await withTimeout(room.localParticipant.setMicrophoneEnabled(false), timeoutMs, "mic-disable"); }
  catch {
    const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
    if (pub?.track) { try { await pub.mute(); } catch { await cleanupBrokenPublication(room, pub, 3_000); } }
  }
}

export async function enableCameraResilient(
  room: Room, opts: { deviceId?: string; cameraStream?: VideoStreamConfig; forceRecreate?: boolean; timeoutMs?: number } = {},
): Promise<ResilientMediaResult> {
  const timeoutMs = opts.timeoutMs ?? 12_000;
  let clearedStaleDeviceId = false, recreated = false;
  const existingPub = room.localParticipant.getTrackPublication(Track.Source.Camera), existingHealthy = isLocalVideoTrackHealthy(existingPub);
  if (existingHealthy && !opts.forceRecreate) return { clearedStaleDeviceId: false, recreated: false };
  if (isPubBroken(existingPub, opts.forceRecreate, existingHealthy)) { recreated = true; await cleanupBrokenPublication(room, existingPub, 4_000); }

  const streamCfg = opts.cameraStream ?? DEFAULT_CAMERA_STREAM_CONFIG;
  const buildCaptureOpts = (deviceId?: string): VideoCaptureOptions => buildCameraCaptureOptions(streamCfg, deviceId);
  const publishOpts = buildCameraPublishOptions(streamCfg);
  const attemptEnable = (deviceId?: string, label = "cam-enable") => withTimeout(room.localParticipant.setCameraEnabled(true, buildCaptureOpts(deviceId), publishOpts), timeoutMs, label);

  let lastErr: unknown = null, succeeded = false;
  try { await attemptEnable(opts.deviceId || undefined); succeeded = true; } catch (err) {
    lastErr = err;
    if (opts.deviceId && isDeviceConstraintOrTransientError(err)) {
      clearedStaleDeviceId = true;
      await cleanupBrokenPublication(room, room.localParticipant.getTrackPublication(Track.Source.Camera), 3_000);
      try { await attemptEnable(undefined, "cam-fallback"); succeeded = true; lastErr = null; } catch (fe) { lastErr = fe; }
    }
  }

  const postPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
  if (!succeeded || !isLocalVideoTrackHealthy(postPub)) {
    if (lastErr instanceof Error && lastErr.name === "NotAllowedError") throw lastErr;
    recreated = true;
    await cleanupBrokenPublication(room, postPub, 4_000);
    const freshTrack = await withTimeout(createLocalVideoTrack(buildCaptureOpts(undefined)).catch(() => createLocalVideoTrack()), timeoutMs, "cam-recreate");
    if (opts.deviceId) clearedStaleDeviceId = true;
    try { await withTimeout(room.localParticipant.publishTrack(freshTrack, publishOpts), timeoutMs, "cam-publish"); }
    catch (pubErr) { try { freshTrack.stop(); } catch { /* ignore */ } throw pubErr; }
  }

  const rawMst = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track?.mediaStreamTrack;
  if (rawMst && "contentHint" in rawMst) { try { rawMst.contentHint = streamCfg.contentHint; } catch { /* ignore */ } }
  return { clearedStaleDeviceId, recreated };
}

export async function disableCameraResilient(room: Room, timeoutMs = 8_000): Promise<void> {
  try { await withTimeout(room.localParticipant.setCameraEnabled(false), timeoutMs, "cam-disable"); }
  catch { const pub = room.localParticipant.getTrackPublication(Track.Source.Camera); if (pub?.track) await cleanupBrokenPublication(room, pub, 3_000); }
}

export function createResilientSocket(auth: Record<string, string>): Socket<ServerToClientEvents, ClientToServerEvents> {
  const socket = io("/", { auth, reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1000, reconnectionDelayMax: 10_000, randomizationFactor: 0.4, timeout: 15_000 });
  socket.on("connect_error", (err) => {
    const msg = err?.message ?? "";
    if (msg === "Invalid token" || msg === "Unauthorized" || msg === "Invalid lobby token") { socket.io.opts.reconnection = false; socket.disconnect(); }
  });
  return socket;
}

export function attachSocketLifecycleRecovery(socket: Socket<ServerToClientEvents, ClientToServerEvents>, onForegroundOrOnline?: () => void): () => void {
  const nudge = () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (!socket.connected && socket.io.opts.reconnection !== false) { try { socket.connect(); } catch { /* ignore */ } }
    onForegroundOrOnline?.();
  };
  const handleVisibility = () => { if (document.visibilityState === "visible") nudge(); };
  window.addEventListener("online", nudge); window.addEventListener("pageshow", nudge); document.addEventListener("visibilitychange", handleVisibility);
  const netConn = (navigator as Navigator & { connection?: EventTarget }).connection;
  netConn?.addEventListener?.("change", nudge);
  const detachSystemResumed = getDesktopBridge()?.onSystemResumed?.(nudge);
  return () => {
    window.removeEventListener("online", nudge); window.removeEventListener("pageshow", nudge); document.removeEventListener("visibilitychange", handleVisibility);
    netConn?.removeEventListener?.("change", nudge); detachSystemResumed?.();
  };
}
