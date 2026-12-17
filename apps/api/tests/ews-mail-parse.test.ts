import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { detectSafeInlineMime } from "../src/routes/exchange-mail-eml.js";
import { stopEwsAgents } from "../src/services/ews.js";
import { ewsFindMailMessagesPage } from "../src/services/ews-mail.js";
import {
  extractTopLevelXmlBlocks,
  parseMailMessageBlocks,
  parseValidMailIsoDate,
  resolveEwsMailDateIso,
} from "../src/services/ews-mail-parse.js";

test("ews-mail-parse prioritizes sent/created dates, rejects sentinel/empty dates, and never invents NOW()", () => {
  assert.equal(parseValidMailIsoDate(""), null);
  assert.equal(parseValidMailIsoDate("   "), null);
  assert.equal(parseValidMailIsoDate("0001-01-01T00:00:00Z"), null);
  assert.equal(parseValidMailIsoDate("1601-01-01T00:00:00Z"), null);
  assert.equal(parseValidMailIsoDate("not-a-date"), null);
  assert.equal(parseValidMailIsoDate("2025-05-10T12:34:56Z"), "2025-05-10T12:34:56.000Z");

  const soapWithAllDates = `
    <m:FindItemResponse><m:ResponseMessages><m:FindItemResponseMessage ResponseClass="Success">
      <m:RootFolder IncludesLastItemInRange="true"><t:Items>
        <t:Message>
          <t:ItemId Id="msg-sent-first" ChangeKey="ck-1" />
          <t:Subject>Отправленное письмо</t:Subject>
          <t:DateTimeReceived>2026-12-17T11:00:00Z</t:DateTimeReceived>
          <t:DateTimeCreated>2026-12-15T09:00:00Z</t:DateTimeCreated>
          <t:DateTimeSent>2026-12-14T08:30:00Z</t:DateTimeSent>
        </t:Message>
        <t:Message>
          <t:ItemId Id="msg-empty-recv-fallback-created" ChangeKey="ck-2" />
          <t:Subject>Черновик без DateTimeReceived</t:Subject>
          <t:DateTimeReceived></t:DateTimeReceived>
          <t:DateTimeSent>0001-01-01T00:00:00Z</t:DateTimeSent>
          <t:DateTimeCreated>2026-11-01T14:20:00Z</t:DateTimeCreated>
        </t:Message>
        <t:Message>
          <t:ItemId Id="msg-rfc-header" ChangeKey="ck-3" />
          <t:Subject>Из RFC заголовка</t:Subject>
          <t:InternetMessageHeaders>
            <t:InternetMessageHeader HeaderName="Date">Thu, 10 Oct 2024 10:15:00 +0000</t:InternetMessageHeader>
          </t:InternetMessageHeaders>
        </t:Message>
        <t:Message>
          <t:ItemId Id="msg-no-date" ChangeKey="ck-4" />
          <t:Subject>Без даты в summary</t:Subject>
        </t:Message>
      </t:Items></m:RootFolder>
    </m:FindItemResponseMessage></m:ResponseMessages></m:FindItemResponse>`;

  const parsed = parseMailMessageBlocks(soapWithAllDates, "inbox");
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0]?.ewsItemId, "msg-sent-first");
  assert.equal(parsed[0]?.receivedAt, "2026-12-14T08:30:00.000Z");

  assert.equal(parsed[1]?.ewsItemId, "msg-empty-recv-fallback-created");
  assert.equal(parsed[1]?.receivedAt, "2026-11-01T14:20:00.000Z");

  assert.equal(parsed[2]?.ewsItemId, "msg-rfc-header");
  assert.equal(parsed[2]?.receivedAt, "2024-10-10T10:15:00.000Z");

  // Crucial regression: missing date must remain null, NOT new Date()
  assert.equal(parsed[3]?.ewsItemId, "msg-no-date");
  assert.equal(parsed[3]?.receivedAt, null);

  assert.equal(
    resolveEwsMailDateIso("<t:LastModifiedTime>2025-02-03T04:05:06Z</t:LastModifiedTime>"),
    "2025-02-03T04:05:06.000Z",
  );
});

