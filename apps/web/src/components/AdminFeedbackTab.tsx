import {
  type AdminFeedbackOverviewDTO,
  FEEDBACK_STATUS_META,
  type FeedbackProduct,
  PROVIDER_SEVERITY_LABELS,
  type ProviderIncidentSeverity,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  MessageSquareHeart,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { ADMIN_CLS, formatDateTime } from "./adminPanelUtils";
import { Button } from "./ui/Primitives";

const { inp: INP, sel: SEL, card: CARD } = ADMIN_CLS;

interface AdminFeedbackTabProps {
  token: string;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}

const HEALTH_BADGE: Record<string, string> = {
  operational: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  degraded: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  outage: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  maintenance: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  unknown: "bg-white/5 text-slate-400 border-white/10",
};

export function AdminFeedbackTab({ token, onNotice, onError }: AdminFeedbackTabProps) {
  const [data, setData] = useState<AdminFeedbackOverviewDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [revealedToken, setRevealedToken] = useState<{
    product: FeedbackProduct;
    apiToken: string;
  } | null>(null);
  const [showNewIncident, setShowNewIncident] = useState(false);
  const [incProvider, setIncProvider] = useState("modelproxy");
  const [incProviderName, setIncProviderName] = useState("ModelProxy");
  const [incProductScope, setIncProductScope] = useState<"both" | FeedbackProduct>("both");
  const [incSeverity, setIncSeverity] = useState<ProviderIncidentSeverity>("degraded");
  const [incTitle, setIncTitle] = useState("");
  const [incUserMessage, setIncUserMessage] = useState("");
  const [incExternalUrl, setIncExternalUrl] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.getAdminFeedbackOverview(token));
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось загрузить данные обратной связи");
    } finally {
      setLoading(false);
    }
  }, [token, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (key: string, fn: () => Promise<void>, fallbackErr: string) => {
    setBusyKey(key);
    try {
      await fn();
      await load();
    } catch (e) {
      onError(e instanceof Error ? e.message : fallbackErr);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRotateToken = (product: FeedbackProduct) =>
    void run(
      `rotate:${product}`,
      async () => {
        const res = await api.rotateAdminFeedbackBotToken(token, product);
        setRevealedToken({ product, apiToken: res.apiToken });
        onNotice(`Выпущен новый Feedback API токен для ${product}`);
      },
      "Не удалось перевыпустить токен",
    );

  const handleCreateIncident = () => {
    if (!incTitle.trim() || !incUserMessage.trim()) {
      onError("Укажите заголовок инцидента и сообщение для пользователей");
      return;
    }
    const products: FeedbackProduct[] =
      incProductScope === "both" ? ["lsm_ai", "comms"] : [incProductScope];
    void run(
      "create-incident",
      async () => {
        await api.createAdminProviderIncident(token, {
          provider: incProvider.trim().toLowerCase(),
          providerName: incProviderName.trim() || incProvider.trim(),
          products,
          severity: incSeverity,
          status: "active",
          title: incTitle.trim(),
          description: incUserMessage.trim(),
          userMessage: incUserMessage.trim(),
          externalUrl: incExternalUrl.trim() || null,
          affectedComponents: [],
          keywords: [incProvider.trim().toLowerCase()],
        });
        setIncTitle("");
        setIncUserMessage("");
        setIncExternalUrl("");
        setShowNewIncident(false);
        onNotice("Инцидент провайдера опубликован для первой линии и API");
      },
      "Не удалось создать инцидент провайдера",
    );
  };

  if (loading && !data) {
    return <div className="p-6 text-xs text-slate-400">Загрузка ботов обратной связи...</div>;
  }
  if (!data) return null;

  return (
    <div className="space-y-4 text-xs">
      {revealedToken && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-amber-100">
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold">
              Новый API-ключ для {revealedToken.product === "lsm_ai" ? "LSM.AI" : "LSM.Comms"}{" "}
              (показывается один раз)
            </div>
            <button
              type="button"
              onClick={() => setRevealedToken(null)}
              className="text-[11px] text-amber-300 hover:underline"
            >
              Скрыть
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <code className="flex-1 break-all rounded-lg bg-black/40 px-2.5 py-1.5 font-mono text-[11px]">
              {revealedToken.apiToken}
            </code>
            <Button
              size="xs"
              variant="secondary"
              icon={<Copy className="h-3.5 w-3.5" />}
              onClick={() => {
                void navigator.clipboard?.writeText(revealedToken.apiToken);
                onNotice("API-ключ скопирован в буфер обмена");
              }}
            >
              Копировать
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-amber-200/80">
            Передавайте в заголовке <code>X-Feedback-Token</code> для{" "}
            <code>POST /api/v1/feedback/{revealedToken.product}/tickets</code> и{" "}
            <code>GET /api/v1/feedback/{revealedToken.product}/incidents</code>.
          </p>
        </div>
      )}

      {/* Feedback Bots */}
      <div className="grid gap-3 md:grid-cols-2">
        {data.bots.map((bot) => (
          <div key={bot.id} className={`${CARD} space-y-3 p-4`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquareHeart className="h-4 w-4 text-violet-400" />
                <div>
                  <div className="font-semibold text-white">{bot.botDisplayName}</div>
                  <div className="text-[11px] text-slate-400">
                    @{bot.botUsername} · префикс {bot.ticketPrefix}
                  </div>
                </div>
              </div>
              <span className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                Открыто: {bot.openTicketsCount} / {bot.totalTicketsCount}
              </span>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`feedback-ch-${bot.product}`}
                className="block text-[11px] text-slate-400"
              >
                Канал разбора обращений (посты + комментарии + реакции)
              </label>
              <select
                id={`feedback-ch-${bot.product}`}
                value={bot.channelConversationId ?? ""}
                disabled={busyKey !== null}
                onChange={(e) => {
                  const nextId = e.target.value || null;
                  void run(
                    `ch:${bot.product}`,
                    async () => {
                      await api.updateAdminFeedbackBot(token, bot.product, {
                        channelConversationId: nextId,
                      });
                      onNotice("Канал обратной связи обновлён");
                    },
                    "Не удалось сменить канал",
                  );
                }}
                className={`${SEL} w-full`}
              >
                <option value="">— Не выбран —</option>
                {data.channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} {c.commentsEnabled ? "(комментарии вкл.)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={bot.isEnabled}
                  disabled={busyKey !== null}
                  onChange={(e) =>
                    void run(
                      `en:${bot.product}`,
                      async () => {
                        await api.updateAdminFeedbackBot(token, bot.product, {
                          isEnabled: e.target.checked,
                        });
                        onNotice("Настройка приёма обращений сохранена");
                      },
                      "Не удалось обновить статус бота",
                    )
                  }
                />
                Приём включён
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={bot.autoTriageEnabled}
                  disabled={busyKey !== null}
                  onChange={(e) =>
                    void run(
                      `tr:${bot.product}`,
                      async () => {
                        await api.updateAdminFeedbackBot(token, bot.product, {
                          autoTriageEnabled: e.target.checked,
                        });
                        onNotice("Настройка первой линии сохранена");
                      },
                      "Не удалось обновить первую линию",
                    )
                  }
                />
                Первая линия (L1)
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
              <span className="font-mono text-[11px] text-slate-400">
                API-ключ: {bot.ingestTokenPrefix ? `${bot.ingestTokenPrefix}…` : "не выпущен"}
              </span>
              <Button
                size="xs"
                variant="secondary"
                loading={busyKey === `rotate:${bot.product}`}
                icon={<KeyRound className="h-3.5 w-3.5" />}
                onClick={() => handleRotateToken(bot.product)}
              >
                {bot.hasIngestToken ? "Перевыпустить ключ" : "Выпустить ключ"}
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* L1 Provider Health & Incidents */}
      <div className={`${CARD} space-y-3 p-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-400" />
            <div>
              <div className="font-semibold text-white">
                Первая линия (L1): статус провайдеров и инциденты
              </div>
              <div className="text-[11px] text-slate-400">
                Отдаётся через API <code>GET /api/v1/feedback/incidents</code> и используется ботами
                для предупреждения о проблемах на стороне провайдеров
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant="secondary"
              loading={busyKey === "poll"}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() =>
                void run(
                  "poll",
                  async () => {
                    await api.pollAdminProviderHealth(token);
                    onNotice("Статус провайдеров обновлён");
                  },
                  "Ошибка опроса провайдеров",
                )
              }
            >
              Проверить сейчас
            </Button>
            <Button
              size="xs"
              variant="primary"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => setShowNewIncident((v) => !v)}
            >
              Объявить инцидент
            </Button>
          </div>
        </div>

        {showNewIncident && (
          <div className="space-y-2.5 rounded-xl border border-white/10 bg-black/25 p-3">
            <div className="grid gap-2 sm:grid-cols-4">
              <input
                value={incProvider}
                onChange={(e) => setIncProvider(e.target.value)}
                placeholder="Код (anthropic / openai / modelproxy)"
                className={INP}
              />
              <input
                value={incProviderName}
                onChange={(e) => setIncProviderName(e.target.value)}
                placeholder="Название провайдера"
                className={INP}
              />
              <select
                value={incSeverity}
                onChange={(e) => setIncSeverity(e.target.value as ProviderIncidentSeverity)}
                className={SEL}
              >
                <option value="degraded">Деградация</option>
                <option value="partial_outage">Частичный сбой</option>
                <option value="major_outage">Крупный сбой</option>
                <option value="maintenance">Техработы</option>
              </select>
              <select
                value={incProductScope}
                onChange={(e) => setIncProductScope(e.target.value as "both" | FeedbackProduct)}
                className={SEL}
              >
                <option value="both">LSM.AI + Comms</option>
                <option value="lsm_ai">Только LSM.AI</option>
                <option value="comms">Только Comms</option>
              </select>
            </div>
            <input
              value={incTitle}
              onChange={(e) => setIncTitle(e.target.value)}
              placeholder="Заголовок инцидента (напр., Перегрузка пула Claude в ModelProxy)"
              className={`${INP} w-full`}
            />
            <textarea
              rows={2}
              value={incUserMessage}
              onChange={(e) => setIncUserMessage(e.target.value)}
              placeholder="Сообщение первой линии для пользователей (покажется в боте и API)"
              className={`${INP} w-full`}
            />
            <div className="flex items-center gap-2">
              <input
                value={incExternalUrl}
                onChange={(e) => setIncExternalUrl(e.target.value)}
                placeholder="Ссылка на статус-страницу (необязательно)"
                className={`${INP} flex-1`}
              />
              <Button
                size="xs"
                variant="primary"
                loading={busyKey === "create-incident"}
                onClick={handleCreateIncident}
              >
                Опубликовать
              </Button>
            </div>
          </div>
        )}

        {data.providers.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {data.providers.map((p) => (
              <div
                key={p.provider}
                className="flex items-start justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-slate-100">{p.providerName}</div>
                  <div className="truncate text-[11px] text-slate-400">{p.summary || "—"}</div>
                  <div className="text-[10px] text-slate-500">
                    {formatDateTime(p.lastCheckedAt)}
                    {p.latencyMs !== null ? ` · ${p.latencyMs} мс` : ""}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${HEALTH_BADGE[p.status] ?? HEALTH_BADGE.unknown}`}
                >
                  {p.status}
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-1.5">
          {data.incidents.length === 0 ? (
            <div className="text-[11px] text-slate-400">
              Инцидентов провайдеров пока не зафиксировано.
            </div>
          ) : (
            data.incidents.map((inc) => (
              <div
                key={inc.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {inc.status === "resolved" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    <span className="font-semibold text-white">{inc.providerName}</span>
                    <span className="rounded bg-white/10 px-1.5 py-0.25 text-[10px] text-slate-200">
                      {PROVIDER_SEVERITY_LABELS[inc.severity]}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {inc.products.join(", ")} · {inc.source}
                    </span>
                  </div>
                  <div className="text-slate-200">{inc.title}</div>
                  <div className="text-[11px] text-slate-400">{inc.userMessage}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  {inc.status !== "resolved" && (
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={busyKey === `res:${inc.id}`}
                      onClick={() =>
                        void run(
                          `res:${inc.id}`,
                          async () => {
                            await api.updateAdminProviderIncident(token, inc.id, {
                              status: "resolved",
                            });
                            onNotice("Инцидент отмечен как решённый");
                          },
                          "Не удалось закрыть инцидент",
                        )
                      }
                    >
                      Решено
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="ghost"
                    loading={busyKey === `del:${inc.id}`}
                    icon={<Trash2 className="h-3.5 w-3.5 text-rose-400" />}
                    onClick={() =>
                      void run(
                        `del:${inc.id}`,
                        async () => {
                          await api.deleteAdminProviderIncident(token, inc.id);
                          onNotice("Инцидент удалён");
                        },
                        "Не удалось удалить инцидент",
                      )
                    }
                  >
                    Удалить
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Recent Tickets */}
      <div className={`${CARD} space-y-2.5 p-4`}>
        <div className="font-semibold text-white">
          Последние обращения ({data.recentTickets.length})
        </div>
        {data.recentTickets.length === 0 ? (
          <div className="text-[11px] text-slate-400">Обращений пока нет.</div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {data.recentTickets.map((t) => {
              const st = FEEDBACK_STATUS_META[t.status];
              return (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-violet-300">
                        {t.ticketCode}
                      </span>
                      <span className="text-slate-200">
                        {st.emoji} {st.label}
                      </span>
                      <span className="rounded bg-white/5 px-1.5 py-0.25 text-[10px] text-slate-400">
                        {t.source === "api" ? "API" : "Бот"}
                      </span>
                      <span className="text-slate-300">{t.authorName}</span>
                      {t.attachmentsCount > 0 && (
                        <span className="text-[10px] text-slate-400">📎 {t.attachmentsCount}</span>
                      )}
                    </div>
                    <div className="truncate text-[11px] text-slate-400">{t.summary}</div>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {formatDateTime(t.lastActivityAt)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
