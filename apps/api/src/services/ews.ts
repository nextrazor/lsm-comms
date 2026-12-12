import { createHash, createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import https from "node:https";
import type {
  AvailabilityBusyType,
  ExchangeAuthType,
  ExchangeCalendarAttendeeDTO,
  ExchangeContactDTO,
  ExchangeEmailAddressDTO,
  ExchangeMailAttachmentDTO,
  ExchangeMailFolder,
  ExchangeMailImportance,
  MeetingRecurrenceRule,
  WorkingHoursDTO,
} from "@lsm/shared";
import { validateOutboundUrl } from "./url-guard.js";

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
  recurrence: MeetingRecurrenceRule | null;
}
export interface EwsCalendarEventItem {
  ewsItemId: string;
  ewsChangeKey: string | null;
  subject: string;
  bodyPreview: string | null;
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
}
export interface EwsMailItem {
  ewsItemId: string;
  ewsChangeKey: string | null;
  conversationId: string | null;
  internetMessageId: string | null;
  inReplyTo: string | null;
  folder: ExchangeMailFolder;
  subject: string;
  fromName: string | null;
  fromEmail: string | null;
  toRecipients: ExchangeEmailAddressDTO[];
  ccRecipients: ExchangeEmailAddressDTO[];
  bccRecipients: ExchangeEmailAddressDTO[];
  bodyPreview: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  importance: ExchangeMailImportance;
  isRead: boolean;
  hasAttachments: boolean;
  attachments: ExchangeMailAttachmentDTO[];
  receivedAt: string;
}
export interface EwsMailFolderItem {
  ewsFolderId: string;
  ewsChangeKey: string | null;
  displayName: string;
  totalCount: number;
  unreadCount: number;
}
export interface EwsSendMailInput {
  to: string[];
  cc: string[];
  bcc?: string[];
  subject: string;
  body: string;
  isHtml: boolean;
  importance?: ExchangeMailImportance;
  inReplyTo?: string | null;
  saveAsDraft?: boolean;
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

const EWS_NS = "http://schemas.microsoft.com/exchange/services/2006/messages/";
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

// Pure-JS MD4 for NTLMv2 NT Hash (OpenSSL 3 disables MD4) & NTLMv2 Type1/Type3
const rotl32 = (x: number, n: number) => ((x << n) | (x >>> (32 - n))) >>> 0;
function md4(input: Buffer): Buffer {
  const padLen = (56 - ((input.length + 1) % 64) + 64) % 64;
  const padded = Buffer.alloc(input.length + 1 + padLen + 8);
  input.copy(padded, 0);
  padded[input.length] = 0x80;
  padded.writeBigUInt64LE(BigInt(input.length) * 8n, padded.length - 8);
  let a = 0x67452301;
  let b = 0xefcdab89;
  let c = 0x98badcfe;
  let d = 0x10325476;
  const X = new Uint32Array(16);
  const rounds: Array<
    [(x: number, y: number, z: number) => number, number, Array<[number, number]>]
  > = [
    [
      (x, y, z) => ((x & y) | (~x & z)) >>> 0,
      0,
      [
        [0, 3],
        [1, 7],
        [2, 11],
        [3, 19],
        [4, 3],
        [5, 7],
        [6, 11],
        [7, 19],
        [8, 3],
        [9, 7],
        [10, 11],
        [11, 19],
        [12, 3],
        [13, 7],
        [14, 11],
        [15, 19],
      ],
    ],
    [
      (x, y, z) => ((x & y) | (x & z) | (y & z)) >>> 0,
      0x5a827999,
      [
        [0, 3],
        [4, 5],
        [8, 9],
        [12, 13],
        [1, 3],
        [5, 5],
        [9, 9],
        [13, 13],
        [2, 3],
        [6, 5],
        [10, 9],
        [14, 13],
        [3, 3],
        [7, 5],
        [11, 9],
        [15, 13],
      ],
    ],
    [
      (x, y, z) => (x ^ y ^ z) >>> 0,
      0x6ed9eba1,
      [
        [0, 3],
        [8, 9],
        [4, 11],
        [12, 15],
        [2, 3],
        [10, 9],
        [6, 11],
        [14, 15],
        [1, 3],
        [9, 9],
        [5, 11],
        [13, 15],
        [3, 3],
        [11, 9],
        [7, 11],
        [15, 15],
      ],
    ],
  ];
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) X[i] = padded.readUInt32LE(off + i * 4);
    const [AA, BB, CC, DD] = [a, b, c, d];
    for (const [fn, k, sched] of rounds) {
      for (let i = 0; i < 16; i += 4) {
        a = rotl32((a + fn(b, c, d) + X[sched[i]![0]]! + k) >>> 0, sched[i]![1]);
        d = rotl32((d + fn(a, b, c) + X[sched[i + 1]![0]]! + k) >>> 0, sched[i + 1]![1]);
        c = rotl32((c + fn(d, a, b) + X[sched[i + 2]![0]]! + k) >>> 0, sched[i + 2]![1]);
        b = rotl32((b + fn(c, d, a) + X[sched[i + 3]![0]]! + k) >>> 0, sched[i + 3]![1]);
      }
    }
    a = (a + AA) >>> 0;
    b = (b + BB) >>> 0;
    c = (c + CC) >>> 0;
    d = (d + DD) >>> 0;
  }
  const out = Buffer.alloc(16);
  out.writeUInt32LE(a, 0);
  out.writeUInt32LE(b, 4);
  out.writeUInt32LE(c, 8);
  out.writeUInt32LE(d, 12);
  return out;
}

