import type { LookupAddress } from "node:dns";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return parts as [number, number, number, number];
}

export function isPrivateOrReservedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return a >= 224; // multicast / reserved
}

export function isMetadataOrLinkLocalIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true; // fail closed
  const [a, b] = octets;
  return (a === 169 && b === 254) || a === 0;
}

function parseIpv6Side(side: string): number[] | null {
  if (side === "") return [];
  const parts = side.split(":");
  const hextets: number[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (!part) return null;
    if (part.includes(".")) {
      if (i !== parts.length - 1) return null;
      const octets = parseIpv4Octets(part);
      if (!octets) return null;
      const [a, b, c, d] = octets;
      hextets.push((a << 8) | b, (c << 8) | d);
    } else {
      if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
      hextets.push(parseInt(part, 16));
    }
  }
  return hextets;
}

function parseIpv6ToBigInt(ip: string): bigint | null {
  const clean = ip.trim().replace(/^\[|\]$/g, "");
  if (net.isIP(clean) !== 6) return null;
  const dblParts = clean.split("::");
  if (dblParts.length > 2) return null;

  const left = parseIpv6Side(dblParts[0]!);
  if (!left) return null;

  let groups: number[];
  if (dblParts.length === 2) {
    const right = parseIpv6Side(dblParts[1]!);
    if (!right) return null;
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  let addr = 0n;
  for (const g of groups) {
    addr = (addr << 16n) | BigInt(g & 0xffff);
  }
  return addr;
}

function ipv4FromLow32(addr: bigint): string {
  const n = Number(addr & 0xffff_ffffn);
  return `${(n >>> 24) & 0xff}.${(n >>> 16) & 0xff}.${(n >>> 8) & 0xff}.${n & 0xff}`;
}

export function isPrivateOrReservedIpv6(ip: string): boolean {
  const addr = parseIpv6ToBigInt(ip);
  if (addr === null) return true; // fail closed

  if (addr === 0n || addr === 1n) return true; // :: and ::1
  if (addr >> 32n === 0n) return true; // IPv4-compatible ::/96
  if (addr >> 32n === 0xffffn) return true; // IPv4-mapped ::ffff:0:0/96
  if (addr >> 64n === 0x0100_0000_0000_0000n) return true; // discard 100::/64
  if (addr >> 32n === 0x0064_ff9b_0000_0000_0000_0000n) return true; // NAT64 64:ff9b::/96
  if (addr >> 80n === 0x0064_ff9b_0001n) return true; // NAT64 local 64:ff9b:1::/48
  if (addr >> 96n === 0x2001_0000n) return true; // Teredo 2001::/32
  if (addr >> 96n === 0x2001_0db8n) return true; // documentation 2001:db8::/32
  if (addr >> 112n === 0x2002n) return true; // 6to4 2002::/16
  if (((addr >> 120n) & 0xfen) === 0xfcn) return true; // ULA fc00::/7
  if (addr >> 118n === 0x3fan) return true; // link-local fe80::/10
  if (addr >> 118n === 0x3fbn) return true; // site-local fec0::/10
  return addr >> 120n === 0xffn; // multicast ff00::/8
}

export function isMetadataOrLinkLocalIpv6(ip: string): boolean {
  const addr = parseIpv6ToBigInt(ip);
  if (addr === null || addr === 0n) return true;
  if (addr >> 32n === 0xffffn) return isMetadataOrLinkLocalIpv4(ipv4FromLow32(addr));
  if (addr >> 32n === 0n && addr !== 1n) return isMetadataOrLinkLocalIpv4(ipv4FromLow32(addr));
  if (addr >> 32n === 0x0064_ff9b_0000_0000_0000_0000n) {
    return isMetadataOrLinkLocalIpv4(ipv4FromLow32(addr));
  }
  if (addr >> 112n === 0x2002n) return isMetadataOrLinkLocalIpv4(ipv4FromLow32(addr >> 80n));
  if (addr >> 118n === 0x3fan || addr >> 120n === 0xffn) return true;
  return addr === 0xfd00_0ec2_0000_0000_0000_0000_0000_0254n; // AWS IMDS IPv6
}

function checkIpByVersion(
  ip: string,
  v4Fn: (clean: string) => boolean,
  v6Fn: (clean: string) => boolean,
): boolean {
  const clean = ip.trim().replace(/^\[|\]$/g, "");
  const ver = net.isIP(clean);
  if (ver === 4) return v4Fn(clean);
  if (ver === 6) return v6Fn(clean);
  return true;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  return checkIpByVersion(ip, isPrivateOrReservedIpv4, isPrivateOrReservedIpv6);
}

export function isMetadataOrLinkLocalIp(ip: string): boolean {
  return checkIpByVersion(ip, isMetadataOrLinkLocalIpv4, isMetadataOrLinkLocalIpv6);
}

function isBlockedIp(ip: string, allowPrivateNetwork: boolean): boolean {
  return allowPrivateNetwork ? isMetadataOrLinkLocalIp(ip) : isPrivateOrReservedIp(ip);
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
  },
): Promise<OutboundUrlValidationResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "Некорректный URL" };
  }

  if (options.requireHttps && parsed.protocol !== "https:") {
    return { ok: false, error: "Разрешены только HTTPS URL" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Поддерживаются только протоколы HTTP/HTTPS" };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host) {
    return { ok: false, error: "URL должен содержать имя хоста" };
  }
  if (host === "metadata.google.internal" || host === "metadata.goog") {
    return { ok: false, error: "Запрещённый адрес назначения" };
  }

  const ipVer = net.isIP(host);
  if (ipVer) {
    if (isBlockedIp(host, options.allowPrivateNetwork)) {
      return { ok: false, error: "Запрещённый IP-адрес назначения" };
    }
    return { ok: true, url: parsed, resolvedIp: host, resolvedFamily: ipVer === 6 ? 6 : 4 };
  }

  if (
    !options.allowPrivateNetwork &&
    (host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      (options.rejectSingleLabelHost && !host.includes(".")))
  ) {
    return { ok: false, error: "Локальные и внутренние адреса не допускаются" };
  }

  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (records.length === 0) {
      return { ok: false, error: "Не удалось разрешить DNS-имя хоста" };
    }
    for (const rec of records) {
      if (isBlockedIp(rec.address, options.allowPrivateNetwork)) {
        return { ok: false, error: "Адрес назначения указывает на запрещённую сеть" };
      }
    }
    const chosen = records[0]!;
    return {
      ok: true,
      url: parsed,
      resolvedIp: chosen.address,
      resolvedFamily: chosen.family === 6 ? 6 : 4,
    };
  } catch {
    // Allow unresolvable internal service hostnames only when private network is allowed
    if (!options.allowPrivateNetwork) {
      return { ok: false, error: "Не удалось проверить адрес назначения" };
    }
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
  if (!res.resolvedIp || !res.resolvedFamily) {
    return { ok: false, error: "Не удалось проверить DNS-запись хоста" };
  }
  return { ok: true, url: res.url, ip: res.resolvedIp, family: res.resolvedFamily };
}

