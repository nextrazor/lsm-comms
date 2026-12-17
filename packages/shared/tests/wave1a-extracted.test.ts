import assert from "node:assert/strict";
import test from "node:test";
import {
  AVATAR_GRADIENTS,
  AVATAR_PALETTE,
  buildComposeSendPayload,
  buildDraftComposeInitial,
  buildExchangeMailAttachmentUrl,
  buildExchangeMailEmlUrl,
  buildMeetingDraftFromMail,
  buildMonthGrid,
  buildQuickReplySendPayload,
  buildReplyComposeInitial,
  CALENDAR_VIEW_MODE_STORAGE_KEY,
  type CalendarScope,
  type CalendarViewMode,
  COMMON_TIMEZONES,
  clampMeetingDuration,
  computeComposeInitialBodies,
  computeComposeInitSignature,
  computeDurationFromStartEnd,
  computeEndTimeFromDuration,
  computeNonWorkingBands,
  DEFAULT_CALENDAR_VIEW_MODE,
  DURATION_PRESETS,
  type ExchangeFormField,
  type ExchangeFormValidationInput,
  type ExchangeFormValidationResult,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  escComposeHtml,
  formatAttachmentBytes,
  formatBulkMailToastLabel,
  formatCallDuration,
  formatClockMinutesHM,
  formatConversationTime,
  formatDateSeparator,
  formatDurationRu,
  formatMailCardDate,
  formatMailListDate,
  formatTimeHM,
  formatZonedDateStr,
  formatZonedHM,
  formatZonedTimeStr,
  getAvatarGradient,
  getAvatarPalette,
  getCalendarQueryRange,
  getComposeModeLabel,
  getDayWindowInTimezone,
  getInitials,
  getIsoDowFromDateStr,
  getLocalTimezone,
  getSenderNameColor,
  getSenderNameHexColor,
  getZonedDayOffset,
  groupMailMessagesIntoThreads,
  hashString,
  isPersistableCalendarViewMode,
  isSameCalendarDay,
  type MailComposeInitial,
  type MailComposeInitialDraft,
  type MailMeetingDraft,
  type MailThreadGroup,
  MEETING_DURATION_MAX_MINUTES,
  MEETING_DURATION_MIN_MINUTES,
  MEETING_DURATION_OPTIONS,
  type MeetingModalDraft,
  MONTH_NAMES,
  mapSavedDraftAttachments,
  mentionsMissingAttachment,
  mergeUniqueRecipients,
  type PersistableCalendarViewMode,
  PRESET_MAIL_CATEGORIES,
  type PublicUser,
  parseDateInTimezone,
  RESCHEDULE_DURATION_PRESETS,
  RSVP_META,
  resolveMailFolderName,
  resolveReplyRecipients,
  restoreComposeInitialFromPayload,
  SENDER_NAME_COLORS,
  SENDER_NAME_HEX_COLORS,
  shiftDateStr,
  splitIntervalIntoDaySegments,
  splitPlainTextQuote,
  startOfIsoWeek,
  toDateKey,
  toLocalDateKey,
  toLocalTimeInput,
  validateComposeInputs,
  validateExchangeForm,
  WEEKDAY_HEADERS,
} from "../src/client.js";
import { connectorCreateMeetingSchema } from "../src/schemas.js";
import { createMeetingFromWhiteboardSchema } from "../src/whiteboard-schemas.js";

function makeMessage(overrides: Partial<ExchangeMailMessageDTO> = {}): ExchangeMailMessageDTO {
  return {
    id: "msg-1",
    folder: "inbox",
    ewsItemId: "ews-1",
    conversationId: "conv-1",
    threadKey: "thr-1",
    internetMessageId: "<m1@corp.ru>",
    inReplyTo: null,
    subject: "Квартальный отчёт",
    fromName: "Иван Петров",
    fromEmail: "ivan@corp.ru",
    replyTo: [],
    toRecipients: [{ name: "Я", email: "me@corp.ru" }],
    ccRecipients: [{ name: "Анна", email: "anna@corp.ru" }],
    bccRecipients: [],
    bodyPreview: "Подготовили цифры за Q2",
    bodyText: "Подготовили цифры за Q2",
    bodyHtml: "<p>Подготовили цифры за Q2</p>",
    importance: "normal",
    isRead: true,
    isFlagged: false,
    hasAttachments: false,
    attachments: [],
    categories: [],
    receivedAt: "2026-06-15T10:30:00.000Z",
    ...overrides,
  };
}