const splitDomainUser = (raw: string) =>
  raw.includes("\\")
    ? { domain: raw.slice(0, raw.indexOf("\\")), user: raw.slice(raw.indexOf("\\") + 1) }
    : { domain: "", user: raw };
function writeSecBuf(buf: Buffer, headerPos: number, len: number, dataOffset: number): void {
  buf.writeUInt16LE(len, headerPos);
  buf.writeUInt16LE(len, headerPos + 2);
  buf.writeUInt32LE(dataOffset, headerPos + 4);
}
function createNtlmType1Message(domain: string): string {
  const dom = Buffer.from(domain, "ascii");
  const ws = Buffer.from("LSM-COMMS", "ascii");
  const buf = Buffer.alloc(32 + dom.length + ws.length);
  buf.write("NTLMSSP\0", 0, "ascii");
  buf.writeUInt32LE(1, 8);
  buf.writeUInt32LE(0x00088205, 12);
  writeSecBuf(buf, 16, dom.length, 32);
  writeSecBuf(buf, 24, ws.length, 32 + dom.length);
  dom.copy(buf, 32);
  ws.copy(buf, 32 + dom.length);
  return `NTLM ${buf.toString("base64")}`;
}
function createNtlmType3Message(type2B64: string, rawUsername: string, password: string): string {
  const t2 = Buffer.from(type2B64, "base64");
  if (t2.length < 32 || t2.subarray(0, 8).toString("ascii") !== "NTLMSSP\0")
    throw new Error("Некорректный NTLM Type 2 ответ от Exchange сервера");
  const challenge = t2.subarray(24, 32);
  let targetInfo: Buffer = Buffer.alloc(0);
  if (t2.length >= 48) {
    const tiLen = t2.readUInt16LE(40);
    const tiOff = t2.readUInt32LE(44);
    if (tiLen > 0 && tiOff + tiLen <= t2.length) targetInfo = t2.subarray(tiOff, tiOff + tiLen);
  }
  const { domain, user } = splitDomainUser(rawUsername);
  const ntlmv2 = createHmac("md5", md4(Buffer.from(password, "utf16le")))
    .update(Buffer.from(`${user.toUpperCase()}${domain}`, "utf16le"))
    .digest();
  const cChall = randomBytes(8);
  const blob = Buffer.alloc(28 + targetInfo.length + 4);
  blob.writeUInt32LE(0x00000101, 0);
  blob.writeBigUInt64LE((BigInt(Date.now()) + 11_644_473_600_000n) * 10_000n, 8);
  cChall.copy(blob, 16);
  targetInfo.copy(blob, 28);
  const ntResp = Buffer.concat([
    createHmac("md5", ntlmv2)
      .update(Buffer.concat([challenge, blob]))
      .digest(),
    blob,
  ]);
  const lmResp = Buffer.concat([
    createHmac("md5", ntlmv2)
      .update(Buffer.concat([challenge, cChall]))
      .digest(),
    cChall,
  ]);
  const dom = Buffer.from(domain, "utf16le");
  const usr = Buffer.from(user, "utf16le");
  const host = Buffer.from("LSM-COMMS", "utf16le");
  let off = 64;
  const dOff = off;
  off += dom.length;
  const uOff = off;
  off += usr.length;
  const hOff = off;
  off += host.length;
  const lOff = off;
  off += lmResp.length;
  const nOff = off;
  off += ntResp.length;
  const msg = Buffer.alloc(off);
  msg.write("NTLMSSP\0", 0, "ascii");
  msg.writeUInt32LE(3, 8);
  writeSecBuf(msg, 12, lmResp.length, lOff);
  writeSecBuf(msg, 20, ntResp.length, nOff);
  writeSecBuf(msg, 28, dom.length, dOff);
  writeSecBuf(msg, 36, usr.length, uOff);
  writeSecBuf(msg, 44, host.length, hOff);
  writeSecBuf(msg, 52, 0, off);
  msg.writeUInt32LE(0x00088205, 60);
  dom.copy(msg, dOff);
  usr.copy(msg, uOff);
  host.copy(msg, hOff);
  lmResp.copy(msg, lOff);
  ntResp.copy(msg, nOff);
  return `NTLM ${msg.toString("base64")}`;
}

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
        res.on(
          "end",
          () =>
            !over &&
            resolve({
              statusCode: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks).toString("utf8"),
            }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error("Таймаут подключения к Exchange EWS (15 сек)")));
    req.on("error", reject);
    req.write(bodyBuf);
    req.end();
  });
}

