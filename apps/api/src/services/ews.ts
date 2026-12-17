import { createHash } from "node:crypto";
import http from "node:http";
import https from "node:https";
import type net from "node:net";
import type {
  AvailabilityBusyType,
  ExchangeAuthType,
  ExchangeCalendarAttendeeDTO,
  ExchangeCalendarAttendeeType,
  ExchangeContactDTO,
  ExchangeEmailAddressDTO,
  MeetingRecurrenceRule,
  WorkingHoursDTO,
} from "@lsm/shared";
import {
  assertEwsSoapResponseBody,
  formatEwsHttpFault,
  formatEwsTransportError,
} from "./ews-errors.js";
import { createNtlmType1Message, createNtlmType3Message, splitDomainUser } from "./ews-ntlm.js";
import { createPinnedDnsLookup, validateOutboundUrl } from "./url-guard.js";

export { formatEwsTransportError };

export interface EwsConnectionConfig {
  ewsUrl: string;
  username: string;
  password: string;
  authType: ExchangeAuthType;
  allowSelfSignedTls: boolean;
}
export interface EwsCalendarItemInput {
  subject: string;
  bodyHtml: string;
  startIso: string;
  endIso: string;
  location: string;
  attendeeEmails: string[];
  optionalAttendeeEmails?: string[];
  recurrence: MeetingRecurrenceRule | null;
}
export interface EwsCalendarEventItem {
  ewsItemId: string;
  ewsChangeKey: string | null;
  subject: string;
  bodyPreview: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  location: string | null;
  organizerName: string | null;
  organizerEmail: string | null;
  startAt: string;
  endAt: string;
  isAllDay: boolean;
  isRecurring: boolean;
  isCancelled: boolean;
  myResponseType: string | null;
  attendees: ExchangeCalendarAttendeeDTO[];
  detailsHydrated?: boolean;
}
export type EwsUpdateSendMode = "SendToNone" | "SendToChangedAndSaveCopy" | "SendToAllAndSaveCopy";
export type EwsDeleteSendMode = "SendToNone" | "SendToAllAndSaveCopy";
interface EwsAvailabilityEvent {
  startAt: string;
  endAt: string;
  busyType: AvailabilityBusyType;
  subject: string | null;
  location: string | null;
  isPrivate: boolean;
}
export interface EwsMailboxAvailability {
  email: string;
  ok: boolean;
  error: string | null;
  viewType: string | null;
  events: EwsAvailabilityEvent[];
  workingHours: WorkingHoursDTO | null;
}

const EWS_NS = "http://schemas.microsoft.com/exchange/services/2006/messages";
const DISTINGUISHED_MAIL_FOLDERS = new Set([
  "inbox",
  "sentitems",
  "drafts",
  "deleteditems",
  "junkemail",
  "archive",
]);
const EWS_WEEKDAYS: Record<number, string> = {
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
  7: "Sunday",
};
const EWS_DAY_NAME_TO_ISO: Record<string, number> = {
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  sunday: 7,
};

