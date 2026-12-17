import type {
  ReleaseFeedPublicDTO,
  ReleaseFeedTriggerMode,
  ReleaseScreenshotMode,
  UpdateReleaseFeedInput,
} from "@lsm/shared/client";
import { Camera, Eye, GitBranch, KeyRound, Loader2, Play, Save, Trash2, Users } from "lucide-react";
import { useState } from "react";

const TRIGGER_LABELS: Record<ReleaseFeedTriggerMode, string> = {
  every_update: "На каждое обновление (сразу после изменений)",
  smart: "Умный (релизы/теги/версии сразу + коммиты раз в день)",
  releases_only: "Только релизы, теги и смена версии",
  daily_digest: "Ежедневный дайджест коммитов",
  manual: "Только ручной запуск",
};

const SCREENSHOT_LABELS: Record<ReleaseScreenshotMode, string> = {
  comms_live: "Точечные live-скриншоты нового в LSM.Comms",
  reviewer_preview: "Точечное превью изменённых вкладок Reviewer",
  repo_media: "Реальные медиа из репо и релизов",
  url_list: "Список URL (Chromium)",
  none: "Без скриншотов",
};

const INP =
  "w-full rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-white outline-none focus:border-violet-500/60";

interface AdminReleaseChannelCardProps {
  feed: ReleaseFeedPublicDTO;
  busy: boolean;
  onRun: (feed: ReleaseFeedPublicDTO, dryRun: boolean) => void;
  onSyncMembers: (feed: ReleaseFeedPublicDTO) => void;
  onSave: (feedId: string, patch: UpdateReleaseFeedInput) => Promise<boolean>;
  onDelete: (feed: ReleaseFeedPublicDTO) => void;
}

