import Ionicons from "@expo/vector-icons/Ionicons";
import { getMeetingJoinAvailability } from "@lsm/shared/client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { io } from "socket.io-client";
import { isLobbyWaitingResponse, mobileApi } from "../../api";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import { bindMobileSocketEvents, type MobileSocket } from "../../socket";
import { cardShadow, formatShortDateTime, RADII, useAppTheme } from "../../theme";
import type { JoinMeetingResponse, MeetingSlugInfoDTO } from "../../types";
import {
  Badge,
  Btn,
  createThemedStyles,
  EmptyState,
  ErrorBanner,
  FormField,
  hapticLight,
  KeyboardAvoidView,
  LsmLogoMark,
} from "../../ui";
import { MeetingLinkArtifactsScreen } from "../meetings/MeetingLinkArtifactsScreen";
import { LobbyWaitingScreen } from "./LobbyWaitingScreen";

interface GuestPreJoinRenderProps {
  meeting: MeetingSlugInfoDTO;
  slug: string;
  displayName: string;
  onChangeDisplayName: (name: string) => void;
  initialAudio: boolean;
  initialVideo: boolean;
  onToggleAudio: () => void;
  onToggleVideo: () => void;
  joining: boolean;
  error: string | null;
  onJoin: (opts?: { displayName?: string; initialAudio?: boolean; initialVideo?: boolean }) => void;
  onBack: () => void;
  onLoginEmployee: () => void;
}

export interface GuestMeetingFlowProps {
  serverUrl: string;
  slug: string;
  onClose: () => void;
  onLoginEmployee: () => void;
  onJoinedAsGuest: (
    res: JoinMeetingResponse,
    guestDisplayName: string,
    mediaConfig?: { initialAudio: boolean; initialVideo: boolean },
  ) => void;
  renderPreJoin?: (props: GuestPreJoinRenderProps) => ReactNode;
}

interface LobbyWaitState {
  requestId: string;
  waitingToken: string;
  meetingTitle: string;
  inviteSlug: string;
  displayName: string;
  initialAudio: boolean;
  initialVideo: boolean;
  rejectedReason?: string | null;
}
type JoinOpts = { displayName?: string; initialAudio?: boolean; initialVideo?: boolean };
const REJECTED_FALLBACK = "Организатор отклонил ваш запрос на вход.";

function subscribeLobby(
  serverUrl: string,
  w: LobbyWaitState,
  onAdmit: (s: JoinMeetingResponse) => void,
  onReject: (r: string) => void,
): () => void {
  let closed = false;
  const done = (cb: () => void) => {
    if (!closed) {
      closed = true;
      cb();
    }
  };
  const poll = () => {
    if (closed) return;
    void mobileApi.getLobbyStatus(serverUrl, w.inviteSlug, w.requestId, w.waitingToken).then(
      (r) => {
        if (r.status === "admitted") done(() => onAdmit(r.session));
        else if (r.status === "rejected") done(() => onReject(r.reason || REJECTED_FALLBACK));
      },
      () => undefined,
    );
  };
  const sock: MobileSocket = io(serverUrl.replace(/\/+$/, ""), {
    auth: { lobbyRequestId: w.requestId, waitingToken: w.waitingToken },
    transports: ["websocket", "polling"],
    timeout: 15_000,
  });
  const unbind = bindMobileSocketEvents(sock, {
    connect: poll,
    connect_error: (e) => {
      if (/Invalid lobby token|Unauthorized/.test(String(e))) sock.disconnect();
    },
    "lobby:admitted": (s) => done(() => onAdmit(s)),
    "lobby:rejected": (p) => done(() => onReject(p.reason || REJECTED_FALLBACK)),
  });
  const timer = setInterval(() => {
    if (!sock.connected) poll();
  }, 2500);
  const sub = AppState.addEventListener("change", (n) => {
    if (n === "active") poll();
  });
  return () => {
    closed = true;
    clearInterval(timer);
    sub.remove();
    unbind();
    sock.disconnect();
  };
}