// Low-level SOAP Transport (Basic + NTLMv2)
interface RawHttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}
function sendHttpRequest(
  urlObj: URL,
  agent: http.Agent | https.Agent,
  headers: Record<string, string>,
  body: string,
  lookup?: net.LookupFunction,
  timeoutMs = 15_000,
): Promise<RawHttpResponse> {
  return new Promise((resolve, reject) => {
    const isHttps = urlObj.protocol === "https:";
    const bodyBuf = Buffer.from(body, "utf8");
    const req = (isHttps ? https : http).request(
      {
        protocol: urlObj.protocol,
        hostname: urlObj.hostname,
        port: urlObj.port || (isHttps ? 443 : 80),
        path: `${urlObj.pathname}${urlObj.search}`,
        method: "POST",
        agent,
        lookup,
        timeout: timeoutMs,
        headers: {
          "Content-Type": "text/xml; charset=utf-8",
          "Content-Length": String(bodyBuf.length),
          Connection: "keep-alive",
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        let over = false;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > 20 * 1024 * 1024) {
            over = true;
            req.destroy(new Error("Ответ Exchange EWS превысил допустимый размер (20 МБ)"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if (!over) {
            resolve({
              statusCode: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks).toString("utf8"),
            });
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("Таймаут подключения к Exchange EWS (15 сек)")));
    req.on("error", reject);
    req.write(bodyBuf);
    req.end();
  });
}

const getWwwAuthHeader = (headers: http.IncomingHttpHeaders) => {
  const raw = headers["www-authenticate"];
  return !raw ? "" : Array.isArray(raw) ? raw.join(", ") : raw;
};

async function performNtlmSoap(
  urlObj: URL,
  agent: http.Agent | https.Agent,
  config: EwsConnectionConfig,
  soapAction: string,
  envelope: string,
  lookup?: net.LookupFunction,
) {
  const { domain } = splitDomainUser(config.username);
  const cRes = await sendHttpRequest(
    urlObj,
    agent,
    { Authorization: createNtlmType1Message(domain), SOAPAction: `"${soapAction}"` },
    "",
    lookup,
  );
  if (cRes.statusCode === 200 && cRes.body.includes("Envelope"))
    return { res: cRes, advertisedAuth: "" };
  const adv = getWwwAuthHeader(cRes.headers);
  const ntlmChall = adv.match(/NTLM\s+([A-Za-z0-9+/=]+)/i)?.[1];
  if (!ntlmChall) return { res: cRes, noNtlmChallenge: true, advertisedAuth: adv };
  const res = await sendHttpRequest(
    urlObj,
    agent,
    {
      Authorization: createNtlmType3Message(ntlmChall, config.username, config.password),
      SOAPAction: `"${soapAction}"`,
    },
    envelope,
    lookup,
  );
  return { res, advertisedAuth: adv };
}

const EWS_AGENT_POOL_MAX = 50;
const ewsAgentPool = new Map<string, Array<http.Agent | https.Agent>>();
let ewsIdleAgentCount = 0;

function makeEwsAgent(urlObj: URL, allowSelfSignedTls?: boolean): http.Agent | https.Agent {
  return urlObj.protocol === "https:"
    ? new https.Agent({
        keepAlive: true,
        keepAliveMsecs: 30_000,
        maxSockets: 1,
        rejectUnauthorized: !allowSelfSignedTls,
      })
    : new http.Agent({ keepAlive: true, keepAliveMsecs: 30_000, maxSockets: 1 });
}

function checkoutEwsAgent(
  key: string,
  urlObj: URL,
  allowSelfSignedTls?: boolean,
): http.Agent | https.Agent {
  const bucket = ewsAgentPool.get(key);
  if (bucket && bucket.length > 0) {
    const agent = bucket.pop()!;
    ewsIdleAgentCount--;
    if (bucket.length === 0) ewsAgentPool.delete(key);
    else {
      ewsAgentPool.delete(key);
      ewsAgentPool.set(key, bucket);
    }
    return agent;
  }
  return makeEwsAgent(urlObj, allowSelfSignedTls);
}

function releaseEwsAgent(key: string, agent: http.Agent | https.Agent): void {
  if (ewsIdleAgentCount >= EWS_AGENT_POOL_MAX) {
    const oldestKey = ewsAgentPool.keys().next().value;
    const oldestBucket = oldestKey !== undefined ? ewsAgentPool.get(oldestKey) : undefined;
    if (oldestBucket && oldestBucket.length > 0) {
      oldestBucket.shift()?.destroy();
      ewsIdleAgentCount--;
      if (oldestBucket.length === 0) ewsAgentPool.delete(oldestKey!);
    }
  }
  const bucket = ewsAgentPool.get(key) ?? [];
  ewsAgentPool.delete(key);
  bucket.push(agent);
  ewsAgentPool.set(key, bucket);
  ewsIdleAgentCount++;
}

export function stopEwsAgents(): void {
  for (const bucket of ewsAgentPool.values()) {
    for (const agent of bucket) agent.destroy();
  }
  ewsAgentPool.clear();
  ewsIdleAgentCount = 0;
}

export async function callEwsSoap(
  config: EwsConnectionConfig,
  actionName: string,
  bodyXml: string,
  options?: { allowPartialErrors?: boolean; allowAllErrors?: boolean; extraHeaderXml?: string },
): Promise<string> {
  const urlCheck = await validateOutboundUrl(config.ewsUrl, {
    requireHttps: false,
    allowPrivateNetwork: true,
  });
  if (!urlCheck.ok) throw new Error(`Недопустимый EWS URL: ${urlCheck.error}`);
  const urlObj = urlCheck.url;
  const pinnedLookup = urlCheck.resolvedIp
    ? createPinnedDnsLookup(urlObj.hostname, urlCheck.resolvedIp, urlCheck.resolvedFamily)
    : undefined;
  const soapAction = `${EWS_NS}/${actionName}`;
  const isBasicAuth = config.authType === "basic";
  const passwordHash = isBasicAuth
    ? createHash("sha256").update(config.password, "utf8").digest("hex").slice(0, 16)
    : "";
  const agentKey = `${urlObj.origin}|${urlObj.protocol === "https:" ? Number(!config.allowSelfSignedTls) : "http"}|basic|${config.username}|${passwordHash}`;
  const envelope = `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:m="${EWS_NS}" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Header><t:RequestServerVersion Version="Exchange2013_SP1" />${options?.extraHeaderXml ?? ""}</soap:Header><soap:Body>${bodyXml}</soap:Body></soap:Envelope>`;
  const basicAuth = () =>
    `Basic ${Buffer.from(`${config.username}:${config.password}`, "utf8").toString("base64")}`;
  // NTLM binds auth state to the TCP socket, so only stateless Basic agents may be pooled.
  let agent = isBasicAuth
    ? checkoutEwsAgent(agentKey, urlObj, config.allowSelfSignedTls)
    : makeEwsAgent(urlObj, config.allowSelfSignedTls);
  let canReuseAgent = false;
  try {
    let res: RawHttpResponse;
    let adv = "";
    if (isBasicAuth) {
      res = await sendHttpRequest(
        urlObj,
        agent,
        { Authorization: basicAuth(), SOAPAction: `"${soapAction}"` },
        envelope,
        pinnedLookup,
      );
      adv = getWwwAuthHeader(res.headers);
      canReuseAgent = res.statusCode >= 200 && res.statusCode < 300;
    } else {
      const ntlm = await performNtlmSoap(urlObj, agent, config, soapAction, envelope, pinnedLookup);
      res = ntlm.res;
      adv = ntlm.advertisedAuth || getWwwAuthHeader(res.headers);
      if (config.authType === "ntlm" && ntlm.noNtlmChallenge && res.statusCode === 401) {
        throw new Error(
          `Exchange сервер не вернул NTLM challenge${adv ? ` (сервер предлагает: ${adv})` : ""}. Попробуйте режим «Авто» или «Basic Auth».`,
        );
      }
      if (
        config.authType === "auto" &&
        res.statusCode === 401 &&
        (ntlm.noNtlmChallenge || /\bbasic\b/i.test(adv))
      ) {
        agent.destroy();
        agent = makeEwsAgent(urlObj, config.allowSelfSignedTls);
        res = await sendHttpRequest(
          urlObj,
          agent,
          { Authorization: basicAuth(), SOAPAction: `"${soapAction}"` },
          envelope,
          pinnedLookup,
        );
        adv = getWwwAuthHeader(res.headers) || adv;
      }
    }
    if (res.statusCode >= 300 && res.statusCode < 400) {
      const loc = res.headers.location || "";
      throw new Error(
        `Exchange вернул редирект (HTTP ${res.statusCode}${loc ? ` → ${loc}` : ""}). Возможно, внешний доступ к EWS закрыт веб-формой входа или SSO.`,
      );
    }
    if (res.statusCode === 401)
      throw new Error(
        `Ошибка авторизации Exchange (401): неверный логин, пароль или формат учётной записи (попробуйте user@domain.ru или DOMAIN\\user)${adv ? ` [методы сервера: ${adv}]` : ""}`,
      );
    if (res.statusCode === 403)
      throw new Error("Доступ к EWS запрещён политикой сервера Exchange (403)");
    if (res.statusCode === 404)
      throw new Error(
        `Точка входа EWS не найдена по адресу ${config.ewsUrl} (HTTP 404). Проверьте имя сервера.`,
      );
    if (res.statusCode < 200 || res.statusCode >= 300) {
      const faultCode =
        extractTagText(res.body, "ResponseCode") || extractTagText(res.body, "faultcode");
      const faultText =
        extractTagText(res.body, "MessageText") || extractTagText(res.body, "faultstring");
      throw formatEwsHttpFault(res.statusCode, faultCode, faultText);
    }
    assertEwsSoapResponseBody(res.body, urlObj.hostname);
    const hasErr = /<(?:[a-zA-Z0-9_-]+:)?\w*ResponseMessage\b[^>]*\bResponseClass="Error"/i.test(
      res.body,
    );
    const hasOk = /<(?:[a-zA-Z0-9_-]+:)?\w*ResponseMessage\b[^>]*\bResponseClass="Success"/i.test(
      res.body,
    );
    if (hasErr && !options?.allowAllErrors && !(options?.allowPartialErrors && hasOk)) {
      const msg = extractTagText(res.body, "MessageText");
      const code = extractTagText(res.body, "ResponseCode");
      throw new Error(msg ? `Exchange EWS (${code || "Error"}): ${msg}` : "Ошибка Exchange EWS");
    }
    return res.body;
  } catch (err) {
    throw formatEwsTransportError(err, urlObj.hostname);
  } finally {
    if (canReuseAgent) releaseEwsAgent(agentKey, agent);
    else agent.destroy();
  }
}

// Minimal XML Helpers
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
function safeFromCodePoint(code: number, fallback: string): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return fallback;
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}
export function safeIsoDate(raw: string | null | undefined, fallback?: Date): string {
  const d = raw ? new Date(raw) : null;
  return (d && Number.isFinite(d.getTime()) ? d : (fallback ?? new Date())).toISOString();
}
function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (m, hex: string) => safeFromCodePoint(parseInt(hex, 16), m))
    .replace(/&#([0-9]+);/g, (m, dec: string) => safeFromCodePoint(parseInt(dec, 10), m))
    .replace(/&amp;/g, "&");
}
export const stripHtmlToText = (html: string) =>
  unescapeXml(
    html
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/ ([.,;:!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export function extractBlocks(xml: string, localName: string): string[] {
  const re = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`,
    "g",
  );
  const out: string[] = [];
  for (const m of xml.matchAll(re)) out.push(m[0]);
  return out;
}
export function extractTagText(xml: string, localName: string): string | null {
  const m = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`,
  ).exec(xml);
  return m?.[1] !== undefined ? unescapeXml(m[1].trim()) : null;
}
export function extractTagAttr(xml: string, localName: string, attrName: string): string | null {
  const tm = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}\\s+([^>]+?)\\/?>`).exec(xml);
  const am = tm?.[1] ? new RegExp(`${attrName}="([^"]*)"`).exec(tm[1]) : null;
  return am?.[1] !== undefined ? unescapeXml(am[1]) : null;
}
export function parseMailboxBlock(xml: string): ExchangeEmailAddressDTO | null {
  const email = extractTagText(xml, "EmailAddress");
  const name = extractTagText(xml, "Name");
  return !email && !name ? null : { name: name || email || "", email: email || "" };
}
export const itemIdTag = (id: string, ck: string | null) =>
  `<t:ItemId Id="${escapeXml(id)}"${ck ? ` ChangeKey="${escapeXml(ck)}"` : ""} />`;
