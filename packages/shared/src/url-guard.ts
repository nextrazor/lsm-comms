import type { LookupAddress } from "node:dns";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".").map(Number);
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
    ? (parts as [number, number, number, number])
    : null;
}
export function isPrivateOrReservedIpv4(ip: string): boolean {
  const o = parseIpv4Octets(ip);
  if (!o) return true;
  const [a, b] = o;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}
export function isMetadataOrLinkLocalIpv4(ip: string): boolean {
  const o = parseIpv4Octets(ip);
  return !o || (o[0] === 169 && o[1] === 254) || o[0] === 0;
}
function parseIpv6Side(side: string): number[] | null {
  if (side === "") return [];
  const parts = side.split(":");
  const out: number[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (!p) return null;
    if (p.includes(".")) {
      const o = i === parts.length - 1 ? parseIpv4Octets(p) : null;
      if (!o) return null;
      out.push((o[0] << 8) | o[1], (o[2] << 8) | o[3]);
    } else if (/^[0-9a-f]{1,4}$/i.test(p)) out.push(parseInt(p, 16));
    else return null;
  }
  return out;
}
function parseIpv6ToBigInt(ip: string): bigint | null {
  const clean = ip.trim().replace(/^\[|\]$/g, "");
  if (net.isIP(clean) !== 6) return null;
  const dbl = clean.split("::");
  if (dbl.length > 2) return null;
  const left = parseIpv6Side(dbl[0]!);
  if (!left) return null;
  let groups = left;
  if (dbl.length === 2) {
    const right = parseIpv6Side(dbl[1]!);
    if (!right || 8 - left.length - right.length < 1) return null;
    groups = [...left, ...new Array<number>(8 - left.length - right.length).fill(0), ...right];
  } else if (left.length !== 8) return null;
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(g & 0xffff), 0n);
}
function ipv4FromLow32(addr: bigint): string {
  const n = Number(addr & 0xffff_ffffn);
  return `${(n >>> 24) & 0xff}.${(n >>> 16) & 0xff}.${(n >>> 8) & 0xff}.${n & 0xff}`;
}
export function isPrivateOrReservedIpv6(ip: string): boolean {
  const a = parseIpv6ToBigInt(ip);
  if (a === null) return true;
  return (
    a === 0n ||
    a === 1n ||
    a >> 32n === 0n ||
    a >> 32n === 0xffffn ||
    a >> 64n === 0x0100_0000_0000_0000n ||
    a >> 32n === 0x0064_ff9b_0000_0000_0000_0000n ||
    a >> 80n === 0x0064_ff9b_0001n ||
    a >> 96n === 0x2001_0000n ||
    a >> 96n === 0x2001_0db8n ||
    a >> 112n === 0x2002n ||
    ((a >> 120n) & 0xfen) === 0xfcn ||
    a >> 118n === 0x3fan ||
    a >> 118n === 0x3fbn ||
    a >> 120n === 0xffn
  );
}
export function isMetadataOrLinkLocalIpv6(ip: string): boolean {
  const a = parseIpv6ToBigInt(ip);
  if (a === null || a === 0n) return true;
  if (
    a >> 32n === 0xffffn ||
    (a >> 32n === 0n && a !== 1n) ||
    a >> 32n === 0x0064_ff9b_0000_0000_0000_0000n
  ) {
    return isMetadataOrLinkLocalIpv4(ipv4FromLow32(a));
  }
  if (a >> 112n === 0x2002n) return isMetadataOrLinkLocalIpv4(ipv4FromLow32(a >> 80n));
  return (
    a >> 118n === 0x3fan || a >> 120n === 0xffn || a === 0xfd00_0ec2_0000_0000_0000_0000_0000_0254n
  );
}
const stripIp = (ip: string) => ip.trim().replace(/^\[|\]$/g, "");
export function isPrivateOrReservedIp(ip: string): boolean {
  const c = stripIp(ip);
  const v = net.isIP(c);
  return v === 4 ? isPrivateOrReservedIpv4(c) : v === 6 ? isPrivateOrReservedIpv6(c) : true;
}
export function isMetadataOrLinkLocalIp(ip: string): boolean {
  const c = stripIp(ip);
  const v = net.isIP(c);
  return v === 4 ? isMetadataOrLinkLocalIpv4(c) : v === 6 ? isMetadataOrLinkLocalIpv6(c) : true;
}
const isBlockedIp = (ip: string, allowPrivate: boolean) =>
  allowPrivate ? isMetadataOrLinkLocalIp(ip) : isPrivateOrReservedIp(ip);

