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

export const DEVICE_CHANGE_RETRY_DELAYS_MS = [700, 1800, 3200] as const;

export interface ResolvedAudioDevice {
  /** Concrete deviceId to pass to WebRTC/LiveKit ("" means system default). */
  deviceId: string;
  /** Human-readable label of the resolved device (or remembered label if temporarily missing). */
  label: string;
  source: "exact" | "label" | "auto-headset" | "default" | "missing-fallback";
  /** True when the preferred device matched by normalized label under a rotated deviceId. */
  reboundDeviceId: boolean;
}

const VIRTUAL_DEVICE_IDS = new Set(["", "default", "communications"]);

const DEFAULT_LABEL_PREFIX_RE =
  /^(?:default|communications|по умолчанию|устройство связи|связь)\s*[-—:]\s*/i;

const BLUETOOTH_HEADSET_RE =
  /(?:\b(?:bluetooth|airpods\d*|galaxy\s*buds\d*|freebuds\d*|earbuds\d*|buds\d*|hands[- ]?free|handsfree|hfp|a2dp|bt|wh-\d+|wf-\d+|jabra|soundcore|beats|bose|sennheiser|jbl|marshall|shokz|aftershokz|sony\s+(?:wh|wf|wi|linkbuds))\b|головной\s+телефон)/i;

const WIRED_HEADSET_RE =
  /(?:\b(?:wired\s*(?:headset|headphone|earphone)|usb\s*(?:headset|headphone|audio)|headset\s+earpiece)\b|проводн\S*\s+(?:гарнитур|наушник))/i;

const GENERIC_HEADSET_RE = /(?:headset|headphone|earphone|наушник|гарнитур)/i;

const BUILTIN_PHONE_OR_SPEAKER_RE =
  /(?:\b(?:speakerphone|built-?in|internal|phone\s+speaker|mic\s+array)\b|встроенн\S*|динамик\s+телефона)/i;

function isVirtualDefaultDeviceId(deviceId: string | null | undefined): boolean {
  return VIRTUAL_DEVICE_IDS.has((deviceId ?? "").trim().toLowerCase());
}

export function normalizeDeviceLabel(label: string | null | undefined): string {
  if (!label) return "";
  return label.trim().replace(DEFAULT_LABEL_PREFIX_RE, "").replace(/\s+/g, " ").toLowerCase();
}

export function getHeadsetPriorityScore(label: string | null | undefined): number {
  const normalized = normalizeDeviceLabel(label);
  if (!normalized) return 0;
  if (BLUETOOTH_HEADSET_RE.test(normalized)) return 3;
  if (WIRED_HEADSET_RE.test(normalized)) return 2;
  if (GENERIC_HEADSET_RE.test(normalized)) return 1;
  if (BUILTIN_PHONE_OR_SPEAKER_RE.test(normalized)) return 0;
  return 0;
}

export function isHeadsetDevice(
  device: Pick<MediaDeviceInfo, "deviceId" | "label"> | null | undefined,
): boolean {
  if (!device) return false;
  return getHeadsetPriorityScore(device.label) > 0;
}

export function isMobileAudioEnvironment(
  nav: Pick<Navigator, "userAgent"> | undefined = typeof navigator !== "undefined"
    ? navigator
    : undefined,
  win: { matchMedia?: (query: string) => { matches: boolean } } | undefined = typeof window !==
  "undefined"
    ? window
    : undefined,
): boolean {
  const ua = nav?.userAgent ?? "";
  if (/android|iphone|ipad|ipod|mobile|iemobile|opera mini/i.test(ua)) return true;
  try {
    if (win?.matchMedia?.("(pointer: coarse)").matches) return true;
  } catch {
    /* ignore */
  }
  return false;
}

export function findPreferredHeadsetDevice(
  devices: readonly MediaDeviceInfo[],
): MediaDeviceInfo | null {
  let best: MediaDeviceInfo | null = null;
  let bestScore = 0;

  for (const dev of devices) {
    if (isVirtualDefaultDeviceId(dev.deviceId)) continue;
    const score = getHeadsetPriorityScore(dev.label);
    if (score > bestScore) {
      bestScore = score;
      best = dev;
    }
  }
  return best;
}

export function detectNewlyConnectedHeadset(
  prevDevices: readonly MediaDeviceInfo[],
  nextDevices: readonly MediaDeviceInfo[],
): MediaDeviceInfo | null {
  const prevIds = new Set<string>();
  const prevLabels = new Set<string>();
  for (const dev of prevDevices) {
    if (!isVirtualDefaultDeviceId(dev.deviceId)) prevIds.add(dev.deviceId);
    const norm = normalizeDeviceLabel(dev.label);
    if (norm) prevLabels.add(norm);
  }

  let best: MediaDeviceInfo | null = null;
  let bestScore = 0;
  for (const dev of nextDevices) {
    if (isVirtualDefaultDeviceId(dev.deviceId)) continue;
    const score = getHeadsetPriorityScore(dev.label);
    if (score <= 0) continue;
    const norm = normalizeDeviceLabel(dev.label);
    if (prevIds.has(dev.deviceId) || (norm && prevLabels.has(norm))) continue;
    if (score > bestScore) {
      bestScore = score;
      best = dev;
    }
  }
  return best;
}

export function resolveAudioDeviceSelection(params: {
  devices: readonly MediaDeviceInfo[];
  preferredDeviceId: string;
  preferredDeviceLabel?: string;
  autoPreferHeadset: boolean;
}): ResolvedAudioDevice {
  const { devices, preferredDeviceId, preferredDeviceLabel = "", autoPreferHeadset } = params;
  const trimmedId = preferredDeviceId.trim();
  const trimmedLabel = preferredDeviceLabel.trim();

  if (trimmedId) {
    const exact = devices.find((d) => d.deviceId === trimmedId);
    if (exact) {
      return {
        deviceId: exact.deviceId,
        label: exact.label?.trim() || trimmedLabel,
        source: "exact",
        reboundDeviceId: false,
      };
    }

    const wantedNorm = normalizeDeviceLabel(trimmedLabel);
    if (wantedNorm) {
      const byLabel = devices.find(
        (d) =>
          !isVirtualDefaultDeviceId(d.deviceId) && normalizeDeviceLabel(d.label) === wantedNorm,
      );
      if (byLabel) {
        return {
          deviceId: byLabel.deviceId,
          label: byLabel.label?.trim() || trimmedLabel,
          source: "label",
          reboundDeviceId: byLabel.deviceId !== trimmedId,
        };
      }
    }

    return {
      deviceId: "",
      label: trimmedLabel,
      source: "missing-fallback",
      reboundDeviceId: false,
    };
  }

  if (autoPreferHeadset) {
    const headset = findPreferredHeadsetDevice(devices);
    if (headset) {
      return {
        deviceId: headset.deviceId,
        label: headset.label?.trim() || "",
        source: "auto-headset",
        reboundDeviceId: false,
      };
    }
  }

  return {
    deviceId: "",
    label: "",
    source: "default",
    reboundDeviceId: false,
  };
}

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
      return "Аудиоустройство ввода не найдено. Проверьте подключение микрофона или гарнитуры.";
    case "unavailable":
      return "Браузер не поддерживает выбор аудиоустройств на этой странице.";
    default:
      return "Не удалось запросить доступ к аудиоустройствам.";
  }
}
