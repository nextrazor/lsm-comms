import type { AiAgentRuntimeConfigDTO } from "@lsm/shared/agent";
import { atlassianFetch, escapeQueryString, sanitizeKey } from "../lib/http-client.js";
import { stripHtmlTags } from "./web.js";

function confReq(cfg: AiAgentRuntimeConfigDTO, subPath: string, init?: RequestInit) {
  const base = cfg.confluenceBaseUrl.replace(/\/+$/, "");
  const prefix =
    cfg.confluenceDeployment === "cloud" && !base.endsWith("/wiki")
      ? "/wiki/rest/api"
      : "/rest/api";
  return atlassianFetch({
    baseUrl: base,
    apiPath: `${prefix}${subPath}`,
    authType: cfg.confluenceAuthType,
    token: cfg.confluenceToken,
    emailOrUsername: cfg.confluenceEmailOrUsername,
    allowSelfSignedTls: Boolean(cfg.confluenceAllowSelfSignedTls),
    init,
  });
}

const confUrl = (cfg: AiAgentRuntimeConfigDTO, webui?: string) => {
  const base = cfg.confluenceBaseUrl.replace(/\/+$/, "");
  const prefix = cfg.confluenceDeployment === "cloud" && !base.endsWith("/wiki") ? "/wiki" : "";
  return webui ? `${base}${prefix}${webui}` : base;
};

const unconfigured = () => ({
  ok: false,
  summary: "Confluence не настроен в Админ-панели",
  error: "Интеграция с Confluence отключена или не задан Confluence Base URL",
});

export async function confluenceSearch(
  cfg: AiAgentRuntimeConfigDTO,
  args: { query: string; spaceKey?: string; limit?: number },
) {
  if (!cfg.confluenceEnabled || !cfg.confluenceBaseUrl) return unconfigured();
  const q = escapeQueryString((args.query || "").trim());
  const space = sanitizeKey(args.spaceKey || cfg.confluenceDefaultSpaceKey || "");
  const cql = [
    "type = page",
    ...(space ? [`space = "${space}"`] : []),
    ...(q ? [`text ~ "${q}"`] : []),
  ].join(" AND ");
  const limit = Math.min(8, Math.max(1, Number(args.limit ?? 4)));
  const res = await confReq(
    cfg,
    `/content/search?cql=${encodeURIComponent(cql)}&limit=${limit}&expand=body.storage`,
  );
  if (!res.ok)
    return {
      ok: false,
      summary: `Ошибка поиска Confluence (HTTP ${res.status})`,
      error: (await res.text().catch(() => "")).slice(0, 200),
    };

  const data = (await res.json()) as {
    results?: Array<{
      id: string;
      title: string;
      _links?: { webui?: string };
      body?: { storage?: { value?: string } };
    }>;
  };
  const pages = (data.results ?? []).map((p) => ({
    id: p.id,
    title: p.title,
    url: confUrl(cfg, p._links?.webui),
    excerpt: stripHtmlTags(p.body?.storage?.value ?? "").slice(0, 400),
  }));
  if (!pages.length)
    return {
      ok: true,
      summary: `В Confluence по запросу «${args.query}» страниц не найдено.`,
      pages: [],
    };
  const first = pages[0]!;
  return {
    ok: true,
    url: first.url,
    pages,
    summary: `Найдено в Confluence (${pages.length}): «${first.title}» — ${first.excerpt.slice(0, 180)}`,
  };
}

export async function confluenceCreatePage(
  cfg: AiAgentRuntimeConfigDTO,
  args: { title: string; content: string; spaceKey?: string },
) {
  if (!cfg.confluenceEnabled || !cfg.confluenceBaseUrl) return unconfigured();
  const spaceKey = (args.spaceKey || cfg.confluenceDefaultSpaceKey || "").trim();
  if (!spaceKey)
    return {
      ok: false,
      summary: "Не указан Space Key Confluence",
      error: "Укажите spaceKey или настройте Confluence Default Space Key в Админ-панели",
    };
  const safeHtml = args.content
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br/>");
  const res = await confReq(cfg, "/content", {
    method: "POST",
    body: JSON.stringify({
      type: "page",
      title: args.title.trim().slice(0, 200),
      space: { key: spaceKey },
      body: { storage: { value: `<p>${safeHtml}</p>`, representation: "storage" } },
    }),
  });
  if (!res.ok)
    return {
      ok: false,
      summary: `Не удалось создать страницу Confluence (HTTP ${res.status})`,
      error: (await res.text().catch(() => "")).slice(0, 220),
    };
  const created = (await res.json()) as {
    id?: string;
    title?: string;
    _links?: { webui?: string };
  };
  return {
    ok: true,
    url: confUrl(cfg, created._links?.webui),
    summary: `Создана страница Confluence «${created.title ?? args.title}»`,
  };
}