const DEFAULT_SETTINGS: ExchangeMailSettingsDTO = {
  groupByConversation: true,
  defaultReplyAction: "reply",
  includeQuoteOnReply: true,
  collapseQuotedText: true,
  defaultComposeFormat: "html",
  autoLoadExternalImages: false,
  readerTheme: "auto",
  markReadOnOpen: true,
  signatureEnabled: true,
  signatureText: "С уважением,\nКоманда",
  signatureIsHtml: false,
};

test("calendar-utils computes ISO week starts, query ranges, month grids, and metadata constants", () => {
  const sunday = new Date(2026, 5, 21, 16, 45);
  const weekStart = startOfIsoWeek(sunday);
  assert.equal(toDateKey(weekStart), "2026-06-15");

  const modes: Array<[CalendarViewMode, string, string]> = [
    ["month", "2026-05-31", "2026-07-14"],
    ["week", "2026-06-14", "2026-06-23"],
    ["agenda", "2026-06-18", "2026-08-05"],
  ];
  for (const [mode, expectedFrom, expectedTo] of modes) {
    const r = getCalendarQueryRange(sunday, mode);
    assert.equal(toDateKey(r.from), expectedFrom);
    assert.equal(toDateKey(r.to), expectedTo);
  }

  const grid = buildMonthGrid(new Date(2026, 5, 10));
  assert.equal(grid.length, 42);
  assert.equal(toDateKey(grid[0]!), "2026-06-01");
  assert.equal(toDateKey(grid[41]!), "2026-07-12");

  const persistable: PersistableCalendarViewMode = DEFAULT_CALENDAR_VIEW_MODE;
  const scope: CalendarScope = "mine";
  assert.equal(scope, "mine");
  assert.equal(CALENDAR_VIEW_MODE_STORAGE_KEY, "lsm_comms_calendar_view_mode");
  assert.equal(isPersistableCalendarViewMode(persistable), true);
  assert.equal(isPersistableCalendarViewMode("assistant"), false);
  assert.deepEqual(WEEKDAY_HEADERS, ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]);
  assert.equal(MONTH_NAMES.length, 12);
  assert.equal(MONTH_NAMES[0], "Январь");
  assert.equal(RSVP_META.accepted.label, "Пойдёт");
  assert.equal(RSVP_META.declined.label, "Не сможет");
});

