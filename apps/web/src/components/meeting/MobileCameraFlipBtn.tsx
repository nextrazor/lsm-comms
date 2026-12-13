import { SwitchCamera } from "lucide-react";
import { useRef, useState } from "react";
import { useMeetingCtx } from "./MeetingContext";

export function MobileCameraFlipBtn() {
  const c = useMeetingCtx();
  const [busy, setBusy] = useState(false);
  const facingRef = useRef<"user" | "environment">("user");

  if (!c.isCameraEnabled) return null;

  const handleFlip = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (busy || c.camBusy) return;
    setBusy(true);
    try {
      const devices = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
      const cams = devices.filter((d) => d.kind === "videoinput" && d.deviceId);
      if (cams.length >= 2) {
        const curIdx = cams.findIndex((d) => d.deviceId === c.mediaConfig.videoInputDeviceId);
        const nextCam = cams[(curIdx + 1) % cams.length];
        if (nextCam) {
          c.onModalConfigChange({ ...c.mediaConfig, videoInputDeviceId: nextCam.deviceId });
          return;
        }
      }
      const nextFacing = facingRef.current === "user" ? "environment" : "user";
      facingRef.current = nextFacing;
      await c.localCamVideoTrack?.restartTrack({ facingMode: nextFacing });
    } catch {
      /* ignore device flip error on single-camera desktop emulators */
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      data-testid="mobile-flip-camera-btn"
      disabled={busy || c.camBusy}
      onClick={(e) => void handleFlip(e)}
      title="Переключить камеру"
      aria-label="Переключить фронтальную и тыльную камеру"
      className="absolute right-0 top-0 z-30 flex h-11 w-11 items-center justify-center p-2 transition active:scale-90 disabled:opacity-45 cursor-pointer group"
    >
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white/95 ring-1 ring-white/25 backdrop-blur-md transition group-hover:bg-black/80">
        <SwitchCamera className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
      </span>
    </button>
  );
}
