import { Ionicons } from "@expo/vector-icons";
import {
  type ConversationCallHistoryItemDTO,
  formatCallDurationShort,
  formatMeetingRelativeDay,
  formatMeetingTimeHM,
  getLocalTimezone,
  type MeetingSummary,
} from "@lsm/shared/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { useAppTheme } from "../../theme";
import { Badge, Btn, createThemedStyles, EmptyState, ErrorBanner } from "../../ui";

export type MobileCallArtifactTab = "chat" | "recordings" | "transcript" | "whiteboards";

function resolveCallVisual(item: ConversationCallHistoryItemDTO): {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: "success" | "accent" | "danger" | "neutral";
} {
  if (item.outcome === "missed") {
    return {
      label: item.direction === "incoming" ? "Пропущенный звонок" : "Нет ответа",
      icon: "call-outline",
      tone: "danger",
    };
  }
  if (item.outcome === "declined") {
    return { label: "Звонок отклонён", icon: "close-circle-outline", tone: "danger" };
  }
  if (item.outcome === "cancelled") {
    return { label: "Отменённый звонок", icon: "close-outline", tone: "neutral" };
  }
  if (item.outcome === "active" || item.outcome === "ringing") {
    return {
      label: item.outcome === "ringing" ? "Вызов..." : "Идёт звонок",
      icon: item.withVideo ? "videocam" : "call",
      tone: "success",
    };
  }
  if (item.callKind === "meeting") {
    return { label: item.title, icon: "videocam-outline", tone: "accent" };
  }
  return item.direction === "outgoing"
    ? { label: "Исходящий звонок", icon: "arrow-up-outline", tone: "success" }
    : { label: "Входящий звонок", icon: "arrow-down-outline", tone: "accent" };
}

function resolveDefaultTab(item: ConversationCallHistoryItemDTO): MobileCallArtifactTab {
  if (item.artifactSummary.recordingCount > 0) return "recordings";
  if (item.artifactSummary.hasTranscript) return "transcript";
  if (item.artifactSummary.whiteboardCount > 0) return "whiteboards";
  return "chat";
}

