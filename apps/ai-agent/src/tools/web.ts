import dns from "node:dns/promises";
import net from "node:net";
import type { AiAgentRuntimeConfigDTO, WebSearchProvider } from "@lsm/shared";

const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 LSMComms-Plushkin/1.0";
const DEFAULT_SEARCH_TIMEOUT_MS = 10_000;
const DEFAULT_FETCH_TIMEOUT_MS = 12_000;
const MAX_FETCH_BYTES = 1_500_000;
const MAX_REDIRECTS = 5;

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  source?: string;
}

export interface WebSearchToolResult {
  ok: boolean;
  summary: string;
  provider?: string;
  query?: string;
  answer?: string;
  results?: WebSearchResultItem[];
  url?: string;
  error?: string;
  [k: string]: unknown;
}

export interface WebFetchToolResult {
  ok: boolean;
  summary: string;
  url?: string;
  title?: string;
  contentType?: string;
  content?: string;
  truncated?: boolean;
  error?: string;
  [k: string]: unknown;
}

export interface WebWeatherDayForecast {
  date: string;
  condition: string;
  tempMinC: number | null;
  tempMaxC: number | null;
  precipitationMm: number | null;
  precipitationProbabilityPct: number | null;
  windMaxKmh: number | null;
}

export interface WebWeatherToolResult {
  ok: boolean;
  summary: string;
  location?: string;
  timezone?: string;
  current?: {
    temperatureC: number | null;
    apparentTemperatureC: number | null;
    humidityPct: number | null;
    windKmh: number | null;
    condition: string;
    observedAt: string | null;
  };
  daily?: WebWeatherDayForecast[];
  url?: string;
  error?: string;
  [k: string]: unknown;
}

// --- SSRF protection for public web fetches ---

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv4MappedIpv6(suffix: string): string | null {
  if (net.isIP(suffix) === 4) return suffix;
  const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(suffix);
  if (!m) return null;
  const hi = parseInt(m[1]!, 16);
  const lo = parseInt(m[2]!, 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  if (lower.startsWith("::ffff:")) {
    const mapped = parseIpv4MappedIpv6(lower.slice("::ffff:".length));
    return mapped ? isPrivateOrReservedIpv4(mapped) : true;
  }
  if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
    return true;
  }
  return false;
}

function isPrivateIp(ip: string): boolean {
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateOrReservedIpv4(ip);
  if (ver === 6) return isPrivateOrReservedIpv6(ip);
  return true;
}

export async function validatePublicWebUrl(
  rawUrl: string,
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "Некорректный URL" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Поддерживаются только протоколы HTTP и HTTPS" };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) {
    return { ok: false, error: "URL должен содержать имя хоста" };
  }

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal" ||
    host === "metadata.goog" ||
    !host.includes(".")
  ) {
    return { ok: false, error: "Внутренние и локальные адреса запрещены" };
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      return { ok: false, error: "Приватные и служебные IP-адреса запрещены" };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (records.length === 0) {
      return { ok: false, error: "Не удалось разрешить DNS-имя хоста" };
    }
    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        return { ok: false, error: "Адрес указывает на внутреннюю или запрещённую сеть" };
      }
    }
  } catch {
    return { ok: false, error: "Не удалось проверить DNS-запись хоста" };
  }

  return { ok: true, url: parsed };
}

// --- HTML cleaning & parsing helpers ---

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&laquo;/gi, "«")
    .replace(/&raquo;/gi, "»")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

export function stripHtmlTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function extractReadableTextFromHtml(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripHtmlTags(titleMatch[1] ?? "") : "";

  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|template|head)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote|pre)>/gi, "\n")
    .replace(/<(td|th)[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, " ");

  const text = decodeHtmlEntities(cleaned)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { title, text };
}