const setCalField = (uri: string, innerXml: string) =>
  `<t:SetItemField><t:FieldURI FieldURI="${uri}" /><t:CalendarItem>${innerXml}</t:CalendarItem></t:SetItemField>`;
export const buildFolderIdXml = (folderKey: string, ewsFolderId?: string | null) =>
  DISTINGUISHED_MAIL_FOLDERS.has(folderKey)
    ? `<t:DistinguishedFolderId Id="${escapeXml(folderKey)}" />`
    : `<t:FolderId Id="${escapeXml(ewsFolderId || folderKey)}" />`;
export const mailboxListXml = (emails: string[]) =>
  emails
    .map((e) => `<t:Mailbox><t:EmailAddress>${escapeXml(e)}</t:EmailAddress></t:Mailbox>`)
    .join("");

function buildEwsRecurrenceXml(
  rule: MeetingRecurrenceRule | null | undefined,
  startIso: string,
): string {
  if (!rule || rule.frequency === "none") return "";
  const start = new Date(startIso);
  if (!Number.isFinite(start.getTime())) return "";
  const sDate = start.toISOString().slice(0, 10);
  const interval = Math.max(1, Math.min(52, rule.interval || 1));
  let pattern = "";
  if (rule.frequency === "daily")
    pattern = `<t:DailyRecurrence><t:Interval>${interval}</t:Interval></t:DailyRecurrence>`;
  else if (rule.frequency === "weekdays")
    pattern = `<t:WeeklyRecurrence><t:Interval>1</t:Interval><t:DaysOfWeek>Monday Tuesday Wednesday Thursday Friday</t:DaysOfWeek></t:WeeklyRecurrence>`;
  else if (rule.frequency === "weekly") {
    const dows = rule.byWeekday?.length
      ? Array.from(new Set(rule.byWeekday))
          .sort((a, b) => a - b)
          .map((d) => EWS_WEEKDAYS[d])
          .filter(Boolean)
      : [EWS_WEEKDAYS[start.getUTCDay() === 0 ? 7 : start.getUTCDay()] ?? "Monday"];
    pattern = `<t:WeeklyRecurrence><t:Interval>${interval}</t:Interval><t:DaysOfWeek>${dows.join(" ")}</t:DaysOfWeek></t:WeeklyRecurrence>`;
  } else if (rule.frequency === "monthly")
    pattern = `<t:AbsoluteMonthlyRecurrence><t:Interval>${interval}</t:Interval><t:DayOfMonth>${start.getUTCDate()}</t:DayOfMonth></t:AbsoluteMonthlyRecurrence>`;
  else return "";
  let range = `<t:NoEndRecurrence><t:StartDate>${sDate}</t:StartDate></t:NoEndRecurrence>`;
  if (rule.endType === "count" && rule.count)
    range = `<t:NumberedRecurrence><t:StartDate>${sDate}</t:StartDate><t:NumberOfOccurrences>${Math.max(1, Math.min(365, rule.count))}</t:NumberOfOccurrences></t:NumberedRecurrence>`;
  else if (
    rule.endType === "until" &&
    rule.until &&
    Number.isFinite(new Date(rule.until).getTime())
  ) {
    range = `<t:EndDateRecurrence><t:StartDate>${sDate}</t:StartDate><t:EndDate>${new Date(rule.until).toISOString().slice(0, 10)}</t:EndDate></t:EndDateRecurrence>`;
  }
  return `<t:Recurrence>${pattern}${range}</t:Recurrence>`;
}