const DNS_CACHE_TTL_MS = 30_000;
const DNS_CACHE_MAX_ENTRIES = 256;
const dnsCache = new Map<string, { records: LookupAddress[]; expiresAt: number }>();
const inFlightDnsLookups = new Map<string, Promise<LookupAddress[]>>();

function resolveHostRecords(
  host: string,
  lookupImpl?: (hostname: string) => Promise<LookupAddress[]>,
): Promise<LookupAddress[]> {
  const now = Date.now();
  const cached = dnsCache.get(host);
  if (cached && cached.expiresAt > now) return Promise.resolve(cached.records);
  if (cached) dnsCache.delete(host);

  const pending = inFlightDnsLookups.get(host);
  if (pending !== undefined) return pending;

  const task = (lookupImpl ? lookupImpl(host) : dns.lookup(host, { all: true, verbatim: true }))
    .then((records) => {
      if (records.length > 0) {
        if (dnsCache.size >= DNS_CACHE_MAX_ENTRIES) {
          const oldestKey = dnsCache.keys().next().value;
          if (oldestKey !== undefined) dnsCache.delete(oldestKey);
        }
        dnsCache.set(host, { records, expiresAt: Date.now() + DNS_CACHE_TTL_MS });
      }
      return records;
    })
    .finally(() => {
      inFlightDnsLookups.delete(host);
    });
  inFlightDnsLookups.set(host, task);
  return task;
}

export type OutboundUrlValidationResult =
  | { ok: true; url: URL; resolvedIp?: string; resolvedFamily?: 4 | 6 }
  | { ok: false; error: string };

export async function validateOutboundUrl(
  rawUrl: string,
  options: {
    requireHttps: boolean;
    allowPrivateNetwork: boolean;
    rejectSingleLabelHost?: boolean;
    lookupImpl?: (hostname: string) => Promise<LookupAddress[]>;
  },
): Promise<OutboundUrlValidationResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "Некорректный URL" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "URL не должен содержать учётные данные" };
  }
  if (options.requireHttps && parsed.protocol !== "https:")
    return { ok: false, error: "Разрешены только HTTPS URL" };
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
    return { ok: false, error: "Поддерживаются только протоколы HTTP/HTTPS" };
  const host = stripIp(parsed.hostname.toLowerCase()).replace(/\.+$/, "");
  if (!host) return { ok: false, error: "URL должен содержать имя хоста" };
  if (host === "metadata.google.internal" || host === "metadata.goog")
    return { ok: false, error: "Запрещённый адрес назначения" };
  const ipVer = net.isIP(host);
  if (ipVer) {
    return isBlockedIp(host, options.allowPrivateNetwork)
      ? { ok: false, error: "Запрещённый IP-адрес назначения" }
      : { ok: true, url: parsed, resolvedIp: host, resolvedFamily: ipVer === 6 ? 6 : 4 };
  }
  if (
    !options.allowPrivateNetwork &&
    (host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      (options.rejectSingleLabelHost && !host.includes(".")))
  )
    return { ok: false, error: "Локальные и внутренние адреса не допускаются" };
  try {
    const records = await resolveHostRecords(host, options.lookupImpl);
    if (records.length === 0) return { ok: false, error: "Не удалось разрешить DNS-имя хоста" };
    if (records.some((r) => isBlockedIp(r.address, options.allowPrivateNetwork)))
      return { ok: false, error: "Адрес назначения указывает на запрещённую сеть" };
    return {
      ok: true,
      url: parsed,
      resolvedIp: records[0]!.address,
      resolvedFamily: records[0]!.family === 6 ? 6 : 4,
    };
  } catch {
    if (!options.allowPrivateNetwork)
      return { ok: false, error: "Не удалось проверить адрес назначения" };
  }
  return { ok: true, url: parsed };
}

