import Ionicons from "@expo/vector-icons/Ionicons";
import { type MediaStream, mediaDevices } from "@livekit/react-native-webrtc";
import {
  formatDurationRu,
  getMeetingJoinAvailability,
  type JoinMeetingResponse,
  type MeetingSummary,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { isLobbyWaitingResponse, mobileApi } from "../../api";
import { MediaSettingsPanel } from "../../components/meeting/MediaSettingsModal";
import { BackPriority, useBackHandler } from "../../hooks/useBackHandler";
import {
  ensureMicrophonePermission,
  openAppPermissionSettings,
  requestMeetingMediaPermissions,
} from "../../mediaPermissions";
import {
  getDefaultOutgoingMicVolume,
  getNoiseSuppressionMode,
  getNoiseSuppressionStrength,
  getVideoStreamConfig,
  type MobileNoiseSuppressionMode,
  saveDefaultOutgoingMicVolume,
  saveNoiseSuppressionMode,
  saveNoiseSuppressionStrength,
  saveVideoStreamConfig,
} from "../../storage";
import { formatShortDateTime, RADII, SPACING, useAppTheme } from "../../theme";
import { Badge, Btn, copyText, createThemedStyles, ErrorBanner, FormField } from "../../ui";
import {
  DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  type MobileVideoStreamConfig,
} from "../../videoPresets";
import {
  DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  loadMobileVirtualBackground,
  type MobileVirtualBackgroundSelection,
  saveMobileVirtualBackground,
} from "../../virtualBackgrounds";
import { buildMeetingShareUrl, setPendingPreJoinMediaPrefs } from "../meetingScheduleUi";
import { PreJoinPreviewStage } from "./PreJoinPreviewStage";

interface PreJoinScreenProps {
  serverUrl: string;
  token: string;
  meeting?: MeetingSummary | null;
  meetingId?: string;
  inviteSlug?: string;
  displayNameDefault?: string;
  allowMemeBackgrounds?: boolean;
  onBack: () => void;
  onJoinMeeting: (
    meetingId: string,
    opts: { initialAudio: boolean; initialVideo: boolean },
  ) => Promise<void>;
  onJoinGuestSession?: (
    session: JoinMeetingResponse,
    opts: { initialAudio: boolean; initialVideo: boolean },
  ) => void;
}

export function PreJoinScreen({
  serverUrl,
  token,
  meeting: initialMeeting,
  meetingId: propMeetingId,
  inviteSlug: propInviteSlug,
  displayNameDefault = "",
  allowMemeBackgrounds = false,
  onBack,
  onJoinMeeting,
  onJoinGuestSession,
}: PreJoinScreenProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [meeting, setMeeting] = useState<MeetingSummary | null>(initialMeeting ?? null);
  const [loadingInfo, setLoadingInfo] = useState(!initialMeeting);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [guestName, setGuestName] = useState(displayNameDefault);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [joining, setJoining] = useState(false);
  const [waitingLobby, setWaitingLobby] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [micVolume, setMicVolume] = useState(100);
  const [noiseMode, setNoiseMode] = useState<MobileNoiseSuppressionMode>("standard");
  const [noiseStrength, setNoiseStrength] = useState(70);
  const [videoConfig, setVideoConfig] = useState<MobileVideoStreamConfig>(
    DEFAULT_MOBILE_VIDEO_STREAM_CONFIG,
  );
  const [bgSelection, setBgSelection] = useState<MobileVirtualBackgroundSelection>(
    DEFAULT_MOBILE_VIRTUAL_BACKGROUND,
  );
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);
  const lobbyPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const releaseLockRef = useRef(false);

  const targetId = meeting?.id ?? propMeetingId ?? "";
  const targetSlug = meeting?.inviteSlug ?? propInviteSlug ?? "";

  useEffect(() => {
    void Promise.all([
      getDefaultOutgoingMicVolume(),
      getNoiseSuppressionMode(),
      getNoiseSuppressionStrength(),
      getVideoStreamConfig(),
      loadMobileVirtualBackground(allowMemeBackgrounds),
    ]).then(([vol, ns, str, vid, bg]) => {
      setMicVolume(vol);
      setNoiseMode(ns);
      setNoiseStrength(str);
      setVideoConfig(vid);
      setBgSelection(bg);
    });
  }, [allowMemeBackgrounds]);

  const refreshMeetingMeta = useCallback(async () => {
    try {
      if (token && (propMeetingId || meeting?.id)) {
        const res = await mobileApi.getMeeting(
          serverUrl,
          token,
          propMeetingId || meeting?.id || "",
        );
        setMeeting(res.meeting);
        return;
      }
      if (propInviteSlug || meeting?.inviteSlug) {
        const res = await mobileApi.getMeetingBySlug(
          serverUrl,
          propInviteSlug || meeting?.inviteSlug || "",
        );
        setMeeting((prev) => ({ ...(prev ?? ({} as MeetingSummary)), ...res.meeting }));
      }
    } catch {
      // Keep cached summary
    } finally {
      setLoadingInfo(false);
    }
  }, [meeting?.id, meeting?.inviteSlug, propInviteSlug, propMeetingId, serverUrl, token]);

  useEffect(() => {
    void refreshMeetingMeta();
  }, [refreshMeetingMeta]);

  const scheduleAvail = useMemo(
    () => (meeting ? getMeetingJoinAvailability(meeting, nowMs) : null),
    [meeting, nowMs],
  );

  useEffect(() => {
    if (scheduleAvail?.status !== "too_early") return;
    const secTimer = setInterval(() => setNowMs(Date.now()), 1000);
    const pollTimer = setInterval(() => void refreshMeetingMeta(), 15_000);
    return () => {
      clearInterval(secTimer);
      clearInterval(pollTimer);
    };
  }, [refreshMeetingMeta, scheduleAvail?.status]);

  const stopPreviewStream = useCallback(() => {
    const cur = previewStreamRef.current;
    previewStreamRef.current = null;
    setPreviewStream(null);
    if (!cur) return;
    for (const track of cur.getTracks()) track.stop();
    cur.release(true);
  }, []);

  const startPreviewStream = useCallback(async () => {
    stopPreviewStream();
    if (!camOn || releaseLockRef.current) return;
    try {
      setPreviewError(null);
      const perms = await requestMeetingMediaPermissions({ needAudio: true, needCamera: true });
      if (perms.camera !== "granted") {
        setPreviewError("Нет доступа к камере предпросмотра — вход всё равно возможен");
        return;
      }
      const stream = await mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: facing },
      });
      if (!camOn || releaseLockRef.current) {
        for (const t of stream.getTracks()) t.stop();
        stream.release(true);
        return;
      }
      previewStreamRef.current = stream;
      setPreviewStream(stream);
    } catch {
      setPreviewError("Нет доступа к камере предпросмотра — вход всё равно возможен");
    }
  }, [camOn, facing, stopPreviewStream]);

  useEffect(() => {
    if (camOn) void startPreviewStream();
    else stopPreviewStream();
    return stopPreviewStream;
  }, [camOn, startPreviewStream, stopPreviewStream]);

  useEffect(() => {
    return () => {
      releaseLockRef.current = true;
      stopPreviewStream();
      if (lobbyPollRef.current) clearInterval(lobbyPollRef.current);
    };
  }, [stopPreviewStream]);

  useBackHandler(
    () => {
      if (waitingLobby) {
        if (lobbyPollRef.current) {
          clearInterval(lobbyPollRef.current);
          lobbyPollRef.current = null;
        }
        setWaitingLobby(false);
        setJoining(false);
        releaseLockRef.current = false;
        if (camOn) void startPreviewStream();
        return true;
      }
      if (advancedOpen) {
        setAdvancedOpen(false);
        return true;
      }
      return false;
    },
    { enabled: waitingLobby || advancedOpen, priority: BackPriority.SCREEN_MODE },
  );

  useBackHandler(
    () => {
      onBack();
      return true;
    },
    { priority: BackPriority.SCREEN },
  );

  const handleTogglePreJoinMic = useCallback(async () => {
    if (micOn) {
      setMicOn(false);
      return;
    }
    const status = await ensureMicrophonePermission();
    if (status === "granted") {
      setMicOn(true);
      return;
    }
    setMicOn(false);
    setError(
      status === "blocked"
        ? "Доступ к микрофону запрещён в настройках Android. Откройте настройки приложения, чтобы включить микрофон."
        : "Нужно разрешение на микрофон, чтобы говорить на встрече.",
    );
  }, [micOn]);

  const handleJoin = async () => {
    if (scheduleAvail?.status === "ended" || scheduleAvail?.status === "too_early") return;
    setError(null);
    setJoining(true);
    releaseLockRef.current = true;
    stopPreviewStream();
    await new Promise<void>((resolve) => setTimeout(resolve, 90));
    try {
      if (token && targetId) {
        setPendingPreJoinMediaPrefs(targetId, {
          initialAudio: micOn,
          initialVideo: camOn,
          cameraFacing: facing,
        });
        await onJoinMeeting(targetId, { initialAudio: micOn, initialVideo: camOn });
        return;
      }
      if (!token && targetSlug && onJoinGuestSession) {
        const res = await mobileApi.joinMeetingAsGuest(
          serverUrl,
          targetSlug,
          guestName.trim() || "Гость",
        );
        if (!isLobbyWaitingResponse(res)) {
          onJoinGuestSession(res, { initialAudio: micOn, initialVideo: camOn });
          return;
        }
        setWaitingLobby(true);
        lobbyPollRef.current = setInterval(() => {
          void mobileApi
            .getLobbyStatus(serverUrl, targetSlug, res.requestId, res.waitingToken)
            .then((status) => {
              if (status.status === "admitted") {
                if (lobbyPollRef.current) clearInterval(lobbyPollRef.current);
                setWaitingLobby(false);
                onJoinGuestSession(status.session, { initialAudio: micOn, initialVideo: camOn });
              } else if (status.status === "rejected") {
                if (lobbyPollRef.current) clearInterval(lobbyPollRef.current);
                setWaitingLobby(false);
                setError(status.reason || "Запрос на вход отклонён организатором");
                releaseLockRef.current = false;
              }
            })
            .catch(() => {
              // Retry on next interval
            });
        }, 2500);
        return;
      }
      setError("Не удалось определить комнату для подключения");
      releaseLockRef.current = false;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось подключиться к встрече");
      releaseLockRef.current = false;
      if (camOn) void startPreviewStream();
    } finally {
      setJoining(false);
    }
  };

  return (
    <SafeAreaView style={s.root} edges={["top", "bottom"]}>
      <View style={s.header}>
        <Pressable onPress={onBack} style={s.backBtn} hitSlop={8}>
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </Pressable>
        <View style={s.headerInfo}>
          <Text style={s.title} numberOfLines={1}>
            {meeting?.title ?? "Подготовка к звонку"}
          </Text>
          {meeting?.scheduledAt ? (
            <Text style={s.subtitle} numberOfLines={1}>
              {formatShortDateTime(meeting.scheduledAt)} ·{" "}
              {formatDurationRu(meeting.durationMinutes)}
            </Text>
          ) : null}
        </View>
        {targetSlug ? (
          <Pressable
            onPress={() => {
              void copyText(buildMeetingShareUrl(serverUrl, targetSlug)).then((ok) => {
                if (ok) {
                  setCopiedSlug(true);
                  setTimeout(() => setCopiedSlug(false), 1800);
                }
              });
            }}
            style={s.slugPill}
          >
            <Ionicons
              name={copiedSlug ? "checkmark" : "link-outline"}
              size={14}
              color={colors.primaryText}
            />
            <Text style={s.slugText}>{copiedSlug ? "Скопировано" : targetSlug}</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView contentContainerStyle={s.body} showsVerticalScrollIndicator={false}>
        <View style={s.badgesRow}>
          {meeting?.lobbyEnabled ? (
            <Badge tone="warning" icon="shield-outline" label="Зал ожидания включён" />
          ) : null}
          {meeting && !meeting.allowExternalGuests ? (
            <Badge tone="accent" icon="lock-closed-outline" label="Только свои" />
          ) : null}
          {loadingInfo ? <ActivityIndicator size="small" color={colors.accent} /> : null}
        </View>

        {scheduleAvail?.status === "too_early" ? (
          <ErrorBanner tone="warn" message={scheduleAvail.message} />
        ) : null}
        {scheduleAvail?.status === "ended" ? (
          <ErrorBanner tone="error" message={scheduleAvail.message} />
        ) : null}
        {waitingLobby ? (
          <ErrorBanner
            tone="info"
            message="Ожидаем, пока организатор впустит вас из зала ожидания..."
          />
        ) : null}
        <ErrorBanner message={error ?? previewError} onDismiss={() => setError(null)} />

        <PreJoinPreviewStage
          camOn={camOn}
          micOn={micOn}
          facing={facing}
          previewStream={previewStream}
          onFlipCamera={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
          onToggleMic={() => void handleTogglePreJoinMic()}
          onToggleCam={() => setCamOn((v) => !v)}
        />
        {error?.includes("настройках Android") ? (
          <Btn
            variant="secondary"
            size="sm"
            icon="settings-outline"
            label="Открыть настройки Android"
            onPress={() => void openAppPermissionSettings()}
          />
        ) : null}

        {!token ? (
          <FormField
            label="Ваше имя для встречи"
            value={guestName}
            onChangeText={setGuestName}
            placeholder="Например, Анна Иванова"
            returnKeyType="go"
            onSubmitEditing={() => {
              if (!joining) void handleJoin();
            }}
          />
        ) : null}

        <Pressable onPress={() => setAdvancedOpen((v) => !v)} style={s.advHeader}>
          <View style={s.advHeaderLeft}>
            <Ionicons name="options-outline" size={18} color={colors.accent} />
            <Text style={s.advTitle}>Дополнительные настройки звука и видео</Text>
          </View>
          <Ionicons
            name={advancedOpen ? "chevron-up" : "chevron-down"}
            size={18}
            color={colors.textDim}
          />
        </Pressable>

        {advancedOpen ? (
          <View style={s.advBody}>
            <MediaSettingsPanel
              serverUrl={serverUrl}
              noiseMode={noiseMode}
              onChangeNoiseMode={(mode) => {
                setNoiseMode(mode);
                void saveNoiseSuppressionMode(mode);
              }}
              noiseStrength={noiseStrength}
              onChangeNoiseStrength={(val) => {
                setNoiseStrength(val);
                void saveNoiseSuppressionStrength(val);
              }}
              defaultMicVolume={micVolume}
              onChangeDefaultMicVolume={(val) => {
                setMicVolume(val);
                void saveDefaultOutgoingMicVolume(val);
              }}
              videoConfig={videoConfig}
              onChangeVideoConfig={(next) => {
                setVideoConfig(next);
                void saveVideoStreamConfig(next);
              }}
              bgSelection={bgSelection}
              onChangeBgSelection={(next) => {
                setBgSelection(next);
                void saveMobileVirtualBackground(next, allowMemeBackgrounds);
              }}
              allowMemeBackgrounds={allowMemeBackgrounds}
              testIDPrefix="prejoin"
            />
          </View>
        ) : null}
      </ScrollView>

      <View style={s.footer}>
        <Btn
          variant="primary"
          size="lg"
          fullWidth
          icon="videocam"
          label={
            scheduleAvail?.status === "ended"
              ? "Встреча завершена"
              : scheduleAvail?.status === "too_early"
                ? "Ещё не время"
                : "Подключиться к встрече"
          }
          loading={joining || waitingLobby}
          disabled={scheduleAvail?.status === "ended" || scheduleAvail?.status === "too_early"}
          onPress={() => {
            void handleJoin();
          }}
        />
      </View>
    </SafeAreaView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceHover,
  },
  headerInfo: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: colors.text, fontSize: 16, fontWeight: "700" },
  subtitle: { color: colors.textSecondary, fontSize: 12 },
  slugPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  slugText: { color: colors.primaryText, fontSize: 11, fontWeight: "700" },
  body: { padding: SPACING.md, gap: SPACING.md, paddingBottom: 24 },
  badgesRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" },
  advHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  advHeaderLeft: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  advTitle: { color: colors.text, fontSize: 13, fontWeight: "700" },
  advBody: { gap: 10 },
  footer: {
    padding: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
}));
