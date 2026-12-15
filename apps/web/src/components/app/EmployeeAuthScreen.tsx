import {
  type AuthProvidersProbeStatus,
  DEFAULT_OIDC_LABEL,
  deriveAuthScreenViewState,
  shouldAutoStartSso,
} from "@lsm/shared/client";
import { Loader2, Shield } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LsmLogoMark } from "../LsmLogoMark";

const AUTO_SSO_SESSION_KEY = "lsm_comms_auto_sso_origin";

function buildWebOidcLoginUrl(): string {
  const isDesktop =
    typeof window !== "undefined" &&
    "lsmDesktop" in window &&
    Boolean((window as { lsmDesktop?: unknown }).lsmDesktop);
  const params = new URLSearchParams();
  if (isDesktop) params.set("client", "desktop");
  const curPath =
    typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/";
  if (curPath.startsWith("/") && !curPath.startsWith("//") && curPath !== "/") {
    params.set("next", curPath);
  }
  const qs = params.toString();
  return qs ? `/api/v1/auth/oidc/login?${qs}` : "/api/v1/auth/oidc/login";
}

function readAutoSsoOrigin(): string | null {
  try {
    return typeof sessionStorage !== "undefined"
      ? sessionStorage.getItem(AUTO_SSO_SESSION_KEY)
      : null;
  } catch {
    return null;
  }
}

function writeAutoSsoOrigin(origin: string): void {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(AUTO_SSO_SESSION_KEY, origin);
    }
  } catch {
    /* ignore storage limits */
  }
}

