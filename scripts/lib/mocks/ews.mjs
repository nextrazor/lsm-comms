import http from "node:http";

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const tag = (xml, name) =>
  new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${name}>`,
  )
    .exec(xml)?.[1]
    ?.trim() ?? null;
const attr = (xml, t, a) => {
  const m = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${t}\\s+([^>]+?)\\/?>`).exec(xml);
  return m ? (new RegExp(`${a}="([^"]*)"`).exec(m[1])?.[1] ?? null) : null;
};
const blocks = (xml, name) =>
  [
    ...xml.matchAll(
      new RegExp(
        `<(?:[a-zA-Z0-9_-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${name}>`,
        "g",
      ),
    ),
  ].map((m) => m[0]);

function ntlmType2Base64() {
  const buf = Buffer.alloc(56);
  buf.write("NTLMSSP\0", 0, "ascii");
  buf.writeUInt32LE(2, 8);
  buf.writeUInt32LE(0x00088205, 20);
  Buffer.from([0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88]).copy(buf, 24);
  return buf.toString("base64");
}

function localUtcNoZ(d, h, m = 0) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0).toISOString().slice(0, 19);
}

function mergedBusy(windowStartIso, ranges, stepMin = 30, count = 48) {
  const startMs = Date.parse(windowStartIso.endsWith("Z") ? windowStartIso : `${windowStartIso}Z`);
  let out = "";
  for (let i = 0; i < count; i += 1) {
    const s = startMs + i * stepMin * 60_000;
    const hit = ranges.find((r) => r.startMs < s + stepMin * 60_000 && r.endMs > s);
    out += hit ? hit.code : "0";
  }
  return out;
}

const renderMail = (m) => {
  const mb = (list) =>
    list
      .map(
        (r) =>
          `<t:Mailbox><t:Name>${esc(r.name)}</t:Name><t:EmailAddress>${esc(r.email)}</t:EmailAddress></t:Mailbox>`,
      )
      .join("");
  const att = m.attachments?.length
    ? `<t:Attachments>${m.attachments.map((a) => `<t:FileAttachment><t:AttachmentId Id="${esc(a.id)}" /><t:Name>${esc(a.name)}</t:Name><t:ContentType>${esc(a.contentType)}</t:ContentType><t:Size>${a.size}</t:Size><t:IsInline>${a.isInline ? "true" : "false"}</t:IsInline></t:FileAttachment>`).join("")}</t:Attachments>`
    : "";
  const dateTags = [
    m.sentAt ? `<t:DateTimeSent>${esc(m.sentAt)}</t:DateTimeSent>` : "",
    m.createdAt ? `<t:DateTimeCreated>${esc(m.createdAt)}</t:DateTimeCreated>` : "",
    m.receivedAt ? `<t:DateTimeReceived>${esc(m.receivedAt)}</t:DateTimeReceived>` : "",
  ]
    .filter(Boolean)
    .join("\n    ");
  return `<t:Message>
    <t:ItemId Id="${esc(m.id)}" ChangeKey="${esc(m.changeKey)}" />
    <t:Subject>${esc(m.subject)}</t:Subject>
    <t:Importance>${esc(m.importance || "Normal")}</t:Importance>
    <t:Body BodyType="${esc(m.bodyType || "Text")}">${esc(m.body)}</t:Body>
    ${dateTags}
    <t:HasAttachments>${m.attachments?.length ? "true" : "false"}</t:HasAttachments>${att}
    ${m.conversationId ? `<t:ConversationId Id="${esc(m.conversationId)}" />` : ""}
    ${m.internetMessageId ? `<t:InternetMessageId>${esc(m.internetMessageId)}</t:InternetMessageId>` : ""}
    ${m.inReplyTo ? `<t:InReplyTo>${esc(m.inReplyTo)}</t:InReplyTo>` : ""}
    <t:From><t:Mailbox><t:Name>${esc(m.fromName)}</t:Name><t:EmailAddress>${esc(m.fromEmail)}</t:EmailAddress></t:Mailbox></t:From>
    <t:ToRecipients>${mb(m.to || [])}</t:ToRecipients>
    ${m.cc?.length ? `<t:CcRecipients>${mb(m.cc)}</t:CcRecipients>` : ""}
    <t:IsRead>${m.isRead ? "true" : "false"}</t:IsRead>
    <t:Flag><t:FlagStatus>${m.isFlagged ? "Flagged" : "NotFlagged"}</t:FlagStatus></t:Flag>
    <t:InternetMessageHeaders>
      <t:InternetMessageHeader HeaderName="Received">from mx.company.local (10.10.0.12) by exch.company.local via TLS1.3; ${esc(new Date(m.receivedAt || m.sentAt || m.createdAt || Date.now()).toUTCString())}</t:InternetMessageHeader>
      <t:InternetMessageHeader HeaderName="Authentication-Results">exch.company.local; spf=pass smtp.mailfrom=${esc(m.fromEmail || "mail@company.local")}; dkim=pass header.d=company.local; dmarc=pass</t:InternetMessageHeader>
      <t:InternetMessageHeader HeaderName="Return-Path">&lt;${esc(m.fromEmail || "mail@company.local")}&gt;</t:InternetMessageHeader>
      <t:InternetMessageHeader HeaderName="X-Mailer">Microsoft Exchange Server 2019</t:InternetMessageHeader>
    </t:InternetMessageHeaders>
  </t:Message>`;
};

