import {
  type CalendarAvailabilityResponseDTO,
  formatZonedDateStr,
  formatZonedTimeStr,
  getLocalTimezone,
  parseDateInTimezone,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared/client";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { AvailabilityStatusStrip, BUSY_META } from "../../screens/calendar/AvailabilityStatusStrip";
import { SchedulingAssistantView } from "../../screens/calendar/SchedulingAssistantView";
import { useAppTheme } from "../../theme";
import type { PublicUser } from "../../types";
import { Badge } from "../../ui";
import type { MeetingAvailabilitySlotRenderProps } from "./MeetingFormModal";

export function createMeetingAvailabilityRenderers(opts: {
  serverUrl: string;
  token: string;
  users: PublicUser[];
  availableTags: string[];
  currentUserId: string;
  exchangeConnected: boolean;
  onOpenExchangeSettings?: () => void;
}) {
  const { serverUrl, token, users, availableTags, currentUserId, exchangeConnected } = opts;

  const parseProps = (p: MeetingAvailabilitySlotRenderProps) => {
    const tz = p.timezone || getLocalTimezone();
    const dt = p.proposedStartAt ? new Date(p.proposedStartAt) : new Date();
    const safeDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
    return {
      tz,
      dateStr: formatZonedDateStr(safeDt, tz),
      timeStr: formatZonedTimeStr(safeDt, tz),
    };
  };

  const renderAvailabilityStrip = (p: MeetingAvailabilitySlotRenderProps): ReactNode => {
    const { tz, dateStr, timeStr } = parseProps(p);
    return (
      <AvailabilityStatusStrip
        timezone={tz}
        exchangeConnected={exchangeConnected}
        query={{
          serverUrl,
          token,
          dateStr,
          timeStr,
          durationMinutes: p.durationMinutes,
          userIds: p.participantIds,
          emails: p.externalEmails,
          timezone: tz,
          exchangeConnected,
          excludeMeetingId: p.excludeMeetingId ?? null,
        }}
        onOpenAssistant={p.onOpenAssistant}
        onApplySlot={(slot: SuggestedTimeSlotDTO) => p.onApplySlot(slot.startAt)}
        onSummaryChange={p.onSummaryChange}
        initialData={p.initialData}
        onDataChange={p.onDataChange}
      />
    );
  };

  const renderSchedulingAssistant = (p: MeetingAvailabilitySlotRenderProps): ReactNode => {
    const { tz, dateStr, timeStr } = parseProps(p);
    return (
      <SchedulingAssistantView
        mode="embedded"
        serverUrl={serverUrl}
        token={token}
        users={users}
        availableTags={availableTags}
        currentUserId={currentUserId}
        dateStr={dateStr}
        timeStr={timeStr}
        durationMinutes={p.durationMinutes}
        timezone={tz}
        participantIds={p.participantIds}
        extraEmails={p.externalEmails}
        excludeMeetingId={p.excludeMeetingId ?? null}
        exchangeConnected={exchangeConnected}
        onOpenExchangeSettings={opts.onOpenExchangeSettings}
        onChangeParticipants={p.onChangeParticipantIds}
        onChangeExtraEmails={p.onChangeExternalEmails}
        onSummaryChange={p.onSummaryChange}
        initialData={p.initialData}
        onDataChange={p.onDataChange}
        onChangeDate={(nextDate: string) => {
          const dt = parseDateInTimezone(nextDate, timeStr, tz);
          if (dt) p.onChangeStartAt(dt.toISOString());
        }}
        onChangeTime={(nextTime: string) => {
          const dt = parseDateInTimezone(dateStr, nextTime, tz);
          if (dt) p.onChangeStartAt(dt.toISOString());
        }}
        onChangeDateTime={(nextDate: string, nextTime: string) => {
          const dt = parseDateInTimezone(nextDate, nextTime, tz);
          if (dt) p.onChangeStartAt(dt.toISOString());
        }}
        onChangeDuration={p.onChangeDurationMinutes}
      />
    );
  };

  const renderAvailabilitySummary = (p: {
    availability: CalendarAvailabilityResponseDTO | null;
    timezone: string;
    proposedStartAt: string | null;
  }): ReactNode => {
    if (!p.availability) return null;
    return <AiAvailabilitySummaryCard data={p.availability} />;
  };

  return { renderAvailabilityStrip, renderSchedulingAssistant, renderAvailabilitySummary };
}

function AiAvailabilitySummaryCard({ data }: { data: CalendarAvailabilityResponseDTO }) {
  const { colors } = useAppTheme();
  const s = data.proposedSummary;
  if (!s) return null;
  const conflicts = data.attendees.filter((x) => x.selectedSlotStatus !== "free");
  return (
    <View
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: s.allFree ? colors.successBorder : colors.warningBorder,
        backgroundColor: s.allFree ? colors.successSurface : colors.warningSurface,
        padding: 9,
        gap: 4,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text
          style={{
            color:
              s.conflictCount > 0 || s.tentativeCount > 0 ? colors.warningText : colors.successText,
            fontSize: 12,
            fontWeight: "700",
          }}
        >
          {s.conflictCount > 0
            ? `Конфликт времени (${s.conflictCount} из ${s.totalCount})`
            : s.tentativeCount > 0
              ? `Под вопросом (${s.tentativeCount} из ${s.totalCount})`
              : s.freeCount >= s.totalCount
                ? `Все свободны (${s.freeCount}/${s.totalCount})`
                : `Конфликтов нет (${s.freeCount}/${s.totalCount})`}
        </Text>
        <Badge
          label={data.ewsUsed ? "Exchange EWS" : "Локально"}
          tone={data.ewsUsed ? "cyan" : "neutral"}
        />
      </View>
      {conflicts.slice(0, 4).map((c) => (
        <Text
          key={c.email || c.userId || c.displayName}
          style={{ color: colors.textSecondary, fontSize: 11.5 }}
        >
          • {c.displayName}: {BUSY_META[c.selectedSlotStatus]?.shortLabel ?? c.selectedSlotStatus}
        </Text>
      ))}
    </View>
  );
}
