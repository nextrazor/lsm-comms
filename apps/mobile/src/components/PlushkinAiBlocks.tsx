import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type AiMessageFeedback,
  type AiMessageMetaDTO,
  PLUSHKIN_MODE_CATALOG,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  pluralRu,
} from "@lsm/shared/client";
import * as Speech from "expo-speech";
import { useEffect, useState } from "react";
import { Clipboard, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import { createThemedStyles } from "../ui";
import { MobilePlushkinSettingsControl } from "./MobilePlushkinSettingsModal";

export {
  MobilePlushkinLauncherBtn,
  MobilePlushkinProgressCard,
  MobilePlushkinWelcome,
} from "./MobilePlushkinExtras";

const MODE_LABELS: Record<PlushkinResponseMode, string> = {
  fast: "Быстрый",
  thinking: "Думал",
  deep_search: "DeepSearch",
};

const REFINEMENTS: ReadonlyArray<{ id: PlushkinRefinementKind; label: string }> = [
  { id: "shorter", label: "Короче" },
  { id: "longer", label: "Подробнее" },
  { id: "table", label: "В таблицу" },
  { id: "tasks", label: "В задачи" },
];

const isSafeUrl = (u?: string | null): u is string => Boolean(u && /^https?:\/\//i.test(u));
const fmtMs = (ms?: number) =>
  !ms || ms <= 0 ? "" : ms < 1000 ? `${ms} мс` : `${(ms / 1000).toFixed(1)}с`;

export function MobilePlushkinAiHeader({ aiMeta }: { aiMeta?: AiMessageMetaDTO | null }) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [expanded, setExpanded] = useState(false);
  if (!aiMeta) return null;
  const steps = aiMeta.steps ?? [];
  const hasTrace = Boolean(aiMeta.thinking?.trim() || steps.length > 0);
  const latency = fmtMs(aiMeta.latencyMs);

  return (
    <View style={s.headerWrap}>
      <View style={s.rowWrap}>
        <View style={s.modeBadge}>
          <Ionicons name="sparkles" size={11} color={colors.primary} />
          <Text style={s.modeBadgeText}>
            {MODE_LABELS[aiMeta.mode] ?? "Быстрый"}
            {latency ? ` · ${latency}` : ""}
          </Text>
        </View>
        {aiMeta.command ? (
          <View style={s.cmdPill}>
            <Text style={s.cmdPillText}>{aiMeta.command}</Text>
          </View>
        ) : null}
        {aiMeta.modelUsed &&
        aiMeta.modelUsed !== "local_heuristic" &&
        aiMeta.modelUsed !== "heuristic" ? (
          <View style={s.cmdPill}>
            <Text style={s.cmdPillText}>
              {aiMeta.modelUsed.replace(/^models\//, "").slice(0, 24)}
            </Text>
          </View>
        ) : null}
        {hasTrace ? (
          <Pressable onPress={() => setExpanded((p) => !p)} style={s.traceToggle}>
            <Ionicons name="construct-outline" size={11} color={colors.textMuted} />
            <Text style={s.traceToggleText}>
              {steps.length > 0
                ? `${steps.length} ${pluralRu(steps.length, "шаг", "шага", "шагов")}`
                : "Ход мыслей"}
            </Text>
            <Ionicons
              name={expanded ? "chevron-up" : "chevron-down"}
              size={12}
              color={colors.textMuted}
            />
          </Pressable>
        ) : null}
      </View>

      {hasTrace && expanded ? (
        <View style={s.traceBox}>
          {aiMeta.thinking?.trim() ? <Text style={s.traceText}>{aiMeta.thinking}</Text> : null}
          {steps.map((st) => (
            <View
              key={`${st.provider}-${st.toolName}-${st.label}-${st.summary ?? ""}`}
              style={s.stepRow}
            >
              <Ionicons
                name={st.status === "ok" ? "checkmark-circle" : "alert-circle"}
                size={13}
                color={st.status === "ok" ? colors.success : colors.danger}
              />
              <View style={{ flex: 1 }}>
                <Text style={s.stepText} numberOfLines={2}>
                  [{st.provider.toUpperCase()}] {st.label}
                  {st.durationMs ? ` (${fmtMs(st.durationMs)})` : ""}
                  {st.summary ? ` — ${st.summary}` : ""}
                </Text>
                {isSafeUrl(st.url) ? (
                  <Pressable onPress={() => void Linking.openURL(st.url!).catch(() => {})}>
                    <Text style={s.stepLink}>Открыть ссылку ↗</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function MobilePlushkinAiFooter({
  content,
  aiMeta,
  canInteract,
  isLatestAi,
  onSendFollowUp,
  onRegenerate,
  onFeedback,
  onSwitchVersion,
}: {
  content: string;
  aiMeta?: AiMessageMetaDTO | null;
  canInteract: boolean;
  isLatestAi: boolean;
  onSendFollowUp?: (prompt: string) => void;
  onRegenerate?: (opts?: {
    mode?: PlushkinResponseMode;
    refinement?: PlushkinRefinementKind;
  }) => void;
  onFeedback?: (feedback: AiMessageFeedback | null) => void;
  onSwitchVersion?: (versionIndex: number) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);

  useEffect(
    () => () => {
      if (speaking) void Speech.stop();
    },
    [speaking],
  );

  const handleToggleSpeak = () => {
    if (speaking) {
      void Speech.stop();
      setSpeaking(false);
      return;
    }
    const clean = content
      .replace(/```[\s\S]*?```/g, "блок кода")
      .replace(/[#*_`>|[\]]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 2200);
    if (!clean) return;
    setSpeaking(true);
    Speech.speak(clean, {
      language: "ru-RU",
      onDone: () => setSpeaking(false),
      onStopped: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const sources = (aiMeta?.sources ?? []).filter((src) => isSafeUrl(src.url));
  const followUps = isLatestAi ? (aiMeta?.followUps ?? []) : [];
  const fb = aiMeta?.feedback ?? null;
  const versions = aiMeta?.versions ?? [];
  const activeVersion = aiMeta?.activeVersionIndex ?? Math.max(0, versions.length - 1);

  const handleCopy = () => {
    try {
      if (typeof Clipboard?.setString === "function") {
        Clipboard.setString(content);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      /* ignore */
    }
  };

  return (
    <View style={s.footerWrap}>
      {sources.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.rowGap}
        >
          {sources.map((src) => (
            <Pressable
              key={`${src.index}-${src.url}`}
              onPress={() => void Linking.openURL(src.url).catch(() => {})}
              style={s.sourceChip}
            >
              <Text style={s.sourceIdx}>{src.index}</Text>
              <Text style={s.sourceDomain} numberOfLines={1}>
                {src.domain}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      <View style={s.actionsRow}>
        {versions.length > 1 && onSwitchVersion ? (
          <View style={s.verPager}>
            <Pressable
              disabled={activeVersion <= 0}
              onPress={() => onSwitchVersion(activeVersion - 1)}
              style={[s.verBtn, activeVersion <= 0 && { opacity: 0.35 }]}
            >
              <Ionicons name="chevron-back" size={12} color={colors.text} />
            </Pressable>
            <Text style={s.verText}>
              {activeVersion + 1}/{versions.length}
            </Text>
            <Pressable
              disabled={activeVersion >= versions.length - 1}
              onPress={() => onSwitchVersion(activeVersion + 1)}
              style={[s.verBtn, activeVersion >= versions.length - 1 && { opacity: 0.35 }]}
            >
              <Ionicons name="chevron-forward" size={12} color={colors.text} />
            </Pressable>
          </View>
        ) : null}
        <Pressable onPress={handleCopy} style={s.actBtn}>
          <Ionicons
            name={copied ? "checkmark" : "copy-outline"}
            size={13}
            color={copied ? colors.success : colors.textMuted}
          />
          <Text style={s.actText}>{copied ? "Скопировано" : "Копировать"}</Text>
        </Pressable>
        <Pressable onPress={handleToggleSpeak} style={s.actBtn}>
          <Ionicons
            name={speaking ? "volume-mute-outline" : "volume-medium-outline"}
            size={13}
            color={speaking ? colors.primary : colors.textMuted}
          />
          <Text style={[s.actText, speaking && { color: colors.primary }]}>
            {speaking ? "Стоп" : "Озвучить"}
          </Text>
        </Pressable>
        {canInteract && onRegenerate ? (
          <>
            <Pressable onPress={() => onRegenerate()} style={s.actBtn}>
              <Ionicons name="refresh" size={13} color={colors.textMuted} />
              <Text style={s.actText}>Повторить</Text>
            </Pressable>
            <Pressable onPress={() => setRefineOpen((p) => !p)} style={s.actBtn}>
              <Ionicons name="options-outline" size={13} color={colors.primary} />
              <Text style={[s.actText, { color: colors.primary }]}>Уточнить</Text>
            </Pressable>
          </>
        ) : null}
        {onFeedback ? (
          <View style={s.fbRow}>
            <Pressable
              onPress={() => onFeedback(fb === "up" ? null : "up")}
              style={[s.fbBtn, fb === "up" && s.fbBtnActive]}
            >
              <Ionicons
                name="thumbs-up-outline"
                size={13}
                color={fb === "up" ? colors.success : colors.textMuted}
              />
            </Pressable>
            <Pressable
              onPress={() => onFeedback(fb === "down" ? null : "down")}
              style={[s.fbBtn, fb === "down" && s.fbBtnDown]}
            >
              <Ionicons
                name="thumbs-down-outline"
                size={13}
                color={fb === "down" ? colors.danger : colors.textMuted}
              />
            </Pressable>
          </View>
        ) : null}
      </View>

      {refineOpen && onRegenerate ? (
        <View style={s.rowWrap}>
          {REFINEMENTS.map((r) => (
            <Pressable
              key={r.id}
              onPress={() => {
                setRefineOpen(false);
                onRegenerate({ refinement: r.id });
              }}
              style={s.followChip}
            >
              <Text style={s.followText}>{r.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {canInteract && followUps.length > 0 && onSendFollowUp ? (
        <View style={s.followList}>
          {followUps.map((p) => (
            <Pressable key={p} onPress={() => onSendFollowUp(p)} style={s.followChip}>
              <Ionicons name="return-down-forward" size={12} color={colors.primary} />
              <Text style={s.followText} numberOfLines={1}>
                {p}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function MobilePlushkinModeBar({
  mode,
  onChangeMode,
  isDirectBotChat,
  serverUrl,
  token,
  onResetContext,
  onOpenSlash,
}: {
  mode: PlushkinResponseMode;
  onChangeMode: (next: PlushkinResponseMode) => void;
  isDirectBotChat?: boolean;
  serverUrl?: string;
  token?: string;
  onResetContext?: () => void;
  onOpenSlash?: () => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <View style={s.modeBar}>
      <View style={s.rowGap}>
        {PLUSHKIN_MODE_CATALOG.map((item) => {
          const active = mode === item.id;
          return (
            <Pressable
              key={item.id}
              onPress={() => onChangeMode(item.id)}
              style={[s.modePill, active && s.modePillActive]}
            >
              <Text style={[s.modePillText, active && s.modePillTextActive]}>
                {item.shortLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={s.rowGap}>
        {onOpenSlash ? (
          <Pressable onPress={onOpenSlash} style={s.actBtn}>
            <Text style={[s.actText, { color: colors.primary }]}>/</Text>
          </Pressable>
        ) : null}
        {isDirectBotChat && serverUrl && token ? (
          <MobilePlushkinSettingsControl
            serverUrl={serverUrl}
            token={token}
            onResetContext={onResetContext}
          />
        ) : null}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  headerWrap: { marginBottom: 6, gap: 6 },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 6 },
  modeBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.primarySurface,
  },
  modeBadgeText: { color: colors.primary, fontSize: 10.5, fontWeight: "600" },
  cmdPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.chipBg,
  },
  cmdPillText: { color: colors.textMuted, fontSize: 10.5, fontWeight: "600" },
  traceToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.chipBg,
  },
  traceToggleText: { color: colors.textMuted, fontSize: 10.5, fontWeight: "500" },
  traceBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 8,
    padding: 8,
    gap: 5,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  traceText: { color: colors.textMuted, fontSize: 11.5, lineHeight: 16 },
  stepRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  stepText: { color: colors.textMuted, fontSize: 11 },
  stepLink: { color: colors.primary, fontSize: 11, fontWeight: "600", marginTop: 2 },
  footerWrap: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    gap: 6,
  },
  sourceChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    maxWidth: 180,
  },
  sourceIdx: { color: colors.primary, fontSize: 10, fontWeight: "700" },
  sourceDomain: { color: colors.text, fontSize: 11, fontWeight: "500", flexShrink: 1 },
  actionsRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  verPager: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 8,
    backgroundColor: colors.chipBg,
    paddingHorizontal: 2,
  },
  verBtn: { padding: 4 },
  verText: { color: colors.textMuted, fontSize: 10.5, fontWeight: "600", paddingHorizontal: 2 },
  actBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: colors.chipBg,
  },
  actText: { color: colors.textMuted, fontSize: 11, fontWeight: "500" },
  fbRow: { flexDirection: "row", alignItems: "center", gap: 4, marginLeft: "auto" },
  fbBtn: { padding: 5, borderRadius: 8, backgroundColor: colors.chipBg },
  fbBtnActive: { backgroundColor: colors.successSurface },
  fbBtnDown: { backgroundColor: colors.dangerSurface },
  followList: { gap: 4 },
  followChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  followText: { color: colors.text, fontSize: 11.5, flexShrink: 1 },
  modeBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    backgroundColor: colors.surface,
  },
  modePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: colors.chipBg,
  },
  modePillActive: { backgroundColor: colors.primary },
  modePillText: { color: colors.textMuted, fontSize: 11.5, fontWeight: "600" },
  modePillTextActive: { color: "#ffffff" },
}));
