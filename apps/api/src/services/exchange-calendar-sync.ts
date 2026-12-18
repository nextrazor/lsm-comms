import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { callSessions, exchangeExternalEvents, exchangeMeetingLinks } from "../db/schema.js";
import { type EwsCalendarEventItem, ewsFindCalendarEvents } from "./ews.js";
import { runExchangeSyncForUser } from "./exchange-sync.js";
import {
  notifyNewExchangeMeetings,
  notifyRescheduledExchangeMeetings,
  type RescheduledExchangeEvent,
} from "./meeting-invite-notify.js";

const INVITE_SLUG_REGEX = /\/m\/([a-z0-9-]{6,32})/i;

export function findRescheduledExchangeEvents(params: {
  existingById: ReadonlyMap<
    string,
    Pick<typeof exchangeExternalEvents.$inferSelect, "startAt" | "endAt" | "isCancelled">
  >;
  nextEvents: ReadonlyArray<EwsCalendarEventItem>;
  insertedIdByEwsId: ReadonlyMap<string, string>;
  selfEmail: string;
  nowMs: number;
}): RescheduledExchangeEvent[] {
  const { existingById, nextEvents, insertedIdByEwsId, selfEmail, nowMs } = params;
  const out: RescheduledExchangeEvent[] = [];
  for (const ev of nextEvents) {
    const prev = existingById.get(ev.ewsItemId);
    if (!prev || ev.isCancelled) continue;
    const nextStartMs = Date.parse(ev.startAt);
    const nextEndMs = Date.parse(ev.endAt);
    if (!Number.isFinite(nextStartMs) || !Number.isFinite(nextEndMs) || nextEndMs <= nowMs) {
      continue;
    }
    const resp = ev.myResponseType?.trim().toLowerCase();
    if (resp === "decline" || resp === "organizer") continue;
    if (ev.organizerEmail && ev.organizerEmail.trim().toLowerCase() === selfEmail) continue;
    if (prev.startAt.getTime() === nextStartMs && prev.endAt.getTime() === nextEndMs) continue;
    out.push({
      id: insertedIdByEwsId.get(ev.ewsItemId),
      ewsItemId: ev.ewsItemId,
      subject: ev.subject,
      startAt: ev.startAt,
      endAt: ev.endAt,
      previousStartAt: prev.startAt.toISOString(),
      previousEndAt: prev.endAt.toISOString(),
      location: ev.location,
      organizerName: ev.organizerName,
      organizerEmail: ev.organizerEmail,
      isRecurring: ev.isRecurring,
    });
  }
  return out;
}

