import {
  type AuthProvidersProbeStatus,
  DEFAULT_OIDC_LABEL,
  isSsoRequiredError,
  type PublicUser,
} from "@lsm/shared/client";
import { Loader2 } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "./api";
import {
  EmployeeAuthScreen,
  type ExternalInviteInfo,
  ExternalInviteScreen,
  GuestMeetingEntryView,
  getExternalInviteTokenFromUrl,
  getGuestSlugFromUrl,
  LoadingScreen,
  LobbyWaitingScreen,
  type PublicMeetingInfo,
} from "./components/app/AppAuthGate";
import type { BeforeInstallPromptEvent } from "./components/app/WorkspaceApp";
import { useWorkspaceToasts, WorkspaceToastStack } from "./components/WorkspaceToastStack";
import { DESKTOP_DEVICE_TOKEN_KEY } from "./hooks/useDesktopDeviceSync";
import { useDirectCalls } from "./hooks/useDirectCalls";
import type { ActiveCallState } from "./hooks/useMeetingsDomain";
import { BackPriority, useWebBackHandler, useWebMobileBackRoot } from "./hooks/useMobileBackNav";
import { clearActiveCallRecovery } from "./lib/mediaPrefs";
import { registerAppServiceWorker, unsubscribeCurrentDeviceFromPush } from "./lib/pushClient";
import { useTheme } from "./lib/theme";
import { useVisualViewportSync } from "./lib/visualViewportSync";

const loadWorkspaceApp = () =>
  import("./components/app/WorkspaceApp").then((m) => ({ default: m.WorkspaceApp }));
const preloadWorkspace = () => {
  void loadWorkspaceApp().catch(() => {});
  void import("./components/ChatPanel").catch(() => {});
};
const MeetingRoom = lazy(() =>
  import("./components/MeetingRoom").then((m) => ({ default: m.MeetingRoom })),
);
const IncomingCallModal = lazy(() =>
  import("./components/IncomingCallModal").then((m) => ({ default: m.IncomingCallModal })),
);
const WorkspaceApp = lazy(loadWorkspaceApp);

const TOKEN_KEY = "lsm_comms_token";
const SOUND_KEY = "lsm_comms_sound_enabled";

