import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { formatLastSeenLabel } from "../chatUtils";
import { usePresence } from "../realtimeStores";
import { useAppTheme } from "../theme";
import type { PublicUser } from "../types";
import { Btn, createThemedStyles, ModalSheet } from "../ui";
import { EditUserTagsModal, ResetUserPasswordModal } from "./contacts/AdminContactModals";
import { ProfileHeroCard, ProfileInfoRows } from "./contacts/ProfileHeroAndInfo";

export interface MobileUserProfileModalProps {
  visible: boolean;
  serverUrl: string;
  user: PublicUser | null;
  currentUserId: string;
  onClose: () => void;
  onStartDm?: (userId: string) => void;
  onStartCall?: (userId: string, withVideo?: boolean) => void;
  token?: string;
  currentUserRole?: PublicUser["role"];
  isSelf?: boolean;
  exchangeConnected?: boolean;
  onSendEmail?: (email: string) => void;
  onOpenCallHistory?: () => void;
  onEditOwnProfile?: () => void;
  onAdminUpdated?: (updated: PublicUser) => void;
  onEditTags?: (user: PublicUser) => void;
  onResetPassword?: (user: PublicUser) => void;
}

export function MobileUserProfileModal({
  visible,
  serverUrl,
  user,
  currentUserId,
  onClose,
  onStartDm,
  onStartCall,
  token,
  currentUserRole,
  isSelf: isSelfProp,
  exchangeConnected,
  onSendEmail,
  onOpenCallHistory,
  onEditOwnProfile,
  onAdminUpdated,
  onEditTags,
  onResetPassword,
}: MobileUserProfileModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const presence = usePresence(visible && user ? user.id : null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  if (!visible || !user) return null;

  const isSelf = isSelfProp ?? user.id === currentUserId;
  const isAdmin = currentUserRole === "admin";
  const status = presence?.status ?? undefined;
  const presenceLabel =
    status === "in_call"
      ? "В звонке"
      : status === "online"
        ? "В сети"
        : formatLastSeenLabel(status, presence?.lastSeenAt) || "Не в сети";
  const presenceToneColor =
    status === "in_call"
      ? colors.warningText
      : status === "online"
        ? colors.successText
        : colors.textMuted;
  const userEmail = user.email;
  const showEmailAction = Boolean(
    !isSelf && onSendEmail && userEmail && (exchangeConnected === undefined || exchangeConnected),
  );

  const footerContent = isSelf ? (
    onEditOwnProfile ? (
      <Btn
        label="Редактировать профиль"
        icon="create-outline"
        testID="user-profile-edit-btn"
        onPress={() => {
          onClose();
          onEditOwnProfile();
        }}
        fullWidth
      />
    ) : undefined
  ) : onStartDm || onStartCall || showEmailAction || onOpenCallHistory ? (
    <View style={s.footerCol}>
      <View style={s.actions}>
        {onStartCall ? (
          <>
            <Btn
              label="Аудио"
              icon="call-outline"
              variant="secondary"
              size="sm"
              onPress={() => {
                onClose();
                onStartCall(user.id, false);
              }}
              style={s.flex1}
            />
            <Btn
              label="Видео"
              icon="videocam-outline"
              variant="secondary"
              size="sm"
              onPress={() => {
                onClose();
                onStartCall(user.id, true);
              }}
              style={s.flex1}
            />
          </>
        ) : null}
        {showEmailAction && userEmail && onSendEmail ? (
          <Btn
            label="Письмо"
            icon="mail-outline"
            variant="secondary"
            size="sm"
            onPress={() => {
              onClose();
              onSendEmail(userEmail);
            }}
            style={s.flex1}
          />
        ) : null}
      </View>
      {onOpenCallHistory ? (
        <Btn
          label="История звонков"
          icon="time-outline"
          variant="secondary"
          size="sm"
          onPress={() => {
            onClose();
            onOpenCallHistory();
          }}
          fullWidth
        />
      ) : null}
      {onStartDm ? (
        <Btn
          label="Написать в чат"
          icon="chatbubble-ellipses"
          onPress={() => {
            onClose();
            onStartDm(user.id);
          }}
          fullWidth
        />
      ) : null}
    </View>
  ) : undefined;

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      title="Профиль пользователя"
      scrollable
      maxHeight="88%"
      testID="user-profile-modal"
      footer={footerContent}
    >
      <ProfileHeroCard
        serverUrl={serverUrl}
        user={user}
        status={status ?? null}
        presenceLabel={presenceLabel}
        presenceToneColor={presenceToneColor}
      />

      <ProfileInfoRows
        user={user}
        copiedEmail={copiedEmail}
        onCopiedEmail={() => {
          setCopiedEmail(true);
          setTimeout(() => setCopiedEmail(false), 1800);
        }}
      />

      {user.tags.length > 0 ? (
        <View style={s.tagsSection}>
          <View style={s.sectionHead}>
            <Ionicons name="pricetag-outline" size={14} color={colors.textMuted} />
            <Text style={s.tagsLabel}>Теги</Text>
          </View>
          <View style={s.tagsWrap}>
            {user.tags.map((t) => (
              <View key={t} style={s.tagPill}>
                <Text style={s.tagText}>#{t}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {isAdmin && (onEditTags || onResetPassword || token) ? (
        <View style={s.adminSection}>
          <Text style={s.tagsLabel}>Администрирование</Text>
          <View style={s.adminRow}>
            <Btn
              label="Теги"
              icon="pricetags-outline"
              variant="outline"
              size="sm"
              onPress={() => {
                if (onEditTags) {
                  onClose();
                  onEditTags(user);
                } else {
                  setTagsOpen(true);
                }
              }}
              style={s.flex1}
            />
            {user.authProvider === "local" ? (
              <Btn
                label="Сбросить пароль"
                icon="key-outline"
                variant="outline"
                size="sm"
                onPress={() => {
                  if (onResetPassword) {
                    onClose();
                    onResetPassword(user);
                  } else {
                    setResetOpen(true);
                  }
                }}
                style={s.flex1}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      {token && !onEditTags ? (
        <EditUserTagsModal
          visible={tagsOpen}
          user={user}
          serverUrl={serverUrl}
          token={token}
          onClose={() => setTagsOpen(false)}
          onUpdated={onAdminUpdated}
        />
      ) : null}
      {token && !onResetPassword ? (
        <ResetUserPasswordModal
          visible={resetOpen}
          user={user}
          serverUrl={serverUrl}
          token={token}
          onClose={() => setResetOpen(false)}
          onUpdated={onAdminUpdated}
        />
      ) : null}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  flex1: { flex: 1 },
  tagsSection: { gap: 8, paddingTop: 4 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  tagsLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
  tagsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tagPill: {
    backgroundColor: colors.accentSoft,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  tagText: { color: colors.primaryText, fontSize: 12, fontWeight: "600" },
  adminSection: {
    gap: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  adminRow: { flexDirection: "row", gap: 8 },
  footerCol: { gap: 8 },
  actions: { flexDirection: "row", gap: 8 },
}));
