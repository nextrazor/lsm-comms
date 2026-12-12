import type {
  AdminAgentDTO,
  AdminOverviewDTO,
  AdminUserDTO,
  AgentMode,
  AuditLogDTO,
  ClientReleaseChannel,
  ClientReleaseDTO,
  ClientReleasePlatform,
  PublicUser,
  SystemSettingsDTO,
  WebhookDeliveryDTO,
} from "@lsm/shared/client";
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  HardDrive,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  Trash2,
  Unlock,
  Upload,
  Users,
  Video,
  Webhook,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { AdminAiConfigTab } from "./AdminAiConfigTab";
import { AdminTableSkeleton } from "./Skeletons";
import { Button, Modal } from "./ui/Primitives";

type AdminTab = "users" | "quotas" | "audit" | "webhooks" | "ai" | "releases";
interface AdminPanelProps {
  token: string;
  currentUser: PublicUser;
  onResetUserPassword?: (userId: string, newPassword: string) => Promise<void>;
  onUsersChanged?: () => void;
}

const AUDIT_ACTION_OPTIONS: Array<[string, string]> = [
  ["all", "Все события"],
  ["auth.register", "Регистрация"],
  ["auth.login_success", "Успешный вход"],
  ["auth.login_failed", "Неудачный вход"],
  ["auth.login_blocked", "Вход заблокированного"],
  ["admin.user_role_changed", "Смена роли"],
  ["admin.user_blocked", "Блокировка пользователя"],
  ["admin.user_unblocked", "Разблокировка пользователя"],
  ["admin.user_password_reset", "Сброс пароля"],
  ["admin.settings_updated", "Изменение квот/политик"],
  ["admin.agent_created", "Регистрация ИИ-агента"],
  ["admin.agent_updated", "Обновление ИИ-агента"],
  ["admin.webhook_retried", "Повтор вебхука"],
  ["admin.release_published", "Публикация релиза клиента"],
  ["admin.release_updated", "Обновление релиза клиента"],
  ["admin.release_deleted", "Удаление релиза клиента"],
  ["meeting.ended", "Завершение встречи"],
  ["meeting.recording_started", "Старт записи"],
  ["meeting.recording_stopped", "Стоп записи"],
  ["meeting.agent_invited", "Подключение ИИ-агента"],
  ["meeting.agent_removed", "Отключение ИИ-агента"],
];
const INP =
  "rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-white outline-none focus:border-violet-500/60";
const SEL =
  "rounded-lg border border-white/10 bg-surface px-2.5 py-1.5 text-xs text-slate-200 outline-none";
