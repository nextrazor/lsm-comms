import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type AiMessageFeedback,
  type AiMessageMetaDTO,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  pluralRu,
  sanitizeTextForSpeech,
} from "@lsm/shared/client";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { MobileAgentAudioPlayer } from "../agentAudio";
import { mobileApi } from "../api";
import { useAppTheme } from "../theme";
import { copyText } from "../ui";
import { PLUSHKIN_MODE_STYLE, usePlushkinAiStyles } from "./plushkinAiStyles";

export { MobilePlushkinProgressCard } from "./MobilePlushkinExtras";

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
  const s = usePlushkinAiStyles();
  const [expanded, setExpanded] = useState(false);
  if (!aiMeta) return null;
  const steps = aiMeta.steps ?? [];
  const hasTrace = Boolean(aiMeta.thinking?.trim() || steps.length > 0);
  const latency = fmtMs(aiMeta.latencyMs);
  const tone = PLUSHKIN_MODE_STYLE[aiMeta.mode] ?? PLUSHKIN_MODE_STYLE.fast;
  const modeLabel = aiMeta.mode === "thinking" ? "Думал" : tone.label;

  return (
    <View style={s.headerWrap}>
      <View style={s.rowWrap}>
        <View style={[s.modeBadge, { backgroundColor: tone.bg }]}>
          <Ionicons name={tone.icon} size={11} color={tone.tint} />
          <Text style={[s.modeBadgeText, { color: tone.tint }]}>
            {modeLabel}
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
              {st.status === "running" ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons
                  name={st.status === "ok" ? "checkmark-circle" : "alert-circle"}
                  size={13}
                  color={st.status === "ok" ? colors.success : colors.danger}
                />
              )}
              <View style={{ flexGrow: 1, flexShrink: 1 }}>
                <Text style={s.stepText} numberOfLines={2}>
                  [{st.provider.toUpperCase()}] {st.label}
                  {st.durationMs ? ` (${fmtMs(st.durationMs)})` : ""}
                  {st.summary ? ` — ${st.summary}` : ""}
                </Text>
                {isSafeUrl(st.url) ? (
                  <Pressable
                    onPress={() => {
                      if (st.url) void Linking.openURL(st.url).catch(() => {});
                    }}
                  >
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
  serverUrl,
  token,
  compact = false,
  onSendFollowUp,
  onRegenerate,
  onFeedback,
  onSwitchVersion,
}: {
  content: string;
  aiMeta?: AiMessageMetaDTO | null;
  canInteract: boolean;
  isLatestAi: boolean;
  serverUrl?: string;
  token?: string;
  compact?: boolean;
  onSendFollowUp?: (prompt: string) => void;
  onRegenerate?: (opts?: {
    mode?: PlushkinResponseMode;
    refinement?: PlushkinRefinementKind;
  }) => void;
  onFeedback?: (feedback: AiMessageFeedback | null) => void;
  onSwitchVersion?: (versionIndex: number) => void;
}) {
  const { colors } = useAppTheme();
  const s = usePlushkinAiStyles();
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const playerRef = useRef<MobileAgentAudioPlayer | null>(null);
  const abortRef = useRef(false);

  useEffect(
    () => () => {
      abortRef.current = true;
      playerRef.current?.stop();
      playerRef.current = null;
    },
    [],
  );

  const handleToggleSpeak = async () => {
    if (speaking || synthesizing) {
      abortRef.current = true;
      setSynthesizing(false);
      playerRef.current?.stop();
      setSpeaking(false);
      return;
    }
    const clean =
      sanitizeTextForSpeech(content, 2200) ||
      content
        .replace(/```[\s\S]*?```/g, "блок кода")
        .replace(/[#*_`>|[\]]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 2200);
    if (!clean) return;
    abortRef.current = false;
    if (!playerRef.current)
      playerRef.current = new MobileAgentAudioPlayer((spk) => setSpeaking(spk));
    const player = playerRef.current;

    if (serverUrl && token) {
      setSynthesizing(true);
      try {
        const res = await mobileApi.synthesizePlushkinTts(serverUrl, token, clean);
        if (abortRef.current) return;
        if (res.audioBase64) {
          player.playSynthesizedAudio(
            res.audioBase64,
            res.mimeType || "audio/wav",
            clean,
            `dm-tts-${Date.now()}`,
          );
          return;
        }
      } catch {
        if (abortRef.current) return;
      } finally {
        setSynthesizing(false);
      }
    }
    player.playTextSpeech(clean, 2200);
  };

  const sources = (aiMeta?.sources ?? []).filter((src) => isSafeUrl(src.url));
  const followUps = isLatestAi ? (aiMeta?.followUps ?? []) : [];
  const fb = aiMeta?.feedback ?? null;
  const versions = aiMeta?.versions ?? [];
  const activeVersion = aiMeta?.activeVersionIndex ?? Math.max(0, versions.length - 1);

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
              onPress={() =>
                Alert.alert(
                  src.title || src.domain || `Источник [${src.index}]`,
                  [src.domain, src.snippet, src.url].filter(Boolean).join("\n\n"),
                  [
                    { text: "Закрыть", style: "cancel" },
                    {
                      text: "Копировать URL",
                      onPress: () => {
                        void copyText(src.url);
                      },
                    },
                    {
                      text: "Открыть",
                      onPress: () => {
                        void Linking.openURL(src.url).catch(() => {});
                      },
                    },
                  ],
                )
              }
              style={s.sourceCard}
            >
              <View style={s.sourceIdxBadge}>
                <Text style={s.sourceIdxText}>{src.index}</Text>
              </View>
              <Ionicons name="globe-outline" size={11} color={colors.primary} />
              <View style={s.sourceTextCol}>
                <Text style={s.sourceDomain} numberOfLines={1}>
                  {src.domain}
                </Text>
                {src.title ? (
                  <Text style={s.sourceTitle} numberOfLines={1}>
                    {src.title}
                  </Text>
                ) : null}
              </View>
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
        <Pressable
          onPress={() => {
            void copyText(content).then((ok) => {
              if (!ok) return;
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            });
          }}
          style={s.actBtn}
        >
          <Ionicons
            name={copied ? "checkmark" : "copy-outline"}
            size={13}
            color={copied ? colors.success : colors.textMuted}
          />
          {!compact ? <Text style={s.actText}>{copied ? "Скопировано" : "Копировать"}</Text> : null}
        </Pressable>
        <Pressable
          onPress={() => {
            void handleToggleSpeak();
          }}
          style={s.actBtn}
        >
          {synthesizing ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons
              name={speaking ? "volume-mute-outline" : "volume-medium-outline"}
              size={13}
              color={speaking ? colors.primary : colors.textMuted}
            />
          )}
          {!compact ? (
            <Text style={[s.actText, (speaking || synthesizing) && { color: colors.primary }]}>
              {speaking ? "Стоп" : synthesizing ? "Синтез..." : "Озвучить"}
            </Text>
          ) : null}
        </Pressable>
        {canInteract && onRegenerate ? (
          <>
            <Pressable onPress={() => onRegenerate()} style={s.actBtn}>
              <Ionicons name="refresh" size={13} color={colors.textMuted} />
              {!compact ? <Text style={s.actText}>Повторить</Text> : null}
            </Pressable>
            <Pressable onPress={() => setRefineOpen((p) => !p)} style={s.actBtn}>
              <Ionicons name="options-outline" size={13} color={colors.primary} />
              {!compact ? (
                <Text style={[s.actText, { color: colors.primary }]}>Уточнить</Text>
              ) : null}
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
