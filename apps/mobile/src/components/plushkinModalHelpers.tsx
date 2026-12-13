import Ionicons from "@expo/vector-icons/Ionicons";
import { PLUSHKIN_MEETING_QUICK_PROMPTS } from "@lsm/shared/client";
import { Pressable, ScrollView, Text } from "react-native";
import { useAppTheme } from "../theme";
import type { MeetingAiInsightsDTO, SpeakerTalkTimeDTO, TranscriptUtteranceDTO } from "../types";
import { createThemedStyles } from "../ui";

export function computeLocalTalkTime(segments: TranscriptUtteranceDTO[]): SpeakerTalkTimeDTO[] {
  const elig = segments.filter(
    (seg) => seg.speakerIdentity !== "server:whisper" && seg.text.trim().length > 0,
  );
  if (elig.length === 0) return [];
  const agg = new Map<
    string,
    {
      speakerIdentity: string;
      speakerName: string;
      speakerTier: string;
      utteranceCount: number;
      rawSeconds: number;
    }
  >();
  for (const seg of elig) {
    const key = seg.speakerIdentity || seg.speakerName;
    let est = 0;
    if (seg.endedAt) {
      const diff = (Date.parse(seg.endedAt) - Date.parse(seg.startedAt)) / 1000;
      if (Number.isFinite(diff) && diff >= 0.8 && diff <= 180) est = diff;
    }
    if (est <= 0) est = Math.max(1, seg.text.trim().split(/\s+/).filter(Boolean).length * 0.45);
    const cur = agg.get(key);
    if (cur) {
      cur.utteranceCount += 1;
      cur.rawSeconds += est;
    } else
      agg.set(key, {
        speakerIdentity: key,
        speakerName: seg.speakerName,
        speakerTier: seg.speakerTier ?? "internal",
        utteranceCount: 1,
        rawSeconds: est,
      });
  }
  const list = Array.from(agg.values()).map((x) => ({
    speakerIdentity: x.speakerIdentity,
    speakerName: x.speakerName,
    speakerTier: x.speakerTier,
    utteranceCount: x.utteranceCount,
    estimatedSeconds: Math.max(1, Math.round(x.rawSeconds)),
  }));
  const total = list.reduce((a, b) => a + b.estimatedSeconds, 0);
  return list
    .map((i) => ({
      ...i,
      sharePct: total > 0 ? Math.round((i.estimatedSeconds / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.estimatedSeconds - a.estimatedSeconds || b.utteranceCount - a.utteranceCount);
}

export function buildSummaryText(
  title: string | undefined,
  insights: MeetingAiInsightsDTO | null | undefined,
): string {
  if (!insights) return "";
  const lines: string[] = [];
  if (title?.trim()) lines.push(`Итоги встречи: ${title.trim()}`, "");
  if (insights.summary.trim()) lines.push("Резюме:", insights.summary.trim(), "");
  if (insights.decisions.length > 0)
    lines.push("Решения:", ...insights.decisions.map((d) => `• ${d}`), "");
  if (insights.actionItems.length > 0) {
    lines.push(
      "Задачи (Action Items):",
      ...insights.actionItems.map((i) => {
        const meta = [
          i.assigneeName ? `@${i.assigneeName}` : null,
          i.dueDate ? `до ${i.dueDate}` : null,
          i.jiraKey || null,
        ]
          .filter(Boolean)
          .join(" · ");
        return `${i.status === "done" ? "[x]" : "[ ]"} ${i.text}${meta ? ` (${meta})` : ""}`;
      }),
      "",
    );
  }
  if (insights.openQuestions.length > 0)
    lines.push("Открытые вопросы:", ...insights.openQuestions.map((q) => `? ${q}`), "");
  return lines.join("\n").trim();
}

export function MobilePlushkinQuickPrompts({
  disabled,
  onPick,
}: {
  disabled?: boolean;
  onPick: (prompt: string) => void;
}) {
  const { colors } = useAppTheme();
  const s = useStyles();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={s.row}
      style={s.wrap}
    >
      {PLUSHKIN_MEETING_QUICK_PROMPTS.map((q) => (
        <Pressable
          key={q.id}
          disabled={disabled}
          onPress={() => onPick(q.prompt)}
          style={({ pressed }) => [
            s.chip,
            pressed && { opacity: 0.72 },
            disabled && { opacity: 0.45 },
          ]}
        >
          <Ionicons name="sparkles-outline" size={12} color={colors.primary} />
          <Text style={s.chipText}>{q.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => ({
  wrap: {
    borderTopWidth: 1,
    borderTopColor: colors.surfaceBorder,
    backgroundColor: colors.surface,
    maxHeight: 42,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
  },
  chipText: { color: colors.text, fontSize: 11.5, fontWeight: "600" },
}));