export function AdminReleaseChannelCard({
  feed,
  busy,
  onRun,
  onSyncMembers,
  onSave,
  onDelete,
}: AdminReleaseChannelCardProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({
    enabled: feed.enabled,
    branch: feed.branch,
    releasesRepo: feed.releasesRepo ?? "",
    tagPattern: feed.tagPattern,
    triggerMode: feed.triggerMode,
    digestHourUtc: feed.digestHourUtc,
    pollIntervalMinutes: feed.pollIntervalMinutes,
    screenshotMode: feed.screenshotMode,
    maxScreenshots: feed.maxScreenshots,
    autoSubscribeEmployees: feed.autoSubscribeEmployees,
    customPrompt: feed.customPrompt,
    githubToken: "",
  });

  const openEditor = () => {
    setDraft({
      enabled: feed.enabled,
      branch: feed.branch,
      releasesRepo: feed.releasesRepo ?? "",
      tagPattern: feed.tagPattern,
      triggerMode: feed.triggerMode,
      digestHourUtc: feed.digestHourUtc,
      pollIntervalMinutes: feed.pollIntervalMinutes,
      screenshotMode: feed.screenshotMode,
      maxScreenshots: feed.maxScreenshots,
      autoSubscribeEmployees: feed.autoSubscribeEmployees,
      customPrompt: feed.customPrompt,
      githubToken: "",
    });
    setEditing(true);
  };

  const handleSave = async () => {
    const ok = await onSave(feed.id, {
      enabled: draft.enabled,
      branch: draft.branch,
      releasesRepo: draft.releasesRepo.trim() || null,
      tagPattern: draft.tagPattern,
      triggerMode: draft.triggerMode,
      digestHourUtc: draft.digestHourUtc,
      pollIntervalMinutes: draft.pollIntervalMinutes,
      screenshotMode: draft.screenshotMode,
      maxScreenshots: draft.maxScreenshots,
      autoSubscribeEmployees: draft.autoSubscribeEmployees,
      customPrompt: draft.customPrompt,
      ...(draft.githubToken.trim() ? { githubToken: draft.githubToken.trim() } : {}),
    });
    if (ok) setEditing(false);
  };

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-surface p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-white">{feed.name}</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                feed.enabled
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-slate-500/20 text-slate-400"
              }`}
            >
              {feed.enabled ? "Активен" : "На паузе"}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-slate-300">
              <GitBranch className="h-3 w-3" />
              {feed.repoOwner}/{feed.repoName} ({feed.branch})
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-slate-300">
              <Camera className="h-3 w-3" />
              {SCREENSHOT_LABELS[feed.screenshotMode]}
            </span>
            {feed.hasGithubToken && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] text-sky-300">
                <KeyRound className="h-3 w-3" />
                PAT задан
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">
            Канал: <span className="text-slate-200">{feed.conversationTitle ?? "Не привязан"}</span>{" "}
            · Режим: {TRIGGER_LABELS[feed.triggerMode]} · Опрос раз в {feed.pollIntervalMinutes} мин
            {feed.triggerMode === "smart" || feed.triggerMode === "daily_digest"
              ? ` · Дайджест в ${String(feed.digestHourUtc).padStart(2, "0")}:00 UTC`
              : ""}
          </p>
          <p className="text-[11px] text-slate-500">
            Последний релиз/SHA:{" "}
            <code className="text-slate-300">
              {feed.lastPublishedTag || feed.lastPublishedSha?.slice(0, 7) || "—"}
            </code>
            {feed.lastPublishedAt
              ? ` · Опубликовано ${new Date(feed.lastPublishedAt).toLocaleString("ru-RU")}`
              : " · Публикаций ещё не было"}
          </p>
          {feed.lastError && <p className="text-xs text-rose-400">Ошибка: {feed.lastError}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onRun(feed, true)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Eye className="h-3 w-3" />}
            Предпросмотр
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onRun(feed, false)}
            className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
            Опубликовать сейчас
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onSyncMembers(feed)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
            title="Подписать всех текущих сотрудников"
          >
            <Users className="h-3 w-3" />
            Подписать всех
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => (editing ? setEditing(false) : openEditor())}
            className="rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10"
          >
            {editing ? "Отмена" : "Настроить"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onDelete(feed)}
            className="rounded-lg border border-rose-500/20 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
            title="Удалить ленту"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {editing && (
        <div className="border-t border-white/[0.08] pt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-400">Ветка</span>
            <input
              className={INP}
              value={draft.branch}
              onChange={(e) => setDraft({ ...draft, branch: e.target.value })}
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Репозиторий релизов (опционально)</span>
            <input
              className={INP}
              value={draft.releasesRepo}
              placeholder="owner/repo-releases"
              onChange={(e) => setDraft({ ...draft, releasesRepo: e.target.value })}
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Маска тегов</span>
            <input
              className={INP}
              value={draft.tagPattern}
              onChange={(e) => setDraft({ ...draft, tagPattern: e.target.value })}
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Триггер публикаций</span>
            <select
              className={INP}
              value={draft.triggerMode}
              onChange={(e) =>
                setDraft({ ...draft, triggerMode: e.target.value as ReleaseFeedTriggerMode })
              }
            >
              {Object.entries(TRIGGER_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Стратегия скриншотов</span>
            <select
              className={INP}
              value={draft.screenshotMode}
              onChange={(e) =>
                setDraft({ ...draft, screenshotMode: e.target.value as ReleaseScreenshotMode })
              }
            >
              {Object.entries(SCREENSHOT_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Интервал опроса (мин, 5–1440)</span>
            <input
              type="number"
              min={5}
              max={1440}
              className={INP}
              value={draft.pollIntervalMinutes}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  pollIntervalMinutes: Math.max(5, Math.min(1440, Number(e.target.value) || 10)),
                })
              }
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Час дайджеста (UTC 0–23)</span>
            <input
              type="number"
              min={0}
              max={23}
              className={INP}
              value={draft.digestHourUtc}
              onChange={(e) => setDraft({ ...draft, digestHourUtc: Number(e.target.value) || 0 })}
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Макс. скриншотов (0–5)</span>
            <input
              type="number"
              min={0}
              max={5}
              className={INP}
              value={draft.maxScreenshots}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  maxScreenshots: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                })
              }
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="text-slate-400">
              Обновить GitHub PAT (оставьте пустым, чтобы сохранить текущий)
            </span>
            <input
              type="password"
              className={INP}
              value={draft.githubToken}
              placeholder={feed.hasGithubToken ? "•••••••• (сохранён)" : "Токен GitHub"}
              onChange={(e) => setDraft({ ...draft, githubToken: e.target.value })}
            />
          </label>
          <label className="space-y-1 sm:col-span-2 lg:col-span-3">
            <span className="text-slate-400">Редакционные указания Плюшкину</span>
            <textarea
              rows={2}
              className={INP}
              value={draft.customPrompt}
              onChange={(e) => setDraft({ ...draft, customPrompt: e.target.value })}
            />
          </label>
          <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                />
                Включён
              </label>
              <label className="inline-flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={draft.autoSubscribeEmployees}
                  onChange={(e) => setDraft({ ...draft, autoSubscribeEmployees: e.target.checked })}
                />
                Автоподписка сотрудников (вкл. SSO)
              </label>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              Сохранить
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