function buildAttendeesXml(
  emails: string[],
  tag: "RequiredAttendees" | "OptionalAttendees" = "RequiredAttendees",
): string {
  const uniq = Array.from(new Set(emails.map((e) => e.trim()).filter(Boolean)));
  return uniq.length === 0
    ? ""
    : `<t:${tag}>${uniq.map((e) => `<t:Attendee><t:Mailbox><t:EmailAddress>${escapeXml(e)}</t:EmailAddress></t:Mailbox></t:Attendee>`).join("")}</t:${tag}>`;
}

// Public EWS Operations
export async function testEwsConnection(
  config: EwsConnectionConfig,
): Promise<{ ok: true; calendarDisplayName: string; inboxUnreadCount: number }> {
  const xml = await callEwsSoap(
    config,
    "GetFolder",
    `<m:GetFolder><m:FolderShape><t:BaseShape>Default</t:BaseShape></m:FolderShape><m:FolderIds><t:DistinguishedFolderId Id="calendar" /><t:DistinguishedFolderId Id="inbox" /></m:FolderIds></m:GetFolder>`,
  );
  const cal = extractBlocks(xml, "CalendarFolder")[0];
  const fld = extractBlocks(xml, "Folder")[0];
  return {
    ok: true,
    calendarDisplayName: (cal ? extractTagText(cal, "DisplayName") : null) ?? "Календарь",
    inboxUnreadCount: Number((fld ? extractTagText(fld, "UnreadCount") : null) ?? 0) || 0,
  };
}

export async function ewsCreateCalendarItem(
  config: EwsConnectionConfig,
  input: EwsCalendarItemInput,
): Promise<{ itemId: string; changeKey: string | null }> {
  const optEmails = input.optionalAttendeeEmails ?? [];
  const sendMode =
    input.attendeeEmails.length > 0 || optEmails.length > 0 ? "SendToAllAndSaveCopy" : "SendToNone";
  const xml = await callEwsSoap(
    config,
    "CreateItem",
    `<m:CreateItem SendMeetingInvitations="${sendMode}"><m:SavedItemFolderId><t:DistinguishedFolderId Id="calendar" /></m:SavedItemFolderId><m:Items><t:CalendarItem><t:Subject>${escapeXml(input.subject)}</t:Subject><t:Body BodyType="HTML">${escapeXml(input.bodyHtml)}</t:Body><t:Start>${escapeXml(input.startIso)}</t:Start><t:End>${escapeXml(input.endIso)}</t:End><t:Location>${escapeXml(input.location)}</t:Location>${buildAttendeesXml(input.attendeeEmails, "RequiredAttendees")}${buildAttendeesXml(optEmails, "OptionalAttendees")}${buildEwsRecurrenceXml(input.recurrence, input.startIso)}</t:CalendarItem></m:Items></m:CreateItem>`,
  );
  const itemId = extractTagAttr(xml, "ItemId", "Id");
  if (!itemId) throw new Error("Exchange EWS не вернул ItemId созданной встречи");
  return { itemId, changeKey: extractTagAttr(xml, "ItemId", "ChangeKey") };
}

export async function ewsUpdateCalendarItem(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  input: EwsCalendarItemInput,
  sendModeOverride?: EwsUpdateSendMode,
): Promise<{ itemId: string; changeKey: string | null }> {
  const optEmails = input.optionalAttendeeEmails ?? [];
  const sendMode: EwsUpdateSendMode =
    sendModeOverride ??
    (input.attendeeEmails.length > 0 || optEmails.length > 0
      ? "SendToAllAndSaveCopy"
      : "SendToNone");
  const attXml = buildAttendeesXml(input.attendeeEmails, "RequiredAttendees");
  const optAttXml = buildAttendeesXml(optEmails, "OptionalAttendees");
  const recXml = buildEwsRecurrenceXml(input.recurrence, input.startIso);
  const updates = [
    setCalField("item:Subject", `<t:Subject>${escapeXml(input.subject)}</t:Subject>`),
    setCalField("item:Body", `<t:Body BodyType="HTML">${escapeXml(input.bodyHtml)}</t:Body>`),
    setCalField("calendar:Start", `<t:Start>${escapeXml(input.startIso)}</t:Start>`),
    setCalField("calendar:End", `<t:End>${escapeXml(input.endIso)}</t:End>`),
    setCalField("calendar:Location", `<t:Location>${escapeXml(input.location)}</t:Location>`),
    attXml
      ? setCalField("calendar:RequiredAttendees", attXml)
      : `<t:DeleteItemField><t:FieldURI FieldURI="calendar:RequiredAttendees" /></t:DeleteItemField>`,
    optAttXml
      ? setCalField("calendar:OptionalAttendees", optAttXml)
      : `<t:DeleteItemField><t:FieldURI FieldURI="calendar:OptionalAttendees" /></t:DeleteItemField>`,
    ...(recXml ? [setCalField("calendar:Recurrence", recXml)] : []),
  ];
  const xml = await callEwsSoap(
    config,
    "UpdateItem",
    `<m:UpdateItem ConflictResolution="AlwaysOverwrite" SendMeetingInvitationsOrCancellations="${sendMode}"><m:ItemChanges><t:ItemChange>${itemIdTag(itemId, changeKey)}<t:Updates>${updates.join("")}</t:Updates></t:ItemChange></m:ItemChanges></m:UpdateItem>`,
  );
  return {
    itemId: extractTagAttr(xml, "ItemId", "Id") ?? itemId,
    changeKey: extractTagAttr(xml, "ItemId", "ChangeKey") ?? changeKey,
  };
}