export interface PinnedOutboundRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  requireHttps: boolean;
  allowPrivateNetwork: boolean;
  timeoutMs: number;
  maxRedirects: number;
  maxBytes: number;
  allowedContentTypes?: string[];
  stopAtHeadClose?: boolean;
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

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_FETCH_USER_AGENT = "Mozilla/5.0 (compatible; LSM-Comms-Plushkin/1.0)";

function executeLowLevelPinnedRequest(params: {
  url: URL;
  resolvedIp?: string;
  resolvedFamily?: 4 | 6;
  method: string;
  headers?: Record<string, string>;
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
  const {
    url,
    resolvedIp,
    resolvedFamily,
    method,
    headers,
    timeoutMs,
    maxBytes,
    allowedContentTypes,
    stopAtHeadClose,
    any3xxRedirect = false,
    enforceLookupHostMatch = true,
    timeoutMessage = "Request timeout",
    abortedMessage = "Connection aborted by remote server",
    closedMessage = "Connection closed before response ended",
  } = params;

  const isHttps = url.protocol === "https:";
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const normalizedTargetHost = hostname.toLowerCase().replace(/\.+$/, "");
  const port = url.port ? Number(url.port) : isHttps ? 443 : 80;
  const requestPath = `${url.pathname}${url.search}` || "/";

  const requestHeaders: Record<string, string> = {};
  let hasHost = false;
  let hasAcceptEncoding = false;
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      const lower = k.toLowerCase();
      if (lower === "host") hasHost = true;
      if (lower === "accept-encoding") hasAcceptEncoding = true;
      requestHeaders[k] = v;
    }
  }
  if (!hasHost) requestHeaders.host = url.host;
  if (!hasAcceptEncoding) requestHeaders["accept-encoding"] = "identity";

  let lookup: net.LookupFunction | undefined;
  if (resolvedIp) {
    const pinnedIp = resolvedIp;
    const pinnedFamily: 4 | 6 = resolvedFamily ?? (net.isIP(pinnedIp) === 6 ? 6 : 4);
    lookup = (reqHost, optsOrCb, maybeCb) => {
      const hasOpts = typeof optsOrCb === "object" && optsOrCb !== null;
      const opts = hasOpts ? optsOrCb : {};
      const cb = (hasOpts ? maybeCb : optsOrCb) as (
        err: NodeJS.ErrnoException | null,
        address: string | LookupAddress[],
        family?: number,
      ) => void;
      if (enforceLookupHostMatch) {
        const normalizedReq = reqHost.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
        if (normalizedReq !== normalizedTargetHost) {
          const err = new Error(`Unexpected DNS lookup for ${reqHost}`);
          if ("all" in opts && opts.all) cb(err, []);
          else cb(err, "", 4);
          return;
        }
      }
      if ("all" in opts && opts.all) cb(null, [{ address: pinnedIp, family: pinnedFamily }]);
      else cb(null, pinnedIp, pinnedFamily);
    };
  }

  return new Promise<LowLevelPinnedResult>((resolve) => {
    let settled = false;
    let activeRes: http.IncomingMessage | null = null;

    const finish = (outcome: LowLevelPinnedResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };

    const failAndCleanup = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (activeRes && !activeRes.destroyed) activeRes.destroy();
      if (!req.destroyed) req.destroy();
      resolve({ kind: "transport_error", message });
    };

    const requestOptions: https.RequestOptions = {
      protocol: url.protocol,
      hostname,
      port,
      method,
      path: requestPath,
      headers: requestHeaders,
      agent: false,
      ...(lookup ? { lookup } : {}),
      ...(isHttps && !net.isIP(hostname) ? { servername: hostname } : {}),
    };

    const req = isHttps
      ? https.request(requestOptions, onResponse)
      : http.request(requestOptions, onResponse);

    const timer = setTimeout(() => failAndCleanup(timeoutMessage), Math.max(1, timeoutMs));
    timer.unref?.();

    req.on("error", (err) => failAndCleanup(err instanceof Error ? err.message : String(err)));

    function onResponse(res: http.IncomingMessage): void {
      activeRes = res;
      const status = res.statusCode ?? 0;
      const isRedirect = any3xxRedirect
        ? status >= 300 && status < 400
        : REDIRECT_STATUS_CODES.has(status);

      if (isRedirect) {
        const rawLoc = res.headers.location;
        const location = Array.isArray(rawLoc) ? rawLoc[0] : rawLoc;
        res.resume();
        res.destroy();
        finish({ kind: "redirect", status, location });
        return;
      }

      if (status < 200 || status >= 300) {
        res.resume();
        res.destroy();
        finish({ kind: "http_error", status });
        return;
      }

      const rawCt = res.headers["content-type"];
      const contentType = ((Array.isArray(rawCt) ? rawCt[0] : rawCt) || "").toLowerCase();
      if (allowedContentTypes && allowedContentTypes.length > 0) {
        const ctForCheck = contentType || "text/plain";
        if (!allowedContentTypes.some((allowed) => ctForCheck.includes(allowed.toLowerCase()))) {
          res.resume();
          res.destroy();
          finish({ kind: "unsupported_type", contentType });
          return;
        }
      }

      if (maxBytes <= 0) {
        res.resume();
        res.destroy();
        finish({
          kind: "ok",
          finalUrl: url.toString(),
          status,
          headers: res.headers,
          contentType: contentType || "text/plain",
          bodyText: "",
          byteTruncated: false,
        });
        return;
      }

      const decoder = new TextDecoder("utf-8", { fatal: false });
      let totalBytes = 0;
      let accumulated = "";

      res.on("data", (chunk: Buffer | string) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = maxBytes - totalBytes;
        const hitByteLimit = buf.length > remaining;
        const slice = hitByteLimit ? buf.subarray(0, Math.max(0, remaining)) : buf;
        if (slice.length > 0) {
          totalBytes += slice.length;
          accumulated += decoder.decode(slice, { stream: true });
        }
        const hitHeadClose = Boolean(stopAtHeadClose && /<\/head>/i.test(accumulated));
        if (hitHeadClose || hitByteLimit || totalBytes >= maxBytes) {
          accumulated += decoder.decode();
          finish({
            kind: "ok",
            finalUrl: url.toString(),
            status,
            headers: res.headers,
            contentType: contentType || "text/plain",
            bodyText: accumulated,
            byteTruncated: hitByteLimit,
          });
          res.destroy();
          req.destroy();
        }
      });

      res.on("end", () => {
        if (settled) return;
        accumulated += decoder.decode();
        finish({
          kind: "ok",
          finalUrl: url.toString(),
          status,
          headers: res.headers,
          contentType: contentType || "text/plain",
          bodyText: accumulated,
          byteTruncated: false,
        });
      });

      res.on("aborted", () => failAndCleanup(abortedMessage));
      res.on("error", (err) => failAndCleanup(err instanceof Error ? err.message : String(err)));
      res.on("close", () => {
        if (!settled) failAndCleanup(closedMessage);
      });
    }

    req.end();
  });
}

