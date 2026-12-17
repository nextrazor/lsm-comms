import type {
  CalendarEventDTO,
  CancelMeetingOccurrenceInput,
  ExchangeExternalEventDTO,
  ExchangeNotifyMode,
  MeetingRecurrenceRule,
  MeetingRsvpStatus,
  MeetingSummary,
  UpdateMeetingOccurrenceInput,
} from "@lsm/shared/client";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import type { MeetingModalSubmitPayload } from "../components/MeetingModal";
import {
  type CalendarScope,
  type CalendarViewMode,
  getCalendarQueryRange,
  loadSavedCalendarViewMode,
  saveCalendarViewMode,
} from "../lib/calendarViewMode";
import {
  findCalendarNotificationTargetMatch,
  useUnseenMeetingsHighlight,
} from "./useUnseenMeetingsHighlight";
import type { CalendarNotifTarget } from "./workspaceNotificationHandler";

export interface MeetingModalDraft {
  title?: string;
  description?: string;
  participantIds?: string[];
  externalAttendeeEmails?: string[];
  durationMinutes?: number;
  timezone?: string;
  recurrence?: MeetingRecurrenceRule | null;
  allowExternalGuests?: boolean;
}

export function useCalendarDomain(opts: {
  token: string | null;
  userLoaded: boolean;
  isExternalUser: boolean;
  effectiveNav: string;
  meetings?: MeetingSummary[];
  loadDirectoryUsers: (authToken: string) => Promise<void>;
  refreshMeetings: (authToken: string) => Promise<void>;
  setMeetings: Dispatch<SetStateAction<MeetingSummary[]>>;
  setSelectedMeeting: Dispatch<SetStateAction<MeetingSummary | null>>;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
}) {
  const {
    token,
    userLoaded,
    isExternalUser,
    effectiveNav,
    meetings = [],
    loadDirectoryUsers,
    refreshMeetings,
    setMeetings,
    setSelectedMeeting,
    setWorkspaceError,
  } = opts;

  const [calendarAnchorDate, setCalendarAnchorDate] = useState<Date>(() => new Date());
  const [calendarViewMode, setCalendarViewMode] = useState<CalendarViewMode>(() =>
    loadSavedCalendarViewMode(),
  );
  const handleCalendarViewModeChange = useCallback((mode: CalendarViewMode) => {
    setCalendarViewMode(mode);
    saveCalendarViewMode(mode);
  }, []);
  const [calendarScope, setCalendarScope] = useState<CalendarScope>("mine");
  const [calendarIncludeInstant, setCalendarIncludeInstant] = useState(false);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventDTO[]>([]);
  const [externalCalendarEvents, setExternalCalendarEvents] = useState<ExchangeExternalEventDTO[]>(
    [],
  );
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [selectedCalendarEvent, setSelectedCalendarEvent] = useState<CalendarEventDTO | null>(null);
  const [selectedExternalEvent, setSelectedExternalEvent] =
    useState<ExchangeExternalEventDTO | null>(null);
  const [rsvpBusyMeetingId, setRsvpBusyMeetingId] = useState<string | null>(null);
  const [deletingMeetingId, setDeletingMeetingId] = useState<string | null>(null);
  const [syncingMeetingId, setSyncingMeetingId] = useState<string | null>(null);
  const [meetingModalOpen, setMeetingModalOpen] = useState(false);
  const [aiMeetingModalOpen, setAiMeetingModalOpen] = useState(false);
  const [meetingModalInitial, setMeetingModalInitial] = useState<MeetingSummary | null>(null);
  const [meetingModalDate, setMeetingModalDate] = useState<Date | null>(null);
  const [meetingModalDraft, setMeetingModalDraft] = useState<MeetingModalDraft | null>(null);
  const [meetingModalBusy, setMeetingModalBusy] = useState(false);
  const [reschedulingMeetingId, setReschedulingMeetingId] = useState<string | null>(null);
  const pendingSelectTargetRef = useRef<CalendarNotifTarget | null>(null);

  const unseen = useUnseenMeetingsHighlight({
    token,
    enabled: userLoaded && !isExternalUser,
    effectiveNav,
    calendarEvents,
    externalEvents: externalCalendarEvents,
    meetings,
  });

  const calendarRefreshArgsRef = useRef({
    anchorDate: calendarAnchorDate,
    viewMode: calendarViewMode,
    scope: calendarScope,
    includeInstant: calendarIncludeInstant,
  });
  useEffect(() => {
    calendarRefreshArgsRef.current = {
      anchorDate: calendarAnchorDate,
      viewMode: calendarViewMode,
      scope: calendarScope,
      includeInstant: calendarIncludeInstant,
    };
  }, [calendarAnchorDate, calendarViewMode, calendarScope, calendarIncludeInstant]);

  const refreshCalendar = useCallback(
    async (
      authToken: string,
      anchor: Date,
      viewMode: CalendarViewMode,
      scope: CalendarScope,
      includeInstant = false,
    ) => {
      const { from, to } = getCalendarQueryRange(anchor, viewMode);
      setCalendarLoading(true);
      try {
        const res = await api.listCalendarEvents(authToken, {
          from: from.toISOString(),
          to: to.toISOString(),
          scope,
          includeInstant,
        });
        setCalendarEvents(res.events);
        setExternalCalendarEvents(res.externalEvents ?? []);
        setSelectedCalendarEvent((prev) =>
          !prev
            ? null
            : (res.events.find((e) => e.occurrenceId === prev.occurrenceId) ??
              res.events.find((e) => e.meetingId === prev.meetingId) ??
              null),
        );
        setSelectedExternalEvent((prev) =>
          !prev
            ? null
            : ((res.externalEvents ?? []).find(
                (e) => e.id === prev.id || e.ewsItemId === prev.ewsItemId,
              ) ?? null),
        );
        const pending = pendingSelectTargetRef.current;
        if (pending) {
          pendingSelectTargetRef.current = null;
          const m = findCalendarNotificationTargetMatch(
            pending,
            res.events,
            res.externalEvents ?? [],
          );
          if (m.externalEvent) {
            setSelectedCalendarEvent(null);
            setSelectedExternalEvent(m.externalEvent);
          } else if (m.event) {
            setSelectedExternalEvent(null);
            setSelectedCalendarEvent(m.event);
          }
        }
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось загрузить события календаря",
        );
      } finally {
        setCalendarLoading(false);
      }
    },
    [setWorkspaceError],
  );

  const prevEffectiveNavRef = useRef(effectiveNav);
  useEffect(() => {
    const prevNav = prevEffectiveNavRef.current;
    prevEffectiveNavRef.current = effectiveNav;
    if (effectiveNav === "calendar" && prevNav !== "calendar") {
      setCalendarViewMode((prev) => (prev === "assistant" ? loadSavedCalendarViewMode() : prev));
    }
  }, [effectiveNav]);

  useEffect(() => {
    if (!token || !userLoaded || isExternalUser || effectiveNav !== "calendar") return;
    void refreshCalendar(
      token,
      calendarAnchorDate,
      calendarViewMode,
      calendarScope,
      calendarIncludeInstant,
    );
  }, [
    token,
    userLoaded,
    isExternalUser,
    effectiveNav,
    calendarAnchorDate,
    calendarViewMode,
    calendarScope,
    calendarIncludeInstant,
    refreshCalendar,
  ]);

  const ensureDirectoryLoaded = useCallback(() => {
    if (token && !isExternalUser) void loadDirectoryUsers(token);
  }, [token, isExternalUser, loadDirectoryUsers]);

  const handleOpenCreateMeetingModal = useCallback(
    (initialDate?: Date) => {
      ensureDirectoryLoaded();
      setMeetingModalInitial(null);
      setMeetingModalDraft(null);
      setMeetingModalDate(initialDate ?? null);
      setMeetingModalOpen(true);
    },
    [ensureDirectoryLoaded],
  );

  const handleOpenAiMeetingModal = useCallback(() => {
    ensureDirectoryLoaded();
    setAiMeetingModalOpen(true);
  }, [ensureDirectoryLoaded]);

  const handleOpenEditMeetingModal = useCallback(
    (meeting: MeetingSummary) => {
      ensureDirectoryLoaded();
      setMeetingModalInitial(meeting);
      setMeetingModalDraft(null);
      setMeetingModalDate(null);
      setMeetingModalOpen(true);
    },
    [ensureDirectoryLoaded],
  );

  const handleDownloadMeetingIcs = useCallback(
    (meeting: MeetingSummary) => {
      if (!token) return;
      const a = document.createElement("a");
      a.href = api.getMeetingIcsUrl(token, meeting.id);
      a.download = `lsm-meeting-${meeting.inviteSlug}.ics`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    },
    [token],
  );

  const handleSyncMeetingToExchange = useCallback(
    async (meeting: MeetingSummary) => {
      if (!token || syncingMeetingId) return;
      setSyncingMeetingId(meeting.id);
      setWorkspaceError(null);
      try {
        await api.syncMeetingToExchange(token, meeting.id);
        await refreshMeetings(token);
        await refreshCalendar(
          token,
          calendarAnchorDate,
          calendarViewMode,
          calendarScope,
          calendarIncludeInstant,
        );
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось отправить встречу в Exchange",
        );
      } finally {
        setSyncingMeetingId(null);
      }
    },
    [
      token,
      syncingMeetingId,
      refreshMeetings,
      refreshCalendar,
      calendarAnchorDate,
      calendarViewMode,
      calendarScope,
      calendarIncludeInstant,
      setWorkspaceError,
    ],
  );

  const handleSubmitMeetingModal = useCallback(
    async (payload: MeetingModalSubmitPayload, editingMeetingId?: string) => {
      if (!token) return;
      setMeetingModalBusy(true);
      setWorkspaceError(null);
      try {
        const res = editingMeetingId
          ? await api.updateMeeting(token, editingMeetingId, payload)
          : await api.createMeeting(token, payload);
        const saved = res.meeting;
        setMeetings((prev) =>
          prev.some((m) => m.id === saved.id)
            ? prev.map((m) => (m.id === saved.id ? saved : m))
            : [saved, ...prev],
        );
        setSelectedMeeting((prev) => (prev?.id === saved.id || !prev ? saved : prev));
        const targetAnchor = saved.scheduledAt ? new Date(saved.scheduledAt) : calendarAnchorDate;
        if (effectiveNav === "calendar") {
          if (saved.scheduledAt) setCalendarAnchorDate(targetAnchor);
          await refreshCalendar(
            token,
            targetAnchor,
            calendarViewMode,
            calendarScope,
            calendarIncludeInstant,
          );
        }
        setMeetingModalOpen(false);
        setMeetingModalInitial(null);
        setMeetingModalDate(null);
      } finally {
        setMeetingModalBusy(false);
      }
    },
    [
      token,
      calendarAnchorDate,
      effectiveNav,
      refreshCalendar,
      calendarViewMode,
      calendarScope,
      calendarIncludeInstant,
      setMeetings,
      setSelectedMeeting,
      setWorkspaceError,
    ],
  );

  const handleDeleteMeeting = useCallback(
    async (meetingId: string, notify?: ExchangeNotifyMode) => {
      if (!token || deletingMeetingId) return;
      setDeletingMeetingId(meetingId);
      setWorkspaceError(null);
      try {
        await api.deleteMeeting(token, meetingId, notify);
        setMeetings((prev) => prev.filter((m) => m.id !== meetingId));
        setSelectedMeeting((prev) => (prev?.id === meetingId ? null : prev));
        setSelectedCalendarEvent((prev) => (prev?.meetingId === meetingId ? null : prev));
        if (effectiveNav === "calendar")
          await refreshCalendar(
            token,
            calendarAnchorDate,
            calendarViewMode,
            calendarScope,
            calendarIncludeInstant,
          );
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось удалить встречу");
      } finally {
        setDeletingMeetingId(null);
      }
    },
    [
      token,
      deletingMeetingId,
      effectiveNav,
      refreshCalendar,
      calendarAnchorDate,
      calendarViewMode,
      calendarScope,
      calendarIncludeInstant,
      setMeetings,
      setSelectedMeeting,
      setWorkspaceError,
    ],
  );

  const handleRescheduleOccurrence = useCallback(
    async (meetingId: string, body: UpdateMeetingOccurrenceInput) => {
      if (!token || reschedulingMeetingId) return;
      setReschedulingMeetingId(meetingId);
      setWorkspaceError(null);
      try {
        await api.updateMeetingOccurrence(token, meetingId, body);
        const currentRange = getCalendarQueryRange(calendarAnchorDate, calendarViewMode);
        const movedDate = body.newStartAt ? new Date(body.newStartAt) : null;
        const shouldJump =
          Boolean(movedDate) &&
          (movedDate!.getTime() < currentRange.from.getTime() ||
            movedDate!.getTime() > currentRange.to.getTime());
        const targetAnchor = shouldJump && movedDate ? movedDate : calendarAnchorDate;
        if (effectiveNav === "calendar" && shouldJump && movedDate)
          setCalendarAnchorDate(movedDate);
        await refreshCalendar(
          token,
          targetAnchor,
          calendarViewMode,
          calendarScope,
          calendarIncludeInstant,
        );
        setSelectedCalendarEvent(null);
      } finally {
        setReschedulingMeetingId(null);
      }
    },
    [
      token,
      reschedulingMeetingId,
      calendarAnchorDate,
      calendarViewMode,
      effectiveNav,
      refreshCalendar,
      calendarScope,
      calendarIncludeInstant,
      setWorkspaceError,
    ],
  );

  const handleRescheduleSeries = useCallback(
    async (
      meetingId: string,
      body: { scheduledAt: string; durationMinutes: number; notifyAttendees: ExchangeNotifyMode },
    ) => {
      if (!token || reschedulingMeetingId) return;
      setReschedulingMeetingId(meetingId);
      setWorkspaceError(null);
      try {
        const res = await api.updateMeeting(token, meetingId, body);
        const saved = res.meeting;
        setMeetings((prev) => prev.map((m) => (m.id === saved.id ? saved : m)));
        setSelectedMeeting((prev) => (prev?.id === saved.id ? saved : prev));
        const targetAnchor = saved.scheduledAt ? new Date(saved.scheduledAt) : calendarAnchorDate;
        if (effectiveNav === "calendar") {
          if (saved.scheduledAt) setCalendarAnchorDate(targetAnchor);
          await refreshCalendar(
            token,
            targetAnchor,
            calendarViewMode,
            calendarScope,
            calendarIncludeInstant,
          );
        }
        setSelectedCalendarEvent(null);
      } finally {
        setReschedulingMeetingId(null);
      }
    },
    [
      token,
      reschedulingMeetingId,
      calendarAnchorDate,
      effectiveNav,
      refreshCalendar,
      calendarViewMode,
      calendarScope,
      calendarIncludeInstant,
      setMeetings,
      setSelectedMeeting,
      setWorkspaceError,
    ],
  );

  const handleCancelOccurrence = useCallback(
    async (meetingId: string, body: CancelMeetingOccurrenceInput) => {
      if (!token || deletingMeetingId) return;
      setDeletingMeetingId(meetingId);
      setWorkspaceError(null);
      try {
        await api.cancelMeetingOccurrence(token, meetingId, body);
        setSelectedCalendarEvent(null);
        await refreshCalendar(
          token,
          calendarAnchorDate,
          calendarViewMode,
          calendarScope,
          calendarIncludeInstant,
        );
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось отменить встречу серии");
      } finally {
        setDeletingMeetingId(null);
      }
    },
    [
      token,
      deletingMeetingId,
      refreshCalendar,
      calendarAnchorDate,
      calendarViewMode,
      calendarScope,
      calendarIncludeInstant,
      setWorkspaceError,
    ],
  );

  const handleUpdateMeetingRsvp = useCallback(
    async (meetingId: string, status: MeetingRsvpStatus) => {
      if (!token || rsvpBusyMeetingId) return;
      setRsvpBusyMeetingId(meetingId);
      setWorkspaceError(null);
      try {
        const res = await api.updateMeetingRsvp(token, meetingId, status);
        const updated = res.meeting;
        setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        setSelectedMeeting((prev) => (prev?.id === updated.id ? updated : prev));
        setCalendarEvents((prev) =>
          prev.map((ev) => (ev.meetingId === updated.id ? { ...ev, meeting: updated } : ev)),
        );
        setSelectedCalendarEvent((prev) =>
          prev?.meetingId === updated.id ? { ...prev, meeting: updated } : prev,
        );
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось обновить статус участия",
        );
      } finally {
        setRsvpBusyMeetingId(null);
      }
    },
    [token, rsvpBusyMeetingId, setMeetings, setSelectedMeeting, setWorkspaceError],
  );

  const focusCalendarNotificationTarget = useCallback((target: CalendarNotifTarget) => {
    pendingSelectTargetRef.current = target;
    if (target.startAt) {
      const dt = new Date(target.startAt);
      if (Number.isFinite(dt.getTime())) setCalendarAnchorDate(dt);
    }
  }, []);

  const resetCalendarState = useCallback(() => {
    setCalendarEvents([]);
    setExternalCalendarEvents([]);
    setSelectedCalendarEvent(null);
    setSelectedExternalEvent(null);
    setMeetingModalOpen(false);
    setAiMeetingModalOpen(false);
    setMeetingModalInitial(null);
    setMeetingModalDate(null);
    setMeetingModalDraft(null);
  }, []);

  return {
    calendarAnchorDate,
    setCalendarAnchorDate,
    calendarViewMode,
    setCalendarViewMode,
    handleCalendarViewModeChange,
    calendarScope,
    setCalendarScope,
    calendarIncludeInstant,
    setCalendarIncludeInstant,
    calendarEvents,
    externalCalendarEvents,
    setExternalCalendarEvents,
    calendarLoading,
    selectedCalendarEvent,
    setSelectedCalendarEvent,
    selectedExternalEvent,
    setSelectedExternalEvent,
    rsvpBusyMeetingId,
    deletingMeetingId,
    syncingMeetingId,
    meetingModalOpen,
    setMeetingModalOpen,
    aiMeetingModalOpen,
    setAiMeetingModalOpen,
    meetingModalInitial,
    setMeetingModalInitial,
    meetingModalDate,
    setMeetingModalDate,
    meetingModalDraft,
    setMeetingModalDraft,
    meetingModalBusy,
    reschedulingMeetingId,
    calendarRefreshArgsRef,
    refreshCalendar,
    handleOpenCreateMeetingModal,
    handleOpenAiMeetingModal,
    handleOpenEditMeetingModal,
    handleDownloadMeetingIcs,
    handleSyncMeetingToExchange,
    handleSubmitMeetingModal,
    handleDeleteMeeting,
    handleRescheduleOccurrence,
    handleRescheduleSeries,
    handleCancelOccurrence,
    handleUpdateMeetingRsvp,
    focusCalendarNotificationTarget,
    unseenMeetingsCount: unseen.unseenMeetingsCount,
    setUnseenMeetingsCount: unseen.setUnseenMeetingsCount,
    highlightedNewKeys: unseen.highlightedNewKeys,
    markMeetingSeenNow: unseen.markMeetingSeenNow,
    resetCalendarState,
  };
}