export async function ewsUpdateCalendarOccurrence(
  config: EwsConnectionConfig,
  recurringMasterId: string,
  instanceIndexOneBased: number,
  input: { subject?: string; bodyHtml?: string; startIso?: string; endIso?: string },
  sendMode: EwsUpdateSendMode = "SendToAllAndSaveCopy",
): Promise<void> {
  const updates: string[] = [];
  if (input.subject !== undefined)
    updates.push(setCalField("item:Subject", `<t:Subject>${escapeXml(input.subject)}</t:Subject>`));
  if (input.bodyHtml !== undefined)
    updates.push(
      setCalField("item:Body", `<t:Body BodyType="HTML">${escapeXml(input.bodyHtml)}</t:Body>`),
    );
  if (input.startIso !== undefined)
    updates.push(setCalField("calendar:Start", `<t:Start>${escapeXml(input.startIso)}</t:Start>`));
  if (input.endIso !== undefined)
    updates.push(setCalField("calendar:End", `<t:End>${escapeXml(input.endIso)}</t:End>`));
  if (updates.length === 0) return;
  await callEwsSoap(
    config,
    "UpdateItem",
    `<m:UpdateItem ConflictResolution="AlwaysOverwrite" SendMeetingInvitationsOrCancellations="${sendMode}"><m:ItemChanges><t:ItemChange><t:OccurrenceItemId RecurringMasterId="${escapeXml(recurringMasterId)}" InstanceIndex="${Math.max(1, instanceIndexOneBased)}" /><t:Updates>${updates.join("")}</t:Updates></t:ItemChange></m:ItemChanges></m:UpdateItem>`,
  );
}

export async function ewsDeleteCalendarItem(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  sendMode: EwsDeleteSendMode = "SendToAllAndSaveCopy",
): Promise<void> {
  await callEwsSoap(
    config,
    "DeleteItem",
    `<m:DeleteItem DeleteType="MoveToDeletedItems" SendMeetingCancellations="${sendMode}"><m:ItemIds>${itemIdTag(itemId, changeKey)}</m:ItemIds></m:DeleteItem>`,
  );
}

export async function ewsDeleteCalendarOccurrence(
  config: EwsConnectionConfig,
  recurringMasterId: string,
  instanceIndexOneBased: number,
  sendMode: EwsDeleteSendMode = "SendToAllAndSaveCopy",
): Promise<void> {
  await callEwsSoap(
    config,
    "DeleteItem",
    `<m:DeleteItem DeleteType="MoveToDeletedItems" SendMeetingCancellations="${sendMode}"><m:ItemIds><t:OccurrenceItemId RecurringMasterId="${escapeXml(recurringMasterId)}" InstanceIndex="${Math.max(1, instanceIndexOneBased)}" /></m:ItemIds></m:DeleteItem>`,
  );
}

const MAX_CALENDAR_BODY_TEXT_CHARS = 64_000;
const MAX_CALENDAR_BODY_HTML_CHARS = 262_144;

function parseCalendarBody(block: string): {
  bodyPreview: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
} {
  const rawBody = extractTagText(block, "Body");
  if (!rawBody) return { bodyPreview: null, bodyText: null, bodyHtml: null };
  const bodyType = extractTagAttr(block, "Body", "BodyType");
  const isHtml =
    bodyType?.toLowerCase() === "html" ||
    (!bodyType &&
      /<(?:html|body|div|p|table|br|span|a|img|h[1-6]|ul|ol|blockquote)\b/i.test(rawBody));
  const cleanedText = isHtml ? stripHtmlToText(rawBody) : rawBody.trim();
  const bodyText =
    cleanedText.length > 0 ? cleanedText.slice(0, MAX_CALENDAR_BODY_TEXT_CHARS) : null;
  const hasMeaningfulHtml = isHtml && (cleanedText.length > 0 || /<img\b/i.test(rawBody));
  const bodyHtml = hasMeaningfulHtml ? rawBody.slice(0, MAX_CALENDAR_BODY_HTML_CHARS) : null;
  return {
    bodyPreview: bodyText ? bodyText.slice(0, 1500) : null,
    bodyText,
    bodyHtml,
  };
}

