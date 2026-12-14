import type {
  ReleaseFeedPublicDTO,
  ReleaseFeedRunResultDTO,
  ReleaseRunDTO,
  UpdateReleaseFeedInput,
} from "@lsm/shared/client";
import {
  Camera,
  CheckCircle2,
  Eye,
  Loader2,
  Megaphone,
  RefreshCw,
  Rocket,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { AdminReleaseChannelCard } from "./AdminReleaseChannelCard";

interface AdminReleaseChannelsSectionProps {
  token: string;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}

const INP =
  "w-full rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-white outline-none focus:border-violet-500/60";

export function AdminReleaseChannelsSection({
  token,
  onNotice,
  onError,
}: AdminReleaseChannelsSectionProps) {
  const [feeds, setFeeds] = useState<ReleaseFeedPublicDTO[]>([]);
  const [runs, setRuns] = useState<ReleaseRunDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [bootstrapToken, setBootstrapToken] = useState("");
  const [busyFeedId, setBusyFeedId] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<{
    feedName: string;
    res: ReleaseFeedRunResultDTO;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.listAdminReleaseChannels(token);
      setFeeds(data.feeds);
      setRuns(data.runs);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось загрузить автоканалы");
    } finally {
      setLoading(false);
    }
  }, [token, onError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleBootstrap = async () => {
    setBootstrapping(true);
    try {
      const res = await api.bootstrapAdminReleaseChannels(token, {
        githubToken: bootstrapToken.trim() || null,
        autoSubscribeEmployees: true,
      });
      setFeeds(res.feeds);
      setBootstrapToken("");
      onNotice(
        `Готово: создано каналов ${res.createdChannels}, лент ${res.createdFeeds}, подписок ${res.subscribedMembers}`,
      );
      await loadData();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Ошибка инициализации автоканалов");
    } finally {
      setBootstrapping(false);
    }
  };

  const handleSave = async (feedId: string, patch: UpdateReleaseFeedInput): Promise<boolean> => {
    setBusyFeedId(feedId);
    try {
      await api.updateAdminReleaseChannel(token, feedId, patch);
      onNotice("Настройки автоканала сохранены");
      await loadData();
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось сохранить автоканал");
      return false;
    } finally {
      setBusyFeedId(null);
    }
  };

  const handleRun = async (feed: ReleaseFeedPublicDTO, dryRun: boolean) => {
    setBusyFeedId(feed.id);
    try {
      const res = await api.runAdminReleaseChannel(token, feed.id, {
        dryRun,
        force: true,
        includeScreenshots: true,
      });
      if (dryRun) {
        setPreviewResult({ feedName: feed.name, res });
        onNotice(`Предпросмотр «${feed.name}» готов (скриншотов: ${res.screenshotsCount})`);
      } else if (res.ok) {
        onNotice(
          `Опубликовано в канал «${feed.conversationTitle ?? feed.name}» (скриншотов: ${res.screenshotsCount})`,
        );
      } else {
        onError(res.error || res.summary || "Ошибка запуска");
      }
      await loadData();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Ошибка выполнения автоканала");
    } finally {
      setBusyFeedId(null);
    }
  };

  const handleSyncMembers = async (feed: ReleaseFeedPublicDTO) => {
    setBusyFeedId(feed.id);
    try {
      const res = await api.syncAdminReleaseChannelMembers(token, feed.id);
      onNotice(`Подписано новых сотрудников в «${feed.name}»: ${res.subscribedCount}`);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось синхронизировать участников");
    } finally {
      setBusyFeedId(null);
    }
  };

  const handleDelete = async (feed: ReleaseFeedPublicDTO) => {
    setBusyFeedId(feed.id);
    try {
      await api.deleteAdminReleaseChannel(token, feed.id);
      onNotice(`Автоканал «${feed.name}» удалён (история сообщений в канале сохранена)`);
      await loadData();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось удалить автоканал");
    } finally {
      setBusyFeedId(null);
    }
  };

  return (
    <div id="ai-sec-release-channels" className="space-y-4">
      <section className="rounded-2xl border border-white/[0.08] bg-surface p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Megaphone className="h-4 w-4 text-violet-300" />
              Автоканалы обновлений Плюшкина
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Плюшкин отслеживает репозитории Comms, LSM.AI и LSM AI Reviewer, готовит рассказы о
              новых функциях, краткие чейнджлоги и реальные скриншоты, и публикует их в публичные
              каналы.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-surface-elevated px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Обновить
          </button>
        </div>

        <div className="rounded-xl border border-violet-500/20 bg-violet-500/[0.06] p-3.5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-violet-200">
            <Rocket className="h-3.5 w-3.5" />
            Быстрая инициализация 3 каналов (LSM.Comms, LSM.AI, LSM AI Reviewer)
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={bootstrapToken}
              onChange={(e) => setBootstrapToken(e.target.value)}
              placeholder="GitHub Fine-grained PAT (read-only Contents) для приватных репо LSM.AI и Reviewer"
              className={INP}
            />
            <button
              type="button"
              onClick={() => void handleBootstrap()}
              disabled={bootstrapping}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {bootstrapping ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Rocket className="h-3.5 w-3.5" />
              )}
              Создать / обновить 3 автоканала
            </button>
          </div>
          <p className="text-[11px] text-slate-400">
            Токен шифруется AES-256-GCM в БД и никогда не возвращается в браузер. Все текущие и
            новые сотрудники по SSO подписываются на каналы автоматически.
          </p>
        </div>
      </section>

      {loading && feeds.length === 0 ? (
        <div className="flex items-center justify-center rounded-2xl border border-white/[0.08] bg-surface p-8 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Загрузка автоканалов...
        </div>
      ) : feeds.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-surface p-6 text-center text-xs text-slate-400">
          Автоканалы ещё не настроены. Нажмите «Создать / обновить 3 автоканала» выше.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {feeds.map((feed) => (
            <AdminReleaseChannelCard
              key={feed.id}
              feed={feed}
              busy={busyFeedId === feed.id}
              onRun={(f, dry) => void handleRun(f, dry)}
              onSyncMembers={(f) => void handleSyncMembers(f)}
              onSave={handleSave}
              onDelete={(f) => void handleDelete(f)}
            />
          ))}
        </div>
      )}

      {previewResult && (
        <section className="rounded-2xl border border-violet-500/30 bg-surface p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-semibold text-white">
              Предпросмотр поста: {previewResult.feedName}
            </div>
            <button
              type="button"
              onClick={() => setPreviewResult(null)}
              className="text-xs text-slate-400 hover:text-white"
            >
              Закрыть
            </button>
          </div>
          {previewResult.res.screenshotLabels && previewResult.res.screenshotLabels.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {previewResult.res.screenshotLabels.map((lbl) => (
                <span
                  key={lbl}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300"
                >
                  <Camera className="h-3 w-3" />
                  {lbl}
                </span>
              ))}
            </div>
          )}
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-black/30 p-3 text-xs text-slate-200">
            {previewResult.res.previewMarkdown || previewResult.res.summary}
          </pre>
        </section>
      )}

      {runs.length > 0 && (
        <section className="rounded-2xl border border-white/[0.08] bg-surface p-4 space-y-2.5">
          <div className="text-sm font-semibold text-white">Журнал проверок и публикаций</div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  {["Время", "Статус", "Тег / SHA", "Коммиты", "Скриншоты", "Итог"].map((h) => (
                    <th key={h} className="py-2 pr-3">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {runs.slice(0, 20).map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 pr-3 whitespace-nowrap text-slate-400">
                      {new Date(r.createdAt).toLocaleString("ru-RU")}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 text-slate-200">
                        {r.status === "published" ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        ) : r.status === "error" ? (
                          <XCircle className="h-3.5 w-3.5 text-rose-400" />
                        ) : (
                          <Eye className="h-3.5 w-3.5 text-sky-400" />
                        )}
                        {r.status}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                      {r.releaseTag || r.toSha?.slice(0, 7) || "—"}
                    </td>
                    <td className="py-2 pr-3 text-slate-300">{r.commitCount}</td>
                    <td className="py-2 pr-3 text-slate-300">{r.screenshotsCount}</td>
                    <td className="py-2 text-slate-200 break-words">
                      {r.error ? <span className="text-rose-400">{r.error}</span> : r.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
