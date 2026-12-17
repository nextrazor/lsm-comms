import type {
  MeetingAccessPolicy,
  MeetingAiInsightsDTO,
  RecordingLayout,
  RecordingMode,
} from "@lsm/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  type callSessions,
  exchangeAccounts,
  meetingParticipants,
  recordings,
  users,
} from "../db/schema.js";
import { env } from "../env.js";
import { getSocketServer } from "../realtime/socket.js";
import { recordAuditLog } from "./audit.js";
import { ewsSendMail } from "./ews-mail.js";
import { accountRowToEwsConfig } from "./exchange-sync.js";
import { startMeetingRecording } from "./livekit.js";
import { checkRecordingQuota } from "./quotas.js";
import { emitMeetingUpdatedForParticipants, isRecordingStopping } from "./recording-control.js";
import { postSystemMessage } from "./system-message.js";

const autoRecordInFlight = new Set<string>();

export function isHumanLivekitIdentity(identity: string | undefined | null): boolean {
  if (!identity) return false;
  return identity.startsWith("user:") || identity.startsWith("guest:");
}

export async function maybeAutoStartMeetingRecording(
  meeting: typeof callSessions.$inferSelect,
): Promise<{ started: boolean; reason?: string; recordingId?: string }> {
  if (!meeting.autoStartRecording || meeting.status === "ended") {
    return { started: false, reason: "disabled_or_ended" };
  }
  if (autoRecordInFlight.has(meeting.id)) {
    return { started: false, reason: "in_flight" };
  }
  autoRecordInFlight.add(meeting.id);
  try {
    const recentRecs = await db
      .select({
        id: recordings.id,
        status: recordings.status,
        createdAt: recordings.createdAt,
      })
      .from(recordings)
      .where(eq(recordings.callSessionId, meeting.id))
      .orderBy(desc(recordings.createdAt))
      .limit(5);

    if (
      recentRecs.some(
        (r) => (r.status === "starting" || r.status === "active") && !isRecordingStopping(r.id),
      )
    ) {
      return { started: false, reason: "already_active" };
    }
    if (recentRecs.length > 0) {
      const latest = recentRecs[0]!;
      const scheduledMs = meeting.scheduledAt?.getTime() ?? null;
      const onlyPreStartCheck =
        scheduledMs !== null &&
        Date.now() >= scheduledMs &&
        recentRecs.every((r) => r.createdAt.getTime() < scheduledMs);
      if (!onlyPreStartCheck) {
        if (!meeting.recurrence) {
          return { started: false, reason: "already_recorded" };
        }
        const windowMs = Math.max(meeting.durationMinutes || 60, 60) * 60_000;
        if (Date.now() - latest.createdAt.getTime() < windowMs) {
          return { started: false, reason: "already_recorded_recent" };
        }
      }
    }

    const mode: RecordingMode = meeting.recordingMode ?? "audio_video";
    const layout: RecordingLayout = meeting.recordingLayout === "speaker" ? "speaker" : "smart";
    if (meeting.createdById) {
      const quota = await checkRecordingQuota({ userId: meeting.createdById, mode });
      if (!quota.ok) {
        await postSystemMessage(
          meeting.conversationId,
          `Автозапуск записи не выполнен: ${quota.error}`,
        );
        return { started: false, reason: "quota_exceeded" };
      }
    }

    const s3Key = `recordings/${meeting.id}/${Date.now()}.${mode === "audio_only" ? "mp3" : "mp4"}`;
    const { egressId } = await startMeetingRecording({
      roomName: meeting.livekitRoomName,
      s3Key,
      mode,
      layout,
    });
    const [rec] = await db
      .insert(recordings)
      .values({
        callSessionId: meeting.id,
        egressId,
        mode,
        layout,
        status: "active",
        s3Key,
        startedById: meeting.createdById ?? null,
      })
      .returning();

    getSocketServer()
      ?.to(`conversation:${meeting.conversationId}`)
      .to(`meeting:${meeting.id}`)
      .emit("meeting:recording", {
        meetingId: meeting.id,
        recordingId: rec!.id,
        mode,
        layout: mode === "audio_only" ? null : layout,
        status: "active",
      });
    void emitMeetingUpdatedForParticipants(meeting);

    const modeLabel =
      mode === "audio_only"
        ? "только звук"
        : layout === "speaker"
          ? "видео + звук (активный докладчик)"
          : "видео + звук (сетка + экран)";
    await postSystemMessage(
      meeting.conversationId,
      `Автоматическая запись встречи (${modeLabel}) запущена.`,
    );
    void recordAuditLog({
      actorId: meeting.createdById ?? null,
      actorName: "Система",
      actorRole: "system",
      action: "meeting.recording_auto_started",
      targetType: "recording",
      targetId: rec!.id,
      summary: `Автоматически запущена запись (${modeLabel}) встречи «${meeting.title}»`,
      metadata: { meetingId: meeting.id, mode, layout, s3Key },
    });
    return { started: true, recordingId: rec!.id };
  } catch (err) {
    console.error("[meeting-automation] Auto-start recording failed:", err);
    await postSystemMessage(
      meeting.conversationId,
      "Не удалось автоматически запустить запись встречи. Вы можете запустить запись вручную.",
    ).catch(() => {});
    return { started: false, reason: "egress_error" };
  } finally {
    autoRecordInFlight.delete(meeting.id);
  }
}

