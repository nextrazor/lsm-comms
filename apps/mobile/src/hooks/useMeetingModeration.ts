import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "react-native";
import { mobileApi } from "../api";
import { playToneProfile } from "../soundEffects";
import type {
  CallInviteDTO,
  LobbyRequestDTO,
  ModerateMeetingInput,
  PublicUser,
  ServerToClientEvents,
} from "../types";
import type { MeetingModalType, MeetingToastInput } from "./useMeetingSession";

export function useMeetingModeration({
  serverUrl,
  token,
  currentUserId,
  callSessionId,
  allowExternalGuests,
  initialLobbyEnabled,
  initialRecordingId,
  initialRecordingMode,
  initialRecordingLayout,
  defaultRecordingLayout,
  activeModal,
  activeModalRef,
  canModerateRef,
  openOnlyModal,
  onShowToastRef,
}: {
  serverUrl: string;
  token: string;
  currentUserId: string;
  callSessionId: string;
  allowExternalGuests: boolean;
  initialLobbyEnabled: boolean;
  initialRecordingId: string | null;
  initialRecordingMode: "audio_video" | "audio_only" | null;
  initialRecordingLayout: "smart" | "speaker" | null;
  defaultRecordingLayout?: "smart" | "speaker" | null;
  activeModal: MeetingModalType | null;
  activeModalRef: { current: MeetingModalType | null };
  canModerateRef: { current: boolean };
  openOnlyModal: (next: MeetingModalType | null) => void;
  onShowToastRef: { current?: (toast: MeetingToastInput) => void };
}) {
  const [recordingActive, setRecordingActive] = useState(Boolean(initialRecordingId));
  const recordingActiveRef = useRef(recordingActive);
  recordingActiveRef.current = recordingActive;
  const [recordingMode, setRecordingMode] = useState<"audio_video" | "audio_only" | null>(
    initialRecordingMode,
  );
  const [recordingLayout, setRecordingLayout] = useState<"smart" | "speaker" | null>(
    initialRecordingLayout,
  );
  const [recordingBusy, setRecordingBusy] = useState(false);

  const [lobbyEnabled, setLobbyEnabled] = useState(initialLobbyEnabled);
  const [lobbyToggleBusy, setLobbyToggleBusy] = useState(false);
  const [lobbyRequests, setLobbyRequests] = useState<LobbyRequestDTO[]>([]);
  const [lobbyBusyId, setLobbyBusyId] = useState<string | null>(null);

  const [inviteQuery, setInviteQuery] = useState("");
  const [inviteUsers, setInviteUsers] = useState<PublicUser[]>([]);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [callInvites, setCallInvites] = useState<CallInviteDTO[]>([]);
  const wasInviteOpenRef = useRef(false);

  useEffect(() => {
    setRecordingActive(Boolean(initialRecordingId));
    setRecordingMode(initialRecordingMode);
    setRecordingLayout(initialRecordingLayout);
  }, [initialRecordingId, initialRecordingLayout, initialRecordingMode]);

  useEffect(() => setLobbyEnabled(initialLobbyEnabled), [initialLobbyEnabled]);

  const refreshInvites = useCallback(() => {
    void mobileApi
      .listCallInvites(serverUrl, token, callSessionId)
      .then((r) => setCallInvites(r.invites))
      .catch(() => undefined);
  }, [callSessionId, serverUrl, token]);

  const refreshLobbyRequests = useCallback(() => {
    if (!token || !canModerateRef.current) return;
    void mobileApi
      .listLobbyRequests(serverUrl, token, callSessionId)
      .then((res) => setLobbyRequests(res.requests.filter((r) => r.status === "waiting")))
      .catch(() => undefined);
  }, [callSessionId, canModerateRef, serverUrl, token]);

  useEffect(() => {
    if (activeModal !== "invite") {
      wasInviteOpenRef.current = false;
      return;
    }
    const isInitial = !wasInviteOpenRef.current;
    wasInviteOpenRef.current = true;
    if (isInitial) refreshInvites();
    let active = true;
    setInviteLoading(true);
    const timer = setTimeout(
      () => {
        mobileApi
          .listUsers(serverUrl, token, inviteQuery.trim() || undefined)
          .then((res) => {
            if (active) {
              setInviteUsers(
                res.users.filter(
                  (u) =>
                    u.id !== currentUserId &&
                    u.role !== "ai_agent" &&
                    (allowExternalGuests || u.role !== "guest"),
                ),
              );
            }
          })
          .catch(() => {
            // Keep cached list
          })
          .finally(() => {
            if (active) setInviteLoading(false);
          });
      },
      isInitial ? 0 : 300,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    activeModal,
    allowExternalGuests,
    currentUserId,
    inviteQuery,
    refreshInvites,
    serverUrl,
    token,
  ]);

  const alertOnError = useCallback(
    async (title: string, fallback: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (err) {
        Alert.alert(title, err instanceof Error ? err.message : fallback);
      }
    },
    [],
  );

  const runRecording = useCallback(
    async (errMsg: string, fn: () => Promise<void>) => {
      if (recordingBusy) return;
      setRecordingBusy(true);
      openOnlyModal(null);
      await alertOnError("Запись встречи", errMsg, fn);
      setRecordingBusy(false);
    },
    [alertOnError, openOnlyModal, recordingBusy],
  );

  const handleStartRecording = useCallback(
    (mode: "audio_video" | "audio_only", layout?: "smart" | "speaker") =>
      runRecording("Не удалось запустить запись", async () => {
        const effLayout = layout ?? defaultRecordingLayout ?? "smart";
        await mobileApi.startRecording(
          serverUrl,
          token,
          callSessionId,
          mode,
          mode === "audio_video" ? effLayout : undefined,
        );
        setRecordingActive(true);
        setRecordingMode(mode);
        setRecordingLayout(mode === "audio_video" ? effLayout : null);
        void playToneProfile("recording");
      }),
    [callSessionId, defaultRecordingLayout, runRecording, serverUrl, token],
  );

  const handleSwitchRecordingLayout = useCallback(
    (layout: "smart" | "speaker") =>
      runRecording("Не удалось переключить раскладку", async () => {
        await mobileApi.updateRecordingLayout(serverUrl, token, callSessionId, layout);
        setRecordingLayout(layout);
      }),
    [callSessionId, runRecording, serverUrl, token],
  );

  const handleStopRecording = useCallback(
    () =>
      runRecording("Не удалось остановить запись", async () => {
        await mobileApi.stopRecording(serverUrl, token, callSessionId);
        setRecordingActive(false);
        setRecordingMode(null);
        setRecordingLayout(null);
        void playToneProfile("recording_stop");
      }),
    [callSessionId, runRecording, serverUrl, token],
  );

  const handleCallColleague = useCallback(
    (targetUserId: string, withVideo = true) =>
      alertOnError("Приглашение в созвон", "Не удалось позвонить", async () => {
        const res = await mobileApi.inviteToCall(
          serverUrl,
          token,
          callSessionId,
          [targetUserId],
          withVideo,
        );
        if (res.invites.length === 0) return;
        setCallInvites((prev) => {
          const byId = new Map(prev.map((i) => [i.id, i] as const));
          for (const inv of res.invites) byId.set(inv.id, inv);
          return Array.from(byId.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        });
      }),
    [alertOnError, callSessionId, serverUrl, token],
  );

  const handleCancelInvite = useCallback(
    (inviteId: string) =>
      alertOnError("Приглашение в созвон", "Не удалось отменить", async () => {
        const res = await mobileApi.cancelCallInvite(serverUrl, token, callSessionId, inviteId);
        setCallInvites((prev) =>
          prev.map((i) => (i.id === inviteId ? (res.invite ?? { ...i, status: "cancelled" }) : i)),
        );
      }),
    [alertOnError, callSessionId, serverUrl, token],
  );

  const handleLobbyAction = useCallback(
    async (requestId: string, admit: boolean) => {
      setLobbyBusyId(requestId);
      await alertOnError("Зал ожидания", "Ошибка ответа лобби", async () => {
        if (admit) await mobileApi.admitLobbyRequest(serverUrl, token, callSessionId, requestId);
        else await mobileApi.rejectLobbyRequest(serverUrl, token, callSessionId, requestId);
        setLobbyRequests((prev) => prev.filter((r) => r.id !== requestId));
      });
      setLobbyBusyId(null);
    },
    [alertOnError, callSessionId, serverUrl, token],
  );

  const handleToggleLobby = useCallback(
    async (enabled: boolean) => {
      if (lobbyToggleBusy) return;
      setLobbyToggleBusy(true);
      await alertOnError("Зал ожидания", "Ошибка настройки лобби", async () => {
        await mobileApi.updateMeeting(serverUrl, token, callSessionId, { lobbyEnabled: enabled });
        setLobbyEnabled(enabled);
        onShowToastRef.current?.({
          title: enabled ? "Зал ожидания включён" : "Зал ожидания отключён",
          kind: "info",
        });
      });
      setLobbyToggleBusy(false);
    },
    [alertOnError, callSessionId, lobbyToggleBusy, onShowToastRef, serverUrl, token],
  );

  const handleModerate = useCallback(
    (body: ModerateMeetingInput) =>
      alertOnError("Модерация", "Не удалось применить действие", () =>
        mobileApi.moderateMeeting(serverUrl, token, callSessionId, body),
      ),
    [alertOnError, callSessionId, serverUrl, token],
  );

  const onSocketRecording = useCallback(
    (ev: Parameters<ServerToClientEvents["meeting:recording"]>[0]) => {
      if (ev.meetingId !== callSessionId) return;
      const wasActive = recordingActiveRef.current;
      const active = ev.status === "active";
      setRecordingActive(active);
      setRecordingMode(active ? (ev.mode ?? "audio_video") : null);
      setRecordingLayout(
        active && (ev.mode ?? "audio_video") === "audio_video" ? (ev.layout ?? "smart") : null,
      );
      if (active && !wasActive) {
        void playToneProfile("recording");
        onShowToastRef.current?.({
          title: ev.mode === "audio_only" ? "Запись аудио начата" : "Запись встречи начата",
          kind: "info",
        });
      } else if (!active && wasActive) {
        void playToneProfile("recording_stop");
        onShowToastRef.current?.({ title: "Запись встречи остановлена", kind: "info" });
      }
      if (active && activeModalRef.current === "recording") openOnlyModal(null);
    },
    [activeModalRef, callSessionId, onShowToastRef, openOnlyModal],
  );

  const onSocketLobbyRequest = useCallback(
    (req: Parameters<ServerToClientEvents["meeting:lobby_request"]>[0]) => {
      if (req.meetingId !== callSessionId || !canModerateRef.current) return;
      void playToneProfile("lobby");
      setLobbyRequests((prev) => (prev.some((r) => r.id === req.id) ? prev : [...prev, req]));
      onShowToastRef.current?.({
        title: "Запрос на вход в лобби",
        body: `${req.displayName} ожидает допуска во встречу`,
        kind: "warning",
      });
    },
    [callSessionId, canModerateRef, onShowToastRef],
  );

  const onSocketLobbyResolved = useCallback(
    (ev: { meetingId: string; requestId: string }) => {
      if (ev.meetingId === callSessionId) {
        setLobbyRequests((prev) => prev.filter((r) => r.id !== ev.requestId));
      }
    },
    [callSessionId],
  );

  const onSocketInviteUpdated = useCallback(
    (payload: Parameters<ServerToClientEvents["call:invite_updated"]>[0]) => {
      if (payload.callSessionId !== callSessionId) return;
      const u = payload.invite;
      let changed = false;
      setCallInvites((prev) => {
        const existing = prev.find((i) => i.id === u.id);
        if (!existing || existing.status !== u.status) changed = true;
        return existing ? prev.map((i) => (i.id === u.id ? u : i)) : [u, ...prev];
      });
      if (changed && u.inviterId === currentUserId) {
        const msgMap: Record<
          string,
          { title: string; suffix: string; kind: "success" | "warning" }
        > = {
          accepted: { title: "Приглашение принято", suffix: "подключается", kind: "success" },
          declined: { title: "Приглашение отклонено", suffix: "отклонил(а)", kind: "warning" },
          missed: { title: "Нет ответа", suffix: "не ответил(а)", kind: "warning" },
        };
        const info = msgMap[u.status];
        if (info) {
          onShowToastRef.current?.({
            title: info.title,
            body: `${u.inviteeName} ${info.suffix}`,
            kind: info.kind,
          });
        }
      }
    },
    [callSessionId, currentUserId, onShowToastRef],
  );

  const ringingInvites = useMemo(
    () => callInvites.filter((i) => i.status === "ringing"),
    [callInvites],
  );
  const latestInviteByUser = useMemo(() => {
    const map = new Map<string, CallInviteDTO>();
    for (const inv of callInvites) {
      const existing = map.get(inv.inviteeId);
      if (!existing || inv.createdAt > existing.createdAt) map.set(inv.inviteeId, inv);
    }
    return map;
  }, [callInvites]);

  return {
    recordingActive,
    recordingMode,
    recordingLayout,
    recordingBusy,
    lobbyEnabled,
    setLobbyEnabled,
    lobbyToggleBusy,
    lobbyRequests,
    lobbyBusyId,
    inviteQuery,
    setInviteQuery,
    inviteUsers,
    inviteLoading,
    ringingInvites,
    latestInviteByUser,
    refreshInvites,
    refreshLobbyRequests,
    handleStartRecording,
    handleSwitchRecordingLayout,
    handleStopRecording,
    handleCallColleague,
    handleCancelInvite,
    handleAdmitLobby: (id: string) => handleLobbyAction(id, true),
    handleRejectLobby: (id: string) => handleLobbyAction(id, false),
    handleToggleLobby,
    handleModerate,
    onSocketRecording,
    onSocketLobbyRequest,
    onSocketLobbyResolved,
    onSocketInviteUpdated,
  };
}
