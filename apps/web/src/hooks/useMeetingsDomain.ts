import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { ChatMessageDTO, JoinMeetingResponse, MeetingSummary, RecordingDTO } from "@lsm/shared/client";
import { api } from "../api";
import { saveMediaConfig, type PreJoinMediaConfig } from "../lib/mediaStudio";
import type { WorkspaceToastItem } from "../components/WorkspaceToastStack";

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
}

export function useMeetingsDomain(opts: {
  token: string | null;
  effectiveNav: string;
  activeCall: ActiveCallState | null;
  setActiveCall: Dispatch<SetStateAction<ActiveCallState | null>>;
  setIsCallMinimized: Dispatch<SetStateAction<boolean>>;
  setActiveNav: (nav: "chats" | "contacts" | "meetings" | "calendar" | "mail" | "admin") => void;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
  pushToast: (t: Omit<WorkspaceToastItem, "id"> & { id?: string }) => string | void;
  onCalendarRefreshNeeded?: MutableRefObject<(() => void) | null>;
}) {
  const { token, effectiveNav, activeCall, setActiveCall, setIsCallMinimized, setActiveNav, setWorkspaceError, pushToast, onCalendarRefreshNeeded } = opts;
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
  const [recordingsRefreshNonce, setRecordingsRefreshNonce] = useState(0);
  const [dashboardTab, setDashboardTab] = useState<"chat" | "recordings" | "transcripts">("chat");
  const pendingDashboardTabRef = useRef<"chat" | "recordings" | "transcripts" | null>(null);

  const refreshMeetings = useCallback(async (authToken: string) => {
    try {
      const res = await api.listMeetings(authToken);
      setMeetings(res.meetings);
      setSelectedMeeting((prev) => (!prev ? res.meetings[0] ?? null : res.meetings.find((m) => m.id === prev.id) ?? res.meetings[0] ?? null));
    } catch {
      // Ignore transient refresh errors
    }
  }, []);

  useEffect(() => {
    if (pendingDashboardTabRef.current) {
      setDashboardTab(pendingDashboardTabRef.current);
      pendingDashboardTabRef.current = null;
    } else setDashboardTab("chat");
  }, [selectedMeeting?.id]);

  useEffect(() => {
    if (!token || !selectedMeeting) { setRecordings([]); setRecordingsError(null); return; }
    if (!selectedMeeting.canAccessRecordings) {
      setRecordings([]);
      setRecordingsError("Доступ к записям этой встречи ограничен настройками организатора");
      return;
    }
    let active = true;
    setRecordingsError(null);
    api.listRecordings(token, selectedMeeting.id)
      .then((res) => { if (active) setRecordings(res.recordings); })
      .catch((err) => { if (active) { setRecordings([]); setRecordingsError(err instanceof Error ? err.message : "Не удалось загрузить записи"); } });
    return () => { active = false; };
  }, [token, selectedMeeting?.id, selectedMeeting?.canAccessRecordings, recordingsRefreshNonce]);

  useEffect(() => {
    if (!token || !selectedMeeting) { setTranscripts([]); setTranscriptsError(null); return; }
    if (!selectedMeeting.canAccessTranscript) {
      setTranscripts([]);
      setTranscriptsError("Доступ к транскрибации этой встречи ограничен настройками организатора");
      return;
    }
    let active = true;
    setTranscriptsError(null);
    api.listTranscripts(token, selectedMeeting.id)
      .then((res) => { if (active) setTranscripts(res.transcripts); })
      .catch((err) => { if (active) { setTranscripts([]); setTranscriptsError(err instanceof Error ? err.message : "Не удалось загрузить транскрибацию"); } });
    return () => { active = false; };
  }, [token, selectedMeeting?.id, selectedMeeting?.canAccessTranscript, recordingsRefreshNonce]);

  const handleOpenPreJoin = useCallback((meeting: MeetingSummary) => {
    if (activeCall) {
      if (activeCall.session.meeting.id === meeting.id) { setIsCallMinimized(false); return; }
      setWorkspaceError("Сначала завершите текущий созвон, чтобы войти в другую встречу.");
      return;
    }
    setJoinError(null);
    setPreJoinMeeting({ id: meeting.id, title: meeting.title, inviteSlug: meeting.inviteSlug, lobbyEnabled: meeting.lobbyEnabled });
  }, [activeCall, setIsCallMinimized, setWorkspaceError]);

  const handleStartInstantMeeting = useCallback(async () => {
    if (!token || startingInstantMeeting) return;
    setStartingInstantMeeting(true);
    try {
      const timeLabel = new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
      const res = await api.createMeeting(token, { title: `Встреча сейчас (${timeLabel})`, lobbyEnabled: false });
      setMeetings((prev) => [res.meeting, ...prev]);
      setSelectedMeeting(res.meeting);
      if (effectiveNav === "calendar") onCalendarRefreshNeeded?.current?.();
      handleOpenPreJoin(res.meeting);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Не удалось создать встречу";
      setJoinError(msg);
      pushToast({ tone: "error", title: "Не удалось создать встречу", message: msg, durationMs: 8000 });
    } finally {
      setStartingInstantMeeting(false);
    }
  }, [token, startingInstantMeeting, effectiveNav, onCalendarRefreshNeeded, handleOpenPreJoin, pushToast]);

  const handleEmployeePreJoinJoin = useCallback(async (mediaConfig: PreJoinMediaConfig, meetingId: string) => {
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
  }, [token, setActiveCall]);

  const handleEndMeeting = useCallback(async (meetingId: string) => {
    if (!token) return;
    setWorkspaceError(null);
    try {
      await api.endMeeting(token, meetingId);
      await refreshMeetings(token);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось завершить встречу");
    }
  }, [token, refreshMeetings, setWorkspaceError]);

  const copyLink = useCallback(async (meeting: MeetingSummary) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/m/${meeting.inviteSlug}`);
      setCopiedId(meeting.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setWorkspaceError("Не удалось скопировать ссылку в буфер обмена");
    }
  }, [setWorkspaceError]);

  const handleJoinMeetingById = useCallback(async (meetingId: string) => {
    if (!token) return;
    const cached = meetingsRef.current.find((m) => m.id === meetingId);
    if (cached) { handleOpenPreJoin(cached); return; }
    try {
      const res = await api.getMeeting(token, meetingId);
      setMeetings((prev) => [res.meeting, ...prev.filter((m) => m.id !== res.meeting.id)]);
      handleOpenPreJoin(res.meeting);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Встреча не найдена или завершена");
    }
  }, [token, handleOpenPreJoin, setWorkspaceError]);

  const handleOpenMeetingFromCalendar = useCallback((meeting: MeetingSummary, tab: "chat" | "recordings" | "transcripts" = "chat") => {
    pendingDashboardTabRef.current = tab;
    setSelectedMeeting(meeting);
    setDashboardTab(tab);
    setActiveNav("meetings");
  }, [setActiveNav]);

  const resetMeetingsState = useCallback(() => {
    setMeetings([]);
    setSelectedMeeting(null);
    setPreJoinMeeting(null);
    setRecordings([]);
    setTranscripts([]);
  }, []);

  return {
    meetings, meetingsRef, setMeetings, selectedMeeting, setSelectedMeeting,
    startingInstantMeeting, preJoinMeeting, setPreJoinMeeting, joiningMeeting, joinError, setJoinError,
    copiedId, recordings, recordingsError, transcripts, transcriptsError,
    recordingsRefreshNonce, setRecordingsRefreshNonce, dashboardTab, setDashboardTab,
    refreshMeetings, handleOpenPreJoin, handleStartInstantMeeting, handleEmployeePreJoinJoin,
    handleEndMeeting, copyLink, handleJoinMeetingById, handleOpenMeetingFromCalendar, resetMeetingsState,
  };
}