const CARD = "rounded-xl border border-white/[0.06] bg-surface";
const TH =
  "border-b border-white/[0.06] bg-surface-subtle text-[11px] uppercase tracking-wider text-slate-400";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 Б";
  const units = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
  let v = bytes;
  let idx = 0;
  while (v >= 1024 && idx < units.length - 1) {
    v /= 1024;
    idx++;
  }
  return `${v >= 10 || idx === 0 ? Math.round(v) : v.toFixed(1)} ${units[idx]}`;
}
function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function AdminPanel({
  token,
  currentUser,
  onResetUserPassword,
  onUsersChanged,
}: AdminPanelProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>("users");
  const [overview, setOverview] = useState<AdminOverviewDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [usersList, setUsersList] = useState<AdminUserDTO[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [debouncedUserSearch, setDebouncedUserSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [blockedFilter, setBlockedFilter] = useState("all");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [quotaDrafts, setQuotaDrafts] = useState<Record<string, string>>({});
  const [blockModalUser, setBlockModalUser] = useState<AdminUserDTO | null>(null);
  const [blockReason, setBlockReason] = useState("");
  const [resetModalUser, setResetModalUser] = useState<AdminUserDTO | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState("");
  const [settingsForm, setSettingsForm] = useState<SystemSettingsDTO | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogDTO[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditActionFilter, setAuditActionFilter] = useState("all");
  const [auditSearch, setAuditSearch] = useState("");
  const [debouncedAuditSearch, setDebouncedAuditSearch] = useState("");
  const [agents, setAgents] = useState<AdminAgentDTO[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryDTO[]>([]);
  const [webhookStatusFilter, setWebhookStatusFilter] = useState("all");
  const [webhookEventFilter, setWebhookEventFilter] = useState("all");
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [newAgentOpen, setNewAgentOpen] = useState(false);
  const [newAgent, setNewAgent] = useState({
    slug: "",
    displayName: "",
    webhookUrl: "",
    webhookSecret: "",
    defaultMode: "passive_notetaker" as AgentMode,
  });
  const [creatingAgent, setCreatingAgent] = useState(false);
  const [releases, setReleases] = useState<ClientReleaseDTO[]>([]);
  const [releaseFile, setReleaseFile] = useState<File | null>(null);
  const [releasePlatform, setReleasePlatform] =
    useState<ClientReleasePlatform>("desktop_mac_arm64");
  const [releaseChannel, setReleaseChannel] = useState<ClientReleaseChannel>("stable");
  const [releaseVersion, setReleaseVersion] = useState("0.2.0");
  const [releaseVersionCode, setReleaseVersionCode] = useState("2");
  const [releaseMinSupported, setReleaseMinSupported] = useState("");
  const [releaseMandatory, setReleaseMandatory] = useState(false);
  const [releaseNotes, setReleaseNotes] = useState("");
  const [uploadingRelease, setUploadingRelease] = useState(false);
  const [releaseUploadProgress, setReleaseUploadProgress] = useState(0);
  const [busyReleaseId, setBusyReleaseId] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const activeReqRef = useRef(0);
  const seqRef = useRef({ overview: 0, users: 0, audit: 0, webhooks: 0, releases: 0 });
  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((p) => (p === msg ? null : p)), 4000);
  }, []);
  const runTracked = useCallback(
    async (
      key: keyof typeof seqRef.current,
      fn: (isCurrent: () => boolean) => Promise<void>,
      fallbackErr: string,
    ) => {
      const seq = ++seqRef.current[key];
      activeReqRef.current += 1;
      setLoading(true);
      setError(null);
      try {
        await fn(() => mountedRef.current && seq === seqRef.current[key]);
      } catch (e) {
        if (mountedRef.current && seq === seqRef.current[key])
          setError(e instanceof Error ? e.message : fallbackErr);
      } finally {
        activeReqRef.current = Math.max(0, activeReqRef.current - 1);
        if (mountedRef.current && activeReqRef.current === 0) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedUserSearch(userSearch), 220);
    return () => window.clearTimeout(t);
  }, [userSearch]);
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedAuditSearch(auditSearch), 220);
    return () => window.clearTimeout(t);
  }, [auditSearch]);

  const loadOverview = useCallback(
    () =>
      runTracked(
        "overview",
        async (ok) => {
          const res = await api.getAdminOverview(token);
          if (ok()) {
            setOverview(res.overview);
            setSettingsForm(res.overview.settings);
          }
        },
        "Не удалось загрузить обзор",
      ),
    [token, runTracked],
  );
  const loadUsers = useCallback(
    () =>
      runTracked(
        "users",
        async (ok) => {
          const res = await api.listAdminUsers(token, {
            q: debouncedUserSearch,
            role: roleFilter,
            blocked: blockedFilter,
          });
          if (!ok()) return;
          setUsersList(res.users);
          setQuotaDrafts((prev) => {
            const n = { ...prev };
            for (const u of res.users)
              if (n[u.id] === undefined)
                n[u.id] = u.storageQuotaMb != null ? String(u.storageQuotaMb) : "";
            return n;
          });
        },
        "Не удалось загрузить пользователей",
      ),
    [token, debouncedUserSearch, roleFilter, blockedFilter, runTracked],
  );
  const loadAudit = useCallback(
    () =>
      runTracked(
        "audit",
        async (ok) => {
          const res = await api.listAuditLogs(token, {
            action: auditActionFilter,
            q: debouncedAuditSearch,
            limit: 80,
          });
          if (ok()) {
            setAuditLogs(res.logs);
            setAuditTotal(res.total);
          }
        },
        "Не удалось загрузить журнал аудита",
      ),
    [token, auditActionFilter, debouncedAuditSearch, runTracked],
  );
  const loadWebhooks = useCallback(
    () =>
      runTracked(
        "webhooks",
        async (ok) => {
          const [a, w] = await Promise.all([
            api.listAdminAgents(token),
            api.listAdminWebhooks(token, {
              status: webhookStatusFilter,
              event: webhookEventFilter,
              limit: 80,
            }),
          ]);
          if (ok()) {
            setAgents(a.agents);
            setDeliveries(w.deliveries);
          }
        },
        "Не удалось загрузить вебхуки",
      ),
    [token, webhookStatusFilter, webhookEventFilter, runTracked],
  );
  const loadReleases = useCallback(
    () =>
      runTracked(
        "releases",
        async (ok) => {
          const res = await api.listAdminReleases(token);
          if (ok()) setReleases(res.releases);
        },
        "Не удалось загрузить список релизов",
      ),
    [token, runTracked],
  );

  const loadActiveTab = useCallback(
    async (includeOverview = false) => {
      const tasks: Array<Promise<void>> = [];
      if (includeOverview) tasks.push(loadOverview());
      if (activeTab === "users") tasks.push(loadUsers());
      else if (activeTab === "audit") tasks.push(loadAudit());
      else if (activeTab === "webhooks") tasks.push(loadWebhooks());
      else if (activeTab === "releases") tasks.push(loadReleases());
      else if (activeTab === "quotas" && !includeOverview) tasks.push(loadOverview());
      await Promise.all(tasks);
    },
    [activeTab, loadOverview, loadUsers, loadAudit, loadWebhooks, loadReleases],
  );

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);
  useEffect(() => {
    if (activeTab === "users") void loadUsers();
  }, [activeTab, loadUsers]);
  useEffect(() => {
    if (activeTab === "audit") void loadAudit();
  }, [activeTab, loadAudit]);
  useEffect(() => {
    if (activeTab === "webhooks") void loadWebhooks();
  }, [activeTab, loadWebhooks]);
  useEffect(() => {
    if (activeTab === "releases") void loadReleases();
  }, [activeTab, loadReleases]);
  useEffect(() => {
    if (activeTab === "quotas" && !settingsForm) void loadOverview();
  }, [activeTab, settingsForm, loadOverview]);

  const runUserAction = async (
    userId: string,
    fn: () => Promise<void>,
    fallbackErr: string,
    refreshOv = true,
  ) => {
    setBusyUserId(userId);
    setError(null);
    try {
      await fn();
      await loadActiveTab(refreshOv);
    } catch (e) {
      setError(e instanceof Error ? e.message : fallbackErr);
    } finally {
      setBusyUserId(null);
    }
  };
  const handleSaveQuota = async (u: AdminUserDTO) => {
    const raw = (quotaDrafts[u.id] ?? "").trim();
    const parsed = raw === "" ? null : Number(raw);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 10))
      return setError("Индивидуальная квота должна быть пустой (по умолчанию) или не менее 10 МБ");
    await runUserAction(
      u.id,
      async () => {
        await api.updateAdminUser(token, u.id, { storageQuotaMb: parsed });
        showNotice(`Квота для ${u.displayName} обновлена`);
      },
      "Ошибка сохранения квоты",
      false,
    );
  };
  const handleSelectReleaseFile = (file: File | null) => {
    setReleaseFile(file);
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".dmg") || (lower.endsWith(".zip") && lower.includes("mac")))
      setReleasePlatform(lower.includes("x64") ? "desktop_mac_x64" : "desktop_mac_arm64");
    else if (lower.endsWith(".exe"))
      setReleasePlatform(lower.includes("portable") ? "desktop_win_portable" : "desktop_win_x64");
    else if (lower.endsWith(".apk"))
      setReleasePlatform(lower.includes("universal") ? "android_universal" : "android_arm64");
    const m = file.name
      .replace(/\.(dmg|zip|exe|apk)$/i, "")
      .replace(/(?:-android-arm64|-android-universal|-arm64|-x64|-mac)$/i, "")
      .match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
    if (m?.[1]) setReleaseVersion(m[1]);
  };
  const handlePublishRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!releaseFile) return setError("Выберите файл релиза (.dmg, .zip, .exe или .apk)");
    setUploadingRelease(true);
    setReleaseUploadProgress(0);
    setError(null);
    try {
      const form = new FormData();
      form.append("platform", releasePlatform);
      form.append("channel", releaseChannel);
      form.append("version", releaseVersion.trim());
      form.append("versionCode", String(Math.max(1, Number(releaseVersionCode) || 1)));
      form.append("mandatory", releaseMandatory ? "true" : "false");
      if (releaseMinSupported.trim())
        form.append("minSupportedVersion", releaseMinSupported.trim());
      form.append("releaseNotes", releaseNotes.trim());
      form.append("file", releaseFile, releaseFile.name);
      const res = await api.uploadAdminRelease(token, form, setReleaseUploadProgress);
      showNotice(`Релиз ${res.release.platform} v${res.release.version} опубликован`);
      setReleaseFile(null);
      setReleaseNotes("");
      setReleaseUploadProgress(0);
      await loadActiveTab(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось опубликовать релиз");
    } finally {
      setUploadingRelease(false);
    }
  };

  const storagePct =
    overview && overview.storage.globalQuotaBytes > 0
      ? Math.min(
          100,
          Math.round((overview.storage.totalBytes / overview.storage.globalQuotaBytes) * 100),
        )
      : 0;

  return (
    <div
      data-testid="admin-panel"
      className="flex h-full flex-col overflow-hidden bg-canvas text-fg"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] bg-surface px-5 py-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/20 text-violet-300">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-white">
              Панель администрирования LSM.Comms
            </h1>
            <p className="text-xs text-slate-400">
              Пользователи, квоты хранилища, аудит безопасности и ИИ-агенты
            </p>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          data-testid="admin-refresh-btn"
          onClick={() => void loadActiveTab(true)}
          icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />}
        >
          Обновить
        </Button>
      </div>
      {error && (
        <div
          data-testid="admin-error-banner"
          className="mx-5 mt-3 flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300 hover:text-white"
          >
            ✕
          </button>
        </div>
      )}
      {notice && (
        <div
          data-testid="admin-notice-banner"
          className="mx-5 mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{notice}</span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
        {overview && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className={`${CARD} p-3.5`}>
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Пользователи</span>
                <Users className="h-4 w-4 text-sky-400" />
              </div>
              <div className="mt-1.5 text-xl font-semibold text-white">{overview.users.total}</div>
              <div className="mt-1 text-[11px] text-slate-400">
                {overview.users.admins} адм · {overview.users.employees} сотр ·{" "}
                {overview.users.guests} гост ·{" "}
                <span className="text-rose-300">{overview.users.blocked} заблок.</span>
              </div>
            </div>
            <div className={`${CARD} p-3.5`}>
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Встречи и записи</span>
                <Video className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-1.5 text-xl font-semibold text-white">
                {overview.meetings.active} актив.{" "}
                <span className="text-sm font-normal text-slate-400">
                  / {overview.meetings.total}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                Записей: {overview.meetings.recordingsCompleted} готово (
                {overview.meetings.recordingsTotal} всего)
              </div>
            </div>
            <div className={`${CARD} p-3.5`}>
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Хранилище S3</span>
                <HardDrive className="h-4 w-4 text-amber-400" />
              </div>
              <div className="mt-1.5 text-xl font-semibold text-white">
                {formatBytes(overview.storage.totalBytes)}
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-amber-400 transition-all"
                  style={{ width: `${storagePct}%` }}
                />
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                {storagePct}% от квоты {formatBytes(overview.storage.globalQuotaBytes)}
              </div>
            </div>
            <div className={`${CARD} p-3.5`}>
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Вебхуки агентов</span>
                <Webhook className="h-4 w-4 text-violet-400" />
              </div>
              <div className="mt-1.5 text-xl font-semibold text-white">
                {overview.webhooks.delivered}{" "}
                <span className="text-sm font-normal text-slate-400">
                  / {overview.webhooks.total}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                В очереди: {overview.webhooks.pending} ·{" "}
                <span className={overview.webhooks.failed > 0 ? "text-rose-300" : ""}>
                  Ошибок: {overview.webhooks.failed}
                </span>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.06] pb-2">
          {(
            [
              ["users", "Пользователи и доступ", Users],
              ["quotas", "Квоты и политики", HardDrive],
              ["audit", "Аудит безопасности", Activity],
              ["webhooks", "ИИ-агенты и вебхуки", Webhook],
              ["ai", "ИИ-агент Плюшкин", Bot],
              ["releases", "Обновления клиентов", Download],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              data-testid={`admin-tab-${id}`}
              onClick={() => setActiveTab(id)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${activeTab === id ? "bg-violet-500/25 text-violet-200 border border-violet-400/30" : "text-slate-400 hover:bg-white/5 hover:text-slate-200 border border-transparent"}`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {activeTab === "users" && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  type="text"
                  data-testid="admin-users-search"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Поиск по имени или email..."
                  className="w-full rounded-lg border border-white/10 bg-surface py-1.5 pl-8 pr-3 text-xs text-white placeholder-slate-500 outline-none focus:border-violet-500/60"
                />
              </div>
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className={SEL}
              >
                <option value="all">Все роли</option>
                <option value="admin">Администраторы</option>
                <option value="employee">Сотрудники</option>
                <option value="guest">Гости</option>
              </select>
              <select
                value={blockedFilter}
                onChange={(e) => setBlockedFilter(e.target.value)}
                className={SEL}
              >
                <option value="all">Все статусы</option>
                <option value="false">Активные</option>
                <option value="true">Заблокированные</option>
              </select>
            </div>
            {loading && usersList.length === 0 ? (
              <AdminTableSkeleton rows={5} />
            ) : (
              <div className={`overflow-x-auto ${CARD}`}>
                <table className="w-full text-left text-xs">
                  <thead className={TH}>
                    <tr>
                      <th className="px-3 py-2.5">Пользователь</th>
                      <th className="px-3 py-2.5">Роль</th>
                      <th className="px-3 py-2.5">Занято S3</th>
                      <th className="px-3 py-2.5">Квота (МБ)</th>
                      <th className="px-3 py-2.5">Статус</th>
                      <th className="px-3 py-2.5 text-right">Действия</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {usersList.map((u) => {
                      const isSelf = u.id === currentUser.id;
                      const busy = busyUserId === u.id;
                      return (
                        <tr
                          key={u.id}
                          data-testid={`admin-user-row-${u.id}`}
                          className="hover:bg-white/[0.02]"
                        >
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2.5">
                              <div
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[11px] font-semibold text-white ${getAvatarGradient(u.id)}`}
                              >
                                {getInitials(u.displayName)}
                              </div>
                              <div>
                                <div className="font-medium text-white flex items-center gap-1.5">
                                  {u.displayName}
                                  {isSelf && (
                                    <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] text-violet-300">
                                      Вы
                                    </span>
                                  )}
                                  {u.isBlocked && (
                                    <span
                                      data-testid={`admin-user-blocked-badge-${u.id}`}
                                      className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300"
                                    >
                                      Заблокирован
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-400">{u.email}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <select
                              data-testid={`admin-user-role-${u.id}`}
                              value={u.role}
                              disabled={isSelf || busy}
                              onChange={(e) => {
                                const next = e.target.value as "admin" | "employee" | "guest";
                                if (u.role !== next)
                                  void runUserAction(
                                    u.id,
                                    async () => {
                                      await api.updateAdminUser(token, u.id, { role: next });
                                      showNotice(`Роль ${u.displayName} → ${next}`);
                                      onUsersChanged?.();
                                    },
                                    "Ошибка смены роли",
                                  );
                              }}
                              className="rounded border border-white/10 bg-surface-elevated px-2 py-1 text-xs text-slate-200 outline-none disabled:opacity-50"
                            >
                              <option value="admin">Админ</option>
                              <option value="employee">Сотрудник</option>
                              <option value="guest">Гость</option>
                            </select>
                          </td>
                          <td className="px-3 py-2.5 text-slate-300">
                            <div>{formatBytes(u.totalStorageBytes)}</div>
                            <div className="text-[10px] text-slate-500">
                              лимит {u.effectiveQuotaMb} МБ
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min={10}
                                placeholder={String(u.effectiveQuotaMb)}
                                data-testid={`admin-user-quota-input-${u.id}`}
                                value={quotaDrafts[u.id] ?? ""}
                                onChange={(e) =>
                                  setQuotaDrafts((p) => ({ ...p, [u.id]: e.target.value }))
                                }
                                className="w-20 rounded border border-white/10 bg-surface-elevated px-2 py-1 text-xs text-white outline-none"
                              />
                              <button
                                type="button"
                                data-testid={`admin-user-quota-save-${u.id}`}
                                disabled={busy}
                                onClick={() => void handleSaveQuota(u)}
                                title="Сохранить квоту"
                                className="rounded border border-white/10 bg-surface-elevated p-1 text-slate-300 hover:bg-violet-500/20 hover:text-white disabled:opacity-50"
                              >
                                <Save className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-[11px]">
                            {u.isBlocked ? (
                              <span className="text-rose-300">
                                {u.blockedReason || "Заблокирован"}
                              </span>
                            ) : (
                              <span className="text-emerald-400">Активен</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {onResetUserPassword && (
                                <button
                                  type="button"
                                  data-testid={`admin-user-reset-pw-${u.id}`}
                                  disabled={busy}
                                  onClick={() => {
                                    setResetModalUser(u);
                                    setResetPasswordValue("");
                                  }}
                                  title="Сбросить пароль"
                                  className="rounded border border-white/10 bg-surface-elevated p-1.5 text-slate-300 hover:bg-amber-500/20 hover:text-amber-200 disabled:opacity-50"
                                >
                                  <KeyRound className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {!isSelf &&
                                (u.isBlocked ? (
                                  <button
                                    type="button"
                                    data-testid={`admin-user-unblock-${u.id}`}
                                    disabled={busy}
                                    onClick={() =>
                                      void runUserAction(
                                        u.id,
                                        async () => {
                                          await api.updateAdminUser(token, u.id, {
                                            isBlocked: false,
                                            blockedReason: null,
                                          });
                                          showNotice(`Пользователь ${u.displayName} разблокирован`);
                                          onUsersChanged?.();
                                        },
                                        "Ошибка разблокировки",
                                      )
                                    }
                                    className="flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/15 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                                  >
                                    <Unlock className="h-3 w-3" />
                                    Разблок.
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    data-testid={`admin-user-block-${u.id}`}
                                    disabled={busy}
                                    onClick={() => {
                                      setBlockModalUser(u);
                                      setBlockReason("");
                                    }}
                                    className="flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                                  >
                                    <Lock className="h-3 w-3" />
                                    Блок
                                  </button>
                                ))}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {usersList.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                          Пользователи не найдены.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === "quotas" && settingsForm && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingSettings(true);
              setError(null);
              try {
                const res = await api.updateAdminSettings(token, {
                  maxAttachmentMb: Number(settingsForm.maxAttachmentMb),
                  defaultUserStorageQuotaMb: Number(settingsForm.defaultUserStorageQuotaMb),
                  globalStorageQuotaGb: Number(settingsForm.globalStorageQuotaGb),
                  allowAudioVideoRecording: settingsForm.allowAudioVideoRecording,
                  maxRecordingDurationMinutes: Number(settingsForm.maxRecordingDurationMinutes),
                });
                setSettingsForm(res.settings);
                showNotice("Системные квоты и политики записи сохранены");
                await loadActiveTab(true);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Ошибка сохранения настроек");
              } finally {
                setSavingSettings(false);
              }
            }}
            className={`max-w-2xl space-y-4 ${CARD} p-4`}
          >
            <div>
              <h2 className="text-sm font-semibold text-white">
                Квоты хранилища и политики записи
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Ограничения проверяются на бэкенде при каждой загрузке вложений и запуске записи
                встреч.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {(
                [
                  [
                    "Макс. размер одного вложения (МБ)",
                    "maxAttachmentMb",
                    "admin-setting-max-attachment-mb",
                    1,
                    2048,
                  ],
                  [
                    "Квота хранилища на пользователя (МБ)",
                    "defaultUserStorageQuotaMb",
                    "admin-setting-user-quota-mb",
                    10,
                    102400,
                  ],
                  [
                    "Глобальная квота сервера (ГБ)",
                    "globalStorageQuotaGb",
                    "admin-setting-global-quota-gb",
                    1,
                    100000,
                  ],
                  [
                    "Макс. длительность записи (минуты)",
                    "maxRecordingDurationMinutes",
                    "admin-setting-max-recording-min",
                    5,
                    1440,
                  ],
                ] as const
              ).map(([lbl, key, testId, min, max]) => (
                <label key={key} className="block space-y-1">
                  <span className="text-xs font-medium text-slate-300">{lbl}</span>
                  <input
                    type="number"
                    min={min}
                    max={max}
                    data-testid={testId}
                    value={settingsForm[key]}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, [key]: Number(e.target.value) })
                    }
                    className={`w-full px-3 py-1.5 ${INP}`}
                  />
                </label>
              ))}
            </div>
            <label className="flex items-center gap-2.5 rounded-lg border border-white/[0.06] bg-surface-subtle p-3 cursor-pointer">
              <input
                type="checkbox"
                data-testid="admin-setting-allow-av-recording"
                checked={settingsForm.allowAudioVideoRecording}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, allowAudioVideoRecording: e.target.checked })
                }
                className="h-4 w-4 rounded border-white/20 bg-surface-elevated accent-violet-500"
              />
              <div>
                <div className="text-xs font-medium text-white">
                  Разрешить аудио/видео запись встреч (Egress)
                </div>
                <div className="text-[11px] text-slate-400">
                  При отключении запуск новых записей заблокируется (HTTP 403).
                </div>
              </div>
            </label>
            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                data-testid="admin-settings-save-btn"
                loading={savingSettings}
                icon={<Save className="h-3.5 w-3.5" />}
              >
                {savingSettings ? "Сохранение..." : "Сохранить политики"}
              </Button>
            </div>
          </form>
        )}

        {activeTab === "audit" && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  type="text"
                  data-testid="admin-audit-search"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Поиск по описанию, имени или IP..."
                  className="w-full rounded-lg border border-white/10 bg-surface py-1.5 pl-8 pr-3 text-xs text-white placeholder-slate-500 outline-none focus:border-violet-500/60"
                />
              </div>
              <select
                data-testid="admin-audit-action-filter"
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value)}
                className={SEL}
              >
                {AUDIT_ACTION_OPTIONS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            {loading && auditLogs.length === 0 ? (
              <AdminTableSkeleton rows={6} />
            ) : (
              <div className={`overflow-x-auto ${CARD}`}>
                <table className="w-full text-left text-xs">
                  <thead className={TH}>
                    <tr>
                      <th className="px-3 py-2.5">Время</th>
                      <th className="px-3 py-2.5">Актор</th>
                      <th className="px-3 py-2.5">Событие</th>
                      <th className="px-3 py-2.5">Описание</th>
                      <th className="px-3 py-2.5">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-white/[0.02]">
                        <td className="whitespace-nowrap px-3 py-2 text-slate-400">
                          {formatDateTime(log.createdAt)}
                        </td>
                        <td className="px-3 py-2 text-white">
                          {log.actorName}{" "}
                          <span className="text-[10px] text-slate-500">({log.actorRole})</span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] ${log.action.includes("failed") || log.action.includes("blocked") ? "bg-rose-500/20 text-rose-300" : log.action.startsWith("admin.") ? "bg-violet-500/20 text-violet-300" : "bg-sky-500/15 text-sky-300"}`}
                          >
                            {log.action}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-200">{log.summary}</td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-slate-400">
                          {log.ipAddress || "—"}
                        </td>
                      </tr>
                    ))}
                    {auditLogs.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-3 py-6 text-center text-slate-400">
                          Записей аудита по заданным фильтрам нет.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <div className="border-t border-white/[0.06] px-3 py-2 text-[11px] text-slate-400">
                  Показано {auditLogs.length} из {auditTotal} событий
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === "webhooks" && (
          <div className="space-y-5">
            <div className={`${CARD} p-4 space-y-3`}>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">Зарегистрированные ИИ-агенты</h2>
                  <p className="text-xs text-slate-400">
                    Подписание событий через HMAC-SHA256 и автоматический retry при сбое.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="admin-add-agent-btn"
                  onClick={() => setNewAgentOpen((v) => !v)}
                  icon={<Plus className="h-3.5 w-3.5" />}
                >
                  {newAgentOpen ? "Скрыть форму" : "Добавить агента"}
                </Button>
              </div>
              {newAgentOpen && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setCreatingAgent(true);
                    setError(null);
                    try {
                      await api.registerAdminAgent(token, {
                        ...newAgent,
                        slug: newAgent.slug.trim(),
                        displayName: newAgent.displayName.trim(),
                        webhookUrl: newAgent.webhookUrl.trim(),
                        webhookSecret: newAgent.webhookSecret.trim(),
                        capabilities: [
                          "voice_listen",
                          "voice_speak",
                          "chat_read",
                          "chat_write",
                          "recording_read",
                        ],
                      });
                      showNotice(`Агент «${newAgent.displayName}» зарегистрирован`);
                      setNewAgentOpen(false);
                      setNewAgent({
                        slug: "",
                        displayName: "",
                        webhookUrl: "",
                        webhookSecret: "",
                        defaultMode: "passive_notetaker",
                      });
                      await loadActiveTab(false);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Ошибка регистрации агента");
                    } finally {
                      setCreatingAgent(false);
                    }
                  }}
                  className="grid grid-cols-1 gap-2.5 rounded-lg border border-violet-500/30 bg-surface-subtle p-3 sm:grid-cols-2"
                >
                  <input
                    type="text"
                    required
                    value={newAgent.slug}
                    onChange={(e) => setNewAgent((p) => ({ ...p, slug: e.target.value }))}
                    placeholder="slug (например: my-notetaker)"
                    className={INP}
                  />
                  <input
                    type="text"
                    required
                    value={newAgent.displayName}
                    onChange={(e) => setNewAgent((p) => ({ ...p, displayName: e.target.value }))}
                    placeholder="Отображаемое имя"
                    className={INP}
                  />
                  <input
                    type="url"
                    required
                    value={newAgent.webhookUrl}
                    onChange={(e) => setNewAgent((p) => ({ ...p, webhookUrl: e.target.value }))}
                    placeholder="http://agent-host:4020/webhook"
                    className={INP}
                  />
                  <input
                    type="text"
                    required
                    minLength={8}
                    value={newAgent.webhookSecret}
                    onChange={(e) => setNewAgent((p) => ({ ...p, webhookSecret: e.target.value }))}
                    placeholder="HMAC-секрет (мин. 8 символов)"
                    className={INP}
                  />
                  <select
                    value={newAgent.defaultMode}
                    onChange={(e) =>
                      setNewAgent((p) => ({ ...p, defaultMode: e.target.value as AgentMode }))
                    }
                    className={INP}
                  >
                    <option value="passive_notetaker">passive_notetaker</option>
                    <option value="active_voice">active_voice</option>
                  </select>
                  <Button type="submit" variant="primary" size="sm" loading={creatingAgent}>
                    {creatingAgent ? "Создание..." : "Создать агента"}
                  </Button>
                </form>
              )}
              <div className="divide-y divide-white/[0.05]">
                {agents.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <div>
                      <div className="font-medium text-white flex items-center gap-2">
                        <Bot className="h-3.5 w-3.5 text-violet-400" />
                        {a.displayName}
                        <code className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300">
                          @{a.slug}
                        </code>
                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                          {a.defaultMode}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                        {a.webhookUrl}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void api
                            .updateAdminAgent(token, a.id, { enabled: !a.enabled })
                            .then(() => {
                              showNotice(
                                `Агент ${a.displayName} ${a.enabled ? "отключён" : "включён"}`,
                              );
                              void loadActiveTab(false);
                            })
                            .catch((err) => setError(err instanceof Error ? err.message : "Ошибка"))
                        }
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${a.enabled ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-200" : "border-white/10 bg-surface-elevated text-slate-400"}`}
                      >
                        {a.enabled ? "Включён" : "Выключен"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void api
                            .deleteAdminAgent(token, a.id)
                            .then(() => {
                              showNotice(`Агент «${a.displayName}» удалён`);
                              void loadActiveTab(false);
                            })
                            .catch((err) => setError(err instanceof Error ? err.message : "Ошибка"))
                        }
                        title="Удалить агента"
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                {agents.length === 0 && (
                  <div className="py-4 text-center text-xs text-slate-400">
                    Агенты пока не зарегистрированы.
                  </div>
                )}
              </div>
            </div>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-white">Журнал доставки вебхуков</h2>
                <div className="flex items-center gap-2">
                  <select
                    data-testid="admin-webhook-event-filter"
                    value={webhookEventFilter}
                    onChange={(e) => setWebhookEventFilter(e.target.value)}
                    className={SEL}
                  >
                    <option value="all">Все события</option>
                    <option value="agent.session.requested">agent.session.requested</option>
                    <option value="agent.session.terminated">agent.session.terminated</option>
                    <option value="call.ended">call.ended</option>
                    <option value="recording.ready">recording.ready</option>
                  </select>
                  <select
                    data-testid="admin-webhook-status-filter"
                    value={webhookStatusFilter}
                    onChange={(e) => setWebhookStatusFilter(e.target.value)}
                    className={SEL}
                  >
                    <option value="all">Все статусы</option>
                    <option value="delivered">Доставлено</option>
                    <option value="pending">В очереди / ретрай</option>
                    <option value="failed">Ошибка</option>
                  </select>
                </div>
              </div>
              {loading && deliveries.length === 0 ? (
                <AdminTableSkeleton rows={5} />
              ) : (
                <div className={`overflow-x-auto ${CARD}`}>
                  <table className="w-full text-left text-xs">
                    <thead className={TH}>
                      <tr>
                        <th className="px-3 py-2.5">Время</th>
                        <th className="px-3 py-2.5">Агент</th>
                        <th className="px-3 py-2.5">Событие</th>
                        <th className="px-3 py-2.5">Статус</th>
                        <th className="px-3 py-2.5">Попытки</th>
                        <th className="px-3 py-2.5">Детали</th>
                        <th className="px-3 py-2.5 text-right">Повтор</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04]">
                      {deliveries.map((d) => (
                        <tr
                          key={d.id}
                          data-testid={`admin-webhook-row-${d.id}`}
                          className="hover:bg-white/[0.02]"
                        >
                          <td className="whitespace-nowrap px-3 py-2 text-slate-400">
                            {formatDateTime(d.createdAt)}
                          </td>
                          <td className="px-3 py-2 text-white">{d.agentName}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-sky-300">
                            {d.event}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2">
                            {d.status === "delivered" ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                Доставлено
                              </span>
                            ) : d.status === "pending" ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-300">
                                <Clock className="h-3 w-3" />
                                Ретрай
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] text-rose-300">
                                <XCircle className="h-3 w-3" />
                                Ошибка
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-300">
                            {d.attempts}/{d.maxAttempts}
                            {d.lastStatusCode != null && (
                              <span className="ml-1 text-slate-500">({d.lastStatusCode})</span>
                            )}
                          </td>
                          <td
                            className="max-w-xs truncate px-3 py-2 text-slate-400"
                            title={d.lastError || ""}
                          >
                            {d.lastError ||
                              (d.deliveredAt
                                ? `OK в ${formatDateTime(d.deliveredAt)}`
                                : "В очереди")}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right">
                            <button
                              type="button"
                              data-testid={`admin-webhook-retry-${d.id}`}
                              disabled={retryingId === d.id}
                              onClick={() => {
                                setRetryingId(d.id);
                                setError(null);
                                void api
                                  .retryAdminWebhook(token, d.id)
                                  .then((r) => {
                                    if (r.ok) showNotice("Вебхук доставлен повторно");
                                    else
                                      setError(
                                        r.error || `Повтор завершился со статусом ${r.status}`,
                                      );
                                    void loadActiveTab(true);
                                  })
                                  .catch((err) =>
                                    setError(err instanceof Error ? err.message : "Ошибка"),
                                  )
                                  .finally(() => setRetryingId(null));
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2 py-1 text-[11px] text-slate-200 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Повторить
                            </button>
                          </td>
                        </tr>
                      ))}
                      {deliveries.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-3 py-6 text-center text-slate-400">
                            Доставок вебхуков пока нет.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "releases" && (
          <div className="space-y-4">
            <form
              onSubmit={(e) => void handlePublishRelease(e)}
              className={`${CARD} p-4 space-y-3`}
            >
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Публикация нового релиза (Self-Hosted Update Hub)
                </h2>
                <p className="text-xs text-slate-400">
                  Загрузите .dmg / .zip (macOS), Setup/Portable .exe (Windows) или .apk (Android).
                  Хранится в вашем SeaweedFS S3 и проверяется по SHA-256.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="admin-release-file-input"
                    className="mb-1 block text-[11px] font-medium text-slate-300"
                  >
                    Файл сборки (.dmg, .zip, .exe, .apk)
                  </label>
                  <input
                    id="admin-release-file-input"
                    type="file"
                    data-testid="admin-release-file-input"
                    accept=".dmg,.zip,.exe,.apk"
                    onChange={(e) => handleSelectReleaseFile(e.target.files?.[0] ?? null)}
                    className="w-full rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-slate-200 file:mr-2.5 file:rounded file:border-0 file:bg-violet-600/80 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="admin-release-platform"
                    className="mb-1 block text-[11px] font-medium text-slate-300"
                  >
                    Платформа
                  </label>
                  <select
                    id="admin-release-platform"
                    data-testid="admin-release-platform"
                    value={releasePlatform}
                    onChange={(e) => setReleasePlatform(e.target.value as ClientReleasePlatform)}
                    className={`w-full py-2 ${INP}`}
                  >
                    <option value="desktop_mac_arm64">macOS Apple Silicon (arm64)</option>
                    <option value="desktop_mac_x64">macOS Intel (x64)</option>
                    <option value="desktop_win_x64">Windows Setup (NSIS x64)</option>
                    <option value="desktop_win_portable">Windows Portable (x64)</option>
                    <option value="android_arm64">Android APK (arm64-v8a)</option>
                    <option value="android_universal">Android APK (Universal)</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="admin-release-channel"
                    className="mb-1 block text-[11px] font-medium text-slate-300"
                  >
                    Канал
                  </label>
                  <select
                    id="admin-release-channel"
                    data-testid="admin-release-channel"
                    value={releaseChannel}
                    onChange={(e) => setReleaseChannel(e.target.value as ClientReleaseChannel)}
                    className={`w-full py-2 ${INP}`}
                  >
                    <option value="stable">stable (Продакшн)</option>
                    <option value="beta">beta (Тест)</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="admin-release-version"
                    className="mb-1 block text-[11px] font-medium text-slate-300"
                  >
                    Версия (SemVer)
                  </label>
                  <input
                    id="admin-release-version"
                    type="text"
                    required
                    data-testid="admin-release-version"
                    value={releaseVersion}
                    onChange={(e) => setReleaseVersion(e.target.value)}
                    placeholder="0.2.0"
                    className={`w-full ${INP}`}
                  />
                </div>
                <div>
                  <label
                    htmlFor="admin-release-build"
                    className="mb-1 block text-[11px] font-medium text-slate-300"
                  >
                    Build / versionCode
                  </label>
                  <input
                    id="admin-release-build"
                    type="number"
                    min={1}
                    data-testid="admin-release-build"
                    value={releaseVersionCode}
                    onChange={(e) => setReleaseVersionCode(e.target.value)}
                    className={`w-full ${INP}`}
                  />
                </div>
                <div>
                  <label
                    htmlFor="admin-release-min-version"
                    className="mb-1 block text-[11px] font-medium text-slate-300"
                  >
                    Мин. поддерживаемая версия
                  </label>
                  <input
                    id="admin-release-min-version"
                    type="text"
                    data-testid="admin-release-min-version"
                    value={releaseMinSupported}
                    onChange={(e) => setReleaseMinSupported(e.target.value)}
                    placeholder="например, 0.1.0"
                    className={`w-full ${INP}`}
                  />
                </div>
                <label className="flex items-center gap-2 pt-5 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="admin-release-mandatory"
                    checked={releaseMandatory}
                    onChange={(e) => setReleaseMandatory(e.target.checked)}
                    className="rounded border-white/20 bg-surface-elevated"
                  />
                  Обязательное обновление
                </label>
              </div>
              <div>
                <label
                  htmlFor="admin-release-notes"
                  className="mb-1 block text-[11px] font-medium text-slate-300"
                >
                  Список изменений (Release notes)
                </label>
                <textarea
                  id="admin-release-notes"
                  rows={2}
                  data-testid="admin-release-notes"
                  value={releaseNotes}
                  onChange={(e) => setReleaseNotes(e.target.value)}
                  placeholder="Что нового в этой версии..."
                  className={`w-full px-3 py-2 ${INP}`}
                />
              </div>
              {uploadingRelease && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-slate-300">
                    <span>Загрузка и расчёт SHA-256 / SHA-512...</span>
                    <span>{releaseUploadProgress}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full bg-violet-500 transition-all"
                      style={{ width: `${releaseUploadProgress}%` }}
                    />
                  </div>
                </div>
              )}
              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  data-testid="admin-release-submit-btn"
                  disabled={uploadingRelease || !releaseFile}
                  loading={uploadingRelease}
                  icon={<Upload className="h-3.5 w-3.5" />}
                >
                  {uploadingRelease ? "Публикация..." : "Опубликовать релиз"}
                </Button>
              </div>
            </form>
            <div className={`overflow-x-auto ${CARD}`}>
              <table className="w-full text-left text-xs">
                <thead className={TH}>
                  <tr>
                    <th className="px-3 py-2.5">Платформа</th>
                    <th className="px-3 py-2.5">Версия</th>
                    <th className="px-3 py-2.5">Файл и размер</th>
                    <th className="px-3 py-2.5">SHA-256</th>
                    <th className="px-3 py-2.5">Статус</th>
                    <th className="px-3 py-2.5 text-right">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {releases.map((rel) => (
                    <tr
                      key={rel.id}
                      data-testid={`admin-release-row-${rel.id}`}
                      className="hover:bg-white/[0.02]"
                    >
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="font-medium text-white">{rel.platform}</div>
                        <div className="text-[11px] text-slate-400">{rel.channel}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="font-semibold text-sky-300">
                          v{rel.version} (build {rel.versionCode})
                        </div>
                        {rel.mandatory && (
                          <span className="mt-0.5 inline-block rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                            Обязательное
                          </span>
                        )}
                        {rel.minSupportedVersion && (
                          <div className="text-[10px] text-slate-400">
                            Мин.: v{rel.minSupportedVersion}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="max-w-[220px] truncate text-slate-200">{rel.fileName}</div>
                        <div className="text-[11px] text-slate-400">
                          {formatBytes(rel.sizeBytes)} · {formatDateTime(rel.createdAt)}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(rel.sha256);
                            showNotice("SHA-256 скопирован в буфер обмена");
                          }}
                          className="inline-flex items-center gap-1 rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-slate-300 hover:bg-white/[0.12]"
                          title={rel.sha256}
                        >
                          {rel.sha256.slice(0, 12)}…<Copy className="h-2.5 w-2.5" />
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {rel.isActive ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Активен
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-600/30 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                            <XCircle className="h-3 w-3" />
                            Отключён
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <a
                            href={rel.downloadUrl}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-surface-elevated px-2 py-1 text-[11px] text-slate-200"
                            title="Скачать"
                          >
                            <Download className="h-3 w-3" />
                          </a>
                          <button
                            type="button"
                            data-testid={`admin-release-toggle-${rel.id}`}
                            disabled={busyReleaseId === rel.id}
                            onClick={() => {
                              setBusyReleaseId(rel.id);
                              setError(null);
                              void api
                                .updateAdminRelease(token, rel.id, { isActive: !rel.isActive })
                                .then(() => {
                                  showNotice(
                                    rel.isActive ? "Релиз снят с раздачи" : "Релиз активирован",
                                  );
                                  void loadActiveTab(false);
                                })
                                .catch((err) =>
                                  setError(err instanceof Error ? err.message : "Ошибка"),
                                )
                                .finally(() => setBusyReleaseId(null));
                            }}
                            className="rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-[11px] text-slate-200 disabled:opacity-50"
                          >
                            {rel.isActive ? "Откатить" : "Активировать"}
                          </button>
                          <button
                            type="button"
                            data-testid={`admin-release-delete-${rel.id}`}
                            disabled={busyReleaseId === rel.id}
                            onClick={() => {
                              setBusyReleaseId(rel.id);
                              setError(null);
                              void api
                                .deleteAdminRelease(token, rel.id)
                                .then(() => {
                                  showNotice("Релиз удалён");
                                  void loadActiveTab(false);
                                })
                                .catch((err) =>
                                  setError(err instanceof Error ? err.message : "Ошибка"),
                                )
                                .finally(() => setBusyReleaseId(null));
                            }}
                            title="Удалить релиз"
                            className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {releases.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                        Опубликованных релизов пока нет. Загрузите сборки через форму выше или{" "}
                        <code>pnpm release:publish</code>.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === "ai" && (
          <AdminAiConfigTab token={token} onNotice={showNotice} onError={setError} />
        )}
      </div>

      <Modal
        open={Boolean(blockModalUser)}
        onClose={() => {
          if (!blockModalUser || busyUserId !== blockModalUser.id) setBlockModalUser(null);
        }}
        title={blockModalUser ? `Заблокировать ${blockModalUser.displayName}?` : ""}
        subtitle="Активные сессии и WebSocket будут отключены мгновенно."
        icon={
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/20 text-rose-300">
            <Lock className="h-4 w-4" />
          </div>
        }
        ariaLabel={blockModalUser ? `Заблокировать ${blockModalUser.displayName}` : undefined}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setBlockModalUser(null)}>
              Отмена
            </Button>
            <Button
              variant="danger"
              size="sm"
              data-testid="admin-block-confirm-btn"
              disabled={!blockModalUser || busyUserId === blockModalUser.id}
              onClick={() =>
                blockModalUser &&
                void runUserAction(
                  blockModalUser.id,
                  async () => {
                    await api.updateAdminUser(token, blockModalUser.id, {
                      isBlocked: true,
                      blockedReason: blockReason.trim() || null,
                    });
                    showNotice(`Пользователь ${blockModalUser.displayName} заблокирован`);
                    setBlockModalUser(null);
                    setBlockReason("");
                    onUsersChanged?.();
                  },
                  "Ошибка блокировки",
                )
              }
            >
              Заблокировать
            </Button>
          </>
        }
      >
        <input
          type="text"
          data-testid="admin-block-reason-input"
          value={blockReason}
          onChange={(e) => setBlockReason(e.target.value)}
          placeholder="Причина блокировки (необязательно)"
          className="w-full rounded-lg border border-white/10 bg-surface-elevated px-3 py-2 text-xs text-white placeholder-slate-500 outline-none focus:border-rose-500/60"
        />
      </Modal>

      <Modal
        open={Boolean(resetModalUser)}
        onClose={() => {
          if (!resetModalUser || busyUserId !== resetModalUser.id) setResetModalUser(null);
        }}
        title={resetModalUser ? `Сброс пароля для ${resetModalUser.displayName}` : ""}
        ariaLabel={resetModalUser ? `Сброс пароля для ${resetModalUser.displayName}` : undefined}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setResetModalUser(null)}>
              Отмена
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={
                !resetModalUser || busyUserId === resetModalUser.id || resetPasswordValue.length < 8
              }
              onClick={() => {
                if (!resetModalUser || !onResetUserPassword) return;
                if (resetPasswordValue.length < 8)
                  return setError("Новый пароль должен быть не короче 8 символов");
                void runUserAction(
                  resetModalUser.id,
                  async () => {
                    await onResetUserPassword(resetModalUser.id, resetPasswordValue);
                    showNotice(`Пароль для ${resetModalUser.displayName} обновлён`);
                    setResetModalUser(null);
                    setResetPasswordValue("");
                  },
                  "Ошибка сброса пароля",
                  false,
                );
              }}
            >
              Обновить пароль
            </Button>
          </>
        }
      >
        <input
          type="password"
          minLength={8}
          value={resetPasswordValue}
          onChange={(e) => setResetPasswordValue(e.target.value)}
          placeholder="Новый пароль (минимум 8 символов)"
          className="w-full rounded-lg border border-white/10 bg-surface-elevated px-3 py-2 text-xs text-white placeholder-slate-500 outline-none focus:border-amber-500/60"
        />
      </Modal>
    </div>
  );
}
