import {
  type CalendarEventDTO,
  type CalendarScope,
  type CalendarViewMode,
  type CancelMeetingOccurrenceInput,
  type ExchangeExternalEventDTO,
  type ExchangeNotifyMode,
  getCalendarQueryRange,
  isPersistableCalendarViewMode,
  type MeetingRsvpStatus,
  type MeetingSummary,
  type UpdateMeetingOccurrenceInput,
} from "@lsm/shared/client";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import { mobileApi } from "../api";
import { getCalendarViewMode, saveCalendarViewMode } from "../storage";
import { copyText, hapticSuccess } from "../ui";

export interface UseCalendarDomainOptions {
  serverUrl: string;
  token: string | null;
  enabled: boolean;
  onRefreshMeetings?: () => Promise<void>;
  onError?: (msg: string) => void;
  onToast?: (msg: string) => void;
}

export function useCalendarDomain({
  serverUrl,
  token,
  enabled,
  onRefreshMeetings,
  onError,
  onToast,
}: UseCalendarDomainOptions) {
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [viewMode, setViewMode] = useState<CalendarViewMode>("agenda");
  const [viewHydrated, setViewHydrated] = useState(false);
  const [scope, setScope] = useState<CalendarScope>("mine");
  const [includeInstant, setIncludeInstant] = useState(false);
  const [events, setEvents] = useState<CalendarEventDTO[]>([]);
  const [externalEvents, setExternalEvents] = useState<ExchangeExternalEventDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEventDTO | null>(null);
  const [selectedExternalEvent, setSelectedExternalEvent] =
    useState<ExchangeExternalEventDTO | null>(null);
  const [copiedMeetingId, setCopiedMeetingId] = useState<string | null>(null);
  const [rsvpBusyMeetingId, setRsvpBusyMeetingId] = useState<string | null>(null);
  const [deletingMeetingId, setDeletingMeetingId] = useState<string | null>(null);
  const [reschedulingMeetingId, setReschedulingMeetingId] = useState<string | null>(null);
  const [syncingMeetingId, setSyncingMeetingId] = useState<string | null>(null);
  const [exchangeSyncing, setExchangeSyncing] = useState(false);

  const reqIdRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    void getCalendarViewMode()
      .then((saved) => {
        if (active) setViewMode(saved);
      })
      .finally(() => {
        if (active) setViewHydrated(true);
      });
    return () => {
      active = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleViewModeChange = useCallback((next: CalendarViewMode) => {
    setViewMode(next);
    if (isPersistableCalendarViewMode(next)) {
      void saveCalendarViewMode(next);
    }
  }, []);

  const fetchCalendar = useCallback(
    async (
      targetAnchor = anchorDate,
      targetMode = viewMode,
      targetScope = scope,
      targetInstant = includeInstant,
    ) => {
      if (!token) return;
      const reqId = ++reqIdRef.current;
      const { from, to } = getCalendarQueryRange(targetAnchor, targetMode);
      setLoading(true);
      setError(null);
      try {
        const res = await mobileApi.listCalendarEvents(serverUrl, token, {
          from: from.toISOString(),
          to: to.toISOString(),
          scope: targetScope,
          includeInstant: targetInstant,
        });
        if (reqId !== reqIdRef.current) return;
        setEvents(res.events);
        setExternalEvents(res.externalEvents ?? []);
        setSelectedEvent((prev) =>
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
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        const msg = err instanceof Error ? err.message : "Не удалось загрузить события календаря";
        setError(msg);
        onError?.(msg);
      } finally {
        if (reqId === reqIdRef.current) setLoading(false);
      }
    },
    [anchorDate, includeInstant, onError, scope, serverUrl, token, viewMode],
  );

  const refresh = useCallback(async () => {
    await fetchCalendar(anchorDate, viewMode, scope, includeInstant);
  }, [anchorDate, fetchCalendar, includeInstant, scope, viewMode]);

  useEffect(() => {
    if (!enabled || !token || !viewHydrated) return;
    void fetchCalendar(anchorDate, viewMode, scope, includeInstant);
  }, [anchorDate, enabled, fetchCalendar, includeInstant, scope, token, viewHydrated, viewMode]);

  const handleCopyLink = useCallback(
    async (meeting: MeetingSummary) => {
      const link = `${serverUrl.replace(/\/+$/, "")}/m/${meeting.inviteSlug}`;
      const ok = await copyText(link);
      if (!ok) {
        onError?.("Не удалось скопировать ссылку");
        return;
      }
      setCopiedMeetingId(meeting.id);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedMeetingId((cur) => (cur === meeting.id ? null : cur));
      }, 2000);
      onToast?.("Ссылка на встречу скопирована");
    },
    [onError, onToast, serverUrl],
  );

  const handleDownloadIcs = useCallback(
    async (meeting: MeetingSummary) => {
      if (!token) return;
      const url = mobileApi.getMeetingIcsUrl(serverUrl, token, meeting.id);
      try {
        const cleanSlug = meeting.inviteSlug.replace(/[^a-zA-Z0-9._-]+/g, "_");
        const target = new File(Paths.cache, `lsm-meeting-${cleanSlug}.ics`);
        const downloaded = await File.downloadFileAsync(url, target, {
          idempotent: true,
          headers: { Authorization: `Bearer ${token}` },
        });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(downloaded.uri, {
            mimeType: "text/calendar",
            dialogTitle: `${meeting.title}.ics`,
            UTI: "public.calendar-event",
          });
        } else {
          await Linking.openURL(url);
        }
      } catch (err) {
        try {
          await Linking.openURL(url);
        } catch {
          onError?.(err instanceof Error ? err.message : "Не удалось скачать .ics файл");
        }
      }
    },
    [onError, serverUrl, token],
  );

  const handleSyncMeetingToExchange = useCallback(
    async (meeting: MeetingSummary) => {
      if (!token || syncingMeetingId) return;
      setSyncingMeetingId(meeting.id);
      try {
        await mobileApi.syncMeetingToExchange(serverUrl, token, meeting.id);
        hapticSuccess();
        onToast?.("Встреча отправлена в Exchange");
        await onRefreshMeetings?.();
        await refresh();
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Не удалось отправить встречу в Exchange");
      } finally {
        setSyncingMeetingId(null);
      }
    },
    [onError, onRefreshMeetings, onToast, refresh, serverUrl, syncingMeetingId, token],
  );

  const handleSyncExchangeCalendar = useCallback(async () => {
    if (!token || exchangeSyncing) return;
    setExchangeSyncing(true);
    try {
      const res = await mobileApi.syncExchangeCalendar(serverUrl, token);
      hapticSuccess();
      onToast?.(
        res.importedCount > 0
          ? `Синхронизировано событий: ${res.importedCount}`
          : "Календарь Exchange актуален",
      );
      await onRefreshMeetings?.();
      await refresh();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Не удалось синхронизировать Exchange");
    } finally {
      setExchangeSyncing(false);
    }
  }, [exchangeSyncing, onError, onRefreshMeetings, onToast, refresh, serverUrl, token]);

  const handleUpdateRsvp = useCallback(
    async (meetingId: string, status: MeetingRsvpStatus) => {
      if (!token || rsvpBusyMeetingId) return;
      setRsvpBusyMeetingId(meetingId);
      try {
        const res = await mobileApi.updateMeetingRsvp(serverUrl, token, meetingId, status);
        const updated = res.meeting;
        hapticSuccess();
        setEvents((prev) =>
          prev.map((ev) => (ev.meetingId === updated.id ? { ...ev, meeting: updated } : ev)),
        );
        setSelectedEvent((prev) =>
          prev?.meetingId === updated.id ? { ...prev, meeting: updated } : prev,
        );
        await onRefreshMeetings?.();
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Не удалось обновить статус участия");
      } finally {
        setRsvpBusyMeetingId(null);
      }
    },
    [onError, onRefreshMeetings, rsvpBusyMeetingId, serverUrl, token],
  );

  const handleDeleteMeeting = useCallback(
    async (meetingId: string, notify?: ExchangeNotifyMode) => {
      if (!token || deletingMeetingId) return;
      setDeletingMeetingId(meetingId);
      try {
        await mobileApi.deleteMeeting(serverUrl, token, meetingId, notify);
        setSelectedEvent((prev) => (prev?.meetingId === meetingId ? null : prev));
        onToast?.("Встреча удалена");
        await onRefreshMeetings?.();
        await refresh();
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Не удалось удалить встречу");
      } finally {
        setDeletingMeetingId(null);
      }
    },
    [deletingMeetingId, onError, onRefreshMeetings, onToast, refresh, serverUrl, token],
  );

  const handleCancelOccurrence = useCallback(
    async (meetingId: string, body: CancelMeetingOccurrenceInput) => {
      if (!token || deletingMeetingId) return;
      setDeletingMeetingId(meetingId);
      try {
        await mobileApi.cancelMeetingOccurrence(serverUrl, token, meetingId, body);
        setSelectedEvent(null);
        onToast?.("Экземпляр встречи отменён");
        await refresh();
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Не удалось отменить встречу серии");
      } finally {
        setDeletingMeetingId(null);
      }
    },
    [deletingMeetingId, onError, onToast, refresh, serverUrl, token],
  );

  const handleRescheduleOccurrence = useCallback(
    async (meetingId: string, body: UpdateMeetingOccurrenceInput) => {
      if (!token || reschedulingMeetingId) return;
      setReschedulingMeetingId(meetingId);
      try {
        await mobileApi.updateMeetingOccurrence(serverUrl, token, meetingId, body);
        const currentRange = getCalendarQueryRange(anchorDate, viewMode);
        const movedDate = body.newStartAt ? new Date(body.newStartAt) : null;
        const shouldJump = Boolean(
          movedDate &&
            (movedDate.getTime() < currentRange.from.getTime() ||
              movedDate.getTime() > currentRange.to.getTime()),
        );
        const nextAnchor = shouldJump && movedDate ? movedDate : anchorDate;
        if (shouldJump && movedDate) setAnchorDate(movedDate);
        await fetchCalendar(nextAnchor, viewMode, scope, includeInstant);
        setSelectedEvent(null);
        hapticSuccess();
        onToast?.("Встреча перенесена");
      } finally {
        setReschedulingMeetingId(null);
      }
    },
    [
      anchorDate,
      fetchCalendar,
      includeInstant,
      onToast,
      reschedulingMeetingId,
      scope,
      serverUrl,
      token,
      viewMode,
    ],
  );

  const handleRescheduleSeries = useCallback(
    async (
      meetingId: string,
      body: { scheduledAt: string; durationMinutes: number; notifyAttendees: ExchangeNotifyMode },
    ) => {
      if (!token || reschedulingMeetingId) return;
      setReschedulingMeetingId(meetingId);
      try {
        const res = await mobileApi.updateMeeting(serverUrl, token, meetingId, body);
        const nextAnchor = res.meeting.scheduledAt ? new Date(res.meeting.scheduledAt) : anchorDate;
        if (res.meeting.scheduledAt) setAnchorDate(nextAnchor);
        await onRefreshMeetings?.();
        await fetchCalendar(nextAnchor, viewMode, scope, includeInstant);
        setSelectedEvent(null);
        hapticSuccess();
        onToast?.("Серия встреч перенесена");
      } finally {
        setReschedulingMeetingId(null);
      }
    },
    [
      anchorDate,
      fetchCalendar,
      includeInstant,
      onRefreshMeetings,
      onToast,
      reschedulingMeetingId,
      scope,
      serverUrl,
      token,
      viewMode,
    ],
  );

  return {
    anchorDate,
    setAnchorDate,
    viewMode,
    handleViewModeChange,
    scope,
    setScope,
    includeInstant,
    setIncludeInstant,
    events,
    externalEvents,
    loading,
    error,
    selectedEvent,
    setSelectedEvent,
    selectedExternalEvent,
    setSelectedExternalEvent,
    copiedMeetingId,
    rsvpBusyMeetingId,
    deletingMeetingId,
    reschedulingMeetingId,
    syncingMeetingId,
    exchangeSyncing,
    refresh,
    handleCopyLink,
    handleDownloadIcs,
    handleSyncMeetingToExchange,
    handleSyncExchangeCalendar,
    handleUpdateRsvp,
    handleDeleteMeeting,
    handleCancelOccurrence,
    handleRescheduleOccurrence,
    handleRescheduleSeries,
  };
}
