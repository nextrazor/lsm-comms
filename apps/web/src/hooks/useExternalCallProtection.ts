import type { ExternalCallHoldReason, ExternalCallHoldState } from "@lsm/shared/client";
import { ConnectionState, type Room, RoomEvent } from "livekit-client";
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";

const MUTE_HOLD_DEBOUNCE_MS = 1200;

export function useExternalCallProtection(opts: {
  room: Room;
  micStreamTrack: MediaStreamTrack | null | undefined;
  desiredMicRef: MutableRefObject<boolean>;
  leavingRef: MutableRefObject<boolean>;
  switchingRoomRef: MutableRefObject<boolean>;
  isHeld?: boolean;
  onSuspendForHold?: () => unknown;
  onResumeFromHold?: () => unknown;
  onRecoverMedia: (reason: string, forceRecreate?: boolean) => unknown;
  onEnsureKeepAlive?: () => unknown;
}) {
  const {
    room,
    micStreamTrack,
    desiredMicRef,
    leavingRef,
    switchingRoomRef,
    isHeld = false,
    onSuspendForHold,
    onResumeFromHold,
    onRecoverMedia,
    onEnsureKeepAlive,
  } = opts;

  const [externalHold, setExternalHold] = useState<ExternalCallHoldState>({
    active: false,
    reason: null,
  });
  const [resuming, setResuming] = useState(false);
  const externalHoldRef = useRef(externalHold);
  externalHoldRef.current = externalHold;
  const onRecoverMediaRef = useRef(onRecoverMedia);
  onRecoverMediaRef.current = onRecoverMedia;
  const onEnsureKeepAliveRef = useRef(onEnsureKeepAlive);
  onEnsureKeepAliveRef.current = onEnsureKeepAlive;
  const onSuspendForHoldRef = useRef(onSuspendForHold);
  onSuspendForHoldRef.current = onSuspendForHold;
  const onResumeFromHoldRef = useRef(onResumeFromHold);
  onResumeFromHoldRef.current = onResumeFromHold;
  const prevHeldRef = useRef(isHeld);
  const isHeldRef = useRef(isHeld);
  isHeldRef.current = isHeld;

  useEffect(() => {
    const wasHeld = prevHeldRef.current;
    prevHeldRef.current = isHeld;
    if (!wasHeld && isHeld) {
      void Promise.resolve(onSuspendForHoldRef.current?.()).catch(() => {});
    } else if (wasHeld && !isHeld) {
      void room.startAudio().catch(() => {});
      void Promise.resolve(onEnsureKeepAliveRef.current?.()).catch(() => {});
      void Promise.resolve(onResumeFromHoldRef.current?.()).catch(() => {});
    }
  }, [isHeld, room]);

  const markHold = useCallback(
    (reason: ExternalCallHoldReason) => {
      if (leavingRef.current || switchingRoomRef.current || isHeldRef.current) return;
      setExternalHold((prev) =>
        prev.active && prev.reason === reason ? prev : { active: true, reason },
      );
    },
    [leavingRef, switchingRoomRef],
  );

  const clearHold = useCallback(() => {
    setExternalHold((prev) => (prev.active ? { active: false, reason: null } : prev));
  }, []);

  const resumeFromExternalHold = useCallback(async () => {
    if (leavingRef.current || isHeldRef.current) return;
    setResuming(true);
    try {
      await room.startAudio().catch(() => {});
      await Promise.resolve(onEnsureKeepAliveRef.current?.()).catch(() => {});
      await Promise.resolve(onRecoverMediaRef.current("external-call-resume", true)).catch(
        () => {},
      );
      clearHold();
    } finally {
      setResuming(false);
    }
  }, [clearHold, leavingRef, room]);

  useEffect(() => {
    if (isHeld) {
      clearHold();
      return;
    }
    const onAudioPlaybackChanged = () => {
      if (leavingRef.current || isHeldRef.current) return;
      if (room.state === ConnectionState.Connected && !room.canPlaybackAudio) {
        markHold("audio_playback_blocked");
      } else if (
        room.canPlaybackAudio &&
        externalHoldRef.current.reason === "audio_playback_blocked"
      ) {
        clearHold();
      }
    };
    room.on(RoomEvent.AudioPlaybackStatusChanged, onAudioPlaybackChanged);
    return () => {
      room.off(RoomEvent.AudioPlaybackStatusChanged, onAudioPlaybackChanged);
    };
  }, [clearHold, isHeld, leavingRef, markHold, room]);

  useEffect(() => {
    if (!micStreamTrack || isHeld) return;
    let muteTimer: number | null = null;
    const clearMuteTimer = () => {
      if (muteTimer !== null) {
        window.clearTimeout(muteTimer);
        muteTimer = null;
      }
    };
    const onMute = () => {
      if (leavingRef.current || switchingRoomRef.current || !desiredMicRef.current) return;
      clearMuteTimer();
      muteTimer = window.setTimeout(() => {
        muteTimer = null;
        if (
          !leavingRef.current &&
          !switchingRoomRef.current &&
          !isHeldRef.current &&
          desiredMicRef.current &&
          room.state === ConnectionState.Connected &&
          (micStreamTrack.muted || micStreamTrack.readyState === "ended")
        ) {
          markHold("track_interrupted");
          if (document.visibilityState === "visible") {
            void Promise.resolve(onRecoverMediaRef.current("track-muted", true)).catch(() => {});
          }
        }
      }, MUTE_HOLD_DEBOUNCE_MS);
    };
    const onEnded = () => {
      clearMuteTimer();
      if (
        !leavingRef.current &&
        !switchingRoomRef.current &&
        !isHeldRef.current &&
        desiredMicRef.current &&
        room.state === ConnectionState.Connected
      ) {
        markHold("track_interrupted");
        if (document.visibilityState === "visible") {
          void Promise.resolve(onRecoverMediaRef.current("track-ended", true)).catch(() => {});
        }
      }
    };
    const onUnmute = () => {
      clearMuteTimer();
      if (externalHoldRef.current.active) {
        void resumeFromExternalHold();
      }
    };
    micStreamTrack.addEventListener("mute", onMute);
    micStreamTrack.addEventListener("ended", onEnded);
    micStreamTrack.addEventListener("unmute", onUnmute);
    return () => {
      clearMuteTimer();
      micStreamTrack.removeEventListener("mute", onMute);
      micStreamTrack.removeEventListener("ended", onEnded);
      micStreamTrack.removeEventListener("unmute", onUnmute);
    };
  }, [
    desiredMicRef,
    isHeld,
    leavingRef,
    markHold,
    micStreamTrack,
    resumeFromExternalHold,
    room,
    switchingRoomRef,
  ]);

  useEffect(() => {
    if (isHeld) return;
    let resumeTimer: number | null = null;
    const tryAutoResume = () => {
      if (
        document.visibilityState !== "visible" ||
        !externalHoldRef.current.active ||
        leavingRef.current ||
        isHeldRef.current
      ) {
        return;
      }
      if (resumeTimer !== null) window.clearTimeout(resumeTimer);
      resumeTimer = window.setTimeout(() => {
        resumeTimer = null;
        if (externalHoldRef.current.active && !leavingRef.current && !isHeldRef.current) {
          void resumeFromExternalHold();
        }
      }, 450);
    };
    document.addEventListener("visibilitychange", tryAutoResume);
    window.addEventListener("focus", tryAutoResume);
    window.addEventListener("pageshow", tryAutoResume);
    return () => {
      if (resumeTimer !== null) window.clearTimeout(resumeTimer);
      document.removeEventListener("visibilitychange", tryAutoResume);
      window.removeEventListener("focus", tryAutoResume);
      window.removeEventListener("pageshow", tryAutoResume);
    };
  }, [isHeld, leavingRef, resumeFromExternalHold]);

  return {
    externalHold,
    resumingExternalHold: resuming,
    resumeFromExternalHold,
  };
}
