import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { useAppTheme } from "../theme";
import type {
  MeetingActionItemDTO,
  MeetingAiInsightsDTO,
  SpeakerTalkTimeDTO,
  TranscriptUtteranceDTO,
} from "../types";
import { Btn, EmptyState, ErrorBanner, SearchBar } from "../ui";
import { MobileMarkdownText } from "./MobileMarkdownText";
import {
  exportTranscriptSegments,
  fmtDur,
  fmtTime,
  usePlushkinTabStyles,
} from "./plushkinMeetingUtils";
import { keyedStrings, SOURCE_LABEL } from "./plushkinModalHelpers";

const PALETTE = ["#8b5cf6", "#38bdf8", "#10b981", "#f59e0b", "#ec4899", "#6366f1"];
const isSafeHttp = (url?: string | null): url is string =>
  Boolean(url && /^https?:\/\//i.test(url));

export function MobilePlushkinInsightsTab({
  insights,
  insightsLoading,
  summaryText,
  copiedSummary,
  hasSegments,
  canManageInsights,
  insightsActionError,
  togglingActionItemId,
  creatingJiraItemId,
  onRefreshInsights,
  onGenerateInsights,
  onCopySummary,
  onShareSummary,
  onToggleActionItem,
  onCreateJiraFromActionItem,
}: {
  insights: MeetingAiInsightsDTO | null;
  insightsLoading: boolean;
  summaryText: string;
  copiedSummary: boolean;
  hasSegments: boolean;
  canManageInsights: boolean;
  insightsActionError: string | null;
  togglingActionItemId: string | null;
  creatingJiraItemId: string | null;
  onRefreshInsights?: () => void;
  onGenerateInsights?: () => void;
  onCopySummary: () => void;
  onShareSummary: () => void;
  onToggleActionItem?: (item: MeetingActionItemDTO) => void;
  onCreateJiraFromActionItem?: (item: MeetingActionItemDTO) => void;
}) {
  const { colors } = useAppTheme();
  const s = usePlushkinTabStyles();
  const actionItems = insights?.actionItems ?? [];
  const decisions = insights?.decisions ?? [];
  const openQuestions = insights?.openQuestions ?? [];
  const openActions = actionItems.filter((i) => i.status !== "done").length;
  const hasInsights = Boolean(
    insights &&
      (insights.summary.trim() || decisions.length || actionItems.length || openQuestions.length),
  );

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={s.body}>
      <View style={s.rowGap}>
        {onRefreshInsights ? (
          <Btn
            label="Обновить"
            icon="refresh"
            size="sm"
            variant="secondary"
            loading={insightsLoading}
            onPress={onRefreshInsights}
          />
        ) : null}
        <View style={{ flex: 1 }} />
        <Btn
          testID="plushkin-copy-summary-btn"
          label={copiedSummary ? "Скопировано" : "Копировать"}
          icon={copiedSummary ? "checkmark" : "copy-outline"}
          size="sm"
          variant="secondary"
          disabled={!summaryText}
          onPress={onCopySummary}
        />
        <Btn
          testID="plushkin-share-summary-btn"
          label="Поделиться"
          icon="share-outline"
          size="sm"
          variant="secondary"
          disabled={!summaryText}
          onPress={onShareSummary}
        />
      </View>
      <ErrorBanner message={insightsActionError} />
      {insightsLoading && !hasInsights ? (
        <View style={{ paddingVertical: 36, alignItems: "center", gap: 10 }}>
          <ActivityIndicator color={colors.violetText} />
          <Text style={s.muted}>Загрузка итогов встречи...</Text>
        </View>
      ) : !hasInsights ? (
        <View style={{ gap: 12 }}>
          <EmptyState
            icon="document-text-outline"
            title="Решения и задачи пока не сформированы"
            subtitle="Плюшкин автоматически выделяет решения, поручения и вопросы по ходу встречи."
          />
          {hasSegments && onGenerateInsights ? (
            <Btn
              label="Сформировать итоги и задачи"
              icon="sparkles"
              loading={insightsLoading}
              onPress={onGenerateInsights}
            />
          ) : null}
        </View>
      ) : (
        <>
          {insights?.summary.trim() ? (
            <View style={s.card}>
              <Text style={s.secTitle}>Резюме встречи</Text>
              <MobileMarkdownText content={insights.summary.trim()} />
            </View>
          ) : null}
          <View style={s.card}>
            <View style={s.rowBetween}>
              <Text style={s.secTitle}>Задачи ({actionItems.length})</Text>
              {actionItems.length > 0 ? <Text style={s.muted}>Открытых: {openActions}</Text> : null}
            </View>
            {actionItems.length === 0 ? (
              <Text style={s.muted}>Пункты действий пока не зафиксированы.</Text>
            ) : (
              actionItems.map((item) => {
                const done = item.status === "done";
                const tog = togglingActionItemId === item.id;
                const jira = creatingJiraItemId === item.id;
                return (
                  <View key={item.id} style={[s.actionItem, done && { opacity: 0.7 }]}>
                    <Pressable
                      hitSlop={8}
                      disabled={!canManageInsights || tog || !onToggleActionItem}
                      onPress={() => onToggleActionItem?.(item)}
                      style={[
                        s.checkBtn,
                        done && { backgroundColor: colors.success, borderColor: colors.success },
                      ]}
                    >
                      {tog ? (
                        <ActivityIndicator size="small" color={colors.violetText} />
                      ) : (
                        <Ionicons
                          name={done ? "checkmark" : "ellipse-outline"}
                          size={14}
                          color={done ? "#fff" : colors.textDim}
                        />
                      )}
                    </Pressable>
                    <View style={{ flex: 1, gap: 5, minWidth: 0 }}>
                      <Text style={[s.cardText, done && { textDecorationLine: "line-through" }]}>
                        {item.text}
                      </Text>
                      <View style={s.wrap}>
                        {item.assigneeName ? (
                          <Text style={s.metaText}>@{item.assigneeName}</Text>
                        ) : null}
                        {item.dueDate ? <Text style={s.metaText}>до {item.dueDate}</Text> : null}
                        {item.jiraKey ? (
                          <Pressable
                            onPress={() => {
                              if (isSafeHttp(item.jiraUrl))
                                void Linking.openURL(item.jiraUrl).catch(() => {});
                            }}
                            style={s.jiraBadge}
                          >
                            <Text style={s.jiraText}>{item.jiraKey}</Text>
                          </Pressable>
                        ) : canManageInsights && onCreateJiraFromActionItem ? (
                          <Pressable
                            disabled={jira}
                            onPress={() => onCreateJiraFromActionItem(item)}
                            style={s.jiraBadge}
                          >
                            <Text style={s.jiraText}>{jira ? "Создаю..." : "В Jira"}</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  </View>
                );
              })
            )}
          </View>
          <View style={s.card}>
            <Text style={s.secTitle}>Решения ({decisions.length})</Text>
            {decisions.length === 0 ? (
              <Text style={s.muted}>Принятых решений пока нет.</Text>
            ) : (
              keyedStrings(decisions).map((d) => (
                <Text key={d.key} style={s.cardText}>
                  ✓ {d.text}
                </Text>
              ))
            )}
          </View>
          <View style={s.card}>
            <Text style={s.secTitle}>Открытые вопросы ({openQuestions.length})</Text>
            {openQuestions.length === 0 ? (
              <Text style={s.muted}>Открытых вопросов нет.</Text>
            ) : (
              keyedStrings(openQuestions).map((q) => (
                <Text key={q.key} style={s.cardText}>
                  ? {q.text}
                </Text>
              ))
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
}

export function MobilePlushkinTranscriptTab({
  meetingTitle,
  segments,
  filteredSegments,
  transcriptQuery,
  effectiveTalkTime,
  onChangeQuery,
  onRefreshInsights,
}: {
  meetingTitle?: string;
  segments: TranscriptUtteranceDTO[];
  filteredSegments: TranscriptUtteranceDTO[];
  transcriptQuery: string;
  effectiveTalkTime: SpeakerTalkTimeDTO[];
  onChangeQuery: (q: string) => void;
  onRefreshInsights?: () => void;
}) {
  const { colors } = useAppTheme();
  const s = usePlushkinTabStyles();
  return (
    <View style={{ flex: 1 }}>
      <View style={s.searchWrap}>
        <SearchBar
          testID="plushkin-transcript-search-input"
          value={transcriptQuery}
          onChangeText={onChangeQuery}
          placeholder="Фильтр по ключевому слову или спикеру..."
        />
        {filteredSegments.length > 0 ? (
          <View style={s.exportRow}>
            <Text style={s.muted}>Экспорт:</Text>
            {(["md", "txt", "srt"] as const).map((ext) => (
              <Pressable
                key={ext}
                onPress={() => {
                  void exportTranscriptSegments(ext, meetingTitle, filteredSegments);
                }}
                style={s.exportBtn}
              >
                <Ionicons name="download-outline" size={12} color={colors.primary} />
                <Text style={s.exportTxt}>.{ext}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={s.body}
        keyboardShouldPersistTaps="handled"
      >
        {effectiveTalkTime.length > 0 ? (
          <View style={s.card}>
            <View style={s.rowBetween}>
              <Text style={s.secTitle}>Время речи спикеров</Text>
              {onRefreshInsights ? (
                <Pressable hitSlop={8} onPress={onRefreshInsights}>
                  <Ionicons name="refresh" size={14} color={colors.violetText} />
                </Pressable>
              ) : null}
            </View>
            {effectiveTalkTime.map((sp, i) => (
              <View key={sp.speakerIdentity} style={{ gap: 4 }}>
                <View style={s.rowBetween}>
                  <Text style={s.talkName} numberOfLines={1}>
                    {sp.speakerName}
                  </Text>
                  <Text style={s.muted}>
                    {fmtDur(sp.estimatedSeconds)} · {sp.utteranceCount} репл. · {sp.sharePct}%
                  </Text>
                </View>
                <View style={s.track}>
                  <View
                    style={[
                      s.fill,
                      {
                        width: `${Math.max(4, Math.min(100, sp.sharePct))}%`,
                        backgroundColor: PALETTE[i % PALETTE.length] ?? colors.primary,
                      },
                    ]}
                  />
                </View>
              </View>
            ))}
          </View>
        ) : null}
        <View style={s.card}>
          <View style={s.rowBetween}>
            <Text style={s.secTitle}>
              Реплики ({filteredSegments.length}
              {transcriptQuery.trim() ? ` из ${segments.length}` : ""})
            </Text>
            <Text style={s.muted}>Скажите «Плюшкин, ...»</Text>
          </View>
          {segments.length === 0 ? (
            <Text style={s.muted}>Реплики участников появятся здесь по мере речи во встрече.</Text>
          ) : filteredSegments.length === 0 ? (
            <Text style={s.muted}>По запросу «{transcriptQuery.trim()}» реплик не найдено.</Text>
          ) : (
            filteredSegments.map((seg) => (
              <View
                key={seg.id}
                style={[
                  s.segItem,
                  seg.wakeWordDetected && {
                    borderColor: colors.violetBorder,
                    backgroundColor: colors.violetSurface,
                  },
                ]}
              >
                <View style={s.rowBetween}>
                  <Text style={s.segSpeaker} numberOfLines={1}>
                    {seg.speakerName}
                  </Text>
                  <Text style={s.segMeta}>
                    {SOURCE_LABEL[seg.source] ?? seg.source} • {fmtTime(seg.startedAt)}
                    {seg.wakeWordDetected ? " • ПЛЮШКИН" : ""}
                  </Text>
                </View>
                <Text style={s.cardText}>{seg.text}</Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </View>
  );
}