export async function syncUserCalendarFromExchange(
  userId: string,
  options?: { forceHydrate?: boolean },
): Promise<{ importedCount: number; skippedDuplicates: number }> {
  return runExchangeSyncForUser(userId, "calendar", async (account, config) => {
    const now = Date.now();
    const [existingRows, linkedRows] = await Promise.all([
      db.select().from(exchangeExternalEvents).where(eq(exchangeExternalEvents.userId, userId)),
      db
        .select({ ewsItemId: exchangeMeetingLinks.ewsItemId })
        .from(exchangeMeetingLinks)
        .where(eq(exchangeMeetingLinks.userId, userId)),
    ]);

    const existingById = new Map(existingRows.map((r) => [r.ewsItemId, r]));
    const skipHydrateChangeKeys = new Map<string, string>();
    if (!options?.forceHydrate) {
      for (const row of existingRows) {
        if (row.detailsHydratedAt && row.ewsChangeKey) {
          skipHydrateChangeKeys.set(row.ewsItemId, row.ewsChangeKey);
        }
      }
    }

    const rawEvents = await ewsFindCalendarEvents(
      config,
      new Date(now - 30 * 86_400_000).toISOString(),
      new Date(now + 90 * 86_400_000).toISOString(),
      skipHydrateChangeKeys.size > 0 ? { skipHydrateChangeKeys } : undefined,
    );

    const ewsEvents: Array<EwsCalendarEventItem & { hydratedAt: Date | null }> = rawEvents.map(
      (ev) => {
        if (ev.detailsHydrated) return { ...ev, hydratedAt: new Date() };
        const prev = existingById.get(ev.ewsItemId);
        if (prev?.detailsHydratedAt && prev.ewsChangeKey && prev.ewsChangeKey === ev.ewsChangeKey) {
          return {
            ...ev,
            bodyPreview: prev.bodyPreview,
            bodyText: prev.bodyText,
            bodyHtml: prev.bodyHtml,
            attendees: Array.isArray(prev.attendees) ? prev.attendees : [],
            detailsHydrated: true,
            hydratedAt: prev.detailsHydratedAt,
          };
        }
        return { ...ev, hydratedAt: null };
      },
    );

    const linkedIds = new Set(linkedRows.map((r) => r.ewsItemId));
    const candidateSlugs = Array.from(
      new Set(
        ewsEvents
          .filter((e) => !linkedIds.has(e.ewsItemId))
          .map(
            (e) =>
              `${e.location ?? ""} ${e.bodyText ?? e.bodyPreview ?? ""}`.match(
                INVITE_SLUG_REGEX,
              )?.[1],
          )
          .filter((s): s is string => Boolean(s)),
      ),
    );
    const knownSlugs = new Set(
      (candidateSlugs.length > 0
        ? await db
            .select({ inviteSlug: callSessions.inviteSlug })
            .from(callSessions)
            .where(
              and(
                eq(callSessions.kind, "meeting"),
                inArray(callSessions.inviteSlug, candidateSlugs),
              ),
            )
        : []
      ).map((m) => m.inviteSlug),
    );

    const filtered: typeof ewsEvents = [];
    let skippedDuplicates = 0;
    for (const ev of ewsEvents) {
      const slug = `${ev.location ?? ""} ${ev.bodyText ?? ev.bodyPreview ?? ""}`.match(
        INVITE_SLUG_REGEX,
      )?.[1];
      if (linkedIds.has(ev.ewsItemId) || (slug && knownSlugs.has(slug))) {
        skippedDuplicates += 1;
        continue;
      }
      filtered.push(ev);
    }

    const sigOf = (
      ev:
        | typeof exchangeExternalEvents.$inferSelect
        | (EwsCalendarEventItem & { hydratedAt: Date | null }),
    ) =>
      JSON.stringify([
        ev.ewsItemId,
        ev.ewsChangeKey ?? "",
        ev.subject,
        ev.bodyPreview ?? "",
        ev.bodyText ?? "",
        ev.bodyHtml ?? "",
        ev.location ?? "",
        ev.organizerName ?? "",
        ev.organizerEmail ?? "",
        new Date(ev.startAt).getTime(),
        new Date(ev.endAt).getTime(),
        ev.isAllDay,
        ev.isRecurring,
        ev.isCancelled,
        ev.myResponseType ?? "",
        ev.attendees ?? [],
        Boolean("detailsHydratedAt" in ev ? ev.detailsHydratedAt : ev.hydratedAt),
      ]);

    const prevById = new Map(existingRows.map((r) => [r.ewsItemId, sigOf(r)]));
    const nextById = new Map(filtered.map((ev) => [ev.ewsItemId, sigOf(ev)]));
    const calendarChanged =
      prevById.size !== nextById.size ||
      Array.from(nextById.entries()).some(([id, sig]) => prevById.get(id) !== sig);

    let insertedRows: Array<typeof exchangeExternalEvents.$inferSelect> = [];
    if (calendarChanged) {
      insertedRows = await db.transaction(async (tx) => {
        await tx.delete(exchangeExternalEvents).where(eq(exchangeExternalEvents.userId, userId));
        if (filtered.length > 0) {
          return tx
            .insert(exchangeExternalEvents)
            .values(
              filtered.map((ev) => ({
                userId,
                ewsItemId: ev.ewsItemId,
                ewsChangeKey: ev.ewsChangeKey,
                subject: ev.subject,
                bodyPreview: ev.bodyPreview,
                bodyText: ev.bodyText,
                bodyHtml: ev.bodyHtml,
                location: ev.location,
                organizerName: ev.organizerName,
                organizerEmail: ev.organizerEmail,
                startAt: new Date(ev.startAt),
                endAt: new Date(ev.endAt),
                isAllDay: ev.isAllDay,
                isRecurring: ev.isRecurring,
                isCancelled: ev.isCancelled,
                myResponseType: ev.myResponseType,
                attendees: ev.attendees,
                detailsHydratedAt: ev.hydratedAt,
                syncedAt: new Date(),
              })),
            )
            .onConflictDoNothing()
            .returning();
        }
        return [];
      });
    }

    if (account.lastCalendarSyncAt !== null && filtered.length > 0) {
      const selfEmail = account.email.trim().toLowerCase();
      const insertedIdByEwsId = new Map(insertedRows.map((r) => [r.ewsItemId, r.id]));
      const newlyAdded = filtered
        .filter((ev) => {
          if (existingById.has(ev.ewsItemId)) return false;
          if (ev.isCancelled) return false;
          if (Date.parse(ev.endAt) <= now) return false;
          const resp = ev.myResponseType?.trim().toLowerCase();
          if (resp === "decline" || resp === "organizer") return false;
          if (ev.organizerEmail && ev.organizerEmail.trim().toLowerCase() === selfEmail) {
            return false;
          }
          return true;
        })
        .map((ev) => ({
          id: insertedIdByEwsId.get(ev.ewsItemId),
          ewsItemId: ev.ewsItemId,
          subject: ev.subject,
          startAt: ev.startAt,
          endAt: ev.endAt,
          location: ev.location,
          organizerName: ev.organizerName,
          organizerEmail: ev.organizerEmail,
          isRecurring: ev.isRecurring,
        }));
      if (newlyAdded.length > 0) {
        await notifyNewExchangeMeetings(userId, newlyAdded).catch(() => {});
      }
      const rescheduled = findRescheduledExchangeEvents({
        existingById,
        nextEvents: filtered,
        insertedIdByEwsId,
        selfEmail,
        nowMs: now,
      });
      if (rescheduled.length > 0) {
        await notifyRescheduledExchangeMeetings(userId, rescheduled).catch(() => {});
      }
    }
    return {
      result: { importedCount: filtered.length, skippedDuplicates },
      syncPatch: { lastCalendarSyncAt: new Date() },
      emitUpdated: calendarChanged,
    };
  });
}
