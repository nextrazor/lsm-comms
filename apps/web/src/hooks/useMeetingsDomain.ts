import type {
  CallStatus,
  ChatMessageDTO,
  JoinMeetingResponse,
  MeetingRecurrenceRule,
  MeetingSummary,
  RecordingDTO,
} from "@lsm/shared/client";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import type { WorkspaceToastItem } from "../components/WorkspaceToastStack";
import { type PreJoinMediaConfig, saveMediaConfig } from "../lib/mediaPrefs";

export interface ActiveCallState {
  session: JoinMeetingResponse;
  mediaConfig: PreJoinMediaConfig;
  directCallId?: string;
  directCallRinging?: boolean;
}

export interface PreJoinMeetingTarget {
  id: string;
  title: string;
  inviteSlug: string;
  lobbyEnabled: boolean;
  status?: CallStatus;
  scheduledAt?: string | null;
  durationMinutes?: number;
  timezone?: string;
  recurrence?: MeetingRecurrenceRule | null;
}

export function useMeetingsDomain(opts: {
  token: string | null;
  effectiveNav: string;
  activeCall: ActiveCallState | null;
  setActiveCall: Dispatch<SetStateAction<ActiveCallState | null>>;
  setIsCallMinimized: Dispatch<SetStateAction<boolean>>;
  setActiveNav: (
    nav: "chats" | "contacts" | "meetings" | "calendar" | "mail" | "whiteboards" | "admin",
  ) => void;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
  pushToast: (t: Omit<WorkspaceToastItem, "id"> & { id?: string }) => string;
  onCalendarRefreshNeeded?: MutableRefObject<(() => void) | null>;
}) {
  const {
    token,
    effectiveNav,
    activeCall,
    setActiveCall,
    setIsCallMinimized,
    setActiveNav,
    setWorkspaceError,
    pushToast,
    onCalendarRefreshNeeded,
  } = opts;
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const meetingsRef = useRef(meetings);
  meetingsRef.current = meetings;
  const [selectedMeeting, setSelectedMeeting] = useState<MeetingSummary | null>(null);
  const [startingInstantMeeting, setStartingInstantMeeting] = useState(false);
  const [preJoinMeeting, setPreJoinMeeting] = useState<PreJoinMeetingTarget | null>(null);
  const [joiningMeeting, setJoiningMeeting] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [recordings, setRecordings] = useState<RecordingDTO[]>([]);
  const [recordingsError, setRecordingsError] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<ChatMessageDTO[]>([]);
  const [transcriptsError, setTranscriptsError] = useState<string | null>(null);
  const [dashboardTab, setDashboardTab] = useState<
    "chat" | "recordings" | "transcripts" | "whiteboards"
  >("chat");
  const pendingDashboardTabRef = useRef<
    "chat" | "recordings" | "transcripts" | "whiteboards" | null
  >(null);
  const recordingsReqRef = useRef(0);
  const transcriptsReqRef = useRef(0);

  const refreshMeetings = useCallback(async (authToken: string) => {
    try {
      const res = await api.listMeetings(authToken);
      setMeetings(res.meetings);
      setSelectedMeeting((prev) =>
        !prev
          ? (res.meetings[0] ?? null)
          : (res.meetings.find((m) => m.id === prev.id) ?? res.meetings[0] ?? null),
      );
    } catch {
      // Ignore transient refresh errors
    }
  }, []);

  const selectedMeetingId = selectedMeeting?.id ?? null;
  const canAccessRecordings = selectedMeeting?.canAccessRecordings ?? false;
  const canAccessTranscript = selectedMeeting?.canAccessTranscript ?? false;
  const selectedMeetingLifecycleKey = selectedMeeting
    ? `${selectedMeeting.id}:${selectedMeeting.status}:${selectedMeeting.activeRecordingId ?? ""}`
    : "";
  const prevMeetingLifecycleKeyRef = useRef(selectedMeetingLifecycleKey);

  useEffect(() => {
    if (!selectedMeetingId) {
      pendingDashboardTabRef.current = null;
      setDashboardTab("chat");
      return;
    }
    if (pendingDashboardTabRef.current) {
      setDashboardTab(pendingDashboardTabRef.current);
      pendingDashboardTabRef.current = null;
    } else setDashboardTab("chat");
  }, [selectedMeetingId]);

  const loadRecordings = useCallback(() => {
    recordingsReqRef.current += 1;
    const reqId = recordingsReqRef.current;
    if (!token || !selectedMeetingId) {
      setRecordings([]);
      setRecordingsError(null);
      return;
    }
    if (!canAccessRecordings) {
      setRecordings([]);
      setRecordingsError("Доступ к записям этой встречи ограничен настройками организатора");
      return;
    }
    setRecordingsError(null);
    api
      .listRecordings(token, selectedMeetingId)
      .then((res) => {
        if (recordingsReqRef.current === reqId) setRecordings(res.recordings);
      })
      .catch((err) => {
        if (recordingsReqRef.current === reqId) {
          setRecordings([]);
          setRecordingsError(err instanceof Error ? err.message : "Не удалось загрузить записи");
        }
      });
  }, [token, selectedMeetingId, canAccessRecordings]);

  const loadTranscripts = useCallback(() => {
    transcriptsReqRef.current += 1;
    const reqId = transcriptsReqRef.current;
    if (!token || !selectedMeetingId) {
      setTranscripts([]);
      setTranscriptsError(null);
      return;
    }
    if (!canAccessTranscript) {
      setTranscripts([]);
      setTranscriptsError("Доступ к транскрибации этой встречи ограничен настройками организатора");
      return;
    }
    setTranscriptsError(null);
    api
      .listTranscripts(token, selectedMeetingId)
      .then((res) => {
        if (transcriptsReqRef.current === reqId) setTranscripts(res.transcripts);
      })
      .catch((err) => {
        if (transcriptsReqRef.current === reqId) {
          setTranscripts([]);
          setTranscriptsError(
            err instanceof Error ? err.message : "Не удалось загрузить транскрибацию",
          );
        }
      });
  }, [token, selectedMeetingId, canAccessTranscript]);

  useEffect(() => {
    loadRecordings();
    return () => {
      recordingsReqRef.current += 1;
    };
  }, [loadRecordings]);

  useEffect(() => {
    if (prevMeetingLifecycleKeyRef.current === selectedMeetingLifecycleKey) return;
    prevMeetingLifecycleKeyRef.current = selectedMeetingLifecycleKey;
    if (selectedMeetingLifecycleKey) loadRecordings();
  }, [selectedMeetingLifecycleKey, loadRecordings]);

  useEffect(() => {
    loadTranscripts();
    return () => {
      transcriptsReqRef.current += 1;
    };
  }, [loadTranscripts]);

  const refreshMeetingArtifacts = useCallback(() => {
    loadRecordings();
    loadTranscripts();
  }, [loadRecordings, loadTranscripts]);

  const handleOpenPreJoin = useCallback(
    (meeting: MeetingSummary) => {
      if (activeCall) {
        if (activeCall.session.meeting.id === meeting.id) {
          setIsCallMinimized(false);
          return;
        }
        setWorkspaceError("Сначала завершите текущий созвон, чтобы войти в другую встречу.");
        return;
      }
      setJoinError(null);
      setPreJoinMeeting({
        id: meeting.id,
        title: meeting.title,
        inviteSlug: meeting.inviteSlug,
        lobbyEnabled: meeting.lobbyEnabled,
        status: meeting.status,
        scheduledAt: meeting.scheduledAt,
        durationMinutes: meeting.durationMinutes,
        timezone: meeting.timezone,
        recurrence: meeting.recurrence,
      });
    },
    [activeCall, setIsCallMinimized, setWorkspaceError],
  );

  const handleStartInstantMeeting = useCallback(async () => {
    if (!token || startingInstantMeeting) return;
    setStartingInstantMeeting(true);
    try {
      const timeLabel = new Date().toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      });
      const res = await api.createMeeting(token, {
        title: `Встреча сейчас (${timeLabel})`,
        lobbyEnabled: false,
      });
      setMeetings((prev) => [res.meeting, ...prev]);
      setSelectedMeeting(res.meeting);
      if (effectiveNav === "calendar") onCalendarRefreshNeeded?.current?.();
      handleOpenPreJoin(res.meeting);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось создать встречу";
      setJoinError(msg);
      pushToast({
        tone: "error",
        title: "Не удалось создать встречу",
        message: msg,
        durationMs: 8000,
      });
    } finally {
      setStartingInstantMeeting(false);
    }
  }, [
    token,
    startingInstantMeeting,
    effectiveNav,
    onCalendarRefreshNeeded,
    handleOpenPreJoin,
    pushToast,
  ]);

  const handleEmployeePreJoinJoin = useCallback(
    async (mediaConfig: PreJoinMediaConfig, meetingId: string) => {
      if (!token) return;
      setJoiningMeeting(true);
      setJoinError(null);
      try {
        saveMediaConfig(mediaConfig);
        const joined = await api.joinMeeting(token, meetingId);
        setActiveCall({ session: joined, mediaConfig });
        setPreJoinMeeting(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Не удалось подключиться к встрече";
        setJoinError(msg);
        throw err;
      } finally {
        setJoiningMeeting(false);
      }
    },
    [token, setActiveCall],
  );

  const handleEndMeeting = useCallback(
    async (meetingId: string) => {
      if (!token) return;
      setWorkspaceError(null);
      try {
        await api.endMeeting(token, meetingId);
        await refreshMeetings(token);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось завершить встречу");
      }
    },
    [token, refreshMeetings, setWorkspaceError],
  );

  const copyLink = useCallback(
    async (meeting: MeetingSummary) => {
      try {
        await navigator.clipboard.writeText(`${window.location.origin}/m/${meeting.inviteSlug}`);
        setCopiedId(meeting.id);
        setTimeout(() => setCopiedId(null), 2000);
      } catch {
        setWorkspaceError("Не удалось скопировать ссылку в буфер обмена");
      }
    },
    [setWorkspaceError],
  );

  const handleJoinMeetingById = useCallback(
    async (meetingId: string) => {
      if (!token) return;
      const cached = meetingsRef.current.find((m) => m.id === meetingId);
      if (cached) {
        handleOpenPreJoin(cached);
        return;
      }
      try {
        const res = await api.getMeeting(token, meetingId);
        setMeetings((prev) => [res.meeting, ...prev.filter((m) => m.id !== res.meeting.id)]);
        handleOpenPreJoin(res.meeting);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Встреча не найдена или завершена");
      }
    },
    [token, handleOpenPreJoin, setWorkspaceError],
  );

  const handleOpenMeetingFromCalendar = useCallback(
    (meeting: MeetingSummary, tab: "chat" | "recordings" | "transcripts" = "chat") => {
      pendingDashboardTabRef.current = tab;
      setSelectedMeeting(meeting);
      setDashboardTab(tab);
      setActiveNav("meetings");
    },
    [setActiveNav],
  );

  const resetMeetingsState = useCallback(() => {
    setMeetings([]);
    setSelectedMeeting(null);
    setPreJoinMeeting(null);
    setRecordings([]);
    setTranscripts([]);
  }, []);

  return {
    meetings,
    meetingsRef,
    setMeetings,
    selectedMeeting,
    setSelectedMeeting,
    startingInstantMeeting,
    preJoinMeeting,
    setPreJoinMeeting,
    joiningMeeting,
    joinError,
    setJoinError,
    copiedId,
    recordings,
    recordingsError,
    transcripts,
    transcriptsError,
    refreshMeetingArtifacts,
    dashboardTab,
    setDashboardTab,
    refreshMeetings,
    handleOpenPreJoin,
    handleStartInstantMeeting,
    handleEmployeePreJoinJoin,
    handleEndMeeting,
    copyLink,
    handleJoinMeetingById,
    handleOpenMeetingFromCalendar,
    resetMeetingsState,
  };
}
