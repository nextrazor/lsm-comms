import Ionicons from "@expo/vector-icons/Ionicons";
import type { LobbyRequestDTO, ModerateMeetingInput } from "@lsm/shared/client";
import { Pressable, Text, View } from "react-native";
import type { MobileNoiseSuppressionMode } from "../../storage";
import { RADII, SPACING, useAppTheme } from "../../theme";
import type { MeetingParticipantDTO } from "../../types";
import { Badge, Btn, createThemedStyles, ModalSheet } from "../../ui";
import {
  isAgentParticipant,
  MOBILE_AUDIO_VOL_DEFAULT,
  MOBILE_AUDIO_VOL_MIN,
  MobileVolumeControl,
  parseAvatarFromMetadata,
} from "../MeetingSubModals";
import { MobileUserAvatar } from "../MobileUserAvatar";

export interface ParticipantListItem {
  identity: string;
  name: string;
  metadata?: string | null;
  isLocal: boolean;
  micOn: boolean;
  camOn: boolean;
  isSpeaking: boolean;
  handRaised: boolean;
}

export function ParticipantsModal({
  visible,
  onClose,
  serverUrl,
  participants,
  meetingParticipants,
  canModerate,
  canInvite,
  raisedHands,
  remoteMicVolumes,
  remoteNoiseSuppressions,
  remotePlayVolumes,
  onChangeRemotePlayVolume,
  onModerate,
  onChangeRole,
  onOpenInvite,
  lobbyRequests,
  lobbyBusyId,
  onAdmitLobby,
  onRejectLobby,
}: {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  participants: ParticipantListItem[];
  meetingParticipants: MeetingParticipantDTO[];
  canModerate: boolean;
  canInvite: boolean;
  raisedHands: Record<string, boolean>;
  remoteMicVolumes: Record<string, { volumePercent: number; appliedLocally: boolean }>;
  remoteNoiseSuppressions?: Record<string, { mode: MobileNoiseSuppressionMode; strength: number }>;
  remotePlayVolumes: Record<string, number>;
  onChangeRemotePlayVolume: (identity: string, val: number) => void;
  onModerate: (body: ModerateMeetingInput) => void;
  onChangeRole: (userId: string, role: "moderator" | "participant") => void;
  onOpenInvite: () => void;
  lobbyRequests: LobbyRequestDTO[];
  lobbyBusyId: string | null;
  onAdmitLobby: (id: string) => void;
  onRejectLobby: (id: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();

  const sorted = [...participants].sort((a, b) => {
    const aHand = raisedHands[a.identity] || a.handRaised ? 1 : 0;
    const bHand = raisedHands[b.identity] || b.handRaised ? 1 : 0;
    if (aHand !== bHand) return bHand - aHand;
    if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
    if (a.isSpeaking !== b.isSpeaking) return a.isSpeaking ? -1 : 1;
    return a.name.localeCompare(b.name, "ru");
  });

  const roleByUserId = new Map(meetingParticipants.map((m) => [m.userId, m.role] as const));

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      scrollable
      title={`Участники (${sorted.length})`}
      headerRight={
        canInvite ? (
          <Btn
            size="xs"
            variant="secondary"
            icon="person-add-outline"
            label="Позвать"
            onPress={onOpenInvite}
          />
        ) : undefined
      }
    >
      <View style={s.wrap}>
        {canModerate ? (
          <Btn
            size="sm"
            variant="danger"
            icon="mic-off-outline"
            label="Выключить микрофоны всем"
            onPress={() => onModerate({ action: "mute_all" })}
          />
        ) : null}

        {canModerate && lobbyRequests.length > 0 ? (
          <View style={s.lobbyBox}>
            <Text style={s.lobbyTitle}>Зал ожидания ({lobbyRequests.length})</Text>
            {lobbyRequests.map((req) => (
              <View key={req.id} style={s.lobbyRow}>
                <Text style={s.name} numberOfLines={1}>
                  {req.displayName}
                </Text>
                <View style={s.rowGap}>
                  <Btn
                    size="xs"
                    variant="primary"
                    label="Допустить"
                    loading={lobbyBusyId === req.id}
                    onPress={() => onAdmitLobby(req.id)}
                  />
                  <Btn
                    size="xs"
                    variant="danger"
                    label="Откл."
                    disabled={lobbyBusyId === req.id}
                    onPress={() => onRejectLobby(req.id)}
                  />
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {sorted.map((p) => {
          const isAi = isAgentParticipant(p);
          const handUp = Boolean(raisedHands[p.identity] || p.handRaised);
          const userId = p.identity.startsWith("user:") ? p.identity.slice(5) : null;
          const role = userId ? roleByUserId.get(userId) : undefined;
          const playVol = remotePlayVolumes[p.identity] ?? MOBILE_AUDIO_VOL_DEFAULT;
          const remoteMic = remoteMicVolumes[p.identity];

          return (
            <View key={p.identity} style={[s.card, p.isSpeaking && s.cardSpeaking]}>
              <View style={s.topRow}>
                <MobileUserAvatar
                  serverUrl={serverUrl}
                  displayName={p.name}
                  avatarUrl={parseAvatarFromMetadata(p.metadata)}
                  isAi={isAi}
                  ring={p.isSpeaking}
                  size={36}
                  fontSize={13}
                />
                <View style={s.info}>
                  <View style={s.rowGap}>
                    <Text style={s.name} numberOfLines={1}>
                      {p.name}
                      {p.isLocal ? " (Вы)" : ""}
                    </Text>
                    {handUp ? <Text style={s.handEmoji}>✋</Text> : null}
                  </View>
                  <View style={s.badgesRow}>
                    {p.isSpeaking ? <Badge size="xs" tone="success" label="Говорит" /> : null}
                    {isAi ? <Badge size="xs" tone="violet" label="ИИ" /> : null}
                    {role === "organizer" ? <Badge size="xs" tone="accent" label="Орг." /> : null}
                    {role === "moderator" ? <Badge size="xs" tone="accent" label="Модер" /> : null}
                    {remoteMic ? (
                      <Badge size="xs" tone="neutral" label={`Микр ${remoteMic.volumePercent}%`} />
                    ) : null}
                  </View>
                </View>
                <View style={s.iconsRow}>
                  <Ionicons
                    name={p.micOn ? "mic" : "mic-off"}
                    size={16}
                    color={p.micOn ? colors.success : colors.danger}
                  />
                  <Ionicons
                    name={p.camOn ? "videocam" : "videocam-off"}
                    size={16}
                    color={p.camOn ? colors.textSecondary : colors.textDim}
                  />
                </View>
              </View>

              {!p.isLocal ? (
                <MobileVolumeControl
                  compact
                  label="Громкость воспроизведения"
                  min={MOBILE_AUDIO_VOL_MIN}
                  value={playVol}
                  onChange={(val) => onChangeRemotePlayVolume(p.identity, val)}
                />
              ) : null}

              {canModerate && !p.isLocal && !isAi ? (
                <View style={s.nsWrap}>
                  <Text style={s.nsLabel}>Шумодав участника</Text>
                  <View style={s.nsRow}>
                    {(
                      [
                        { id: "off", label: "Выкл" },
                        { id: "standard", label: "Стандарт" },
                        { id: "enhanced", label: "Усиленный" },
                      ] as const
                    ).map((m) => {
                      const active =
                        (remoteNoiseSuppressions?.[p.identity]?.mode ?? "standard") === m.id;
                      return (
                        <Pressable
                          key={m.id}
                          onPress={() =>
                            onModerate({
                              action: "set_participant_noise_suppression",
                              identity: p.identity,
                              noiseSuppressionMode: m.id,
                            })
                          }
                          style={[s.nsBtn, active && s.nsBtnActive]}
                        >
                          <Text style={[s.nsBtnTxt, active && s.nsBtnTxtActive]}>{m.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {canModerate && !p.isLocal && !isAi ? (
                <View style={s.actionsRow}>
                  {p.micOn ? (
                    <Btn
                      size="xs"
                      variant="secondary"
                      label="Выкл. микр"
                      onPress={() =>
                        onModerate({ action: "mute_participant", identity: p.identity })
                      }
                    />
                  ) : null}
                  {p.camOn ? (
                    <Btn
                      size="xs"
                      variant="secondary"
                      label="Выкл. кам"
                      onPress={() => onModerate({ action: "mute_video", identity: p.identity })}
                    />
                  ) : null}
                  {userId && role !== "organizer" ? (
                    <Btn
                      size="xs"
                      variant="secondary"
                      label={role === "moderator" ? "Снять модера" : "Модератор"}
                      onPress={() =>
                        onChangeRole(userId, role === "moderator" ? "participant" : "moderator")
                      }
                    />
                  ) : null}
                  <Btn
                    size="xs"
                    variant="danger"
                    label="Удалить"
                    onPress={() => onModerate({ action: "kick_participant", identity: p.identity })}
                  />
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { gap: SPACING.sm },
  lobbyBox: {
    gap: 8,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.warningSurface,
    borderWidth: 1,
    borderColor: colors.warningBorder,
  },
  lobbyTitle: { color: colors.warningText, fontSize: 12, fontWeight: "700" },
  lobbyRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  card: {
    gap: 8,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardSpeaking: { borderColor: colors.successBorder },
  topRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  info: { flex: 1, minWidth: 0, gap: 3 },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 5 },
  badgesRow: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  name: { color: colors.text, fontSize: 13, fontWeight: "700", flexShrink: 1 },
  handEmoji: { fontSize: 14 },
  iconsRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  actionsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  nsWrap: { gap: 4 },
  nsLabel: { color: colors.warningText, fontSize: 11, fontWeight: "700" },
  nsRow: { flexDirection: "row", gap: 6 },
  nsBtn: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: "center",
  },
  nsBtnActive: {
    borderColor: colors.warningBorder,
    backgroundColor: colors.warningSurface,
  },
  nsBtnTxt: { color: colors.textSecondary, fontSize: 11, fontWeight: "600" },
  nsBtnTxtActive: { color: colors.warningText, fontWeight: "700" },
}));
