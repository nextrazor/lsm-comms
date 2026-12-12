import Ionicons from "@expo/vector-icons/Ionicons";
import { type TrackReference, VideoTrack } from "@livekit/react-native";
import { formatBreakoutCountdown } from "@lsm/shared/client";
import { type Participant, Track } from "livekit-client";
import { memo, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { extractUserIdFromIdentity } from "../hooks/useMeetingSession";
import { ChatDetailScreen } from "../screens/ChatDetailScreen";
import type { MobileSocket } from "../socket";
import type { MobileNoiseSuppressionMode } from "../storage";
import { formatShortTime, useAppTheme } from "../theme";
import type {
  BreakoutRoomChatMessage,
  CallInviteDTO,
  ConversationSummaryDTO,
  MeetingParticipantDTO,
  PublicUser,
  UserRole,
} from "../types";
import {
  createThemedStyles,
  ErrorBanner,
  type IoniconName,
  ModalSheet,
  PERF_FLATLIST_PROPS,
  SearchBar,
  SegmentedTabs,
} from "../ui";
import type { MobileVideoStreamConfig } from "../videoPresets";
import type { MobileVirtualBackgroundSelection } from "../virtualBackgrounds";
import { MobileUserAvatar } from "./MobileUserAvatar";
import { MobileVideoStreamPicker } from "./MobileVideoStreamPicker";
import { MobileVirtualBackgroundPicker } from "./MobileVirtualBackgroundPicker";

export const MOBILE_AUDIO_VOL_MIN = 10;
const MOBILE_AUDIO_VOL_MAX = 150;
export const MOBILE_AUDIO_VOL_DEFAULT = 100;
export const MOBILE_SCREEN_AUDIO_VOL_MIN = 0;

export function clampMobileVolumePercent(
  v: unknown,
  fallback = MOBILE_AUDIO_VOL_DEFAULT,
  min = MOBILE_AUDIO_VOL_MIN,
): number {
  return typeof v === "number" && Number.isFinite(v)
    ? Math.min(MOBILE_AUDIO_VOL_MAX, Math.max(min, Math.round(v)))
    : fallback;
}

export function isAgentParticipant(p: { identity: string; metadata?: string | null }): boolean {
  if (p.identity.startsWith("agent:")) return true;
  try {
    return Boolean(p.metadata && (JSON.parse(p.metadata) as { isAiAgent?: boolean }).isAiAgent);
  } catch {
    return false;
  }
}

export function parseAvatarFromMetadata(metadata?: string | null): string | null {
  if (!metadata) return null;
  try {
    const url = (JSON.parse(metadata) as { avatarUrl?: unknown }).avatarUrl;
    return typeof url === "string" && url.trim() ? url.trim() : null;
  } catch {
    return null;
  }
}

function isExternalFromMetadata(metadata?: string | null): boolean {
  if (!metadata) return false;
  try {
    return Boolean((JSON.parse(metadata) as { isExternal?: unknown }).isExternal);
  } catch {
    return false;
  }
}

export function CallDurationText({ startedAt, style }: { startedAt: number; style?: object }) {
  const [sec, setSec] = useState(() => Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
  useEffect(() => {
    const id = setInterval(
      () => setSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000))),
      1000,
    );
    return () => clearInterval(id);
  }, [startedAt]);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return <Text style={style}>{h > 0 ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`}</Text>;
}

export function BreakoutCountdownText({
  targetIso,
  prefix = "",
  fallback = "",
  allowHours = false,
  style,
}: {
  targetIso?: string | null;
  prefix?: string;
  fallback?: string;
  allowHours?: boolean;
  style?: object;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!targetIso) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [targetIso]);
  const formatted = formatBreakoutCountdown(
    targetIso,
    nowMs,
    allowHours ? { allowHours: true } : undefined,
  );
  if (!formatted) return fallback ? <Text style={style}>{fallback}</Text> : null;
  return (
    <Text style={style}>
      {prefix}
      {formatted}
    </Text>
  );
}

export interface ParticipantTrackBundle {
  camPub?: TrackReference;
  micPub?: TrackReference;
  screenPub?: TrackReference;
}

export const ParticipantTile = memo(function ParticipantTile({
  serverUrl,
  avatarUrl,
  videoTrackRef,
  isScreenShare,
  useContainFit,
  tileHeight,
  isSpeaking,
  isMicEnabled,
  displayName,
  isLocal,
  isAiAgent,
}: {
  serverUrl: string;
  avatarUrl?: string | null;
  videoTrackRef?: TrackReference;
  isScreenShare: boolean;
  useContainFit: boolean;
  tileHeight: number;
  isSpeaking: boolean;
  isMicEnabled: boolean;
  displayName: string;
  isLocal: boolean;
  isAiAgent: boolean;
}) {
  const s = useStyles();
  return (
    <View style={[s.tile, { height: tileHeight }, isSpeaking && s.tileSpeaking]}>
      {videoTrackRef ? (
        <VideoTrack
          trackRef={videoTrackRef}
          style={s.videoView}
          objectFit={useContainFit ? "contain" : "cover"}
        />
      ) : (
        <View style={s.tilePlaceholder}>
          <MobileUserAvatar
            serverUrl={serverUrl}
            displayName={displayName}
            avatarUrl={avatarUrl}
            size={64}
            fontSize={22}
          />
        </View>
      )}
      <View style={s.tileLabel}>
        <Text style={s.tileName} numberOfLines={1}>
          {displayName}
          {isLocal ? " (Вы)" : ""}
          {isScreenShare ? " • Экран" : ""}
        </Text>
        {isAiAgent && (
          <View style={s.aiPill}>
            <Text style={s.aiPillText}>ИИ</Text>
          </View>
        )}
        <Ionicons
          name={isMicEnabled ? "mic" : "mic-off"}
          size={13}
          color={isMicEnabled ? "#6ee7b7" : "#fda4af"}
        />
      </View>
    </View>
  );
});

function MobileVolumeControl({
  label,
  hint,
  value,
  min = MOBILE_AUDIO_VOL_MIN,
  accentColor,
  disabled = false,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min?: number;
  accentColor: string;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const safeVal = clampMobileVolumePercent(value, MOBILE_AUDIO_VOL_DEFAULT, min);
  const fillPct = Math.max(
    0,
    Math.min(100, ((safeVal - min) / (MOBILE_AUDIO_VOL_MAX - min)) * 100),
  );
  return (
    <View style={s.volBox}>
      <View style={s.volHdr}>
        <View style={s.flex1}>
          <Text style={s.volLbl} numberOfLines={1}>
            {label}
          </Text>
          {hint ? (
            <Text style={s.volHint} numberOfLines={1}>
              {hint}
            </Text>
          ) : null}
        </View>
        <Pressable
          disabled={disabled}
          onPress={() => onChange(MOBILE_AUDIO_VOL_DEFAULT)}
          style={[s.volBadge, { borderColor: accentColor }]}
        >
          <Text style={[s.volPct, { color: accentColor }]}>{safeVal}%</Text>
        </Pressable>
      </View>
      <View style={s.volRow}>
        <Pressable
          disabled={disabled || safeVal <= min}
          onPress={() =>
            onChange(clampMobileVolumePercent(safeVal - 10, MOBILE_AUDIO_VOL_DEFAULT, min))
          }
          style={({ pressed }) => [
            s.volBtn,
            (disabled || safeVal <= min) && s.dimmed,
            pressed && s.pressed,
          ]}
          accessibilityLabel={`Уменьшить ${label}`}
        >
          <Ionicons name="remove" size={14} color={colors.text} />
        </Pressable>
        <View style={s.volTrack}>
          <View style={[s.volFill, { width: `${fillPct}%`, backgroundColor: accentColor }]} />
        </View>
        <Pressable
          disabled={disabled || safeVal >= MOBILE_AUDIO_VOL_MAX}
          onPress={() =>
            onChange(clampMobileVolumePercent(safeVal + 10, MOBILE_AUDIO_VOL_DEFAULT, min))
          }
          style={({ pressed }) => [
            s.volBtn,
            (disabled || safeVal >= MOBILE_AUDIO_VOL_MAX) && s.dimmed,
            pressed && s.pressed,
          ]}
          accessibilityLabel={`Увеличить ${label}`}
        >
          <Ionicons name="add" size={14} color={colors.text} />
        </Pressable>
      </View>
    </View>
  );
}

const NS_MODES = [
  { id: "off", label: "Выкл", desc: "Без фильтрации — подходит для музыки и тихих помещений." },
  {
    id: "standard",
    label: "Стандарт",
    desc: "Встроенное шумоподавление WebRTC с минимальной нагрузкой.",
  },
  {
    id: "enhanced",
    label: "Усиленный",
    desc: "Аппаратная изоляция голоса ОС (Voice Isolation + режим голосовой связи).",
  },
] as const;

export function MicSettingsModal(p: {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  noiseMode: MobileNoiseSuppressionMode;
  noiseApplying: boolean;
  onSelectNoiseMode: (m: MobileNoiseSuppressionMode) => void;
  selfMicVolumePercent: number;
  onChangeSelfMicVolume: (v: number) => void;
  speakerEnabled: boolean;
  onToggleSpeaker: () => void;
  videoStreamConfig: MobileVideoStreamConfig;
  videoApplying: boolean;
  onSelectVideoStream: (c: MobileVideoStreamConfig) => void;
  allowMemeBackgrounds: boolean;
  virtualBackground: MobileVirtualBackgroundSelection;
  onChangeVirtualBackground: (b: MobileVirtualBackgroundSelection) => void;
  canManageBreakouts: boolean;
  breakoutRoomsEnabled: boolean;
  togglingBreakoutsEnabled: boolean;
  isBreakoutOpenOrClosing: boolean;
  onToggleBreakoutRoomsEnabled?: (e: boolean) => void;
  onOpenBreakouts?: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [specialOpen, setSpecialOpen] = useState(false);
  const activeNs = NS_MODES.find((m) => m.id === p.noiseMode) ?? NS_MODES[1];
  return (
    <ModalSheet
      visible={p.visible}
      onClose={p.onClose}
      title="Настройки аудио и видео"
      scrollable
      maxHeight="84%"
    >
      <View style={s.gap8}>
        <View style={s.rowBetween}>
          <Text style={s.secLbl}>Шумоподавление</Text>
          {p.noiseApplying ? (
            <ActivityIndicator size="small" color={colors.successText} />
          ) : (
            <Text style={[s.secVal, { color: colors.successText }]}>{activeNs.label}</Text>
          )}
        </View>
        <View style={s.nsRow}>
          {NS_MODES.map((m) => {
            const sel = p.noiseMode === m.id;
            return (
              <Pressable
                key={m.id}
                testID={`call-ns-${m.id}`}
                disabled={p.noiseApplying}
                onPress={() => p.onSelectNoiseMode(m.id)}
                style={({ pressed }) => [
                  s.nsBtn,
                  sel && { backgroundColor: colors.successSurface, borderColor: colors.success },
                  pressed && s.pressed,
                ]}
              >
                <Text style={[s.nsTxt, sel && { color: colors.successText }]}>{m.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={s.hintTxt}>{activeNs.desc}</Text>
      </View>

      <MobileVolumeControl
        label="Громкость микрофона (для всех)"
        hint="10–150% • Нажмите на % для сброса на 100%"
        value={p.selfMicVolumePercent}
        accentColor={p.selfMicVolumePercent > 100 ? colors.warning : colors.primary}
        onChange={p.onChangeSelfMicVolume}
      />

      <Pressable
        onPress={p.onToggleSpeaker}
        style={({ pressed }) => [s.boxBtn, pressed && s.pressed]}
      >
        <View style={s.rowGap10}>
          <Ionicons
            name={p.speakerEnabled ? "volume-high" : "ear-outline"}
            size={18}
            color={colors.text}
          />
          <Text style={s.boxBtnTxt}>
            Вывод звука: {p.speakerEnabled ? "Громкая связь" : "Разговорный динамик"}
          </Text>
        </View>
        <Text style={s.linkTxt}>Переключить</Text>
      </Pressable>

      <View style={s.divider} />
      <MobileVideoStreamPicker
        config={p.videoStreamConfig}
        onChange={p.onSelectVideoStream}
        applying={p.videoApplying}
        testIDPrefix="call-video"
      />
      <View style={s.divider} />
      <MobileVirtualBackgroundPicker
        serverUrl={p.serverUrl}
        selection={p.virtualBackground}
        allowMemeBackgrounds={p.allowMemeBackgrounds}
        onChange={p.onChangeVirtualBackground}
        testIDPrefix="call-bg"
      />

      {p.canManageBreakouts && (
        <>
          <View style={s.divider} />
          <View style={s.gap8}>
            <Pressable
              testID="mobile-call-special-settings-toggle"
              onPress={() => setSpecialOpen((v) => !v)}
              style={({ pressed }) => [s.boxBtn, pressed && s.pressed]}
            >
              <View style={s.rowGap8}>
                <Ionicons name="grid-outline" size={17} color={colors.primary} />
                <Text style={s.boxBtnTxt}>Особые настройки встречи</Text>
              </View>
              <Ionicons
                name={specialOpen ? "chevron-up" : "chevron-down"}
                size={17}
                color={colors.textMuted}
              />
            </Pressable>
            {specialOpen && (
              <View style={s.specialBox}>
                <View style={s.rowBetween}>
                  <View style={s.flex1}>
                    <Text style={s.boxBtnTxt}>Сессионные залы</Text>
                    <Text style={s.subHint}>Показать кнопку управления залами в шапке встречи</Text>
                  </View>
                  <Switch
                    testID="mobile-call-breakout-enabled-switch"
                    value={p.breakoutRoomsEnabled}
                    disabled={p.togglingBreakoutsEnabled || p.isBreakoutOpenOrClosing}
                    onValueChange={(v) => p.onToggleBreakoutRoomsEnabled?.(v)}
                  />
                </View>
                {p.onOpenBreakouts && (
                  <Pressable
                    testID="mobile-call-open-breakouts-from-options-btn"
                    onPress={p.onOpenBreakouts}
                    style={({ pressed }) => [s.openBoBtn, pressed && s.pressed]}
                  >
                    <Ionicons name="grid-outline" size={16} color={colors.primary} />
                    <Text style={[s.linkTxt, { fontSize: 13 }]}>Открыть управление залами</Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        </>
      )}
    </ModalSheet>
  );
}

export function ParticipantsModal(p: {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  currentUserId: string;
  createdById?: string | null;
  isHost: boolean;
  canModerateMeeting: boolean;
  participants: Participant[];
  meetingParticipants: MeetingParticipantDTO[];
  trackByParticipantSid: Map<string, ParticipantTrackBundle>;
  selfMicVolumePercent: number;
  onChangeSelfMicVolume: (v: number) => void;
  localParticipantVolumes: Record<string, number>;
  localScreenShareVolumes: Record<string, number>;
  remoteMicVolumes: Record<string, { volumePercent: number; appliedLocally: boolean }>;
  adminAllMicVolume: number;
  onChangeAdminAllMicVolume: (v: number) => void;
  moderationBusyKey: string | null;
  moderationError: string | null;
  onModerateAction: (
    a:
      | "mute_participant"
      | "mute_video"
      | "mute_all"
      | "kick_participant"
      | "set_participant_mic_volume"
      | "set_all_mic_volume",
    id?: string,
    v?: number,
  ) => void;
  onSetLocalParticipantVolume: (id: string, v: number) => void;
  onSetLocalScreenShareVolume: (id: string, v: number) => void;
  onModerateParticipantMicVolume: (id: string, v: number) => void;
  onToggleParticipantModerator: (userId: string, role: "moderator" | "participant") => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const activeIds = new Set(p.participants.map((x) => x.identity));
  const offline = p.meetingParticipants.filter((mp) => !activeIds.has(`user:${mp.userId}`));
  const remoteHumans = p.participants.filter((x) => !x.isLocal && !isAgentParticipant(x)).length;

  return (
    <Modal
      visible={p.visible}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={p.onClose}
    >
      <View style={s.fullModal}>
        <View style={[s.modalHeader, { paddingTop: Math.max(insets.top, 10) + 6 }]}>
          <Text style={[s.modalTitle, { flex: 1 }]}>Участники ({p.participants.length})</Text>
          <Pressable
            hitSlop={8}
            style={({ pressed }) => [s.hdrBtn, pressed && s.pressed]}
            onPress={p.onClose}
          >
            <Ionicons name="close" size={18} color={colors.text} />
            <Text style={s.hdrBtnTxt}>Закрыть</Text>
          </Pressable>
        </View>
        {p.canModerateMeeting && (
          <View style={s.modTopBar}>
            <Pressable
              testID="call-mute-all-btn"
              disabled={Boolean(p.moderationBusyKey)}
              style={({ pressed }) => [
                s.muteAllBtn,
                Boolean(p.moderationBusyKey) && s.dimmed,
                pressed && s.pressed,
              ]}
              onPress={() => p.onModerateAction("mute_all")}
            >
              <Ionicons name="mic-off-outline" size={16} color="#fff" />
              <Text style={s.muteAllTxt}>
                {p.moderationBusyKey === "mute_all" ? "Отключение..." : "Выключить звук всем"}
              </Text>
            </Pressable>
            {remoteHumans >= 2 && (
              <View style={{ marginTop: 8, gap: 6 }}>
                <MobileVolumeControl
                  label="Микрофон всем участникам"
                  hint="Меняет исходящую громкость у всех (10–150%)"
                  value={p.adminAllMicVolume}
                  accentColor={colors.warning}
                  disabled={Boolean(p.moderationBusyKey)}
                  onChange={p.onChangeAdminAllMicVolume}
                />
                <Pressable
                  disabled={Boolean(p.moderationBusyKey)}
                  style={({ pressed }) => [
                    s.muteAllBtn,
                    { backgroundColor: colors.warning },
                    Boolean(p.moderationBusyKey) && s.dimmed,
                    pressed && s.pressed,
                  ]}
                  onPress={() =>
                    p.onModerateAction("set_all_mic_volume", undefined, p.adminAllMicVolume)
                  }
                >
                  <Ionicons name="volume-high-outline" size={16} color="#111" />
                  <Text style={[s.muteAllTxt, { color: "#111" }]}>
                    {p.moderationBusyKey === "set_all_mic_volume"
                      ? "Применение..."
                      : `Применить всем (${p.adminAllMicVolume}%)`}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        )}
        <ErrorBanner message={p.moderationError} style={{ marginHorizontal: 14, marginTop: 10 }} />
        <ScrollView
          contentContainerStyle={{
            padding: 14,
            paddingBottom: Math.max(insets.bottom, 14) + 12,
            gap: 8,
          }}
        >
          {p.participants.map((part) => {
            const uid = extractUserIdFromIdentity(part.identity);
            const mp = uid ? p.meetingParticipants.find((m) => m.userId === uid) : undefined;
            const bundle = p.trackByParticipantSid.get(part.sid || part.identity);
            const isAi = isAgentParticipant(part);
            const isGuest =
              part.identity.startsWith("guest:") || isExternalFromMetadata(part.metadata);
            const isOrg =
              mp?.role === "organizer" || Boolean(p.createdById && uid === p.createdById);
            const isMod = mp?.role === "moderator";
            const name = part.name || part.identity;
            const avatar = parseAvatarFromMetadata(part.metadata) ?? mp?.avatarUrl ?? null;
            const micOn = bundle?.micPub
              ? !bundle.micPub.publication.isMuted
              : part.isMicrophoneEnabled;
            const camOn = bundle?.camPub
              ? !bundle.camPub.publication.isMuted
              : part.isCameraEnabled;
            const canMod =
              p.canModerateMeeting && !part.isLocal && !isAi && !isOrg && (p.isHost || !isMod);
            const canRole =
              p.isHost && !part.isLocal && !isAi && !isGuest && !isOrg && Boolean(uid);
            const locVol = p.localParticipantVolumes[part.identity] ?? MOBILE_AUDIO_VOL_DEFAULT;
            const scrVol = p.localScreenShareVolumes[part.identity] ?? MOBILE_AUDIO_VOL_DEFAULT;
            const hasScrAudio =
              Boolean(bundle?.screenPub) ||
              Boolean(part.getTrackPublication(Track.Source.ScreenShareAudio)?.track);

            return (
              <View key={part.identity} style={s.card}>
                <View style={s.rowGap10}>
                  <MobileUserAvatar
                    serverUrl={p.serverUrl}
                    displayName={name}
                    avatarUrl={avatar}
                    size={38}
                    fontSize={13}
                  />
                  <View style={s.flex1}>
                    <View style={s.badgeLine}>
                      <Text style={s.rowName} numberOfLines={1}>
                        {name}
                        {part.isLocal ? " (Вы)" : ""}
                      </Text>
                      {isAi && (
                        <View style={[s.badge, { backgroundColor: colors.violetSurface }]}>
                          <Text style={[s.badgeTxt, { color: colors.violetText }]}>ИИ</Text>
                        </View>
                      )}
                      {isOrg && (
                        <View style={[s.badge, { backgroundColor: colors.warningSurface }]}>
                          <Text style={[s.badgeTxt, { color: colors.warningText }]}>
                            Организатор
                          </Text>
                        </View>
                      )}
                      {!isOrg && isMod && (
                        <View style={[s.badge, { backgroundColor: colors.infoSurface }]}>
                          <Text style={[s.badgeTxt, { color: colors.infoText }]}>Модератор</Text>
                        </View>
                      )}
                      {isGuest && (
                        <View style={[s.badge, { backgroundColor: colors.chipBg }]}>
                          <Text style={[s.badgeTxt, { color: colors.textMuted }]}>Гость</Text>
                        </View>
                      )}
                    </View>
                    <View style={[s.rowGap8, { marginTop: 3 }]}>
                      <Ionicons
                        name={micOn ? "mic-outline" : "mic-off-outline"}
                        size={13}
                        color={micOn ? colors.successText : colors.dangerText}
                      />
                      <Ionicons
                        name={camOn ? "videocam-outline" : "videocam-off-outline"}
                        size={13}
                        color={camOn ? colors.successText : colors.textMuted}
                      />
                    </View>
                  </View>
                </View>
                {part.isLocal ? (
                  <MobileVolumeControl
                    label="Мой микрофон (для всех)"
                    value={p.selfMicVolumePercent}
                    accentColor={p.selfMicVolumePercent > 100 ? colors.warning : colors.primary}
                    onChange={p.onChangeSelfMicVolume}
                  />
                ) : (
                  <View style={{ gap: 6 }}>
                    <MobileVolumeControl
                      label="Микрофон (для меня)"
                      value={locVol}
                      accentColor={locVol > 100 ? colors.warning : colors.primary}
                      onChange={(v) => p.onSetLocalParticipantVolume(part.identity, v)}
                    />
                    {hasScrAudio && (
                      <MobileVolumeControl
                        label="Звук стрима (для меня)"
                        min={MOBILE_SCREEN_AUDIO_VOL_MIN}
                        value={scrVol}
                        accentColor={
                          scrVol === 0
                            ? colors.dangerText
                            : scrVol > 100
                              ? colors.warning
                              : colors.infoText
                        }
                        onChange={(v) => p.onSetLocalScreenShareVolume(part.identity, v)}
                      />
                    )}
                    {canMod && remoteHumans >= 2 && (
                      <MobileVolumeControl
                        label="Микрофон для всех"
                        value={
                          p.remoteMicVolumes[part.identity]?.volumePercent ??
                          MOBILE_AUDIO_VOL_DEFAULT
                        }
                        accentColor={colors.warning}
                        disabled={Boolean(p.moderationBusyKey)}
                        onChange={(v) => p.onModerateParticipantMicVolume(part.identity, v)}
                      />
                    )}
                  </View>
                )}
                {(canMod || canRole) && (
                  <View style={s.actionRow}>
                    {canMod && (
                      <>
                        <Pressable
                          hitSlop={6}
                          disabled={Boolean(p.moderationBusyKey)}
                          style={s.chipBtn}
                          onPress={() => p.onModerateAction("mute_participant", part.identity)}
                          accessibilityLabel={`Выключить микрофон ${name}`}
                        >
                          <Ionicons name="mic-off-outline" size={14} color={colors.text} />
                          <Text style={s.chipTxt}>Микр.</Text>
                        </Pressable>
                        <Pressable
                          hitSlop={6}
                          disabled={Boolean(p.moderationBusyKey)}
                          style={s.chipBtn}
                          onPress={() => p.onModerateAction("mute_video", part.identity)}
                          accessibilityLabel={`Выключить камеру ${name}`}
                        >
                          <Ionicons name="videocam-off-outline" size={14} color={colors.text} />
                          <Text style={s.chipTxt}>Камера</Text>
                        </Pressable>
                        <Pressable
                          hitSlop={6}
                          disabled={Boolean(p.moderationBusyKey)}
                          style={[s.chipBtn, { backgroundColor: colors.dangerSurface }]}
                          onPress={() =>
                            Alert.alert("Удалить участника?", `Исключить ${name} из встречи?`, [
                              { text: "Отмена", style: "cancel" },
                              {
                                text: "Удалить",
                                style: "destructive",
                                onPress: () =>
                                  p.onModerateAction("kick_participant", part.identity),
                              },
                            ])
                          }
                          accessibilityLabel={`Удалить ${name}`}
                        >
                          <Ionicons
                            name="person-remove-outline"
                            size={14}
                            color={colors.dangerText}
                          />
                          <Text style={[s.chipTxt, { color: colors.dangerText }]}>Удалить</Text>
                        </Pressable>
                      </>
                    )}
                    {canRole && uid && (
                      <Pressable
                        hitSlop={6}
                        disabled={Boolean(p.moderationBusyKey)}
                        style={[s.chipBtn, isMod && { backgroundColor: colors.infoSurface }]}
                        onPress={() =>
                          p.onToggleParticipantModerator(uid, isMod ? "participant" : "moderator")
                        }
                      >
                        <Ionicons
                          name="shield-outline"
                          size={14}
                          color={isMod ? colors.infoText : colors.primary}
                        />
                        <Text
                          style={[s.chipTxt, { color: isMod ? colors.infoText : colors.primary }]}
                        >
                          {isMod ? "Снять модератора" : "Назначить модератором"}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                )}
              </View>
            );
          })}
          {offline.length > 0 && (
            <View style={{ marginTop: 10, gap: 8 }}>
              <Text style={s.secLbl}>Приглашённые ({offline.length})</Text>
              {offline.map((mp) => {
                const isOrg = mp.role === "organizer";
                const isMod = mp.role === "moderator";
                return (
                  <View key={mp.userId} style={s.inviteRow}>
                    <MobileUserAvatar
                      serverUrl={p.serverUrl}
                      displayName={mp.displayName}
                      avatarUrl={mp.avatarUrl}
                      size={34}
                      fontSize={12}
                    />
                    <View style={s.flex1}>
                      <View style={s.badgeLine}>
                        <Text style={s.rowName} numberOfLines={1}>
                          {mp.displayName}
                        </Text>
                        {(isOrg || isMod) && (
                          <View
                            style={[
                              s.badge,
                              {
                                backgroundColor: isOrg ? colors.warningSurface : colors.infoSurface,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                s.badgeTxt,
                                { color: isOrg ? colors.warningText : colors.infoText },
                              ]}
                            >
                              {isOrg ? "Организатор" : "Модератор"}
                            </Text>
                          </View>
                        )}
                      </View>
                      {mp.email ? (
                        <Text style={s.subTxt} numberOfLines={1}>
                          {mp.email}
                        </Text>
                      ) : null}
                    </View>
                    {p.isHost && mp.userId !== p.currentUserId && !isOrg && (
                      <Pressable
                        hitSlop={6}
                        disabled={Boolean(p.moderationBusyKey)}
                        style={[s.chipBtn, isMod && { backgroundColor: colors.infoSurface }]}
                        onPress={() =>
                          p.onToggleParticipantModerator(
                            mp.userId,
                            isMod ? "participant" : "moderator",
                          )
                        }
                      >
                        <Text
                          style={[s.chipTxt, { color: isMod ? colors.infoText : colors.primary }]}
                        >
                          {isMod ? "Снять модератора" : "Модератор"}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const INVITE_STATUS_LABELS: Record<CallInviteDTO["status"], string> = {
  ringing: "Дозвон...",
  accepted: "Принял",
  declined: "Отклонил",
  missed: "Нет ответа",
  cancelled: "Отменено",
};

export function InviteModal(p: {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  query: string;
  onChangeQuery: (q: string) => void;
  loading: boolean;
  users: PublicUser[];
  activeParticipantSet: Set<string>;
  latestInviteByUser: Map<string, CallInviteDTO>;
  onCall: (uid: string) => void;
  onCancel: (inviteId: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={p.visible}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={p.onClose}
    >
      <View style={s.fullModal}>
        <View style={[s.modalHeader, { paddingTop: Math.max(insets.top, 10) + 6 }]}>
          <Text style={[s.modalTitle, { flex: 1 }]}>Позвонить коллеге в созвон</Text>
          <Pressable
            hitSlop={8}
            style={({ pressed }) => [s.hdrBtn, pressed && s.pressed]}
            onPress={p.onClose}
          >
            <Ionicons name="close" size={18} color={colors.text} />
            <Text style={s.hdrBtnTxt}>Закрыть</Text>
          </Pressable>
        </View>
        <View style={{ padding: 14, paddingBottom: 6 }}>
          <SearchBar
            value={p.query}
            onChangeText={p.onChangeQuery}
            placeholder="Поиск коллеги..."
          />
        </View>
        {p.loading ? (
          <View style={s.center}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <FlatList
            {...PERF_FLATLIST_PROPS}
            data={p.users}
            keyExtractor={(u) => u.id}
            contentContainerStyle={{
              padding: 14,
              paddingBottom: Math.max(insets.bottom, 14) + 12,
              gap: 8,
            }}
            renderItem={({ item }) => {
              const inCall = p.activeParticipantSet.has(`user:${item.id}`);
              const inv = p.latestInviteByUser.get(item.id);
              const ringing = inv?.status === "ringing";
              return (
                <View style={s.inviteRow}>
                  <MobileUserAvatar
                    serverUrl={p.serverUrl}
                    displayName={item.displayName}
                    avatarUrl={item.avatarUrl}
                    size={38}
                    fontSize={14}
                  />
                  <View style={s.flex1}>
                    <View style={s.rowGap6}>
                      <Text style={[s.rowName, { flexShrink: 1 }]} numberOfLines={1}>
                        {item.displayName}
                      </Text>
                      {item.role === "guest" && (
                        <View style={[s.badge, { backgroundColor: colors.chipBg }]}>
                          <Text style={[s.badgeTxt, { color: colors.textMuted }]}>Гость</Text>
                        </View>
                      )}
                    </View>
                    {item.email ? (
                      <Text style={s.subTxt} numberOfLines={1}>
                        {item.email}
                      </Text>
                    ) : null}
                    {!inCall && inv && inv.status !== "cancelled" && (
                      <Text
                        style={[
                          s.statusTxt,
                          inv.status === "ringing" && { color: colors.successText },
                          inv.status === "declined" && { color: colors.dangerText },
                          inv.status === "missed" && { color: colors.warningText },
                        ]}
                      >
                        {INVITE_STATUS_LABELS[inv.status]}
                      </Text>
                    )}
                  </View>
                  {inCall ? (
                    <View style={[s.invBtn, { backgroundColor: colors.surfaceAlt }]}>
                      <Text style={[s.invBtnTxt, { color: colors.textMuted }]}>В созвоне</Text>
                    </View>
                  ) : ringing && inv ? (
                    <Pressable
                      hitSlop={8}
                      style={({ pressed }) => [
                        s.invBtn,
                        { backgroundColor: colors.danger },
                        pressed && s.pressed,
                      ]}
                      onPress={() => p.onCancel(inv.id)}
                    >
                      <Text style={s.invBtnTxt}>Отменить</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      hitSlop={8}
                      style={({ pressed }) => [
                        s.invBtn,
                        { backgroundColor: colors.success },
                        pressed && s.pressed,
                      ]}
                      onPress={() => p.onCall(item.id)}
                    >
                      <Ionicons name="call" size={14} color="#fff" />
                      <Text style={s.invBtnTxt}>Позвонить</Text>
                    </Pressable>
                  )}
                </View>
              );
            }}
          />
        )}
      </View>
    </Modal>
  );
}

export function RecordingModal(p: {
  visible: boolean;
  onClose: () => void;
  recordingActive: boolean;
  recordingLayout: "smart" | "speaker" | null;
  recordingBusy: boolean;
  onStartRecording: (mode: "audio_video" | "audio_only", layout?: "smart" | "speaker") => void;
  onSwitchLayout: (layout: "smart" | "speaker") => void;
  onStopRecording: () => void;
}) {
  const s = useStyles();
  const activeLayout = p.recordingLayout ?? "smart";
  const options: Array<{
    testID: string;
    icon: IoniconName;
    color: string;
    title: string;
    desc: string;
    active?: boolean;
    danger?: boolean;
    disabled?: boolean;
    onPress: () => void;
  }> = p.recordingActive
    ? [
        {
          testID: "mobile-switch-recording-layout-smart-btn",
          icon: "grid-outline",
          color: "#38bdf8",
          title: "Сетка + экран",
          desc: "Плитки участников, при показе экрана — фокус 80% + колонка",
          active: activeLayout === "smart",
          disabled: p.recordingBusy || activeLayout === "smart",
          onPress: () => p.onSwitchLayout("smart"),
        },
        {
          testID: "mobile-switch-recording-layout-speaker-btn",
          icon: "person-outline",
          color: "#34d399",
          title: "Активный докладчик",
          desc: "Крупно говорящий, при показе экрана — экран + спикер",
          active: activeLayout === "speaker",
          disabled: p.recordingBusy || activeLayout === "speaker",
          onPress: () => p.onSwitchLayout("speaker"),
        },
        {
          testID: "mobile-stop-recording-modal-btn",
          icon: "stop-circle-outline",
          color: "#fb7185",
          title: "Остановить запись",
          desc: "Завершить запись и сохранить MP4 в хранилище",
          danger: true,
          disabled: p.recordingBusy,
          onPress: p.onStopRecording,
        },
      ]
    : [
        {
          testID: "mobile-start-recording-audio-video-btn",
          icon: "grid-outline",
          color: "#38bdf8",
          title: "Видео • Сетка + экран",
          desc: "MP4 • плитки участников, при шаре — фокус на экране (как в Zoom)",
          disabled: p.recordingBusy,
          onPress: () => p.onStartRecording("audio_video", "smart"),
        },
        {
          testID: "mobile-start-recording-speaker-btn",
          icon: "videocam-outline",
          color: "#818cf8",
          title: "Видео • Активный докладчик",
          desc: "MP4 • крупно говорящий + лента, при шаре — экран + спикер",
          disabled: p.recordingBusy,
          onPress: () => p.onStartRecording("audio_video", "speaker"),
        },
        {
          testID: "mobile-start-recording-audio-only-btn",
          icon: "mic-outline",
          color: "#34d399",
          title: "Только звук",
          desc: "MP3 • только аудиодорожка на сервере",
          disabled: p.recordingBusy,
          onPress: () => p.onStartRecording("audio_only"),
        },
      ];

  return (
    <ModalSheet
      visible={p.visible}
      onClose={p.onClose}
      title={p.recordingActive ? "Управление видеозаписью" : "Серверная запись встречи"}
      contentStyle={{ gap: 10 }}
    >
      {options.map((o) => (
        <Pressable
          key={o.testID}
          testID={o.testID}
          disabled={o.disabled}
          onPress={o.onPress}
          style={({ pressed }) => [
            s.recBtn,
            o.active && { borderColor: o.color, backgroundColor: "rgba(56,189,248,0.14)" },
            o.danger && {
              borderColor: "rgba(244,63,94,0.45)",
              backgroundColor: "rgba(244,63,94,0.16)",
            },
            o.disabled && !o.active && s.dimmed,
            pressed && s.pressed,
          ]}
        >
          <Ionicons name={o.icon} size={20} color={o.color} />
          <View style={s.flex1}>
            <Text style={[s.recTitle, o.danger && { color: "#fda4af" }]}>{o.title}</Text>
            <Text style={s.subTxt}>{o.desc}</Text>
          </View>
        </Pressable>
      ))}
    </ModalSheet>
  );
}

export function MeetingChatModal(p: {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  token: string;
  currentUserId: string;
  currentUserRole?: UserRole;
  socket: MobileSocket | null;
  meetingConv: ConversationSummaryDTO;
  activeBreakoutRoomId: string | null;
  activeBreakoutRoomName: string | null;
  chatModalTab: "room" | "main";
  onChangeChatTab: (t: "room" | "main") => void;
  myBreakoutIdentity: string;
  breakoutRoomChatMessages: BreakoutRoomChatMessage[];
  sendBreakoutChatRef: { current: ((t: string) => Promise<void>) | null };
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  return (
    <Modal
      visible={p.visible}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={p.onClose}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: colors.bg,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        }}
      >
        {p.activeBreakoutRoomId !== null && (
          <View style={s.chatTabBar}>
            <View style={s.flex1}>
              <SegmentedTabs
                value={p.chatModalTab}
                onChange={p.onChangeChatTab}
                options={[
                  { id: "room", label: "Чат зала", testID: "mobile-chat-tab-room" },
                  { id: "main", label: "Общий чат", testID: "mobile-chat-tab-main" },
                ]}
              />
            </View>
            <Pressable
              hitSlop={8}
              style={({ pressed }) => [s.iconBtn, pressed && s.pressed]}
              onPress={p.onClose}
            >
              <Ionicons name="close" size={18} color={colors.text} />
            </Pressable>
          </View>
        )}
        {p.activeBreakoutRoomId !== null && p.chatModalTab === "room" ? (
          <KeyboardAvoidingView
            style={s.flex1}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
          >
            <View style={[s.modalHeader, { backgroundColor: colors.surface }]}>
              <Ionicons name="grid-outline" size={16} color={colors.primary} />
              <Text style={[s.modalTitle, { flex: 1 }]} numberOfLines={1}>
                {p.activeBreakoutRoomName || "Сессионный зал"}
              </Text>
            </View>
            <FlatList
              {...PERF_FLATLIST_PROPS}
              data={p.breakoutRoomChatMessages}
              keyExtractor={(i) => i.id}
              contentContainerStyle={{ padding: 14, gap: 8, flexGrow: 1 }}
              ListEmptyComponent={
                <View style={s.center}>
                  <Text style={s.subTxt}>
                    Чат зала виден только участникам этого зала и очищается при выходе.
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const isOwn = item.senderIdentity === p.myBreakoutIdentity;
                return (
                  <View style={[s.bubble, isOwn && s.bubbleOwn]}>
                    <Text style={s.bubbleSender}>
                      {isOwn ? "Вы" : item.senderName} · {formatShortTime(item.sentAt)}
                    </Text>
                    <Text style={s.bubbleTxt}>{item.text}</Text>
                  </View>
                );
              }}
            />
            <View style={s.chatInputBar}>
              <TextInput
                testID="mobile-breakout-room-chat-input"
                value={draft}
                onChangeText={setDraft}
                placeholder="Сообщение участникам зала..."
                placeholderTextColor={colors.textDim}
                style={s.chatInput}
                multiline
                maxLength={2000}
              />
              <Pressable
                testID="mobile-breakout-room-chat-send"
                disabled={sending || !draft.trim()}
                style={({ pressed }) => [
                  s.sendBtn,
                  (sending || !draft.trim()) && s.dimmed,
                  pressed && s.pressed,
                ]}
                onPress={() => {
                  const txt = draft.trim();
                  if (!txt || sending || !p.sendBreakoutChatRef.current) return;
                  setSending(true);
                  void p.sendBreakoutChatRef
                    .current(txt)
                    .then(() => setDraft(""))
                    .catch(() => {})
                    .finally(() => setSending(false));
                }}
              >
                {sending ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Ionicons name="send" size={16} color="#fff" />
                )}
              </Pressable>
            </View>
          </KeyboardAvoidingView>
        ) : (
          <ChatDetailScreen
            serverUrl={p.serverUrl}
            token={p.token}
            currentUserId={p.currentUserId}
            currentUserRole={p.currentUserRole}
            conversation={p.meetingConv}
            socket={p.socket}
            onBack={p.onClose}
          />
        )}
      </View>
    </Modal>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex1: { flex: 1, minWidth: 0 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20 },
  dimmed: { opacity: 0.45 },
  pressed: { opacity: 0.72 },
  rowGap6: { flexDirection: "row", alignItems: "center", gap: 6 },
  rowGap8: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowGap10: { flexDirection: "row", alignItems: "center", gap: 10 },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  gap8: { gap: 8 },
  tile: {
    flex: 1,
    margin: 4,
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: colors.cinemaSurface,
    borderWidth: 2,
    borderColor: colors.cinemaBorder,
  },
  tileSpeaking: { borderColor: colors.success },
  videoView: { flex: 1, width: "100%", height: "100%", backgroundColor: "#050910" },
  tilePlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  tileLabel: {
    position: "absolute",
    bottom: 8,
    left: 8,
    right: 8,
    backgroundColor: "rgba(0,0,0,0.68)",
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  tileName: { flex: 1, color: "#fff", fontSize: 12, fontWeight: "600" },
  aiPill: {
    backgroundColor: colors.violet,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  aiPillText: { color: "#fff", fontSize: 9, fontWeight: "700" },
  volBox: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.surfaceBorder,
    gap: 6,
  },
  volHdr: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  volLbl: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600" },
  volHint: { color: colors.textMuted, fontSize: 10, opacity: 0.8, marginTop: 1 },
  volBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, borderWidth: 1 },
  volPct: { fontSize: 11, fontWeight: "700" },
  volRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  volBtn: {
    width: 28,
    height: 26,
    borderRadius: 8,
    backgroundColor: colors.chipBg,
    alignItems: "center",
    justifyContent: "center",
  },
  volTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.chipBg,
    overflow: "hidden",
  },
  volFill: { height: "100%", borderRadius: 3 },
  secLbl: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  secVal: { fontSize: 12, fontWeight: "600" },
  nsRow: { flexDirection: "row", gap: 8 },
  nsBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: "center",
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  nsTxt: { color: colors.text, fontSize: 13, fontWeight: "600" },
  hintTxt: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  boxBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  boxBtnTxt: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  linkTxt: { color: colors.primary, fontSize: 12, fontWeight: "700" },
  divider: { height: 1, backgroundColor: colors.surfaceBorder },
  specialBox: {
    backgroundColor: colors.bg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    padding: 12,
    gap: 12,
  },
  subHint: { color: colors.textMuted, fontSize: 11.5, marginTop: 1 },
  openBoBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: colors.primarySurface,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  fullModal: { flex: 1, backgroundColor: colors.bg },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
    gap: 8,
  },
  modalTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
  hdrBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  hdrBtnTxt: { color: colors.text, fontSize: 12, fontWeight: "600" },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  modTopBar: { paddingHorizontal: 14, paddingTop: 12 },
  muteAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: colors.danger,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  muteAllTxt: { color: "#fff", fontSize: 13.5, fontWeight: "700" },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    gap: 8,
  },
  badgeLine: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  rowName: { color: colors.text, fontSize: 14, fontWeight: "600" },
  subTxt: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  statusTxt: { color: colors.textMuted, fontSize: 11, fontWeight: "600", marginTop: 2 },
  badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  badgeTxt: { fontSize: 10, fontWeight: "700" },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
  },
  chipBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  chipTxt: { color: colors.text, fontSize: 11.5, fontWeight: "600" },
  inviteRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  invBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  invBtnTxt: { color: "#fff", fontSize: 12, fontWeight: "700" },
  recBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  recTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
  chatTabBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.surfaceBorder,
  },
  bubble: {
    alignSelf: "flex-start",
    maxWidth: "84%",
    backgroundColor: colors.incomingBubble,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 3,
  },
  bubbleOwn: { alignSelf: "flex-end", backgroundColor: colors.outgoingBubble },
  bubbleSender: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  bubbleTxt: { color: colors.text, fontSize: 13.5, lineHeight: 18 },
  chatInputBar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    padding: 10,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
  },
  chatInput: {
    flex: 1,
    backgroundColor: colors.bg,
    color: colors.text,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    maxHeight: 100,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
}));
