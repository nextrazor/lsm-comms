import {
  type AuthProvidersProbeStatus,
  DEFAULT_OIDC_LABEL,
  isSessionExpiredHttpStatus,
  isSsoRequiredError,
  type PublicUser,
  resolveAuthSessionGate,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../api";
import { unsubscribeCurrentDeviceFromPush } from "../lib/pushClient";
import { DESKTOP_DEVICE_TOKEN_KEY } from "./useDesktopDeviceSync";

const TOKEN_KEY = "lsm_comms_token";

export function useWebAuthSession(opts: { onPreloadWorkspace: () => void }) {
  const { onPreloadWorkspace } = opts;
  const preloadRef = useRef(onPreloadWorkspace);
  preloadRef.current = onPreloadWorkspace;

  const [token, setToken] = useState<string | null>(() => {
    const saved = localStorage.getItem(TOKEN_KEY);
    if (saved) preloadRef.current();
    return saved;
  });
  const [user, setUser] = useState<PublicUser | null>(null);
  const verifiedTokenRef = useRef<string | null>(null);

  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorStatus, setAuthErrorStatus] = useState<number | undefined>(undefined);
  const [providersStatus, setProvidersStatus] = useState<AuthProvidersProbeStatus>("loading");
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [localAuthEnabled, setLocalAuthEnabled] = useState(true);
  const [oidcLabel, setOidcLabel] = useState(DEFAULT_OIDC_LABEL);
  const [oidcExchanging, setOidcExchanging] = useState(false);
  const [suppressAutoSso, setSuppressAutoSso] = useState(false);
  const [sessionVerifyError, setSessionVerifyError] = useState<string | null>(null);
  const [sessionRetrying, setSessionRetrying] = useState(false);
  const verifySeqRef = useRef(0);

  const probeAuthProviders = useCallback(async () => {
    setProvidersStatus("loading");
    try {
      const r = await api.getAuthProviders({ timeoutMs: 8_000 });
      setOidcEnabled(r.oidc);
      setLocalAuthEnabled(r.local);
      setOidcLabel(r.oidcLabel?.trim() || DEFAULT_OIDC_LABEL);
      setProvidersStatus("ok");
    } catch {
      setProvidersStatus("error");
    }
  }, []);

  const commitAuthenticatedSession = useCallback((nextToken: string, nextUser: PublicUser) => {
    localStorage.setItem(TOKEN_KEY, nextToken);
    verifiedTokenRef.current = nextToken;
    setSuppressAutoSso(false);
    setSessionVerifyError(null);
    setAuthError(null);
    setAuthErrorStatus(undefined);
    setToken(nextToken);
    setUser(nextUser);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
    setAuthErrorStatus(undefined);
  }, []);

  const verifySession = useCallback(async (targetToken: string) => {
    const seq = ++verifySeqRef.current;
    setSessionRetrying(true);
    try {
      const r = await api.me(targetToken);
      if (verifySeqRef.current !== seq) return;
      verifiedTokenRef.current = targetToken;
      setUser(r.user);
      setSessionVerifyError(null);
    } catch (err) {
      if (verifySeqRef.current !== seq) return;
      if (err instanceof ApiError && isSessionExpiredHttpStatus(err.status)) {
        localStorage.removeItem(TOKEN_KEY);
        verifiedTokenRef.current = null;
        setToken(null);
        setUser(null);
        setSessionVerifyError(null);
        setAuthError("Сессия истекла. Войдите снова.");
        return;
      }
      setSessionVerifyError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось проверить сессию на сервере.",
      );
    } finally {
      if (verifySeqRef.current === seq) setSessionRetrying(false);
    }
  }, []);

  const retrySessionVerify = useCallback(() => {
    if (!token) return;
    verifiedTokenRef.current = null;
    void verifySession(token);
  }, [token, verifySession]);

  useEffect(() => {
    if (!token) void probeAuthProviders();
  }, [token, probeAuthProviders]);

  useEffect(() => {
    const onOnline = () => {
      if (!token && providersStatus !== "ok") void probeAuthProviders();
      if (token && !user && sessionVerifyError) void verifySession(token);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [probeAuthProviders, providersStatus, token, user, sessionVerifyError, verifySession]);

  useEffect(() => {
    const hashRaw = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
    const hashParams = new URLSearchParams(hashRaw);
    const searchParams = new URLSearchParams(window.location.search);
    const ticket = hashParams.get("oidc_ticket") || searchParams.get("oidc_ticket");
    const oidcError = hashParams.get("oidc_error") || searchParams.get("oidc_error");
    if (!ticket && !oidcError) return;

    hashParams.delete("oidc_ticket");
    hashParams.delete("oidc_error");
    searchParams.delete("oidc_ticket");
    searchParams.delete("oidc_error");
    const cleanSearch = searchParams.toString();
    const cleanHash = hashParams.toString();
    const cleanUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ""}${cleanHash ? `#${cleanHash}` : ""}`;
    window.history.replaceState(null, "", cleanUrl || "/");

    if (oidcError) {
      setAuthError(oidcError);
      return;
    }
    if (!ticket) return;
    let active = true;
    setOidcExchanging(true);
    setAuthError(null);
    api
      .exchangeOidcTicket(ticket)
      .then((res) => {
        if (!active) return;
        commitAuthenticatedSession(res.token, res.user);
      })
      .catch((err) => {
        if (!active) return;
        setAuthError(err instanceof Error ? err.message : "Ошибка завершения входа через SSO");
      })
      .finally(() => {
        if (active) setOidcExchanging(false);
      });
    return () => {
      active = false;
    };
  }, [commitAuthenticatedSession]);

  useEffect(() => {
    if (!token) {
      verifySeqRef.current += 1;
      verifiedTokenRef.current = null;
      setUser(null);
      setSessionVerifyError(null);
      setSessionRetrying(false);
      return;
    }
    preloadRef.current();
    if (verifiedTokenRef.current === token && user) {
      setSessionVerifyError(null);
      setSessionRetrying(false);
      return;
    }
    void verifySession(token);
    return () => {
      verifySeqRef.current += 1;
    };
  }, [token, user, verifySession]);

  const logoutSession = useCallback(() => {
    if (token) {
      void unsubscribeCurrentDeviceFromPush(token).catch(() => {});
      try {
        const dt = localStorage.getItem(DESKTOP_DEVICE_TOKEN_KEY);
        if (dt) {
          localStorage.removeItem(DESKTOP_DEVICE_TOKEN_KEY);
          void api.deleteDeviceToken(token, { token: dt }).catch(() => {});
        }
      } catch {
        /* ignore storage errors */
      }
    }
    localStorage.removeItem(TOKEN_KEY);
    verifiedTokenRef.current = null;
    setToken(null);
    setUser(null);
    setSessionVerifyError(null);
    setSuppressAutoSso(true);
  }, [token]);

  const submitLocalAuth = useCallback(
    async (payload: {
      mode: "login" | "register";
      email: string;
      password: string;
      confirmPassword: string;
      displayName: string;
    }) => {
      clearAuthError();
      if (payload.mode === "register" && payload.password !== payload.confirmPassword) {
        setAuthError("Пароли не совпадают");
        return;
      }
      try {
        const res =
          payload.mode === "register"
            ? await api.register({
                email: payload.email,
                password: payload.password,
                displayName: payload.displayName,
              })
            : await api.login({ email: payload.email, password: payload.password });
        commitAuthenticatedSession(res.token, res.user);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Ошибка авторизации";
        const status = err instanceof ApiError ? err.status : undefined;
        setAuthError(msg);
        setAuthErrorStatus(status);
        if (isSsoRequiredError({ status, message: msg }) || providersStatus !== "ok") {
          void probeAuthProviders();
        }
      }
    },
    [clearAuthError, commitAuthenticatedSession, probeAuthProviders, providersStatus],
  );

  const sessionGate = resolveAuthSessionGate({
    token,
    user,
    offlinePending: Boolean(sessionVerifyError),
  });

  return {
    token,
    user,
    setUser,
    sessionGate,
    sessionVerifyError,
    sessionRetrying,
    providersStatus,
    oidcEnabled,
    localAuthEnabled,
    oidcLabel,
    oidcExchanging,
    suppressAutoSso,
    authError,
    authErrorStatus,
    clearAuthError,
    retrySessionVerify,
    commitAuthenticatedSession,
    logoutSession,
    submitLocalAuth,
  };
}
