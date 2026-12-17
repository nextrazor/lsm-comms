import {
  type ExchangeCalendarAttendeeDTO,
  type ExchangeExternalEventDTO,
  type ExternalRsvpTone,
  formatExternalRsvpStatus,
  groupExternalAttendees,
} from "@lsm/shared/client";
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  Mail,
  MapPin,
  Maximize2,
  Minimize2,
  Repeat,
  Server,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatTimeHM, getBrowserTimezone, getZonedDayOffset } from "../../lib/dateTime";
import { interceptAppLinkClick } from "../../lib/inviteLinkIntercept";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { EmailHtmlRenderer } from "../mail/EmailHtmlRenderer";

const TONE_BADGE_CLASSES: Record<ExternalRsvpTone, string> = {
  success: "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  warning: "border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300",
  danger: "border-rose-500/35 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  neutral: "border-line bg-tint text-fg-muted",
};

function AttendeeListGroup({
  title,
  attendees,
  organizerEmail,
  showHeading,
}: {
  title: string;
  attendees: ExchangeCalendarAttendeeDTO[];
  organizerEmail: string | null;
  showHeading: boolean;
}) {
  if (attendees.length === 0) return null;
  const normOrg = organizerEmail?.trim().toLowerCase() ?? "";
  const seen = new Map<string, number>();

  return (
    <div className="space-y-1.5">
      {showHeading && (
        <div className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
          {title} ({attendees.length})
        </div>
      )}
      <div className="space-y-1">
        {attendees.map((att) => {
          const base = `${att.email || att.name || "attendee"}-${att.type ?? ""}-${att.responseType ?? ""}`;
          const count = seen.get(base) ?? 0;
          seen.set(base, count + 1);
          const displayLabel = att.name || att.email;
          const rsvp = formatExternalRsvpStatus(att.responseType);
          const isOrganizer =
            (Boolean(normOrg) && att.email.trim().toLowerCase() === normOrg) ||
            att.responseType?.trim().toLowerCase() === "organizer";
          return (
            <div
              key={`${base}#${count}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas/65 px-2.5 py-2"
            >
              <div className="flex min-w-0 items-center gap-2">
                <div
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(displayLabel)}`}
                >
                  {getInitials(displayLabel)}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-fg">{displayLabel}</span>
                    {isOrganizer && (
                      <span className="shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-800 dark:bg-cyan-500/20 dark:text-cyan-300">
                        Организатор
                      </span>
                    )}
                  </div>
                  {att.email && att.name && att.name !== att.email && (
                    <div className="truncate text-[10px] text-fg-dim">{att.email}</div>
                  )}
                </div>
              </div>
              {att.responseType && !isOrganizer && (
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${TONE_BADGE_CLASSES[rsvp.tone]}`}
                >
                  {rsvp.label}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface ExternalEventDetailPanelProps {
  event: ExchangeExternalEventDTO;
  onClose: () => void;
}

export function ExternalEventDetailPanel({ event, onClose }: ExternalEventDetailPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [bodyViewMode, setBodyViewMode] = useState<"html" | "text">("html");
  const [copiedEmails, setCopiedEmails] = useState(false);
  const [copiedLoc, setCopiedLoc] = useState(false);

  const eventKey = event.id;
  useEffect(() => {
    if (!eventKey) return;
    setBodyViewMode(event.bodyHtml?.trim() ? "html" : "text");
    setCopiedEmails(false);
    setCopiedLoc(false);
  }, [eventKey, event.bodyHtml]);

  const grouped = useMemo(() => groupExternalAttendees(event.attendees), [event.attendees]);
  const hasMultipleGroups =
    [grouped.required.length > 0, grouped.optional.length > 0, grouped.resources.length > 0].filter(
      Boolean,
    ).length > 1;
  const hasHtml = Boolean(event.bodyHtml?.trim());
  const hasBody = Boolean(
    event.bodyHtml?.trim() || event.bodyText?.trim() || event.bodyPreview?.trim(),
  );
  const myRsvp = event.myResponseType ? formatExternalRsvpStatus(event.myResponseType) : null;
  const loc = event.location?.trim() ?? "";
  const isUrlLoc = /^https?:\/\//i.test(loc);

  const copyEmailsList = () => {
    if (grouped.allEmails.length === 0) return;
    void navigator.clipboard?.writeText(grouped.allEmails.join("; ")).then(() => {
      setCopiedEmails(true);
      window.setTimeout(() => setCopiedEmails(false), 1800);
    });
  };

  const copyLocation = () => {
    if (!loc) return;
    void navigator.clipboard?.writeText(loc).then(() => {
      setCopiedLoc(true);
      window.setTimeout(() => setCopiedLoc(false), 1800);
    });
  };

  return (
    <aside
      data-testid="calendar-external-event-detail"
      className={`flex w-full shrink-0 flex-col border-l border-line bg-surface-subtle shadow-2xl transition-[max-width] duration-150 ${expanded ? "max-w-[560px]" : "max-w-[380px]"}`}
    >
      <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-cyan-700 dark:text-cyan-400">
            <Server className="h-3.5 w-3.5 shrink-0" />
            <span>Outlook / Exchange</span>
            {event.isRecurring && (
              <span className="inline-flex items-center gap-0.5 rounded-full border border-cyan-500/35 bg-cyan-500/12 px-1.5 py-0.5 text-[10px] text-cyan-800 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-cyan-200">
                <Repeat className="h-2.5 w-2.5" />
                Повтор
              </span>
            )}
            {myRsvp && (
              <span
                className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${TONE_BADGE_CLASSES[myRsvp.tone]}`}
              >
                {myRsvp.label}
              </span>
            )}
          </div>
          <h2 className="mt-1 text-base font-semibold text-fg break-words">{event.subject}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? "Сузить панель" : "Расширить панель"}
            title={expanded ? "Сузить панель" : "Расширить панель для чтения письма"}
            className="hidden sm:inline-flex rounded-full p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            {expanded ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть детали"
            className="rounded-full p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="lsm-scroll flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        <div className="rounded-xl border border-line bg-canvas/75 p-3 space-y-2">
          <div className="flex items-start gap-2.5 text-fg">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
            <div>
              <div className="font-medium capitalize">
                {new Date(event.startAt).toLocaleDateString("ru-RU", {
                  weekday: "long",
                  day: "2-digit",
                  month: "long",
                  year: "numeric",
                })}
              </div>
              <div className="text-fg-muted tabular-nums">
                {event.isAllDay ? (
                  "Весь день"
                ) : (
                  <>
                    {formatTimeHM(new Date(event.startAt))} – {formatTimeHM(new Date(event.endAt))}
                    {(() => {
                      const dayOff = getZonedDayOffset(
                        event.startAt,
                        event.endAt,
                        getBrowserTimezone(),
                      );
                      return dayOff > 0 ? (
                        <span className="ml-1 font-medium text-accent">(+{dayOff} д.)</span>
                      ) : null;
                    })()}
                  </>
                )}
              </div>
            </div>
          </div>

          {loc && (
            <div className="flex items-start gap-2.5 border-t border-line pt-2 text-fg">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
              <div className="min-w-0 flex-1 break-all">
                {isUrlLoc ? (
                  <a
                    href={loc}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => interceptAppLinkClick(e, loc)}
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                  >
                    <span>{loc}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                ) : (
                  <span>{loc}</span>
                )}
              </div>
              <button
                type="button"
                onClick={copyLocation}
                aria-label="Скопировать место проведения"
                className="shrink-0 rounded p-1 text-fg-muted hover:bg-surface-hover hover:text-fg"
              >
                {copiedLoc ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          )}

          {(event.organizerName || event.organizerEmail) && (
            <div className="border-t border-line pt-2 text-fg-muted">
              Организатор:{" "}
              <span className="font-medium text-fg">
                {event.organizerName || event.organizerEmail}
              </span>
              {event.organizerName &&
                event.organizerEmail &&
                event.organizerName !== event.organizerEmail && (
                  <span className="ml-1 text-[11px] text-fg-muted">({event.organizerEmail})</span>
                )}
            </div>
          )}
        </div>

        <div className="space-y-1.5" data-testid="calendar-external-event-body">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
              <Mail className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
              <span>Текст письма</span>
            </div>
            {hasHtml && (
              <div className="inline-flex rounded-lg border border-line-strong bg-canvas p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setBodyViewMode("html")}
                  className={`rounded px-2 py-0.5 font-medium transition ${bodyViewMode === "html" ? "bg-cyan-500/20 text-cyan-900 dark:bg-cyan-500/25 dark:text-cyan-100" : "text-fg-muted hover:text-fg"}`}
                >
                  HTML
                </button>
                <button
                  type="button"
                  onClick={() => setBodyViewMode("text")}
                  className={`rounded px-2 py-0.5 font-medium transition ${bodyViewMode === "text" ? "bg-cyan-500/20 text-cyan-900 dark:bg-cyan-500/25 dark:text-cyan-100" : "text-fg-muted hover:text-fg"}`}
                >
                  Текст
                </button>
              </div>
            )}
          </div>
          {hasBody ? (
            <EmailHtmlRenderer
              messageId={`cal-ext-${event.id}`}
              bodyHtml={event.bodyHtml ?? null}
              bodyText={event.bodyText ?? null}
              bodyPreview={event.bodyPreview}
              fromEmail={event.organizerEmail}
              viewModeOverride={hasHtml ? bodyViewMode : "text"}
              defaultTheme="auto"
              autoLoadExternalImages={false}
              collapseQuotedText={true}
            />
          ) : (
            <div className="rounded-xl border border-line bg-canvas/55 px-3 py-2.5 text-[11px] text-fg-dim">
              В приглашении нет текста письма
            </div>
          )}
        </div>

        <div className="space-y-2" data-testid="calendar-external-event-attendees">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
              <Users className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
              <span>Участники ({grouped.total})</span>
            </div>
            {grouped.allEmails.length > 0 && (
              <button
                type="button"
                onClick={copyEmailsList}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas/80 px-2 py-1 text-[10px] font-medium text-fg-secondary hover:bg-surface-elevated transition"
              >
                {copiedEmails ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    <span>Скопировано</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3 text-fg-muted" />
                    <span>Email ({grouped.allEmails.length})</span>
                  </>
                )}
              </button>
            )}
          </div>

          {grouped.total > 0 ? (
            <div className="space-y-3">
              <AttendeeListGroup
                title="Обязательные"
                attendees={grouped.required}
                organizerEmail={event.organizerEmail}
                showHeading={hasMultipleGroups}
              />
              <AttendeeListGroup
                title="Необязательные"
                attendees={grouped.optional}
                organizerEmail={event.organizerEmail}
                showHeading={true}
              />
              <AttendeeListGroup
                title="Переговорные и ресурсы"
                attendees={grouped.resources}
                organizerEmail={event.organizerEmail}
                showHeading={true}
              />
            </div>
          ) : (
            <div className="rounded-xl border border-line bg-canvas/55 px-3 py-2.5 text-[11px] text-fg-dim">
              Список участников не указан
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