test("ews-mail-parse preserves outer message dates when ItemAttachment embeds a nested <t:Message>", () => {
  const xmlWithNestedMsg = `
    <m:GetItemResponse><m:ResponseMessages><m:GetItemResponseMessage ResponseClass="Success">
      <t:Items>
        <t:Message>
          <t:ItemId Id="outer-msg" ChangeKey="ck-outer" />
          <t:Subject>Внешнее письмо</t:Subject>
          <t:Attachments>
            <t:ItemAttachment>
              <t:Name>Пересланное письмо</t:Name>
              <t:Message>
                <t:ItemId Id="inner-msg" />
                <t:Subject>Вложенное письмо</t:Subject>
                <t:DateTimeSent>2020-01-01T00:00:00Z</t:DateTimeSent>
              </t:Message>
            </t:ItemAttachment>
          </t:Attachments>
          <t:DateTimeSent>2026-08-20T16:45:00Z</t:DateTimeSent>
        </t:Message>
      </t:Items>
    </m:GetItemResponseMessage></m:ResponseMessages></m:GetItemResponse>`;

  const topBlocks = extractTopLevelXmlBlocks(xmlWithNestedMsg, "Message");
  assert.equal(topBlocks.length, 1);

  const parsed = parseMailMessageBlocks(xmlWithNestedMsg, "inbox");
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.ewsItemId, "outer-msg");
  assert.equal(parsed[0]?.subject, "Внешнее письмо");
  assert.equal(parsed[0]?.receivedAt, "2026-08-20T16:45:00.000Z");
});

