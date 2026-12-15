import {
  type AuthProvidersDTO,
  type AuthProvidersProbeStatus,
  DEFAULT_OIDC_LABEL,
  deriveAuthScreenViewState,
  shouldAutoProbeServerUrl,
  shouldAutoStartSso,
  tryNormalizeServerUrl,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { ApiError, mobileApi } from "../api";
import { createAuthProvidersProber } from "../authSsoFlow";
import { DEFAULT_SERVER_URL, normalizeServerUrl, saveServerUrl } from "../storage";

const AUTO_PROBE_DEBOUNCE_MS = 450;

export function useMobileAuthProviders(input: {
  initialServerUrl: string;
  serverUrl: string;
  setServerUrl: (url: string) => void;
  setServerStatus: (status: string | null) => void;
  setServerExpanded: (expanded: boolean) => void;
  setError: (msg: string | null) => void;
  setErrorStatus: (status: number | undefined) => void;
  dismissAllErrors: () => void;
  displayedError: string | null;
  errorStatus: number | undefined;
  ssoBusy: boolean;
  serverExpanded: boolean;
  suppressAutoSso: boolean;
  networkConnected: boolean;
  onAutoStartSso: () => void;
}) {
  const {
    initialServerUrl,
    serverUrl,
    setServerUrl,
    setServerStatus,
    setServerExpanded,
    setError,
    setErrorStatus,
    dismissAllErrors,
    displayedError,
    errorStatus,
    ssoBusy,
    serverExpanded,
    suppressAutoSso,
    networkConnected,
    onAutoStartSso,
  } = input;

  const mountedRef = useRef(true);
  const autoSsoTriggeredUrlRef = useRef<string | null>(null);
  const lastRequestedProbeUrlRef = useRef<string | null>(null);
  const prevNetworkConnectedRef = useRef(networkConnected);
  const onAutoStartSsoRef = useRef(onAutoStartSso);
  onAutoStartSsoRef.current = onAutoStartSso;

  const [probeStatus, setProbeStatus] = useState<AuthProvidersProbeStatus>("loading");
  const [probedServerUrl, setProbedServerUrl] = useState<string | null>(null);
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [localAuthEnabled, setLocalAuthEnabled] = useState(true);
  const [oidcLabel, setOidcLabel] = useState(DEFAULT_OIDC_LABEL);

  const prober = useMemo(
    () =>
      createAuthProvidersProber({
        fetchProviders: (targetUrl, opts) => mobileApi.getAuthProviders(targetUrl, opts),
        isMounted: () => mountedRef.current,
      }),
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      prober.abort();
    };
  }, [prober]);

  const currentNormalizedUrl = useMemo(
    () => tryNormalizeServerUrl(serverUrl, DEFAULT_SERVER_URL),
    [serverUrl],
  );

  const viewState = useMemo(
    () =>
      deriveAuthScreenViewState({
        probeStatus,
        probedServerUrl,
        currentServerUrl: currentNormalizedUrl,
        oidcEnabled,
        localAuthEnabled,
        errorMessage: displayedError,
        errorStatus,
      }),
    [
      probeStatus,
      probedServerUrl,
      currentNormalizedUrl,
      oidcEnabled,
      localAuthEnabled,
      displayedError,
      errorStatus,
    ],
  );

  const probeProviders = useCallback(
    async (
      rawUrl: string,
      opts: { showStatus: boolean; persistOnSuccess?: boolean },
    ): Promise<AuthProvidersDTO | null> => {
      let normalized: string;
      try {
        normalized = normalizeServerUrl(rawUrl);
      } catch (err) {
        if (opts.showStatus) {
          setServerStatus(null);
          setError(err instanceof Error ? err.message : "Некорректный URL сервера");
          setErrorStatus(undefined);
        }
        return null;
      }

      lastRequestedProbeUrlRef.current = normalized;
      setProbeStatus("loading");
      if (opts.showStatus) {
        dismissAllErrors();
        setServerUrl(normalized);
        setServerStatus("Проверка сервера...");
      }

      const result = await prober.probe(normalized);
      if (result.kind === "stale") return null;

      if (result.kind === "ok") {
        const nextOidc = Boolean(result.providers.oidc);
        const nextLocal = result.providers.local !== false;
        setProbeStatus("ok");
        setProbedServerUrl(normalized);
        setOidcEnabled(nextOidc);
        setLocalAuthEnabled(nextLocal);
        setOidcLabel(result.providers.oidcLabel?.trim() || DEFAULT_OIDC_LABEL);
        if (opts.showStatus || opts.persistOnSuccess) {
          void saveServerUrl(normalized);
        }
        if (opts.showStatus) {
          setServerStatus(`Сервер доступен (${normalized})`);
          if (nextOidc && !nextLocal) {
            setServerExpanded(false);
          }
        }
        return result.providers;
      }

      setProbeStatus("error");
      setProbedServerUrl(null);
      if (opts.showStatus) {
        setServerStatus(null);
        setError(result.error instanceof Error ? result.error.message : "Сервер недоступен");
        setErrorStatus(result.error instanceof ApiError ? result.error.status : undefined);
      }
      return null;
    },
    [
      dismissAllErrors,
      prober,
      setError,
      setErrorStatus,
      setServerExpanded,
      setServerStatus,
      setServerUrl,
    ],
  );

  useEffect(() => {
    const target = initialServerUrl || DEFAULT_SERVER_URL;
    setServerUrl(target);
    setServerStatus(null);
    void probeProviders(target, { showStatus: false });
  }, [initialServerUrl, probeProviders, setServerStatus, setServerUrl]);

  useEffect(() => {
    const candidate = shouldAutoProbeServerUrl(serverUrl);
    if (!candidate || candidate === lastRequestedProbeUrlRef.current) return;
    const timer = setTimeout(() => {
      void probeProviders(candidate, { showStatus: false });
    }, AUTO_PROBE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [serverUrl, probeProviders]);

  useEffect(() => {
    const reconnected = !prevNetworkConnectedRef.current && networkConnected;
    prevNetworkConnectedRef.current = networkConnected;
    if (!reconnected || viewState.providersMatchedCurrentServer) return;
    const candidate = shouldAutoProbeServerUrl(serverUrl);
    if (candidate) {
      void probeProviders(candidate, { showStatus: false });
    }
  }, [networkConnected, probeProviders, serverUrl, viewState.providersMatchedCurrentServer]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active" || viewState.providersMatchedCurrentServer) return;
      const candidate = shouldAutoProbeServerUrl(serverUrl);
      if (candidate) {
        void probeProviders(candidate, { showStatus: false });
      }
    });
    return () => sub.remove();
  }, [probeProviders, serverUrl, viewState.providersMatchedCurrentServer]);

  useEffect(() => {
    if (
      !shouldAutoStartSso({
        oidcOnly: viewState.oidcOnly,
        probedServerUrl,
        lastAutoTriggeredUrl: autoSsoTriggeredUrlRef.current,
        ssoBusy,
        hasError: Boolean(displayedError),
        serverExpanded,
        suppressAutoSso,
      })
    ) {
      return;
    }
    autoSsoTriggeredUrlRef.current = probedServerUrl;
    onAutoStartSsoRef.current();
  }, [
    viewState.oidcOnly,
    probedServerUrl,
    ssoBusy,
    displayedError,
    serverExpanded,
    suppressAutoSso,
  ]);

  const probeOnBlur = useCallback(() => {
    const candidate = shouldAutoProbeServerUrl(serverUrl);
    if (candidate && (candidate !== lastRequestedProbeUrlRef.current || probeStatus === "error")) {
      void probeProviders(candidate, { showStatus: false });
    }
  }, [probeProviders, probeStatus, serverUrl]);

  const effectiveOidcLabel = viewState.providersMatchedCurrentServer
    ? oidcLabel
    : DEFAULT_OIDC_LABEL;

  return {
    viewState,
    effectiveOidcLabel,
    probeProviders,
    probeOnBlur,
  };
}