export interface SummaryRecipientParticipant {
  userId: string;
  role: string;
  email: string | null;
}

export function collectSummaryEmailRecipients(input: {
  participants: SummaryRecipientParticipant[];
  externalAttendeeEmails: string[];
  transcriptAccess: MeetingAccessPolicy;
  transcriptAccessUserIds: string[];
  organizerUserId: string | null;
}): string[] {
  const {
    participants,
    externalAttendeeEmails,
    transcriptAccess,
    transcriptAccessUserIds,
    organizerUserId,
  } = input;
  const selectedSet = new Set(transcriptAccessUserIds);
  const rawEmails: string[] = [];

  for (const p of participants) {
    const email = p.email?.trim();
    if (!email?.includes("@")) continue;
    const isOrg =
      p.role === "organizer" || (organizerUserId !== null && p.userId === organizerUserId);
    if (transcriptAccess === "organizer_only" && !isOrg) continue;
    if (transcriptAccess === "selected_users" && !isOrg && !selectedSet.has(p.userId)) continue;
    rawEmails.push(email);
  }

  if (transcriptAccess === "participants" || transcriptAccess === "all_employees") {
    for (const ext of externalAttendeeEmails) {
      const email = ext.trim();
      if (email?.includes("@")) rawEmails.push(email);
    }
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const email of rawEmails) {
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(email);
  }
  return result;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatMeetingDateRu(date: Date | null, timezone: string): string | null {
  if (!date) return null;
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "long",
      timeStyle: "short",
      timeZone: timezone || "UTC",
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function buildMeetingSummaryEmailHtml(input: {
  title: string;
  scheduledAt: Date | null;
  timezone: string;
  content: string;
  insights: MeetingAiInsightsDTO | null;
  meetingUrl: string;
}): string {
  const safeTitle = escapeHtml(input.title);
  const dateStr = formatMeetingDateRu(input.scheduledAt, input.timezone);
  const parts: string[] = [
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2937;line-height:1.55;max-width:680px;">`,
    `<h2 style="margin:0 0 6px;font-size:20px;color:#111827;">Итоги встречи: ${safeTitle}</h2>`,
  ];
  if (dateStr) {
    parts.push(
      `<p style="margin:0 0 16px;font-size:13px;color:#6b7280;">${escapeHtml(dateStr)}</p>`,
    );
  }

  const ins = input.insights;
  if (
    ins &&
    (ins.summary || ins.decisions.length || ins.actionItems.length || ins.openQuestions.length)
  ) {
    if (ins.summary) {
      parts.push(
        `<h3 style="margin:16px 0 6px;font-size:15px;color:#111827;">Краткое саммари</h3>`,
      );
      for (const para of ins.summary.split(/\n{2,}/)) {
        const clean = para.trim();
        if (clean) {
          parts.push(
            `<p style="margin:0 0 10px;">${escapeHtml(clean).replace(/\n/g, "<br/>")}</p>`,
          );
        }
      }
    }
    if (ins.decisions.length > 0) {
      parts.push(
        `<h3 style="margin:16px 0 6px;font-size:15px;color:#111827;">Принятые решения</h3><ul style="margin:0 0 12px;padding-left:20px;">`,
      );
      for (const d of ins.decisions) parts.push(`<li style="margin:4px 0;">${escapeHtml(d)}</li>`);
      parts.push(`</ul>`);
    }
    if (ins.actionItems.length > 0) {
      parts.push(
        `<h3 style="margin:16px 0 6px;font-size:15px;color:#111827;">Задачи (Action Items)</h3><ul style="margin:0 0 12px;padding-left:20px;">`,
      );
      for (const item of ins.actionItems) {
        const meta = [item.assigneeName, item.dueDate].filter(Boolean).join(", ");
        parts.push(
          `<li style="margin:4px 0;">${escapeHtml(item.text)}${meta ? ` <span style="color:#6b7280;">(${escapeHtml(meta)})</span>` : ""}</li>`,
        );
      }
      parts.push(`</ul>`);
    }
    if (ins.openQuestions.length > 0) {
      parts.push(
        `<h3 style="margin:16px 0 6px;font-size:15px;color:#111827;">Открытые вопросы</h3><ul style="margin:0 0 12px;padding-left:20px;">`,
      );
      for (const q of ins.openQuestions)
        parts.push(`<li style="margin:4px 0;">${escapeHtml(q)}</li>`);
      parts.push(`</ul>`);
    }
  } else {
    for (const para of input.content.trim().split(/\n{2,}/)) {
      const clean = para.trim();
      if (clean) {
        parts.push(`<p style="margin:0 0 10px;">${escapeHtml(clean).replace(/\n/g, "<br/>")}</p>`);
      }
    }
  }

  parts.push(
    `<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0 12px;"/>`,
    `<p style="margin:0;font-size:12px;color:#6b7280;">Открыть встречу в LSM.Comms: <a href="${escapeHtml(input.meetingUrl)}" style="color:#2563eb;">${escapeHtml(input.meetingUrl)}</a></p>`,
    `</div>`,
  );
  return parts.join("");
}

export async function maybeEmailMeetingSummary(input: {
  meeting: typeof callSessions.$inferSelect;
  content: string;
  insights: MeetingAiInsightsDTO | null;
}): Promise<{ sent: boolean; recipientCount: number; reason?: string }> {
  const { meeting } = input;
  if (!meeting.sendSummaryByEmail) {
    return { sent: false, recipientCount: 0, reason: "disabled" };
  }

  try {
    const partRows = await db
      .select({
        userId: meetingParticipants.userId,
        role: meetingParticipants.role,
        email: users.email,
      })
      .from(meetingParticipants)
      .innerJoin(users, eq(meetingParticipants.userId, users.id))
      .where(eq(meetingParticipants.callSessionId, meeting.id));

    const recipients = collectSummaryEmailRecipients({
      participants: partRows,
      externalAttendeeEmails: [
        ...(Array.isArray(meeting.externalAttendeeEmails) ? meeting.externalAttendeeEmails : []),
        ...(Array.isArray(meeting.optionalExternalAttendeeEmails)
          ? meeting.optionalExternalAttendeeEmails
          : []),
      ],
      transcriptAccess: meeting.transcriptAccess,
      transcriptAccessUserIds: Array.isArray(meeting.transcriptAccessUserIds)
        ? meeting.transcriptAccessUserIds
        : [],
      organizerUserId: meeting.createdById ?? null,
    });

    if (recipients.length === 0) {
      await postSystemMessage(
        meeting.conversationId,
        "Саммари не отправлено по почте: у участников встречи не указаны e-mail адреса.",
      );
      return { sent: false, recipientCount: 0, reason: "no_recipients" };
    }

    const candidateSenderIds = Array.from(
      new Set(
        [
          meeting.createdById,
          ...partRows
            .filter((p) => p.role === "organizer" || p.role === "moderator")
            .map((p) => p.userId),
        ].filter((id): id is string => Boolean(id)),
      ),
    );
    const connectedAccounts =
      candidateSenderIds.length > 0
        ? await db
            .select()
            .from(exchangeAccounts)
            .where(
              and(
                inArray(exchangeAccounts.userId, candidateSenderIds),
                eq(exchangeAccounts.status, "connected"),
              ),
            )
        : [];
    const senderAccount =
      connectedAccounts.find((a) => a.userId === meeting.createdById) ??
      connectedAccounts[0] ??
      null;

    if (!senderAccount) {
      await postSystemMessage(
        meeting.conversationId,
        "Не удалось отправить саммари на почту: у организатора не подключён аккаунт Exchange.",
      );
      return { sent: false, recipientCount: 0, reason: "no_exchange_account" };
    }

    const meetingUrl = `${env.WEB_URL.replace(/\/+$/, "")}/meet/${encodeURIComponent(meeting.inviteSlug)}`;
    const html = buildMeetingSummaryEmailHtml({
      title: meeting.title,
      scheduledAt: meeting.scheduledAt ?? meeting.createdAt,
      timezone: meeting.timezone,
      content: input.content,
      insights: input.insights,
      meetingUrl,
    });

    await ewsSendMail(accountRowToEwsConfig(senderAccount), {
      to: recipients,
      cc: [],
      subject: `Итоги встречи: ${meeting.title}`,
      body: html,
      isHtml: true,
    });

    await postSystemMessage(
      meeting.conversationId,
      `Итоги встречи отправлены на почту участникам (${recipients.length}).`,
    );
    void recordAuditLog({
      actorId: senderAccount.userId,
      actorName: "Система",
      actorRole: "system",
      action: "meeting.summary_emailed",
      targetType: "meeting",
      targetId: meeting.id,
      summary: `Саммари встречи «${meeting.title}» отправлено на почту (${recipients.length} получателей)`,
      metadata: { meetingId: meeting.id, recipientCount: recipients.length },
    });
    return { sent: true, recipientCount: recipients.length };
  } catch (err) {
    console.error("[meeting-automation] Failed to email meeting summary:", err);
    await postSystemMessage(
      meeting.conversationId,
      "Не удалось отправить саммари участникам на почту из-за ошибки Exchange.",
    ).catch(() => {});
    return { sent: false, recipientCount: 0, reason: "send_error" };
  }
}
