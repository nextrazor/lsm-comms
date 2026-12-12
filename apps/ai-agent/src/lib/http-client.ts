import { createHash } from "node:crypto";
import https from "node:https";

const MAX_INSECURE_TLS_BYTES = 2 * 1024 * 1024;
const insecureAgent = new https.Agent({
  keepAlive: true,
  rejectUnauthorized: false,
  maxSockets: 16,
});

export function getAgentSecret(): string {
  if (process.env.PLUSHKIN_WEBHOOK_SECRET && process.env.PLUSHKIN_WEBHOOK_SECRET.length >= 16)
    return process.env.PLUSHKIN_WEBHOOK_SECRET;
  if (process.env.NODE_ENV === "production" && process.env.JWT_SECRET) {
    return createHash("sha256")
      .update(`lsm-plushkin-secret:${process.env.JWT_SECRET}`, "utf8")
      .digest("hex");
  }
  return "dev_plushkin_webhook_secret_change_me";
}

export const getApiBaseUrl = () =>
  (process.env.API_PUBLIC_URL ?? "http://localhost:4000").replace(/\/+$/, "");

export function setBoundedMapEntry<K, V>(map: Map<K, V>, key: K, value: V, maxSize = 500): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const k = map.keys().next().value;
    if (k === undefined) break;
    map.delete(k);
  }
}

export function connectorFetch(
  urlOrPath: string,
  opts: {
    method?: string;
    body?: unknown;
    bearerToken?: string | null;
    headers?: Record<string, string>;
    timeoutMs?: number;
  } = {},
): Promise<Response> {
  const url = urlOrPath.startsWith("http")
    ? urlOrPath
    : `${getApiBaseUrl()}/api/v1/connector${urlOrPath}`;
  const headers: Record<string, string> = {
    ...(opts.bearerToken
      ? { authorization: `Bearer ${opts.bearerToken}` }
      : { "x-lsm-agent-secret": getAgentSecret() }),
    ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
    ...opts.headers,
  };
  return fetch(url, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers,
    body:
      opts.body === undefined
        ? undefined
        : typeof opts.body === "string"
          ? opts.body
          : JSON.stringify(opts.body),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
  });
}

export function postConnectorQuiet(
  urlOrPath: string,
  opts: {
    method?: string;
    body?: unknown;
    bearerToken?: string | null;
    headers?: Record<string, string>;
    timeoutMs?: number;
  },
  tag: string,
): Promise<void> {
  return connectorFetch(urlOrPath, opts)
    .then((r) => {
      if (!r.ok && process.env.NODE_ENV !== "test") console.warn(`[${tag}] HTTP ${r.status}`);
    })
    .catch((err) => {
      if (process.env.NODE_ENV !== "test")
        console.warn(`[${tag}] error:`, err instanceof Error ? err.message : String(err));
    });
}

export const stripJsonFence = (s: string) => s.replace(/^```json\s*|\s*```$/gi, "").trim();

export function supervisorFetch(
  subPath: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Uint8Array;
    timeoutMs?: number;
  } = {},
): Promise<Response> {
  return fetch(`http://127.0.0.1:${Number(process.env.PLUSHKIN_PORT ?? 4150)}${subPath}`, {
    method: init.method ?? "POST",
    headers: { "x-lsm-agent-secret": getAgentSecret(), ...init.headers },
    body: init.body as RequestInit["body"],
    signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
  });
}

export async function callSupervisorLocal<T>(
  subPath: string,
  body: Record<string, unknown>,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  try {
    const res = await supervisorFetch(subPath, {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      timeoutMs,
    });
    return {
      ok: res.ok,
      status: res.status,
      data: (await res.json().catch(() => null)) as T | null,
      error: res.ok ? undefined : `Supervisor HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : "Supervisor proxy failed",
    };
  }
}

async function fetchWithOptionalInsecureTls(
  url: string,
  init: RequestInit,
  allowSelfSignedTls: boolean,
): Promise<Response> {
  if (!allowSelfSignedTls || !url.startsWith("https://")) return fetch(url, init);
  if (init.signal?.aborted)
    throw init.signal.reason instanceof Error ? init.signal.reason : new Error("Request aborted");
  return new Promise<Response>((resolve, reject) => {
    const reqHeaders: Record<string, string> = {};
    if (init.headers)
      new Headers(init.headers).forEach((v, k) => {
        reqHeaders[k] = v;
      });
    const req = https.request(
      new URL(url),
      { method: init.method ?? "GET", headers: reqHeaders, agent: insecureAgent },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (c: Buffer | string) => {
          const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
          total += buf.length;
          if (total > MAX_INSECURE_TLS_BYTES) {
            res.destroy();
            req.destroy(new Error("Response exceeded 2 MB limit"));
            return;
          }
          chunks.push(buf);
        });
        res.on("end", () => {
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              v.forEach((x) => {
                headers.append(k, x);
              });
            } else if (typeof v === "string") {
              headers.set(k, v);
            }
          }
          const status = res.statusCode ?? 500;
          resolve(
            new Response([204, 205, 304].includes(status) ? null : Buffer.concat(chunks), {
              status,
              statusText: res.statusMessage ?? "",
              headers,
            }),
          );
        });
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    const onAbort = () =>
      req.destroy(
        init.signal?.reason instanceof Error ? init.signal.reason : new Error("Request aborted"),
      );
    if (init.signal) {
      init.signal.addEventListener("abort", onAbort, { once: true });
      req.on("close", () => init.signal?.removeEventListener("abort", onAbort));
    }
    if (typeof init.body === "string" || init.body instanceof Uint8Array) req.write(init.body);
    req.end();
  });
}

export async function atlassianFetch(opts: {
  baseUrl: string;
  apiPath: string;
  authType: string;
  token: string | null;
  emailOrUsername: string;
  allowSelfSignedTls: boolean;
  init?: RequestInit;
}): Promise<Response> {
  const headers: Record<string, string> = {
    accept: "application/json",
    ...(opts.init?.body ? { "content-type": "application/json" } : {}),
    ...(opts.init?.headers as Record<string, string> | undefined),
    ...(opts.authType === "pat" && opts.token
      ? { authorization: `Bearer ${opts.token}` }
      : opts.emailOrUsername && opts.token
        ? {
            authorization: `Basic ${Buffer.from(`${opts.emailOrUsername}:${opts.token}`).toString("base64")}`,
          }
        : {}),
  };
  return fetchWithOptionalInsecureTls(
    `${opts.baseUrl.replace(/\/+$/, "")}${opts.apiPath}`,
    { ...opts.init, headers, signal: AbortSignal.timeout(15_000) },
    opts.allowSelfSignedTls,
  );
}

export const escapeQueryString = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
export const sanitizeKey = (value: string) =>
  /^[A-Za-z0-9_-]+$/.test(value.trim()) ? value.trim() : "";
