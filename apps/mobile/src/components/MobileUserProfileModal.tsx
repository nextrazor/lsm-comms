import { useMemo } from "react";
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAppTheme, type ThemePalette } from "../theme";
import type { PublicUser, UserPresenceDTO } from "../types";
import { MobileUserAvatar } from "./MobileUserAvatar";

const ROLE_LABELS: Record<PublicUser["role"], string> = {
  admin: "Администратор",
  employee: "Сотрудник",
  guest: "Внешний пользователь",
  ai_agent: "ИИ-агент",
};

export interface MobileUserProfileModalProps {
  visible: boolean;
  serverUrl: string;
  user: PublicUser | null;
  currentUserId: string;
  presence?: UserPresenceDTO | null;
  onClose: () => void;
  onStartDm?: (userId: string) => void;
  onStartCall?: (userId: string) => void;
}

export function MobileUserProfileModal({
  visible,
  serverUrl,
  user,
  currentUserId,
  presence,
  onClose,
  onStartDm,
  onStartCall,
}: MobileUserProfileModalProps) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  if (!visible || !user) return null;

  const isSelf = user.id === currentUserId;
  const presenceLabel =
    presence?.status === "in_call"
      ? "В звонке"
      : presence?.status === "online"
        ? "В сети"
        : "Не в сети";

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <View style={styles.header}>
            <Text style={styles.headerTitle}>Профиль пользователя</Text>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color={colors.textMuted} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            <View style={styles.hero}>
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={user.displayName}
                avatarUrl={user.avatarUrl}
                size={76}
                fontSize={24}
              />
              <View style={styles.heroText}>
                <View style={styles.nameRow}>
                  <Text style={styles.displayName} numberOfLines={2}>
                    {user.displayName}
                  </Text>
                  {user.statusEmoji ? (
                    <Text style={styles.statusEmoji}>{user.statusEmoji}</Text>
                  ) : null}
                </View>
                {user.fullName && user.fullName !== user.displayName ? (
                  <Text style={styles.fullName}>{user.fullName}</Text>
                ) : null}
                <View style={styles.badgeRow}>
                  <View style={styles.rolePill}>
                    <Text style={styles.rolePillText}>{ROLE_LABELS[user.role]}</Text>
                  </View>
                  <Text style={styles.presenceText}>{presenceLabel}</Text>
                </View>
              </View>
            </View>

            {user.statusEmoji || user.statusText ? (
              <View style={styles.statusBanner}>
                {user.statusEmoji ? <Text style={styles.statusEmoji}>{user.statusEmoji}</Text> : null}
                <Text style={styles.statusBannerText}>
                  {user.statusText || "Статус установлен"}
                </Text>
              </View>
            ) : null}

            {user.fullName ? (
              <View style={styles.infoRow}>
                <Ionicons name="person-outline" size={16} color={colors.textMuted} />
                <View style={styles.infoTextWrap}>
                  <Text style={styles.infoLabel}>ФИО</Text>
                  <Text style={styles.infoValue}>{user.fullName}</Text>
                </View>
              </View>
            ) : null}

            {user.jobTitle ? (
              <View style={styles.infoRow}>
                <Ionicons name="briefcase-outline" size={16} color={colors.textMuted} />
                <View style={styles.infoTextWrap}>
                  <Text style={styles.infoLabel}>Должность</Text>
                  <Text style={styles.infoValue}>{user.jobTitle}</Text>
                </View>
              </View>
            ) : null}

            {user.phone ? (
              <Pressable
                style={styles.infoRow}
                onPress={() => void Linking.openURL(`tel:${user.phone}`)}
              >
                <Ionicons name="call-outline" size={16} color={colors.primary} />
                <View style={styles.infoTextWrap}>
                  <Text style={styles.infoLabel}>Телефон</Text>
                  <Text style={[styles.infoValue, { color: colors.primary }]}>{user.phone}</Text>
                </View>
              </Pressable>
            ) : null}

            {user.email ? (
              <View style={styles.infoRow}>
                <Ionicons name="mail-outline" size={16} color={colors.textMuted} />
                <View style={styles.infoTextWrap}>
                  <Text style={styles.infoLabel}>Email</Text>
                  <Text style={styles.infoValue}>{user.email}</Text>
                </View>
              </View>
            ) : null}

            {user.address ? (
              <View style={styles.infoRow}>
                <Ionicons name="location-outline" size={16} color={colors.textMuted} />
                <View style={styles.infoTextWrap}>
                  <Text style={styles.infoLabel}>Адрес</Text>
                  <Text style={styles.infoValue}>{user.address}</Text>
                </View>
              </View>
            ) : null}

            {user.bio ? (
              <View style={styles.infoRow}>
                <Ionicons name="document-text-outline" size={16} color={colors.textMuted} />
                <View style={styles.infoTextWrap}>
                  <Text style={styles.infoLabel}>Описание</Text>
                  <Text style={styles.infoValue}>{user.bio}</Text>
                </View>
              </View>
            ) : null}

            {user.tags.length > 0 ? (
              <View style={styles.tagsWrap}>
                {user.tags.map((tag) => (
                  <View key={tag} style={styles.tagPill}>
                    <Text style={styles.tagText}>#{tag}</Text>
                  </View>
                ))}
              </View>
            ) : null}
          </ScrollView>

          {!isSelf && (onStartDm || onStartCall) ? (
            <View style={styles.actions}>
              {onStartCall ? (
                <Pressable
                  style={styles.secondaryBtn}
                  onPress={() => {
                    onClose();
                    onStartCall(user.id);
                  }}
                >
                  <Ionicons name="call" size={16} color={colors.text} />
                  <Text style={styles.secondaryBtnText}>Позвонить</Text>
                </Pressable>
              ) : null}
              {onStartDm ? (
                <Pressable
                  style={styles.primaryBtn}
                  onPress={() => {
                    onClose();
                    onStartDm(user.id);
                  }}
                >
                  <Ionicons name="chatbubble-ellipses" size={16} color="#ffffff" />
                  <Text style={styles.primaryBtnText}>Написать</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function createStyles(colors: ThemePalette) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.65)",
      justifyContent: "flex-end",
    },
    sheet: {
      maxHeight: "88%",
      backgroundColor: colors.surface,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      overflow: "hidden",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 18,
      paddingVertical: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceBorder,
    },
    headerTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.text,
    },
    closeBtn: {
      padding: 6,
      borderRadius: 10,
    },
    body: {
      padding: 18,
      gap: 14,
    },
    hero: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    heroText: {
      flex: 1,
      gap: 4,
    },
    nameRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    displayName: {
      fontSize: 18,
      fontWeight: "700",
      color: colors.text,
      flexShrink: 1,
    },
    statusEmoji: {
      fontSize: 18,
    },
    fullName: {
      fontSize: 13,
      color: colors.textMuted,
    },
    badgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 2,
    },
    rolePill: {
      backgroundColor: colors.surfaceAlt,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 8,
    },
    rolePillText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text,
    },
    presenceText: {
      fontSize: 12,
      color: colors.textMuted,
    },
    statusBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.surfaceAlt,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
    },
    statusBannerText: {
      flex: 1,
      fontSize: 13,
      color: colors.text,
    },
    infoRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    },
    infoTextWrap: {
      flex: 1,
    },
    infoLabel: {
      fontSize: 11,
      color: colors.textMuted,
    },
    infoValue: {
      fontSize: 14,
      color: colors.text,
      marginTop: 2,
    },
    tagsWrap: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
      marginTop: 4,
    },
    tagPill: {
      backgroundColor: colors.surfaceAlt,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
    },
    tagText: {
      fontSize: 11,
      color: colors.textMuted,
    },
    actions: {
      flexDirection: "row",
      gap: 10,
      padding: 16,
      borderTopWidth: 1,
      borderTopColor: colors.surfaceBorder,
    },
    secondaryBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.surfaceBorder,
      backgroundColor: colors.surfaceAlt,
    },
    secondaryBtnText: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.text,
    },
    primaryBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: colors.primary,
    },
    primaryBtnText: {
      fontSize: 14,
      fontWeight: "600",
      color: "#ffffff",
    },
  });
}
