import type { ExternalCallHoldState } from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  setNativeTelecomHold,
  startNativeTelecomCall,
  stopNativeTelecomCall,
  subscribeNativeCallInterruptions,
} from "../nativeCallInterruption";
import type { MeetingToastInput } from "./useMeetingSession";

export function useMobileExternalCallHold(opts: {
  enabled: boolean;
  callId: string;
  title: string;
  onRecoverAudioSession: () => Promise<void>;
  onShowToast?: (toast: MeetingToastInput) => void;
}) {
  const { enabled, callId, title, onRecoverAudioSession, onShowToast } = opts;
  const [externalHold, setExternalHold] = useState<ExternalCallHoldState>({
    active: false,
    reason: null,
  });
  const [resuming, setResuming] = useState(false);

  const externalHoldRef = useRef(externalHold);
  externalHoldRef.current = externalHold;
  const onRecoverRef = useRef(onRecoverAudioSession);
  onRecoverRef.current = onRecoverAudioSession;
  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  useEffect(() => {
    if (!enabled) {
      setExternalHold({ active: false, reason: null });
      return;
    }
    void startNativeTelecomCall(callId, title);
    return () => {
      void stopNativeTelecomCall();
    };
  }, [callId, enabled, title]);

  useEffect(() => {
    if (!enabled) return;
    return subscribeNativeCallInterruptions((event) => {
      if (event.state === "interrupted") {
        setExternalHold((prev) =>
          prev.active && prev.reason === event.reason
            ? prev
            : { active: true, reason: event.reason },
        );
      } else {
        const wasHeld = externalHoldRef.current.active;
        setExternalHold({ active: false, reason: null });
        void onRecoverRef.current().catch(() => {});
        if (wasHeld) {
          onShowToastRef.current?.({
            title: "Вы вернулись в конференцию",
            body: "Аудиосвязь и микрофон восстановлены",
            kind: "success",
          });
        }
      }
    });
  }, [enabled]);

  const resumeFromExternalHold = useCallback(async () => {
    setResuming(true);
    try {
      await setNativeTelecomHold(false).catch(() => {});
      await onRecoverRef.current().catch(() => {});
      setExternalHold({ active: false, reason: null });
    } finally {
      setResuming(false);
    }
  }, []);

  return {
    externalHold,
    resumingExternalHold: resuming,
    resumeFromExternalHold,
  };
}