export function MobileConversationCallsSection({
  serverUrl,
  token,
  conversationId,
  conversationType,
  onStartCall,
  onOpenCallArtifacts,
}: {
  serverUrl: string;
  token: string;
  conversationId: string;
  conversationType?: "dm" | "group" | "channel" | "meeting";
  onStartCall?: () => void;
  onOpenCallArtifacts?: (meeting: MeetingSummary, tab: MobileCallArtifactTab) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const timezone = useMemo(() => getLocalTimezone(), []);
  const [calls, setCalls] = useState<ConversationCallHistoryItemDTO[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const reqSeqRef = useRef(0);
  const openSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const loadCalls = useCallback(
    async (before?: string) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const seq = ++reqSeqRef.current;

      if (before) setLoadingMore(true);
      else setLoading(true);
      setErr(null);
      try {
        const res = await mobileApi.listConversationCalls(serverUrl, token, conversationId, {
          limit: 30,
          before,
          signal: ctrl.signal,
        });
        if (reqSeqRef.current !== seq) return;
        setCalls((prev) => {
          if (!before) return res.calls;
          const seen = new Set(prev.map((c) => c.id));
          return [...prev, ...res.calls.filter((c) => !seen.has(c.id))];
        });
        setHasMore(res.hasMore);
      } catch (e) {
        if (reqSeqRef.current !== seq || ctrl.signal.aborted) return;
        setErr(e instanceof Error ? e.message : "Не удалось загрузить историю звонков");
      } finally {
        if (reqSeqRef.current === seq) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [conversationId, serverUrl, token],
  );

  useEffect(() => {
    setCalls([]);
    setHasMore(false);
    setErr(null);
    setOpeningId(null);
    void loadCalls();
    return () => {
      reqSeqRef.current += 1;
      openSeqRef.current += 1;
      abortRef.current?.abort();
    };
  }, [loadCalls]);

  const openArtifacts = async (callId: string, tab: MobileCallArtifactTab) => {
    if (openingId || !onOpenCallArtifacts) return;
    const seq = ++openSeqRef.current;
    setOpeningId(callId);
    setErr(null);
    try {
      const res = await mobileApi.getMeeting(serverUrl, token, callId);
      if (openSeqRef.current !== seq) return;
      onOpenCallArtifacts(res.meeting, tab);
    } catch (e) {
      if (openSeqRef.current !== seq) return;
      setErr(e instanceof Error ? e.message : "Не удалось открыть артефакты звонка");
    } finally {
      if (openSeqRef.current === seq) setOpeningId(null);
    }
  };

  if (loading && calls.length === 0) {
    return (
      <View style={s.loadingBox}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const nowMs = Date.now();
  const isGroup = conversationType === "group";

  return (
    <View style={s.container}>
      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}
      {calls.length === 0 ? (
        <View style={s.emptyWrap}>
          <EmptyState
            icon="call-outline"
            title="Звонков пока не было"
            description={
              isGroup
                ? "История звонков этой группы хранится здесь. При появлении записи, итогов или доски звонок также появится в истории встреч."
                : "История 1-на-1 звонков с коллегой хранится здесь. При появлении записи, итогов или доски звонок также появится в истории встреч."
            }
          />
          {onStartCall ? (
            <Btn label="Позвонить" icon="call" variant="primary" size="sm" onPress={onStartCall} />
          ) : null}
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.list}>
          {calls.map((item) => {
            const vis = resolveCallVisual(item);
            const displayAt = item.scheduledAt ?? item.createdAt;
            const day = formatMeetingRelativeDay(displayAt, nowMs, timezone);
            const hm = formatMeetingTimeHM(displayAt, timezone);
            const dur = formatCallDurationShort(item.durationSec);
            const art = item.artifactSummary;
            const iconColor =
              vis.tone === "danger"
                ? colors.danger
                : vis.tone === "success"
                  ? colors.successText
                  : vis.tone === "accent"
                    ? colors.primary
                    : colors.textMuted;
            const subParts = [
              `${day}, ${hm}`,
              dur || null,
              isGroup && item.callerName ? item.callerName : null,
            ].filter(Boolean);

            return (
              <View key={item.id} style={s.card}>
                <View style={s.topRow}>
                  <View style={s.iconBox}>
                    <Ionicons name={vis.icon} size={17} color={iconColor} />
                  </View>
                  <View style={s.metaCol}>
                    <Text style={s.title} numberOfLines={1}>
                      {vis.label}
                    </Text>
                    <Text style={s.sub} numberOfLines={1}>
                      {subParts.join(" · ")}
                    </Text>
                  </View>
                  {art.hasArtifacts && onOpenCallArtifacts ? (
                    <Btn
                      size="xs"
                      variant="secondary"
                      label="Артефакты"
                      loading={openingId === item.id}
                      onPress={() => void openArtifacts(item.id, resolveDefaultTab(item))}
                    />
                  ) : null}
                </View>

                {art.hasArtifacts ? (
                  <View style={s.chipsRow}>
                    {art.recordingCount > 0 ? (
                      <Pressable
                        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                        onPress={() => void openArtifacts(item.id, "recordings")}
                      >
                        <Badge
                          size="xs"
                          tone="accent"
                          icon="film-outline"
                          label={art.recordingCount > 1 ? `${art.recordingCount} зап.` : "Запись"}
                        />
                      </Pressable>
                    ) : null}
                    {art.hasTranscript ? (
                      <Pressable
                        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                        onPress={() => void openArtifacts(item.id, "transcript")}
                      >
                        <Badge size="xs" tone="violet" icon="document-text-outline" label="Итоги" />
                      </Pressable>
                    ) : null}
                    {art.whiteboardCount > 0 ? (
                      <Pressable
                        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                        onPress={() => void openArtifacts(item.id, "whiteboards")}
                      >
                        <Badge
                          size="xs"
                          tone="success"
                          icon="easel-outline"
                          label={art.whiteboardCount > 1 ? `${art.whiteboardCount} доски` : "Доска"}
                        />
                      </Pressable>
                    ) : null}
                    {art.chatMessageCount > 0 ? (
                      <Pressable
                        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                        onPress={() => void openArtifacts(item.id, "chat")}
                      >
                        <Badge
                          size="xs"
                          tone="neutral"
                          icon="chatbubble-outline"
                          label={`Чат (${art.chatMessageCount})`}
                        />
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}
          {hasMore ? (
            <Btn
              label="Загрузить ещё"
              variant="secondary"
              size="sm"
              loading={loadingMore}
              onPress={() => {
                const last = calls[calls.length - 1];
                if (last) void loadCalls(`${last.createdAt}|${last.id}`);
              }}
              style={s.loadMore}
            />
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((c) => ({
  container: { flex: 1, minHeight: 260 },
  loadingBox: { paddingVertical: 48, alignItems: "center" },
  emptyWrap: { alignItems: "center", gap: 10 },
  list: { gap: 8, paddingBottom: 18 },
  card: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 8,
  },
  topRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  iconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: c.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  metaCol: { flex: 1, minWidth: 0 },
  title: { fontSize: 14, fontWeight: "600", color: c.text },
  sub: { fontSize: 12, color: c.textMuted, marginTop: 1 },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingLeft: 44 },
  loadMore: { marginTop: 6 },
}));
