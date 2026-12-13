import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ConversationAiProgressEventDTO,
  type ConversationSummaryDTO,
  PLUSHKIN_DM_STARTERS,
  type PlushkinResponseMode,
} from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { mobileApi } from "../api";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";
import { MobileMarkdownText } from "./MobileMarkdownText";

const MODE_LABELS: Record<PlushkinResponseMode, string> = {
  fast: "Быстрый",
  thinking: "Думать",
  deep_search: "DeepSearch",
};

export function MobilePlushkinProgressCard({
  progress,
  onStop,
}: {
  progress: ConversationAiProgressEventDTO;
  onStop?: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const startMs = Date.parse(progress.startedAt) || Date.now();
    const tick = () => setElapsedSec(Math.max(0, (Date.now() - startMs) / 1000));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [progress.startedAt]);

  return (
    <View style={s.progressCard}>
      <View style={s.progressHeader}>
        <View style={s.rowGap}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={s.progressLabel} numberOfLines={1}>
            {progress.label}
          </Text>
        </View>
        <View style={s.rowGap}>
          <View style={s.modeTag}>
            <Text style={s.modeTagText}>
              {MODE_LABELS[progress.mode] ?? "Быстрый"} · {elapsedSec.toFixed(1)}с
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

      {progress.thinking?.trim() ? (
        <View style={s.thinkBox}>
          <Text style={s.thinkTitle}>Рассуждения</Text>
          <Text style={s.thinkText}>{progress.thinking}</Text>
        </View>
      ) : null}

      {progress.steps && progress.steps.length > 0 ? (
        <View style={s.stepsWrap}>
          {progress.steps.map((st) => (
            <View
              key={`${st.provider}-${st.toolName}-${st.label}-${st.summary ?? ""}`}
              style={s.stepChip}
            >
              <Ionicons
                name={
                  st.status === "ok"
                    ? "checkmark-circle"
                    : st.status === "error"
                      ? "alert-circle"
                      : "sync"
                }
                size={12}
                color={
                  st.status === "ok"
                    ? colors.success
                    : st.status === "error"
                      ? colors.danger
                      : colors.primary
                }
              />
              <Text style={s.stepChipText} numberOfLines={1}>
                {st.label}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {progress.partialContent ? (
        <View style={s.partialWrap}>
          <MobileMarkdownText content={progress.partialContent} />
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
  const s = useStyles();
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
      <View style={s.starterList}>
        {PLUSHKIN_DM_STARTERS.map((st) => (
          <Pressable
            key={st.id}
            onPress={() => onSelectStarter(st.prompt, st.mode)}
            style={({ pressed }) => [s.starterCard, pressed && { opacity: 0.75 }]}
          >
            <Text style={s.starterTitle}>{st.title}</Text>
            <Text style={s.starterSub} numberOfLines={2}>
              {st.subtitle}
            </Text>
          </Pressable>
        ))}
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
  const s = useStyles();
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
      onPress={() => void handlePress()}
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

const useStyles = createThemedStyles((colors) => ({
  rowGap: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  progressCard: {
    marginHorizontal: 12,
    marginVertical: 6,
    padding: 10,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primary,
    gap: 8,
  },
  progressHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  progressLabel: { color: colors.text, fontSize: 12, fontWeight: "600", flexShrink: 1 },
  modeTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.primarySurface,
  },
  modeTagText: { color: colors.primary, fontSize: 10, fontWeight: "600" },
  stopBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: colors.dangerSurface,
  },
  stopText: { color: colors.danger, fontSize: 10.5, fontWeight: "700" },
  thinkBox: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    gap: 3,
  },
  thinkTitle: { color: colors.primary, fontSize: 10.5, fontWeight: "700" },
  thinkText: { color: colors.textMuted, fontSize: 11.5, lineHeight: 16 },
  stepsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  stepChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: colors.chipBg,
  },
  stepChipText: { color: colors.textMuted, fontSize: 10.5 },
  partialWrap: {
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    paddingTop: 6,
  },
  welcomeWrap: { alignItems: "center", paddingHorizontal: 18, paddingVertical: 24, gap: 8 },
  welcomeIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  welcomeTitle: { color: colors.text, fontSize: 18, fontWeight: "700" },
  welcomeSub: { color: colors.textMuted, fontSize: 12.5, textAlign: "center", lineHeight: 18 },
  starterList: { width: "100%", gap: 8, marginTop: 8 },
  starterCard: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    gap: 3,
  },
  starterTitle: { color: colors.text, fontSize: 13.5, fontWeight: "700" },
  starterSub: { color: colors.textMuted, fontSize: 12, lineHeight: 16 },
  launcherBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.primarySurface,
    alignItems: "center",
    justifyContent: "center",
  },
}));
