let callAudioActive = false;
let nativeCallTonePlayer: ((profile: string) => boolean) | null = null;

export function isMobileCallAudioActive(): boolean {
  return callAudioActive;
}

export function setMobileCallAudioActive(active: boolean): void {
  callAudioActive = active;
}

export function registerNativeCallTonePlayer(player: (profile: string) => boolean): void {
  nativeCallTonePlayer = player;
}

export function playRegisteredCallTone(profile: string): boolean {
  if (!nativeCallTonePlayer) return false;
  try {
    return nativeCallTonePlayer(profile);
  } catch {
    return false;
  }
}
