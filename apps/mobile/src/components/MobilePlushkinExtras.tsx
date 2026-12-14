import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ConversationAiProgressEventDTO,
  type ConversationSummaryDTO,
  PLUSHKIN_DM_STARTERS,
  PLUSHKIN_MODE_CATALOG,
  type PlushkinResponseMode,
  type UserRole,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { mobileApi } from "../api";
import { useConversationAiProgress } from "../realtimeStores";
import { useAppTheme } from "../theme";
import { MobileMarkdownText } from "./MobileMarkdownText";
import { MobilePlushkinSettingsControl } from "./MobilePlushkinSettingsModal";
import { PLUSHKIN_MODE_STYLE, usePlushkinAiStyles } from "./plushkinAiStyles";

const TAG_PALETTE: Record<string, { bg: string; fg: string }> = {
  Анализ: { bg: "rgba(139,92,246,0.16)", fg: "#8b5cf6" },
  DeepSearch: { bg: "rgba(14,165,233,0.16)", fg: "#0ea5e9" },
  Код: { bg: "rgba(16,185,129,0.16)", fg: "#10b981" },
  Команды: { bg: "rgba(245,158,11,0.16)", fg: "#f59e0b" },
};

export function MobilePlushkinProgressCard({
  progress,
  conversationId,
  onStop,
}: {
  progress?: ConversationAiProgressEventDTO | null;
  conversationId?: string | null;
  onStop?: () => void;
}) {
  const storeProgress = useConversationAiProgress(conversationId);
  const active = progress ?? storeProgress;
  const { colors } = useAppTheme();
  const s = usePlushkinAiStyles();
  const [elapsedSec, setElapsedSec] = useState(0);
  const [thinkOpen, setThinkOpen] = useState(true);

  useEffect(() => {
    if (!active) return;
    const startMs = Date.parse(active.startedAt) || Date.now();
    const tick = () => setElapsedSec(Math.max(0, (Date.now() - startMs) / 1000));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [active]);

  if (!active) return null;
  const modeInfo = PLUSHKIN_MODE_STYLE[active.mode] ?? PLUSHKIN_MODE_STYLE.fast;

  return (
    <View style={s.progressCard}>
      <View style={s.progressHeader}>
        <View style={s.rowGap}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={s.progressLabel} numberOfLines={1}>
            {active.label}
          </Text>
        </View>
        <View style={s.rowGap}>
          <View style={[s.modeTag, { backgroundColor: modeInfo.bg }]}>
            <Text style={[s.modeTagText, { color: modeInfo.tint }]}>
              {modeInfo.label} · {elapsedSec.toFixed(1)}с
            </Text>
          </View>
          {onStop ? (
            <Pressable onPress={onStop} style={s.stopBtn}>
              <Ionicons name="stop" size={11} color={colors.danger} />
              <Text style={s.stopText}>Стоп</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {active.thinking?.trim() ? (
        <View style={s.thinkBox}>
          <Pressable onPress={() => setThinkOpen((v) => !v)} style={s.thinkHeadRow}>
            <Text style={s.thinkTitle}>Рассуждения</Text>
            <Ionicons
              name={thinkOpen ? "chevron-up" : "chevron-down"}
              size={13}
              color={colors.primary}
            />
          </Pressable>
          {thinkOpen ? <Text style={s.thinkText}>{active.thinking}</Text> : null}
        </View>
      ) : null}

      {active.steps && active.steps.length > 0 ? (
        <View style={s.stepsWrap}>
          {active.steps.map((st) => (
            <View
              key={`${st.provider}-${st.toolName}-${st.label}-${st.summary ?? ""}`}
              style={s.stepChip}
            >
              {st.status === "running" ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons
                  name={st.status === "ok" ? "checkmark-circle" : "alert-circle"}
                  size={12}
                  color={st.status === "ok" ? colors.success : colors.danger}
                />
              )}
              <View style={s.providerBadge}>
                <Text style={s.providerBadgeText}>{st.provider.toUpperCase()}</Text>
              </View>
              <Text style={s.stepChipText} numberOfLines={1}>
                {st.label}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {active.partialContent ? (
        <View style={s.partialWrap}>
          <MobileMarkdownText content={active.partialContent} />
          <View style={s.streamCursorBar} />
        </View>
      ) : null}
    </View>
  );
}

export function MobilePlushkinWelcome({
  onSelectStarter,
}: {
  onSelectStarter: (prompt: string, mode?: PlushkinResponseMode) => void;
}) {
  const { colors } = useAppTheme();
  const s = usePlushkinAiStyles();
  return (
    <View style={s.welcomeWrap}>
      <View style={s.welcomeIcon}>
        <Ionicons name="sparkles" size={24} color="#fff" />
      </View>
      <Text style={s.welcomeTitle}>Плюшкин AI</Text>
      <Text style={s.welcomeSub}>
        Пишите напрямую без @ — поддерживаются режимы Быстрый, Думать, DeepSearch, файлы и команды
        через /
      </Text>
      <View style={s.starterGrid}>
        {PLUSHKIN_DM_STARTERS.map((st) => {
          const tone = TAG_PALETTE[st.tag] ?? { bg: colors.primarySurface, fg: colors.primary };
          return (
            <Pressable
              key={st.id}
              onPress={() => onSelectStarter(st.prompt, st.mode)}
              style={({ pressed }) => [s.starterCard, pressed && { opacity: 0.78 }]}
            >
              <View style={s.starterTopRow}>
                <View style={[s.tagPill, { backgroundColor: tone.bg }]}>
                  <Text style={[s.tagPillText, { color: tone.fg }]}>{st.tag}</Text>
                </View>
                <Ionicons name="arrow-forward" size={13} color={colors.textDim} />
              </View>
              <Text style={s.starterTitle} numberOfLines={2}>
                {st.title}
              </Text>
              <Text style={s.starterSub} numberOfLines={3}>
                {st.subtitle}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function MobilePlushkinModeBar({
  mode,
  onChangeMode,
  isDirectBotChat,
  serverUrl,
  token,
  currentUserRole,
  hasMessages,
  resetting,
  isCustomized,
  onResetContext,
  onOpenSlash,
}: {
  mode: PlushkinResponseMode;
  onChangeMode: (next: PlushkinResponseMode) => void;
  isDirectBotChat?: boolean;
  serverUrl?: string;
  token?: string;
  currentUserRole?: UserRole;
  hasMessages?: boolean;
  resetting?: boolean;
  isCustomized?: boolean;
  onResetContext?: () => void;
  onOpenSlash?: () => void;
}) {
  const { colors } = useAppTheme();
  const s = usePlushkinAiStyles();
  if (currentUserRole === "guest") return null;

  return (
    <View style={s.modeBar}>
      <View style={s.rowGap}>
        {PLUSHKIN_MODE_CATALOG.map((item) => {
          const active = mode === item.id;
          const tone = PLUSHKIN_MODE_STYLE[item.id];
          return (
            <Pressable
              key={item.id}
              onPress={() => onChangeMode(item.id)}
              style={[s.modePill, active && { borderColor: tone.tint, backgroundColor: tone.bg }]}
            >
              <Ionicons name={tone.icon} size={11} color={active ? tone.tint : colors.textMuted} />
              <Text style={[s.modePillText, active && { color: tone.tint }]}>
                {item.shortLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={s.rowGap}>
        {onOpenSlash ? (
          <Pressable onPress={onOpenSlash} style={s.slashBtn}>
            <Text style={s.slashTxt}>/</Text>
          </Pressable>
        ) : null}
        {isDirectBotChat && serverUrl && token ? (
          <MobilePlushkinSettingsControl
            serverUrl={serverUrl}
            token={token}
            hasMessages={hasMessages}
            resetting={resetting}
            isCustomized={isCustomized}
            onResetContext={onResetContext}
          />
        ) : null}
      </View>
    </View>
  );
}

export function MobilePlushkinLauncherBtn({
  serverUrl,
  token,
  onOpened,
  onError,
}: {
  serverUrl: string;
  token: string;
  onOpened: (conv: ConversationSummaryDTO) => void;
  onError: (msg: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = usePlushkinAiStyles();
  const [opening, setOpening] = useState(false);

  const handlePress = async () => {
    if (opening) return;
    setOpening(true);
    try {
      const res = await mobileApi.openPlushkinChat(serverUrl, token);
      onOpened(res.conversation);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Не удалось открыть чат с Плюшкиным");
    } finally {
      setOpening(false);
    }
  };

  return (
    <Pressable
      testID="chats-plushkin-btn"
      hitSlop={8}
      disabled={opening}
      onPress={() => {
        void handlePress();
      }}
      accessibilityLabel="Открыть Плюшкина AI"
      style={({ pressed }) => [s.launcherBtn, pressed && { opacity: 0.72 }]}
    >
      {opening ? (
        <ActivityIndicator size="small" color={colors.primary} />
      ) : (
        <Ionicons name="sparkles" size={19} color={colors.primary} />
      )}
    </Pressable>
  );
}
