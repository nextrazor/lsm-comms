import {
  type CalendarEventDTO,
  type ExchangeExternalEventDTO,
  type MeetingSummary,
  makeUnseenMeetingKey,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { CalendarNotifTarget } from "./workspaceNotificationHandler";

const AUTO_MARK_SEEN_DELAY_MS = 2_500;

export function findCalendarNotificationTargetMatch(
  target: CalendarNotifTarget,
  events: CalendarEventDTO[],
  externalEvents: ExchangeExternalEventDTO[],
): { event: CalendarEventDTO | null; externalEvent: ExchangeExternalEventDTO | null } {
  if (target.externalEventId || target.ewsItemId) {
    const matched = externalEvents.find(
      (e) =>
        (target.externalEventId && e.id === target.externalEventId) ||
        (target.ewsItemId && e.ewsItemId === target.ewsItemId) ||
        (target.externalEventId && e.ewsItemId === target.externalEventId),
    );
    return { event: null, externalEvent: matched ?? null };
  }
  if (target.meetingId) {
    const exact = target.startAt
      ? events.find((e) => e.meetingId === target.meetingId && e.startAt === target.startAt)
      : undefined;
    return {
      event: exact ?? events.find((e) => e.meetingId === target.meetingId) ?? null,
      externalEvent: null,
    };
  }
  return { event: null, externalEvent: null };
}

export function useUnseenMeetingsHighlight(opts: {
  token: string | null;
  enabled: boolean;
  effectiveNav: string;
  calendarEvents: CalendarEventDTO[];
  externalEvents: ExchangeExternalEventDTO[];
  meetings: MeetingSummary[];
}) {
  const { token, enabled, effectiveNav, calendarEvents, externalEvents, meetings } = opts;
  const [unseenMeetingsCount, setUnseenMeetingsCount] = useState(0);
  const [highlightedNewKeys, setHighlightedNewKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const ackedInSessionRef = useRef<Set<string>>(new Set());

  const refreshUnseenCount = useCallback(async (authToken: string) => {
    try {
      const res = await api.getUnseenMeetingsCount(authToken);
      setUnseenMeetingsCount(res.unseenCount);
    } catch {
      /* ignore transient errors */
    }
  }, []);

  useEffect(() => {
    if (!token || !enabled) {
      setUnseenMeetingsCount(0);
      setHighlightedNewKeys(new Set());
      ackedInSessionRef.current.clear();
      return;
    }
    void refreshUnseenCount(token);
  }, [token, enabled, refreshUnseenCount]);

  // Clear local first-view highlights when navigating away from calendar/meetings so the next visit renders normally.
  const prevNavRef = useRef(effectiveNav);
  useEffect(() => {
    const prev = prevNavRef.current;
    prevNavRef.current = effectiveNav;
    const wasViewing = prev === "calendar" || prev === "meetings";
    const isViewing = effectiveNav === "calendar" || effectiveNav === "meetings";
    if (wasViewing && !isViewing) {
      setHighlightedNewKeys(new Set());
      ackedInSessionRef.current.clear();
    }
  }, [effectiveNav]);

  // Capture newly visible meetings into `highlightedNewKeys` and mark them seen on the server after a short delay.
  useEffect(() => {
    if (!token || !enabled) return;
    if (effectiveNav !== "calendar" && effectiveNav !== "meetings") return;

    const visibleLsmIds = new Set<string>();
    const visibleExtIds = new Set<string>();

    if (effectiveNav === "calendar") {
      for (const ev of calendarEvents) {
        if (ev.meeting.isNew) visibleLsmIds.add(ev.meetingId);
      }
      for (const ext of externalEvents) {
        if (ext.isNew) visibleExtIds.add(ext.ewsItemId);
      }
    } else if (effectiveNav === "meetings") {
      for (const m of meetings) {
        if (m.isNew) visibleLsmIds.add(m.id);
      }
    }

    const newlyVisibleKeys: string[] = [];
    for (const id of visibleLsmIds) newlyVisibleKeys.push(makeUnseenMeetingKey("lsm", id));
    for (const id of visibleExtIds) newlyVisibleKeys.push(makeUnseenMeetingKey("exchange", id));
    if (newlyVisibleKeys.length === 0) return;

    setHighlightedNewKeys((prev) => {
      let changed = false;
      for (const k of newlyVisibleKeys) {
        if (!prev.has(k)) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Set(prev);
      for (const k of newlyVisibleKeys) next.add(k);
      return next;
    });

    const toAckLsm = Array.from(visibleLsmIds).filter(
      (id) => !ackedInSessionRef.current.has(makeUnseenMeetingKey("lsm", id)),
    );
    const toAckExt = Array.from(visibleExtIds).filter(
      (id) => !ackedInSessionRef.current.has(makeUnseenMeetingKey("exchange", id)),
    );
    if (toAckLsm.length === 0 && toAckExt.length === 0) return;

    const timer = window.setTimeout(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      for (const id of toAckLsm) ackedInSessionRef.current.add(makeUnseenMeetingKey("lsm", id));
      for (const id of toAckExt)
        ackedInSessionRef.current.add(makeUnseenMeetingKey("exchange", id));
      void api
        .markCalendarMeetingsSeen(token, {
          ...(toAckLsm.length > 0 ? { meetingIds: toAckLsm } : {}),
          ...(toAckExt.length > 0 ? { externalEventIds: toAckExt } : {}),
        })
        .then((res) => setUnseenMeetingsCount(res.unseenCount))
        .catch(() => {});
    }, AUTO_MARK_SEEN_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [token, enabled, effectiveNav, calendarEvents, externalEvents, meetings]);

  const markMeetingSeenNow = useCallback(
    (source: "lsm" | "exchange", key: string) => {
      if (!token || !key) return;
      const fullKey = makeUnseenMeetingKey(source, key);
      if (ackedInSessionRef.current.has(fullKey)) return;
      ackedInSessionRef.current.add(fullKey);
      void api
        .markCalendarMeetingsSeen(
          token,
          source === "lsm" ? { meetingIds: [key] } : { externalEventIds: [key] },
        )
        .then((res) => setUnseenMeetingsCount(res.unseenCount))
        .catch(() => {});
    },
    [token],
  );

  return {
    unseenMeetingsCount,
    setUnseenMeetingsCount,
    highlightedNewKeys,
    markMeetingSeenNow,
    refreshUnseenCount,
  };
}
