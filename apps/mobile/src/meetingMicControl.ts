import type { MediaPermissionState } from "./mediaPermissions";

export interface LocalMicPublicationLike {
  isMuted?: boolean;
  track?: {
    mediaStreamTrack?: {
      readyState?: string;
      muted?: boolean;
    };
  };
}

export interface MicErrorAdvice {
  title: string;
  body: string;
  shouldOpenSettings: boolean;
}

export function isLocalMicTrackHealthy(pub: LocalMicPublicationLike | undefined | null): boolean {
  if (!pub?.track) return false;
  if (pub.isMuted) return false;
  const mst = pub.track.mediaStreamTrack;
  if (!mst) return true;
  return mst.readyState === "live" && !mst.muted;
}

export function needsMicTrackRecreation(pub: LocalMicPublicationLike | undefined | null): boolean {
  const mst = pub?.track?.mediaStreamTrack;
  if (!mst) return false;
  return mst.readyState === "ended" || Boolean(mst.muted);
}

export function classifyMicEnableError(
  err: unknown,
  permissionState: MediaPermissionState,
): MicErrorAdvice {
  if (permissionState === "blocked") {
    return {
      title: "Нет доступа к микрофону",
      body: "Разрешите микрофон в настройках Android для LSM.Comms.",
      shouldOpenSettings: true,
    };
  }
  if (permissionState === "denied") {
    return {
      title: "Микрофон не разрешён",
      body: "Предоставьте доступ к микрофону, чтобы говорить на встрече.",
      shouldOpenSettings: true,
    };
  }
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? "");
  const lower = raw.toLowerCase();
  if (
    lower.includes("permission") ||
    lower.includes("notallowed") ||
    lower.includes("securityerror")
  ) {
    return {
      title: "Нет доступа к микрофону",
      body: "Откройте настройки приложения и разрешите доступ к микрофону.",
      shouldOpenSettings: true,
    };
  }
  if (
    lower.includes("notreadable") ||
    lower.includes("busy") ||
    lower.includes("in use") ||
    lower.includes("audio record")
  ) {
    return {
      title: "Микрофон занят",
      body: "Другое приложение или телефонный звонок использует микрофон. Попробуйте снова.",
      shouldOpenSettings: false,
    };
  }
  if (lower.includes("disconnected") || lower.includes("not connected")) {
    return {
      title: "Нет соединения с комнатой",
      body: "Дождитесь переподключения к встрече — микрофон включится автоматически.",
      shouldOpenSettings: false,
    };
  }
  return {
    title: "Не удалось включить микрофон",
    body: "Попробуйте нажать ещё раз или перезайти во встречу.",
    shouldOpenSettings: false,
  };
}
