import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { connectExchangeSchema } from "@lsm/shared";
import { HttpError, parseBody } from "../src/lib/http.js";
import {
  ewsFindCalendarEvents,
  formatEwsTransportError,
  stopEwsAgents,
  testEwsConnection,
} from "../src/services/ews.js";

test("parseBody returns Russian fieldErrors in details and defaults optional username to email", () => {
  assert.throws(
    () =>
      parseBody(
        connectExchangeSchema,
        { ewsUrl: "badhost", email: "invalid-email" },
        "Проверьте корректность полей Exchange",
      ),
    (err: unknown) => {
      if (!(err instanceof HttpError) || err.statusCode !== 400) return false;
      const fe = (err.details as { fieldErrors?: Record<string, string[]> })?.fieldErrors ?? {};
      return (
        Boolean(fe.ewsUrl?.[0]?.includes("доменное имя")) &&
        Boolean(fe.email?.[0]?.includes("корректный корпоративный email"))
      );
    },
  );

  const ok = parseBody(connectExchangeSchema, {
    ewsUrl: "mail.corp.local",
    email: "user@corp.local",
  });
  assert.equal(ok.username, "user@corp.local");
  assert.equal(ok.allowSelfSignedTls, true);
});

test("formatEwsTransportError returns clear Russian diagnostics for DNS, network, and TLS errors", () => {
  const dnsErr = formatEwsTransportError(
    Object.assign(new Error("getaddrinfo EAI_AGAIN"), { code: "EAI_AGAIN" }),
    "mail.corp.local",
  );
  assert.match(dnsErr.message, /не найден в DNS.*EAI_AGAIN/);

  const netErr = formatEwsTransportError(
    Object.assign(new Error("connect EHOSTUNREACH"), { code: "EHOSTUNREACH" }),
    "mail.corp.local",
  );
  assert.match(netErr.message, /Нет ответа от сервера.*EHOSTUNREACH/);

  const tlsErr = formatEwsTransportError(
    Object.assign(new Error("Hostname mismatch"), { code: "ERR_TLS_CERT_ALTNAME_INVALID" }),
    "mail.corp.local",
  );
  assert.match(tlsErr.message, /Ошибка проверки SSL-сертификата.*ERR_TLS_CERT_ALTNAME_INVALID/);
  assert.match(tlsErr.message, /Доверять самоподписанному/);
});

