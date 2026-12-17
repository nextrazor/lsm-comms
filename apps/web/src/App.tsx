import type { ParsedAppLink } from "@lsm/shared/client";
import { Loader2 } from "lucide-react";
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { AppHandoffModal } from "./components/AppHandoffModal";
import {
  EmployeeAuthScreen,
  type ExternalInviteInfo,
  ExternalInviteScreen,
  GuestMeetingEntryView,
  getExternalInviteTokenFromUrl,
  getGroupInviteCodeFromUrl,
  getGuestSlugFromUrl,
  getWhiteboardSlugFromUrl,
  LoadingScreen,
  LobbyWaitingScreen,
  type NavSection,
  type PublicMeetingInfo,
  SessionRestoreErrorScreen,
} from "./components/app/AppAuthGate";
import type { BeforeInstallPromptEvent } from "./components/app/WorkspaceApp";
import { dispatchOpenEmojiPack, setEmojiRendererAuthToken } from "./components/EmojiRenderer";
import { useWorkspaceToasts, WorkspaceToastStack } from "./components/WorkspaceToastStack";
import { useDirectCalls } from "./hooks/useDirectCalls";
import type { ActiveCallState } from "./hooks/useMeetingsDomain";
import { BackPriority, useWebBackHandler, useWebMobileBackRoot } from "./hooks/useMobileBackNav";
import { useWebAuthSession } from "./hooks/useWebAuthSession";
import {
  type BrowserHandoffTarget,
  isStandalonePwaMode,
  resolveBrowserHandoffTarget,
  stripFromNotifParam,
} from "./lib/appHandoffPrefs";
import { getDesktopBridge } from "./lib/desktopBridge";
import { attachGlobalAppLinkInterceptor, OPEN_APP_LINK_EVENT } from "./lib/inviteLinkIntercept";
import { clearActiveCallRecovery } from "./lib/mediaPrefs";
import { registerAppServiceWorker } from "./lib/pushClient";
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

const SOUND_KEY = "lsm_comms_sound_enabled";

