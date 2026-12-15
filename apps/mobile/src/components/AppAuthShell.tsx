import Ionicons from "@expo/vector-icons/Ionicons";
import { resolveAuthSessionGate } from "@lsm/shared/client";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { AuthScreen } from "../screens/AuthScreen";
import { ExternalInviteScreen } from "../screens/auth/ExternalInviteScreen";
import { GuestMeetingFlow } from "../screens/auth/GuestMeetingFlow";
import { MeetingRoomScreen } from "../screens/MeetingRoomScreen";
import { PreJoinScreen } from "../screens/meetings/PreJoinScreen";
import { useAppTheme } from "../theme";
import type { ActiveCallState, PublicUser } from "../types";
import { createThemedStyles, type ToastKind } from "../ui";

export function AppAuthShell({
  booting,
  token,
  user,
  offlineStartupPending,
  offlineRetryBusy,
  serverUrl,
  oidcExchanging,
  suppressAutoSso,
  networkConnected,
  globalError,
  activeCall,
  pendingChatInviteToken,
  pendingMeetingSlug,
  onRetryBootstrap,
  onSignOut,
  onClearGlobalError,
  onSetGlobalError,
  onOidcCallbackUrl,
  onAuthenticated,
  onClearChatInvite,
  onClearMeetingSlug,
  onOpenConvFromInvite,
  onSetActiveCall,
  onShowToast,
}: {
  booting: boolean;
  token: string | null;
  user: PublicUser | null;
  offlineStartupPending: boolean;
  offlineRetryBusy: boolean;
  serverUrl: string;
  oidcExchanging: boolean;
  suppressAutoSso?: boolean;
  networkConnected?: boolean;
  globalError: string | null;
  activeCall: ActiveCallState | null;
  pendingChatInviteToken: string | null;
  pendingMeetingSlug: string | null;
  onRetryBootstrap: () => void;
  onSignOut: () => void;
  onClearGlobalError: () => void;
  onSetGlobalError: (msg: string | null) => void;
  onOidcCallbackUrl?: (url: string) => void;
  onAuthenticated: (payload: {
    serverUrl: string;
    token: string;
    user: PublicUser;
  }) => Promise<void>;
  onClearChatInvite: () => void;
  onClearMeetingSlug: () => void;
  onOpenConvFromInvite: (convId: string) => void;
  onSetActiveCall: React.Dispatch<React.SetStateAction<ActiveCallState | null>>;
  onShowToast: (t: { title: string; body?: string; kind?: ToastKind }) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const sessionGate = resolveAuthSessionGate({
    token,
    user,
    offlinePending: offlineStartupPending,
  });

  if (booting) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={colors.primary} size="large" />
        <Text style={s.bootTxt}>Запуск LSM.Comms...</Text>
      </View>
    );
  }

  if (sessionGate === "verifying") {
    return (
      <View style={s.center}>
        <ActivityIndicator color={colors.primary} size="large" />
        <Text style={s.bootTxt}>Восстановление сессии...</Text>
      </View>
    );
  }

  if (sessionGate === "offline_retry") {
    return (
      <View style={s.offlineCenter}>
        <Ionicons name="cloud-offline-outline" size={44} color={colors.warning} />
        <Text style={s.offlineTitle}>Нет сети</Text>
        <Text style={s.offlineDesc}>
          Не удалось проверить сессию на сервере. Сохранённый вход сохранён — повторите подключение,
          когда появится интернет.
        </Text>
        <Pressable
          style={({ pressed }) => [
            s.retryBtn,
            offlineRetryBusy && { opacity: 0.6 },
            pressed && s.pressed,
          ]}
          disabled={offlineRetryBusy}
          onPress={onRetryBootstrap}
        >
          {offlineRetryBusy ? (
            <ActivityIndicator color="#ffffff" size="small" />
          ) : (
            <Text style={s.retryTxt}>Повторить</Text>
          )}
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            { paddingVertical: 8, paddingHorizontal: 12 },
            pressed && s.pressed,
          ]}
          onPress={onSignOut}
        >
          <Text style={s.bootTxt}>Войти в другой аккаунт</Text>
        </Pressable>
      </View>
    );
  }

  if (activeCall) {
    return (
      <MeetingRoomScreen
        serverUrl={serverUrl}
        token={activeCall.session.livekit.token}
        currentUserId={activeCall.session.participant.identity}
        currentUserRole="guest"
        callState={activeCall}
        socket={null}
        minimized={false}
        canMinimize={false}
        onMinimize={() => {}}
        onExpand={() => {}}
        onLeave={() => onSetActiveCall(null)}
        onCallEndedRemotely={(msg) => {
          onSetActiveCall(null);
          if (msg) onSetGlobalError(msg);
        }}
        onShowToast={(t) => onShowToast({ ...t, kind: t.kind ?? "info" })}
      />
    );
  }

  if (pendingChatInviteToken) {
    return (
      <ExternalInviteScreen
        serverUrl={serverUrl}
        token={pendingChatInviteToken}
        onClose={onClearChatInvite}
        onLoginEmployee={onClearChatInvite}
        onAccepted={(authRes) => {
          onClearChatInvite();
          void onAuthenticated({
            serverUrl,
            token: authRes.token,
            user: authRes.user,
          }).then(() => onOpenConvFromInvite(authRes.conversationId));
        }}
      />
    );
  }

  if (pendingMeetingSlug) {
    return (
      <GuestMeetingFlow
        serverUrl={serverUrl}
        slug={pendingMeetingSlug}
        onClose={onClearMeetingSlug}
        onLoginEmployee={onClearMeetingSlug}
        onJoinedAsGuest={(res, _name, opts) => {
          onClearMeetingSlug();
          onSetActiveCall({
            session: res,
            directCallId: null,
            directCallRinging: false,
            initialAudio: opts?.initialAudio ?? true,
            initialVideo: opts?.initialVideo ?? true,
          });
        }}
        renderPreJoin={(gp) => (
          <PreJoinScreen
            serverUrl={serverUrl}
            token=""
            inviteSlug={gp.slug}
            displayNameDefault={gp.displayName}
            allowMemeBackgrounds={false}
            onBack={gp.onBack}
            onJoinMeeting={async () => {}}
            onJoinGuestSession={(res, opts) => {
              onClearMeetingSlug();
              onSetActiveCall({
                session: res,
                directCallId: null,
                directCallRinging: false,
                initialAudio: opts.initialAudio,
                initialVideo: opts.initialVideo,
              });
            }}
          />
        )}
      />
    );
  }

  return (
    <AuthScreen
      initialServerUrl={serverUrl}
      oidcExchanging={oidcExchanging}
      suppressAutoSso={suppressAutoSso}
      networkConnected={networkConnected}
      externalError={globalError}
      onClearExternalError={onClearGlobalError}
      onOidcCallbackUrl={onOidcCallbackUrl}
      onAuthenticated={(payload) => {
        onClearGlobalError();
        void onAuthenticated(payload);
      }}
    />
  );
}

const useStyles = createThemedStyles((colors) => ({
  pressed: { opacity: 0.72 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  bootTxt: { color: colors.textMuted, fontSize: 13 },
  offlineCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 12,
  },
  offlineTitle: { color: colors.text, fontSize: 18, fontWeight: "700" },
  offlineDesc: { color: colors.textMuted, fontSize: 13, textAlign: "center", lineHeight: 19 },
  retryBtn: {
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
    minWidth: 200,
    alignItems: "center",
  },
  retryTxt: { color: "#ffffff", fontSize: 14, fontWeight: "700" },
}));