test("testEwsConnection sends canonical xmlns:m without trailing slash and formats SOAP faults", async () => {
  let mode: "ok" | "fault" | "html" = "ok";
  let lastAction = "";
  let lastBody = "";

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      lastAction = String(req.headers.soapaction ?? "");
      lastBody = Buffer.concat(chunks).toString("utf8");
      if (mode === "html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html><body>OWA Login</body></html>");
        return;
      }
      if (mode === "fault") {
        res.writeHead(500, { "Content-Type": "text/xml; charset=utf-8" });
        res.end(
          '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>a:ErrorInvalidRequest</faultcode><faultstring>The request is invalid.</faultstring></s:Fault></s:Body></s:Envelope>',
        );
        return;
      }
      if (
        !lastBody.includes('xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages"')
      ) {
        res.writeHead(500, { "Content-Type": "text/xml; charset=utf-8" });
        res.end("<s:Fault><faultstring>Invalid namespace</faultstring></s:Fault>");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
      res.end(
        '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"><s:Body><m:GetFolderResponse><m:ResponseMessages><m:GetFolderResponseMessage ResponseClass="Success"><m:Folders><t:CalendarFolder><t:DisplayName>Календарь</t:DisplayName></t:CalendarFolder><t:Folder><t:DisplayName>Входящие</t:DisplayName><t:UnreadCount>3</t:UnreadCount></t:Folder></m:Folders></m:GetFolderResponseMessage></m:ResponseMessages></m:GetFolderResponse></s:Body></s:Envelope>',
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const cfg = {
    ewsUrl: `http://127.0.0.1:${port}/EWS/Exchange.asmx`,
    username: "user@corp.local",
    password: "secret",
    authType: "basic" as const,
    allowSelfSignedTls: true,
  };

  try {
    const info = await testEwsConnection(cfg);
    assert.deepEqual(info, { ok: true, calendarDisplayName: "Календарь", inboxUnreadCount: 3 });
    assert.equal(
      lastAction,
      '"http://schemas.microsoft.com/exchange/services/2006/messages/GetFolder"',
    );
    assert.equal(
      lastBody.includes('xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages"'),
      true,
    );
    assert.equal(
      lastBody.includes('xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages/"'),
      false,
    );

    mode = "fault";
    await assert.rejects(
      () => testEwsConnection(cfg),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes("Ошибка Exchange EWS (HTTP 500, a:ErrorInvalidRequest)") &&
        err.message.includes("The request is invalid."),
    );

    mode = "html";
    await assert.rejects(
      () => testEwsConnection(cfg),
      (err: unknown) => err instanceof Error && err.message.includes("вернул HTML-страницу"),
    );
  } finally {
    stopEwsAgents();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("ewsFindCalendarEvents hydrates email body and categorized attendees via GetItem", async () => {
  const actions: string[] = [];
  let getItemBodies: string[] = [];
  let failGetItem = false;

  const findItemXml = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types">
  <s:Body>
    <m:FindItemResponse>
      <m:ResponseMessages>
        <m:FindItemResponseMessage ResponseClass="Success">
          <m:RootFolder IncludesLastItemInRange="true">
            <t:Items>
              <t:CalendarItem>
                <t:ItemId Id="EV-HTML-1" ChangeKey="CK-1" />
                <t:Subject>Синхронизация команды</t:Subject>
                <t:Start>2026-12-20T09:00:00Z</t:Start>
                <t:End>2026-12-20T10:00:00Z</t:End>
                <t:Location>Переговорная А</t:Location>
                <t:DisplayTo>Анна Смирнова; Борис Орлов</t:DisplayTo>
                <t:DisplayCc>Елена Козлова</t:DisplayCc>
                <t:MyResponseType>Accept</t:MyResponseType>
                <t:Organizer><t:Mailbox><t:Name>Иван Петров</t:Name><t:EmailAddress>ivan@corp.local</t:EmailAddress></t:Mailbox></t:Organizer>
              </t:CalendarItem>
              <t:CalendarItem>
                <t:ItemId Id="EV-PLAIN-2" ChangeKey="CK-2" />
                <t:Subject>Короткий созвон</t:Subject>
                <t:Start>2026-12-20T12:00:00Z</t:Start>
                <t:End>2026-12-20T12:30:00Z</t:End>
              </t:CalendarItem>
            </t:Items>
          </m:RootFolder>
        </m:FindItemResponseMessage>
      </m:ResponseMessages>
    </m:FindItemResponse>
  </s:Body>
</s:Envelope>`;

  const getItemXml = (bodyXml: string) => {
    const items: string[] = [];
    if (bodyXml.includes('Id="EV-HTML-1"')) {
      items.push(`<m:GetItemResponseMessage ResponseClass="Success">
        <m:Items>
          <t:CalendarItem>
            <t:ItemId Id="EV-HTML-1" ChangeKey="CK-1" />
            <t:Subject>Синхронизация команды</t:Subject>
            <t:Body BodyType="HTML">&lt;html&gt;&lt;body&gt;&lt;p&gt;Повестка дня:&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Релиз&lt;/li&gt;&lt;li&gt;Метрики&lt;/li&gt;&lt;/ul&gt;&lt;/body&gt;&lt;/html&gt;</t:Body>
            <t:Start>2026-12-20T09:00:00Z</t:Start>
            <t:End>2026-12-20T10:00:00Z</t:End>
            <t:Location>Переговорная А</t:Location>
            <t:Organizer><t:Mailbox><t:Name>Иван Петров</t:Name><t:EmailAddress>ivan@corp.local</t:EmailAddress></t:Mailbox></t:Organizer>
            <t:RequiredAttendees>
              <t:Attendee><t:Mailbox><t:Name>Анна Смирнова</t:Name><t:EmailAddress>anna@corp.local</t:EmailAddress></t:Mailbox><t:ResponseType>Accept</t:ResponseType></t:Attendee>
              <t:Attendee><t:Mailbox><t:Name>Борис Орлов</t:Name><t:EmailAddress>boris@corp.local</t:EmailAddress></t:Mailbox><t:ResponseType>Tentative</t:ResponseType></t:Attendee>
            </t:RequiredAttendees>
            <t:OptionalAttendees>
              <t:Attendee><t:Mailbox><t:Name>Елена Козлова</t:Name><t:EmailAddress>elena@corp.local</t:EmailAddress></t:Mailbox><t:ResponseType>Decline</t:ResponseType></t:Attendee>
              <t:Attendee><t:Mailbox><t:Name>Анна Смирнова</t:Name><t:EmailAddress>ANNA@CORP.LOCAL</t:EmailAddress></t:Mailbox><t:ResponseType>Accept</t:ResponseType></t:Attendee>
            </t:OptionalAttendees>
            <t:Resources>
              <t:Attendee><t:Mailbox><t:Name>Переговорная А</t:Name><t:EmailAddress>room-a@corp.local</t:EmailAddress></t:Mailbox><t:ResponseType>Accept</t:ResponseType></t:Attendee>
            </t:Resources>
          </t:CalendarItem>
        </m:Items>
      </m:GetItemResponseMessage>`);
    }
    if (bodyXml.includes('Id="EV-PLAIN-2"')) {
      items.push(`<m:GetItemResponseMessage ResponseClass="Success">
        <m:Items>
          <t:CalendarItem>
            <t:ItemId Id="EV-PLAIN-2" ChangeKey="CK-2" />
            <t:Subject>Короткий созвон</t:Subject>
            <t:Body BodyType="Text">Обсудим план на Q1.\nСсылка: https://meet.corp.local/demo</t:Body>
            <t:Start>2026-12-20T12:00:00Z</t:Start>
            <t:End>2026-12-20T12:30:00Z</t:End>
          </t:CalendarItem>
        </m:Items>
      </m:GetItemResponseMessage>`);
    }
    return `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"><s:Body><m:GetItemResponse><m:ResponseMessages>${items.join("")}</m:ResponseMessages></m:GetItemResponse></s:Body></s:Envelope>`;
  };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const action = String(req.headers.soapaction ?? "");
      const body = Buffer.concat(chunks).toString("utf8");
      actions.push(action);
      if (action.endsWith('/FindItem"')) {
        res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
        res.end(findItemXml);
        return;
      }
      if (action.endsWith('/GetItem"')) {
        getItemBodies.push(body);
        if (failGetItem) {
          res.writeHead(500, { "Content-Type": "text/xml; charset=utf-8" });
          res.end("<s:Fault><faultstring>Temporary error</faultstring></s:Fault>");
          return;
        }
        res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
        res.end(getItemXml(body));
        return;
      }
      res.writeHead(404).end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const cfg = {
    ewsUrl: `http://127.0.0.1:${port}/EWS/Exchange.asmx`,
    username: "user@corp.local",
    password: "secret",
    authType: "basic" as const,
    allowSelfSignedTls: true,
  };

  try {
    const events = await ewsFindCalendarEvents(
      cfg,
      "2026-12-01T00:00:00.000Z",
      "2026-12-31T23:59:59.000Z",
    );
    assert.equal(events.length, 2);
    assert.equal(getItemBodies.length, 1);
    assert.match(getItemBodies[0]!, /<t:BodyType>Best<\/t:BodyType>/);

    const htmlEv = events.find((e) => e.ewsItemId === "EV-HTML-1")!;
    assert.equal(htmlEv.detailsHydrated, true);
    assert.match(htmlEv.bodyHtml ?? "", /<p>Повестка дня:<\/p>/);
    assert.match(htmlEv.bodyText ?? "", /Повестка дня:/);
    assert.match(htmlEv.bodyPreview ?? "", /Релиз/);
    assert.deepEqual(htmlEv.attendees, [
      { name: "Анна Смирнова", email: "anna@corp.local", responseType: "Accept", type: "required" },
      {
        name: "Борис Орлов",
        email: "boris@corp.local",
        responseType: "Tentative",
        type: "required",
      },
      {
        name: "Елена Козлова",
        email: "elena@corp.local",
        responseType: "Decline",
        type: "optional",
      },
      {
        name: "Переговорная А",
        email: "room-a@corp.local",
        responseType: "Accept",
        type: "resource",
      },
    ]);

    const plainEv = events.find((e) => e.ewsItemId === "EV-PLAIN-2")!;
    assert.equal(plainEv.detailsHydrated, true);
    assert.equal(plainEv.bodyHtml, null);
    assert.equal(plainEv.bodyText, "Обсудим план на Q1.\nСсылка: https://meet.corp.local/demo");

    // ChangeKey skip: EV-HTML-1 already hydrated with CK-1, only EV-PLAIN-2 should be fetched via GetItem
    getItemBodies = [];
    const partial = await ewsFindCalendarEvents(
      cfg,
      "2026-12-01T00:00:00.000Z",
      "2026-12-31T23:59:59.000Z",
      { skipHydrateChangeKeys: new Map([["EV-HTML-1", "CK-1"]]) },
    );
    assert.equal(getItemBodies.length, 1);
    assert.equal(getItemBodies[0]!.includes('Id="EV-HTML-1"'), false);
    assert.equal(getItemBodies[0]!.includes('Id="EV-PLAIN-2"'), true);
    assert.equal(partial.find((e) => e.ewsItemId === "EV-HTML-1")?.detailsHydrated, undefined);
    assert.equal(partial.find((e) => e.ewsItemId === "EV-PLAIN-2")?.detailsHydrated, true);

    // Fallback when GetItem fails: keeps FindItem summary and parses DisplayTo/DisplayCc
    failGetItem = true;
    const fallback = await ewsFindCalendarEvents(
      cfg,
      "2026-12-01T00:00:00.000Z",
      "2026-12-31T23:59:59.000Z",
    );
    const fbEv = fallback.find((e) => e.ewsItemId === "EV-HTML-1")!;
    assert.equal(fbEv.detailsHydrated, undefined);
    assert.deepEqual(fbEv.attendees, [
      { name: "Анна Смирнова", email: "", type: "required" },
      { name: "Борис Орлов", email: "", type: "required" },
      { name: "Елена Козлова", email: "", type: "optional" },
    ]);
  } finally {
    stopEwsAgents();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
