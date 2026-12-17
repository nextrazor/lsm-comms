import {
  type CalendarEventDTO,
  type ExchangeExternalEventDTO,
  type MeetingSummary,
  makeUnseenMeetingKey,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { mobileApi } from "../api";

const AUTO_MARK_SEEN_DELAY_MS = 2_500;

export function useMobileUnseenMeetingsHighlight(opts: {
  serverUrl: string;
  token: string | null;
  enabled: boolean;
  events?: CalendarEventDTO[];
  externalEvents?: ExchangeExternalEventDTO[];
  meetings?: MeetingSummary[];
  onUnseenCountChange?: (count: number) => void;
}) {
  const { serverUrl, token, enabled, events, externalEvents, meetings, onUnseenCountChange } = opts;
  const [highlightedKeys, setHighlightedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const ackedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!token || !enabled) return;
    const visibleLsmIds = new Set<string>();
    const visibleExtIds = new Set<string>();
    for (const ev of events ?? []) {
      if (ev.meeting.isNew) visibleLsmIds.add(ev.meetingId);
    }
    for (const ext of externalEvents ?? []) {
      if (ext.isNew) visibleExtIds.add(ext.ewsItemId);
    }
    for (const m of meetings ?? []) {
      if (m.isNew) visibleLsmIds.add(m.id);
    }
    const keys: string[] = [];
    for (const id of visibleLsmIds) keys.push(makeUnseenMeetingKey("lsm", id));
    for (const id of visibleExtIds) keys.push(makeUnseenMeetingKey("exchange", id));
    if (keys.length === 0) return;

    setHighlightedKeys((prev) => {
      if (keys.every((k) => prev.has(k))) return prev;
      const next = new Set(prev);
      for (const k of keys) next.add(k);
      return next;
    });

    const toAckLsm = Array.from(visibleLsmIds).filter(
      (id) => !ackedRef.current.has(makeUnseenMeetingKey("lsm", id)),
    );
    const toAckExt = Array.from(visibleExtIds).filter(
      (id) => !ackedRef.current.has(makeUnseenMeetingKey("exchange", id)),
    );
    if (toAckLsm.length === 0 && toAckExt.length === 0) return;

    const timer = setTimeout(() => {
      for (const id of toAckLsm) ackedRef.current.add(makeUnseenMeetingKey("lsm", id));
      for (const id of toAckExt) ackedRef.current.add(makeUnseenMeetingKey("exchange", id));
      void mobileApi
        .markCalendarMeetingsSeen(serverUrl, token, {
          ...(toAckLsm.length > 0 ? { meetingIds: toAckLsm } : {}),
          ...(toAckExt.length > 0 ? { externalEventIds: toAckExt } : {}),
        })
        .then((res) => onUnseenCountChange?.(res.unseenCount))
        .catch(() => {});
    }, AUTO_MARK_SEEN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [serverUrl, token, enabled, events, externalEvents, meetings, onUnseenCountChange]);

  const markSeenNow = useCallback(
    (source: "lsm" | "exchange", id: string) => {
      if (!token || !id) return;
      const fullKey = makeUnseenMeetingKey(source, id);
      if (ackedRef.current.has(fullKey)) return;
      ackedRef.current.add(fullKey);
      void mobileApi
        .markCalendarMeetingsSeen(
          serverUrl,
          token,
          source === "lsm" ? { meetingIds: [id] } : { externalEventIds: [id] },
        )
        .then((res) => onUnseenCountChange?.(res.unseenCount))
        .catch(() => {});
    },
    [serverUrl, token, onUnseenCountChange],
  );

  const isHighlighted = useCallback(
    (source: "lsm" | "exchange", id: string, isNew?: boolean) =>
      Boolean(isNew || highlightedKeys.has(makeUnseenMeetingKey(source, id))),
    [highlightedKeys],
  );

  return { highlightedKeys, markSeenNow, isHighlighted };
}
