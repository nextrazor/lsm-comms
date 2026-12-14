import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { connectExchangeSchema } from "@lsm/shared";
import { HttpError, parseBody } from "../src/lib/http.js";
import { formatEwsTransportError, stopEwsAgents, testEwsConnection } from "../src/services/ews.js";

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
