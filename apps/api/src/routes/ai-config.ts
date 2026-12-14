import https from "node:https";
import {
  type AgentPoolStatusDTO,
  aiUsageRangeSchema,
  atlassianAuthTypeSchema,
  atlassianDeploymentSchema,
  llmProviderTypeSchema,
  oauthApiProtocolSchema,
  oauthExchangeSchema,
  oauthProviderPresetSchema,
  scaleAgentPoolSchema,
  updateAiAgentConfigSchema,
} from "@lsm/shared";
import { desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { db } from "../db/index.js";
import { aiAgents, aiAgentToolLogs } from "../db/schema.js";
import { env } from "../env.js";
import { HttpError, parseBody, requireAdmin, sendJsonWithEtag } from "../lib/http.js";
import { toToolLogDto } from "../lib/serializers.js";
import {
  clearOAuthTokens,
  consumeOAuthPkceSession,
  createOAuthPkceStart,
  getPublicAiConfig,
  getRuntimeAiConfig,
  OAUTH_PROVIDER_PRESETS,
  saveOAuthTokens,
  updateAiConfig,
} from "../services/ai-config.js";
import { clearAiUsageStats, getAiUsageStats } from "../services/ai-usage.js";
import { recordAuditLog } from "../services/audit.js";
import {
  invokeLlmCompletion,
  isSameOriginAsSaved,
  pickSecretOverride,
  pickStringOverride,
} from "../services/llm-client.js";
import { validateOutboundUrl } from "../services/url-guard.js";

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const escapeHtml = (v: string) =>
  v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
const requireAiAdmin = (req: Parameters<typeof requireAdmin>[0]) =>
  requireAdmin(req, "Доступ только для администраторов");
const parseOpt = <T>(
  s: { safeParse: (v: unknown) => { success: boolean; data?: T } },
  v: unknown,
): T | undefined => {
  const res = v ? s.safeParse(v) : { success: false as const };
  return res.success ? res.data : undefined;
};

function resolveAllowedOpenerOrigin(rawOrigin: string | undefined): string {
  const webOrigin = new URL(env.WEB_URL).origin;
  if (!rawOrigin) return webOrigin;
  try {
    const p = new URL(rawOrigin);
    if (
      p.origin === webOrigin ||
      (process.env.NODE_ENV !== "production" &&
        /^https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$/i.test(p.origin))
    )
      return p.origin;
  } catch {
    /* fallback */
  }
  return webOrigin;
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
      { method: init.method ?? "GET", headers: reqHeaders, rejectUnauthorized: false },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        let overflow = false;
        res.on("data", (c: Buffer | string) => {
          const buf = typeof c === "string" ? Buffer.from(c) : c;
          total += buf.length;
          if (total > MAX_RESPONSE_BYTES) {
            overflow = true;
            req.destroy(new Error("Ответ сервера превысил допустимый лимит (5 МБ)"));
            return;
          }
          chunks.push(buf);
        });
        res.on("end", () => {
          if (overflow) return;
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
            new Response(
              status === 204 || status === 205 || status === 304 ? null : Buffer.concat(chunks),
              { status, statusText: res.statusMessage ?? "", headers },
            ),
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

async function exchangeOAuthCodeForTokens(
  code: string,
  pkce: { codeVerifier: string; redirectUri: string },
  runtime: Awaited<ReturnType<typeof getRuntimeAiConfig>>,
): Promise<{ accessToken: string; refreshToken: string | null; expiresAt: Date | null }> {
  const tokenUrl =
    runtime.oauthTokenUrl ||
    OAUTH_PROVIDER_PRESETS.find((p) => p.id === runtime.oauthPreset)?.tokenUrl ||
    "";
  if (!tokenUrl) throw new HttpError(400, "Не указан OAuth Token URL");
  if (runtime.oauthPreset === "openrouter_oauth") {
    const res = await fetch(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code,
        code_verifier: pkce.codeVerifier,
        code_challenge_method: "S256",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const d = (await res.json().catch(() => ({}))) as { key?: string; error?: string };
    if (!res.ok || !d.key)
      throw new HttpError(502, d.error || `OpenRouter OAuth HTTP ${res.status}`);
    return { accessToken: d.key, refreshToken: null, expiresAt: null };
  }
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: pkce.redirectUri,
    code_verifier: pkce.codeVerifier,
  });
  if (runtime.oauthClientId) body.set("client_id", runtime.oauthClientId);
  if (runtime.oauthClientSecret) body.set("client_secret", runtime.oauthClientSecret);
  const res = await fetch(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const d = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!res.ok || !d.access_token)
    throw new HttpError(
      502,
      d.error_description || d.error || `OAuth token endpoint HTTP ${res.status}`,
    );
  return {
    accessToken: d.access_token,
    refreshToken: d.refresh_token ?? null,
    expiresAt:
      typeof d.expires_in === "number" && d.expires_in > 0
        ? new Date(Date.now() + d.expires_in * 1000)
        : null,
  };
}

export async function resolvePlushkinControl(): Promise<{
  baseUrl: string;
  secret: string;
} | null> {
  const [agent] = await db
    .select({
      webhookUrl: aiAgents.webhookUrl,
      webhookSecret: aiAgents.webhookSecret,
      enabled: aiAgents.enabled,
    })
    .from(aiAgents)
    .where(eq(aiAgents.slug, "plushkin"))
    .limit(1);
  const strip = (u: string) => u.replace(/\/v1\/lsm-hook\/?$/, "").replace(/\/+$/, "");
  if (agent?.enabled) return { baseUrl: strip(agent.webhookUrl), secret: agent.webhookSecret };
  return env.PLUSHKIN_WEBHOOK_URL && env.PLUSHKIN_WEBHOOK_SECRET
    ? { baseUrl: strip(env.PLUSHKIN_WEBHOOK_URL), secret: env.PLUSHKIN_WEBHOOK_SECRET }
    : null;
}

export async function callPlushkinControl<T = Record<string, unknown>>(
  path: string,
  opts: {
    method?: "GET" | "POST";
    body?: unknown;
    timeoutMs?: number;
    missingMsg?: string;
    missingStatus?: number;
  },
): Promise<{ status: number; ok: boolean; data: T }> {
  const ctrl = await resolvePlushkinControl();
  if (!ctrl)
    throw new HttpError(
      opts.missingStatus ?? 502,
      opts.missingMsg ?? "Сервис агента «Плюшкин» не зарегистрирован",
    );
  const res = await fetch(`${ctrl.baseUrl}${path}`, {
    method: opts.method ?? "POST",
    headers: {
      "x-lsm-agent-secret": ctrl.secret,
      ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
  });
  return { status: res.status, ok: res.ok, data: (await res.json().catch(() => ({}))) as T };
}

export async function registerAiConfigRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/ai/client-settings", async (request, reply) => {
    const cfg = await getPublicAiConfig();
    return sendJsonWithEtag(
      request,
      reply,
      {
        agentName: cfg.agentName,
        wakeWords: cfg.wakeWords,
        clientSttDefault:
          cfg.clientSttDefault === "whisper_local" ? "server_vad" : cfg.clientSttDefault,
        clientWhisperModel: cfg.clientWhisperModel,
        serverSttEngine: cfg.serverSttEngine,
        serverSttAvailable: cfg.serverSttEngine !== "none",
        heartbeatIntervalSec: cfg.heartbeatIntervalSec,
        silenceWaitMs: cfg.silenceWaitMs,
        ttsEngine: cfg.ttsEngine,
        ttsVoice: cfg.ttsVoice,
      },
      "public, no-cache",
    );
  });

  app.get("/api/v1/admin/ai-config", async (request, reply) => {
    await requireAiAdmin(request);
    return sendJsonWithEtag(request, reply, {
      config: await getPublicAiConfig(),
      oauthPresets: OAUTH_PROVIDER_PRESETS,
    });
  });

  app.put("/api/v1/admin/ai-config", async (request) => {
    const auth = await requireAiAdmin(request);
    const data = parseBody(
      updateAiAgentConfigSchema,
      request.body ?? {},
      "Некорректные параметры конфигурации ИИ-агента",
    );
    for (const label of [
      "llmBaseUrl",
      "modelProxyUrl",
      "oauthAuthorizeUrl",
      "oauthTokenUrl",
      "oauthApiBaseUrl",
      "serverSttUrl",
      "ttsApiUrl",
      "jiraBaseUrl",
      "confluenceBaseUrl",
      "webSearchBaseUrl",
    ] as const) {
      const v = data[label]?.trim();
      if (v) {
        const check = await validateOutboundUrl(v, {
          requireHttps: false,
          allowPrivateNetwork: true,
        });
        if (!check.ok) throw new HttpError(400, `Недопустимый URL (${label}): ${check.error}`);
      }
    }
    const u = await updateAiConfig(data, auth.sub);
    void callPlushkinControl("/pool/reload-config", { timeoutMs: 4_000 }).catch(() => {});
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.ai_config_updated",
      targetType: "ai_agent_config",
      targetId: "default",
      summary: `Обновлены настройки ИИ-агента «${u.agentName}» (LLM: ${u.llmProvider}/${u.llmModel})`,
      metadata: {
        llmProvider: u.llmProvider,
        llmModel: u.llmModel,
        jiraEnabled: u.jiraEnabled,
        confluenceEnabled: u.confluenceEnabled,
        webSearchEnabled: u.webSearchEnabled,
        webFetchEnabled: u.webFetchEnabled,
        webSearchProvider: u.webSearchProvider,
        ttsEngine: u.ttsEngine,
        ttsVoice: u.ttsVoice,
        clientSttDefault: u.clientSttDefault,
      },
      ipAddress: request.ip,
    });
    return { config: u };
  });

  app.post("/api/v1/admin/ai-config/oauth/start", async (request) => {
    await requireAiAdmin(request);
    const runtime = await getRuntimeAiConfig();
    const preset = OAUTH_PROVIDER_PRESETS.find((p) => p.id === runtime.oauthPreset);
    const authorizeUrl = runtime.oauthAuthorizeUrl || preset?.authorizeUrl || "";
    if (!authorizeUrl)
      throw new HttpError(
        400,
        "Сначала укажите OAuth Authorize URL или выберите пресет провайдера",
      );
    return createOAuthPkceStart({
      authorizeUrl,
      clientId: runtime.oauthClientId,
      scopes: runtime.oauthScopes || preset?.defaultScopes || "",
      redirectUri: `${env.API_PUBLIC_URL.replace(/\/+$/, "")}/api/v1/admin/ai-config/oauth/callback`,
      preset: runtime.oauthPreset,
      openerOrigin: resolveAllowedOpenerOrigin(request.headers.origin),
    });
  });

  app.get<{
    Querystring: { code?: string; state?: string; error?: string; error_description?: string };
  }>("/api/v1/admin/ai-config/oauth/callback", async (request, reply) => {
    const htmlErr = (status: number, h: string, p = "") =>
      reply
        .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
        .type("text/html; charset=utf-8")
        .code(status)
        .send(
          `<!doctype html><html><body style="font-family:sans-serif;background:#0e1621;color:#fda4af;padding:24px"><h2>${escapeHtml(h)}</h2>${p ? `<p>${escapeHtml(p)}</p>` : ""}</body></html>`,
        );
    const { code, state, error, error_description } = request.query;
    if (error)
      return htmlErr(400, "Ошибка OAuth авторизации", `${error}: ${error_description ?? ""}`);
    if (!code || !state) return htmlErr(400, "Отсутствует code или state");
    const pkce = consumeOAuthPkceSession(state);
    if (!pkce)
      return htmlErr(
        400,
        "Сессия OAuth истекла",
        "Запустите подключение OAuth повторно из Админ-панели.",
      );
    try {
      await saveOAuthTokens(
        await exchangeOAuthCodeForTokens(code, pkce, await getRuntimeAiConfig()),
      );
      const originJson = JSON.stringify(pkce.openerOrigin || new URL(env.WEB_URL).origin).replace(
        /</g,
        "\\u003c",
      );
      return reply
        .type("text/html; charset=utf-8")
        .send(
          `<!doctype html><html><body style="font-family:sans-serif;background:#0e1621;color:#e2e8f0;padding:32px;text-align:center"><h2 style="color:#34d399">OAuth подписка успешно подключена!</h2><p>Токен зашифрован (AES-256-GCM) и сохранён в LSM.Comms. Это окно можно закрыть.</p><script>(function(){var t=${originJson};try{if(window.opener)window.opener.postMessage({type:"lsm:ai-oauth-connected",origin:window.location.origin},t);}catch{}setTimeout(function(){window.close();},1200);})();</script></body></html>`,
        );
    } catch (err) {
      return htmlErr(
        err instanceof HttpError ? err.statusCode : 502,
        "Не удалось обменять OAuth-код",
        err instanceof Error ? err.message : "OAuth exchange failed",
      );
    }
  });

  app.post("/api/v1/admin/ai-config/oauth/exchange", async (request) => {
    const auth = await requireAiAdmin(request);
    const data = parseBody(oauthExchangeSchema, request.body ?? {}, "Некорректные данные OAuth");
    if (data.directAccessToken) {
      return {
        ok: true,
        config: await saveOAuthTokens({
          accessToken: data.directAccessToken,
          refreshToken: data.directRefreshToken ?? null,
          expiresAt: data.expiresInSec ? new Date(Date.now() + data.expiresInSec * 1000) : null,
          accountLabel: data.accountLabel,
          updatedById: auth.sub,
        }),
      };
    }
    if (!data.code || !data.state)
      throw new HttpError(400, "Укажите либо directAccessToken, либо пару code + state");
    const pkce = consumeOAuthPkceSession(data.state);
    if (!pkce) throw new HttpError(400, "PKCE state не найден или истёк");
    const tokens = await exchangeOAuthCodeForTokens(data.code, pkce, await getRuntimeAiConfig());
    return {
      ok: true,
      config: await saveOAuthTokens({
        ...tokens,
        accountLabel: data.accountLabel,
        updatedById: auth.sub,
      }),
    };
  });

  app.post("/api/v1/admin/ai-config/oauth/disconnect", async (request) => {
    const auth = await requireAiAdmin(request);
    return { ok: true, config: await clearOAuthTokens(auth.sub) };
  });

  app.post("/api/v1/admin/ai-config/modelproxy/models", async (request, reply) => {
    await requireAiAdmin(request);
    const cfg = await getRuntimeAiConfig();
    const apiKey =
      ((request.body ?? {}) as { apiKey?: string }).apiKey?.trim() ||
      cfg.modelProxyApiKey ||
      cfg.llmApiKey;
    if (!apiKey)
      return reply.code(400).send({
        ok: false,
        error: "Введите API-ключ ModelProxy (mp-...), чтобы загрузить список доступных моделей",
      });
    const rawUrl = cfg.modelProxyUrl.trim();
    const baseUrl = (
      !rawUrl || rawUrl === "http://localhost:8090/v1" ? "https://api.modelproxy.org/v1" : rawUrl
    ).replace(/\/+$/, "");
    try {
      const res = await fetch(`${baseUrl}/models`, {
        headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok)
        return reply.code(502).send({
          ok: false,
          error: `ModelProxy HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`,
        });
      const data = (await res.json()) as { data?: Array<{ id?: string; owned_by?: string }> };
      const models = (data.data ?? [])
        .filter((m) => m.id?.trim())
        .map((m) => {
          const id = m.id!.trim();
          return {
            id,
            name: id,
            provider:
              m.owned_by ||
              (id.startsWith("claude") ? "Anthropic" : id.startsWith("glm") ? "Z.AI" : "OpenAI"),
          };
        })
        .sort((a, b) => a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id));
      return { ok: true, models, source: "live" };
    } catch (err) {
      return reply.code(502).send({
        ok: false,
        error: err instanceof Error ? err.message : "Не удалось загрузить модели ModelProxy",
      });
    }
  });

  app.post("/api/v1/admin/ai-config/test-llm", async (request, reply) => {
    await requireAiAdmin(request);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const cfg = await getRuntimeAiConfig();
    const provider = parseOpt(llmProviderTypeSchema, body.llmProvider) ?? cfg.llmProvider;
    if (provider === "local_heuristic") {
      return {
        ok: true,
        provider: "local_heuristic",
        model: "builtin-russian-heuristic-v1",
        detail: "Локальный эвристический режим активен (внешний LLM не требуется).",
      };
    }
    const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string) : undefined);
    const result = await invokeLlmCompletion({
      cfg,
      userPrompt: "Reply with OK",
      maxTokens: 16,
      temperature: 0,
      timeoutMs: 15_000,
      overrides: {
        llmProvider: provider,
        llmBaseUrl: str("llmBaseUrl"),
        llmModel: str("llmModel"),
        apiKey: str("apiKey") ?? str("llmApiKey"),
        llmCustomHeaders:
          body.llmCustomHeaders && typeof body.llmCustomHeaders === "object"
            ? (body.llmCustomHeaders as Record<string, string>)
            : undefined,
        openRouterSiteUrl: str("openRouterSiteUrl"),
        openRouterAppName: str("openRouterAppName"),
        modelProxyUrl: str("modelProxyUrl"),
        modelProxyApiKey: str("modelProxyApiKey"),
        oauthPreset: parseOpt(oauthProviderPresetSchema, body.oauthPreset),
        oauthApiProtocol: parseOpt(oauthApiProtocolSchema, body.oauthApiProtocol),
        oauthApiBaseUrl: str("oauthApiBaseUrl"),
      },
    });
    if (!result.ok)
      return reply.code(result.statusCode ?? 502).send({ ok: false, error: result.error });
    return {
      ok: true,
      provider: result.provider,
      model: result.model,
      detail: `Успешный ответ от ${result.provider} (${result.model})`,
    };
  });

  const plushkinTest =
    (
      fallbackErr: string,
      fn: (
        cfg: Awaited<ReturnType<typeof getRuntimeAiConfig>>,
        b: Record<string, unknown>,
      ) => Promise<unknown>,
    ) =>
    async (request: { body?: unknown }, reply: FastifyReply) => {
      await requireAiAdmin(request as never);
      try {
        return await fn(
          await getRuntimeAiConfig(),
          (request.body ?? {}) as Record<string, unknown>,
        );
      } catch (err) {
        if (err instanceof HttpError)
          return reply.code(err.statusCode).send({ ok: false, error: err.message });
        return reply
          .code(502)
          .send({ ok: false, error: err instanceof Error ? err.message : fallbackErr });
      }
    };

  app.post(
    "/api/v1/admin/ai-config/test-tts",
    plushkinTest("Сервис Плюшкина недоступен для проверки голоса", async (cfg, b) => {
      const { ok, status, data } = await callPlushkinControl<Record<string, unknown>>(
        "/tts/preview",
        {
          timeoutMs: 45_000,
          body: {
            ttsEngine: b.ttsEngine || cfg.ttsEngine,
            ttsVoice: b.ttsVoice || cfg.ttsVoice,
            ttsSpeed: typeof b.ttsSpeed === "number" ? b.ttsSpeed : cfg.ttsSpeed,
            ttsApiUrl: b.ttsApiUrl !== undefined ? b.ttsApiUrl : cfg.ttsApiUrl,
            ttsApiKey:
              typeof b.ttsApiKey === "string" && b.ttsApiKey.trim()
                ? b.ttsApiKey.trim()
                : cfg.ttsApiKey,
            ttsModel: b.ttsModel || cfg.ttsModel,
            piperModelPath: b.piperModelPath !== undefined ? b.piperModelPath : cfg.piperModelPath,
            text:
              typeof b.text === "string" && b.text.trim()
                ? b.text.trim()
                : "Привет! Я Плюшкин. Голос настроен, задержки снижены, готов помочь на встрече.",
          },
        },
      );
      if (!ok) throw new HttpError(502, (data.error as string) || `TTS preview HTTP ${status}`);
      return {
        ...data,
        voiceUsed: (data.voiceUsed as string | undefined) ?? (data.voice as string | undefined),
        spokenText: (data.spokenText as string | undefined) ?? (data.text as string | undefined),
      };
    }),
  );

  app.post(
    "/api/v1/admin/ai-config/test-stt",
    plushkinTest("Сервис Плюшкина недоступен для проверки серверного STT", async (cfg, b) => {
      const { ok, status, data } = await callPlushkinControl<Record<string, unknown>>("/stt/test", {
        timeoutMs: 95_000,
        body: {
          serverSttEngine: b.serverSttEngine || cfg.serverSttEngine,
          serverSttUrl: b.serverSttUrl !== undefined ? b.serverSttUrl : cfg.serverSttUrl,
          serverSttApiKey:
            typeof b.serverSttApiKey === "string" && b.serverSttApiKey.trim()
              ? b.serverSttApiKey.trim()
              : cfg.serverSttApiKey,
          serverSttModel: b.serverSttModel || cfg.serverSttModel,
          whisperCppBinPath:
            b.whisperCppBinPath !== undefined ? b.whisperCppBinPath : cfg.whisperCppBinPath,
          whisperCppModelPath:
            b.whisperCppModelPath !== undefined ? b.whisperCppModelPath : cfg.whisperCppModelPath,
        },
      });
      if (!ok) throw new HttpError(502, (data.error as string) || `STT test HTTP ${status}`);
      return data;
    }),
  );

  const testAtlassian =
    (kind: "jira" | "confluence") => async (request: { body?: unknown }, reply: FastifyReply) => {
      await requireAiAdmin(request as never);
      const cfg = await getRuntimeAiConfig();
      const b = (request.body ?? {}) as Record<string, unknown>;
      const isJira = kind === "jira";
      const label = isJira ? "Jira" : "Confluence";
      const baseUrl = pickStringOverride(
        b[`${kind}BaseUrl`] as string | undefined,
        isJira ? cfg.jiraBaseUrl : cfg.confluenceBaseUrl,
      );
      if (!baseUrl)
        return reply.code(400).send({ ok: false, error: `Не указан ${label} Base URL` });
      const urlCheck = await validateOutboundUrl(baseUrl, {
        requireHttps: false,
        allowPrivateNetwork: true,
      });
      if (!urlCheck.ok)
        return reply
          .code(400)
          .send({ ok: false, error: `Недопустимый ${label} URL: ${urlCheck.error}` });

      const deployment =
        parseOpt(atlassianDeploymentSchema, b[`${kind}Deployment`]) ??
        (isJira ? cfg.jiraDeployment : cfg.confluenceDeployment);
      const authType =
        parseOpt(atlassianAuthTypeSchema, b[`${kind}AuthType`]) ??
        (isJira ? cfg.jiraAuthType : cfg.confluenceAuthType);
      const user = pickStringOverride(
        b[`${kind}EmailOrUsername`] as string | undefined,
        isJira ? cfg.jiraEmailOrUsername : cfg.confluenceEmailOrUsername,
      );
      const allowSaved = isSameOriginAsSaved(
        b[`${kind}BaseUrl`] as string | undefined,
        isJira ? cfg.jiraBaseUrl : cfg.confluenceBaseUrl,
      );
      const tok = pickSecretOverride(
        b[`${kind}Token`] as string | null | undefined,
        allowSaved ? (isJira ? cfg.jiraToken : cfg.confluenceToken) : null,
      );
      const insecure =
        typeof b[`${kind}AllowSelfSignedTls`] === "boolean"
          ? Boolean(b[`${kind}AllowSelfSignedTls`])
          : isJira
            ? cfg.jiraAllowSelfSignedTls
            : cfg.confluenceAllowSelfSignedTls;
      const base = baseUrl.replace(/\/+$/, "");
      const endpoint = isJira
        ? `${base}/rest/api/${deployment === "cloud" ? "3" : "2"}/myself`
        : `${base}${deployment === "cloud" && !base.endsWith("/wiki") ? "/wiki/rest/api" : "/rest/api"}/space?limit=1`;
      const headers: Record<string, string> = { accept: "application/json" };
      if (authType === "pat" && tok) headers.authorization = `Bearer ${tok}`;
      else if (user && tok)
        headers.authorization = `Basic ${Buffer.from(`${user}:${tok}`).toString("base64")}`;

      try {
        const res = await fetchWithOptionalInsecureTls(
          endpoint,
          { headers, signal: AbortSignal.timeout(12_000) },
          insecure,
        );
        if (!res.ok)
          return reply.code(502).send({
            ok: false,
            error: `${label} HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`,
          });
        if (!isJira)
          return { ok: true, deployment, detail: `Подключено к Confluence (${deployment})` };
        const data = (await res.json()) as {
          displayName?: string;
          name?: string;
          emailAddress?: string;
        };
        return {
          ok: true,
          deployment,
          account: data.displayName || data.name || data.emailAddress || "Jira User",
          detail: `Подключено к Jira (${deployment}) как ${data.displayName || data.name || "OK"}`,
        };
      } catch (err) {
        return reply.code(502).send({
          ok: false,
          error: err instanceof Error ? err.message : `Не удалось подключиться к ${label}`,
        });
      }
    };
  app.post("/api/v1/admin/ai-config/test-jira", testAtlassian("jira"));
  app.post("/api/v1/admin/ai-config/test-confluence", testAtlassian("confluence"));

  app.post(
    "/api/v1/admin/ai-config/test-web",
    plushkinTest("Не удалось выполнить проверку поиска в интернете", async (cfg, b) => {
      const webSearchBaseUrl =
        b.webSearchBaseUrl !== undefined ? (b.webSearchBaseUrl as string) : cfg.webSearchBaseUrl;
      if (webSearchBaseUrl?.trim()) {
        const check = await validateOutboundUrl(webSearchBaseUrl.trim(), {
          requireHttps: false,
          allowPrivateNetwork: true,
        });
        if (!check.ok)
          throw new HttpError(400, `Недопустимый URL поискового сервиса: ${check.error}`);
      }
      const { ok, status, data } = await callPlushkinControl<Record<string, unknown>>("/web/test", {
        body: {
          webSearchProvider: b.webSearchProvider || cfg.webSearchProvider,
          webSearchBaseUrl,
          webSearchApiKey: pickSecretOverride(
            b.webSearchApiKey as string | undefined,
            isSameOriginAsSaved(b.webSearchBaseUrl as string | undefined, cfg.webSearchBaseUrl)
              ? cfg.webSearchApiKey
              : null,
          ),
          query: typeof b.query === "string" && b.query.trim() ? b.query.trim() : "погода в Москве",
        },
      });
      if (!ok)
        throw new HttpError(
          502,
          typeof data.error === "string"
            ? data.error
            : typeof data.summary === "string"
              ? data.summary
              : `Ошибка проверки поиска (HTTP ${status})`,
        );
      return {
        ok: true,
        provider: data.provider,
        latencyMs: data.latencyMs,
        resultsCount: data.resultsCount,
        detail:
          typeof data.summary === "string"
            ? `${data.summary}${typeof data.latencyMs === "number" ? ` (${data.latencyMs} мс)` : ""}`
            : "Поиск в интернете работает",
      };
    }),
  );

  app.get("/api/v1/admin/ai-config/tool-logs", async (request) => {
    await requireAiAdmin(request);
    return {
      logs: (
        await db.select().from(aiAgentToolLogs).orderBy(desc(aiAgentToolLogs.createdAt)).limit(100)
      ).map(toToolLogDto),
    };
  });

  app.get<{ Querystring: { range?: string } }>(
    "/api/v1/admin/ai-config/usage-stats",
    async (request) => {
      await requireAiAdmin(request);
      return {
        stats: await getAiUsageStats(
          parseOpt(aiUsageRangeSchema, request.query.range ?? "7d") ?? "7d",
        ),
      };
    },
  );

  app.delete("/api/v1/admin/ai-config/usage-stats", async (request) => {
    const auth = await requireAiAdmin(request);
    const deletedCount = await clearAiUsageStats();
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.ai_usage_cleared",
      targetType: "ai_agent_usage",
      targetId: "plushkin",
      summary: `Очищена статистика затрат ИИ-агента «Плюшкин» (удалено записей: ${deletedCount})`,
      metadata: { deletedCount },
      ipAddress: request.ip,
    });
    return { ok: true, deletedCount };
  });

  app.get("/api/v1/admin/ai-config/pool", async (request) => {
    await requireAiAdmin(request);
    const cfg = await getPublicAiConfig();
    const offline = (error: string): AgentPoolStatusDTO => ({
      available: false,
      service: "lsm-plushkin-pool-supervisor",
      poolMode: cfg.poolMode,
      minWorkers: cfg.poolMinWorkers,
      maxWorkers: cfg.poolMaxWorkers,
      desiredWorkers: cfg.poolDesiredWorkers,
      maxSessionsPerWorker: cfg.poolMaxSessionsPerWorker,
      scaleUpUtilizationPct: cfg.poolScaleUpUtilizationPct,
      scaleDownIdleSec: cfg.poolScaleDownIdleSec,
      maxConcurrentPostProcess: cfg.poolMaxConcurrentPostProcess,
      activeWorkers: 0,
      totalActiveSessions: 0,
      totalCapacity: 0,
      utilizationPct: 0,
      totalMemoryRssMb: 0,
      activePostProcessJobs: 0,
      workers: [],
      recentEvents: [],
      error,
    });
    try {
      const { ok, status, data } = await callPlushkinControl<{ pool: AgentPoolStatusDTO }>(
        "/pool/status",
        { method: "GET", timeoutMs: 5_000, missingMsg: "Агент «Плюшкин» не зарегистрирован" },
      );
      return { pool: ok ? data.pool : offline(`Супервизор пула вернул HTTP ${status}`) };
    } catch (err) {
      return {
        pool: offline(
          err instanceof HttpError
            ? err.message
            : err instanceof Error
              ? `Сервис ai-agent недоступен: ${err.message}`
              : "Сервис ai-agent недоступен",
        ),
      };
    }
  });

  app.post("/api/v1/admin/ai-config/pool/scale", async (request) => {
    const auth = await requireAiAdmin(request);
    const data = parseBody(
      scaleAgentPoolSchema,
      request.body ?? {},
      "Некорректные параметры масштабирования",
    );
    const {
      ok,
      status,
      data: resp,
    } = await callPlushkinControl<{ ok: boolean; pool: AgentPoolStatusDTO }>("/pool/scale", {
      timeoutMs: 12_000,
      missingStatus: 404,
      missingMsg: "Сервис агента «Плюшкин» не зарегистрирован",
      body: data,
    });
    if (!ok) throw new HttpError(502, `Ошибка масштабирования HTTP ${status}`);
    if (data.action === "set_desired" && typeof data.desiredWorkers === "number")
      await updateAiConfig({ poolDesiredWorkers: data.desiredWorkers }, auth.sub);
    else if (data.action === "scale_up" || data.action === "scale_down")
      await updateAiConfig({ poolDesiredWorkers: Math.max(1, resp.pool.activeWorkers) }, auth.sub);
    void recordAuditLog({
      actorId: auth.sub,
      actorName: auth.displayName,
      actorRole: auth.role,
      action: "admin.ai_pool_scaled",
      targetType: "ai_agent_pool",
      targetId: "plushkin",
      summary: `Масштабирование пула «Плюшкин» (${data.action}) → активных воркеров: ${resp.pool.activeWorkers}`,
      metadata: {
        action: data.action,
        desiredWorkers: data.desiredWorkers ?? null,
        workerId: data.workerId ?? null,
        activeWorkers: resp.pool.activeWorkers,
      },
      ipAddress: request.ip,
    });
    return { ok: true, pool: resp.pool };
  });
}
