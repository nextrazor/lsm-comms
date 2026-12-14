import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { RADII, SPACING, useAppTheme } from "../../theme";
import type { CallInviteDTO, PublicUser } from "../../types";
import { Badge, Btn, createThemedStyles, ModalSheet, SearchBar, SegmentedTabs } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";

export function CallInviteModal({
  visible,
  onClose,
  serverUrl,
  query,
  onChangeQuery,
  loading,
  users,
  activeParticipantSet,
  latestInviteByUser,
  ringingInvites,
  onCall,
  onCancel,
}: {
  visible: boolean;
  onClose: () => void;
  serverUrl: string;
  query: string;
  onChangeQuery: (q: string) => void;
  loading: boolean;
  users: PublicUser[];
  activeParticipantSet: Set<string>;
  latestInviteByUser: Map<string, CallInviteDTO>;
  ringingInvites: CallInviteDTO[];
  onCall: (userId: string, withVideo: boolean) => void;
  onCancel: (inviteId: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [withVideo, setWithVideo] = useState(true);

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      scrollable
      title="Пригласить в созвон"
      subtitle="Выберите тип вызова и участника"
    >
      <View style={s.wrap}>
        <SegmentedTabs
          value={withVideo ? "video" : "audio"}
          onChange={(v) => setWithVideo(v === "video")}
          options={[
            { id: "video", label: "Видеовызов", icon: "videocam-outline" },
            { id: "audio", label: "Аудиовызов", icon: "call-outline" },
          ]}
        />

        {ringingInvites.length > 0 ? (
          <View style={s.ringBox}>
            <Text style={s.secTitle}>Сейчас вызываем ({ringingInvites.length})</Text>
            {ringingInvites.map((inv) => (
              <View key={inv.id} style={s.rowBetween}>
                <View style={s.rowGap}>
                  <Ionicons
                    name={inv.withVideo ? "videocam" : "call"}
                    size={15}
                    color={colors.warningText}
                  />
                  <Text style={s.userName} numberOfLines={1}>
                    {inv.inviteeName}
                  </Text>
                </View>
                <Btn size="xs" variant="danger" label="Отменить" onPress={() => onCancel(inv.id)} />
              </View>
            ))}
          </View>
        ) : null}

        <SearchBar value={query} onChangeText={onChangeQuery} placeholder="Поиск коллеги..." />
        {loading ? <ActivityIndicator size="small" color={colors.accent} /> : null}

        {users.map((u) => {
          const inCall = activeParticipantSet.has(`user:${u.id}`);
          const inv = latestInviteByUser.get(u.id);
          const isRinging = inv?.status === "ringing";
          return (
            <Pressable key={u.id} style={s.userRow}>
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={u.displayName}
                avatarUrl={u.avatarUrl}
                size={36}
                fontSize={13}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.userName} numberOfLines={1}>
                  {u.displayName}
                </Text>
                <Text style={s.userSub} numberOfLines={1}>
                  {u.jobTitle || u.email || "Сотрудник"}
                </Text>
              </View>
              {inCall ? (
                <Badge size="xs" tone="success" label="В созвоне" />
              ) : isRinging && inv ? (
                <Btn size="xs" variant="danger" label="Отменить" onPress={() => onCancel(inv.id)} />
              ) : (
                <Btn
                  size="xs"
                  variant="primary"
                  icon={withVideo ? "videocam" : "call"}
                  label="Позвать"
                  onPress={() => onCall(u.id, withVideo)}
                />
              )}
            </Pressable>
          );
        })}
        {!loading && users.length === 0 ? <Text style={s.emptyText}>Никто не найден</Text> : null}
      </View>
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: { gap: SPACING.md },
  ringBox: {
    gap: 8,
    padding: 10,
    borderRadius: RADII.lg,
    backgroundColor: colors.warningSurface,
    borderWidth: 1,
    borderColor: colors.warningBorder,
  },
  secTitle: { color: colors.warningText, fontSize: 12, fontWeight: "700" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  userRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 8,
    borderRadius: RADII.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  userName: { color: colors.text, fontSize: 13, fontWeight: "600" },
  userSub: { color: colors.textSecondary, fontSize: 11 },
  emptyText: { color: colors.textDim, fontSize: 12, textAlign: "center", paddingVertical: 14 },
}));
