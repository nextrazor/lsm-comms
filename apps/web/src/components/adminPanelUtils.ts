import type { AgentMode } from "@lsm/shared/client";
import {
  Activity,
  Bot,
  Download,
  HardDrive,
  MessageSquareHeart,
  Server,
  Users,
  Webhook,
} from "lucide-react";

export type AdminTab =
  | "users"
  | "stand"
  | "quotas"
  | "audit"
  | "webhooks"
  | "ai"
  | "feedback"
  | "releases";

export const ADMIN_TAB_ITEMS = [
  ["users", "Пользователи и доступ", Users],
  ["stand", "Нагрузка стенда", Server],
  ["quotas", "Квоты и политики", HardDrive],
  ["audit", "Аудит безопасности", Activity],
  ["webhooks", "ИИ-агенты и вебхуки", Webhook],
  ["ai", "ИИ-агент Плюшкин", Bot],
  ["feedback", "Обратная связь", MessageSquareHeart],
  ["releases", "Обновления клиентов", Download],
] as const;

export const ADMIN_CLS = {
  inp: "rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs text-white outline-none focus:border-violet-500/60",
  sel: "rounded-lg border border-white/10 bg-surface px-2.5 py-1.5 text-xs text-slate-200 outline-none",
  card: "rounded-xl border border-white/[0.06] bg-surface",
  th: "border-b border-white/[0.06] bg-surface-subtle text-[11px] uppercase tracking-wider text-slate-400",
} as const;

export const EMPTY_ADMIN_AGENT = {
  slug: "",
  displayName: "",
  webhookUrl: "",
  webhookSecret: "",
  defaultMode: "passive_notetaker" as AgentMode,
};

export const AUDIT_ACTION_OPTIONS: Array<[string, string]> = [
  ["all", "Все события"],
  ["auth.register", "Регистрация"],
  ["auth.login_success", "Успешный вход"],
  ["auth.login_failed", "Неудачный вход"],
  ["auth.login_blocked", "Вход заблокированного"],
  ["admin.user_role_changed", "Смена роли"],
  ["admin.user_blocked", "Блокировка пользователя"],
  ["admin.user_unblocked", "Разблокировка пользователя"],
  ["admin.user_password_reset", "Сброс пароля"],
  ["admin.oidc_directory_synced", "Синхронизация каталога SSO"],
  ["admin.settings_updated", "Изменение квот/политик"],
  ["admin.agent_created", "Регистрация ИИ-агента"],
  ["admin.agent_updated", "Обновление ИИ-агента"],
  ["admin.webhook_retried", "Повтор вебхука"],
  ["admin.release_published", "Публикация релиза клиента"],
  ["admin.release_updated", "Обновление релиза клиента"],
  ["admin.release_deleted", "Удаление релиза клиента"],
  ["admin.system_metrics_cleared", "Очистка истории загрузки стенда"],
  ["meeting.ended", "Завершение встречи"],
  ["meeting.recording_started", "Старт записи"],
  ["meeting.recording_stopped", "Стоп записи"],
  ["meeting.agent_invited", "Подключение ИИ-агента"],
  ["meeting.agent_removed", "Отключение ИИ-агента"],
];

export function formatBytes(bytes: number): string {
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

export function formatDateTime(iso: string | null): string {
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