function parseDisplayRecipientsFallback(
  raw: string | null,
  type: ExchangeCalendarAttendeeType,
): ExchangeCalendarAttendeeDTO[] {
  if (!raw?.trim()) return [];
  const out: ExchangeCalendarAttendeeDTO[] = [];
  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const angleMatch = /^(.+?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec(trimmed);
    if (angleMatch) {
      out.push({
        name: angleMatch[1]!.replace(/^["']|["']$/g, "").trim() || angleMatch[2]!,
        email: angleMatch[2]!.trim(),
        type,
      });
    } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      out.push({ name: trimmed, email: trimmed, type });
    } else {
      out.push({ name: trimmed, email: "", type });
    }
  }
  return out;
}

function parseCalendarAttendees(block: string): ExchangeCalendarAttendeeDTO[] {
  const collected: ExchangeCalendarAttendeeDTO[] = [];
  const collectFrom = (containerTag: string, type: ExchangeCalendarAttendeeType) => {
    for (const container of extractBlocks(block, containerTag)) {
      for (const ab of extractBlocks(container, "Attendee")) {
        const mb = parseMailboxBlock(ab);
        if (!mb) continue;
        const responseType = extractTagText(ab, "ResponseType") ?? undefined;
        collected.push({ name: mb.name, email: mb.email, responseType, type });
      }
    }
  };
  collectFrom("RequiredAttendees", "required");
  collectFrom("OptionalAttendees", "optional");
  collectFrom("Resources", "resource");

  if (collected.length === 0) {
    for (const ab of extractBlocks(block, "Attendee")) {
      const mb = parseMailboxBlock(ab);
      if (!mb) continue;
      const responseType = extractTagText(ab, "ResponseType") ?? undefined;
      collected.push({ name: mb.name, email: mb.email, responseType, type: "required" });
    }
  }
  if (collected.length === 0) {
    collected.push(
      ...parseDisplayRecipientsFallback(extractTagText(block, "DisplayTo"), "required"),
      ...parseDisplayRecipientsFallback(extractTagText(block, "DisplayCc"), "optional"),
    );
  }

  const seen = new Set<string>();
  const deduped: ExchangeCalendarAttendeeDTO[] = [];
  for (const att of collected) {
    const key = (att.email.trim() || att.name.trim()).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(att);
  }
  return deduped;
}

function parseCalendarItemBlock(block: string): EwsCalendarEventItem | null {
  const ewsItemId = extractTagAttr(block, "ItemId", "Id");
  const startAt = extractTagText(block, "Start");
  const endAt = extractTagText(block, "End");
  if (!ewsItemId || !startAt || !endAt) return null;
  const body = parseCalendarBody(block);
  const orgBlock = extractBlocks(block, "Organizer")[0];
  const org = orgBlock ? parseMailboxBlock(orgBlock) : null;
  return {
    ewsItemId,
    ewsChangeKey: extractTagAttr(block, "ItemId", "ChangeKey"),
    subject: extractTagText(block, "Subject") || "(Без темы)",
    bodyPreview: body.bodyPreview,
    bodyText: body.bodyText,
    bodyHtml: body.bodyHtml,
    location: extractTagText(block, "Location"),
    organizerName: org?.name ?? null,
    organizerEmail: org?.email ?? null,
    startAt: safeIsoDate(startAt),
    endAt: safeIsoDate(endAt),
    isAllDay: extractTagText(block, "IsAllDayEvent") === "true",
    isRecurring: extractTagText(block, "IsRecurring") === "true",
    isCancelled: extractTagText(block, "IsCancelled") === "true",
    myResponseType: extractTagText(block, "MyResponseType"),
    attendees: parseCalendarAttendees(block),
  };
}

async function ewsGetCalendarItemsBatch(
  config: EwsConnectionConfig,
  itemIds: string[],
): Promise<Map<string, EwsCalendarEventItem>> {
  const out = new Map<string, EwsCalendarEventItem>();
  if (itemIds.length === 0) return out;
  const xml = await callEwsSoap(
    config,
    "GetItem",
    `<m:GetItem><m:ItemShape><t:BaseShape>AllProperties</t:BaseShape><t:BodyType>Best</t:BodyType></m:ItemShape><m:ItemIds>${itemIds.map((id) => `<t:ItemId Id="${escapeXml(id)}" />`).join("")}</m:ItemIds></m:GetItem>`,
    { allowPartialErrors: true },
  );
  const respMessages = extractBlocks(xml, "GetItemResponseMessage");
  if (respMessages.length > 0) {
    respMessages.forEach((msgBlock, idx) => {
      const calBlock = extractBlocks(msgBlock, "CalendarItem")[0];
      if (!calBlock) return;
      const parsed = parseCalendarItemBlock(calBlock);
      if (!parsed) return;
      const hydrated: EwsCalendarEventItem = { ...parsed, detailsHydrated: true };
      out.set(parsed.ewsItemId, hydrated);
      const requestedId = itemIds[idx];
      if (requestedId && requestedId !== parsed.ewsItemId) out.set(requestedId, hydrated);
    });
    return out;
  }
  for (const calBlock of extractBlocks(xml, "CalendarItem")) {
    const parsed = parseCalendarItemBlock(calBlock);
    if (parsed) out.set(parsed.ewsItemId, { ...parsed, detailsHydrated: true });
  }
  return out;
}

export async function ewsFindCalendarEvents(
  config: EwsConnectionConfig,
  startIso: string,
  endIso: string,
  options?: { skipHydrateChangeKeys?: Map<string, string> },
): Promise<EwsCalendarEventItem[]> {
  const xml = await callEwsSoap(
    config,
    "FindItem",
    `<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>AllProperties</t:BaseShape></m:ItemShape><m:CalendarView MaxEntriesReturned="200" StartDate="${escapeXml(startIso)}" EndDate="${escapeXml(endIso)}" /><m:ParentFolderIds><t:DistinguishedFolderId Id="calendar" /></m:ParentFolderIds></m:FindItem>`,
  );
  const summaryEvents: EwsCalendarEventItem[] = [];
  for (const b of extractBlocks(xml, "CalendarItem")) {
    const parsed = parseCalendarItemBlock(b);
    if (parsed) summaryEvents.push(parsed);
  }
  if (summaryEvents.length === 0) return [];

  const toHydrate = summaryEvents.filter(
    (ev) =>
      !(ev.ewsChangeKey && options?.skipHydrateChangeKeys?.get(ev.ewsItemId) === ev.ewsChangeKey),
  );
  const hydratedById = new Map<string, EwsCalendarEventItem>();
  for (let i = 0; i < toHydrate.length; i += 25) {
    const batchIds = toHydrate.slice(i, i + 25).map((ev) => ev.ewsItemId);
    try {
      for (const [id, full] of await ewsGetCalendarItemsBatch(config, batchIds)) {
        hydratedById.set(id, full);
      }
    } catch {
      /* fallback to FindItem summary */
    }
  }

  return summaryEvents.map((summary) => {
    const full = hydratedById.get(summary.ewsItemId);
    if (!full) return summary;
    return {
      ...summary,
      ewsChangeKey: full.ewsChangeKey ?? summary.ewsChangeKey,
      subject: full.subject || summary.subject,
      bodyPreview: full.bodyPreview ?? summary.bodyPreview,
      bodyText: full.bodyText ?? summary.bodyText,
      bodyHtml: full.bodyHtml ?? summary.bodyHtml,
      location: full.location ?? summary.location,
      organizerName: full.organizerName ?? summary.organizerName,
      organizerEmail: full.organizerEmail ?? summary.organizerEmail,
      isAllDay: full.isAllDay,
      isRecurring: full.isRecurring,
      isCancelled: full.isCancelled,
      myResponseType: full.myResponseType ?? summary.myResponseType,
      attendees: full.attendees.length > 0 ? full.attendees : summary.attendees,
      detailsHydrated: true,
    };
  });
}

export * from "./ews-mail.js";

// EWS Scheduling Assistant (GetUserAvailability)
const formatEwsUtcNoZ = (iso: string) => {
  const d = new Date(iso);
  return (Number.isFinite(d.getTime()) ? d : new Date()).toISOString().slice(0, 19);
};
const parseEwsUtcDateTime = (raw: string | null) => {
  const t = raw?.trim();
  if (!t) return null;
  const d = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(t) ? t : `${t}Z`);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};
