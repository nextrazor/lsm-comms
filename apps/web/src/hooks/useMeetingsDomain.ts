import {
  type CallStatus,
  getPrimaryVisibleMeeting,
  type JoinMeetingResponse,
  type MeetingRecurrenceRule,
  type MeetingSummary,
  type MeetingTranscriptArtifactsDTO,
  organizeMeetingsList,
  type RecordingDTO,
  shouldShowInMeetingsList,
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

const EMPTY_TRANSCRIPT_ARTIFACTS: MeetingTranscriptArtifactsDTO = {
  transcripts: [],
  insights: null,
  segments: [],
  talkTime: [],
};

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
  const [transcriptArtifacts, setTranscriptArtifacts] = useState<MeetingTranscriptArtifactsDTO>(
    EMPTY_TRANSCRIPT_ARTIFACTS,
  );
  const [transcriptsError, setTranscriptsError] = useState<string | null>(null);
  const [dashboardTab, setDashboardTab] = useState<
    "chat" | "recordings" | "transcripts" | "whiteboards"
  >("chat");
  const pendingDashboardTabRef = useRef<
    "chat" | "recordings" | "transcripts" | "whiteboards" | null
  >(null);
  const pinnedMeetingRef = useRef<MeetingSummary | null>(null);
  const refreshSeqRef = useRef(0);
  const openArtifactsSeqRef = useRef(0);
  const meetingUpdatedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectedMeetingRef = useRef(selectedMeeting);
  selectedMeetingRef.current = selectedMeeting;
  const recordingsReqRef = useRef(0);
  const transcriptsReqRef = useRef(0);

  const selectMeeting = useCallback((action: SetStateAction<MeetingSummary | null>) => {
    setSelectedMeeting((prev) => {
      const next = typeof action === "function" ? action(prev) : action;
      if (pinnedMeetingRef.current && next?.id !== pinnedMeetingRef.current.id) {
        pinnedMeetingRef.current = null;
      }
      return next;
    });
  }, []);

  const refreshMeetings = useCallback(async (authToken: string) => {
    const seq = ++refreshSeqRef.current;
    try {
      const res = await api.listMeetings(authToken);
      if (refreshSeqRef.current !== seq) return;
      let pinned = pinnedMeetingRef.current;
      let mergedList = res.meetings;
      if (pinned && !res.meetings.some((m) => m.id === pinned!.id)) {
        const pinnedId = pinned.id;
        try {
          const freshPinned = (await api.getMeeting(authToken, pinnedId)).meeting;
          if (refreshSeqRef.current !== seq) return;
          if (
            pinnedMeetingRef.current?.id === pinnedId &&
            (shouldShowInMeetingsList(freshPinned) || selectedMeetingRef.current?.id === pinnedId)
          ) {
            pinnedMeetingRef.current = freshPinned;
            pinned = freshPinned;
            mergedList = [freshPinned, ...res.meetings];
          } else {
            if (pinnedMeetingRef.current?.id === pinnedId) pinnedMeetingRef.current = null;
            pinned = null;
          }
        } catch {
          if (refreshSeqRef.current !== seq) return;
          if (pinnedMeetingRef.current?.id === pinnedId) pinnedMeetingRef.current = null;
          pinned = null;
        }
      }
      setMeetings(mergedList);
      const organized = organizeMeetingsList(mergedList);
      const primary = getPrimaryVisibleMeeting(organized);
      const visibleIds = new Set([
        ...organized.activeNow.map((e) => e.meeting.id),
        ...organized.plannedToday.map((e) => e.meeting.id),
        ...organized.upcoming.map((e) => e.meeting.id),
        ...organized.recurringPool.map((e) => e.meeting.id),
        ...organized.recentPast.map((e) => e.meeting.id),
      ]);
      setSelectedMeeting((prev) => {
        if (!prev) return primary;
        const fresh = mergedList.find((m) => m.id === prev.id);
        const freshStartMs = fresh?.scheduledAt ? Date.parse(fresh.scheduledAt) : Number.NaN;
        const isFutureScheduled = Boolean(
          fresh &&
            fresh.status !== "ended" &&
            Number.isFinite(freshStartMs) &&
            freshStartMs > Date.now() &&
            shouldShowInMeetingsList(fresh),
        );
        if (fresh && (visibleIds.has(fresh.id) || pinned?.id === fresh.id || isFutureScheduled)) {
          return fresh;
        }
        if (pinned?.id === prev.id) pinnedMeetingRef.current = null;
        return primary;
      });
    } catch {
      // Ignore transient refresh errors
    }
  }, []);

  const selectedMeetingId = selectedMeeting?.id ?? null;
  const canAccessRecordings = selectedMeeting?.canAccessRecordings ?? false;
  const canAccessTranscript = selectedMeeting?.canAccessTranscript ?? false;
  const selectedMeetingArtifactSig = selectedMeeting
    ? `${selectedMeeting.status}:${selectedMeeting.activeRecordingId ?? ""}:${selectedMeeting.artifactSummary?.recordingCount ?? 0}:${selectedMeeting.artifactSummary?.transcriptCount ?? 0}:${selectedMeeting.artifactSummary?.hasTranscript ? 1 : 0}`
    : "";
  const prevArtifactSigRef = useRef<{
    id: string | null;
    sig: string;
    canRec: boolean;
    canTr: boolean;
  }>({
    id: selectedMeetingId,
    sig: selectedMeetingArtifactSig,
    canRec: canAccessRecordings,
    canTr: canAccessTranscript,
  });

  useEffect(() => {
    if (!selectedMeetingId) {
      pendingDashboardTabRef.current = null;
      setDashboardTab("chat");
      return;
    }
    if (pendingDashboardTabRef.current) {
      setDashboardTab(pendingDashboardTabRef.current);
      pendingDashboardTabRef.current = null;
      return;
    }
    const cur = meetingsRef.current.find((m) => m.id === selectedMeetingId);
    if (cur?.callKind === "direct_call") {
      const art = cur.artifactSummary;
      if (art?.recordingCount) setDashboardTab("recordings");
      else if (art?.hasTranscript) setDashboardTab("transcripts");
      else if (art?.whiteboardCount) setDashboardTab("whiteboards");
      else setDashboardTab("recordings");
    } else {
      setDashboardTab("chat");
    }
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
      setTranscriptArtifacts(EMPTY_TRANSCRIPT_ARTIFACTS);
      setTranscriptsError(null);
      return;
    }
    if (!canAccessTranscript) {
      setTranscriptArtifacts(EMPTY_TRANSCRIPT_ARTIFACTS);
      setTranscriptsError("Доступ к транскрибации этой встречи ограничен настройками организатора");
      return;
    }
    setTranscriptsError(null);
    api
      .listTranscripts(token, selectedMeetingId)
      .then((res) => {
        if (transcriptsReqRef.current === reqId) {
          setTranscriptArtifacts({
            transcripts: res.transcripts ?? [],
            insights: res.insights ?? null,
            segments: res.segments ?? [],
            talkTime: res.talkTime ?? [],
          });
        }
      })
      .catch((err) => {
        if (transcriptsReqRef.current === reqId) {
          setTranscriptArtifacts(EMPTY_TRANSCRIPT_ARTIFACTS);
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
    const prev = prevArtifactSigRef.current;
    prevArtifactSigRef.current = {
      id: selectedMeetingId,
      sig: selectedMeetingArtifactSig,
      canRec: canAccessRecordings,
      canTr: canAccessTranscript,
    };
    if (
      selectedMeetingId &&
      prev.id === selectedMeetingId &&
      prev.sig !== selectedMeetingArtifactSig
    ) {
      // Skip duplicating fetches already triggered when permission booleans changed in the same render.
      if (prev.canRec === canAccessRecordings) loadRecordings();
      if (prev.canTr === canAccessTranscript) loadTranscripts();
    }
  }, [
    selectedMeetingId,
    selectedMeetingArtifactSig,
    canAccessRecordings,
    canAccessTranscript,
    loadRecordings,
    loadTranscripts,
  ]);

  useEffect(() => {
    loadTranscripts();
    return () => {
      transcriptsReqRef.current += 1;
    };
  }, [loadTranscripts]);

  const loadRecordingsRef = useRef(loadRecordings);
  loadRecordingsRef.current = loadRecordings;
  const loadTranscriptsRef = useRef(loadTranscripts);
  loadTranscriptsRef.current = loadTranscripts;

  const refreshMeetingArtifacts = useCallback(() => {
    loadRecordings();
    loadTranscripts();
  }, [loadRecordings, loadTranscripts]);

  /** Refetches recordings & transcripts on `meeting:updated` (catches async Egress completion & post-process AI summaries even when counts don't change). */
  const handleMeetingUpdatedEvent = useCallback((meetingId: string) => {
    if (!meetingId || selectedMeetingRef.current?.id !== meetingId) return;
    if (meetingUpdatedTimerRef.current) clearTimeout(meetingUpdatedTimerRef.current);
    meetingUpdatedTimerRef.current = setTimeout(() => {
      meetingUpdatedTimerRef.current = null;
      if (selectedMeetingRef.current?.id === meetingId) {
        loadRecordingsRef.current();
        loadTranscriptsRef.current();
      }
    }, 250);
  }, []);

  useEffect(
    () => () => {
      if (meetingUpdatedTimerRef.current) clearTimeout(meetingUpdatedTimerRef.current);
    },
    [],
  );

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
      selectMeeting(res.meeting);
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
    selectMeeting,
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
    (
      meeting: MeetingSummary,
      tab: "chat" | "recordings" | "transcripts" | "whiteboards" = "chat",
    ) => {
      if (!meetingsRef.current.some((m) => m.id === meeting.id)) {
        pinnedMeetingRef.current = meeting;
        setMeetings((prev) => [meeting, ...prev.filter((m) => m.id !== meeting.id)]);
      }
      if (selectedMeetingRef.current?.id === meeting.id) {
        pendingDashboardTabRef.current = null;
      } else {
        pendingDashboardTabRef.current = tab;
      }
      selectMeeting(meeting);
      setDashboardTab(tab);
      setActiveNav("meetings");
    },
    [selectMeeting, setActiveNav],
  );

  const handleOpenMeetingArtifactsById = useCallback(
    async (
      meetingId: string,
      tab: "chat" | "recordings" | "transcripts" | "whiteboards" = "recordings",
    ) => {
      if (!token) return;
      const seq = ++openArtifactsSeqRef.current;
      const cached = meetingsRef.current.find((m) => m.id === meetingId);
      if (cached) {
        handleOpenMeetingFromCalendar(cached, tab);
        return;
      }
      try {
        const res = await api.getMeeting(token, meetingId);
        if (openArtifactsSeqRef.current !== seq) return;
        pinnedMeetingRef.current = res.meeting;
        setMeetings((prev) => [res.meeting, ...prev.filter((m) => m.id !== res.meeting.id)]);
        handleOpenMeetingFromCalendar(res.meeting, tab);
      } catch (err) {
        if (openArtifactsSeqRef.current !== seq) return;
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось открыть артефакты");
      }
    },
    [token, handleOpenMeetingFromCalendar, setWorkspaceError],
  );

  const resetMeetingsState = useCallback(() => {
    refreshSeqRef.current += 1;
    openArtifactsSeqRef.current += 1;
    if (meetingUpdatedTimerRef.current) {
      clearTimeout(meetingUpdatedTimerRef.current);
      meetingUpdatedTimerRef.current = null;
    }
    pinnedMeetingRef.current = null;
    setMeetings([]);
    setSelectedMeeting(null);
    setPreJoinMeeting(null);
    setRecordings([]);
    setTranscriptArtifacts(EMPTY_TRANSCRIPT_ARTIFACTS);
  }, []);

  return {
    meetings,
    meetingsRef,
    setMeetings,
    selectedMeeting,
    setSelectedMeeting: selectMeeting,
    startingInstantMeeting,
    preJoinMeeting,
    setPreJoinMeeting,
    joiningMeeting,
    joinError,
    setJoinError,
    copiedId,
    recordings,
    recordingsError,
    transcriptArtifacts,
    transcriptsError,
    refreshMeetingArtifacts,
    handleMeetingUpdatedEvent,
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
    handleOpenMeetingArtifactsById,
    resetMeetingsState,
  };
}
