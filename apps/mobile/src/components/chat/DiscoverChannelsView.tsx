import { Ionicons } from "@expo/vector-icons";
import type { ConversationSummaryDTO } from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles, EmptyState, SearchBar } from "../../ui";

interface DiscoverChannelsViewProps {
  serverUrl: string;
  token: string;
  search: string;
  onChangeSearch: (q: string) => void;
  onError: (msg: string | null) => void;
  onJoined: (conv: ConversationSummaryDTO) => void;
}

export function DiscoverChannelsView({
  serverUrl,
  token,
  search,
  onChangeSearch,
  onError,
  onJoined,
}: DiscoverChannelsViewProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [channels, setChannels] = useState<ConversationSummaryDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [joiningId, setJoiningId] = useState<string | null>(null);

  const loadChannels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await mobileApi.discoverChannels(serverUrl, token);
      setChannels(res.channels);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось загрузить каналы и группы");
    } finally {
      setLoading(false);
    }
  }, [onError, serverUrl, token]);

  useEffect(() => {
    void loadChannels();
  }, [loadChannels]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (c) =>
        (c.title ?? "").toLowerCase().includes(q) ||
        (c.description ?? "").toLowerCase().includes(q) ||
        c.tags?.some((t) => t.toLowerCase().includes(q)),
    );
  }, [channels, search]);

  const handleJoin = async (channelId: string) => {
    setJoiningId(channelId);
    onError(null);
    try {
      const res = await mobileApi.joinPublicChannel(serverUrl, token, channelId);
      onJoined(res.conversation);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось вступить в чат");
    } finally {
      setJoiningId(null);
    }
  };

  return (
    <View style={s.flexBody}>
      <SearchBar
        value={search}
        onChangeText={onChangeSearch}
        placeholder="Поиск каналов и групп по названию или тегу..."
      />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.listContent}>
        {loading ? (
          <Text style={s.loadingTxt}>Загрузка каналов...</Text>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon="megaphone-outline"
            title="Публичных каналов и групп не найдено"
            description="Попробуйте изменить поисковый запрос или создайте свой канал."
          />
        ) : (
          filtered.map((ch) => (
            <View key={ch.id} style={s.channelCard}>
              <View style={s.channelCardMain}>
                <View style={s.channelIcon}>
                  <Ionicons
                    name={ch.type === "group" ? "people-outline" : "megaphone-outline"}
                    size={18}
                    color={colors.primary}
                  />
                </View>
                <View style={s.channelInfo}>
                  <Text style={s.channelTitle} numberOfLines={1}>
                    {ch.title || (ch.type === "group" ? "Группа" : "Канал")}
                  </Text>
                  {ch.description ? (
                    <Text style={s.channelDesc} numberOfLines={2}>
                      {ch.description}
                    </Text>
                  ) : null}
                  <Text style={s.channelMeta}>
                    {ch.memberCount ?? 0} участн.
                    {ch.tags?.length ? ` · ${ch.tags.map((t) => `#${t}`).join(" ")}` : ""}
                  </Text>
                </View>
              </View>
              <Btn
                label={ch.type === "group" ? "Вступить" : "Подписаться"}
                variant="primary"
                size="sm"
                loading={joiningId === ch.id}
                onPress={() => {
                  void handleJoin(ch.id);
                }}
              />
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  flexBody: { gap: 10, maxHeight: 520 },
  listContent: { gap: 8, paddingBottom: 16 },
  loadingTxt: { textAlign: "center", color: c.textMuted, paddingVertical: 24 },
  channelCard: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 10,
  },
  channelCardMain: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  channelIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: c.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
  channelInfo: { flex: 1, minWidth: 0 },
  channelTitle: { fontSize: 15, fontWeight: "700", color: c.text },
  channelDesc: { fontSize: 13, color: c.textSecondary, marginTop: 2 },
  channelMeta: { fontSize: 12, color: c.textMuted, marginTop: 4 },
}));