test("date-time parses zoned dates, computes day windows, shifts dates, and formats durations", () => {
  assert.equal(COMMON_TIMEZONES.includes("Europe/Moscow"), true);
  assert.equal(DURATION_PRESETS[3]?.minutes, 60);
  assert.equal(
    DURATION_PRESETS.some((p) => p.minutes > 120),
    true,
  );
  assert.equal(MEETING_DURATION_MIN_MINUTES, 5);
  assert.equal(MEETING_DURATION_MAX_MINUTES, 1440);
  assert.equal(MEETING_DURATION_OPTIONS[0]?.minutes, 5);
  assert.equal(MEETING_DURATION_OPTIONS[MEETING_DURATION_OPTIONS.length - 1]?.minutes, 1440);
  assert.equal(RESCHEDULE_DURATION_PRESETS.includes(240), true);
  assert.deepEqual(formatClockMinutesHM(1560), { timeStr: "02:00", dayOffset: 1 });
  assert.equal(clampMeetingDuration(0), 5);
  assert.equal(clampMeetingDuration(2000), 1440);
  assert.equal(clampMeetingDuration(Number.NaN, 45), 45);
  assert.equal(clampMeetingDuration(184.6), 185);

  assert.deepEqual(computeEndTimeFromDuration("14:00", 60), { endTimeStr: "15:00", dayOffset: 0 });
  assert.deepEqual(computeEndTimeFromDuration("14:00", 240), { endTimeStr: "18:00", dayOffset: 0 });
  assert.deepEqual(computeEndTimeFromDuration("23:00", 180), { endTimeStr: "02:00", dayOffset: 1 });
  assert.deepEqual(computeEndTimeFromDuration("09:30", 1440), {
    endTimeStr: "09:30",
    dayOffset: 1,
  });
  assert.deepEqual(computeEndTimeFromDuration("invalid", 90), {
    endTimeStr: "01:30",
    dayOffset: 0,
  });

  assert.equal(computeDurationFromStartEnd("14:00", "15:00"), 60);
  assert.equal(computeDurationFromStartEnd("14:00", "18:30"), 270);
  assert.equal(computeDurationFromStartEnd("23:00", "01:00"), 120);
  assert.equal(computeDurationFromStartEnd("14:00", "14:00"), 1440);
  assert.equal(computeDurationFromStartEnd("14:00", "14:01"), 5);
  assert.equal(computeDurationFromStartEnd("bad", "15:00"), 60);
  assert.equal(getLocalTimezone().length > 0, true);

  const parsed = parseDateInTimezone("2026-06-15", "12:30", "Europe/Moscow");
  assert.equal(parsed?.toISOString(), "2026-06-15T09:30:00.000Z");
  assert.equal(parseDateInTimezone("bad", "12:30", "UTC"), null);

  assert.equal(shiftDateStr("2026-03-01", -1), "2026-02-28");
  assert.equal(shiftDateStr("invalid", 3), "invalid");

  const win = getDayWindowInTimezone("2026-06-15", "Europe/Moscow");
  assert.equal(win?.from.toISOString(), "2026-06-14T21:00:00.000Z");
  assert.equal(win?.to.toISOString(), "2026-06-15T21:00:00.000Z");
  assert.equal(win?.isoWeekday, 1);
  assert.equal(getDayWindowInTimezone("not-a-date", "UTC"), null);

  const sample = new Date("2026-06-15T09:05:00.000Z");
  assert.equal(formatZonedDateStr(sample, "Europe/Moscow"), "2026-06-15");
  assert.equal(formatZonedTimeStr(sample, "Europe/Moscow"), "12:05");
  assert.equal(formatZonedHM("2026-06-15T09:05:00.000Z", "Europe/Moscow"), "12:05");
  assert.equal(formatZonedHM("not-iso", "UTC"), "--:--");

  const localSample = new Date(2026, 5, 15, 9, 5);
  assert.equal(toLocalDateKey(localSample), "2026-06-15");
  assert.equal(toLocalTimeInput(localSample), "09:05");
  assert.equal(formatTimeHM(localSample), "09:05");

  assert.equal(formatDurationRu(45), "45 мин");
  assert.equal(formatDurationRu(90), "1 ч 30 мин");
  assert.equal(formatDurationRu(120), "2 ч");
  assert.equal(formatCallDuration(null), "");
  assert.equal(formatCallDuration(42), "42 с");
  assert.equal(formatCallDuration(125), "2 мин 5 с");
  assert.equal(getIsoDowFromDateStr("2026-06-21"), 7);
  assert.equal(getIsoDowFromDateStr("bad"), 1);

  const refNow = new Date(2026, 5, 15, 15, 0);
  const sameDay = new Date(2026, 5, 15, 9, 30).toISOString();
  const yesterday = new Date(2026, 5, 14, 18, 0).toISOString();
  const olderSameYear = new Date(2026, 3, 2, 11, 15).toISOString();
  assert.equal(isSameCalendarDay(sameDay, refNow.toISOString()), true);
  assert.equal(isSameCalendarDay(sameDay, yesterday), false);
  assert.equal(formatDateSeparator(sameDay, refNow), "Сегодня");
  assert.equal(formatDateSeparator(yesterday, refNow), "Вчера");
  assert.equal(formatConversationTime(sameDay, refNow), "09:30");
  assert.equal(formatConversationTime(yesterday, refNow), "Вчера");
  assert.equal(formatConversationTime(olderSameYear, refNow), "02.04");
});

