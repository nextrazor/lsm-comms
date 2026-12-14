export interface PartitionedMediaDevices {
  audioInputs: MediaDeviceInfo[];
  videoInputs: MediaDeviceInfo[];
  audioOutputs: MediaDeviceInfo[];
  /**
   * True when the browser returned audio device placeholders without labels/IDs
   * (e.g. before microphone permission is granted), which hides secondary devices
   * such as Bluetooth headphones on Windows/Chrome/Edge.
   */
  needsAudioPermission: boolean;
}

export type AudioPermissionResult =
  | { ok: true }
  | { ok: false; reason: "denied" | "not-found" | "insecure" | "unavailable" | "error" };

export const DEVICE_CHANGE_RETRY_DELAYS_MS = [700, 1800] as const;

export function partitionMediaDevices(
  rawList: readonly MediaDeviceInfo[],
): PartitionedMediaDevices {
  const audioInputs: MediaDeviceInfo[] = [];
  const videoInputs: MediaDeviceInfo[] = [];
  const audioOutputs: MediaDeviceInfo[] = [];
  const seen = new Set<string>();

  let rawAudioInputCount = 0;
  let labeledAudioInputCount = 0;
  let rawAudioOutputCount = 0;
  let labeledAudioOutputCount = 0;

  for (const dev of rawList) {
    const hasLabel = Boolean(dev.label?.trim());
    if (dev.kind === "audioinput") {
      rawAudioInputCount += 1;
      if (hasLabel) labeledAudioInputCount += 1;
    } else if (dev.kind === "audiooutput") {
      rawAudioOutputCount += 1;
      if (hasLabel) labeledAudioOutputCount += 1;
    }

    // Skip empty-deviceId placeholders emitted before media permission is granted;
    // they collide with the explicit "" ("По умолчанию") option in <select>.
    if (!dev.deviceId) continue;
    const dedupeKey = `${dev.kind}:${dev.deviceId}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    if (dev.kind === "audioinput") audioInputs.push(dev);
    else if (dev.kind === "videoinput") videoInputs.push(dev);
    else if (dev.kind === "audiooutput") audioOutputs.push(dev);
  }

  const hasAnyLabeledAudio = labeledAudioInputCount > 0 || labeledAudioOutputCount > 0;
  const hasAnyRawAudio = rawAudioInputCount > 0 || rawAudioOutputCount > 0;
  const needsAudioPermission = hasAnyRawAudio && !hasAnyLabeledAudio;

  return {
    audioInputs,
    videoInputs,
    audioOutputs,
    needsAudioPermission,
  };
}

export async function requestAudioDevicePermission(
  mediaDevices: Pick<MediaDevices, "getUserMedia"> | undefined = typeof navigator !== "undefined"
    ? navigator.mediaDevices
    : undefined,
  isSecureContext = typeof window !== "undefined" ? window.isSecureContext : true,
): Promise<AudioPermissionResult> {
  if (!isSecureContext) return { ok: false, reason: "insecure" };
  if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") {
    return { ok: false, reason: "unavailable" };
  }
  let stream: MediaStream | null = null;
  try {
    stream = await mediaDevices.getUserMedia({ audio: true });
    return { ok: true };
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (
      name === "NotAllowedError" ||
      name === "PermissionDeniedError" ||
      name === "SecurityError"
    ) {
      return { ok: false, reason: "denied" };
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return { ok: false, reason: "not-found" };
    }
    return { ok: false, reason: "error" };
  } finally {
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      }
    }
  }
}

export function formatAudioPermissionError(
  reason: Extract<AudioPermissionResult, { ok: false }>["reason"],
): string {
  switch (reason) {
    case "insecure":
      return "Откройте сайт по HTTPS, чтобы браузер увидел микрофоны и Bluetooth-наушники.";
    case "denied":
      return "Доступ к микрофону запрещён. Разрешите его в настройках сайта в браузере и обновите список.";
    case "not-found":
      return "Аудиоустройство ввода не найдено. Проверьте подключение гарнитуры в Windows.";
    case "unavailable":
      return "Браузер не поддерживает выбор аудиоустройств на этой странице.";
    default:
      return "Не удалось запросить доступ к аудиоустройствам.";
  }
}