export function createRichMailFixture(userEmail) {
  const now = Date.now();
  return [
    {
      id: "ews-msg-thread-1",
      changeKey: "ck-1",
      conversationId: "conv-budget-2027",
      internetMessageId: "<msg-1@company.local>",
      folder: "inbox",
      subject: "Обсуждение бюджета 2027",
      fromName: "Мария (Директор)",
      fromEmail: "director@company.local",
      to: [
        { name: "Тест Пользователь", email: userEmail },
        { name: "Отдел Продукта", email: "product@company.local" },
        { name: "Дизайн-команда", email: "design@company.local" },
      ],
      cc: [
        { name: "Финансовый директор", email: "cfo@company.local" },
        { name: "Юридический отдел", email: "legal@company.local" },
      ],
      importance: "High",
      bodyType: "HTML",
      isRead: false,
      receivedAt: new Date(now - 7200_000).toISOString(),
      body: `<html><body><h2 style="color:#1d4ed8;">Бюджет на 2027 год</h2><p>Ниже таблица:</p><table><tr><td>ВКС</td><td><b>1 200 000 ₽</b></td></tr></table><p><img src="https://example.com/chart-2027.png" /></p><script>window.__XSS_EXECUTED=true;</script><blockquote class="gmail_quote">Предыдущее обсуждение.</blockquote></body></html>`,
      attachments: [
        {
          id: "att-budget-xlsx",
          name: "Q1-Budget-2027.xlsx",
          contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          size: 45200,
          isInline: false,
        },
      ],
    },
    {
      id: "ews-msg-thread-2",
      changeKey: "ck-2",
      conversationId: "conv-budget-2027",
      internetMessageId: "<msg-2@company.local>",
      inReplyTo: "<msg-1@company.local>",
      folder: "sentitems",
      subject: "Re: Обсуждение бюджета 2027",
      fromName: "Тест Пользователь",
      fromEmail: userEmail,
      to: [{ name: "Мария (Директор)", email: "director@company.local" }],
      cc: [{ name: "Финансовый директор", email: "cfo@company.local" }],
      importance: "Normal",
      bodyType: "HTML",
      isRead: true,
      receivedAt: new Date(now - 3600_000).toISOString(),
      body: `<div><p>Мария, спасибо! Всё сходится.</p></div>`,
      attachments: [],
    },
    {
      id: "ews-msg-thread-3",
      changeKey: "ck-3",
      conversationId: "conv-budget-2027",
      internetMessageId: "<msg-3@company.local>",
      inReplyTo: "<msg-2@company.local>",
      folder: "inbox",
      subject: "Re: Обсуждение бюджета 2027",
      fromName: "Финансовый директор",
      fromEmail: "cfo@company.local",
      to: [
        { name: "Тест Пользователь", email: userEmail },
        { name: "Мария (Директор)", email: "director@company.local" },
        { name: "Отдел Продукта", email: "product@company.local" },
      ],
      cc: [
        { name: "Юридический отдел", email: "legal@company.local" },
        { name: "Дизайн-команда", email: "design@company.local" },
      ],
      importance: "High",
      bodyType: "HTML",
      isRead: false,
      receivedAt: new Date(now - 1200_000).toISOString(),
      body: `<div><p>Утверждаем финальную версию. <b>Прошу подтвердить до 18:00.</b></p><p><img src="https://example.com/stamp.png" /></p><script>window.__XSS_EXECUTED=true;</script><blockquote class="gmail_quote">Исходное письмо...</blockquote></div>`,
      attachments: [
        {
          id: "att-final-pdf",
          name: "Budget-Final.pdf",
          contentType: "application/pdf",
          size: 128400,
          isInline: false,
        },
      ],
    },
    {
      id: "ews-msg-other-1",
      changeKey: "ck-4",
      conversationId: "conv-devops-report",
      internetMessageId: "<msg-4@company.local>",
      folder: "inbox",
      subject: "Еженедельный отчёт DevOps",
      fromName: "DevOps Команда",
      fromEmail: "devops@company.local",
      to: [{ name: "Тест Пользователь", email: userEmail }],
      cc: [],
      importance: "Normal",
      bodyType: "Text",
      isRead: true,
      receivedAt: new Date(now - 9000_000).toISOString(),
      body: "Все сервисы работают стабильно.\nhttps://status.company.local",
      attachments: [],
    },
  ];
}