test("exchange-form validates credentials and builds attachment and eml URLs", () => {
  const cases: Array<[ExchangeFormValidationInput, ExchangeFormValidationResult]> = [
    [
      { ewsUrl: "x", email: "u@corp.ru", password: "pw", hasExistingAccount: false },
      {
        ok: false,
        field: "ewsUrl" satisfies ExchangeFormField,
        message: "Укажите адрес сервера Exchange (например, mail.company.ru)",
      },
    ],
    [
      { ewsUrl: "mail.corp.ru", email: "bad", password: "pw", hasExistingAccount: false },
      {
        ok: false,
        field: "email" satisfies ExchangeFormField,
        message: "Укажите корректный корпоративный email (например, ivanov@company.ru)",
      },
    ],
    [
      { ewsUrl: "mail.corp.ru", email: "u@corp.ru", password: "", hasExistingAccount: false },
      {
        ok: false,
        field: "password" satisfies ExchangeFormField,
        message: "Введите пароль от учётной записи Exchange",
      },
    ],
    [
      { ewsUrl: "mail.corp.ru", email: "u@corp.ru", password: "", hasExistingAccount: true },
      { ok: true },
    ],
  ];
  for (const [input, expected] of cases) {
    assert.deepEqual(validateExchangeForm(input), expected);
  }

  assert.equal(
    buildExchangeMailAttachmentUrl("https://chat.corp.ru/", "m1", "a/b", {
      token: "t 1",
      download: true,
    }),
    "https://chat.corp.ru/api/v1/exchange/mail/m1/attachments/a%2Fb?token=t+1&download=1",
  );
  assert.equal(
    buildExchangeMailAttachmentUrl("", "m1", "a1"),
    "/api/v1/exchange/mail/m1/attachments/a1",
  );
  assert.equal(
    buildExchangeMailEmlUrl("https://chat.corp.ru/", "m1", "tok/1"),
    "https://chat.corp.ru/api/v1/exchange/mail/m1/eml?token=tok%2F1",
  );
  assert.equal(buildExchangeMailEmlUrl("", "m1"), "/api/v1/exchange/mail/m1/eml");
});