const EWS_BUSY_MAP: Record<string, AvailabilityBusyType> = {
  free: "free",
  tentative: "tentative",
  busy: "busy",
  oof: "oof",
  workingelsewhere: "working_elsewhere",
  nodata: "no_data",
  "0": "free",
  "1": "tentative",
  "2": "busy",
  "3": "oof",
  "4": "no_data",
  "5": "working_elsewhere",
};

function parseEwsWorkingHours(xmlBlock: string, fallbackTimezone: string): WorkingHoursDTO | null {
  const pb = extractBlocks(extractBlocks(xmlBlock, "WorkingHours")[0] ?? "", "WorkingPeriod")[0];
  if (!pb) return null;
  const startMin = Number(extractTagText(pb, "StartTimeInMinutes"));
  const endMin = Number(extractTagText(pb, "EndTimeInMinutes"));
  if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) return null;
  const dow = (extractTagText(pb, "DayOfWeek") ?? "").toLowerCase();
  let days = dow.includes("weekdays")
    ? [1, 2, 3, 4, 5]
    : dow.includes("alldays")
      ? [1, 2, 3, 4, 5, 6, 7]
      : dow
          .split(/\s+/)
          .map((t) => EWS_DAY_NAME_TO_ISO[t])
          .filter((n): n is number => Boolean(n));
  days = days.length === 0 ? [1, 2, 3, 4, 5] : Array.from(new Set(days)).sort((a, b) => a - b);
  return {
    daysOfWeek: days,
    startMinutes: Math.max(0, Math.min(1440, Math.round(startMin))),
    endMinutes: Math.max(0, Math.min(1440, Math.round(endMin))),
    timezone: fallbackTimezone,
  };
}

function decodeMergedFreeBusy(
  merged: string,
  startIso: string,
  endIso: string,
  intervalMinutes: number,
): EwsAvailabilityEvent[] {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || intervalMinutes <= 0) return [];
  const stepMs = intervalMinutes * 60_000;
  const out: EwsAvailabilityEvent[] = [];
  let cur: AvailabilityBusyType | null = null;
  let curStart = 0;
  const flush = (end: number) => {
    if (cur && cur !== "free" && end > curStart)
      out.push({
        startAt: new Date(curStart).toISOString(),
        endAt: new Date(Math.min(end, endMs)).toISOString(),
        busyType: cur,
        subject: null,
        location: null,
        isPrivate: false,
      });
    cur = null;
  };
  for (let i = 0; i < merged.length; i++) {
    const s = startMs + i * stepMs;
    if (s >= endMs) break;
    const bt = EWS_BUSY_MAP[merged[i]!] ?? "free";
    if (bt === "free") flush(s);
    else if (cur !== bt) {
      flush(s);
      cur = bt;
      curStart = s;
    }
  }
  flush(startMs + merged.length * stepMs);
  return out;
}

export async function ewsGetUserAvailability(
  config: EwsConnectionConfig,
  emails: string[],
  startIso: string,
  endIso: string,
  options?: { mergedIntervalMinutes?: number; fallbackTimezone?: string },
): Promise<EwsMailboxAvailability[]> {
  const uniqueEmails = Array.from(
    new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean)),
  ).slice(0, 60);
  if (uniqueEmails.length === 0) return [];
  const interval = Math.max(5, Math.min(60, options?.mergedIntervalMinutes ?? 30));
  const fallbackTimezone = options?.fallbackTimezone ?? "UTC";
  const mboxXml = uniqueEmails
    .map(
      (e) =>
        `<t:MailboxData><t:Email><t:Address>${escapeXml(e)}</t:Address></t:Email><t:AttendeeType>Required</t:AttendeeType><t:ExcludeConflicts>false</t:ExcludeConflicts></t:MailboxData>`,
    )
    .join("");
  const buildBody = (legacyTz: string) =>
    `<m:GetUserAvailabilityRequest>${legacyTz}<m:MailboxDataArray>${mboxXml}</m:MailboxDataArray><t:FreeBusyViewOptions><t:TimeWindow><t:StartTime>${escapeXml(formatEwsUtcNoZ(startIso))}</t:StartTime><t:EndTime>${escapeXml(formatEwsUtcNoZ(endIso))}</t:EndTime></t:TimeWindow><t:MergedFreeBusyIntervalInMinutes>${interval}</t:MergedFreeBusyIntervalInMinutes><t:RequestedView>DetailedMerged</t:RequestedView></t:FreeBusyViewOptions></m:GetUserAvailabilityRequest>`;
  let xml: string;
  try {
    xml = await callEwsSoap(config, "GetUserAvailability", buildBody(""), {
      allowPartialErrors: true,
      allowAllErrors: true,
      extraHeaderXml: '<t:TimeZoneContext><t:TimeZoneDefinition Id="UTC" /></t:TimeZoneContext>',
    });
  } catch (err) {
    if (!/time\s*zone|schema|TimeZone/i.test(err instanceof Error ? err.message : String(err)))
      throw err;
    xml = await callEwsSoap(
      config,
      "GetUserAvailability",
      buildBody(
        `<t:TimeZone><t:Bias>0</t:Bias><t:StandardTime><t:Bias>0</t:Bias><t:Time>02:00:00</t:Time><t:DayOrder>5</t:DayOrder><t:Month>10</t:Month><t:DayOfWeek>Sunday</t:DayOfWeek></t:StandardTime><t:DaylightTime><t:Bias>0</t:Bias><t:Time>02:00:00</t:Time><t:DayOrder>5</t:DayOrder><t:Month>3</t:Month><t:DayOfWeek>Sunday</t:DayOfWeek></t:DaylightTime></t:TimeZone>`,
      ),
      { allowPartialErrors: true, allowAllErrors: true },
    );
  }
  const blocks = extractBlocks(xml, "FreeBusyResponse");
  return uniqueEmails.map((email, i): EwsMailboxAvailability => {
    const block = blocks[i];
    if (!block)
      return {
        email,
        ok: false,
        error: "Exchange не вернул данные занятости для этого ящика",
        viewType: null,
        events: [],
        workingHours: null,
      };
    if (extractTagAttr(block, "ResponseMessage", "ResponseClass")?.toLowerCase() === "error") {
      return {
        email,
        ok: false,
        error:
          extractTagText(block, "MessageText") ||
          extractTagText(block, "ResponseCode") ||
          "Нет доступа к календарю в Exchange",
        viewType: null,
        events: [],
        workingHours: null,
      };
    }
    const events: EwsAvailabilityEvent[] = extractBlocks(block, "CalendarEvent").flatMap((ev) => {
      const s = parseEwsUtcDateTime(extractTagText(ev, "StartTime"));
      const e = parseEwsUtcDateTime(extractTagText(ev, "EndTime"));
      if (!s || !e || Date.parse(e) <= Date.parse(s)) return [];
      const bt =
        EWS_BUSY_MAP[(extractTagText(ev, "BusyType") ?? "").trim().toLowerCase()] ?? "busy";
      if (bt === "free") return [];
      const db = extractBlocks(ev, "CalendarEventDetails")[0] ?? "";
      const priv = extractTagText(db, "IsPrivate") === "true";
      return [
        {
          startAt: s,
          endAt: e,
          busyType: bt,
          subject: priv ? null : extractTagText(db, "Subject"),
          location: priv ? null : extractTagText(db, "Location"),
          isPrivate: priv,
        },
      ];
    });
    if (events.length === 0) {
      const merged = extractTagText(block, "MergedFreeBusy");
      if (merged && /[1-5]/.test(merged))
        events.push(...decodeMergedFreeBusy(merged, startIso, endIso, interval));
    }
    return {
      email,
      ok: true,
      error: null,
      viewType: extractTagText(block, "FreeBusyViewType"),
      events,
      workingHours: parseEwsWorkingHours(block, fallbackTimezone),
    };
  });
}

