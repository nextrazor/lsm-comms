import assert from "node:assert/strict";
import test from "node:test";
import {
  applySignatureToHtmlBody,
  applySignatureToPlainBody,
  buildCorporateSignatureHtml,
  buildQuickReplySendPayload,
  computeComposeInitialBodies,
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  detectSignatureIdInHtml,
  type ExchangeMailAttachmentDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  extractCidReferencesFromHtml,
  extractClientInlineImages,
  getAttachmentCidLookupKeys,
  getExchangeMailAttachmentUrl,
  getNormalizedMailSignatures,
  type MailSignatureDTO,
  normalizeCidKey,
  resolveCidFromMap,
  resolveDefaultMailSignature,
  selectCidInlineAttachments,
  signatureToPlainText,
  syncLegacyMailSignatureFields,
  toSafeAttachmentCacheKey,
} from "../src/client.js";
import { exchangeMailSettingsSchema } from "../src/index.js";

const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";

test("mail signatures migrate legacy fields, resolve per-mode defaults, and sync back", () => {
  const legacy: ExchangeMailSettingsDTO = {
    ...DEFAULT_EXCHANGE_MAIL_SETTINGS,
    signatureEnabled: true,
    signatureText: "<b>Роман</b><br/>ЛАНИТ",
    signatureIsHtml: true,
  };
  const migrated = getNormalizedMailSignatures(legacy);
  assert.equal(migrated.length, 1);
  assert.equal(migrated[0]?.isHtml, true);
  assert.equal(migrated[0]?.html, "<b>Роман</b><br/>ЛАНИТ");
  assert.equal(resolveDefaultMailSignature(legacy, "new")?.id, migrated[0]?.id);
  assert.equal(resolveDefaultMailSignature(legacy, "reply")?.id, migrated[0]?.id);

  const fullSig: MailSignatureDTO = {
    id: "sig-full",
    name: "Полная",
    html: "<b>Новиков Роман</b>",
    isHtml: true,
  };
  const shortSig: MailSignatureDTO = {
    id: "sig-short",
    name: "Краткая",
    html: "С уважением, Роман",
    isHtml: false,
  };
  const multi: ExchangeMailSettingsDTO = {
    ...DEFAULT_EXCHANGE_MAIL_SETTINGS,
    signatureEnabled: true,
    signatures: [fullSig, shortSig],
    defaultNewSignatureId: "sig-full",
    defaultReplySignatureId: "sig-short",
  };
  assert.equal(resolveDefaultMailSignature(multi, "new")?.id, "sig-full");
  assert.equal(resolveDefaultMailSignature(multi, "reply")?.id, "sig-short");
  assert.equal(resolveDefaultMailSignature(multi, "forward")?.id, "sig-short");
  assert.equal(
    resolveDefaultMailSignature({ ...multi, defaultReplySignatureId: null }, "reply"),
    null,
  );
  assert.equal(resolveDefaultMailSignature({ ...multi, signatureEnabled: false }, "new"), null);

  const synced = syncLegacyMailSignatureFields(multi);
  assert.equal(synced.signatureText, "<b>Новиков Роман</b>");
  assert.equal(synced.signatureIsHtml, true);
});