export async function validatePublicWebUrl(
  rawUrl: string,
): Promise<{ ok: true; url: URL; ip: string; family: 4 | 6 } | { ok: false; error: string }> {
  const res = await validateOutboundUrl(rawUrl, {
    requireHttps: false,
    allowPrivateNetwork: false,
    rejectSingleLabelHost: true,
  });
  if (!res.ok) return res;
  return res.resolvedIp && res.resolvedFamily
    ? { ok: true, url: res.url, ip: res.resolvedIp, family: res.resolvedFamily }
    : { ok: false, error: "Не удалось проверить DNS-запись хоста" };
}

export interface PinnedOutboundRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  requireHttps: boolean;
  allowPrivateNetwork: boolean;
  timeoutMs: number;
  maxRedirects: number;
  maxBytes: number;
  allowedContentTypes?: string[];
  stopAtHeadClose?: boolean;
  lookupImpl?: (hostname: string) => Promise<LookupAddress[]>;
}
export type PinnedOutboundRequestResult =
  | {
      ok: true;
      finalUrl: string;
      status: number;
      headers: http.IncomingHttpHeaders;
      bodyText: string;
    }
  | { ok: false; status?: number; error: string };
export type PinnedFetchOutcome =
  | { kind: "redirect"; status: number; location: string | undefined }
  | { kind: "http_error"; status: number }
  | { kind: "unsupported_type"; contentType: string }
  | { kind: "ok"; status: number; contentType: string; body: string; byteTruncated: boolean };

type LowLevelPinnedResult =
  | { kind: "redirect"; status: number; location: string | undefined }
  | { kind: "http_error"; status: number }
  | { kind: "unsupported_type"; contentType: string }
  | { kind: "transport_error"; message: string }
  | {
      kind: "ok";
      finalUrl: string;
      status: number;
      headers: http.IncomingHttpHeaders;
      contentType: string;
      bodyText: string;
      byteTruncated: boolean;
    };

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_UA = "Mozilla/5.0 (compatible; LSM-Comms-Plushkin/1.0)";

export function createPinnedDnsLookup(
  hostname: string,
  resolvedIp: string,
  resolvedFamily?: 4 | 6,
  enforceLookupHostMatch = true,
): net.LookupFunction {
  const targetHost = stripIp(hostname).toLowerCase().replace(/\.+$/, "");
  const fam: 4 | 6 = resolvedFamily ?? (net.isIP(resolvedIp) === 6 ? 6 : 4);
  return (reqHost, optsOrCb, maybeCb) => {
    const hasOpts = typeof optsOrCb === "object" && optsOrCb !== null;
    const opts = hasOpts ? optsOrCb : {};
    const cb = (hasOpts ? maybeCb : optsOrCb) as (
      err: NodeJS.ErrnoException | null,
      addr: string | LookupAddress[],
      f?: number,
    ) => void;
    if (
      enforceLookupHostMatch &&
      stripIp(reqHost).toLowerCase().replace(/\.+$/, "") !== targetHost
    ) {
      const err = new Error(`Unexpected DNS lookup for ${reqHost}`);
      return "all" in opts && opts.all ? cb(err, []) : cb(err, "", 4);
    }
    if ("all" in opts && opts.all) cb(null, [{ address: resolvedIp, family: fam }]);
    else cb(null, resolvedIp, fam);
  };
}

