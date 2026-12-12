import type { LocalAudioTrack } from "livekit-client";
import { type MutableRefObject, useEffect, useMemo } from "react";
import { DEFAULT_NOISE_SUPPRESSION, type NoiseSuppressionConfig } from "../../lib/mediaPrefs";
import type { NoiseSuppressionManager } from "../../lib/noiseSuppression";

interface UseLocalMicNoiseEffectParams {
  noiseManagerRef: MutableRefObject<NoiseSuppressionManager | null>;
  noiseSeqRef: MutableRefObject<number>;
  localMicAudioTrack: LocalAudioTrack | undefined;
  isMicrophoneEnabled: boolean;
  noiseSuppression: NoiseSuppressionConfig | undefined;
  activeMicVolumePercent: number;
  setNoiseBusy: (busy: boolean) => void;
  setNoiseWarning: (warning: string | null) => void;
  setProcessedMicTrack: (track: MediaStreamTrack | null) => void;
}

export function useLocalMicNoiseEffect({
  noiseManagerRef,
  noiseSeqRef,
  localMicAudioTrack,
  isMicrophoneEnabled,
  noiseSuppression,
  activeMicVolumePercent,
  setNoiseBusy,
  setNoiseWarning,
  setProcessedMicTrack,
}: UseLocalMicNoiseEffectParams): void {
  const rawNoiseConfig = noiseSuppression ?? DEFAULT_NOISE_SUPPRESSION;
  const activeNoiseConfig = useMemo(
    () => ({ mode: rawNoiseConfig.mode, strength: rawNoiseConfig.strength }),
    [rawNoiseConfig.mode, rawNoiseConfig.strength],
  );

  useEffect(() => {
    const mgr = noiseManagerRef.current;
    if (!mgr) return;
    if (!localMicAudioTrack || !isMicrophoneEnabled) {
      setNoiseBusy(false);
      setProcessedMicTrack(null);
      void mgr.dispose();
      return;
    }
    if (
      activeNoiseConfig.mode !== "enhanced" &&
      mgr.updateVolumeFast(localMicAudioTrack, activeMicVolumePercent)
    ) {
      setProcessedMicTrack(localMicAudioTrack.mediaStreamTrack);
      return;
    }
    const seq = ++noiseSeqRef.current;
    let cancelled = false;
    void (async () => {
      if (activeNoiseConfig.mode === "enhanced") setNoiseBusy(true);
      const res = await mgr.apply(localMicAudioTrack, activeNoiseConfig, activeMicVolumePercent);
      if (cancelled || seq !== noiseSeqRef.current) return;
      setNoiseWarning(res.warning);
      setProcessedMicTrack(localMicAudioTrack.mediaStreamTrack);
      setNoiseBusy(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    activeMicVolumePercent,
    activeNoiseConfig,
    isMicrophoneEnabled,
    localMicAudioTrack,
    noiseManagerRef,
    noiseSeqRef,
    setNoiseBusy,
    setNoiseWarning,
    setProcessedMicTrack,
  ]);
}