export function App() {
  useVisualViewportSync();
  const [guestSlug, setGuestSlug] = useState<string | null>(() => getGuestSlugFromUrl());
  const [externalInviteToken, setExternalInviteToken] = useState<string | null>(() =>
    getExternalInviteTokenFromUrl(),
  );
  const auth = useWebAuthSession({ onPreloadWorkspace: preloadWorkspace });
  const { token, user, setUser, sessionGate } = auth;
  useEffect(() => {
    setEmojiRendererAuthToken(token ?? "");
  }, [token]);
  useEffect(() => {
    if (!token || typeof window === "undefined") return;
    const m = window.location.pathname.match(/^\/emoji-pack\/([^/?#]+)\/?$/i);
    if (m?.[1]) {
      window.history.replaceState(null, "", "/");
      dispatchOpenEmojiPack({ slug: decodeURIComponent(m[1]) });
    }
  }, [token]);

  const [initialSelectedConvId, setInitialSelectedConvId] = useState<string | null>(null);
  const [initialWhiteboardSlug, setInitialWhiteboardSlug] = useState<string | null>(() =>
    getWhiteboardSlugFromUrl(),
  );
  const [initialNavSection, setInitialNavSection] = useState<NavSection | null>(() => {
    const p = new URLSearchParams(window.location.search).get("openSection");
    return p === "whiteboards" ? "whiteboards" : null;
  });
  const [groupInviteCode, setGroupInviteCode] = useState<string | null>(() =>
    getGroupInviteCodeFromUrl(),
  );
  const [handoffTarget, setHandoffTarget] = useState<BrowserHandoffTarget | null>(() =>
    resolveBrowserHandoffTarget({
      url: typeof window !== "undefined" ? window.location.href : "",
      isDesktop: Boolean(getDesktopBridge()),
      isStandalonePwa: isStandalonePwaMode(),
    }),
  );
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
    onNotify: (t) => pushToast({ ...t, durationMs: 6000 }),
  });

  useEffect(() => {
    if (!workspaceError) return;
    pushToast({ tone: "error", title: "Ошибка", message: workspaceError, durationMs: 6500 });
    setWorkspaceError(null);
  }, [workspaceError, pushToast]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const cleaned = stripFromNotifParam(window.location.href);
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (cleaned !== current) {
      window.history.replaceState(null, "", cleaned);
    }
  }, []);

  useEffect(() => {
    const applyRootAppLink = (link: ParsedAppLink | undefined) => {
      if (!link) return;
      if (link.kind === "meeting") {
        setGuestWantsEmployeeLogin(false);
        setGuestSlug(link.slug);
      } else if (link.kind === "group_invite") {
        setGroupInviteCode(link.code);
      } else if (link.kind === "chat_invite") {
        setExternalInviteToken(link.token);
      } else if (link.kind === "emoji_pack") {
        dispatchOpenEmojiPack({ slug: link.slug });
      } else if (link.kind === "whiteboard") {
        setInitialNavSection("whiteboards");
        setInitialWhiteboardSlug(link.slug);
      } else if (link.kind === "section" && link.section === "whiteboards") {
        setInitialNavSection("whiteboards");
      }
    };
    const onAppLinkEvent = (e: Event) => {
      applyRootAppLink((e as CustomEvent<{ link?: ParsedAppLink }>).detail?.link);
    };
    window.addEventListener(OPEN_APP_LINK_EVENT, onAppLinkEvent);
    const detachGlobalLinks = attachGlobalAppLinkInterceptor();
    const unsubDesktop = getDesktopBridge()?.onOpenAppLink?.((link) => {
      applyRootAppLink(link);
    });
    return () => {
      window.removeEventListener(OPEN_APP_LINK_EVENT, onAppLinkEvent);
      detachGlobalLinks();
      unsubDesktop?.();
    };
  }, []);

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

  const isUnauthFlow = sessionGate === "unauthenticated";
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

  const handleLogoutTokenAndUser = useCallback(() => {
    auth.logoutSession();
    setInitialSelectedConvId(null);
    directCalls.resetDirectCallsState();
    setWorkspaceError(null);
  }, [auth.logoutSession, directCalls]);

  const consumeInitialSelectedConvId = useCallback(() => setInitialSelectedConvId(null), []);
  const consumeInitialWhiteboardSlug = useCallback(() => {
    setInitialWhiteboardSlug(null);
    if (getWhiteboardSlugFromUrl()) window.history.replaceState(null, "", "/");
  }, []);
  const consumeInitialNavSection = useCallback(() => setInitialNavSection(null), []);
  const consumeGroupInviteCode = useCallback(() => {
    setGroupInviteCode(null);
    if (getGroupInviteCodeFromUrl()) window.history.replaceState(null, "", "/");
  }, []);
  const clearInstallPrompt = useCallback(() => setDeferredInstallPrompt(null), []);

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

  let content: ReactNode;
  if (sessionGate === "authenticated" && user && token) {
    content = (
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
          initialWhiteboardSlug={initialWhiteboardSlug}
          onConsumeInitialWhiteboardSlug={consumeInitialWhiteboardSlug}
          initialNavSection={initialNavSection}
          onConsumeInitialNavSection={consumeInitialNavSection}
          onConsumeInitialSelectedConvId={consumeInitialSelectedConvId}
          initialGroupInviteCode={groupInviteCode}
          onConsumeGroupInviteCode={consumeGroupInviteCode}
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
  } else if (sessionGate === "verifying") {
    content = <LoadingScreen text="Восстановление сессии..." />;
  } else if (sessionGate === "offline_retry") {
    content = (
      <SessionRestoreErrorScreen
        error={auth.sessionVerifyError ?? "Сервер временно недоступен"}
        retrying={auth.sessionRetrying}
        onRetry={auth.retrySessionVerify}
        onSignOut={handleLogoutTokenAndUser}
      />
    );
  } else if (activeCall) {
    content = (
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
  } else if (directCalls.lobbyWaiting) {
    content = (
      <>
        <LobbyWaitingScreen
          lobbyWaiting={directCalls.lobbyWaiting}
          onCancel={() => directCalls.setLobbyWaiting(null)}
        />
        {renderUnauthOverlays()}
      </>
    );
  } else if (guestSlug && !guestWantsEmployeeLogin) {
    content = (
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
  } else if (externalInviteToken) {
    content = (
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
            window.history.replaceState(null, "", "/");
            setExternalInviteToken(null);
            setInitialSelectedConvId(res.conversation.id);
            auth.commitAuthenticatedSession(res.token, res.user);
          } catch (err) {
            setInviteError(err instanceof Error ? err.message : "Не удалось принять приглашение");
          } finally {
            setAcceptingInvite(false);
          }
        }}
      />
    );
  } else {
    content = (
      <EmployeeAuthScreen
        providersStatus={auth.providersStatus}
        oidcEnabled={auth.oidcEnabled}
        localAuthEnabled={auth.localAuthEnabled}
        oidcLabel={auth.oidcLabel}
        oidcExchanging={auth.oidcExchanging}
        suppressAutoSso={auth.suppressAutoSso}
        hasStoredToken={Boolean(token)}
        authError={auth.authError}
        authErrorStatus={auth.authErrorStatus}
        onClearError={auth.clearAuthError}
        onSubmit={auth.submitLocalAuth}
      />
    );
  }

  return (
    <>
      {content}
      {handoffTarget && (
        <AppHandoffModal target={handoffTarget} onStayInBrowser={() => setHandoffTarget(null)} />
      )}
    </>
  );
}