/**
 * Performs an SSRF-validated outbound HTTP/HTTPS request with DNS pinning on every hop
 * (including manual redirect hops) and a single shared deadline across all redirects.
 */
export async function pinnedOutboundRequest(
  rawUrl: string,
  options: PinnedOutboundRequestOptions,
): Promise<PinnedOutboundRequestResult> {
  const deadlineMs = Date.now() + Math.max(1, options.timeoutMs);
  let currentUrl = rawUrl;
  let currentMethod = (options.method ?? "GET").toUpperCase();

  for (let hop = 0; hop <= options.maxRedirects; hop += 1) {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) return { ok: false, error: "Request timeout" };

    const check = await validateOutboundUrl(currentUrl, {
      requireHttps: options.requireHttps,
      allowPrivateNetwork: options.allowPrivateNetwork,
    });
    if (!check.ok) return { ok: false, error: check.error };

    const hopOutcome = await executeLowLevelPinnedRequest({
      url: check.url,
      resolvedIp: check.resolvedIp,
      resolvedFamily: check.resolvedFamily,
      method: currentMethod,
      headers: options.headers,
      timeoutMs: remainingMs,
      maxBytes: options.maxBytes,
      allowedContentTypes: options.allowedContentTypes,
      stopAtHeadClose: options.stopAtHeadClose,
    });

    if (hopOutcome.kind === "redirect") {
      if (!hopOutcome.location) {
        return {
          ok: false,
          status: hopOutcome.status,
          error: `Redirect HTTP ${hopOutcome.status} without Location header`,
        };
      }
      if (hop >= options.maxRedirects) {
        return { ok: false, status: hopOutcome.status, error: "Too many redirects" };
      }
      try {
        currentUrl = new URL(hopOutcome.location, check.url).toString();
      } catch {
        return { ok: false, status: hopOutcome.status, error: "Invalid redirect Location URL" };
      }
      if (
        currentMethod === "POST" &&
        (hopOutcome.status === 301 || hopOutcome.status === 302 || hopOutcome.status === 303)
      ) {
        currentMethod = "GET";
      }
      continue;
    }

    if (hopOutcome.kind === "http_error") {
      return { ok: false, status: hopOutcome.status, error: `HTTP ${hopOutcome.status}` };
    }
    if (hopOutcome.kind === "unsupported_type") {
      return {
        ok: false,
        error: `Unsupported content-type: ${hopOutcome.contentType || "unknown"}`,
      };
    }
    if (hopOutcome.kind === "transport_error") {
      return { ok: false, error: hopOutcome.message };
    }

    return {
      ok: true,
      finalUrl: hopOutcome.finalUrl,
      status: hopOutcome.status,
      headers: hopOutcome.headers,
      bodyText: hopOutcome.bodyText,
    };
  }

  return { ok: false, error: "Too many redirects" };
}

/**
 * Single-hop DNS-pinned GET helper for web tools (throws on transport/timeout errors,
 * returns structured redirect / http_error / unsupported_type / ok outcomes).
 */
export async function fetchPinnedUrlOnce(params: {
  url: URL;
  ip: string;
  family: 4 | 6;
  timeoutMs: number;
  maxBytes: number;
  headers?: Record<string, string>;
  allowedContentTypes?: string[];
}): Promise<PinnedFetchOutcome> {
  const res = await executeLowLevelPinnedRequest({
    url: params.url,
    resolvedIp: params.ip,
    resolvedFamily: params.family,
    method: "GET",
    headers: {
      "user-agent": DEFAULT_FETCH_USER_AGENT,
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

  if (res.kind === "transport_error") {
    throw new Error(res.message);
  }
  if (res.kind === "redirect" || res.kind === "http_error" || res.kind === "unsupported_type") {
    return res;
  }
  return {
    kind: "ok",
    status: res.status,
    contentType: res.contentType,
    body: res.bodyText,
    byteTruncated: res.byteTruncated,
  };
}