function unwrapDuckDuckGoUrl(rawHref: string): string {
  const decodedHref = decodeHtmlEntities(rawHref.trim());
  const normalized = decodedHref.startsWith("//") ? `https:${decodedHref}` : decodedHref;
  try {
    const u = new URL(normalized);
    if (u.hostname.endsWith("duckduckgo.com") && u.pathname.startsWith("/l/")) {
      const uddg = u.searchParams.get("uddg");
      if (uddg && /^https?:\/\//i.test(uddg)) {
        return uddg;
      }
    }
    return normalized;
  } catch {
    return normalized;
  }
}

export function parseDuckDuckGoHtml(html: string, maxResults: number): WebSearchResultItem[] {
  const items: WebSearchResultItem[] = [];
  const blocks = html.split(/class="result\s+results_links/i).slice(1);

  if (blocks.length > 0) {
    for (const block of blocks) {
      if (items.length >= maxResults) break;
      const linkMatch = block.match(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!linkMatch) continue;
      const url = unwrapDuckDuckGoUrl(linkMatch[1] ?? "");
      const title = stripHtmlTags(linkMatch[2] ?? "");
      if (!url || !title || !/^https?:\/\//i.test(url)) continue;

      const snippetMatch = block.match(
        /<(?:a|div|span)[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i,
      );
      const snippet = snippetMatch ? stripHtmlTags(snippetMatch[1] ?? "") : "";
      items.push({ title, url, snippet, source: "duckduckgo" });
    }
    return items;
  }

  // Fallback regex pairing if DDG slightly tweaks wrapper classes
  const links = [...html.matchAll(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets = [
    ...html.matchAll(/<(?:a|div|span)[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/gi),
  ];
  for (let i = 0; i < links.length && items.length < maxResults; i++) {
    const url = unwrapDuckDuckGoUrl(links[i]?.[1] ?? "");
    const title = stripHtmlTags(links[i]?.[2] ?? "");
    if (!url || !title || !/^https?:\/\//i.test(url)) continue;
    const snippet = snippets[i] ? stripHtmlTags(snippets[i]?.[1] ?? "") : "";
    items.push({ title, url, snippet, source: "duckduckgo" });
  }
  return items;
}

// --- Search providers ---

async function searchWithSearxng(
  cfg: AiAgentRuntimeConfigDTO,
  query: string,
  maxResults: number,
  timeRange?: string,
  language?: string,
): Promise<WebSearchToolResult> {
  const baseUrl = (cfg.webSearchBaseUrl || "").trim().replace(/\/+$/, "");
  if (!baseUrl) {
    return { ok: false, summary: "SearXNG Base URL не задан", error: "Missing SearXNG URL" };
  }

  const params = new URLSearchParams({
    q: query,
    format: "json",
    language: language || "ru-RU",
  });
  if (timeRange && ["day", "week", "month", "year"].includes(timeRange)) {
    params.set("time_range", timeRange);
  }

  const headers: Record<string, string> = {
    accept: "application/json",
    "user-agent": USER_AGENT,
  };
  if (cfg.webSearchApiKey) {
    headers.authorization = `Bearer ${cfg.webSearchApiKey}`;
  }

  const res = await fetch(`${baseUrl}/search?${params.toString()}`, {
    headers,
    signal: AbortSignal.timeout(DEFAULT_SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    return {
      ok: false,
      summary: `SearXNG вернул ошибку HTTP ${res.status}`,
      error: txt.slice(0, 200) || `HTTP ${res.status}`,
    };
  }

  const data = (await res.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string; engine?: string }>;
    answers?: string[];
  };

  const results: WebSearchResultItem[] = (data.results ?? [])
    .filter((r) => r.url && r.title)
    .slice(0, maxResults)
    .map((r) => ({
      title: String(r.title ?? "").trim(),
      url: String(r.url ?? "").trim(),
      snippet: String(r.content ?? "").trim().slice(0, 400),
      source: r.engine || "searxng",
    }));

  const answer = Array.isArray(data.answers) && data.answers.length > 0 ? data.answers[0] : undefined;

  return {
    ok: true,
    provider: "searxng",
    query,
    answer,
    results,
    url: results[0]?.url,
    summary:
      results.length > 0
        ? `Найдено ${results.length} результатов через SearXNG по запросу «${query}»`
        : `По запросу «${query}» в SearXNG ничего не найдено`,
  };
}

async function searchWithTavily(
  cfg: AiAgentRuntimeConfigDTO,
  query: string,
  maxResults: number,
  timeRange?: string,
): Promise<WebSearchToolResult> {
  if (!cfg.webSearchApiKey) {
    return { ok: false, summary: "Tavily API Key не задан", error: "Missing Tavily API key" };
  }

  const body: Record<string, unknown> = {
    api_key: cfg.webSearchApiKey,
    query,
    max_results: maxResults,
    include_answer: true,
    search_depth: "basic",
  };
  if (timeRange && ["day", "week", "month", "year"].includes(timeRange)) {
    body.time_range = timeRange;
  }

  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(DEFAULT_SEARCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    return {
      ok: false,
      summary: `Tavily вернул ошибку HTTP ${res.status}`,
      error: txt.slice(0, 200) || `HTTP ${res.status}`,
    };
  }

  const data = (await res.json()) as {
    answer?: string;
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };

  const results: WebSearchResultItem[] = (data.results ?? [])
    .filter((r) => r.url && r.title)
    .slice(0, maxResults)
    .map((r) => ({
      title: String(r.title ?? "").trim(),
      url: String(r.url ?? "").trim(),
      snippet: String(r.content ?? "").trim().slice(0, 500),
      source: "tavily",
    }));

  return {
    ok: true,
    provider: "tavily",
    query,
    answer: data.answer?.trim() || undefined,
    results,
    url: results[0]?.url,
    summary:
      results.length > 0
        ? `Найдено ${results.length} результатов через Tavily по запросу «${query}»`
        : `По запросу «${query}» в Tavily ничего не найдено`,
  };
}

async function searchWithBrave(
  cfg: AiAgentRuntimeConfigDTO,
  query: string,
  maxResults: number,
  timeRange?: string,
  language?: string,
): Promise<WebSearchToolResult> {
  if (!cfg.webSearchApiKey) {
    return { ok: false, summary: "Brave Search API Key не задан", error: "Missing Brave API key" };
  }

  const params = new URLSearchParams({
    q: query,
    count: String(maxResults),
  });
  const freshnessMap: Record<string, string> = {
    day: "pd",
    week: "pw",
    month: "pm",
    year: "py",
  };
  if (timeRange && freshnessMap[timeRange]) {
    params.set("freshness", freshnessMap[timeRange]!);
  }
  if (language) {
    const shortLang = language.split(/[-_]/)[0]?.toLowerCase();
    if (shortLang && /^[a-z]{2}$/.test(shortLang)) {
      params.set("search_lang", shortLang);
    }
  }

  const res = await fetch(`https://api.search.brave.com/res/v1/web/search?${params.toString()}`, {
    headers: {
      accept: "application/json",
      "x-subscription-token": cfg.webSearchApiKey,
    },
    signal: AbortSignal.timeout(DEFAULT_SEARCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    return {
      ok: false,
      summary: `Brave Search вернул ошибку HTTP ${res.status}`,
      error: txt.slice(0, 200) || `HTTP ${res.status}`,
    };
  }

  const data = (await res.json()) as {
    web?: {
      results?: Array<{ title?: string; url?: string; description?: string }>;
    };
  };

  const results: WebSearchResultItem[] = (data.web?.results ?? [])
    .filter((r) => r.url && r.title)
    .slice(0, maxResults)
    .map((r) => ({
      title: String(r.title ?? "").trim(),
      url: String(r.url ?? "").trim(),
      snippet: stripHtmlTags(String(r.description ?? "")).slice(0, 450),
      source: "brave",
    }));

  return {
    ok: true,
    provider: "brave",
    query,
    results,
    url: results[0]?.url,
    summary:
      results.length > 0
        ? `Найдено ${results.length} результатов через Brave Search по запросу «${query}»`
        : `По запросу «${query}» в Brave Search ничего не найдено`,
  };
}

async function searchWithWikipediaFallback(
  query: string,
  maxResults: number,
  language?: string,
): Promise<WebSearchToolResult> {
  const isCyrillic = /[а-яё]/i.test(query);
  const lang = language?.toLowerCase().startsWith("en")
    ? "en"
    : language?.toLowerCase().startsWith("ru")
      ? "ru"
      : isCyrillic
        ? "ru"
        : "en";

  const params = new URLSearchParams({
    action: "query",
    list: "search",
    srsearch: query,
    format: "json",
    srlimit: String(Math.min(maxResults, 5)),
  });

  const res = await fetch(`https://${lang}.wikipedia.org/w/api.php?${params.toString()}`, {
    headers: {
      accept: "application/json",
      "user-agent": USER_AGENT,
    },
    signal: AbortSignal.timeout(DEFAULT_SEARCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    return { ok: false, summary: `Wikipedia HTTP ${res.status}`, error: `HTTP ${res.status}` };
  }

  const data = (await res.json()) as {
    query?: {
      search?: Array<{ title?: string; snippet?: string; pageid?: number }>;
    };
  };

  const results: WebSearchResultItem[] = (data.query?.search ?? [])
    .filter((r) => r.title)
    .slice(0, maxResults)
    .map((r) => ({
      title: String(r.title ?? "").trim(),
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(r.title ?? "").replace(/ /g, "_"))}`,
      snippet: stripHtmlTags(String(r.snippet ?? "")),
      source: `wikipedia:${lang}`,
    }));

  return {
    ok: results.length > 0,
    provider: "wikipedia",
    query,
    results,
    url: results[0]?.url,
    summary:
      results.length > 0
        ? `Найдено ${results.length} статей в Wikipedia по запросу «${query}»`
        : `По запросу «${query}» ничего не найдено`,
  };
}

async function searchWithDuckDuckGo(
  query: string,
  maxResults: number,
  timeRange?: string,
  language?: string,
): Promise<WebSearchToolResult> {
  const params = new URLSearchParams({ q: query });
  const dfMap: Record<string, string> = {
    day: "d",
    week: "w",
    month: "m",
    year: "y",
  };
  if (timeRange && dfMap[timeRange]) {
    params.set("df", dfMap[timeRange]!);
  }
  if (language) {
    if (language.toLowerCase().startsWith("ru")) params.set("kl", "ru-ru");
    else if (language.toLowerCase().startsWith("en")) params.set("kl", "us-en");
  }

  const res = await fetch(`https://html.duckduckgo.com/html/?${params.toString()}`, {
    headers: {
      "user-agent": USER_AGENT,
      "accept-language": language || "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
      accept: "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(DEFAULT_SEARCH_TIMEOUT_MS),
  });

  if (!res.ok || res.status === 202) {
    // Fallback to Wikipedia if DDG temporarily rate-limits
    const wiki = await searchWithWikipediaFallback(query, maxResults, language).catch(() => null);
    if (wiki?.ok) return wiki;
    return {
      ok: false,
      summary: `DuckDuckGo временно недоступен (HTTP ${res.status}). Можно подключить SearXNG, Tavily или Brave в админ-панели.`,
      error: `DuckDuckGo HTTP ${res.status}`,
    };
  }

  const html = await res.text();
  const results = parseDuckDuckGoHtml(html, maxResults);

  if (results.length === 0) {
    const wiki = await searchWithWikipediaFallback(query, maxResults, language).catch(() => null);
    if (wiki?.ok) return wiki;
  }

  return {
    ok: true,
    provider: "duckduckgo",
    query,
    results,
    url: results[0]?.url,
    summary:
      results.length > 0
        ? `Найдено ${results.length} результатов в интернете по запросу «${query}»`
        : `По запросу «${query}» в интернете ничего не найдено`,
  };
}

export function resolveEffectiveWebSearchProvider(
  cfg: AiAgentRuntimeConfigDTO,
): Exclude<WebSearchProvider, "auto"> {
  const configured = cfg.webSearchProvider || "auto";
  if (configured !== "auto") return configured;
  if (cfg.webSearchBaseUrl?.trim()) return "searxng";
  if (cfg.webSearchApiKey?.trim()) {
    return cfg.webSearchApiKey.trim().startsWith("tvly-") ? "tavily" : "brave";
  }
  return "duckduckgo";
}

export async function webSearch(
  cfg: AiAgentRuntimeConfigDTO,
  args: {
    query: string;
    maxResults?: number;
    timeRange?: string;
    language?: string;
  },
): Promise<WebSearchToolResult> {
  if (!cfg.webSearchEnabled) {
    return {
      ok: false,
      summary: "Поиск в интернете отключён администратором в настройках Плюшкина",
      error: "Web search disabled",
    };
  }

  const query = args.query.trim();
  if (!query) {
    return { ok: false, summary: "Не указан поисковый запрос", error: "Empty query" };
  }

  const limit = Math.max(
    1,
    Math.min(10, args.maxResults ?? cfg.webSearchMaxResults ?? 5),
  );
  const provider = resolveEffectiveWebSearchProvider(cfg);

  try {
    switch (provider) {
      case "searxng":
        return await searchWithSearxng(cfg, query, limit, args.timeRange, args.language);
      case "tavily":
        return await searchWithTavily(cfg, query, limit, args.timeRange);
      case "brave":
        return await searchWithBrave(cfg, query, limit, args.timeRange, args.language);
      case "duckduckgo":
      default:
        return await searchWithDuckDuckGo(query, limit, args.timeRange, args.language);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    return {
      ok: false,
      provider,
      query,
      summary: `Не удалось выполнить поиск в интернете (${provider}): ${msg}`,
      error: msg,
    };
  }
}

// --- Web page fetch with strict SSRF protection ---

async function readResponseTextLimited(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (total + value.byteLength > maxBytes) {
      const remaining = maxBytes - total;
      if (remaining > 0) chunks.push(value.subarray(0, remaining));
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

export async function webFetch(
  cfg: AiAgentRuntimeConfigDTO,
  args: { url: string; maxChars?: number },
): Promise<WebFetchToolResult> {
  if (!cfg.webFetchEnabled) {
    return {
      ok: false,
      summary: "Загрузка веб-страниц отключена администратором в настройках Плюшкина",
      error: "Web fetch disabled",
    };
  }

  const rawUrl = args.url.trim();
  if (!rawUrl) {
    return { ok: false, summary: "Не указан URL страницы", error: "Empty URL" };
  }

  const maxChars = Math.max(500, Math.min(12_000, args.maxChars ?? 6_000));
  let currentUrl = rawUrl;

  try {
    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
      const check = await validatePublicWebUrl(currentUrl);
      if (!check.ok) {
        return {
          ok: false,
          url: currentUrl,
          summary: `Доступ к URL заблокирован политикой безопасности: ${check.error}`,
          error: check.error,
        };
      }

      const res = await fetch(check.url.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5",
          "accept-language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
        },
        signal: AbortSignal.timeout(DEFAULT_FETCH_TIMEOUT_MS),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          return {
            ok: false,
            url: currentUrl,
            summary: `Страница вернула редирект HTTP ${res.status} без заголовка Location`,
            error: `HTTP ${res.status}`,
          };
        }
        currentUrl = new URL(location, check.url).toString();
        continue;
      }

      if (!res.ok) {
        return {
          ok: false,
          url: currentUrl,
          summary: `Не удалось открыть страницу (HTTP ${res.status})`,
          error: `HTTP ${res.status}`,
        };
      }

      const contentType = (res.headers.get("content-type") || "text/plain").toLowerCase();
      if (
        !contentType.includes("text/") &&
        !contentType.includes("json") &&
        !contentType.includes("xml") &&
        !contentType.includes("xhtml")
      ) {
        return {
          ok: false,
          url: currentUrl,
          contentType,
          summary: `Неподдерживаемый тип контента (${contentType}) — поддерживаются HTML, текст и JSON`,
          error: "Unsupported content type",
        };
      }

      const rawText = await readResponseTextLimited(res, MAX_FETCH_BYTES);
      let title = "";
      let extracted = rawText;

      if (contentType.includes("html") || contentType.includes("xhtml")) {
        const parsed = extractReadableTextFromHtml(rawText);
        title = parsed.title;
        extracted = parsed.text;
      } else {
        extracted = rawText.trim();
      }

      const truncated = extracted.length > maxChars;
      const content = truncated ? `${extracted.slice(0, maxChars)}\n... [текст сокращён]` : extracted;

      return {
        ok: true,
        url: currentUrl,
        title: title || check.url.hostname,
        contentType,
        content,
        truncated,
        summary: title
          ? `Прочитана страница «${title.slice(0, 120)}» (${content.length} симв.)`
          : `Прочитана страница ${check.url.hostname} (${content.length} симв.)`,
      };
    }

    return {
      ok: false,
      url: currentUrl,
      summary: "Слишком много редиректов при открытии страницы",
      error: "Too many redirects",
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Fetch error";
    return {
      ok: false,
      url: currentUrl,
      summary: `Ошибка загрузки страницы: ${msg}`,
      error: msg,
    };
  }
}

// --- FOSS Weather via Open-Meteo (zero API key, fast structured forecast) ---

const WMO_WEATHER_RU: Record<number, string> = {
  0: "Ясно",
  1: "Преимущественно ясно",
  2: "Переменная облачность",
  3: "Пасмурно",
  45: "Туман",
  48: "Изморозь / туман",
  51: "Лёгкая морось",
  53: "Умеренная морось",
  55: "Сильная морось",
  56: "Ледяная морось",
  57: "Сильная ледяная морось",
  61: "Небольшой дождь",
  63: "Умеренный дождь",
  65: "Сильный дождь",
  66: "Ледяной дождь",
  67: "Сильный ледяной дождь",
  71: "Небольшой снег",
  73: "Умеренный снег",
  75: "Сильный снег",
  77: "Снежные зёрна",
  80: "Кратковременный дождь",
  81: "Ливень",
  82: "Сильный ливень",
  85: "Небольшой снегопад",
  86: "Сильный снегопад",
  95: "Гроза",
  96: "Гроза с небольшим градом",
  99: "Гроза с сильным градом",
};

function describeWmoCode(code: number | null | undefined): string {
  if (typeof code !== "number") return "Нет данных";
  return WMO_WEATHER_RU[code] ?? `Код погоды ${code}`;
}

export async function webWeather(
  cfg: AiAgentRuntimeConfigDTO,
  args: { location: string; days?: number },
): Promise<WebWeatherToolResult> {
  if (!cfg.webSearchEnabled) {
    return {
      ok: false,
      summary: "Доступ в интернет отключён администратором в настройках Плюшкина",
      error: "Web search disabled",
    };
  }

  const location = args.location.trim();
  if (!location) {
    return { ok: false, summary: "Не указан город или локация", error: "Empty location" };
  }

  const forecastDays = Math.max(1, Math.min(7, Math.round(args.days ?? 3)));

  try {
    const geoParams = new URLSearchParams({
      name: location,
      count: "1",
      language: "ru",
      format: "json",
    });
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?${geoParams.toString()}`,
      {
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(DEFAULT_SEARCH_TIMEOUT_MS),
      },
    );
    if (!geoRes.ok) {
      return {
        ok: false,
        summary: `Не удалось найти координаты города «${location}» (HTTP ${geoRes.status})`,
        error: `Geocoding HTTP ${geoRes.status}`,
      };
    }

    const geoData = (await geoRes.json()) as {
      results?: Array<{
        name: string;
        country?: string;
        admin1?: string;
        latitude: number;
        longitude: number;
        timezone?: string;
      }>;
    };

    const place = geoData.results?.[0];
    if (!place) {
      return {
        ok: false,
        summary: `Город или локация «${location}» не найдены`,
        error: "Location not found",
      };
    }

    const forecastParams = new URLSearchParams({
      latitude: String(place.latitude),
      longitude: String(place.longitude),
      current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max",
      timezone: place.timezone || "auto",
      forecast_days: String(forecastDays),
    });

    const weatherRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?${forecastParams.toString()}`,
      {
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(DEFAULT_SEARCH_TIMEOUT_MS),
      },
    );
    if (!weatherRes.ok) {
      return {
        ok: false,
        summary: `Сервис прогноза погоды вернул HTTP ${weatherRes.status}`,
        error: `Open-Meteo HTTP ${weatherRes.status}`,
      };
    }

    const weatherData = (await weatherRes.json()) as {
      timezone?: string;
      current?: {
        time?: string;
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      daily?: {
        time?: string[];
        weather_code?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_sum?: number[];
        precipitation_probability_max?: number[];
        wind_speed_10m_max?: number[];
      };
    };

    const locationLabel = [place.name, place.admin1, place.country]
      .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
      .join(", ");

    const current = weatherData.current
      ? {
          temperatureC:
            typeof weatherData.current.temperature_2m === "number"
              ? Math.round(weatherData.current.temperature_2m * 10) / 10
              : null,
          apparentTemperatureC:
            typeof weatherData.current.apparent_temperature === "number"
              ? Math.round(weatherData.current.apparent_temperature * 10) / 10
              : null,
          humidityPct:
            typeof weatherData.current.relative_humidity_2m === "number"
              ? Math.round(weatherData.current.relative_humidity_2m)
              : null,
          windKmh:
            typeof weatherData.current.wind_speed_10m === "number"
              ? Math.round(weatherData.current.wind_speed_10m)
              : null,
          condition: describeWmoCode(weatherData.current.weather_code),
          observedAt: weatherData.current.time ?? null,
        }
      : undefined;

    const dates = weatherData.daily?.time ?? [];
    const daily: WebWeatherDayForecast[] = dates.map((date, i) => ({
      date,
      condition: describeWmoCode(weatherData.daily?.weather_code?.[i]),
      tempMinC:
        typeof weatherData.daily?.temperature_2m_min?.[i] === "number"
          ? Math.round(weatherData.daily.temperature_2m_min[i]! * 10) / 10
          : null,
      tempMaxC:
        typeof weatherData.daily?.temperature_2m_max?.[i] === "number"
          ? Math.round(weatherData.daily.temperature_2m_max[i]! * 10) / 10
          : null,
      precipitationMm:
        typeof weatherData.daily?.precipitation_sum?.[i] === "number"
          ? Math.round(weatherData.daily.precipitation_sum[i]! * 10) / 10
          : null,
      precipitationProbabilityPct:
        typeof weatherData.daily?.precipitation_probability_max?.[i] === "number"
          ? Math.round(weatherData.daily.precipitation_probability_max[i]!)
          : null,
      windMaxKmh:
        typeof weatherData.daily?.wind_speed_10m_max?.[i] === "number"
          ? Math.round(weatherData.daily.wind_speed_10m_max[i]!)
          : null,
    }));

    return {
      ok: true,
      location: locationLabel,
      timezone: weatherData.timezone || place.timezone || "UTC",
      current,
      daily,
      url: "https://open-meteo.com/",
      summary: `Прогноз погоды для ${locationLabel} на ${daily.length} дн. получен (Open-Meteo)`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Weather fetch failed";
    return {
      ok: false,
      summary: `Не удалось получить прогноз погоды для «${location}»: ${msg}`,
      error: msg,
    };
  }
}
