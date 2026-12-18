import type {
  AgentMode,
  AgentSessionStatus,
  JoinMeetingResponse,
  UserRole,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { getDesktopBridge } from "../../lib/desktopBridge";
import type { AudioLevelState, PreJoinMediaConfig } from "../../lib/mediaStudio";
import type { CallToastItem } from "../CallReactionsLayer";

export function useIsDesktopCall(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 640px)").matches : true,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 640px)");
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}

export const CONTROL_DATA_TOPIC = "lsm.room.control";
export const MINI_METER_INDICES = [1, 4, 7, 10] as const;
export const IDLE_AUDIO_LEVEL: AudioLevelState = {
  level: 0,
  bars: Array.from({ length: 12 }, () => 0),
  isSpeaking: false,
};

export type ReconnectPhase =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "offline"
  | "disconnected"
  | "duplicate"
  | "ended";
export type OpenPopover =
  | null
  | "reactions"
  | "mic"
  | "camera"
  | "screen"
  | "layout"
  | "more"
  | "leave";
export type RightPanel = null | "chat" | "participants" | "plushkin" | "breakouts";
export type ActiveAgentState = {
  sessionId: string;
  agentId: string;
  displayName: string;
  mode: AgentMode;
  status: AgentSessionStatus;
  detail?: string | null;
} | null;
export type PushToastFn = (
  toast: Omit<CallToastItem, "id"> & { id?: string },
  durationMs?: number,
) => void;

export interface MeetingRoomProps {
  session: JoinMeetingResponse;
  userToken: string | null;
  userRole?: UserRole;
  initialMediaConfig?: PreJoinMediaConfig;
  directCallId?: string | null;
  directCallRinging?: boolean;
  canMinimize?: boolean;
  isMinimized?: boolean;
  isHeld?: boolean;
  onMinimize?: () => void;
  onExpand?: () => void;
  desktopHeaderSlot?: HTMLElement | null;
  mobileHeaderSlot?: HTMLElement | null;
  onSessionRefreshed?: (session: JoinMeetingResponse, directCallStatus?: string) => void;
  onCallEndedRemotely?: (reasonMessage?: string) => void;
  onBreakoutRoomChange?: (roomName: string | null) => void;
  onLeave: () => void;
}

export function formatMediaError(kind: "mic" | "camera" | "screen", err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err);
  if (kind === "screen")
    return name === "NotAllowedError"
      ? getDesktopBridge()?.isDesktop
        ? "Доступ к показу экрана отклонён. Если вы не нажимали «Отмена», откройте «Настройки → Уведомления → Запись экрана», обновите разрешение в ОС и перезапустите LSM.Comms."
        : "Доступ к показу экрана отклонен. Если вы не нажимали «Отмена», проверьте разрешение «Запись экрана» для браузера в настройках ОС."
      : `Не удалось запустить показ экрана (${name || "error"}): ${msg}`;
  if (kind === "camera") {
    if (name === "NotAllowedError")
      return "Нет доступа к камере. Разрешите использование камеры в адресной строке браузера.";
    if (name === "NotFoundError") return "Камера не найдена на этом устройстве.";
    if (name === "NotReadableError")
      return "Камера занята другим приложением или вкладкой браузера.";
    return `Ошибка камеры (${name || "error"}): ${msg}`;
  }
  if (name === "NotAllowedError")
    return "Нет доступа к микрофону. Разрешите использование микрофона в браузере.";
  if (name === "NotFoundError") return "Микрофон не найден на этом устройстве.";
  if (name === "NotReadableError" || name === "AbortError" || name === "TrackStartError")
    return "Микрофон временно занят системой (например, после звонка или блокировки экрана). Нажмите «Повторить».";
  if (name === "TimeoutError")
    return "Браузер слишком долго отвечает на запрос микрофона. Нажмите «Повторить».";
  return `Ошибка микрофона (${name || "error"}): ${msg}`;
}

export function parseParticipantMeta(
  identity: string,
  metadata?: string,
): { avatarUrl: string | null; isAiAgent: boolean; isExternal: boolean } {
  let parsed: { avatarUrl?: unknown; isAiAgent?: boolean; isExternal?: boolean } = {};
  if (metadata) {
    try {
      parsed = JSON.parse(metadata) as typeof parsed;
    } catch {
      /* ignore */
    }
  }
  return {
    avatarUrl:
      typeof parsed.avatarUrl === "string" && parsed.avatarUrl.trim() ? parsed.avatarUrl : null,
    isAiAgent: identity.startsWith("agent:") || Boolean(parsed.isAiAgent),
    isExternal: identity.startsWith("guest:") || Boolean(parsed.isExternal),
  };
}
