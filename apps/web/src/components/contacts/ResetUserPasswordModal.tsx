import type { PublicUser } from "@lsm/shared/client";
import { Check, Copy, Eye, EyeOff, KeyRound, RefreshCw } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { generateTempPassword } from "../../lib/tagHelpers";
import { Button, Input, Modal } from "../ui/Primitives";

export interface ResetUserPasswordModalProps {
  user: PublicUser | null;
  onClose: () => void;
  onResetPassword: (userId: string, newPassword: string) => Promise<void>;
}

export function ResetUserPasswordModal({
  user,
  onClose,
  onResetPassword,
}: ResetUserPasswordModalProps) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [successPassword, setSuccessPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (user) {
      setNewPassword("");
      setConfirmNewPassword("");
      setShowPassword(false);
      setResetError(null);
      setSuccessPassword(null);
      setCopied(false);
    }
  }, [user]);

  const handleClose = () => {
    if (resetting) return;
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || resetting) return;
    if (newPassword.length < 8) {
      setResetError("Пароль должен содержать минимум 8 символов");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setResetError("Пароли не совпадают");
      return;
    }
    setResetting(true);
    setResetError(null);
    try {
      await onResetPassword(user.id, newPassword);
      setSuccessPassword(newPassword);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : "Не удалось сбросить пароль пользователя");
    } finally {
      setResetting(false);
    }
  };

  return (
    <Modal
      open={Boolean(user)}
      onClose={handleClose}
      dirty={!successPassword && (newPassword.length > 0 || confirmNewPassword.length > 0)}
      disabled={resetting}
      testId="reset-password-modal"
      ariaLabel={user ? `Сброс пароля для ${user.displayName}` : "Сброс пароля"}
      size="md"
      icon={
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
          <KeyRound className="h-5 w-5" />
        </div>
      }
      title="Сброс пароля"
      subtitle={user ? `${user.displayName} (${user.email ?? "без email"})` : ""}
    >
      {successPassword ? (
        <div className="space-y-4">
          <div
            data-testid="reset-password-success"
            className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-200"
          >
            Пароль для <span className="font-semibold text-fg">{user?.displayName}</span> успешно
            обновлён. Передайте новый пароль пользователю по защищённому каналу.
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2.5">
            <code className="min-w-0 flex-1 truncate font-mono text-sm text-fg">
              {successPassword}
            </code>
            <Button
              variant="secondary"
              size="xs"
              onClick={() =>
                void navigator.clipboard
                  .writeText(successPassword)
                  .then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  })
                  .catch(() => {})
              }
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Скопировано
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Копировать
                </>
              )}
            </Button>
          </div>
          <div className="flex justify-end">
            <Button data-testid="reset-password-done-btn" onClick={handleClose}>
              Готово
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-fg-muted">Новый пароль</span>
            <button
              type="button"
              data-testid="admin-generate-password-btn"
              disabled={resetting}
              onClick={() => {
                const generated = generateTempPassword();
                setNewPassword(generated);
                setConfirmNewPassword(generated);
                setShowPassword(true);
                setResetError(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-sky-400 hover:bg-surface-hover disabled:opacity-50"
            >
              <RefreshCw className="h-3 w-3" />
              Сгенерировать
            </button>
          </div>
          <div className="relative">
            <Input
              type={showPassword ? "text" : "password"}
              required
              minLength={8}
              maxLength={128}
              data-testid="admin-reset-password-input"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setResetError(null);
              }}
              placeholder="Новый пароль (минимум 8 символов)"
              disabled={resetting}
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              title={showPassword ? "Скрыть пароль" : "Показать пароль"}
              aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
              className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-fg-muted hover:bg-tint hover:text-fg"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <div>
            <Input
              type={showPassword ? "text" : "password"}
              required
              minLength={8}
              maxLength={128}
              data-testid="admin-reset-password-confirm"
              value={confirmNewPassword}
              onChange={(e) => {
                setConfirmNewPassword(e.target.value);
                setResetError(null);
              }}
              placeholder="Повторите новый пароль"
              disabled={resetting}
              className={
                confirmNewPassword && newPassword !== confirmNewPassword ? "border-rose-500/70" : ""
              }
            />
            {confirmNewPassword && newPassword !== confirmNewPassword && (
              <p className="mt-1 text-xs text-rose-400">Пароли не совпадают</p>
            )}
          </div>
          {resetError && (
            <div
              data-testid="reset-password-error"
              className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-2 text-xs text-rose-300"
            >
              {resetError}
            </div>
          )}
          <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
            <Button variant="secondary" disabled={resetting} onClick={handleClose}>
              Отмена
            </Button>
            <button
              type="submit"
              data-testid="submit-reset-password-btn"
              disabled={resetting || newPassword.length < 8 || newPassword !== confirmNewPassword}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              Сбросить пароль
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
