import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { RADII, useAppTheme } from "../../theme";
import type {
  BreakoutBroadcastDTO,
  BreakoutHelpRequestDTO,
  BreakoutSessionStateDTO,
} from "../../types";
import { Btn, createThemedStyles } from "../../ui";
import { BreakoutCountdownText } from "../MeetingSubModals";

export function BreakoutOverlays({
  activeBreakoutRoomId,
  activeBreakoutRoomName,
  breakoutState,
  canManageBreakouts,
  lastBroadcast,
  onDismissBroadcast,
  incomingHelpAlert,
  onJoinHelpRoom,
  onResolveHelp,
  onHideHelp,
  onRequestHelp,
  onReturnMain,
  switchingRoomLabel,
  pendingInvite,
  onAcceptInvite,
  onDeclineInvite,
}: {
  activeBreakoutRoomId: string | null;
  activeBreakoutRoomName: string | null;
  breakoutState: BreakoutSessionStateDTO | null;
  canManageBreakouts: boolean;
  lastBroadcast: BreakoutBroadcastDTO | null;
  onDismissBroadcast: (id: string) => void;
  incomingHelpAlert: BreakoutHelpRequestDTO | null;
  onJoinHelpRoom: (roomId: string, roomName: string) => void;
  onResolveHelp: (id: string) => void;
  onHideHelp: (id: string) => void;
  onRequestHelp: () => void;
  onReturnMain: () => void;
  switchingRoomLabel: string | null;
  pendingInvite: { targetRoomId: string | null; targetRoomName?: string } | null;
  onAcceptInvite: () => void;
  onDeclineInvite: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const session = breakoutState?.session ?? null;

  return (
    <>
      {activeBreakoutRoomId ? (
        <View style={s.banner}>
          <View style={s.rowBetween}>
            <View style={s.rowGap}>
              <Ionicons name="grid" size={14} color={colors.primaryText} />
              <Text style={s.bannerTitle} numberOfLines={1}>
                Зал: {activeBreakoutRoomName ?? "Сессионный зал"}
              </Text>
            </View>
            {session?.closingEndsAt ? (
              <BreakoutCountdownText
                targetIso={session.closingEndsAt}
                prefix="Закрытие "
                style={s.countdown}
              />
            ) : session?.autoCloseAt ? (
              <BreakoutCountdownText targetIso={session.autoCloseAt} style={s.countdown} />
            ) : null}
          </View>
          <View style={s.btnRow}>
            {!canManageBreakouts ? (
              <Btn
                size="xs"
                variant="secondary"
                icon="hand-left-outline"
                label="Позвать ведущего"
                onPress={onRequestHelp}
              />
            ) : null}
            {canManageBreakouts || session?.allowReturnToMain !== false ? (
              <Btn size="xs" variant="secondary" label="В общий зал" onPress={onReturnMain} />
            ) : null}
          </View>
        </View>
      ) : null}

      {lastBroadcast ? (
        <View style={s.warnBanner}>
          <Ionicons name="megaphone-outline" size={16} color={colors.warningText} />
          <View style={{ flex: 1 }}>
            <Text style={s.warnTitle}>Объявление · {lastBroadcast.senderName}</Text>
            <Text style={s.warnText}>{lastBroadcast.message}</Text>
          </View>
          <Pressable onPress={() => onDismissBroadcast(lastBroadcast.id)} hitSlop={8}>
            <Ionicons name="close" size={16} color={colors.warningText} />
          </Pressable>
        </View>
      ) : null}

      {incomingHelpAlert ? (
        <View style={s.helpBanner}>
          <Text style={s.warnTitle} numberOfLines={1}>
            Помощь в зале «{incomingHelpAlert.roomName}» ({incomingHelpAlert.requesterName})
          </Text>
          <View style={s.btnRow}>
            <Btn
              size="xs"
              variant="primary"
              label="Войти"
              onPress={() => onJoinHelpRoom(incomingHelpAlert.roomId, incomingHelpAlert.roomName)}
            />
            <Btn
              size="xs"
              variant="secondary"
              label="Решено"
              onPress={() => onResolveHelp(incomingHelpAlert.id)}
            />
            <Btn
              size="xs"
              variant="ghost"
              label="Скрыть"
              onPress={() => onHideHelp(incomingHelpAlert.id)}
            />
          </View>
        </View>
      ) : null}

      {switchingRoomLabel ? (
        <View style={s.centerOverlay}>
          <View style={s.centerCard}>
            <ActivityIndicator size="large" color={colors.accent} />
            <Text style={s.modalTitle}>Переключение зала...</Text>
            <Text style={s.modalSub}>{switchingRoomLabel}</Text>
          </View>
        </View>
      ) : null}

      {pendingInvite ? (
        <View style={s.centerOverlay}>
          <View style={s.centerCard}>
            <Ionicons name="grid-outline" size={28} color={colors.accent} />
            <Text style={s.modalTitle}>Приглашение в сессионный зал</Text>
            <Text style={s.modalSub}>
              Организатор приглашает вас в «{pendingInvite.targetRoomName ?? "Сессионный зал"}»
            </Text>
            <View style={s.btnRow}>
              <Btn
                variant="secondary"
                label="Позже"
                onPress={onDeclineInvite}
                style={{ flex: 1 }}
              />
              <Btn variant="primary" label="Перейти" onPress={onAcceptInvite} style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      ) : null}
    </>
  );
}

const useStyles = createThemedStyles((colors) => ({
  banner: {
    marginHorizontal: 12,
    marginTop: 6,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    gap: 8,
  },
  warnBanner: {
    marginHorizontal: 12,
    marginTop: 6,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.warningSurface,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  helpBanner: {
    marginHorizontal: 12,
    marginTop: 6,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.warningSurface,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    gap: 8,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  bannerTitle: { color: colors.primaryText, fontSize: 12, fontWeight: "700", flex: 1 },
  countdown: { color: colors.warningText, fontSize: 12, fontWeight: "700" },
  warnTitle: { color: colors.warningText, fontSize: 12, fontWeight: "700" },
  warnText: { color: colors.text, fontSize: 12 },
  btnRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  centerOverlay: {
    position: "absolute",
    inset: 0,
    backgroundColor: "rgba(0,0,0,0.62)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    zIndex: 60,
  },
  centerCard: {
    width: "100%",
    maxWidth: 340,
    padding: 20,
    borderRadius: RADII.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: "center",
    gap: 10,
  },
  modalTitle: { color: colors.text, fontSize: 16, fontWeight: "700", textAlign: "center" },
  modalSub: { color: colors.textSecondary, fontSize: 13, textAlign: "center" },
}));