export function App() {
  useVisualViewportSync();
  const [guestSlug, setGuestSlug] = useState<string | null>(() => getGuestSlugFromUrl());
  const [externalInviteToken, setExternalInviteToken] = useState<string | null>(() =>
    getExternalInviteTokenFromUrl(),
  );
  const [token, setToken] = useState<string | null>(() => {
    const saved = localStorage.getItem(TOKEN_KEY);
    if (saved) preloadWorkspace();
    return saved;
  });
  const [user, setUser] = useState<PublicUser | null>(null);
  const [initialSelectedConvId, setInitialSelectedConvId] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorStatus, setAuthErrorStatus] = useState<number | undefined>(undefined);
  const [providersStatus, setProvidersStatus] = useState<AuthProvidersProbeStatus>("loading");
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [localAuthEnabled, setLocalAuthEnabled] = useState(true);
  const [oidcLabel, setOidcLabel] = useState(DEFAULT_OIDC_LABEL);
  const [oidcExchanging, setOidcExchanging] = useState(false);
  const [suppressAutoSso, setSuppressAutoSso] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const { toasts: workspaceToasts, pushToast, dismissToast } = useWorkspaceToasts();
  const { theme, toggleTheme } = useTheme();
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SOUND_KEY) !== "false";
    } catch {
      return true;
    }
  });
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);

  const [guestMeetingInfo, setGuestMeetingInfo] = useState<PublicMeetingInfo | null>(null);
  const [guestLoading, setGuestLoading] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null);
  const [guestWantsEmployeeLogin, setGuestWantsEmployeeLogin] = useState(false);
  const [inviteInfo, setInviteInfo] = useState<ExternalInviteInfo | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [acceptingInvite, setAcceptingInvite] = useState(false);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [isCallMinimized, setIsCallMinimized] = useState(false);
  const [activeBreakoutRoomName, setActiveBreakoutRoomName] = useState<string | null>(null);

  const clearPreJoinRef = useRef<(() => void) | null>(null);
  useWebMobileBackRoot();
  const directCalls = useDirectCalls({
    token,
    user,
    guestSlug,
    activeCall,
    setActiveCall,
    isCallMinimized,
    setIsCallMinimized,
    setActiveBreakoutRoomName,
    clearPreJoinRef,
    setGuestError,
    setWorkspaceError,
  });

  useEffect(() => {
    if (!workspaceError) return;
    pushToast({ tone: "error", title: "Ошибка", message: workspaceError, durationMs: 6500 });
    setWorkspaceError(null);
  }, [workspaceError, pushToast]);

  useEffect(() => {
    void registerAppServiceWorker();
    const onBefore = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInst = () => setDeferredInstallPrompt(null);
    window.addEventListener("beforeinstallprompt", onBefore);
    window.addEventListener("appinstalled", onInst);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBefore);
      window.removeEventListener("appinstalled", onInst);
    };
  }, []);

  const isUnauthFlow = !token || !user;
  useWebBackHandler(
    () => {
      if (directCalls.lobbyWaiting) {
        directCalls.setLobbyWaiting(null);
        return true;
      }
      if (guestSlug && !guestWantsEmployeeLogin) {
        window.history.replaceState(null, "", "/");
        setGuestSlug(null);
        return true;
      }
      if (externalInviteToken) {
        window.history.replaceState(null, "", "/");
        setExternalInviteToken(null);
        return true;
      }
      return false;
    },
    {
      enabled:
        isUnauthFlow &&
        !activeCall &&
        Boolean(
          directCalls.lobbyWaiting ||
            (guestSlug && !guestWantsEmployeeLogin) ||
            externalInviteToken,
        ),
      priority: BackPriority.SCREEN,
    },
  );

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

  useEffect(() => {
    void probeAuthProviders();
  }, [probeAuthProviders]);

  useEffect(() => {
    const onOnline = () => {
      if (providersStatus !== "ok") void probeAuthProviders();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [probeAuthProviders, providersStatus]);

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
        localStorage.setItem(TOKEN_KEY, res.token);
        setSuppressAutoSso(false);
        setToken(res.token);
        setUser(res.user);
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
  }, []);

  useEffect(() => {
    if (!externalInviteToken || user) {
      setInviteInfo(null);
      setInviteError(null);
      setInviteLoading(false);
      return;
    }
    let active = true;
    setInviteLoading(true);
    setInviteError(null);
    api
      .getExternalInvite(externalInviteToken)
      .then((r) => active && setInviteInfo(r))
      .catch((err) => {
        if (!active) return;
        setInviteInfo(null);
        setInviteError(
          err instanceof Error ? err.message : "Приглашение не найдено или недействительно",
        );
      })
      .finally(() => active && setInviteLoading(false));
    return () => {
      active = false;
    };
  }, [externalInviteToken, user]);

  useEffect(() => {
    if (!guestSlug) {
      setGuestMeetingInfo(null);
      setGuestError(null);
      setGuestLoading(false);
      return;
    }
    let active = true;
    setGuestLoading(true);
    setGuestError(null);
    api
      .getPublicMeeting(guestSlug)
      .then((r) => active && setGuestMeetingInfo(r.meeting))
      .catch((err) => {
        if (!active) return;
        setGuestMeetingInfo(null);
        setGuestError(err instanceof Error ? err.message : "Встреча не найдена");
      })
      .finally(() => active && setGuestLoading(false));
    return () => {
      active = false;
    };
  }, [guestSlug]);

  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    preloadWorkspace();
    let active = true;
    api
      .me(token)
      .then((r) => active && setUser(r.user))
      .catch((err) => {
        if (active && err instanceof ApiError && err.status === 401) {
          localStorage.removeItem(TOKEN_KEY);
          setToken(null);
        }
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleLogoutTokenAndUser = useCallback(() => {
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
    setToken(null);
    setUser(null);
    setSuppressAutoSso(true);
    setInitialSelectedConvId(null);
    directCalls.resetDirectCallsState();
    setWorkspaceError(null);
  }, [token, directCalls]);

  const consumeInitialSelectedConvId = useCallback(() => setInitialSelectedConvId(null), []);
  const clearInstallPrompt = useCallback(() => setDeferredInstallPrompt(null), []);

  if (user && token) {
    return (
      <Suspense fallback={<LoadingScreen text="Загрузка рабочего пространства..." />}>
        <WorkspaceApp
          token={token}
          user={user}
          setUser={setUser}
          guestSlug={guestSlug}
          setGuestSlug={setGuestSlug}
          guestMeetingInfo={guestMeetingInfo}
          guestLoading={guestLoading}
          guestError={guestError}
          guestWantsEmployeeLogin={guestWantsEmployeeLogin}
          initialSelectedConvId={initialSelectedConvId}
          onConsumeInitialSelectedConvId={consumeInitialSelectedConvId}
          activeCall={activeCall}
          setActiveCall={setActiveCall}
          isCallMinimized={isCallMinimized}
          setIsCallMinimized={setIsCallMinimized}
          activeBreakoutRoomName={activeBreakoutRoomName}
          setActiveBreakoutRoomName={setActiveBreakoutRoomName}
          directCalls={directCalls}
          clearPreJoinRef={clearPreJoinRef}
          workspaceToasts={workspaceToasts}
          pushToast={pushToast}
          dismissToast={dismissToast}
          setWorkspaceError={setWorkspaceError}
          theme={theme}
          toggleTheme={toggleTheme}
          soundEnabled={soundEnabled}
          setSoundEnabled={setSoundEnabled}
          soundStorageKey={SOUND_KEY}
          deferredInstallPrompt={deferredInstallPrompt}
          onClearInstallPrompt={clearInstallPrompt}
          onLogoutTokenAndUser={handleLogoutTokenAndUser}
        />
      </Suspense>
    );
  }

  const renderUnauthOverlays = () => (
    <>
      {directCalls.incomingCall && (
        <Suspense fallback={null}>
          <IncomingCallModal
            call={directCalls.incomingCall}
            isCallWaiting={Boolean(activeCall)}
            busy={directCalls.callBusy}
            onAccept={() => void directCalls.handleAcceptIncomingCall()}
            onDecline={() => void directCalls.handleDeclineIncomingCall()}
          />
        </Suspense>
      )}
      {workspaceToasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed top-4 right-4 z-[110] flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2.5"
        >
          <WorkspaceToastStack embedded toasts={workspaceToasts} onDismiss={dismissToast} />
        </div>
      )}
    </>
  );

  if (activeCall) {
    return (
      <>
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-surface text-slate-300">
              <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
            </div>
          }
        >
          <MeetingRoom
            key={activeCall.session.meeting.id}
            session={activeCall.session}
            userToken={token}
            userRole={undefined}
            initialMediaConfig={activeCall.mediaConfig}
            directCallId={activeCall.directCallId ?? null}
            directCallRinging={activeCall.directCallRinging ?? false}
            canMinimize={false}
            isMinimized={false}
            desktopHeaderSlot={null}
            mobileHeaderSlot={null}
            onSessionRefreshed={(fs, st) =>
              setActiveCall((p) =>
                p
                  ? {
                      ...p,
                      session: fs,
                      ...(st !== undefined ? { directCallRinging: st === "ringing" } : {}),
                    }
                  : p,
              )
            }
            onCallEndedRemotely={(reason) => {
              clearActiveCallRecovery();
              setIsCallMinimized(false);
              setActiveBreakoutRoomName(null);
              if (reason) setWorkspaceError(reason);
              setActiveCall(null);
            }}
            onBreakoutRoomChange={setActiveBreakoutRoomName}
            onLeave={() => {
              clearActiveCallRecovery();
              setIsCallMinimized(false);
              setActiveBreakoutRoomName(null);
              setActiveCall(null);
            }}
          />
        </Suspense>
        {renderUnauthOverlays()}
      </>
    );
  }

  if (directCalls.lobbyWaiting) {
    return (
      <>
        <LobbyWaitingScreen
          lobbyWaiting={directCalls.lobbyWaiting}
          onCancel={() => directCalls.setLobbyWaiting(null)}
        />
        {renderUnauthOverlays()}
      </>
    );
  }

  if (guestSlug && !guestWantsEmployeeLogin) {
    return (
      <>
        <GuestMeetingEntryView
          user={null}
          token={token}
          isExternalUser={false}
          preJoinMeeting={null}
          guestSlug={guestSlug}
          guestLoading={guestLoading}
          guestMeetingInfo={guestMeetingInfo}
          guestError={guestError}
          guestWantsEmployeeLogin={guestWantsEmployeeLogin}
          joiningMeeting={false}
          joinError={null}
          joiningGuest={directCalls.joiningGuest}
          lobbyRejectedReason={directCalls.lobbyRejectedReason}
          onClearPreJoin={() => {}}
          onEmployeeJoin={async () => {}}
          onClearGuestSlug={() => {
            window.history.replaceState(null, "", "/");
            setGuestSlug(null);
          }}
          onSwitchEmployeeLogin={() => setGuestWantsEmployeeLogin(true)}
          onGuestJoin={directCalls.handleGuestPreJoinJoin}
        />
        {renderUnauthOverlays()}
      </>
    );
  }

  if (externalInviteToken) {
    return (
      <ExternalInviteScreen
        inviteLoading={inviteLoading}
        inviteInfo={inviteInfo}
        inviteError={inviteError}
        acceptingInvite={acceptingInvite}
        onClearInvite={() => {
          window.history.replaceState(null, "", "/");
          setExternalInviteToken(null);
        }}
        onAcceptInvite={async ({ displayName, email, password, confirm }) => {
          if (!externalInviteToken || acceptingInvite) return;
          if (password !== confirm) {
            setInviteError("Пароли не совпадают");
            return;
          }
          setAcceptingInvite(true);
          setInviteError(null);
          try {
            const res = await api.acceptExternalInvite(externalInviteToken, {
              displayName: displayName.trim(),
              email: email.trim(),
              password,
            });
            localStorage.setItem(TOKEN_KEY, res.token);
            window.history.replaceState(null, "", "/");
            setExternalInviteToken(null);
            setInitialSelectedConvId(res.conversation.id);
            setToken(res.token);
            setUser(res.user);
          } catch (err) {
            setInviteError(err instanceof Error ? err.message : "Не удалось принять приглашение");
          } finally {
            setAcceptingInvite(false);
          }
        }}
      />
    );
  }

  return (
    <EmployeeAuthScreen
      providersStatus={providersStatus}
      oidcEnabled={oidcEnabled}
      localAuthEnabled={localAuthEnabled}
      oidcLabel={oidcLabel}
      oidcExchanging={oidcExchanging}
      suppressAutoSso={suppressAutoSso}
      authError={authError}
      authErrorStatus={authErrorStatus}
      onClearError={() => {
        setAuthError(null);
        setAuthErrorStatus(undefined);
      }}
      onSubmit={async ({ mode, email, password, confirmPassword, displayName }) => {
        setAuthError(null);
        setAuthErrorStatus(undefined);
        if (mode === "register" && password !== confirmPassword) {
          setAuthError("Пароли не совпадают");
          return;
        }
        try {
          const res =
            mode === "register"
              ? await api.register({ email, password, displayName })
              : await api.login({ email, password });
          localStorage.setItem(TOKEN_KEY, res.token);
          setSuppressAutoSso(false);
          setToken(res.token);
          setUser(res.user);
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Ошибка авторизации";
          const status = err instanceof ApiError ? err.status : undefined;
          setAuthError(msg);
          setAuthErrorStatus(status);
          if (isSsoRequiredError({ status, message: msg }) || providersStatus !== "ok") {
            void probeAuthProviders();
          }
        }
      }}
    />
  );
}
