import { Ionicons } from "@expo/vector-icons";
import {
  BANNED_MEMBERS_HEADING,
  BANNED_MEMBERS_HINT,
  type ConversationBanDTO,
  formatBanMeta,
} from "@lsm/shared/client";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, SectionHeader } from "../../ui";
import { MobileUserAvatar } from "../MobileUserAvatar";

interface MobileChatBansSectionProps {
  serverUrl: string;
  token: string;
  conversationId: string;
  /** Matches backend `"manage"` gate (`owner` / `admin` / platform `admin`). */
  canManage: boolean;
  /** Bumped when members are removed so the banned list refreshes immediately. */
  refreshKey?: number;
  onError: (msg: string) => void;
}

/** Owner/admin management of banned members who cannot rejoin via invite link. */
export function MobileChatBansSection({
  serverUrl,
  token,
  conversationId,
  canManage,
  refreshKey = 0,
  onError,
}: MobileChatBansSectionProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [bans, setBans] = useState<ConversationBanDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [unbanningId, setUnbanningId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadBans = useCallback(async () => {
    if (!canManage) return;
    setLoading(true);
    try {
      const res = await mobileApi.listConversationBans(serverUrl, token, conversationId);
      setBans(res.bans);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось загрузить чёрный список");
    } finally {
      setLoading(false);
    }
  }, [canManage, conversationId, onError, serverUrl, token]);

  useEffect(() => {
    if (!canManage) {
      setBans([]);
      setLoading(false);
      return;
    }
    void refreshKey;
    let active = true;
    setLoading(true);
    void mobileApi
      .listConversationBans(serverUrl, token, conversationId)
      .then((res) => {
        if (active) setBans(res.bans);
      })
      .catch((e) => {
        if (active) onError(e instanceof Error ? e.message : "Не удалось загрузить чёрный список");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canManage, conversationId, onError, refreshKey, serverUrl, token]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleUnban = async (ban: ConversationBanDTO) => {
    if (!canManage) return;
    setUnbanningId(ban.userId);
    try {
      await mobileApi.unbanConversationMember(serverUrl, token, conversationId, ban.userId);
      setBans((prev) => prev.filter((item) => item.userId !== ban.userId));
      setNotice(`${ban.displayName} разблокирован(а)`);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось разблокировать участника");
      void loadBans();
    } finally {
      setUnbanningId(null);
    }
  };

  if (!canManage || (!loading && bans.length === 0 && !notice)) return null;

  return (
    <View style={s.wrap}>
      <SectionHeader title={`${BANNED_MEMBERS_HEADING} (${bans.length})`} />
      <Text style={s.hint}>{BANNED_MEMBERS_HINT}</Text>
      {notice ? (
        <View style={s.noticeBanner}>
          <Ionicons name="checkmark-circle" size={15} color={colors.success} />
          <Text style={s.noticeTxt}>{notice}</Text>
        </View>
      ) : null}
      {loading && bans.length === 0 ? (
        <View style={s.loadingRow}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={s.sub}>Загрузка списка…</Text>
        </View>
      ) : (
        bans.map((ban) => {
          const busy = unbanningId === ban.userId;
          const meta = formatBanMeta(ban);
          return (
            <View key={ban.userId} style={s.row}>
              <MobileUserAvatar
                serverUrl={serverUrl}
                displayName={ban.displayName}
                avatarUrl={ban.avatarUrl}
                size={36}
              />
              <View style={s.meta}>
                <Text style={s.name} numberOfLines={1}>
                  {ban.displayName}
                </Text>
                <View style={s.metaRow}>
                  {meta.dateLabel ? <Text style={s.sub}>{meta.dateLabel}</Text> : null}
                  {meta.actorLabel ? <Text style={s.sub}>{meta.actorLabel}</Text> : null}
                  {!meta.dateLabel && !meta.actorLabel && ban.email ? (
                    <Text style={s.sub} numberOfLines={1}>
                      {ban.email}
                    </Text>
                  ) : null}
                </View>
              </View>
              <Btn
                size="xs"
                variant="outline"
                label="Разблокировать"
                loading={busy}
                disabled={Boolean(unbanningId)}
                onPress={() => void handleUnban(ban)}
              />
            </View>
          );
        })
      )}
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  wrap: { gap: 8, marginTop: 8 },
  hint: { fontSize: 12, color: c.textMuted, lineHeight: 17 },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  noticeBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: c.successSurface,
  },
  noticeTxt: { fontSize: 12, fontWeight: "600", color: c.successText, flex: 1 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
  },
  meta: { flex: 1, minWidth: 0 },
  metaRow: { flexDirection: "row", flexWrap: "wrap", columnGap: 8, rowGap: 2, marginTop: 1 },
  name: { fontSize: 14, fontWeight: "600", color: c.text },
  sub: { fontSize: 12, color: c.textMuted },
}));
