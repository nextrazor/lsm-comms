import type { AiAgentRuntimeConfigDTO } from "@lsm/shared/agent";
import { atlassianFetch, escapeQueryString, sanitizeKey } from "../lib/http-client.js";

const jiraReq = (cfg: AiAgentRuntimeConfigDTO, apiPath: string, init?: RequestInit) =>
  atlassianFetch({
    baseUrl: cfg.jiraBaseUrl,
    apiPath,
    authType: cfg.jiraAuthType,
    token: cfg.jiraToken,
    emailOrUsername: cfg.jiraEmailOrUsername,
    allowSelfSignedTls: Boolean(cfg.jiraAllowSelfSignedTls),
    init,
  });

const descField = (cfg: AiAgentRuntimeConfigDTO, text: string) =>
  cfg.jiraDeployment === "cloud"
    ? {
        type: "doc",
        version: 1,
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      }
    : text;

const unconfigured = () => ({
  ok: false as const,
  summary: "Jira не настроена в Админ-панели",
  error: "Интеграция с Jira отключена или не задан Jira Base URL",
});

export async function jiraSearchIssues(
  cfg: AiAgentRuntimeConfigDTO,
  args: { query: string; maxResults?: number },
) {
  if (!cfg.jiraEnabled || !cfg.jiraBaseUrl) return unconfigured();
  const raw = (args.query || "").trim();
  const projectKey = sanitizeKey(cfg.jiraDefaultProjectKey || "");
  const escaped = escapeQueryString(raw);
  const clauses = [
    ...(projectKey ? [`project = "${projectKey}"`] : []),
    ...(raw ? [`(summary ~ "${escaped}" OR description ~ "${escaped}")`] : []),
  ];
  const jql = /[=~<>]|ORDER BY/i.test(raw)
    ? raw
    : clauses.length
      ? `${clauses.join(" AND ")} ORDER BY updated DESC`
      : "ORDER BY updated DESC";
  const max = Math.min(10, Math.max(1, Number(args.maxResults ?? 5)));
  const apiPath = `${cfg.jiraDeployment === "cloud" ? "/rest/api/3/search/jql" : "/rest/api/2/search"}?jql=${encodeURIComponent(jql)}&maxResults=${max}&fields=summary,status,assignee,priority`;

  const res = await jiraReq(cfg, apiPath);
  if (!res.ok)
    return {
      ok: false as const,
      summary: `Ошибка поиска Jira (HTTP ${res.status})`,
      error: (await res.text().catch(() => "")).slice(0, 200),
    };

  const data = (await res.json()) as {
    issues?: Array<{
      key: string;
      fields?: {
        summary?: string;
        status?: { name?: string };
        assignee?: { displayName?: string } | null;
      };
    }>;
  };
  const base = cfg.jiraBaseUrl.replace(/\/+$/, "");
  const issues = (data.issues ?? []).map((i) => ({
    key: i.key,
    summary: i.fields?.summary ?? "",
    status: i.fields?.status?.name ?? "",
    assignee: i.fields?.assignee?.displayName ?? "Не назначен",
    url: `${base}/browse/${i.key}`,
  }));
  if (!issues.length)
    return {
      ok: true as const,
      summary: `В Jira по запросу «${raw}» задач не найдено.`,
      issues: [],
    };
  return {
    ok: true as const,
    summary: `Найдено задач в Jira: ${issues.length}. ${issues
      .slice(0, 4)
      .map((i) => `${i.key} (${i.status}): ${i.summary}`)
      .join("; ")}`,
    url: issues[0]?.url,
    issues,
  };
}

export async function jiraCreateIssue(
  cfg: AiAgentRuntimeConfigDTO,
  args: { summary: string; description?: string; projectKey?: string; issueType?: string },
): Promise<
  | { ok: true; key: string; url: string; summary: string }
  | { ok: false; summary: string; error: string }
> {
  if (!cfg.jiraEnabled || !cfg.jiraBaseUrl) return unconfigured();
  const projectKey = (args.projectKey || cfg.jiraDefaultProjectKey || "").trim();
  if (!projectKey)
    return {
      ok: false,
      summary: "Не указан ключ проекта Jira",
      error: "Укажите projectKey или настройте Jira Default Project Key в Админ-панели",
    };
  const ver = cfg.jiraDeployment === "cloud" ? "3" : "2";
  const res = await jiraReq(cfg, `/rest/api/${ver}/issue`, {
    method: "POST",
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        summary: args.summary.trim().slice(0, 200),
        description: descField(
          cfg,
          args.description || "Создано ИИ-агентом Плюшкин из встречи LSM.Comms.",
        ),
        issuetype: { name: (args.issueType || cfg.jiraDefaultIssueType || "Task").trim() },
      },
    }),
  });
  if (!res.ok)
    return {
      ok: false,
      summary: `Не удалось создать задачу в Jira (HTTP ${res.status})`,
      error: (await res.text().catch(() => "")).slice(0, 240),
    };
  const created = (await res.json()) as { id?: string; key?: string };
  const key = created.key ?? created.id ?? "ISSUE";
  return {
    ok: true,
    key,
    url: `${cfg.jiraBaseUrl.replace(/\/+$/, "")}/browse/${key}`,
    summary: `Создана задача Jira ${key}: «${args.summary.trim()}»`,
  };
}

export async function jiraAddComment(
  cfg: AiAgentRuntimeConfigDTO,
  args: { issueKey: string; comment: string },
) {
  if (!cfg.jiraEnabled || !cfg.jiraBaseUrl) return unconfigured();
  const ver = cfg.jiraDeployment === "cloud" ? "3" : "2";
  const res = await jiraReq(
    cfg,
    `/rest/api/${ver}/issue/${encodeURIComponent(args.issueKey)}/comment`,
    { method: "POST", body: JSON.stringify({ body: descField(cfg, args.comment) }) },
  );
  if (!res.ok)
    return {
      ok: false as const,
      summary: `Ошибка комментария Jira (HTTP ${res.status})`,
      error: (await res.text().catch(() => "")).slice(0, 200),
    };
  return {
    ok: true as const,
    url: `${cfg.jiraBaseUrl.replace(/\/+$/, "")}/browse/${args.issueKey}`,
    summary: `Добавлен комментарий к задаче Jira ${args.issueKey}`,
  };
}