/** Public guest flow for a meeting link: metadata fetch, PreJoin, and lobby wait. */
export function GuestMeetingFlow(props: GuestMeetingFlowProps) {
  const { serverUrl, slug, onClose, onLoginEmployee, onJoinedAsGuest, renderPreJoin } = props;
  const { colors, isDark } = useAppTheme();
  const s = useStyles();

  const [busy, setBusy] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [meeting, setMeeting] = useState<MeetingSlugInfoDTO | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [name, setName] = useState("");
  const [media, setMedia] = useState({ initialAudio: true, initialVideo: true });
  const [joining, setJoining] = useState(false);
  const [joinErr, setJoinErr] = useState<string | null>(null);
  const [lobbyWait, setLobbyWait] = useState<LobbyWaitState | null>(null);

  const onJoinedRef = useRef(onJoinedAsGuest);
  onJoinedRef.current = onJoinedAsGuest;

  useBackHandler(
    () => {
      setLobbyWait(null);
      return true;
    },
    { enabled: Boolean(lobbyWait), priority: BackPriority.SCREEN_MODE },
  );
  useBackHandler(
    () => {
      onClose();
      return true;
    },
    {
      enabled:
        !lobbyWait &&
        (!renderPreJoin || busy || !meeting || Boolean(loadErr) || !meeting.allowExternalGuests),
      priority: BackPriority.SCREEN,
    },
  );

  useEffect(() => {
    if (reloadTick < 0) return;
    let active = true;
    setBusy(true);
    setLoadErr(null);
    const onFail = (e: unknown) => {
      if (active) {
        setMeeting(null);
        setLoadErr(e instanceof Error ? e.message : "Не удалось загрузить данные встречи");
      }
    };
    void mobileApi
      .getPublicMeeting(serverUrl, slug)
      .then((res) => {
        if (active) setMeeting(res.meeting);
      }, onFail)
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [serverUrl, slug, reloadTick]);

  useEffect(() => {
    if (!lobbyWait || lobbyWait.rejectedReason) return;
    return subscribeLobby(
      serverUrl,
      lobbyWait,
      (session) => {
        setLobbyWait(null);
        onJoinedRef.current(session, lobbyWait.displayName, lobbyWait);
      },
      (r) => setLobbyWait((prev) => (prev ? { ...prev, rejectedReason: r } : null)),
    );
  }, [lobbyWait, serverUrl]);

  const handleJoin = async (opts?: JoinOpts) => {
    const clean = (opts?.displayName ?? name).trim();
    const cfg = opts
      ? {
          initialAudio: opts.initialAudio ?? media.initialAudio,
          initialVideo: opts.initialVideo ?? media.initialVideo,
        }
      : media;
    if (!clean) return setJoinErr("Укажите ваше имя для входа во встречу");
    setJoining(true);
    setJoinErr(null);
    try {
      const res = await mobileApi.joinMeetingAsGuest(serverUrl, slug, clean);
      if (isLobbyWaitingResponse(res))
        setLobbyWait({
          requestId: res.requestId,
          waitingToken: res.waitingToken,
          meetingTitle: res.meeting.title,
          inviteSlug: res.meeting.inviteSlug,
          displayName: clean,
          ...cfg,
          rejectedReason: null,
        });
      else onJoinedAsGuest(res, clean, cfg);
    } catch (err) {
      setJoinErr(err instanceof Error ? err.message : "Не удалось войти во встречу");
    } finally {
      setJoining(false);
    }
  };

  if (lobbyWait) {
    return (
      <LobbyWaitingScreen
        meetingTitle={lobbyWait.meetingTitle}
        rejectedReason={lobbyWait.rejectedReason}
        retrying={joining}
        onCancel={() => setLobbyWait(null)}
        onRetry={() => void handleJoin(lobbyWait)}
      />
    );
  }

  const wrap = (node: ReactNode) => (
    <SafeAreaView edges={["top", "bottom"]} style={[s.screen, s.flex]}>
      {node}
    </SafeAreaView>
  );
  const toggle = (k: "initialAudio" | "initialVideo") => () => {
    hapticLight();
    setMedia((m) => ({ ...m, [k]: !m[k] }));
  };

  if (busy) {
    return wrap(
      <View style={[s.card, s.cardColors, cardShadow(isDark), s.center, { paddingVertical: 28 }]}>
        <LsmLogoMark size={38} iconSize={20} />
        <ActivityIndicator size="large" color={colors.accent} />
        <Text style={s.loadingText}>Загрузка встречи...</Text>
        <Btn label="Отмена" variant="ghost" size="sm" onPress={onClose} />
      </View>,
    );
  }
  if (!meeting || loadErr) {
    return wrap(
      <EmptyState
        testID="guest-meeting-error"
        icon="alert-circle-outline"
        tone="amber"
        title="Встреча недоступна"
        description={loadErr ?? "Встреча не найдена или была удалена"}
        primaryAction={{
          label: "Повторить",
          icon: "refresh-outline",
          testID: "guest-retry-load-btn",
          onPress: () => setReloadTick((n) => n + 1),
        }}
        secondaryAction={{
          label: "Войти как сотрудник",
          testID: "guest-error-login-btn",
          onPress: onLoginEmployee,
        }}
      >
        <Btn label="Закрыть" variant="ghost" size="sm" onPress={onClose} />
      </EmptyState>,
    );
  }
  if (!meeting.allowExternalGuests) {
    return wrap(
      <EmptyState
        testID="guest-external-disabled-screen"
        icon="lock-closed-outline"
        tone="amber"
        title={meeting.title}
        description="Подключение внешних участников отключено"
        primaryAction={{
          label: "Войти как сотрудник",
          icon: "shield-checkmark-outline",
          testID: "guest-switch-to-employee-login-btn",
          onPress: onLoginEmployee,
        }}
        secondaryAction={{
          label: "Закрыть",
          testID: "guest-external-disabled-close-btn",
          onPress: onClose,
        }}
      >
        <Text style={s.lockHint}>
          {meeting.description ? `${meeting.description}\n` : ""}Эта встреча доступна только
          авторизованным сотрудникам компании. Войдите в корпоративный аккаунт.
        </Text>
      </EmptyState>,
    );
  }
  if (meeting.status === "ended") {
    return (
      <MeetingLinkArtifactsScreen
        serverUrl={serverUrl}
        slug={slug}
        token={null}
        onBack={onClose}
        onLoginEmployee={onLoginEmployee}
      />
    );
  }
  if (renderPreJoin) {
    return renderPreJoin({
      meeting,
      slug,
      displayName: name,
      onChangeDisplayName: setName,
      ...media,
      onToggleAudio: toggle("initialAudio"),
      onToggleVideo: toggle("initialVideo"),
      joining,
      error: joinErr,
      onJoin: (opts) => void handleJoin(opts),
      onBack: onClose,
      onLoginEmployee,
    });
  }

  const availability = getMeetingJoinAvailability(meeting);
  const active = meeting.status === "active";
  const sch = meeting.scheduledAt ? formatShortDateTime(meeting.scheduledAt) : null;
  const bannerMsg = joinErr ?? (availability.status !== "available" ? availability.message : null);
  const clearErr = joinErr ? () => setJoinErr(null) : undefined;
  const renderBtn = (k: "initialAudio" | "initialVideo") => {
    const isAud = k === "initialAudio";
    const on = media[k];
    const ic = isAud ? (on ? "mic" : "mic-off") : on ? "videocam" : "videocam-off";
    return (
      <TouchableOpacity
        key={k}
        activeOpacity={0.75}
        testID={`guest-toggle-${isAud ? "audio" : "video"}-btn`}
        onPress={toggle(k)}
        style={[s.row, s.boxLg, s.mediaBtn, on ? s.mediaOn : s.mediaMuted]}
      >
        <Ionicons name={ic} size={18} color={on ? colors.text : colors.dangerText} />
        <Text
          style={[s.mediaLabel, !on && { color: colors.dangerText }]}
        >{`${isAud ? "Микрофон" : "Камера"} ${on ? "вкл." : "выкл."}`}</Text>
      </TouchableOpacity>
    );
  };

  return wrap(
    <KeyboardAvoidView style={s.flex}>
      <ScrollView
        contentContainerStyle={s.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={[s.card, s.cardColors, cardShadow(isDark)]}>
          <View style={[s.row, s.headerRow]}>
            <View style={[s.row, s.brandRow]}>
              <LsmLogoMark size={36} iconSize={19} />
              <View style={s.flex}>
                <Text style={s.brandTitle}>LSM.Comms</Text>
                <Text style={s.brandSub}>Гостевое подключение</Text>
              </View>
            </View>
            <TouchableOpacity
              activeOpacity={0.75}
              testID="guest-close-btn"
              hitSlop={8}
              onPress={onClose}
              style={[s.closeBtn, s.center]}
            >
              <Ionicons name="close" size={18} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
          <View style={[s.meetingBox, s.meetingColors]}>
            <Text style={s.meetingTitle}>{meeting.title}</Text>
            {meeting.description ? (
              <Text style={s.meetingDesc} numberOfLines={3}>
                {meeting.description}
              </Text>
            ) : null}
            <View style={s.badgeRow}>
              <Badge
                tone={active ? "success" : "accent"}
                icon="videocam-outline"
                label={active ? "Идёт сейчас" : "Видеовстреча"}
              />
              {sch ? <Badge tone="neutral" icon="calendar-outline" label={sch} /> : null}
              {meeting.lobbyEnabled ? (
                <Badge tone="warning" icon="hourglass-outline" label="Комната ожидания" />
              ) : null}
            </View>
          </View>
          <ErrorBanner message={bannerMsg} tone={joinErr ? "error" : "warn"} onDismiss={clearErr} />
          <FormField
            testID="guest-display-name-input"
            label="Ваше имя"
            placeholder="Иван Петров"
            value={name}
            onChangeText={setName}
            autoCapitalize="words"
            maxLength={80}
            returnKeyType="go"
            onSubmitEditing={() => {
              if (availability.status === "available" && !joining) void handleJoin();
            }}
          />
          <View style={s.mediaRow}>
            {renderBtn("initialAudio")}
            {renderBtn("initialVideo")}
          </View>
          <Btn
            testID="guest-join-btn"
            label="Войти во встречу"
            icon="videocam-outline"
            size="lg"
            fullWidth
            loading={joining}
            disabled={availability.status !== "available"}
            onPress={() => void handleJoin()}
          />
          <Btn
            testID="guest-login-employee-btn"
            label="Войти как сотрудник"
            variant="ghost"
            size="sm"
            fullWidth
            onPress={onLoginEmployee}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidView>,
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center" },
  center: { alignItems: "center", justifyContent: "center" },
  screen: { backgroundColor: colors.bg, justifyContent: "center", paddingHorizontal: 18 },
  scrollContent: { flexGrow: 1, justifyContent: "center", paddingVertical: 16 },
  card: { borderRadius: RADII.xxl, borderWidth: 1, padding: 20, gap: 14 },
  cardColors: { backgroundColor: colors.surface, borderColor: colors.border },
  loadingText: { color: colors.textSecondary, fontSize: 14, fontWeight: "500" },
  lockHint: { color: colors.textMuted, fontSize: 12, lineHeight: 17, textAlign: "center" },
  headerRow: { justifyContent: "space-between", gap: 10 },
  brandRow: { gap: 10, flex: 1, minWidth: 0 },
  brandTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
  brandSub: { color: colors.textMuted, fontSize: 12 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.surfaceHover },
  meetingBox: { borderRadius: RADII.lg, borderWidth: 1, padding: 14, gap: 8 },
  meetingColors: { backgroundColor: colors.surfaceSubtle, borderColor: colors.border },
  meetingTitle: { color: colors.text, fontSize: 18, fontWeight: "700", letterSpacing: -0.2 },
  meetingDesc: { color: colors.textMuted, fontSize: 12.5, lineHeight: 18 },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  mediaRow: { flexDirection: "row", gap: 10 },
  boxLg: { borderRadius: RADII.lg, borderWidth: 1 },
  mediaBtn: { flex: 1, justifyContent: "center", gap: 7, padding: 11 },
  mediaOn: { borderColor: colors.borderStrong, backgroundColor: colors.surfaceElevated },
  mediaMuted: { backgroundColor: colors.dangerSurface, borderColor: colors.dangerBorder },
  mediaLabel: { color: colors.text, fontSize: 12.5, fontWeight: "600" },
}));
