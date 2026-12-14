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