test("ewsFindMailMessagesPage requests explicit date fields, sorts by DateTimeSent/DateTimeCreated, and re-hydrates items missing dates even when in skipHydrateIds", async () => {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      requests.push(body);
      res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
      if (body.includes("FindItem")) {
        res.end(`<?xml version="1.0" encoding="utf-8"?>
          <s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types">
            <s:Body><m:FindItemResponse><m:ResponseMessages><m:FindItemResponseMessage ResponseClass="Success">
              <m:RootFolder TotalItemsInView="1" IncludesLastItemInRange="true"><t:Items>
                <t:Message>
                  <t:ItemId Id="cached-item-without-summary-date" ChangeKey="ck-1" />
                  <t:Subject>Старое письмо</t:Subject>
                  <t:IsRead>true</t:IsRead>
                </t:Message>
              </t:Items></m:RootFolder>
            </m:FindItemResponseMessage></m:ResponseMessages></m:FindItemResponse></s:Body>
          </s:Envelope>`);
        return;
      }
      res.end(`<?xml version="1.0" encoding="utf-8"?>
        <s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types">
          <s:Body><m:GetItemResponse><m:ResponseMessages><m:GetItemResponseMessage ResponseClass="Success">
            <t:Items>
              <t:Message>
                <t:ItemId Id="cached-item-without-summary-date" ChangeKey="ck-2" />
                <t:Subject>Старое письмо</t:Subject>
                <t:Body BodyType="Text">Текст письма</t:Body>
                <t:InternetMessageHeaders>
                  <t:InternetMessageHeader HeaderName="Date">Wed, 05 Mar 2025 11:22:33 +0000</t:InternetMessageHeader>
                </t:InternetMessageHeaders>
                <t:IsRead>true</t:IsRead>
              </t:Message>
            </t:Items>
          </m:GetItemResponseMessage></m:ResponseMessages></m:GetItemResponse></s:Body>
        </s:Envelope>`);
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
    const inboxRes = await ewsFindMailMessagesPage(cfg, "inbox", {
      skipHydrateIds: new Set(["cached-item-without-summary-date"]),
    });
    assert.equal(requests.length, 2);
    assert.ok(requests[0]?.includes('FieldURI="item:DateTimeSent"'));
    assert.ok(requests[0]?.includes('FieldURI="item:DateTimeCreated"'));
    assert.ok(requests[0]?.includes('FieldURI="item:DateTimeReceived"'));
    assert.ok(requests[0]?.includes('FieldURI="item:LastModifiedTime"'));
    assert.ok(requests[1]?.includes("GetItem"));
    assert.equal(inboxRes.items[0]?.receivedAt, "2025-03-05T11:22:33.000Z");

    await ewsFindMailMessagesPage(cfg, "drafts");
    assert.ok(
      requests[2]?.includes(
        '<t:FieldOrder Order="Descending"><t:FieldURI FieldURI="item:DateTimeCreated" />',
      ),
    );
  } finally {
    stopEwsAgents();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("ews-mail-parse marks CID-referenced FileAttachments inline even when IsInline is false and falls back to ContentLocation", () => {
  const xml = `
    <m:GetItemResponse><m:ResponseMessages><m:GetItemResponseMessage ResponseClass="Success">
      <t:Items>
        <t:Message>
          <t:ItemId Id="msg-cid-logo" ChangeKey="ck-1" />
          <t:Subject>С логотипом в подписи</t:Subject>
          <t:Body BodyType="HTML">&lt;div&gt;Привет&lt;img src="cid:image001.png%4001DB9999.1234"/&gt;&lt;img src="cid:loc-logo.bmp"/&gt;&lt;/div&gt;</t:Body>
          <t:Attachments>
            <t:FileAttachment>
              <t:AttachmentId Id="AAMk/slash+id==" />
              <t:Name>image001.png</t:Name>
              <t:ContentType>application/octet-stream</t:ContentType>
              <t:ContentId>image001.png@01DB9999.1234</t:ContentId>
              <t:Size>4096</t:Size>
              <t:IsInline>false</t:IsInline>
            </t:FileAttachment>
            <t:FileAttachment>
              <t:AttachmentId Id="AAMk/loc+id==" />
              <t:Name>loc-logo.bmp</t:Name>
              <t:ContentType>image/bmp</t:ContentType>
              <t:ContentLocation>loc-logo.bmp</t:ContentLocation>
              <t:Size>2048</t:Size>
              <t:IsInline>false</t:IsInline>
            </t:FileAttachment>
            <t:FileAttachment>
              <t:AttachmentId Id="AAMk/doc==" />
              <t:Name>contract.pdf</t:Name>
              <t:ContentType>application/pdf</t:ContentType>
              <t:Size>10240</t:Size>
              <t:IsInline>false</t:IsInline>
            </t:FileAttachment>
          </t:Attachments>
          <t:DateTimeSent>2026-12-17T12:00:00Z</t:DateTimeSent>
        </t:Message>
      </t:Items>
    </m:GetItemResponseMessage></m:ResponseMessages></m:GetItemResponse>`;

  const [msg] = parseMailMessageBlocks(xml, "inbox");
  assert.ok(msg);
  assert.equal(msg.attachments.length, 3);
  assert.equal(msg.attachments[0]?.isInline, true);
  assert.equal(msg.attachments[0]?.contentId, "image001.png@01DB9999.1234");
  assert.equal(msg.attachments[1]?.isInline, true);
  assert.equal(msg.attachments[1]?.contentId, "loc-logo.bmp");
  assert.equal(msg.attachments[2]?.isInline, false);
});

test("detectSafeInlineMime sniffs real image magic bytes even when Exchange declares application/octet-stream or wrong MIME", () => {
  const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const gifBuf = Buffer.from("GIF89a\x01\x00");
  const webpBuf = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ");
  const bmpBuf = Buffer.from([0x42, 0x4d, 0x36, 0x00]);
  const pdfBuf = Buffer.from("%PDF-1.7\n");
  const svgBuf = Buffer.from(
    "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
  );

  assert.equal(detectSafeInlineMime(pngBuf, "application/octet-stream"), "image/png");
  assert.equal(detectSafeInlineMime(jpgBuf, "image/png"), "image/jpeg");
  assert.equal(detectSafeInlineMime(gifBuf, "application/octet-stream"), "image/gif");
  assert.equal(detectSafeInlineMime(webpBuf, "application/octet-stream"), "image/webp");
  assert.equal(detectSafeInlineMime(bmpBuf, "image/bmp"), "image/bmp");
  assert.equal(detectSafeInlineMime(pdfBuf, "application/pdf", "doc.pdf"), "application/pdf");
  assert.equal(detectSafeInlineMime(pdfBuf, "application/octet-stream", "notes.txt"), null);
  assert.equal(detectSafeInlineMime(svgBuf, "image/svg+xml"), null);
});