function formatTransportError(err: unknown, hostname: string): Error {
  const { code = "", message = String(err) } = (err as { code?: string; message?: string }) ?? {};
  if (code === "ENOTFOUND")
    return new Error(
      `Сервер «${hostname}» не найден в DNS. Проверьте адрес сервера и подключение к корпоративному VPN.`,
    );
  if (code === "ECONNREFUSED")
    return new Error(
      `Сервер «${hostname}» отклонил подключение. Проверьте адрес, порт и корпоративный VPN.`,
    );
  if (code === "ETIMEDOUT" || code === "ECONNRESET")
    return new Error(
      `Нет ответа от сервера «${hostname}» (${code}). Возможно, требуется корпоративный VPN или доступ к EWS закрыт фаерволом.`,
    );
  if (
    [
      "SELF_SIGNED_CERT_IN_CHAIN",
      "DEPTH_ZERO_SELF_SIGNED_CERT",
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      "CERT_HAS_EXPIRED",
    ].includes(code) ||
    /certificate/i.test(message)
  ) {
    return new Error(
      `Ошибка проверки SSL-сертификата (${code || message}). Включите опцию «Доверять самоподписанному корпоративному SSL-сертификату».`,
    );
  }
  return err instanceof Error ? err : new Error(message);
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
) {
  const { domain } = splitDomainUser(config.username);
  const cRes = await sendHttpRequest(
    urlObj,
    agent,
    { Authorization: createNtlmType1Message(domain), SOAPAction: `"${soapAction}"` },
    "",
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

async function callEwsSoap(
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
  const soapAction = `${EWS_NS}${actionName}`;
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
      );
      adv = getWwwAuthHeader(res.headers);
      canReuseAgent = res.statusCode >= 200 && res.statusCode < 300;
    } else {
      const ntlm = await performNtlmSoap(urlObj, agent, config, soapAction, envelope);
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
    if (res.statusCode < 200 || res.statusCode >= 300)
      throw new Error(
        extractTagText(res.body, "faultstring") ||
          extractTagText(res.body, "MessageText") ||
          `Ошибка Exchange EWS: HTTP ${res.statusCode}`,
      );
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
    throw formatTransportError(err, urlObj.hostname);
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
function safeIsoDate(raw: string | null | undefined, fallback?: Date): string {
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
const stripHtmlToText = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

function extractBlocks(xml: string, localName: string): string[] {
  const re = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`,
    "g",
  );
  const out: string[] = [];
  for (const m of xml.matchAll(re)) out.push(m[0]);
  return out;
}
function extractTagText(xml: string, localName: string): string | null {
  const m = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`,
  ).exec(xml);
  return m?.[1] !== undefined ? unescapeXml(m[1].trim()) : null;
}
function extractTagAttr(xml: string, localName: string, attrName: string): string | null {
  const tm = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}\\s+([^>]+?)\\/?>`).exec(xml);
  const am = tm?.[1] ? new RegExp(`${attrName}="([^"]*)"`).exec(tm[1]) : null;
  return am?.[1] !== undefined ? unescapeXml(am[1]) : null;
}
function parseMailboxBlock(xml: string): ExchangeEmailAddressDTO | null {
  const email = extractTagText(xml, "EmailAddress");
  const name = extractTagText(xml, "Name");
  return !email && !name ? null : { name: name || email || "", email: email || "" };
}
const itemIdTag = (id: string, ck: string | null) =>
  `<t:ItemId Id="${escapeXml(id)}"${ck ? ` ChangeKey="${escapeXml(ck)}"` : ""} />`;