test("mail-utils groups threads, formats mail dates/bytes, and resolves folders and labels", () => {
  assert.equal(PRESET_MAIL_CATEGORIES.includes("Срочно"), true);
  const older = makeMessage({
    id: "m1",
    fromName: "Иван",
    fromEmail: "ivan@corp.ru",
    isRead: false,
    receivedAt: "2026-06-15T08:00:00.000Z",
  });
  const newer = makeMessage({
    id: "m2",
    fromName: "Ольга",
    fromEmail: "olga@corp.ru",
    isFlagged: true,
    hasAttachments: true,
    importance: "high",
    receivedAt: "2026-06-15T12:00:00.000Z",
  });
  const solo = makeMessage({
    id: "m3",
    threadKey: "",
    fromName: "Борис",
    fromEmail: "boris@corp.ru",
    receivedAt: "2026-06-14T12:00:00.000Z",
  });

  const threads: MailThreadGroup[] = groupMailMessagesIntoThreads([older, newer, solo], "newest");
  assert.equal(threads.length, 2);
  assert.equal(threads[0]?.latest.id, "m2");
  assert.equal(threads[0]?.unreadCount, 1);
  assert.equal(threads[0]?.isFlagged, true);
  assert.equal(threads[0]?.hasHighImportance, true);
  assert.equal(threads[0]?.participantsSummary, "Ольга, Иван");

  const ref = new Date(2026, 5, 15, 16, 0);
  const todayMsg = new Date(2026, 5, 15, 10, 5).toISOString();
  const yestMsg = new Date(2026, 5, 14, 10, 5).toISOString();
  assert.equal(formatMailListDate(todayMsg, ref), "10:05");
  assert.equal(formatMailListDate(yestMsg, ref), "Вчера");
  assert.equal(formatMailCardDate(todayMsg, ref), "Сегодня, 10:05");
  assert.equal(formatAttachmentBytes(0), "");
  assert.equal(formatAttachmentBytes(512), "512 Б");
  assert.equal(formatAttachmentBytes(1536), "1.5 КБ");
  assert.equal(formatAttachmentBytes(2 * 1024 * 1024), "2.0 МБ");

  const folders: ExchangeMailFolderDTO[] = [
    {
      id: "inbox",
      ewsFolderId: null,
      name: "Входящие",
      kind: "system",
      systemType: "inbox",
      unreadCount: 0,
      totalCount: 0,
    },
  ];
  assert.equal(resolveMailFolderName(folders, "inbox"), "Входящие");
  assert.equal(resolveMailFolderName(folders, "archive"), "Архив");
  assert.equal(resolveMailFolderName(folders, "junkemail"), "Спам");
  assert.equal(
    formatBulkMailToastLabel({
      action: "move",
      mailFolder: "inbox",
      updatedCount: 3,
      destName: "Архив",
      syncedToServer: false,
    }),
    "Перемещено в «Архив»: 3 (локально: Exchange недоступен)",
  );
  assert.equal(getComposeModeLabel("reply_all", undefined), "Ответ всем");
  assert.equal(getComposeModeLabel("new", "d1"), "Черновик");
  assert.equal(getComposeModeLabel(undefined, undefined), "Новое письмо");
});