function executeLowLevelPinnedRequest(p: {
  url: URL;
  resolvedIp?: string;
  resolvedFamily?: 4 | 6;
  method: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs: number;
  maxBytes: number;
  allowedContentTypes?: string[];
  stopAtHeadClose?: boolean;
  any3xxRedirect?: boolean;
  enforceLookupHostMatch?: boolean;
  timeoutMessage?: string;
  abortedMessage?: string;
  closedMessage?: string;
}): Promise<LowLevelPinnedResult> {
  const isHttps = p.url.protocol === "https:";
  const hostname = stripIp(p.url.hostname);
  const headers: Record<string, string> = { ...p.headers };
  if (!Object.keys(headers).some((k) => k.toLowerCase() === "host")) headers.host = p.url.host;
  if (!Object.keys(headers).some((k) => k.toLowerCase() === "accept-encoding"))
    headers["accept-encoding"] = "identity";
  if (
    p.body !== undefined &&
    !Object.keys(headers).some((k) => k.toLowerCase() === "content-length")
  ) {
    headers["content-length"] = String(Buffer.byteLength(p.body));
  }

  const lookup = p.resolvedIp
    ? createPinnedDnsLookup(
        hostname,
        p.resolvedIp,
        p.resolvedFamily,
        p.enforceLookupHostMatch ?? true,
      )
    : undefined;

  return new Promise<LowLevelPinnedResult>((resolve) => {
    let settled = false;
    let activeRes: http.IncomingMessage | null = null;
    const finish = (o: LowLevelPinnedResult) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(o);
      }
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (activeRes && !activeRes.destroyed) activeRes.destroy();
      if (!req.destroyed) req.destroy();
      resolve({ kind: "transport_error", message });
    };
    const reqOpts: https.RequestOptions = {
      protocol: p.url.protocol,
      hostname,
      port: p.url.port ? Number(p.url.port) : isHttps ? 443 : 80,
      method: p.method,
      path: `${p.url.pathname}${p.url.search}` || "/",
      headers,
      agent: false,
      ...(lookup ? { lookup } : {}),
      ...(isHttps && !net.isIP(hostname) ? { servername: hostname } : {}),
    };
    const req = isHttps ? https.request(reqOpts, onResponse) : http.request(reqOpts, onResponse);
    const timer = setTimeout(
      () => fail(p.timeoutMessage ?? "Request timeout"),
      Math.max(1, p.timeoutMs),
    );
    timer.unref?.();
    req.on("error", (err) => fail(err instanceof Error ? err.message : String(err)));

    function onResponse(res: http.IncomingMessage): void {
      activeRes = res;
      const status = res.statusCode ?? 0;
      const rejectRes = (o: LowLevelPinnedResult) => {
        res.resume();
        res.destroy();
        finish(o);
      };
      if (p.any3xxRedirect ? status >= 300 && status < 400 : REDIRECT_CODES.has(status)) {
        const loc = res.headers.location;
        rejectRes({ kind: "redirect", status, location: Array.isArray(loc) ? loc[0] : loc });
        return;
      }
      if (status < 200 || status >= 300) {
        rejectRes({ kind: "http_error", status });
        return;
      }
      const rawCt = res.headers["content-type"];
      const contentType = ((Array.isArray(rawCt) ? rawCt[0] : rawCt) || "").toLowerCase();
      if (
        p.allowedContentTypes?.length &&
        !p.allowedContentTypes.some((a) => (contentType || "text/plain").includes(a.toLowerCase()))
      ) {
        rejectRes({ kind: "unsupported_type", contentType });
        return;
      }
      const ok = (bodyText: string, byteTruncated: boolean): LowLevelPinnedResult => ({
        kind: "ok",
        finalUrl: p.url.toString(),
        status,
        headers: res.headers,
        contentType: contentType || "text/plain",
        bodyText,
        byteTruncated,
      });
      if (p.maxBytes <= 0) {
        rejectRes(ok("", false));
        return;
      }
      const decoder = new TextDecoder("utf-8", { fatal: false });
      let total = 0;
      let acc = "";
      res.on("data", (chunk: Buffer | string) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const hit = buf.length > p.maxBytes - total;
        const slice = hit ? buf.subarray(0, Math.max(0, p.maxBytes - total)) : buf;
        if (slice.length > 0) {
          total += slice.length;
          acc += decoder.decode(slice, { stream: true });
        }
        if ((p.stopAtHeadClose && /<\/head>/i.test(acc)) || hit || total >= p.maxBytes) {
          finish(ok(acc + decoder.decode(), hit));
          res.destroy();
          req.destroy();
        }
      });
      res.on("end", () => {
        if (!settled) finish(ok(acc + decoder.decode(), false));
      });
      res.on("aborted", () => fail(p.abortedMessage ?? "Connection aborted by remote server"));
      res.on("error", (err) => fail(err instanceof Error ? err.message : String(err)));
      res.on("close", () => {
        if (!settled) fail(p.closedMessage ?? "Connection closed before response ended");
      });
    }
    if (p.body !== undefined) req.write(p.body);
    req.end();
  });
}

const POST_TO_GET_STRIP_HEADERS = new Set(["content-type", "content-length"]);
const CROSS_ORIGIN_STRIP_HEADERS = new Set([
  "authorization",
  "cookie",
  "proxy-authorization",
  "x-api-key",
  "x-lsm-bot-signature",
  "x-lsm-bot-timestamp",
]);