// Address Book (ResolveNames) & Contacts
function extractBestSmtpEmail(mailboxBlock: string, contactBlock: string): string | null {
  const clean = (raw: string | null) => {
    const s = raw
      ?.trim()
      .replace(/^smtp:/i, "")
      .trim();
    return s && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s.toLowerCase() : null;
  };
  return (
    clean(extractTagText(mailboxBlock, "EmailAddress")) ??
    (contactBlock
      ? (extractBlocks(contactBlock, "Entry")
          .map((eb) => clean(extractTagText(eb, "Entry")))
          .find(Boolean) ?? null)
      : null)
  );
}

function buildContactDto(
  mailboxBlock: string,
  contactBlock: string,
  mailboxType: string | null,
  source: ExchangeContactDTO["source"],
  email: string,
): ExchangeContactDTO {
  const contactName = contactBlock
    ? extractTagText(contactBlock, "DisplayName") ||
      extractTagText(contactBlock, "FileAs") ||
      [extractTagText(contactBlock, "GivenName"), extractTagText(contactBlock, "Surname")]
        .filter(Boolean)
        .join(" ")
        .trim() ||
      null
    : null;
  return {
    email,
    displayName:
      contactName || (mailboxBlock ? extractTagText(mailboxBlock, "Name") : null) || email,
    jobTitle: contactBlock ? extractTagText(contactBlock, "JobTitle") : null,
    department: contactBlock ? extractTagText(contactBlock, "Department") : null,
    company: contactBlock ? extractTagText(contactBlock, "CompanyName") : null,
    mailboxType,
    source,
  };
}

export async function ewsResolveNames(
  config: EwsConnectionConfig,
  query: string,
  limit = 25,
): Promise<ExchangeContactDTO[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const xml = await callEwsSoap(
    config,
    "ResolveNames",
    `<m:ResolveNames ReturnFullContactData="true" SearchScope="ActiveDirectoryContacts"><m:UnresolvedEntry>${escapeXml(trimmed)}</m:UnresolvedEntry></m:ResolveNames>`,
    { allowPartialErrors: true, allowAllErrors: true },
  );
  if (extractTagText(xml, "ResponseCode") === "ErrorNameResolutionNoResults") return [];
  const seen = new Set<string>();
  const out: ExchangeContactDTO[] = [];
  for (const rb of extractBlocks(xml, "Resolution")) {
    const mb = extractBlocks(rb, "Mailbox")[0] ?? "";
    const cb = extractBlocks(rb, "Contact")[0] ?? "";
    const email = extractBestSmtpEmail(mb, cb);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    const mt = extractTagText(mb, "MailboxType");
    out.push(
      buildContactDto(
        mb,
        cb,
        mt,
        mt?.toLowerCase() === "contact" ? "exchange_contacts" : "exchange_gal",
        email,
      ),
    );
    if (out.length >= limit) break;
  }
  return out;
}

export async function ewsFindPersonalContacts(
  config: EwsConnectionConfig,
  limit = 100,
): Promise<ExchangeContactDTO[]> {
  const xml = await callEwsSoap(
    config,
    "FindItem",
    `<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>AllProperties</t:BaseShape></m:ItemShape><m:IndexedPageItemView MaxEntriesReturned="${Math.min(200, Math.max(1, limit))}" Offset="0" BasePoint="Beginning" /><m:ParentFolderIds><t:DistinguishedFolderId Id="contacts" /></m:ParentFolderIds></m:FindItem>`,
    { allowPartialErrors: true },
  );
  const seen = new Set<string>();
  const out: ExchangeContactDTO[] = [];
  for (const cb of extractBlocks(xml, "Contact")) {
    const email = extractBestSmtpEmail("", cb);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(buildContactDto("", cb, "Contact", "exchange_contacts", email));
  }
  return out;
}
