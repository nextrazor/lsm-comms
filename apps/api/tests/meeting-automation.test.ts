import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMeetingSchema, updateMeetingSchema } from "@lsm/shared";
import {
  buildMeetingSummaryEmailHtml,
  collectSummaryEmailRecipients,
  isHumanLivekitIdentity,
} from "../src/services/meeting-automation.js";

describe("meeting automation schemas", () => {
  it("defaults automation flags to false on createMeetingSchema", () => {
    const parsed = createMeetingSchema.parse({ title: "Еженедельный синк" });
    assert.equal(parsed.autoStartRecording, false);
    assert.equal(parsed.autoGenerateSummary, false);
    assert.equal(parsed.sendSummaryByEmail, false);
  });

  it("accepts explicit automation flags on create and partial update", () => {
    const created = createMeetingSchema.parse({
      title: "Ретро спринта",
      autoStartRecording: true,
      autoGenerateSummary: true,
      sendSummaryByEmail: true,
    });
    assert.equal(created.autoStartRecording, true);
    assert.equal(created.autoGenerateSummary, true);
    assert.equal(created.sendSummaryByEmail, true);

    const updated = updateMeetingSchema.parse({ sendSummaryByEmail: false });
    assert.equal(updated.sendSummaryByEmail, false);
    assert.equal(updated.autoStartRecording, undefined);
    assert.equal(updated.autoGenerateSummary, undefined);
  });
});

describe("isHumanLivekitIdentity", () => {
  it("identifies employee and guest identities and excludes agents/egress", () => {
    assert.equal(isHumanLivekitIdentity("user:11111111-1111-4111-8111-111111111111"), true);
    assert.equal(isHumanLivekitIdentity("guest:abc123"), true);
    assert.equal(isHumanLivekitIdentity("agent:plushkin"), false);
    assert.equal(isHumanLivekitIdentity("EG_abc123"), false);
    assert.equal(isHumanLivekitIdentity(""), false);
    assert.equal(isHumanLivekitIdentity(undefined), false);
  });
});

describe("collectSummaryEmailRecipients", () => {
  const participants = [
    { userId: "u-org", role: "organizer", email: "org@corp.local" },
    { userId: "u-p1", role: "participant", email: "Alice@corp.local" },
    { userId: "u-p2", role: "participant", email: "bob@corp.local" },
    { userId: "u-no-mail", role: "participant", email: null },
  ];

  it("includes all participants and external attendees with deduplication for participants policy", () => {
    const recipients = collectSummaryEmailRecipients({
      participants,
      externalAttendeeEmails: ["alice@corp.local", "client@partner.org", "invalid-email"],
      transcriptAccess: "participants",
      transcriptAccessUserIds: [],
      organizerUserId: "u-org",
    });
    assert.deepEqual(recipients, [
      "org@corp.local",
      "Alice@corp.local",
      "bob@corp.local",
      "client@partner.org",
    ]);
  });

  it("limits recipients to organizer only for organizer_only policy", () => {
    const recipients = collectSummaryEmailRecipients({
      participants,
      externalAttendeeEmails: ["client@partner.org"],
      transcriptAccess: "organizer_only",
      transcriptAccessUserIds: [],
      organizerUserId: "u-org",
    });
    assert.deepEqual(recipients, ["org@corp.local"]);
  });

  it("limits recipients to organizer + selected users for selected_users policy", () => {
    const recipients = collectSummaryEmailRecipients({
      participants,
      externalAttendeeEmails: ["client@partner.org"],
      transcriptAccess: "selected_users",
      transcriptAccessUserIds: ["u-p2"],
      organizerUserId: "u-org",
    });
    assert.deepEqual(recipients, ["org@corp.local", "bob@corp.local"]);
  });
});

describe("buildMeetingSummaryEmailHtml", () => {
  it("renders structured insights and escapes HTML characters", () => {
    const html = buildMeetingSummaryEmailHtml({
      title: "Релиз <v1.0> & QA",
      scheduledAt: new Date("2026-12-16T10:00:00Z"),
      timezone: "UTC",
      content: "Fallback text",
      insights: {
        summary: "Согласовали запуск <prod>.",
        decisions: ["Выкатываем в пятницу"],
        actionItems: [
          {
            id: "ai-1",
            text: "Проверить миграции",
            assigneeName: "Иван",
            dueDate: "2026-12-18",
            status: "open",
            jiraKey: null,
            jiraUrl: null,
          },
        ],
        openQuestions: ["Нужен ли откат?"],
        updatedAt: "2026-12-16T11:00:00Z",
      },
      meetingUrl: "https://comms.local/meet/demo",
    });
    assert.ok(html.includes("Релиз &lt;v1.0&gt; &amp; QA"));
    assert.ok(html.includes("Согласовали запуск &lt;prod&gt;."));
    assert.ok(html.includes("Выкатываем в пятницу"));
    assert.ok(html.includes("Проверить миграции"));
    assert.ok(html.includes("Иван, 2026-12-18"));
    assert.ok(html.includes("Нужен ли откат?"));
    assert.ok(html.includes("https://comms.local/meet/demo"));
  });

  it("falls back to plain content when structured insights are absent", () => {
    const html = buildMeetingSummaryEmailHtml({
      title: "Планирование",
      scheduledAt: null,
      timezone: "UTC",
      content: "Первый абзац\n\nВторой абзац",
      insights: null,
      meetingUrl: "https://comms.local/meet/plan",
    });
    assert.ok(html.includes("Первый абзац"));
    assert.ok(html.includes("Второй абзац"));
  });
});