function stripHeadersCaseInsensitive(
  source: Record<string, string>,
  toRemove: ReadonlySet<string>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!toRemove.has(key.toLowerCase())) next[key] = value;
  }
  return next;
}

export async function pinnedOutboundRequest(
  rawUrl: string,
  options: PinnedOutboundRequestOptions,
): Promise<PinnedOutboundRequestResult> {
  const deadline = Date.now() + Math.max(1, options.timeoutMs);
  let url = rawUrl;
  let method = (options.method ?? "GET").toUpperCase();
  let headers: Record<string, string> = options.headers ? { ...options.headers } : {};
  let body = options.body;
  for (let hop = 0; hop <= options.maxRedirects; hop += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ok: false, error: "Request timeout" };
    const check = await validateOutboundUrl(url, {
      requireHttps: options.requireHttps,
      allowPrivateNetwork: options.allowPrivateNetwork,
      lookupImpl: options.lookupImpl,
    });
    if (!check.ok) return { ok: false, error: check.error };
    const r = await executeLowLevelPinnedRequest({
      url: check.url,
      resolvedIp: check.resolvedIp,
      resolvedFamily: check.resolvedFamily,
      method,
      headers,
      body,
      timeoutMs: remaining,
      maxBytes: options.maxBytes,
      allowedContentTypes: options.allowedContentTypes,
      stopAtHeadClose: options.stopAtHeadClose,
    });
    if (r.kind === "redirect") {
      if (!r.location)
        return {
          ok: false,
          status: r.status,
          error: `Redirect HTTP ${r.status} without Location header`,
        };
      if (hop >= options.maxRedirects)
        return { ok: false, status: r.status, error: "Too many redirects" };
      let nextParsed: URL;
      try {
        nextParsed = new URL(r.location, check.url);
        url = nextParsed.toString();
      } catch {
        return { ok: false, status: r.status, error: "Invalid redirect Location URL" };
      }
      if (method === "POST" && (r.status === 301 || r.status === 302 || r.status === 303)) {
        method = "GET";
        body = undefined;
        headers = stripHeadersCaseInsensitive(headers, POST_TO_GET_STRIP_HEADERS);
      }
      if (nextParsed.origin !== check.url.origin) {
        headers = stripHeadersCaseInsensitive(headers, CROSS_ORIGIN_STRIP_HEADERS);
      }
      continue;
    }
    if (r.kind === "http_error") return { ok: false, status: r.status, error: `HTTP ${r.status}` };
    if (r.kind === "unsupported_type")
      return { ok: false, error: `Unsupported content-type: ${r.contentType || "unknown"}` };
    if (r.kind === "transport_error") return { ok: false, error: r.message };
    return {
      ok: true,
      finalUrl: r.finalUrl,
      status: r.status,
      headers: r.headers,
      bodyText: r.bodyText,
    };
  }
  return { ok: false, error: "Too many redirects" };
}

export async function fetchPinnedUrlOnce(params: {
  url: URL;
  ip: string;
  family: 4 | 6;
  timeoutMs: number;
  maxBytes: number;
  headers?: Record<string, string>;
  allowedContentTypes?: string[];
}): Promise<PinnedFetchOutcome> {
  const r = await executeLowLevelPinnedRequest({
    url: params.url,
    resolvedIp: params.ip,
    resolvedFamily: params.family,
    method: "GET",
    headers: {
      "user-agent": DEFAULT_UA,
      accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5",
      "accept-language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
      ...params.headers,
    },
    timeoutMs: params.timeoutMs,
    maxBytes: params.maxBytes,
    allowedContentTypes: params.allowedContentTypes ?? ["text/", "json", "xml", "xhtml"],
    any3xxRedirect: true,
    enforceLookupHostMatch: false,
    timeoutMessage: "Превышено время ожидания загрузки страницы",
    abortedMessage: "Соединение разорвано сервером",
    closedMessage: "Соединение закрыто до завершения ответа",
  });
  if (r.kind === "transport_error") throw new Error(r.message);
  return r.kind === "ok"
    ? {
        kind: "ok",
        status: r.status,
        contentType: r.contentType,
        body: r.bodyText,
        byteTruncated: r.byteTruncated,
      }
    : r;
}