export function EmployeeAuthScreen(props: {
  providersStatus?: AuthProvidersProbeStatus;
  oidcEnabled: boolean;
  localAuthEnabled?: boolean;
  oidcLabel?: string;
  oidcExchanging?: boolean;
  suppressAutoSso?: boolean;
  hasStoredToken?: boolean;
  authError: string | null;
  authErrorStatus?: number;
  onClearError: () => void;
  onSubmit: (payload: {
    mode: "login" | "register";
    email: string;
    password: string;
    confirmPassword: string;
    displayName: string;
  }) => Promise<void>;
}) {
  const {
    providersStatus = "ok",
    oidcEnabled,
    localAuthEnabled = true,
    oidcLabel = DEFAULT_OIDC_LABEL,
    oidcExchanging = false,
    suppressAutoSso = false,
    hasStoredToken = false,
    authError,
    authErrorStatus,
    onClearError,
    onSubmit,
  } = props;
  const [mode, setMode] = useState<"login" | "register">("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [redirectingSso, setRedirectingSso] = useState(false);
  const autoTriggeredOriginRef = useRef<string | null>(readAutoSsoOrigin());
  const inpCls =
    "h-10 w-full rounded-lg border border-white/[0.12] bg-[var(--lsm-bg)] px-3 text-sm text-slate-100 placeholder-slate-400 focus:border-[var(--lsm-accent)] focus:outline-none transition";

  const currentOrigin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "http://localhost";
  const viewState = useMemo(
    () =>
      deriveAuthScreenViewState({
        probeStatus: providersStatus,
        probedServerUrl: providersStatus === "ok" ? currentOrigin : null,
        currentServerUrl: currentOrigin,
        oidcEnabled,
        localAuthEnabled,
        errorMessage: authError,
        errorStatus: authErrorStatus,
      }),
    [providersStatus, currentOrigin, oidcEnabled, localAuthEnabled, authError, authErrorStatus],
  );
  const ssoBusy = oidcExchanging || redirectingSso;

  const startSsoLogin = useCallback(() => {
    onClearError();
    setRedirectingSso(true);
    window.location.href = buildWebOidcLoginUrl();
  }, [onClearError]);

  useEffect(() => {
    if (
      !shouldAutoStartSso({
        oidcOnly: viewState.oidcOnly,
        probedServerUrl: providersStatus === "ok" ? currentOrigin : null,
        lastAutoTriggeredUrl: autoTriggeredOriginRef.current,
        ssoBusy,
        hasError: Boolean(authError),
        serverExpanded: false,
        suppressAutoSso,
        hasStoredToken,
      })
    ) {
      return;
    }
    autoTriggeredOriginRef.current = currentOrigin;
    writeAutoSsoOrigin(currentOrigin);
    startSsoLogin();
  }, [
    viewState.oidcOnly,
    providersStatus,
    currentOrigin,
    ssoBusy,
    authError,
    suppressAutoSso,
    hasStoredToken,
    startSsoLogin,
  ]);

  const effectiveOidcLabel = viewState.providersMatchedCurrentServer
    ? oidcLabel
    : DEFAULT_OIDC_LABEL;

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--lsm-bg)] p-5">
      <div className="w-full max-w-[400px] rounded-xl border border-white/[0.08] bg-[var(--lsm-surface)] p-7 shadow-xl">
        <div className="mb-6 flex items-center gap-3">
          <LsmLogoMark className="h-9 w-9" iconClassName="h-[18px] w-[18px]" />
          <div>
            <h1 className="text-[17px] font-semibold tracking-tight text-white">LSM.Comms</h1>
            <p className="text-xs text-slate-400">Корпоративные коммуникации</p>
          </div>
        </div>
        {authError && (
          <div
            data-testid="auth-error"
            className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200"
          >
            {authError}
          </div>
        )}
        {viewState.oidcOnly ? (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-slate-300">
              Авторизация сотрудников выполняется через корпоративную учётную запись (SSO). Если
              страница входа не открылась автоматически, нажмите кнопку ниже.
            </p>
            <button
              type="button"
              data-testid="oidc-login-btn"
              disabled={ssoBusy}
              onClick={startSsoLogin}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[var(--lsm-accent)] px-4 py-2.5 text-center text-sm font-medium leading-snug text-white shadow-sm hover:bg-[var(--lsm-accent-hover)] disabled:opacity-60 transition"
            >
              {ssoBusy ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Shield className="h-4 w-4 shrink-0" />
              )}
              <span>
                {oidcExchanging
                  ? "Завершаем вход через SSO…"
                  : redirectingSso
                    ? "Переходим на страницу SSO…"
                    : `Войти через ${effectiveOidcLabel}`}
              </span>
            </button>
          </div>
        ) : (
          <>
            <div className="lsm-segment-track mb-5 grid grid-cols-2 rounded-lg p-1 text-xs font-medium">
              {(["login", "register"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    setConfirm("");
                    onClearError();
                  }}
                  className={`rounded-md py-1.5 transition ${mode === m ? "lsm-segment-active" : "text-slate-400 hover:text-slate-200"}`}
                >
                  {m === "login" ? "Вход" : "Регистрация"}
                </button>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onSubmit({ mode, email, password, confirmPassword: confirm, displayName });
              }}
              className="space-y-3.5"
            >
              {mode === "register" && (
                <div className="space-y-1">
                  <label
                    htmlFor="auth-display-name"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Имя и фамилия
                  </label>
                  <input
                    id="auth-display-name"
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Иван Петров"
                    className={inpCls}
                  />
                </div>
              )}
              <div className="space-y-1">
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300">
                  Корпоративный email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.local"
                  className={inpCls}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300">
                  Пароль
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === "register" ? 8 : 1}
                  data-testid="auth-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "Минимум 8 символов" : "Введите пароль"}
                  className={inpCls}
                />
              </div>
              {mode === "register" && (
                <div className="space-y-1">
                  <label
                    htmlFor="auth-confirm-password"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Повторите пароль
                  </label>
                  <input
                    id="auth-confirm-password"
                    type="password"
                    required
                    minLength={8}
                    data-testid="register-confirm-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    placeholder="Повторите пароль"
                    className={`h-10 w-full rounded-lg border bg-[var(--lsm-bg)] px-3 text-sm text-slate-100 placeholder-slate-400 focus:outline-none transition ${confirm && password !== confirm ? "border-rose-500/70 focus:border-rose-500" : "border-white/[0.12] focus:border-[var(--lsm-accent)]"}`}
                  />
                  {confirm && password !== confirm && (
                    <p className="mt-1 text-xs text-rose-400">Пароли не совпадают</p>
                  )}
                </div>
              )}
              <button
                type="submit"
                className="mt-1 h-10 w-full rounded-lg bg-[var(--lsm-accent)] px-4 text-sm font-medium text-white hover:bg-[var(--lsm-accent-hover)] transition"
              >
                {mode === "register" ? "Создать аккаунт" : "Войти"}
              </button>
            </form>
            {viewState.showSsoButton && (
              <div className="mt-5 border-t border-white/[0.08] pt-4">
                <button
                  type="button"
                  data-testid="oidc-login-btn"
                  disabled={ssoBusy}
                  onClick={startSsoLogin}
                  className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-transparent px-4 py-2 text-center text-xs font-medium leading-snug text-slate-200 hover:bg-white/[0.05] disabled:opacity-60 transition"
                >
                  {ssoBusy ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-400" />
                  ) : (
                    <Shield className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <span>
                    {oidcExchanging
                      ? "Завершаем вход через SSO…"
                      : redirectingSso
                        ? "Переходим на страницу SSO…"
                        : `Войти через ${effectiveOidcLabel}`}
                  </span>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