test("buildCorporateSignatureHtml renders logo table, divider, mailto/tel links, and escapes XSS", () => {
  const html = buildCorporateSignatureHtml({
    logoDataUrl: TINY_PNG_DATA_URL,
    logoWidth: 84,
    showTopDivider: true,
    greeting: "С уважением,",
    fullName: "Новиков Роман",
    jobTitle: "Руководитель направления MES/APS",
    department: "Департамент ЦТМ, АО «ЛАНИТ»",
    email: "rnovikov@lanit.ru",
    phoneLabel: "моб.",
    phone: "+7(906) 341-54-17",
  });
  assert.ok(html.includes("<table"));
  assert.ok(html.includes("border-top:2px solid"));
  assert.ok(html.includes(`src="${TINY_PNG_DATA_URL}"`));
  assert.ok(html.includes('width="84"'));
  assert.ok(html.includes("<b>Новиков Роман</b>"));
  assert.ok(html.includes('href="mailto:rnovikov@lanit.ru"'));
  assert.ok(html.includes('href="tel:+79063415417"'));

  const plain = signatureToPlainText({ html, isHtml: true });
  assert.ok(plain.includes("С уважением,"));
  assert.ok(plain.includes("Новиков Роман"));
  assert.ok(plain.includes("+7(906) 341-54-17"));

  const xssHtml = buildCorporateSignatureHtml({
    logoDataUrl: "javascript:alert(1)",
    fullName: "<script>alert(1)</script>",
  });
  assert.ok(!xssHtml.includes("javascript:"));
  assert.ok(!xssHtml.includes("<script>"));
  assert.ok(xssHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("applySignatureToHtmlBody and applySignatureToPlainBody insert, swap, and remove cleanly", () => {
  const sigA: MailSignatureDTO = {
    id: "sig-a",
    name: "A",
    html: `<img src="${TINY_PNG_DATA_URL}" alt="Лого"/><b>Роман</b>`,
    isHtml: true,
  };
  const sigB: MailSignatureDTO = {
    id: "sig-b",
    name: "B",
    html: "С уважением,\nРоман",
    isHtml: false,
  };
  const passThrough = (raw: string) => raw;

  const withA = applySignatureToHtmlBody("<div>Добрый день!</div>", sigA, passThrough);
  assert.equal(detectSignatureIdInHtml(withA), "sig-a");
  assert.ok(withA.includes("Добрый день!"));
  assert.ok(withA.includes("<b>Роман</b>"));

  const swappedToB = applySignatureToHtmlBody(withA, sigB, passThrough);
  assert.equal(detectSignatureIdInHtml(swappedToB), "sig-b");
  assert.ok(swappedToB.includes("Добрый день!"));
  assert.ok(!swappedToB.includes("<b>Роман</b>"));
  assert.ok(swappedToB.includes("С уважением,"));

  const removed = applySignatureToHtmlBody(swappedToB, null, passThrough);
  assert.equal(detectSignatureIdInHtml(removed), null);
  assert.equal(removed, "<div>Добрый день!</div>");

  const plainA = applySignatureToPlainBody("Привет!", sigA);
  assert.ok(plainA.startsWith("Привет!\n\n--\n"));
  const plainB = applySignatureToPlainBody(plainA, sigB);
  assert.ok(plainB.includes("С уважением,\nРоман"));
  assert.equal(applySignatureToPlainBody(plainB, null), "Привет!");
});

test("extractClientInlineImages deduplicates logos and quick reply/compose include CID inline attachments", () => {
  const html = `<img src="${TINY_PNG_DATA_URL}"/><img src="${TINY_PNG_DATA_URL}"/>`;
  const extracted = extractClientInlineImages(html);
  assert.equal(extracted.inlineAttachments.length, 1);
  assert.equal(extracted.inlineAttachments[0]?.isInline, true);
  assert.equal(extracted.inlineAttachments[0]?.contentType, "image/png");
  const cid = extracted.inlineAttachments[0]!.contentId!;
  assert.equal(extracted.html.split(`cid:${cid}`).length - 1, 2);

  const settings: ExchangeMailSettingsDTO = {
    ...DEFAULT_EXCHANGE_MAIL_SETTINGS,
    signatureEnabled: true,
    defaultComposeFormat: "html",
    signatures: [
      {
        id: "corp",
        name: "Корп",
        html: buildCorporateSignatureHtml({
          logoDataUrl: TINY_PNG_DATA_URL,
          fullName: "Новиков Роман",
        }),
        isHtml: true,
      },
    ],
    defaultNewSignatureId: "corp",
    defaultReplySignatureId: "corp",
  };
  const initial = computeComposeInitialBodies({ mode: "new", body: "" }, settings);
  assert.equal(detectSignatureIdInHtml(initial.fullHtml), "corp");
  assert.ok(initial.fullHtml.includes(TINY_PNG_DATA_URL));

  const targetMsg: ExchangeMailMessageDTO = {
    id: "00000000-0000-4000-8000-000000000001",
    folder: "inbox",
    ewsItemId: "ews-1",
    conversationId: "conv-1",
    threadKey: "t-1",
    internetMessageId: "<m1@corp.ru>",
    inReplyTo: null,
    subject: "Проект",
    fromName: "Коллега",
    fromEmail: "colleague@corp.ru",
    toRecipients: [{ name: "Роман", email: "rnovikov@lanit.ru" }],
    ccRecipients: [],
    bccRecipients: [],
    bodyPreview: "Привет",
    bodyText: "Привет",
    bodyHtml: "<p>Привет</p>",
    importance: "normal",
    isRead: true,
    isFlagged: false,
    hasAttachments: false,
    attachments: [],
    receivedAt: "2026-12-17T10:00:00.000Z",
  };
  const quickPayload = buildQuickReplySendPayload({
    targetMessage: targetMsg,
    mode: "reply",
    bodyText: "Принято!",
    attachments: [],
    myEmail: "rnovikov@lanit.ru",
    mailSettings: settings,
  });
  assert.equal(quickPayload.isHtml, true);
  assert.equal(quickPayload.attachments?.length, 1);
  assert.equal(quickPayload.attachments?.[0]?.isInline, true);
  assert.ok(quickPayload.body.includes(`cid:${quickPayload.attachments?.[0]?.contentId}`));
});

test("CID normalization, URL-encoded matching, filename fallback, and safe cache keys handle Exchange edge cases", () => {
  assert.equal(normalizeCidKey("cid:<image001.png%4001DB1234.5678>"), "image001.png@01db1234.5678");
  assert.equal(normalizeCidKey("  CID:Logo%20Lanit.PNG  "), "logo lanit.png");

  const refs = extractCidReferencesFromHtml(
    `<img src=cid:image001.png%4001DB1234.5678><div style="background:url('cid:bg-logo.png')"></div>`,
  );
  assert.deepEqual(refs.sort(), ["bg-logo.png", "image001.png@01db1234.5678"]);

  const atts: ExchangeMailAttachmentDTO[] = [
    {
      attachmentId: "AAMkAGI2/abc+def/123==",
      name: "image001.png",
      contentType: "application/octet-stream",
      size: 4200,
      isInline: false, // Exchange often sets IsInline=false for CID signature logos!
      contentId: "<image001.png@01DB1234.5678>",
    },
    {
      attachmentId: "AAMkAGI2/xyz/456==",
      name: "bg-logo.png",
      contentType: "image/png",
      size: 1800,
      isInline: false,
      contentId: null, // Missing ContentId — matched by filename!
    },
    {
      attachmentId: "AAMkAGI2/doc/789==",
      name: "report.pdf",
      contentType: "application/pdf",
      size: 9000,
      isInline: false,
      contentId: null,
    },
  ];

  const selected = selectCidInlineAttachments(
    atts,
    `<img src="cid:image001.png%4001DB1234.5678"><img src="cid:bg-logo.png">`,
  );
  assert.equal(selected.length, 2);
  assert.ok(selected.some((a) => a.name === "image001.png"));
  assert.ok(selected.some((a) => a.name === "bg-logo.png"));

  const cidMap: Record<string, string> = {};
  for (const a of selected) {
    for (const k of getAttachmentCidLookupKeys(a)) cidMap[k] = `data:image/png;base64,${a.name}`;
  }
  assert.equal(
    resolveCidFromMap("cid:image001.png%4001DB1234.5678", cidMap),
    "data:image/png;base64,image001.png",
  );
  assert.equal(resolveCidFromMap("cid:image001.png", cidMap), "data:image/png;base64,image001.png");
  assert.equal(resolveCidFromMap("cid:bg-logo.png", cidMap), "data:image/png;base64,bg-logo.png");

  const cacheKey = toSafeAttachmentCacheKey("AAMkAGI2/abc+def//123==");
  assert.ok(!cacheKey.includes("/"));
  assert.ok(!cacheKey.includes("+"));
  assert.ok(cacheKey.length > 8);

  const safeUrl = getExchangeMailAttachmentUrl(
    "m1",
    "AAMk/with/slashes==",
    "tok",
    false,
    "https://host",
  );
  assert.ok(safeUrl.startsWith("https://host/api/v1/exchange/mail/m1/attachment?"));
  assert.ok(safeUrl.includes("attachmentId=AAMk%2Fwith%2Fslashes%3D%3D"));
});

test("exchangeMailSettingsSchema accepts large base64 logo signatures up to 250k chars", () => {
  const bigHtml = `<img src="data:image/png;base64,${"A".repeat(40_000)}" />`;
  const parsed = exchangeMailSettingsSchema.parse({
    ...DEFAULT_EXCHANGE_MAIL_SETTINGS,
    signatureEnabled: true,
    signatureText: bigHtml,
    signatureIsHtml: true,
    signatures: [{ id: "s1", name: "С логотипом", html: bigHtml, isHtml: true }],
    defaultNewSignatureId: "s1",
    defaultReplySignatureId: null,
  });
  assert.equal(parsed.signatures?.length, 1);
  assert.equal(parsed.defaultReplySignatureId, null);
});