export async function startMockEwsServer(initialConfig = {}) {
  const initCalls = [];
  const state = {
    ntlmHandshakesCompleted: 0,
    calls: initCalls,
    ops: initCalls,
    availabilityRequests: [],
    resolveNamesQueries: [],
    createdCalendarInvites: [],
    sentPayloads: [],
    createdFolders: [],
    movedItems: [],
    customFolders: [],
    calendarItems: [],
    mailItems: [],
    nextId: 100,
    requireAuth: true,
    availability: null,
  };

  const reset = (cfg = {}) => {
    const now = new Date();
    const t11 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 11, 0, 0);
    const t12 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
    const tm15 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 15, 0, 0);
    const tm16 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 16, 0, 0);
    const freshCalls = [];
    Object.assign(state, {
      ntlmHandshakesCompleted: 0,
      calls: freshCalls,
      ops: freshCalls,
      availabilityRequests: [],
      resolveNamesQueries: [],
      createdCalendarInvites: [],
      sentPayloads: [],
      createdFolders: [],
      movedItems: [],
      nextId: 100,
      requireAuth: cfg.requireAuth ?? true,
      availability: cfg.availability || null,
      customFolders: cfg.customFolders || [
        { id: "ews-folder-vip", changeKey: "fck-1", displayName: "Важные клиенты" },
      ],
      calendarItems:
        cfg.calendarItems ??
        (cfg.emptyCalendar
          ? []
          : [
              {
                id: "ews-cal-outlook-1",
                changeKey: "ck-1",
                subject: "Планерка в Outlook (Переговорная А)",
                body: "Еженедельный статус по проектам.",
                location: "Переговорная А, 4 этаж",
                organizerName: "Мария (Директор)",
                organizerEmail: "director@company.local",
                start: t11.toISOString(),
                end: t12.toISOString(),
                isRecurring: false,
              },
              {
                id: "ews-cal-outlook-2",
                changeKey: "ck-2",
                subject: "Согласование бюджета Q1",
                body: "Финальная сверка цифр.",
                location: "Кабинет 205",
                organizerName: "Финансовый отдел",
                organizerEmail: "finance@company.local",
                start: tm15.toISOString(),
                end: tm16.toISOString(),
                isRecurring: false,
              },
            ]),
      mailItems:
        cfg.mailItems ??
        (cfg.emptyMail
          ? []
          : [
              {
                id: "ews-mail-inbox-1",
                changeKey: "mck-1",
                folder: "inbox",
                subject: "Обсуждение бюджета 2027",
                fromName: "Мария (Директор)",
                fromEmail: "director@company.local",
                to: [{ name: "Алексей", email: "alexey@company.local" }],
                cc: [],
                body: "Добрый день! Просьба подготовить презентацию и назначить созвон в LSM.Comms.",
                isRead: false,
                receivedAt: new Date(Date.now() - 3600_000).toISOString(),
                attachments: [],
              },
              {
                id: "ews-mail-inbox-2",
                changeKey: "mck-2",
                folder: "inbox",
                subject: "Отчет по инфраструктуре LiveKit",
                fromName: "DevOps Команда",
                fromEmail: "devops@company.local",
                to: [{ name: "Алексей", email: "alexey@company.local" }],
                cc: [],
                body: "Кластер LiveKit и SeaweedFS работают штатно.",
                isRead: true,
                receivedAt: new Date(Date.now() - 7200_000).toISOString(),
                attachments: [],
              },
            ]),
    });
  };
  reset(initialConfig);

  const galDirectory = [
    {
      email: "d.sokolov@company.local",
      displayName: "Дмитрий Соколов",
      jobTitle: "Ведущий архитектор",
      department: "Архитектура",
      company: "ООО ЛСМ",
      mailboxType: "Mailbox",
    },
    {
      email: "room-402@company.local",
      displayName: "Переговорная 402",
      jobTitle: "Конференц-зал (12 мест)",
      department: "4 этаж",
      company: "ООО ЛСМ",
      mailboxType: "Mailbox",
    },
  ];
  const personalContacts = [
    {
      email: "elena@partner.org",
      displayName: "Елена Партнёр",
      jobTitle: "Руководитель проекта",
      department: "Подрядчик",
      company: "Партнёр Софт",
    },
  ];

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString("utf8");
    const soapAction = String(req.headers.soapaction || "");
    const auth = req.headers.authorization || "";

    if (state.requireAuth) {
      if (auth.startsWith("NTLM ")) {
        const buf = Buffer.from(auth.slice(5), "base64");
        const msgType = buf.length >= 12 ? buf.readUInt32LE(8) : 0;
        if (msgType === 1) {
          res.writeHead(401, {
            "WWW-Authenticate": `NTLM ${ntlmType2Base64()}`,
            Connection: "keep-alive",
            "Content-Length": "0",
          });
          return res.end();
        }
        if (msgType === 3) state.ntlmHandshakesCompleted += 1;
        else {
          res.writeHead(401);
          return res.end();
        }
      } else if (auth.startsWith("Basic ")) {
        const dec = Buffer.from(auth.slice(6), "base64").toString("utf8");
        if (!dec.includes(":ExchangePass123!") && !dec.includes(":ews-password")) {
          res.writeHead(401);
          return res.end();
        }
      } else {
        res.writeHead(401, { "WWW-Authenticate": "NTLM" });
        return res.end();
      }
    }

    if (
      raw &&
      !raw.includes('xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages"')
    ) {
      res.writeHead(500, { "Content-Type": "text/xml; charset=utf-8" });
      return res.end(
        `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>a:ErrorInvalidRequest</faultcode><faultstring>The request is invalid.</faultstring></s:Fault></s:Body></s:Envelope>`,
      );
    }

    const sendSoap = (inner) => {
      res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
      res.end(
        `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"><s:Body>${inner}</s:Body></s:Envelope>`,
      );
    };

    if (raw.includes("GetFolder") || soapAction.includes("GetFolder")) {
      state.calls.push({ op: "GetFolder" });
      const unread = state.mailItems.filter((m) => m.folder === "inbox" && !m.isRead).length;
      return sendSoap(
        `<m:GetFolderResponse><m:ResponseMessages><m:GetFolderResponseMessage ResponseClass="Success"><m:Folders><t:CalendarFolder><t:DisplayName>Календарь Exchange</t:DisplayName></t:CalendarFolder><t:Folder><t:DisplayName>Входящие</t:DisplayName><t:UnreadCount>${unread}</t:UnreadCount></t:Folder></m:Folders></m:GetFolderResponseMessage></m:ResponseMessages></m:GetFolderResponse>`,
      );
    }

    if (raw.includes("FindFolder") || soapAction.includes("FindFolder")) {
      state.calls.push({ op: "FindFolder" });
      const fXml = state.customFolders
        .map(
          (f) =>
            `<t:Folder><t:FolderId Id="${esc(f.id)}" ChangeKey="${esc(f.changeKey)}" /><t:DisplayName>${esc(f.displayName)}</t:DisplayName><t:TotalCount>0</t:TotalCount><t:UnreadCount>0</t:UnreadCount></t:Folder>`,
        )
        .join("");
      return sendSoap(
        `<m:FindFolderResponse><m:ResponseMessages><m:FindFolderResponseMessage ResponseClass="Success"><m:RootFolder><t:Folders>${fXml}</t:Folders></m:RootFolder></m:FindFolderResponseMessage></m:ResponseMessages></m:FindFolderResponse>`,
      );
    }

    if (raw.includes("CreateFolder") || soapAction.includes("CreateFolder")) {
      const name = tag(raw, "DisplayName") || "Новая папка";
      const id = `ews-folder-created-${state.createdFolders.length + 1}`;
      state.createdFolders.push({ id, name });
      state.customFolders.push({ id, changeKey: "ck-new", displayName: name });
      return sendSoap(
        `<m:CreateFolderResponse><m:ResponseMessages><m:CreateFolderResponseMessage ResponseClass="Success"><m:Folders><t:Folder><t:FolderId Id="${id}" ChangeKey="ck-new" /></t:Folder></m:Folders></m:CreateFolderResponseMessage></m:ResponseMessages></m:CreateFolderResponse>`,
      );
    }

    if (raw.includes("GetUserAvailabilityRequest")) {
      const badTz =
        raw.includes("<t:StandardTime>") &&
        raw.includes("<t:DaylightTime>") &&
        tag(blocks(raw, "StandardTime")[0] || "", "Month") ===
          tag(blocks(raw, "DaylightTime")[0] || "", "Month");
      if (!(raw.includes("TimeZoneContext") && raw.includes('Id="UTC"')) || badTz) {
        res.writeHead(500, { "Content-Type": "text/xml; charset=utf-8" });
        return res.end(
          `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultstring>The specified time zone isn't valid.</faultstring></s:Fault></s:Body></s:Envelope>`,
        );
      }
      const emails = blocks(raw, "MailboxData")
        .map((b) => (tag(b, "Address") || "").toLowerCase())
        .filter(Boolean);
      const windowStart = tag(raw, "StartTime") || "";
      const interval = Number(tag(raw, "MergedFreeBusyIntervalInMinutes") || 30);
      state.calls.push({ op: "GetUserAvailability" });
      state.availabilityRequests.push({ emails, windowStart, interval });
      const av = state.availability || {};
      const rawTd = av.targetDate || new Date();
      const td =
        rawTd instanceof Date
          ? rawTd
          : /^\d{4}-\d{2}-\d{2}$/.test(String(rawTd))
            ? new Date(`${rawTd}T00:00:00`)
            : new Date(String(rawTd));
      const wh = `<t:WorkingHours><t:WorkingPeriodArray><t:WorkingPeriod><t:DayOfWeek>Monday Tuesday Wednesday Thursday Friday</t:DayOfWeek><t:StartTimeInMinutes>540</t:StartTimeInMinutes><t:EndTimeInMinutes>1080</t:EndTimeInMinutes></t:WorkingPeriod></t:WorkingPeriodArray></t:WorkingHours>`;
      const evXml = (sh, eh, busy, subj, loc, priv) =>
        `<t:CalendarEvent><t:StartTime>${localUtcNoZ(td, sh)}</t:StartTime><t:EndTime>${localUtcNoZ(td, eh)}</t:EndTime><t:BusyType>${busy}</t:BusyType><t:CalendarEventDetails><t:Subject>${subj}</t:Subject><t:Location>${loc}</t:Location><t:IsPrivate>${priv}</t:IsPrivate></t:CalendarEventDetails></t:CalendarEvent>`;
      const fbResp = (events) =>
        `<m:FreeBusyResponse><m:ResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode></m:ResponseMessage><m:FreeBusyView><t:FreeBusyViewType>DetailedMerged</t:FreeBusyViewType><t:CalendarEventArray>${events}</t:CalendarEventArray>${wh}</m:FreeBusyView></m:FreeBusyResponse>`;

      const bodyXml = emails
        .map((e) => {
          if (av.aliceEmail && e === av.aliceEmail.toLowerCase())
            return fbResp(
              evXml(10, 11, "Busy", "Ревью архитектуры (Outlook)", "Переговорная B", false),
            );
          if (av.bobEmail && e === av.bobEmail.toLowerCase())
            return fbResp(
              evXml(11, 13, "OOF", "Выезд к клиенту", "Внешний офис", false) +
                evXml(14, 15, "Tentative", "Секретный медосмотр", "Клиника", true),
            );
          if (av.carolEmail && e === av.carolEmail.toLowerCase()) {
            const cs = new Date(td.getFullYear(), td.getMonth(), td.getDate(), 13, 0, 0).getTime();
            const m = mergedBusy(
              windowStart,
              [{ startMs: cs, endMs: cs + 3600_000, code: "2" }],
              interval,
              48,
            );
            return `<m:FreeBusyResponse><m:ResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode></m:ResponseMessage><m:FreeBusyView><t:FreeBusyViewType>MergedOnly</t:FreeBusyViewType><t:MergedFreeBusy>${m}</t:MergedFreeBusy>${wh}</m:FreeBusyView></m:FreeBusyResponse>`;
          }
          if (e === "room-402@company.local")
            return fbResp(evXml(10, 12, "Busy", "Бронь переговорной 402", "4 этаж", false));
          if (e === "d.sokolov@company.local")
            return fbResp(evXml(12, 13, "Busy", "Архсовет (только Outlook)", "Outlook", false));
          return `<m:FreeBusyResponse><m:ResponseMessage ResponseClass="Error"><m:MessageText>Not found</m:MessageText><m:ResponseCode>ErrorMailRecipientNotFound</m:ResponseCode></m:ResponseMessage></m:FreeBusyResponse>`;
        })
        .join("");
      return sendSoap(
        `<m:GetUserAvailabilityResponse><m:FreeBusyResponseArray>${bodyXml}</m:FreeBusyResponseArray></m:GetUserAvailabilityResponse>`,
      );
    }

    if (raw.includes("ResolveNames")) {
      const q = (tag(raw, "UnresolvedEntry") || "").trim().toLowerCase();
      state.calls.push({ op: "ResolveNames" });
      state.resolveNamesQueries.push(q);
      const matches = galDirectory.filter((c) =>
        [c.displayName, c.email, c.department, c.jobTitle].some((f) => f.toLowerCase().includes(q)),
      );
      if (!matches.length)
        return sendSoap(
          `<m:ResolveNamesResponse><m:ResponseMessages><m:ResolveNamesResponseMessage ResponseClass="Error"><m:MessageText>No results</m:MessageText><m:ResponseCode>ErrorNameResolutionNoResults</m:ResponseCode></m:ResolveNamesResponseMessage></m:ResponseMessages></m:ResolveNamesResponse>`,
        );
      const resXml = matches
        .map(
          (c) =>
            `<t:Resolution><t:Mailbox><t:Name>${esc(c.displayName)}</t:Name><t:EmailAddress>${esc(c.email)}</t:EmailAddress><t:RoutingType>SMTP</t:RoutingType><t:MailboxType>${esc(c.mailboxType)}</t:MailboxType></t:Mailbox><t:Contact><t:DisplayName>${esc(c.displayName)}</t:DisplayName><t:CompanyName>${esc(c.company)}</t:CompanyName><t:Department>${esc(c.department)}</t:Department><t:JobTitle>${esc(c.jobTitle)}</t:JobTitle></t:Contact></t:Resolution>`,
        )
        .join("");
      return sendSoap(
        `<m:ResolveNamesResponse><m:ResponseMessages><m:ResolveNamesResponseMessage ResponseClass="${matches.length > 1 ? "Warning" : "Success"}"><m:ResponseCode>${matches.length > 1 ? "ErrorNameResolutionMultipleResults" : "NoError"}</m:ResponseCode><m:ResolutionSet TotalItemsInView="${matches.length}" IncludesLastItemInRange="true">${resXml}</m:ResolutionSet></m:ResolveNamesResponseMessage></m:ResponseMessages></m:ResolveNamesResponse>`,
      );
    }

    if (raw.includes("FindItem") && raw.includes('Id="contacts"')) {
      state.calls.push({ op: "FindContacts" });
      const itemsXml = personalContacts
        .map(
          (c) =>
            `<t:Contact><t:DisplayName>${esc(c.displayName)}</t:DisplayName><t:CompanyName>${esc(c.company)}</t:CompanyName><t:Department>${esc(c.department)}</t:Department><t:JobTitle>${esc(c.jobTitle)}</t:JobTitle><t:EmailAddresses><t:Entry Key="EmailAddress1">SMTP:${esc(c.email)}</t:Entry></t:EmailAddresses></t:Contact>`,
        )
        .join("");
      return sendSoap(
        `<m:FindItemResponse><m:ResponseMessages><m:FindItemResponseMessage ResponseClass="Success"><m:RootFolder><t:Items>${itemsXml}</t:Items></m:RootFolder></m:FindItemResponseMessage></m:ResponseMessages></m:FindItemResponse>`,
      );
    }

    if (raw.includes("FindItem") && raw.includes("CalendarView")) {
      state.calls.push({ op: "FindCalendarItems" });
      const itemsXml = state.calendarItems
        .map(
          (ev) =>
            `<t:CalendarItem><t:ItemId Id="${esc(ev.id)}" ChangeKey="${esc(ev.changeKey)}" /><t:Subject>${esc(ev.subject)}</t:Subject><t:Body BodyType="Text">${esc(ev.body)}</t:Body><t:Start>${esc(ev.start)}</t:Start><t:End>${esc(ev.end)}</t:End><t:Location>${esc(ev.location)}</t:Location><t:IsAllDayEvent>false</t:IsAllDayEvent><t:IsRecurring>${ev.isRecurring ? "true" : "false"}</t:IsRecurring><t:IsCancelled>false</t:IsCancelled><t:MyResponseType>Accept</t:MyResponseType><t:Organizer><t:Mailbox><t:Name>${esc(ev.organizerName)}</t:Name><t:EmailAddress>${esc(ev.organizerEmail)}</t:EmailAddress></t:Mailbox></t:Organizer></t:CalendarItem>`,
        )
        .join("");
      return sendSoap(
        `<m:FindItemResponse><m:ResponseMessages><m:FindItemResponseMessage ResponseClass="Success"><m:RootFolder><t:Items>${itemsXml}</t:Items></m:RootFolder></m:FindItemResponseMessage></m:ResponseMessages></m:FindItemResponse>`,
      );
    }

    if (raw.includes("FindItem") || soapAction.includes("FindItem")) {
      const dist = attr(raw, "DistinguishedFolderId", "Id");
      const fid = attr(raw, "FolderId", "Id");
      const folder = dist || (fid ? `ews:${fid}` : "inbox");
      const queryString = (tag(raw, "QueryString") || "").trim().toLowerCase();
      const maxEntries = Math.max(
        1,
        Number(attr(raw, "IndexedPageItemView", "MaxEntriesReturned") || 50),
      );
      const offset = Math.max(0, Number(attr(raw, "IndexedPageItemView", "Offset") || 0));
      state.calls.push({ op: "FindMailItems", folder, offset, maxEntries, queryString });
      const matching = state.mailItems
        .filter((m) => {
          if (m.folder !== folder) return false;
          if (!queryString) return true;
          const hay = [
            m.subject,
            m.fromName,
            m.fromEmail,
            m.body,
            ...(m.to || []).map((r) => `${r.name || ""} ${r.email || ""}`),
            ...(m.cc || []).map((r) => `${r.name || ""} ${r.email || ""}`),
            ...(m.attachments || []).map((a) => a.name || ""),
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          return hay.includes(queryString);
        })
        .sort(
          (a, b) =>
            Date.parse(b.sentAt || b.createdAt || b.receivedAt || "") -
            Date.parse(a.sentAt || a.createdAt || a.receivedAt || ""),
        );
      const slice = matching.slice(offset, offset + maxEntries);
      const includesLast = offset + slice.length >= matching.length;
      const itemsXml = slice.map(renderMail).join("");
      return sendSoap(
        `<m:FindItemResponse><m:ResponseMessages><m:FindItemResponseMessage ResponseClass="Success"><m:RootFolder IndexedPagingOffset="${offset + slice.length}" TotalItemsInView="${matching.length}" IncludesLastItemInRange="${includesLast ? "true" : "false"}"><t:Items>${itemsXml}</t:Items></m:RootFolder></m:FindItemResponseMessage></m:ResponseMessages></m:FindItemResponse>`,
      );
    }

    if (raw.includes("GetAttachment") || soapAction.includes("GetAttachment")) {
      const attId = attr(raw, "AttachmentId", "Id") || "";
      state.calls.push({ op: "GetAttachment", attachmentId: attId });
      let foundAtt = null;
      for (const m of state.mailItems) {
        const hit = (m.attachments || []).find((a) => a.id === attId);
        if (hit) {
          foundAtt = hit;
          break;
        }
      }
      const name = foundAtt?.name || "attachment.txt";
      const contentType = foundAtt?.contentType || "application/octet-stream";
      const contentBase64 =
        foundAtt?.contentBase64 ||
        Buffer.from(`LSM.Comms Exchange attachment preview: ${name}\n`, "utf8").toString("base64");
      return sendSoap(
        `<m:GetAttachmentResponse><m:ResponseMessages><m:GetAttachmentResponseMessage ResponseClass="Success"><m:Attachments><t:FileAttachment><t:AttachmentId Id="${esc(attId)}" /><t:Name>${esc(name)}</t:Name><t:ContentType>${esc(contentType)}</t:ContentType><t:Content>${contentBase64}</t:Content></t:FileAttachment></m:Attachments></m:GetAttachmentResponseMessage></m:ResponseMessages></m:GetAttachmentResponse>`,
      );
    }

    if (raw.includes("CreateAttachment") || soapAction.includes("CreateAttachment")) {
      const parentId = attr(raw, "ParentItemId", "Id") || "";
      const fileBlocks = blocks(raw, "FileAttachment");
      state.calls.push({ op: "CreateAttachment", parentId, count: fileBlocks.length });
      const parent = state.mailItems.find((m) => m.id === parentId);
      const outXml = fileBlocks
        .map((fb, idx) => {
          const attId = `ews-att-${++state.nextId}-${idx}`;
          const name = tag(fb, "Name") || "file";
          const contentType = tag(fb, "ContentType") || "application/octet-stream";
          const contentBase64 = tag(fb, "Content") || "";
          if (parent) {
            parent.attachments = parent.attachments || [];
            parent.attachments.push({
              id: attId,
              name,
              contentType,
              size: Buffer.byteLength(contentBase64, "base64"),
              isInline: false,
              contentBase64,
            });
          }
          return `<t:FileAttachment><t:AttachmentId Id="${esc(attId)}" RootItemId="${esc(parentId)}" RootItemChangeKey="ck-att-${state.nextId}" /></t:FileAttachment>`;
        })
        .join("");
      return sendSoap(
        `<m:CreateAttachmentResponse><m:ResponseMessages><m:CreateAttachmentResponseMessage ResponseClass="Success"><m:Attachments>${outXml}</m:Attachments></m:CreateAttachmentResponseMessage></m:ResponseMessages></m:CreateAttachmentResponse>`,
      );
    }

    if (raw.includes("SendItem") || soapAction.includes("SendItem")) {
      const id = attr(raw, "ItemId", "Id") || "";
      state.calls.push({ op: "SendItem", id });
      const mail = state.mailItems.find((m) => m.id === id);
      if (mail) mail.folder = "sentitems";
      return sendSoap(
        `<m:SendItemResponse><m:ResponseMessages><m:SendItemResponseMessage ResponseClass="Success" /></m:ResponseMessages></m:SendItemResponse>`,
      );
    }

    if (raw.includes("GetItem") || soapAction.includes("GetItem")) {
      const ids = [...raw.matchAll(/<(?:[a-zA-Z0-9_-]+:)?ItemId\s+[^>]*Id="([^"]+)"/g)].map(
        (m) => m[1],
      );
      state.calls.push({ op: "GetItem", itemId: ids[0] || null, itemIds: ids });
      const itemsXml = ids
        .map((id) => state.mailItems.find((m) => m.id === id))
        .filter(Boolean)
        .map(renderMail)
        .join("");
      return sendSoap(
        `<m:GetItemResponse><m:ResponseMessages><m:GetItemResponseMessage ResponseClass="Success"><m:Items>${itemsXml}</m:Items></m:GetItemResponseMessage></m:ResponseMessages></m:GetItemResponse>`,
      );
    }

    if (
      (raw.includes("CreateItem") || soapAction.includes("CreateItem")) &&
      raw.includes("CalendarItem")
    ) {
      const id = `ews-cal-${++state.nextId}`;
      const subject = tag(raw, "Subject") || "";
      const location = tag(raw, "Location") || "";
      const hasRecurrence = raw.includes("<t:Recurrence>");
      const sendMode = attr(raw, "CreateItem", "SendMeetingInvitations");
      const attendeeEmails = blocks(raw, "Attendee")
        .map((b) => (tag(b, "EmailAddress") || "").toLowerCase())
        .filter(Boolean);
      state.calls.push({
        op: "CreateCalendarItem",
        id,
        subject,
        location,
        hasRecurrence,
        sendMode,
        body: raw,
      });
      state.createdCalendarInvites.push({ id, subject, sendMode, attendeeEmails });
      state.calendarItems.push({
        id,
        changeKey: `ck-${state.nextId}`,
        subject,
        body: tag(raw, "Body") || "",
        location,
        organizerName: "Алексей",
        organizerEmail: "alexey@company.local",
        start: tag(raw, "Start") || new Date().toISOString(),
        end: tag(raw, "End") || new Date().toISOString(),
        isRecurring: hasRecurrence,
      });
      return sendSoap(
        `<m:CreateItemResponse><m:ResponseMessages><m:CreateItemResponseMessage ResponseClass="Success"><m:Items><t:CalendarItem><t:ItemId Id="${id}" ChangeKey="ck-${state.nextId}" /></t:CalendarItem></m:Items></m:CreateItemResponseMessage></m:ResponseMessages></m:CreateItemResponse>`,
      );
    }

    if (raw.includes("CreateItem") || soapAction.includes("CreateItem")) {
      const id = `ews-sent-${++state.nextId}`;
      const subject = tag(raw, "Subject") || "";
      const bodyText = tag(raw, "Body") || "";
      const toEmail = tag(raw, "EmailAddress") || "";
      state.calls.push({ op: "SendMail", id, subject, toEmail, body: raw });
      state.sentPayloads.push({ id, subject, body: bodyText, rawXml: raw });
      state.mailItems.push({
        id,
        changeKey: `mck-${state.nextId}`,
        folder: "sentitems",
        subject,
        fromName: "Алексей (Exchange)",
        fromEmail: "alexey@company.local",
        to: [{ name: toEmail, email: toEmail }],
        cc: [],
        body: bodyText,
        isRead: true,
        receivedAt: new Date().toISOString(),
        attachments: [],
      });
      return sendSoap(
        `<m:CreateItemResponse><m:ResponseMessages><m:CreateItemResponseMessage ResponseClass="Success"><m:Items><t:Message><t:ItemId Id="${id}" ChangeKey="mck-${state.nextId}" /></t:Message></m:Items></m:CreateItemResponseMessage></m:ResponseMessages></m:CreateItemResponse>`,
      );
    }

    if (raw.includes("UpdateItem") || soapAction.includes("UpdateItem")) {
      const id = attr(raw, "ItemId", "Id");
      const isReadVal = tag(raw, "IsRead");
      if (isReadVal !== null) {
        state.calls.push({ op: "MarkMailRead", id, isRead: isReadVal === "true", body: raw });
        const mail = state.mailItems.find((x) => x.id === id);
        if (mail) mail.isRead = isReadVal === "true";
        return sendSoap(
          `<m:UpdateItemResponse><m:ResponseMessages><m:UpdateItemResponseMessage ResponseClass="Success"><m:Items><t:Message><t:ItemId Id="${esc(id || "")}" ChangeKey="ck-upd-${++state.nextId}" /></t:Message></m:Items></m:UpdateItemResponseMessage></m:ResponseMessages></m:UpdateItemResponse>`,
        );
      }
      const flagStatus = tag(raw, "FlagStatus");
      if (flagStatus !== null) {
        const isFlagged = flagStatus.toLowerCase() === "flagged";
        state.calls.push({ op: "SetMailFlag", id, isFlagged, body: raw });
        const mail = state.mailItems.find((x) => x.id === id);
        if (mail) mail.isFlagged = isFlagged;
        return sendSoap(
          `<m:UpdateItemResponse><m:ResponseMessages><m:UpdateItemResponseMessage ResponseClass="Success"><m:Items><t:Message><t:ItemId Id="${esc(id || "")}" ChangeKey="ck-upd-${++state.nextId}" /></t:Message></m:Items></m:UpdateItemResponseMessage></m:ResponseMessages></m:UpdateItemResponse>`,
        );
      }
      const isOcc = raw.includes("OccurrenceItemId");
      const recurringMasterId = attr(raw, "OccurrenceItemId", "RecurringMasterId");
      const instanceIndex = attr(raw, "OccurrenceItemId", "InstanceIndex");
      const subject = tag(raw, "Subject") || "";
      const sendMode = attr(raw, "UpdateItem", "SendMeetingInvitationsOrCancellations");
      state.calls.push({
        op: isOcc ? "UpdateCalendarOccurrence" : "UpdateCalendarItem",
        sendMode,
        itemId: isOcc ? `${recurringMasterId}#${instanceIndex}` : id,
        recurringMasterId,
        instanceIndex,
        subject,
        body: raw,
      });
      const cal = state.calendarItems.find((x) => x.id === id);
      if (cal && subject) cal.subject = subject;
      return sendSoap(
        `<m:UpdateItemResponse><m:ResponseMessages><m:UpdateItemResponseMessage ResponseClass="Success"><m:Items><t:CalendarItem><t:ItemId Id="${esc(id || recurringMasterId || "")}" ChangeKey="ck-upd-${++state.nextId}" /></t:CalendarItem></m:Items></m:UpdateItemResponseMessage></m:ResponseMessages></m:UpdateItemResponse>`,
      );
    }

    if (raw.includes("MoveItem") || soapAction.includes("MoveItem")) {
      const id = attr(raw, "ItemId", "Id");
      const nextFolder =
        attr(raw, "DistinguishedFolderId", "Id") ||
        (attr(raw, "FolderId", "Id") ? `ews:${attr(raw, "FolderId", "Id")}` : "archive");
      state.movedItems.push({ id, nextFolder });
      const found = state.mailItems.find((m) => m.id === id);
      if (found) found.folder = nextFolder;
      return sendSoap(
        `<m:MoveItemResponse><m:ResponseMessages><m:MoveItemResponseMessage ResponseClass="Success"><m:Items><t:Message><t:ItemId Id="${esc(id || "")}" ChangeKey="ck-moved" /></t:Message></m:Items></m:MoveItemResponseMessage></m:ResponseMessages></m:MoveItemResponse>`,
      );
    }

    if (raw.includes("DeleteItem") || soapAction.includes("DeleteItem")) {
      const isOcc = raw.includes("OccurrenceItemId");
      const id = attr(raw, "ItemId", "Id");
      const recurringMasterId = attr(raw, "OccurrenceItemId", "RecurringMasterId");
      const instanceIndex = attr(raw, "OccurrenceItemId", "InstanceIndex");
      const sendMode = attr(raw, "DeleteItem", "SendMeetingCancellations");
      state.calls.push({
        op: isOcc ? "DeleteCalendarOccurrence" : "DeleteCalendarItem",
        sendMode,
        itemId: id,
        recurringMasterId,
        instanceIndex,
        body: raw,
      });
      if (!isOcc && id) state.calendarItems = state.calendarItems.filter((x) => x.id !== id);
      return sendSoap(
        `<m:DeleteItemResponse><m:ResponseMessages><m:DeleteItemResponseMessage ResponseClass="Success" /></m:ResponseMessages></m:DeleteItemResponse>`,
      );
    }

    if (raw.includes("GetUserOofSettings")) {
      state.calls.push({ op: "GetUserOofSettings" });
      const oof = state.oof || {
        state: "Disabled",
        startTime: null,
        endTime: null,
        internalReply: "",
        externalReply: "",
      };
      return sendSoap(
        `<m:GetUserOofSettingsResponse><m:ResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode></m:ResponseMessage><t:OofSettings><t:OofState>${esc(oof.state)}</t:OofState><t:ExternalAudience>All</t:ExternalAudience>${oof.startTime && oof.endTime ? `<t:Duration><t:StartTime>${esc(oof.startTime)}</t:StartTime><t:EndTime>${esc(oof.endTime)}</t:EndTime></t:Duration>` : ""}<t:InternalReply><t:Message>${esc(oof.internalReply)}</t:Message></t:InternalReply><t:ExternalReply><t:Message>${esc(oof.externalReply)}</t:Message></t:ExternalReply></t:OofSettings></m:GetUserOofSettingsResponse>`,
      );
    }

    if (raw.includes("SetUserOofSettings")) {
      state.calls.push({ op: "SetUserOofSettings", body: raw });
      state.oof = {
        state: tag(raw, "OofState") || "Disabled",
        startTime: tag(raw, "StartTime") || null,
        endTime: tag(raw, "EndTime") || null,
        internalReply: tag(raw, "InternalReply") || "",
        externalReply: tag(raw, "ExternalReply") || "",
      };
      return sendSoap(
        `<m:SetUserOofSettingsResponse><m:ResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode></m:ResponseMessage></m:SetUserOofSettingsResponse>`,
      );
    }

    if (
      raw.includes("AcceptItem") ||
      raw.includes("TentativelyAcceptItem") ||
      raw.includes("DeclineItem")
    ) {
      const refId = attr(raw, "ReferenceItemId", "Id") || "";
      const kind = raw.includes("DeclineItem")
        ? "decline"
        : raw.includes("TentativelyAcceptItem")
          ? "tentative"
          : "accept";
      state.calls.push({ op: "RespondMeetingInvite", itemId: refId, response: kind });
      return sendSoap(
        `<m:CreateItemResponse><m:ResponseMessages><m:CreateItemResponseMessage ResponseClass="Success"><m:Items /></m:CreateItemResponseMessage></m:ResponseMessages></m:CreateItemResponse>`,
      );
    }

    sendSoap(`<m:GenericOk />`);
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${port}/EWS/Exchange.asmx`,
        state,
        reset,
        close: () => {
          server.closeAllConnections?.();
          return new Promise((r) => server.close(() => r()));
        },
      });
    });
  });
}