test("mail-utils handles reply recipients, compose payloads, drafts, inline images, and meeting drafts", () => {
  const msg = makeMessage({
    attachments: [
      {
        attachmentId: "att-1",
        name: "plan.pdf",
        contentType: "application/pdf",
        size: 1200,
        isInline: false,
      },
    ],
  });

  assert.deepEqual(resolveReplyRecipients(msg, "reply", "me@corp.ru"), {
    to: ["ivan@corp.ru"],
    cc: [],
    subject: "Re: Квартальный отчёт",
  });
  assert.deepEqual(resolveReplyRecipients(msg, "reply_all", "me@corp.ru"), {
    to: ["ivan@corp.ru"],
    cc: ["anna@corp.ru"],
    subject: "Re: Квартальный отчёт",
  });
  assert.deepEqual(resolveReplyRecipients(msg, "forward", "me@corp.ru"), {
    to: [],
    cc: [],
    subject: "Fwd: Квартальный отчёт",
  });

  const replyInit: MailComposeInitial = buildReplyComposeInitial(msg, "forward", "me@corp.ru");
  const draftCompat: MailComposeInitialDraft = replyInit;
  assert.equal(draftCompat.existingAttachments?.length, 1);
  assert.match(replyInit.quotedText ?? "", /Пересылаемое сообщение/);

  const draftInit = buildDraftComposeInitial(makeMessage({ subject: "(Без темы)" }));
  assert.equal(draftInit.subject, "");
  assert.equal(computeComposeInitSignature(draftInit).includes("msg-1"), true);

  const bodies = computeComposeInitialBodies({ mode: "new", body: "Привет" }, DEFAULT_SETTINGS);
  assert.equal(bodies.format, "html");
  assert.match(bodies.fullText, /Команда/);
  assert.match(
    bodies.fullHtml,
    /<div>Привет<\/div><br\/><div data-lsm-signature="1"[^>]*><div>--<br\/>С уважением,<br\/>Команда<\/div><\/div>/,
  );

  assert.equal(mentionsMissingAttachment("Документ", "Смотрите во вложении\n\n--\nПодпись"), true);
  assert.equal(
    validateComposeInputs({
      toList: ["bad-email"],
      ccList: [],
      bccList: [],
      subject: "Hi",
      currentPlain: "Text",
      currentHtml: "",
      isHtml: false,
      hasQuotedText: false,
      attachmentsCount: 0,
      allowEmptySubject: false,
    }).error,
    "Некорректный email адрес: «bad-email»",
  );
  assert.deepEqual(mergeUniqueRecipients(["a@corp.ru"], ["A@corp.ru", "b@corp.ru"]), [
    "a@corp.ru",
    "b@corp.ru",
  ]);

  const sendPayload = buildComposeSendPayload({
    toList: ["ivan@corp.ru"],
    ccList: [],
    bccList: [],
    subject: "Re: Тема",
    currentPlain: "Ответ",
    currentHtml:
      '<p>Смотри <img src="data:image/png;base64,AAAA" onclick="evil()"></p><script>x()</script>',
    isHtml: true,
    importance: "high",
    includeQuote: true,
    quotedText: "Предыдущий текст",
    saveAsDraft: false,
    attachments: [{ name: "a.txt", contentType: "text/plain", contentBase64: "QQ==", size: 1 }],
    existingAttachments: [],
  });
  assert.equal(sendPayload.attachments?.length, 2);
  assert.equal(sendPayload.attachments?.[1]?.isInline, true);
  assert.doesNotMatch(sendPayload.body, /<script|onclick/i);
  assert.match(sendPayload.body, /src="cid:lsm-inline-/);

  const restored = restoreComposeInitialFromPayload(sendPayload);
  assert.equal(restored.attachments?.length, 1);
  assert.match(restored.bodyHtml ?? "", /data:image\/png;base64,AAAA/);

  const quick = buildQuickReplySendPayload({
    targetMessage: msg,
    mode: "reply",
    bodyText: "Принято",
    attachments: [],
    myEmail: "me@corp.ru",
    mailSettings: DEFAULT_SETTINGS,
  });
  assert.equal(quick.replyMode, "reply");
  assert.match(quick.body, /Принято/);
  assert.match(quick.body, /blockquote/);

  const mapped = mapSavedDraftAttachments(
    msg,
    [{ name: "local.txt", contentType: "text/plain", contentBase64: "QQ==", size: 5 }],
    new Set(["local.txt:5"]),
  );
  assert.equal(mapped?.nextExisting.length, 1);
  assert.equal(mapped?.remainingLocal.length, 0);

  const makeUser = (id: string, email: string, displayName: string): PublicUser => ({
    id,
    email,
    displayName,
    fullName: null,
    avatarUrl: null,
    role: "employee",
    authProvider: "local",
    tags: [],
    jobTitle: null,
    phone: null,
    address: null,
    bio: null,
    statusText: null,
    statusEmoji: null,
  });
  const users: PublicUser[] = [
    makeUser("u1", "ivan@corp.ru", "Иван"),
    makeUser("u-me", "me@corp.ru", "Я"),
  ];
  const meetingDraft: MeetingModalDraft = buildMeetingDraftFromMail(msg, users, "u-me");
  const meetingAlias: MailMeetingDraft = meetingDraft;
  assert.deepEqual(meetingAlias.participantIds, ["u1"]);
  assert.equal(meetingAlias.title, "Квартальный отчёт");

  assert.equal(escComposeHtml('<a & "b">'), "&lt;a &amp; &quot;b&quot;&gt;");
  assert.deepEqual(splitPlainTextQuote("Привет\n\nOn Mon John wrote:\nold"), {
    main: "Привет",
    quoted: "On Mon John wrote:\nold",
  });
});

test("avatar-colors hashes deterministically, returns palettes/hexes/gradients, and extracts initials", () => {
  assert.equal(hashString("Alice"), hashString("Alice"));
  assert.notEqual(hashString("Alice"), hashString("Bob"));
  assert.equal(AVATAR_PALETTE.length, AVATAR_GRADIENTS.length);
  assert.equal(SENDER_NAME_HEX_COLORS.dark.length, SENDER_NAME_COLORS.length);
  assert.equal(SENDER_NAME_HEX_COLORS.light.length, SENDER_NAME_COLORS.length);

  const pair = getAvatarPalette("Иван Петров");
  assert.equal(pair.length, 2);
  assert.match(pair[0], /^#[0-9A-F]{6}$/);
  assert.equal(getAvatarGradient("Иван Петров"), `from-[${pair[0]}] to-[${pair[1]}]`);

  assert.match(getSenderNameHexColor("Иван Петров", "dark"), /^#[0-9a-f]{6}$/);
  assert.match(getSenderNameHexColor("Иван Петров", "light"), /^#[0-9a-f]{6}$/);
  assert.notEqual(
    getSenderNameHexColor("Иван Петров", "dark"),
    getSenderNameHexColor("Иван Петров", "light"),
  );
  assert.equal(
    SENDER_NAME_COLORS.includes(
      getSenderNameColor("Иван Петров") as (typeof SENDER_NAME_COLORS)[number],
    ),
    true,
  );

  assert.equal(getInitials("Иван Петров"), "ИП");
  assert.equal(getInitials("Alice"), "AL");
  assert.equal(getInitials("  "), "?");
  assert.equal(getInitials("(Отдел) Кадров"), "ОК");
});

test("day segment splitting, zoned day offsets, multi-day non-working bands, and 1440m schemas", () => {
  const segCases: Array<[Date, Date, Array<readonly [string, number, number, boolean, boolean]>]> =
    [
      [
        new Date(2026, 5, 15, 10, 0),
        new Date(2026, 5, 15, 11, 30),
        [["2026-06-15", 600, 90, false, false]],
      ],
      [
        new Date(2026, 5, 15, 22, 0),
        new Date(2026, 5, 16, 0, 0),
        [["2026-06-15", 1320, 120, false, false]],
      ],
      [
        new Date(2026, 5, 15, 22, 0),
        new Date(2026, 5, 16, 2, 0),
        [
          ["2026-06-15", 1320, 120, false, true],
          ["2026-06-16", 0, 120, true, false],
        ],
      ],
      [
        new Date(2026, 5, 15, 14, 0),
        new Date(2026, 5, 16, 14, 0),
        [
          ["2026-06-15", 840, 600, false, true],
          ["2026-06-16", 0, 840, true, false],
        ],
      ],
    ];
  for (const [start, end, expected] of segCases) {
    assert.deepEqual(
      splitIntervalIntoDaySegments(start.getTime(), end.getTime()),
      expected.map(([dayKey, startMin, durationMin, isContinuation, continuesNextDay]) => ({
        dayKey,
        startMin,
        durationMin,
        isContinuation,
        continuesNextDay,
      })),
    );
  }
  assert.equal(
    getZonedDayOffset("2026-06-15T11:00:00.000Z", "2026-06-15T20:00:00.000Z", "Europe/Moscow"),
    0,
  );
  assert.equal(
    getZonedDayOffset("2026-06-15T19:00:00.000Z", "2026-06-15T22:00:00.000Z", "Europe/Moscow"),
    1,
  );
  // Friday (isoWeekday=5) extending into Saturday (weekend non-working)
  assert.deepEqual(
    computeNonWorkingBands(0, 1560, 5, {
      daysOfWeek: [1, 2, 3, 4, 5],
      startMinutes: 540,
      endMinutes: 1080,
    }),
    [
      { startMin: 0, endMin: 540 },
      { startMin: 1080, endMin: 1560 },
    ],
  );
  const connBase = { title: "24h War Room", scheduledAt: "2026-06-15T10:00:00.000Z" };
  assert.equal(
    connectorCreateMeetingSchema.safeParse({ ...connBase, durationMinutes: 1440 }).success,
    true,
  );
  assert.equal(
    connectorCreateMeetingSchema.safeParse({ ...connBase, durationMinutes: 1441 }).success,
    false,
  );
  assert.equal(
    createMeetingFromWhiteboardSchema.safeParse({ durationMinutes: 1440 }).success,
    true,
  );
  assert.equal(
    createMeetingFromWhiteboardSchema.safeParse({ durationMinutes: 1441 }).success,
    false,
  );
});