const setCalField = (uri: string, innerXml: string) =>
  `<t:SetItemField><t:FieldURI FieldURI="${uri}" /><t:CalendarItem>${innerXml}</t:CalendarItem></t:SetItemField>`;
const buildFolderIdXml = (folderKey: string, ewsFolderId?: string | null) =>
  DISTINGUISHED_MAIL_FOLDERS.has(folderKey)
    ? `<t:DistinguishedFolderId Id="${escapeXml(folderKey)}" />`
    : `<t:FolderId Id="${escapeXml(ewsFolderId || folderKey)}" />`;
const mailboxListXml = (emails: string[]) =>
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

function buildAttendeesXml(emails: string[]): string {
  const uniq = Array.from(new Set(emails.map((e) => e.trim()).filter(Boolean)));
  return uniq.length === 0
    ? ""
    : `<t:RequiredAttendees>${uniq.map((e) => `<t:Attendee><t:Mailbox><t:EmailAddress>${escapeXml(e)}</t:EmailAddress></t:Mailbox></t:Attendee>`).join("")}</t:RequiredAttendees>`;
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
  const sendMode = input.attendeeEmails.length > 0 ? "SendToAllAndSaveCopy" : "SendToNone";
  const xml = await callEwsSoap(
    config,
    "CreateItem",
    `<m:CreateItem SendMeetingInvitations="${sendMode}"><m:SavedItemFolderId><t:DistinguishedFolderId Id="calendar" /></m:SavedItemFolderId><m:Items><t:CalendarItem><t:Subject>${escapeXml(input.subject)}</t:Subject><t:Body BodyType="HTML">${escapeXml(input.bodyHtml)}</t:Body><t:Start>${escapeXml(input.startIso)}</t:Start><t:End>${escapeXml(input.endIso)}</t:End><t:Location>${escapeXml(input.location)}</t:Location>${buildAttendeesXml(input.attendeeEmails)}${buildEwsRecurrenceXml(input.recurrence, input.startIso)}</t:CalendarItem></m:Items></m:CreateItem>`,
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
  const sendMode: EwsUpdateSendMode =
    sendModeOverride ?? (input.attendeeEmails.length > 0 ? "SendToAllAndSaveCopy" : "SendToNone");
  const attXml = buildAttendeesXml(input.attendeeEmails);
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

export async function ewsFindCalendarEvents(
  config: EwsConnectionConfig,
  startIso: string,
  endIso: string,
): Promise<EwsCalendarEventItem[]> {
  const xml = await callEwsSoap(
    config,
    "FindItem",
    `<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>AllProperties</t:BaseShape></m:ItemShape><m:CalendarView MaxEntriesReturned="200" StartDate="${escapeXml(startIso)}" EndDate="${escapeXml(endIso)}" /><m:ParentFolderIds><t:DistinguishedFolderId Id="calendar" /></m:ParentFolderIds></m:FindItem>`,
  );
  const events: EwsCalendarEventItem[] = [];
  for (const b of extractBlocks(xml, "CalendarItem")) {
    const ewsItemId = extractTagAttr(b, "ItemId", "Id");
    const startAt = extractTagText(b, "Start");
    const endAt = extractTagText(b, "End");
    if (!ewsItemId || !startAt || !endAt) continue;
    const rawBody = extractTagText(b, "Body");
    const orgBlock = extractBlocks(b, "Organizer")[0];
    const org = orgBlock ? parseMailboxBlock(orgBlock) : null;
    events.push({
      ewsItemId,
      ewsChangeKey: extractTagAttr(b, "ItemId", "ChangeKey"),
      subject: extractTagText(b, "Subject") || "(Без темы)",
      bodyPreview: rawBody ? stripHtmlToText(rawBody).slice(0, 1500) : null,
      location: extractTagText(b, "Location"),
      organizerName: org?.name ?? null,
      organizerEmail: org?.email ?? null,
      startAt: safeIsoDate(startAt),
      endAt: safeIsoDate(endAt),
      isAllDay: extractTagText(b, "IsAllDayEvent") === "true",
      isRecurring: extractTagText(b, "IsRecurring") === "true",
      isCancelled: extractTagText(b, "IsCancelled") === "true",
      myResponseType: extractTagText(b, "MyResponseType"),
      attendees: extractBlocks(b, "Attendee").flatMap((ab) => {
        const mb = parseMailboxBlock(ab);
        return mb
          ? [
              {
                name: mb.name,
                email: mb.email,
                responseType: extractTagText(ab, "ResponseType") ?? undefined,
              },
            ]
          : [];
      }),
    });
  }
  return events;
}

export async function ewsFindMailMessages(
  config: EwsConnectionConfig,
  folder: ExchangeMailFolder,
  limit = 40,
  ewsFolderId?: string | null,
  options?: { skipHydrateIds?: Set<string> },
): Promise<EwsMailItem[]> {
  const xml = await callEwsSoap(
    config,
    "FindItem",
    `<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>Default</t:BaseShape></m:ItemShape><m:IndexedPageItemView MaxEntriesReturned="${Math.min(100, Math.max(1, limit))}" Offset="0" BasePoint="Beginning" /><m:SortOrder><t:FieldOrder Order="Descending"><t:FieldURI FieldURI="item:DateTimeReceived" /></t:FieldOrder></m:SortOrder><m:ParentFolderIds>${buildFolderIdXml(folder, ewsFolderId)}</m:ParentFolderIds></m:FindItem>`,
  );
  const summaryItems = parseMailMessageBlocks(xml, folder);
  if (summaryItems.length === 0) return [];
  const skipIds = options?.skipHydrateIds;
  const toHydrate = summaryItems.filter(
    (s) => !skipIds?.has(s.ewsItemId) && !s.bodyText && !s.bodyHtml,
  );
  const hydratedById = new Map<string, EwsMailItem>();
  for (let i = 0; i < toHydrate.length; i += 25) {
    try {
      for (const full of await ewsGetMailMessagesBatch(
        config,
        toHydrate.slice(i, i + 25).map((m) => m.ewsItemId),
        folder,
      )) {
        hydratedById.set(full.ewsItemId, full);
      }
    } catch {
      /* fallback to FindItem summary */
    }
  }
  return summaryItems.map((s) => hydratedById.get(s.ewsItemId) ?? s);
}

export async function ewsGetMailMessagesBatch(
  config: EwsConnectionConfig,
  itemIds: string[],
  folder: ExchangeMailFolder,
): Promise<EwsMailItem[]> {
  if (itemIds.length === 0) return [];
  const xml = await callEwsSoap(
    config,
    "GetItem",
    `<m:GetItem><m:ItemShape><t:BaseShape>AllProperties</t:BaseShape><t:BodyType>Best</t:BodyType></m:ItemShape><m:ItemIds>${itemIds.map((id) => `<t:ItemId Id="${escapeXml(id)}" />`).join("")}</m:ItemIds></m:GetItem>`,
    { allowPartialErrors: true },
  );
  return parseMailMessageBlocks(xml, folder);
}

function parseMailMessageBlocks(xml: string, folder: ExchangeMailFolder): EwsMailItem[] {
  const parseRecipients = (block: string, tag: string) => {
    const rb = extractBlocks(block, tag)[0];
    return rb
      ? extractBlocks(rb, "Mailbox")
          .map(parseMailboxBlock)
          .filter((x): x is ExchangeEmailAddressDTO => Boolean(x))
      : [];
  };
  return extractBlocks(xml, "Message").flatMap((b) => {
    const ewsItemId = extractTagAttr(b, "ItemId", "Id");
    if (!ewsItemId) return [];
    const fromBlock = extractBlocks(b, "From")[0];
    const from = fromBlock ? parseMailboxBlock(fromBlock) : null;
    const attBlock = extractBlocks(b, "Attachments")[0];
    const attachments: ExchangeMailAttachmentDTO[] = attBlock
      ? extractBlocks(attBlock, "FileAttachment").flatMap((a) => {
          const attachmentId = extractTagAttr(a, "AttachmentId", "Id");
          const name = extractTagText(a, "Name");
          if (!attachmentId && !name) return [];
          return [
            {
              attachmentId: attachmentId || name || "attachment",
              name: name || "file",
              contentType: extractTagText(a, "ContentType") || "application/octet-stream",
              size: Number(extractTagText(a, "Size") || 0) || 0,
              isInline: extractTagText(a, "IsInline") === "true",
              contentId: extractTagText(a, "ContentId"),
            },
          ];
        })
      : [];
    const rawBody = extractTagText(b, "Body");
    const bodyType = extractTagAttr(b, "Body", "BodyType");
    const isHtml =
      bodyType?.toLowerCase() === "html" ||
      (!bodyType &&
        Boolean(
          rawBody &&
            /<(?:html|body|div|p|table|br|span|a|img|h[1-6]|ul|ol|blockquote)\b/i.test(rawBody),
        ));
    const bodyText = rawBody ? (isHtml ? stripHtmlToText(rawBody) : rawBody) : null;
    const imp = (extractTagText(b, "Importance") ?? "").toLowerCase();
    const importance: ExchangeMailImportance =
      imp === "high" ? "high" : imp === "low" ? "low" : "normal";
    const recRaw =
      extractTagText(b, "DateTimeReceived") ??
      extractTagText(b, "DateTimeSent") ??
      extractTagText(b, "DateTimeCreated");
    return [
      {
        ewsItemId,
        ewsChangeKey: extractTagAttr(b, "ItemId", "ChangeKey"),
        conversationId: extractTagAttr(b, "ConversationId", "Id"),
        internetMessageId: extractTagText(b, "InternetMessageId"),
        inReplyTo: extractTagText(b, "InReplyTo"),
        folder,
        subject: extractTagText(b, "Subject") || "(Без темы)",
        fromName: from?.name ?? null,
        fromEmail: from?.email ?? null,
        toRecipients: parseRecipients(b, "ToRecipients"),
        ccRecipients: parseRecipients(b, "CcRecipients"),
        bccRecipients: parseRecipients(b, "BccRecipients"),
        bodyPreview: bodyText ? bodyText.slice(0, 240) : null,
        bodyText,
        bodyHtml: rawBody && isHtml ? rawBody : null,
        importance,
        isRead: extractTagText(b, "IsRead") === "true",
        hasAttachments: extractTagText(b, "HasAttachments") === "true" || attachments.length > 0,
        attachments,
        receivedAt: safeIsoDate(recRaw),
      },
    ];
  });
}

export async function ewsMarkMailRead(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  isRead: boolean,
): Promise<{ changeKey: string | null }> {
  const xml = await callEwsSoap(
    config,
    "UpdateItem",
    `<m:UpdateItem ConflictResolution="AlwaysOverwrite" MessageDisposition="SaveOnly"><m:ItemChanges><t:ItemChange>${itemIdTag(itemId, changeKey)}<t:Updates><t:SetItemField><t:FieldURI FieldURI="message:IsRead" /><t:Message><t:IsRead>${isRead ? "true" : "false"}</t:IsRead></t:Message></t:SetItemField></t:Updates></t:ItemChange></m:ItemChanges></m:UpdateItem>`,
  );
  return { changeKey: extractTagAttr(xml, "ItemId", "ChangeKey") ?? changeKey };
}

export async function ewsSendMail(
  config: EwsConnectionConfig,
  input: EwsSendMailInput,
): Promise<{ itemId: string | null }> {
  const impMap: Record<ExchangeMailImportance, string> = {
    low: "Low",
    normal: "Normal",
    high: "High",
  };
  const ccXml =
    input.cc.length > 0 ? `<t:CcRecipients>${mailboxListXml(input.cc)}</t:CcRecipients>` : "";
  const bccXml = input.bcc?.length
    ? `<t:BccRecipients>${mailboxListXml(input.bcc)}</t:BccRecipients>`
    : "";
  const xml = await callEwsSoap(
    config,
    "CreateItem",
    `<m:CreateItem MessageDisposition="${input.saveAsDraft ? "SaveOnly" : "SendAndSaveCopy"}"><m:SavedItemFolderId><t:DistinguishedFolderId Id="${input.saveAsDraft ? "drafts" : "sentitems"}" /></m:SavedItemFolderId><m:Items><t:Message><t:Subject>${escapeXml(input.subject)}</t:Subject><t:Body BodyType="${input.isHtml ? "HTML" : "Text"}">${escapeXml(input.body)}</t:Body>${input.importance ? `<t:Importance>${impMap[input.importance]}</t:Importance>` : ""}${input.inReplyTo ? `<t:InReplyTo>${escapeXml(input.inReplyTo)}</t:InReplyTo>` : ""}<t:ToRecipients>${mailboxListXml(input.to)}</t:ToRecipients>${ccXml}${bccXml}</t:Message></m:Items></m:CreateItem>`,
  );
  return { itemId: extractTagAttr(xml, "ItemId", "Id") };
}

export async function ewsMoveMailItem(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  targetFolderKey: string,
  targetEwsFolderId?: string | null,
): Promise<{ itemId: string; changeKey: string | null }> {
  const xml = await callEwsSoap(
    config,
    "MoveItem",
    `<m:MoveItem><m:ToFolderId>${buildFolderIdXml(targetFolderKey, targetEwsFolderId)}</m:ToFolderId><m:ItemIds>${itemIdTag(itemId, changeKey)}</m:ItemIds></m:MoveItem>`,
  );
  return {
    itemId: extractTagAttr(xml, "ItemId", "Id") ?? itemId,
    changeKey: extractTagAttr(xml, "ItemId", "ChangeKey") ?? changeKey,
  };
}

export async function ewsDeleteMailItem(
  config: EwsConnectionConfig,
  itemId: string,
  changeKey: string | null,
  hardDelete = false,
): Promise<void> {
  await callEwsSoap(
    config,
    "DeleteItem",
    `<m:DeleteItem DeleteType="${hardDelete ? "HardDelete" : "MoveToDeletedItems"}"><m:ItemIds>${itemIdTag(itemId, changeKey)}</m:ItemIds></m:DeleteItem>`,
  );
}

export async function ewsListMailFolders(
  config: EwsConnectionConfig,
): Promise<EwsMailFolderItem[]> {
  const xml = await callEwsSoap(
    config,
    "FindFolder",
    `<m:FindFolder Traversal="Shallow"><m:FolderShape><t:BaseShape>Default</t:BaseShape></m:FolderShape><m:ParentFolderIds><t:DistinguishedFolderId Id="msgfolderroot" /></m:ParentFolderIds></m:FindFolder>`,
  );
  return extractBlocks(xml, "Folder").flatMap((b) => {
    const ewsFolderId = extractTagAttr(b, "FolderId", "Id");
    const displayName = extractTagText(b, "DisplayName");
    const fc = extractTagText(b, "FolderClass");
    if (!ewsFolderId || !displayName || (fc && !fc.toLowerCase().startsWith("ipf.note"))) return [];
    return [
      {
        ewsFolderId,
        ewsChangeKey: extractTagAttr(b, "FolderId", "ChangeKey"),
        displayName,
        totalCount: Number(extractTagText(b, "TotalCount") || 0) || 0,
        unreadCount: Number(extractTagText(b, "UnreadCount") || 0) || 0,
      },
    ];
  });
}

export async function ewsCreateMailFolder(
  config: EwsConnectionConfig,
  displayName: string,
): Promise<{ ewsFolderId: string | null; ewsChangeKey: string | null }> {
  const xml = await callEwsSoap(
    config,
    "CreateFolder",
    `<m:CreateFolder><m:ParentFolderId><t:DistinguishedFolderId Id="msgfolderroot" /></m:ParentFolderId><m:Folders><t:Folder><t:DisplayName>${escapeXml(displayName)}</t:DisplayName></t:Folder></m:Folders></m:CreateFolder>`,
  );
  return {
    ewsFolderId: extractTagAttr(xml, "FolderId", "Id"),
    ewsChangeKey: extractTagAttr(xml, "FolderId", "ChangeKey"),
  };
}

export async function ewsRenameMailFolder(
  config: EwsConnectionConfig,
  folderId: string,
  changeKey: string | null,
  displayName: string,
): Promise<{ ewsChangeKey: string | null }> {
  const ck = changeKey ? ` ChangeKey="${escapeXml(changeKey)}"` : "";
  const xml = await callEwsSoap(
    config,
    "UpdateFolder",
    `<m:UpdateFolder><m:FolderChanges><t:FolderChange><t:FolderId Id="${escapeXml(folderId)}"${ck} /><t:Updates><t:SetFolderField><t:FieldURI FieldURI="folder:DisplayName" /><t:Folder><t:DisplayName>${escapeXml(displayName)}</t:DisplayName></t:Folder></t:SetFolderField></t:Updates></t:FolderChange></m:FolderChanges></m:UpdateFolder>`,
  );
  return { ewsChangeKey: extractTagAttr(xml, "FolderId", "ChangeKey") ?? changeKey };
}

export async function ewsDeleteMailFolder(
  config: EwsConnectionConfig,
  folderId: string,
): Promise<void> {
  await callEwsSoap(
    config,
    "DeleteFolder",
    `<m:DeleteFolder DeleteType="MoveToDeletedItems"><m:FolderIds><t:FolderId Id="${escapeXml(folderId)}" /></m:FolderIds></m:DeleteFolder>`,
  );
}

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
